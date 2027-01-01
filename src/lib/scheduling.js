import { clamp, daysBetweenInclusive, addDaysISO, todayISODate, elapsedDay, getCurrentDay, loggedSessions, isoDateFromEpoch } from "./utils";
import { EFFORT_TO_MIN, REVIEW_PRICE_SHARE, LIBERAL_FACTOR, REVIEW_OFFSETS, MIN_PRACTICE_DAYS_PER_WEEK, MAX_PRACTICE_DAYS_PER_WEEK } from "./constants";
import { generateAllChunks } from "./chunking";
import { sessionOutcome, formatLadderStatus } from "./confidence";
import { isInRevival } from "./revival";
import {
  isPieceLearned,
  STAGES,
  PASS_TABLE_STAGES,
  resolvePassesNeeded,
  reviewPlanDays,
  reviewWindowDays,
  effectiveDueByDate,
  effectiveHoldingMaxDaysV2,
  REVIEW_SLIP_INTERVALS,
} from "./ladder";
import { plannedMinutesFor } from "./plannedMinutes";
import { nextReturnEffort } from "./reviewForms";
import { runThroughPlanDays, runThroughPrice } from "./runThrough";

// Spreads (7 - practiceDaysPerWeek) rest days evenly across every rolling
// 7-day window of the plan, using the same running-accumulator technique
// computeTimeline already uses to spread new-chunk introduction by effort —
// this keeps rest days from clustering instead of landing on a fixed
// weekday, since the plan's day 1 can start on any real weekday. The final
// calendar day is always kept a practice/consolidation day so the user's
// chosen deadline itself is never a forced rest day.
function computeRestDayFlags(totalDays, practiceDaysPerWeek) {
  const days = clamp(Math.round(Number(practiceDaysPerWeek)) || MAX_PRACTICE_DAYS_PER_WEEK, MIN_PRACTICE_DAYS_PER_WEEK, MAX_PRACTICE_DAYS_PER_WEEK);
  const restPerWeek = 7 - days;
  const flags = Array(totalDays).fill(false);
  if (restPerWeek <= 0) return flags;
  let acc = 0;
  for (let i = 0; i < totalDays; i++) {
    acc += restPerWeek;
    if (acc >= 7) {
      flags[i] = true;
      acc -= 7;
    }
  }
  if (totalDays > 0) flags[totalDays - 1] = false;
  return flags;
}

/* ------------------------------------------------------------------ */
/*  Fixed-budget day count (scheduleMode: "minutes")                   */
/* ------------------------------------------------------------------ */

// Given a fixed minutes-per-day budget, how many calendar days does this
// plan need so no day's worth of chunks/transitions/combos is greedily
// packed past that budget? The mirror image of "days" scheduleMode, where
// daysToLearn is the fixed input and minutesPerDay is derived from it — here
// minutesPerDay is fixed and daysToLearn is what must flex to fit it.
export function computeDaysNeededForMinutesPerDay(chunkSet, minutesPerDay, practiceDaysPerWeek) {
  const minutes = Math.max(5, Number(minutesPerDay) || 30);
  const dayBudget = (minutes * 0.65) / EFFORT_TO_MIN;
  // Every introduced item also costs some spaced-review load later — each
  // review touch is priced the same as the chunk's own introduction
  // (chunk.effort), matching computeTimeline's minutesFor and
  // computeDueReviews, both of which price a review at
  // chunk.effort * EFFORT_TO_MIN rather than a flat per-touch minute
  // figure (the flat rate this replaced undercounted a hard chunk's review
  // cost specifically, which could make a minutes-mode day count come out
  // too optimistic for a piece full of difficult passages). Effort alone
  // (the raw introduction cost) undercounts what a day actually ends up
  // costing once review load lands on top of it; folding that in here,
  // already in the same effort-point units as everything else in this
  // budget, is what keeps this estimate from landing on a day count that's
  // technically "enough" for introduction alone but still runs well over
  // budget once review is added.
  //
  // Budgets for 2 touches per item, not REVIEW_OFFSETS.length (4) — that
  // fixed four-touch assumption predates the ladder scheduler
  // (computeTimeline no longer places a guaranteed fixed number of
  // reviews per item; each recompute shows at most one upcoming review per
  // chunk, driven by its live ladder due-date, not a schedule fixed at
  // introduction time — confirmed stale by Codex review). 2 is a
  // deliberately rough, conservative stand-in for "at least the first
  // couple of ladder touches a chunk will pick up during a normal plan" —
  // not a precise count, since that actually depends on how the plan gets
  // used (how many times a chunk is logged, how it performs), which this
  // function has no visibility into. Same "known limitation, not a hard
  // cap" spirit as the rest of this estimate — see the comment below.
  const REVIEW_TOUCHES_PER_ITEM = 2;
  let learningDaysNeeded = 1;
  let acc = 0;
  chunkSet.all.forEach((c) => {
    const itemEffort = c.effort * (1 + REVIEW_TOUCHES_PER_ITEM);
    if (acc + itemEffort > dayBudget && acc > 0) {
      learningDaysNeeded++;
      acc = 0;
    }
    acc += itemEffort;
  });
  const practiceDaysNeeded = Math.max(1, Math.ceil((learningDaysNeeded / 0.88) * LIBERAL_FACTOR));
  const days = clamp(Math.round(Number(practiceDaysPerWeek)) || MAX_PRACTICE_DAYS_PER_WEEK, MIN_PRACTICE_DAYS_PER_WEEK, MAX_PRACTICE_DAYS_PER_WEEK);
  return Math.max(1, Math.ceil((practiceDaysNeeded * 7) / days));
}

// The SAVED minutes per day of a piece planned by a date ("days" scheduleMode):
// moved here unchanged from ScheduleFields.jsx's effect in Pass 150, so a test can pin
// it. It prices only the first time each chunk is learned (every item's effort, over
// the plan's learning days, padded), so it is NOT what the plan asks for a day, and it
// is no longer what the screen shows: that is `averagePracticeDay` (lib/minutesPlan.js),
// display only. This one stays because three things read the saved value as an input
// (estimateRescheduleFit's "at your current pace", computeRevivalPlan's daily packing
// and computeTimeline's final run-through day on today's plan), and changing it would
// change their schedules (the owner's choice, 2026-12-03: display only).
export function minutesPerDayForDaysPlan(chunkSet, calendarDays, practiceDaysPerWeek) {
  const totalMinutesNeeded = (chunkSet.all.reduce((s, c) => s + c.effort, 0) * EFFORT_TO_MIN) / 0.65;
  const practiceDayCount = Math.max(1, Math.round((calendarDays * practiceDaysPerWeek) / 7));
  const consolidationDays = practiceDayCount >= 5 ? 1 : 0;
  const learningDays = Math.max(1, practiceDayCount - consolidationDays);
  return Math.max(10, Math.ceil((totalMinutesNeeded * LIBERAL_FACTOR) / learningDays / 5) * 5);
}

// Keeps piece.daysToLearn honest against piece.minutesPerDay for a
// scheduleMode: "minutes" piece. ScheduleFields already performs this same
// reconciliation live, as a side effect of the Schedule panel being mounted
// — but that means it only ever runs while a human has that panel open. A
// piece arriving any other way (loaded from storage, imported from a
// backup, merged with an existing piece on re-import) never passes through
// that component, so a stale or simply-wrong daysToLearn — e.g. a backup
// hand-edited to change minutesPerDay without touching daysToLearn to match
// — was silently kept as-is, and computeTimeline would cram the piece's
// full effort into however many days that stale value said, regardless of
// whether that fit the stated per-day budget. Calling this from
// storage.js's load path and from the import merge in App.jsx closes that
// gap without duplicating the derivation itself. "days" scheduleMode is
// left untouched here — daysToLearn is the fixed input in that mode.
//
// Pass 143: `neededOverride` is the day count a caller already worked out. The ONLY
// caller that passes one is lib/minutesPlan.js, for a piece on review model 2 (its
// plan-forward count replaces the rule below, which assumes two reviews of each
// chunk and counts joins and focus blocks as tasks). Left out, this is exactly what
// it always was, so a piece on today's plan is unchanged. The reschedule-marker
// floor below applies to either, so it lives in this one place.
export function reconcileMinutesPerDaySchedule(piece, neededOverride = null) {
  if (piece.scheduleMode !== "minutes") return piece;
  const needed =
    neededOverride != null
      ? neededOverride
      : computeDaysNeededForMinutesPerDay(generateAllChunks(piece), piece.minutesPerDay, piece.practiceDaysPerWeek);
  // `needed` is a pure function of total effort and pace, computed as if
  // starting fresh today with zero progress — it has no notion of days
  // that already elapsed without practice. That's fine for a piece that
  // hasn't fallen behind, but a reschedule (App.jsx's handleReschedule,
  // "doesn't fit" branch) can deliberately push daysToLearn past `needed`
  // to make up for exactly that lost time, at the same minutesPerDay
  // budget. Without this floor, this function — which every load runs
  // unconditionally via validateAndMigratePiece — would silently snap that
  // extension right back down to `needed` on the very next reload, since
  // `needed` alone has no way to tell "deliberately extended" apart from
  // "never reconciled since an edit." Only floors while a rescheduleMarker
  // is actually in effect, so a piece that's never been rescheduled behaves
  // exactly as before; the marker being cleared (any Settings save clears
  // it — App.jsx's handleSavePiece) drops the floor with it, so an
  // intentional pace/measure edit still recomputes from scratch as usual.
  const floor = piece.rescheduleMarker ? piece.daysToLearn : 0;
  const target = Math.max(needed, floor);
  return target === piece.daysToLearn ? piece : { ...piece, daysToLearn: target };
}

/* ------------------------------------------------------------------ */
/*  Timeline engine                                                    */
/* ------------------------------------------------------------------ */

// Spaced review defaults to [1,3,7,14] days after a chunk is introduced, but
// bends based on the outcome of the most recent logged session: a real fail
// pulls the next review closer, a full pass pushes it out. Was keyed off the
// old free-standing "how did it feel" self-report (low/good/high); now reads
// the objective pass/soft-miss/fail outcome instead (sessionOutcome() also
// covers sessions logged before that change). This is the first step toward
// the interval engine adapting on its own.
export function adaptiveReviewOffsets(chunk, progress) {
  const sessions = ((progress || {})[chunk.id] || {}).sessions || [];
  if (!sessions.length) return REVIEW_OFFSETS;
  const outcome = sessionOutcome(sessions[sessions.length - 1]);
  const factor = outcome === "fail" ? 0.6 : outcome === "pass" ? 1.4 : 1;
  return REVIEW_OFFSETS.map((o) => Math.max(1, Math.round(o * factor)));
}

// Pass 91 (experimental v1) — a chunk's trouble-spot gate, read off its own
// progress entry. Two entry points create a trouble spot (Wizard.jsx's new
// step, pre-introduction; a chunk's own Daily Practice card, post-
// introduction — see ChecklistItem.jsx), and they need different scheduling
// consequences: a spot flagged at setup must hold the whole chunk back from
// ever being introduced, while a spot discovered mid-practice on an
// already-introduced chunk must NOT retroactively pull it back off the
// schedule (docs/Data-Model.md#focus-spots-v1) — computeTimeline has no
// memory of a past run to tell "already introduced" from "never introduced"
// by itself (chunkSet/timeline are pure derivations, recomputed from
// scratch every time — CLAUDE.md), so that distinction is captured at
// creation time instead, as `fromSetup` on the spot itself. Only a
// `fromSetup` spot ever gates introduction; a chunk already showing on the
// schedule stays there regardless of what gets flagged on it afterward — it
// just reads as "paused" at the display layer (ChecklistItem.jsx), a data
// change nowhere in this file.
export function focusSpotGate(entry) {
  const spots = (entry && entry.troubleSpots) || [];
  const unresolved = spots.filter((s) => !s.resolved);
  return {
    unresolved,
    // Every spot on the chunk cleared, and there was at least one to begin
    // with — `[].every(...)` is vacuously true, so the length check is load-
    // bearing: without it, a chunk with no trouble spots at all would read
    // as "just resolved" and wrongly jump to tier 0 on every recompute.
    allResolved: spots.length > 0 && unresolved.length === 0,
    gatesIntroduction: unresolved.some((s) => s.fromSetup),
  };
}

// Pass 89 — difficulty-first introduction order. Before the placement loop
// below decides *which day* a chunk lands on, this decides what *order*
// practiceChunks are fed into that loop in, so hard material (and its
// immediate neighbors) reach the front of the queue instead of waiting on
// raw measure position. Four tiers, highest priority first:
//   0. A chunk whose focus spots have all resolved (Pass 91, experimental
//      v1) — computeTimeline passes troubleSpotResolvedIds (focusSpotGate's
//      allResolved rule, above) rather than this function computing it
//      itself, same separation as hardIds/neighborIds being derived from
//      practiceChunks alone. This is exactly the slot Pass 89 built for it;
//      nothing else about this sort changed to add it.
//   1. Hard chunks (difficultyLabel === "hard").
//   2. Direct one-degree measure-neighbors of a hard chunk — the chunk
//      immediately before/after it in practiceChunks' own array order,
//      which is already how this codebase defines chunk adjacency
//      elsewhere (generateComboChunks' prev/next in lib/chunking.js uses
//      the identical i-1/i+1 relationship to build a combo around a hard
//      chunk).
//   3. Everything else.
// Ties within a tier keep practiceChunks' own order (measure order) as the
// stable secondary key — Array.prototype.sort is a stable sort, so this
// falls out for free from sorting a copy of the array in tier order alone.
//
// The one-degree-further transition-clustering gap this leaves (a hard
// chunk's neighbor's own neighbor stays at tier 3) is a deliberately
// accepted limit, not chased here — see docs/Decisions.md#scheduling.
function sortPracticeChunksForIntroduction(practiceChunks, troubleSpotResolvedIds) {
  const troubleSpotIds = troubleSpotResolvedIds || new Set();
  const hardIds = new Set(practiceChunks.filter((c) => c.difficultyLabel === "hard").map((c) => c.id));
  // Adjacency by measure boundary (prev.end + 1 === c.start), not by raw
  // array index — the two agree whenever practiceChunks is the pristine,
  // unbroken list generateAllChunks produces (chunks are always contiguous
  // by construction there), but a rescheduled remainder's practiceChunks is
  // a *filtered* subsequence with gaps wherever an already-practiced chunk
  // was removed. Array-index adjacency on that filtered list would call two
  // chunks "neighbors" purely because whatever used to sit between them is
  // gone — confirmed as a real bug (a chunk two measure-chunks away from a
  // hard one got wrongly promoted to tier 2 once the chunk actually between
  // them had already been practiced and dropped out of the remainder).
  // Boundary matching is immune to this: a missing chunk in between means
  // the boundaries genuinely don't touch anymore, so no false neighbor gets
  // created, in either context — this one fix covers both, no reschedule-
  // specific branch needed.
  const byId = new Map(practiceChunks.map((c) => [c.id, c]));
  const startsAt = new Map(practiceChunks.map((c) => [c.start, c.id]));
  const endsAt = new Map(practiceChunks.map((c) => [c.end, c.id]));
  const neighborIds = new Set();
  hardIds.forEach((id) => {
    const c = byId.get(id);
    const prevId = endsAt.get(c.start - 1);
    const nextId = startsAt.get(c.end + 1);
    if (prevId) neighborIds.add(prevId);
    if (nextId) neighborIds.add(nextId);
  });
  const tierById = {};
  practiceChunks.forEach((c) => {
    tierById[c.id] = troubleSpotIds.has(c.id) ? 0 : hardIds.has(c.id) ? 1 : neighborIds.has(c.id) ? 2 : 3;
  });
  const order = [...practiceChunks].sort((a, b) => tierById[a.id] - tierById[b.id]);
  return { order, tierById };
}

// Pass 90 — daily-workload smoothing. How far a day's load sits outside
// the acceptable [floor, ceiling] band — 0 if it's inside the band, the
// positive distance past whichever edge it's outside of otherwise. Used
// both to decide whether a day needs relief at all (ceiling side) and to
// score candidate moves (either side, per the tie-break rule below).
export function bandOvershoot(load, floor, ceiling) {
  if (load > ceiling) return load - ceiling;
  if (load < floor) return floor - load;
  return 0;
}

// The acceptable load band for a day, scheduleMode-aware: for
// scheduleMode "days" it's relative to the plan's own average load for
// whatever's being smoothed (front-day introduction load while that's
// being settled, the whole plan's average once everything is placed);
// for "minutes" it's relative to the fixed piece.minutesPerDay budget,
// since that mode's whole premise is a fixed daily target rather than a
// derived average. Ceiling (125%/110%) is the trigger — a day above it
// needs relief. Floor (80%/90%) is the far edge of "acceptable" — a day
// at or above it is left alone, matching the "the pass settles once
// every day is in-band, not once load is perfectly even" design.
export function scheduleBand(piece, avg) {
  const isMinutesMode = piece.scheduleMode === "minutes";
  const target = isMinutesMode ? Number(piece.minutesPerDay || 30) : avg;
  return {
    ceiling: target * (isMinutesMode ? 1.1 : 1.25),
    floor: target * (isMinutesMode ? 0.9 : 0.8),
  };
}

// The unified overload-relief pass itself — used twice by computeTimeline
// (see the two call sites below) with different pools/day-ranges/load
// functions, replacing what used to be a narrower, reviews-only version
// of this same idea. Bounded to 3 passes, matching that version's own
// precedent — a backstop, not the primary stop mechanism; the real stop
// condition is "no day left over ceiling."
//
// For each day over ceiling (worst first), tries that day's own items in
// priority order (Pass 89's tier — lowest priority, i.e. highest tier
// number, first; same-tier ties broken by smallest size) looking for the
// first one with a valid, improving move. A move is only "valid" onto a
// day that isn't already carrying that same item, no earlier than the
// item's own minDay, and at most 2 days forward (mirrors the review-only
// version's own forward-only, ±1/±2-day window — nudging earlier isn't
// "smoothing" for a review with a real due date, and staying forward-only
// uniformly avoids re-litigating that per item kind). "Improving" means
// the combined bandOvershoot of the source (after removal) and the
// candidate destination (after addition) is strictly less than the
// source's own overshoot today — a move that would just relocate the same
// overshoot elsewhere (or make it worse) is declined outright, and the
// candidate whose combined overshoot is smallest wins when more than one
// candidate improves things (the tie-break the request calls for).
// Moves one item per overloaded day per pass; any day still over ceiling
// after that gets another chance on the next pass, up to the cap.
export function smoothOverloadedDays({ dayNumbers, items, loadFor, ceiling, floor, hasItem, moveItem }) {
  for (let pass = 0; pass < 3; pass++) {
    let movedAny = false;
    dayNumbers
      .filter((d) => loadFor(d) > ceiling)
      .sort((a, b) => loadFor(b) - loadFor(a))
      .forEach((sourceDay) => {
        if (loadFor(sourceDay) <= ceiling) return; // already fixed earlier this same pass
        const onDay = items.filter((it) => it.day === sourceDay);
        if (!onDay.length) return;
        onDay.sort((a, b) => b.priority - a.priority || a.size - b.size);
        for (const item of onDay) {
          const candidates = [sourceDay + 1, sourceDay + 2].filter(
            (d) => dayNumbers.includes(d) && d >= item.minDay && !hasItem(d, item.id)
          );
          if (!candidates.length) continue;
          const currentTotal = bandOvershoot(loadFor(sourceDay), floor, ceiling);
          const sourceAfter = loadFor(sourceDay) - item.size;
          const best = candidates
            .map((d) => {
              const destAfter = loadFor(d) + item.size;
              return { d, destAfter, total: bandOvershoot(sourceAfter, floor, ceiling) + bandOvershoot(destAfter, floor, ceiling) };
            })
            .sort((a, b) => a.total - b.total || a.destAfter - b.destAfter)[0];
          if (best.total >= currentTotal) continue;
          moveItem(item, sourceDay, best.d);
          item.day = best.d;
          movedAny = true;
          break;
        }
      });
    if (!movedAny) break;
  }
}

// The timer alert fires at the card's planned time (plannedMinutesFor,
// lib/plannedMinutes.js: Pass 137's one price for a card, the same one the card
// shows as "planned about N min"), but never sooner than this many minutes into
// the timer: a chunk planned at 2 or 3 minutes would otherwise tell the learner
// they had "been on it a while" almost at once (the owner's floor, 2026-11-16).
// It lives here and not in plannedMinutesFor because the planned time is a price
// the card shows as it is, and only the alert needs a floor.
export const TIMER_ALERT_FLOOR_MINUTES = 5;

// Minutes into a running timer at which a card's alert shows: its planned
// time, held to at least TIMER_ALERT_FLOOR_MINUTES. null for a card the plan
// puts no price on (a section run-through), which never alerts.
//
// `share` is what a review costs against learning (`reviewPriceShare(piece)`; the review
// price pass, 2026-12): the card passes it for a live review card of a piece on review model 2,
// so the alert follows the planned time the card shows. The floor is applied AFTER the
// share, so a short review still waits 5 minutes. Left out it is 1: a learning card, a
// join's or combo's own price, a piece on today's plan.
export function timerAlertMinutes(chunk, share = 1) {
  const planned = plannedMinutesFor(chunk, share);
  return planned == null ? null : Math.max(TIMER_ALERT_FLOOR_MINUTES, planned);
}

/* ------------------------------------------------------------------ */
/*  Review model v2: the switch and the next-day touch (Pass 138)       */
/* ------------------------------------------------------------------ */

// `piece.reviewModel`: null/undefined = today's review plan, 2 = the
// overhaul (docs/Algorithms.md#review-model-v2-planned). Never set by a
// load, never part of the Settings form (lib/pieceEdit.js), changed only by
// Settings' "Update this piece's review plan" button and its way back.
export const REVIEW_MODEL_V2 = 2;
export function isReviewModelV2(piece) {
  return !!piece && piece.reviewModel === REVIEW_MODEL_V2;
}

// What a review costs against learning the same chunk (the review price pass, the owner's
// word 2026-12-05): REVIEW_PRICE_SHARE (0.7) on review model 2, exactly 1 for every other
// piece, so a piece on today's plan prices a review as it always has (x * 1 is x). This is the
// ONE place that decides it. The five readers of a review's price go through it and must keep
// agreeing: computeTimeline's `reviewEffortOf`, computeDueReviews / computeDueOnDate
// (lib/maintenance.js), the minutes plan's simulated learner (lib/minutesPlan.js),
// test/review-sim-helper.mjs, and the practice card (`plannedMinutesFor` / `timerAlertMinutes`,
// handed the share by DayChecklist and TodayTab's due list). test/review-price.test.mjs fails
// when one of them stops agreeing with the others.
export function reviewPriceShare(piece) {
  return isReviewModelV2(piece) ? REVIEW_PRICE_SHARE : 1;
}

// The calendar date a logged session happened on. Sessions saved before
// `loggedDate` existed carry only `loggedAt` (an epoch time); a session with
// neither has no usable date, and callers treat that as "can't tell".
function sessionDateOf(session) {
  if (!session) return null;
  if (session.loggedDate) return session.loggedDate;
  return session.loggedAt ? isoDateFromEpoch(session.loggedAt) : null;
}

// Review model v2, rule 3: does this chunk call for a next-day touch, and has
// it had one? null = no touch applies. Otherwise { afterDate, touched }:
// `afterDate` is the calendar date of the chunk's learning session (its first
// logged one), or null while the chunk has never been logged (the plan view
// promises a touch only for a Difficult chunk then, the one case known
// before the first session); `touched` is true once the chunk has been
// practised on a LATER day than its learning session (a same-day re-attempt
// is not a touch), by `tier1Done` or, for data from before the switch, by
// the sessions themselves.
//
// A touch is called for by a Difficult chunk, or by any chunk whose learning
// session was not a Full pass (an unknown outcome does not count as "not a
// Full pass"). Base practice chunks only: transitions and combos keep
// today's first-touch rule until Pass 141 turns them into forms a chunk's
// review takes. A chunk flagged for re-learning has no reviews at all (the
// Pass 11 rule), so no touch either.
export function nextDayTouchState(piece, chunk, entry) {
  if (!isReviewModelV2(piece) || !chunk || chunk.kind !== "section") return null;
  const e = entry || {};
  if (e.needsRelearning) return null;
  const logged = loggedSessions(e.sessions);
  const isDifficult = chunk.difficultyLabel === "hard";
  if (logged.length === 0) return isDifficult ? { afterDate: null, touched: false } : null;
  const learning = logged[0];
  const afterDate = sessionDateOf(learning);
  if (!afterDate) return null;
  const outcome = sessionOutcome(learning);
  const notFullPass = outcome != null && outcome !== "pass";
  if (!isDifficult && !notFullPass) return null;
  const touched =
    e.tier1Done === true ||
    logged.some((s) => {
      const d = sessionDateOf(s);
      return d != null && d > afterDate;
    });
  return { afterDate, touched };
}

// The value to store as `tier1Done` after a session is logged (or a
// provisional one confirmed). `passedThrough` is whatever
// computeLadderAdvance handed back, which is returned untouched for a piece
// on today's plan, so nothing changes for it. On the new plan the first
// session on a LATER day than the chunk's learning session is its touch, and
// sets the flag. `sessionDate` is the date the practice happened on.
export function tier1DoneAfterSession(piece, prevEntry, passedThrough, sessionDate) {
  if (!isReviewModelV2(piece) || passedThrough === true) return passedThrough;
  const logged = loggedSessions(prevEntry && prevEntry.sessions);
  if (!logged.length) return passedThrough;
  const firstDate = sessionDateOf(logged[0]);
  if (firstDate && sessionDate && sessionDate > firstDate) return true;
  return passedThrough;
}

/* ------------------------------------------------------------------ */
/*  Review model v2: what a session counts for (Pass 139)               */
/* ------------------------------------------------------------------ */

// Passes a base chunk needs to leave `stage` (rule 1's table, or the owner's
// override), for a piece on review model 2. null for any other piece, for a
// chunk that is not a base practice chunk (transitions and combos keep
// `graduationPasses` until Pass 141 turns them into forms), and for Holding.
function passesNeededOnModelTwo(piece, chunk, stage) {
  if (!isReviewModelV2(piece) || !chunk || chunk.kind !== "section") return null;
  return resolvePassesNeeded(
    { stage, difficultyLabel: chunk.difficultyLabel, daysToLearn: piece.daysToLearn, scheduleMode: piece.scheduleMode },
    piece.ladderConfig
  );
}

// What the Piece Map, Daily Practice and revival cards show as "N/M to next
// stage": M for the chunk's current stage, or null (the card then reads the
// piece's own `graduationPasses`, as before).
export function passesNeededForChunk(piece, chunk, entry) {
  const stage = entry && STAGES.includes(entry.stage) ? entry.stage : "stabilizing";
  return passesNeededOnModelTwo(piece, chunk, stage);
}

// The ladder line a card shows ("Building, 2/3 to Steady, next review ..."):
// formatLadderStatus with the pass table's count for this chunk and, on the new
// review plan, where `asOfDate` sits in the review's window. One function so the
// four screens that show it (a Daily Practice card, Interleaved, Piece Map and
// the revival reassessment) cannot disagree.
export function ladderStatusFor(piece, chunk, entry, asOfDate) {
  const window = chunk && chunk.kind === "section" ? reviewWindowStatus(piece, entry, asOfDate) : null;
  return formatLadderStatus(entry, piece.ladderConfig, asOfDate, passesNeededForChunk(piece, chunk, entry), window);
}

// `{ stabilizing: n, settling: n }` for the tempo projection
// (simulateTempoConvergence), or null for a piece or chunk that doesn't use
// the table.
export function passesNeededByStageFor(piece, chunk) {
  const out = {};
  for (const stage of PASS_TABLE_STAGES) {
    const n = passesNeededOnModelTwo(piece, chunk, stage);
    if (n == null) return null;
    out[stage] = n;
  }
  return out;
}

// The third argument computeLadderAdvance takes (lib/ladder.js documents each
// field). null for a piece on today's plan and for any chunk that is not a
// base practice chunk, and then the ladder behaves exactly as it always has.
//
// A chunk moves up only on its own turn (rule 2), and its turn is the day its
// next review is due. So `canPromote` is false
//   - for the chunk's first logged session (its learning session counts as its
//     first pass, but never promotes, even where the table says 1), and
//   - for any session logged BEFORE the date in `nextDueDate`: a repeat on the
//     learning day, the next-day touch, a repeat on the touch's day, or an
//     early look the day after learning. Passes are still counted; the chunk
//     moves up at its first session on or after that date (a late review is
//     slack, never a failure, so being late never blocks it).
// Decided by the owner 2026-11-17 (option 2 of her two open edge cases), in
// place of three separate patches (learning day, touch, touch day); see
// Decisions.md, Pass 139. A chunk with no `nextDueDate` (older data) is not
// held back by it.
//
// `maxCredit` is 1 for the next-day touch (rule 3): the first session on a
// later day for a chunk that owes one, logged before its return date, counts
// as exactly one pass even when strong.
// `sessionDate` is the calendar date the practice happened on.
export function ladderContextFor(piece, chunk, prevEntry, sessionDate) {
  if (!isReviewModelV2(piece) || !chunk || chunk.kind !== "section") return null;
  const e = prevEntry || {};
  const stage = STAGES.includes(e.stage) ? e.stage : "stabilizing";
  const passesNeeded = passesNeededOnModelTwo(piece, chunk, stage);
  const logged = loggedSessions(e.sessions);
  let canPromote = true;
  let maxCredit = null;
  if (logged.length === 0) {
    canPromote = false;
  } else {
    const beforeDue = !!(e.nextDueDate && sessionDate && sessionDate < e.nextDueDate);
    if (beforeDue) canPromote = false;
    const touch = nextDayTouchState(piece, chunk, e);
    if (touch && !touch.touched && touch.afterDate && sessionDate && sessionDate > touch.afterDate && (beforeDue || !e.nextDueDate)) {
      maxCredit = 1;
    }
  }
  // Pass 140: the next review gets a window (rule 6), not one date.
  return { passesNeeded, canPromote, maxCredit, reviewWindow: reviewWindowContextFor(piece, chunk) };
}

// The settings a review window is worked out from (computeLadderAdvance's
// `reviewWindow`, simulateTempoConvergence's fifth argument): the plan's length
// (90 days for a plan set by minutes per day) and the Holding maximum. null for a
// piece on today's plan and for anything but a base practice chunk, which keep
// their single due date.
export function reviewWindowContextFor(piece, chunk) {
  if (!isReviewModelV2(piece) || !chunk || chunk.kind !== "section") return null;
  return { planDays: reviewPlanDays(piece.daysToLearn, piece.scheduleMode), holdingMaxDays: effectiveHoldingMaxDaysV2(piece.ladderConfig) };
}

/* ------------------------------------------------------------------ */
/*  Review model v2: windows, placement, worst first (Pass 140)         */
/*  docs/Algorithms.md#review-model-v2-planned, rules 6 to 8.           */
/* ------------------------------------------------------------------ */

// A chunk that has had its third review (its learning session plus three
// reviews) is "established": rule 7 protects a third of each day for new
// material and for chunks that have not had their third review yet.
export const ESTABLISHED_AFTER_SESSIONS = 4;

// Where a plan day sits in a review's window, for the card's label: null when
// the piece is not on the new review plan, the chunk has no window (a single
// day, or saved before the windows) or the day is before the window opens;
// otherwise `{ status: "available", latestDate }` from the earliest day
// (`nextDueDate`) and `{ status: "due", latestDate }` from the latest
// (`dueByDate`). `date` is a calendar date. Never "late" or "overdue" in words:
// a review past its latest day is slack, not a failure.
export function reviewWindowStatus(piece, entry, date) {
  if (!isReviewModelV2(piece) || !entry || !entry.nextDueDate || !date) return null;
  const latest = effectiveDueByDate(entry);
  if (!latest || latest <= entry.nextDueDate) return null;
  if (date >= latest) return { status: "due", latestDate: latest };
  if (date >= entry.nextDueDate) return { status: "available", latestDate: latest };
  return null;
}

// Rule 8, worst first: the order reviews are done in on a day. A review whose
// last logged session was Needs rework comes first, then a Partial pass; then
// the chunk furthest below its target tempo; then the earlier stage; then the
// one that has waited longest past its earliest day. Ties fall back to measure
// order so the list reads front to back through the piece. (Pass 149 will add
// "ran long last time" between the tempo gap and the stage.) Returns a number
// to sort ascending.
const OUTCOME_RANK = { fail: 0, "soft-miss": 1 };
export function reviewPriorityParts(piece, chunk, entry, asOfDate) {
  const e = entry || {};
  const logged = loggedSessions(e.sessions);
  const last = logged.length ? sessionOutcome(logged[logged.length - 1]) : null;
  const target = e.targetBPM != null ? e.targetBPM : piece && piece.targetBPM != null ? piece.targetBPM : null;
  const tempoGap = target != null && e.practiceBPM != null && target > 0 ? Math.max(0, (target - e.practiceBPM) / target) : 0;
  const stageRank = Math.max(0, STAGES.indexOf(e.stage));
  const overdue = e.nextDueDate && asOfDate ? Math.max(0, daysBetweenInclusive(e.nextDueDate, asOfDate) - 1) : 0;
  return { outcomeRank: last in OUTCOME_RANK ? OUTCOME_RANK[last] : 2, tempoGap, stageRank, overdue, start: chunk ? chunk.start : 0 };
}
export function compareReviewPriority(a, b) {
  return a.outcomeRank - b.outcomeRank || b.tempoGap - a.tempoGap || a.stageRank - b.stageRank || b.overdue - a.overdue || a.start - b.start;
}

// How far above the lightest day in its window a day may be and still count as
// tied with it, in average days' worth of minutes (the placement's `target`), so
// that "ties go to the earlier day" reaches near ties too. 0 is the rule as the
// card for Pass 140 words it (strictly the lightest day, exact ties earlier).
// Measured on the real code in 48 plans (Decisions.md, "Review model, Pass 140
// build"): the literal rule leaves 91% of chunks in Holding at the plan's end,
// 2 gives 98% at the same evenness (0.41 against 0.41) and 1% more total time,
// and always taking the earliest day gives 100% but is less even (0.44) and 12%
// more time. A hand-picked number: Research.md.
export const PLACEMENT_NEAR_TIE_SHARE = 2;

// Rule 7, placement. Each item is one review with a window [earliestDay,
// latestDay] (plan day numbers). Each goes on the lightest day inside its window
// (ties, and near ties, to the earlier day), never before its earliest day, and is forced onto
// its latest day when no day has room. Closed windows (latest day before
// `asOfDay`) are placed on the first practice day on or after `asOfDay`.
//
// `established` items are limited by the protected third: on a day, they may use
// only what the target leaves after max(a third of the target, the protected
// work already there) while protected work is still waiting (day <=
// `protectedUntil`), and what the target leaves after the protected work there
// once none is waiting (the held-back third goes back to reviews); a day with no
// room is skipped, and an item that finds none
// in its window may slip past its latest day by up to `slipDays` (two of its
// stage's gaps) to a day that has room, else it is forced onto its latest day.
// Other items go to the lightest day in the window with no cap.
//
// `practiceDays` are the plan's days that can hold a review, ascending; `loadOf`
// and `protectedOf` give each day's minutes already placed (all work, and the
// protected share of it). Returns a Map from item id to day number; an item with
// no day left in the plan is absent (the live due list covers it, as it does
// for any review that falls past the plan's end).
export function placeWindowedReviews({ items, practiceDays, loadOf, protectedOf, target, asOfDay = 1, protectedUntil = 0, nearTie = 0 }) {
  const load = new Map(practiceDays.map((d) => [d, loadOf(d)]));
  const prot = new Map(practiceDays.map((d) => [d, protectedOf(d)]));
  const est = new Map(practiceDays.map((d) => [d, 0]));
  const firstOnOrAfter = (day) => practiceDays.find((d) => d >= day);
  const planned = items.map((it) => {
    const closed = it.latestDay < asOfDay;
    const lo = firstOnOrAfter(Math.max(it.earliestDay, asOfDay));
    let hi = null;
    for (const d of practiceDays) if (d >= (lo == null ? Infinity : lo) && d <= it.latestDay) hi = d;
    return { it, closed, lo, hi: closed ? lo : hi != null ? hi : lo };
  });
  // Forced (closed) windows first, then the nearest latest day, then worst first.
  planned.sort((a, b) => (a.closed === b.closed ? 0 : a.closed ? -1 : 1) || (a.hi == null ? Infinity : a.hi) - (b.hi == null ? Infinity : b.hi) || compareReviewPriority(a.it.priority, b.it.priority));
  const capacity = (d) => Math.max(0, target - (d <= protectedUntil ? Math.max(target / 3, prot.get(d)) : prot.get(d)));
  const placements = new Map();
  for (const { it, closed, lo, hi } of planned) {
    if (lo == null) continue;
    const inWindow = practiceDays.filter((d) => d >= lo && d <= hi);
    const days = inWindow.length ? inWindow : [lo];
    const lightest0 = (list) => list.reduce((best, d) => (best == null || load.get(d) < load.get(best) ? d : best), null);
    // The earliest day no more than `nearTie` average days' worth of minutes above the lightest one.
    const lightest = (list) => {
      const floor = load.get(lightest0(list));
      return list.find((d) => load.get(d) <= floor + nearTie * target + 1e-9);
    };
    let chosen;
    if (closed || !it.established) {
      chosen = lightest(days);
    } else {
      const fits = days.filter((d) => est.get(d) + it.size <= capacity(d));
      if (fits.length) chosen = lightest(fits);
      else {
        const slipTo = hi + Math.max(0, it.slipDays || 0);
        const slipFits = practiceDays.filter((d) => d > hi && d <= slipTo && est.get(d) + it.size <= capacity(d));
        chosen = slipFits.length ? lightest(slipFits) : hi;
      }
    }
    placements.set(it.id, chosen);
    load.set(chosen, load.get(chosen) + it.size);
    if (it.established) est.set(chosen, est.get(chosen) + it.size);
    else prot.set(chosen, prot.get(chosen) + it.size);
  }
  return placements;
}

// Rule: the whole piece gets introduced within the first half of the
// learning days. The back half mixes review, seam transitions, and
// hard-section focus blocks (entered from a different point than the
// original chunk boundary) instead of sitting empty until a final
// run-through.
export function computeTimeline(piece, chunkSet, options = {}) {
  const { practiceChunks, transitions, combos, all } = chunkSet;
  // Pass 140: for a piece on review model 2 a review has a window, and where it
  // goes inside the window depends on which days are still ahead, so the plan
  // needs to know today. `options.asOfDay` is today's plan day; left out, a
  // piece on model 2 reads the clock (elapsedDay) and a piece on today's plan
  // never looks at it, so its timeline stays a pure function of the piece.
  const reviewModelV2 = isReviewModelV2(piece);
  const asOfDay = options.asOfDay != null ? options.asOfDay : reviewModelV2 ? elapsedDay(piece) : 1;

  // Pass 91 (experimental v1) — a chunk with a trouble spot flagged at setup
  // (focusSpotGate's fromSetup rule, above) is held out of introduction
  // placement entirely: no day, no introducedDay, exactly as if it weren't
  // part of the piece yet. `introducibleChunks` — not raw `practiceChunks`
  // — is what every piece of the placement math below actually spreads
  // across; a gated chunk's effort must not eat into the budget every other
  // chunk is being spread over, or the whole front-half boundary math would
  // be sized for work that isn't actually being introduced this recompute.
  const troubleSpotGatedIds = new Set(
    practiceChunks.filter((c) => focusSpotGate(piece.progress[c.id]).gatesIntroduction).map((c) => c.id)
  );
  const troubleSpotResolvedIds = new Set(
    practiceChunks.filter((c) => focusSpotGate(piece.progress[c.id]).allResolved).map((c) => c.id)
  );
  const introducibleChunks = practiceChunks.filter((c) => !troubleSpotGatedIds.has(c.id));

  const totalDays = Math.max(1, Number(piece.daysToLearn) || 1);
  const restFlags =
    options.restFlags && options.restFlags.length === totalDays ? options.restFlags : computeRestDayFlags(totalDays, piece.practiceDaysPerWeek);

  // Calendar day numbers (1-based) that are actually available for
  // practice — everything else in this function walks *this* list instead
  // of the raw 1..totalDays range, so rest days never get content placed
  // on them and every "next day"/"spread across" computation automatically
  // skips over them.
  const activeDays = [];
  for (let i = 0; i < totalDays; i++) if (!restFlags[i]) activeDays.push(i + 1);
  if (!activeDays.length) activeDays.push(totalDays);

  // Pass 151: `keepFinalDay` asks for the run-through day with any number of days
  // left, as long as a learning day comes before it for what still has to be placed.
  const consolidationDays = activeDays.length >= (options.keepFinalDay ? 2 : 5) ? 1 : 0;
  const consolidationDay = consolidationDays ? activeDays[activeDays.length - 1] : null;
  const learningDaysCalendar = consolidationDays ? activeDays.slice(0, -1) : activeDays;
  const learningDays = learningDaysCalendar[learningDaysCalendar.length - 1];

  const days = Array.from({ length: totalDays }, (_, i) => ({
    dayNumber: i + 1,
    type: restFlags[i] ? "rest" : i + 1 === consolidationDay ? "consolidation" : "learning",
    newChunkIds: [],
    specialChunkIds: [],
    reviewChunkIds: [],
    minutes: 0,
  }));

  const introducedDay = {};

  // Built early (Pass 90) — previously constructed after transitions/combos
  // were placed, but Phase A.5's introduction-load smoothing below needs it
  // (and minutesFor) before any of that exists. `all` (practiceChunks +
  // transitions + combos) is already fully generated on chunkSet by this
  // point, so nothing here depends on introducedDay/placement being final.
  const chunkById = Object.fromEntries(all.map((c) => [c.id, c]));
  // A review is priced the same as introducing the chunk fresh (on today's plan; on
  // review model 2 it is REVIEW_PRICE_SHARE of that, see `reviewShare` below) —
  // chunk.effort * EFFORT_TO_MIN, same formula for all three roles, and the
  // same rate computeDueReviews (lib/maintenance.js) already uses for its
  // live due-review estimate. Previously reviewMin used a flat 3
  // minutes/touch regardless of the chunk's own difficulty, which
  // undercounted how long a hard chunk's review actually takes and could
  // make a minutes-mode plan's day count come out too optimistic once
  // review load was folded in (see computeDaysNeededForMinutesPerDay below,
  // which had the same flat-rate assumption baked into its day-count math).
  // Pass 141: on review model 2 a return takes a form (the chunk, a join with a
  // neighbour, a combo), and a form is priced at its own measures: a join's first
  // appearance is a review, not new material, and a combo covers more than the
  // chunk. The form of a chunk's NEXT return is read from its logged sessions
  // (lib/reviewForms.js), once per chunk per recompute. A touch (before the first
  // return) is a plain chunk return, which is what the rotation starts with.
  // Every other piece prices a review at the chunk's effort, as before.
  // Review price pass: on model 2 every review (a return in its form, or the next-day
  // touch) costs `reviewShare` of the learning price (0.7); `reviewShare` is exactly 1 for
  // every other piece, which keeps today's plan byte-identical.
  const reviewShare = reviewPriceShare(piece);
  const reviewEffortCache = {};
  const reviewEffortOf = (id) => {
    const c = chunkById[id];
    if (!reviewModelV2 || !c || c.kind !== "section") return c.effort * reviewShare;
    if (!(id in reviewEffortCache)) reviewEffortCache[id] = nextReturnEffort(c, chunkSet, piece.progress) * reviewShare;
    return reviewEffortCache[id];
  };
  const minutesFor = (d) => {
    const newMin = d.newChunkIds.reduce((s, id) => s + chunkById[id].effort * EFFORT_TO_MIN, 0);
    const specialMin = d.specialChunkIds.reduce((s, id) => s + chunkById[id].effort * EFFORT_TO_MIN, 0);
    const reviewMin = d.reviewChunkIds.reduce((s, id) => s + reviewEffortOf(id) * EFFORT_TO_MIN, 0);
    // Pass 142: an early whole-piece run-through is time on the day, so the day's
    // total and every load check (smoothing, the placement of windowed reviews)
    // count it. Only a day of a review model 2 piece ever carries the field.
    return newMin + specialMin + reviewMin + (d.runThroughMinutes || 0);
  };
  // Both close over `introductionTierById`, assigned a few lines below by
  // sortPracticeChunksForIntroduction — safe, since neither is actually
  // called until after that assignment runs (Phase A.5 onward).
  const priorityOf = (id) => (introductionTierById[id] != null ? introductionTierById[id] : 3);
  const sizeOf = (id) => chunkById[id].effort * EFFORT_TO_MIN;

  const halfPointCount = Math.max(1, Math.min(learningDaysCalendar.length, Math.ceil(learningDaysCalendar.length * 0.5)));
  const halfPoint = learningDaysCalendar[halfPointCount - 1];
  const frontDays = learningDaysCalendar.slice(0, halfPointCount);
  const backDays = learningDaysCalendar.slice(halfPointCount);

  // Snaps a raw calendar-day offset forward to the next actual practice
  // day, capping at `learningDays` (the last day before consolidation) —
  // used for transitions/combos, which should still happen even if their
  // "ideal" day landed on a rest day, just as soon as possible after.
  const snapCapped = (rawDay) => {
    for (const d of learningDaysCalendar) if (d >= rawDay) return d;
    return learningDays;
  };
  // Same snap, but drops the item entirely (returns null) once past the
  // learning window, rather than clamping — matches the original "reviews
  // past the plan's end just don't happen" behavior.
  const snapOrDrop = (rawDay) => {
    for (const d of learningDaysCalendar) if (d >= rawDay) return d;
    return null;
  };

  // Spread new-chunk introduction evenly across the front-half *practice*
  // days (by total effort / halfPointCount) instead of greedily filling
  // each day to piece.minutesPerDay and moving on. Filling-to-budget tends
  // to finish early, cramming most of the piece into just the first few
  // days — which then makes their transitions and spaced reviews all land
  // on the same handful of later days too. Spreading introduction itself
  // out is what actually prevents that pile-up; it's still fully
  // introduced by halfPoint.
  //
  // Cumulative-boundary assignment, not a per-day-reset accumulator: each
  // front day owns an equal proportional slice of totalNewEffort
  // (boundary[i] = totalNewEffort * (i+1) / numFrontDays), and a chunk goes
  // to whichever slice it falls into by where it starts (its running total
  // *before* being added), walked forward with a running total that's
  // never reset. A reset-per-day accumulator capped at the last front day
  // (the previous version of this loop) has no way to correct for its own
  // drift — any chunk that doesn't evenly divide into a day's target just
  // keeps accumulating, and once dayIdx hits the final front day it can't
  // advance further, so all of that drift piles onto whatever's left.
  // Anchoring each day's boundary to the whole remaining total instead of
  // to however much the previous day happened to absorb is what actually
  // prevents that pile-up. Using the chunk's *start* rather than its
  // midpoint for the comparison matters too: the running total is 0 before
  // the very first chunk, which is always less than a positive boundary,
  // so day one always gets at least the first chunk regardless of how
  // large a single chunk's effort is relative to the per-day slice — a
  // midpoint comparison can push even the first chunk past day one's
  // boundary and leave it empty, found while testing this fix (a 3-chunk
  // piece spread across 7 front days left day one with nothing introduced
  // at all). This boundary math is untouched by which order chunks are fed
  // into it — as of Pass 89, that's introOrder (difficulty-first, see
  // sortPracticeChunksForIntroduction above), not raw measure order; this
  // loop only decides which day a chunk lands on, never the sequence it's
  // considered in.
  const totalNewEffort = introducibleChunks.reduce((s, c) => s + c.effort, 0);
  const numFrontDays = frontDays.length;
  const { order: introOrder, tierById: introductionTierById } = sortPracticeChunksForIntroduction(
    introducibleChunks,
    troubleSpotResolvedIds
  );
  let dayIdx = 0;
  let runningEffort = 0;
  introOrder.forEach((chunk) => {
    while (dayIdx < numFrontDays - 1 && runningEffort >= (totalNewEffort * (dayIdx + 1)) / numFrontDays) {
      dayIdx++;
    }
    const day = frontDays[dayIdx];
    days[day - 1].newChunkIds.push(chunk.id);
    introducedDay[chunk.id] = day;
    runningEffort += chunk.effort;
  });

  // Pass 90, Phase A.5 — settle introduction-bucket load *before* anything
  // else is computed off it. transitions/combos below compute their own
  // placement directly from introducedDay, and Tier 1/2 reviews after that
  // do the same — so if a chunk's introduction day could still move once
  // those exist, whatever was already anchored to its old day would go
  // stale. Confirmed before building (see docs/Decisions.md#scheduling):
  // settle introduction first, rather than letting a later, broader pass
  // move a chunk and then having to re-derive everything anchored to it —
  // this codebase has no existing mechanism for that kind of reflow, and
  // building one would be a meaningfully bigger, riskier piece of new
  // logic than sequencing this one phase earlier. Scoped to frontDays only
  // (introduction never lands anywhere else), measured against the
  // introduction-only average over just those days — at this exact point
  // nothing else has been placed on any day yet, so `minutesFor` already
  // reads as introduction-only without needing a separate load function.
  const frontIntroAvg = frontDays.length
    ? frontDays.reduce((s, d) => s + minutesFor(days[d - 1]), 0) / frontDays.length
    : 0;
  const introBand = scheduleBand(piece, frontIntroAvg);
  const introItems = introducibleChunks.map((c) => ({ id: c.id, day: introducedDay[c.id], minDay: frontDays[0] || 1, priority: priorityOf(c.id), size: sizeOf(c.id) }));
  smoothOverloadedDays({
    dayNumbers: frontDays,
    items: introItems,
    loadFor: (d) => minutesFor(days[d - 1]),
    ceiling: introBand.ceiling,
    floor: introBand.floor,
    hasItem: (d, id) => days[d - 1].newChunkIds.includes(id),
    moveItem: (item, from, to) => {
      const list = days[from - 1].newChunkIds;
      list.splice(list.indexOf(item.id), 1);
      days[to - 1].newChunkIds.push(item.id);
      introducedDay[item.id] = to;
    },
  });

  const sectionsEndDay = halfPoint;

  // A transition whose BOTH flanking chunks are missing from introducedDay
  // — not "not yet reached," genuinely absent from this call's own
  // practiceChunks entirely — only happens in one shape: this is a
  // reschedule's remainder sub-schedule (computeEffectiveTimeline), and
  // both flanks were already practiced *before* the reschedule, so they
  // were excluded from remainingChunks and never passed into this
  // particular computeTimeline call at all. That's structurally
  // unreachable in the ordinary, whole-piece call this function also
  // serves — there every chunk (and so every transition's flanks) gets an
  // introducedDay from the loop above, by construction. Precomputed
  // before the loop below runs, since introducedDay only holds chunk
  // entries at this point — a transition never affects another
  // transition's readiness.
  //
  // Reported live: every such transition fell back to the exact same
  // `readyDay = sectionsEndDay` default, piling all of them onto one
  // single day (confirmed: 9 transitions, 90 minutes, one day, while
  // neighboring days sat empty). Pass 90's smoothOverloadedDays pass below
  // (merged in after this fix first shipped) helps but isn't enough on its
  // own for a pile-up this size — confirmed by running this exact fixture
  // through it directly: bounded to 3 passes, one relocation per
  // overloaded day per pass, it can only ever peel a handful of items off
  // the single worst day (tested: 7 of 9 transitions were still stuck on
  // one day afterward), not fully resolve a many-onto-one pile-up. Spread
  // pre-emptively here instead, the same way the combos loop below already
  // spreads its own analogous "readyDay unknown" fallback via
  // `i % candidates.length` — not a new pattern for this file, and not the
  // index-based-spread-replacing-real-readiness mistake the comment on
  // this file's own CLAUDE.md entry warns against: a transition with at
  // least one tracked flank, or one gated by a trouble spot (below), is
  // completely untouched by this and still schedules strictly off that
  // flank's own real introduction day, exactly as before. This only
  // reaches a transition that has no real per-run readiness signal to
  // begin with — the previous behavior already fell back to an arbitrary
  // default for it, just not a spread one. Still fed into transitionItems
  // below (minDay pinned to the first learning day, since it has no real
  // readiness floor to respect) so the final smoothing pass can still
  // nudge it further if its spread-assigned day happens to be overloaded
  // for other reasons.
  const orphanedTransitionIds = new Set(
    transitions
      .filter((t) => !introducedDay[t.linkedIds[0]] && !introducedDay[t.linkedIds[1]])
      .map((t) => t.id)
  );
  let orphanedTransitionIdx = 0;

  const transitionItems = [];
  // Pass 141: on review model 2 a transition and a combo are not tasks of their
  // own. They get no introduction day, so the review loops below (which skip a
  // chunk with no introducedDay) never place them either; a chunk's return takes
  // their form instead (lib/reviewForms.js). Whatever progress they already hold
  // is kept as history.
  (reviewModelV2 ? [] : transitions).forEach((t) => {
    // Pass 91 (experimental v1) — a transition seams two flanking chunks
    // together, so it can't honestly be placed while either one is gated by
    // a focus spot — checked via troubleSpotGatedIds specifically, NOT via
    // "does either linked chunk lack an introducedDay," which is also true
    // of an unrelated, pre-existing case this must not disturb: a
    // rescheduled remainder's linkedIds can point at an already-completed
    // chunk that simply isn't in this chunk set at all anymore, and the
    // `|| sectionsEndDay` fallback right below is exactly what lets that
    // "stuck" transition still get placed instead of stranded (see
    // test/scheduling.test.mjs's "stuck, never-logged transition" cases) —
    // confirmed the hard way, by first writing this guard too broadly and
    // watching those tests fail.
    if (troubleSpotGatedIds.has(t.linkedIds[0]) || troubleSpotGatedIds.has(t.linkedIds[1])) return;
    if (orphanedTransitionIds.has(t.id)) {
      const day = learningDaysCalendar[orphanedTransitionIdx % learningDaysCalendar.length];
      orphanedTransitionIdx++;
      days[day - 1].specialChunkIds.push(t.id);
      introducedDay[t.id] = day;
      transitionItems.push({ id: t.id, minDay: learningDaysCalendar[0], day });
      return;
    }
    const readyDay = Math.max(
      introducedDay[t.linkedIds[0]] || sectionsEndDay,
      introducedDay[t.linkedIds[1]] || sectionsEndDay
    );
    const day = snapCapped(readyDay + 1);
    days[day - 1].specialChunkIds.push(t.id);
    introducedDay[t.id] = day;
    transitionItems.push({ id: t.id, minDay: readyDay + 1, day });
  });

  const comboItems = [];
  (reviewModelV2 ? [] : combos).forEach((c, i) => {
    // Pass 91 (experimental v1) — same reasoning, and same troubleSpotGatedIds-
    // not-introducedDay guard, as the transitions loop just above. A combo
    // is anchored to a single hard chunk (linkedIds[0]), and that's exactly
    // the kind of chunk likely to carry a flagged focus spot, so this is a
    // live case, not a theoretical one.
    if (troubleSpotGatedIds.has(c.linkedIds[0])) return;
    const readyDay = introducedDay[c.linkedIds[0]] || sectionsEndDay;
    const earliest = snapCapped(Math.max(sectionsEndDay + 1, readyDay + 1));
    const pool = backDays.length ? backDays.filter((d) => d >= earliest) : [];
    const candidates = pool.length ? pool : [learningDays];
    const day = candidates[i % candidates.length];
    days[day - 1].specialChunkIds.push(c.id);
    introducedDay[c.id] = day;
    comboItems.push({ id: c.id, minDay: earliest, day });
  });

  // Tier 1 / Tier 2 review placement — Repertoire-Lifecycle.md's
  // "Introduction-window review scheduling: Tier 1 / Tier 2". Replaces the
  // old fixed REVIEW_OFFSETS/adaptiveReviewOffsets placement: each chunk's
  // *next* review is now driven by the maintenance ladder
  // (computeLadderAdvance, lib/ladder.js) instead of a fixed 1/3/7/14-day
  // schedule computed once at introduction, so at most one upcoming review
  // per chunk comes out of a given recompute (the ladder only ever knows
  // its *next* due date, not a whole future schedule) — this function is
  // already rerun on every piece change (see Architecture.md), so that's
  // sufficient to keep it current as sessions get logged.

  // Tier 1 — a one-time, near-mandatory first-touch review for a chunk
  // that's genuinely never been logged (ChunkProgress.stage still null —
  // Data-Model.md — AND no session history at all). Placed immediately
  // after introduction (day + 1), snapped forward off a rest day via
  // snapCapped, which — unlike snapOrDrop below — clamps into the plan
  // rather than dropping, so Tier 1 always lands somewhere. Deliberately
  // NOT part of the smoothing pass below: per the design, Tier 1 is where
  // schedule pressure does *not* get absorbed, so once placed it never
  // moves, unlike Tier 2.
  //
  // stage:null alone is NOT enough to mean "never touched": migration
  // (backfillProgressLadderState, storage.js) sets stage:null on every
  // pre-existing progress entry that predates the ladder, including a
  // chunk with a long, real session history logged before this feature
  // existed. Without the sessions-history check, a heavily-practiced
  // legacy chunk would be told to do a "first touch" review as if it had
  // never been played — confirmed as a real bug (Codex review) on any
  // already-in-use piece the first time this scheduling model runs. A
  // chunk in that state simply gets no review placed until it's next
  // logged, at which point handleLogSession (App.jsx) gives it real
  // ladder state and it starts taking the Tier 2 path below like any
  // other chunk on the ladder.
  //
  // Pass 138 — review model v2 replaces this rule for a BASE PRACTICE chunk
  // on a piece whose reviewModel is 2 (nextDayTouchState, above): the touch
  // is placed for a Difficult chunk or one whose learning session was not a
  // Full pass, and it no longer vanishes once the introduction is logged.
  // It sits on the day after the date the chunk was actually learned (the
  // planned day while it has never been logged). A touch the learner skips
  // is dropped quietly: the chunk has a nextDueDate by then, so
  // withLiveReviewStatus treats a past-day touch as stale and lets the
  // ordinary return take over (a late review is slack, never a failure).
  // Once done it stays on its own day, so the checked-off card and its Undo
  // stay where the learner logged it. Transitions and combos, and every
  // piece on today's plan, keep the rule above unchanged.
  all.forEach((chunk) => {
    const start = introducedDay[chunk.id];
    if (!start) return;
    const entry = piece.progress[chunk.id] || {};
    if (isReviewModelV2(piece) && chunk.kind === "section") {
      const touch = nextDayTouchState(piece, chunk, entry);
      if (!touch) return;
      const rawDay = touch.afterDate ? daysBetweenInclusive(piece.startDate, addDaysISO(touch.afterDate, 1)) : start + 1;
      if (rawDay == null) return;
      const touchDay = snapCapped(rawDay);
      if (touch.touched && !(entry.doneDays || []).includes(touchDay)) return;
      // The ordinary return can land on the same day (long runs of rest
      // days): one card that day covers both.
      if (entry.stage != null && entry.nextDueDate) {
        const dueRaw = daysBetweenInclusive(piece.startDate, entry.nextDueDate);
        if (dueRaw != null && snapOrDrop(Math.max(dueRaw, start + 1)) === touchDay) return;
      }
      days[touchDay - 1].reviewChunkIds.push(chunk.id);
      return;
    }
    const everLogged = entry.stage != null || (entry.sessions && entry.sessions.length > 0);
    if (everLogged) return;
    const day = snapCapped(start + 1);
    days[day - 1].reviewChunkIds.push(chunk.id);
  });

  // Tier 2 — the standard ladder cadence for a chunk already on the ladder
  // (at least one session logged, so ChunkProgress.nextDueDate is set by
  // computeLadderAdvance/handleLogSession — App.jsx). nextDueDate is a
  // real calendar date, not a plan-day int — converted to a day number
  // here via piece.startDate rather than trusted as one, since a
  // Holding-stage interval (8–12 weeks) routinely lands well past this
  // plan's daysToLearn. A due date beyond this plan's own days[] simply
  // isn't placed here at all (snapOrDrop returns null, dropping it from
  // *this* bounded view only, same as it always has for reviews past the
  // plan's end) — surfacing it is a live "what's due" query outside
  // timeline.days[]'s fixed length, not built here (see
  // Repertoire-Lifecycle.md's "Explicitly not designed/built here").
  // Allowed to flex under budget pressure — included in the smoothing
  // pass below (adapted from the mechanism previously used for
  // REVIEW_OFFSETS-based items, but forward-only here — see the comment
  // on its candidates array), nudging up to 2 calendar days *later* (only
  // ever onto an actual practice day) if that meaningfully flattens a day
  // sitting well above the plan's average load. A review nudged later is
  // exactly the "rolls to the next day under budget contention, no
  // penalty" the design calls for — it never becomes a missed review (see
  // computeScheduleStatus below, which only ever judges a chunk's
  // *introduction*, never a review's timing).
  const tier2Items = [];
  const windowedReviews = [];
  all.forEach((chunk) => {
    const start = introducedDay[chunk.id];
    if (!start) return;
    const entry = piece.progress[chunk.id] || {};
    if (entry.stage == null || !entry.nextDueDate) return;
    // Rule 1 (Decisions.md#spaced-repetition--maintenance): re-learning
    // replaces review, never runs alongside it — a flagged chunk produces
    // zero due reviews here, full stop, regardless of what nextDueDate
    // happens to hold.
    if (entry.needsRelearning) return;
    const rawDay = daysBetweenInclusive(piece.startDate, entry.nextDueDate);
    if (rawDay == null) return;
    // Pass 140 (review model 2, base chunks with a window): not placed here.
    // `nextDueDate` is the window's earliest day and `dueByDate` its latest; the
    // review goes on the lightest day between them once everything else is
    // placed (placeWindowedReviews, below). A chunk with no window (saved before
    // the windows, or a window of one day) keeps the rule above.
    if (reviewModelV2 && chunk.kind === "section") {
      const dueBy = effectiveDueByDate(entry);
      const latestRaw = dueBy && dueBy > entry.nextDueDate ? daysBetweenInclusive(piece.startDate, dueBy) : null;
      if (latestRaw != null) {
        const earliestDay = Math.max(rawDay, start + 1);
        windowedReviews.push({ chunk, entry, earliestDay, latestDay: Math.max(latestRaw, earliestDay) });
        return;
      }
    }
    const day = snapOrDrop(Math.max(rawDay, start + 1));
    if (day != null) tier2Items.push({ chunkId: chunk.id, minDay: start + 1, day });
  });
  tier2Items.forEach((item) => days[item.day - 1].reviewChunkIds.push(item.chunkId));

  // Pass 142 (review model 2 only): early whole-piece run-throughs. One every 3
  // practice days from the day after the last chunk is introduced (the final day's
  // run-through is the existing consolidation day and stays). It is NOT a new day
  // type: the day stays a "learning" day with its own reviews and gets
  // `runThroughMinutes`, because the run-through sits on top of that day's other
  // work, and every reader that tells a learning day from a rest or final day
  // keeps working. It is not a review for any chunk (the owner's decision,
  // 2026-11-22), so no ladder or completion check reads it: a day with only a
  // run-through owes nothing and is never "behind". It is placed here, after every
  // introduction and every other task and BEFORE the smoothing and the placement
  // of windowed reviews below, so both see its minutes as load.
  if (reviewModelV2 && consolidationDays) {
    const introDays = introducibleChunks.map((c) => introducedDay[c.id]).filter((d) => d > 0);
    const runThroughDays = runThroughPlanDays({
      learningDaysCalendar,
      lastIntroDay: introDays.length ? Math.max(...introDays) : 0,
      learningDays,
    });
    if (runThroughDays.length) {
      const price = runThroughPrice(piece, practiceChunks);
      runThroughDays.forEach((d) => (days[d - 1].runThroughMinutes = price.minutes));
    }
  }

  const learningDayList = days.filter((d) => d.type === "learning");

  // Pass 90, Phase D — the unified daily-workload smoothing pass, replacing
  // what used to be a narrower version of this same idea that only ever
  // moved Tier 2 reviews. Confirmed before building (see
  // docs/Decisions.md#scheduling): one mechanism now covers transitions,
  // combos, and Tier 2 reviews together, rather than the two coexisting
  // with potentially conflicting adjustments (different thresholds, each
  // blind to what the other just moved). By this point in the function,
  // introduction placement is already final (Phase A.5 above) and
  // transitions/combos/Tier 2 reviews are all placed from it, so moving any
  // of these three has nothing anchored to it that would go stale — unlike
  // introduction items, which is exactly why those were settled earlier
  // instead of being included in this later, broader pool. Tier 1 reviews
  // are deliberately excluded here too, same as the loop this replaces —
  // per the existing design, schedule pressure never gets absorbed there.
  const learningAvg = learningDayList.length
    ? learningDayList.reduce((s, d) => s + minutesFor(d), 0) / learningDayList.length
    : 0;
  const finalBand = scheduleBand(piece, learningAvg);
  const smoothableItems = [
    ...transitionItems.map((it) => ({ ...it, bucket: "special", priority: priorityOf(it.id), size: sizeOf(it.id) })),
    ...comboItems.map((it) => ({ ...it, bucket: "special", priority: priorityOf(it.id), size: sizeOf(it.id) })),
    ...tier2Items.map((it) => ({ id: it.chunkId, day: it.day, minDay: it.minDay, bucket: "review", priority: priorityOf(it.chunkId), size: reviewEffortOf(it.chunkId) * EFFORT_TO_MIN })),
  ];
  smoothOverloadedDays({
    dayNumbers: learningDaysCalendar,
    items: smoothableItems,
    loadFor: (d) => minutesFor(days[d - 1]),
    ceiling: finalBand.ceiling,
    floor: finalBand.floor,
    hasItem: (d, id) => days[d - 1].specialChunkIds.includes(id) || days[d - 1].reviewChunkIds.includes(id),
    moveItem: (item, from, to) => {
      const bucket = item.bucket === "review" ? "reviewChunkIds" : "specialChunkIds";
      const list = days[from - 1][bucket];
      list.splice(list.indexOf(item.id), 1);
      days[to - 1][bucket].push(item.id);
      // A review's day is never the same thing as its chunk's introducedDay
      // — only a transition/combo's own placement day belongs there, and
      // other code (countBehindDays, isDayFullySwept, etc.) reads it as
      // that item's real, current day, so it has to stay in sync if this
      // pass relocates one.
      if (item.bucket !== "review") introducedDay[item.id] = to;
    },
  });

  // Pass 140 — review model 2: place each windowed review (rule 7). Everything
  // else is already where it goes, so each review sees the real load of the days
  // in its window. The target is the plan's average daily minutes over the days
  // still ahead, counting these reviews at their earliest day; the protected
  // third is measured against it.
  if (windowedReviews.length) {
    const practiceAhead = learningDaysCalendar.filter((d) => d >= asOfDay);
    const sizeFor = (chunk) => reviewEffortOf(chunk.id) * EFFORT_TO_MIN;
    const baseLoad = (d) => minutesFor(days[d - 1]);
    const protectedMinutes = (d) => {
      const day = days[d - 1];
      return (
        [...day.newChunkIds, ...day.specialChunkIds].reduce((sum, id) => sum + chunkById[id].effort * EFFORT_TO_MIN, 0) +
        day.reviewChunkIds.reduce((sum, id) => sum + reviewEffortOf(id) * EFFORT_TO_MIN, 0)
      );
    };
    const totalAhead = practiceAhead.reduce((sum, d) => sum + baseLoad(d), 0) + windowedReviews.reduce((sum, w) => sum + sizeFor(w.chunk), 0);
    const target = practiceAhead.length ? totalAhead / practiceAhead.length : 0;
    const items = windowedReviews.map((w) => {
      const established = loggedSessions(w.entry.sessions).length >= ESTABLISHED_AFTER_SESSIONS;
      const gap = reviewWindowDays({
        stage: w.entry.stage,
        planDays: reviewPlanDays(piece.daysToLearn, piece.scheduleMode),
        holdingVisits: w.entry.consecutivePasses || 0,
        holdingMaxDays: effectiveHoldingMaxDaysV2(piece.ladderConfig),
      }).latest;
      return {
        id: w.chunk.id,
        earliestDay: w.earliestDay,
        latestDay: w.latestDay,
        size: sizeFor(w.chunk),
        established,
        slipDays: REVIEW_SLIP_INTERVALS * gap,
        priority: reviewPriorityParts(piece, w.chunk, w.entry, addDaysISO(piece.startDate, asOfDay - 1)),
      };
    });
    let protectedUntil = 0;
    learningDaysCalendar.forEach((d) => {
      const day = days[d - 1];
      if (day.newChunkIds.length || day.specialChunkIds.length || day.reviewChunkIds.length) protectedUntil = Math.max(protectedUntil, d);
    });
    items.filter((it) => !it.established).forEach((it) => (protectedUntil = Math.max(protectedUntil, it.latestDay)));
    const placements = placeWindowedReviews({ items, practiceDays: practiceAhead, loadOf: baseLoad, protectedOf: protectedMinutes, target, asOfDay, protectedUntil, nearTie: PLACEMENT_NEAR_TIE_SHARE });
    placements.forEach((day, id) => days[day - 1].reviewChunkIds.push(id));
    // Worst first (rule 8): the order the reviews of a day are done in.
    const prioById = Object.fromEntries(items.map((it) => [it.id, it.priority]));
    days.forEach((d) => {
      if (d.type === "consolidation" || d.reviewChunkIds.length < 2) return;
      d.reviewChunkIds.sort((a, b) => (prioById[a] && prioById[b] ? compareReviewPriority(prioById[a], prioById[b]) : prioById[a] ? -1 : prioById[b] ? 1 : 0));
    });
  }

  if (consolidationDays) {
    // Pass 91 (experimental v1) — a gated chunk was never actually
    // introduced, so it has nothing to "play through" yet; leaving it out
    // of practiceChunks.map below (introducibleChunks, not practiceChunks)
    // keeps the whole-piece run-through honest about what's actually been
    // learned so far.
    days[consolidationDay - 1].reviewChunkIds = introducibleChunks.map((c) => c.id);
  }

  // Pass 142: on review model 2 the final day's run-through is priced like the early
  // ones. It used to bill the whole daily budget, a placeholder and not a price.
  const finalRunThroughMinutes = reviewModelV2 && consolidationDays ? runThroughPrice(piece, practiceChunks).minutes : null;
  days.forEach((d) => {
    d.minutes =
      d.type === "consolidation"
        ? finalRunThroughMinutes != null
          ? finalRunThroughMinutes
          : Number(piece.minutesPerDay || 30)
        : d.type === "rest"
          ? 0
          : Math.round(minutesFor(d));
  });

  return { days, learningDays, consolidationDays, halfPoint, introducedDay, introductionTierById };
}

// Rescheduling a piece a *second* time used to discard the first
// reschedule's placements for every day between the old asOfDay and the new
// one: `original` was always the pristine, never-rescheduled computeTimeline
// result, no matter how many times this piece had already been rebalanced.
// A day that had genuinely-live content right up until the second
// reschedule — including a session someone had actually logged there —
// would revert to whatever that day happened to hold before any reschedule
// ever ran, with no way to tell the two apart. Found via manual double-
// reschedule testing: a chunk logged on its first-reschedule placement
// became invisible in its real (now-reverted) spot and unmatched in its
// pre-reschedule one, so it displayed as freshly unstarted even though
// `piece.progress[id].doneDays` never lost the session.
//
// Fixed by chaining: each new rescheduleMarker now also carries `previous`,
// the marker that was in effect right before it (or null, for a piece's
// first-ever reschedule). `original` — the source for everything before
// *this* marker's asOfDay — is the EFFECTIVE timeline as of that previous
// marker, computed recursively, instead of always the raw schedule. A
// once-rescheduled piece has `previous: null`, so this recursion bottoms
// out at exactly the same `computeTimeline` call as before — no behavior
// change for the single-reschedule case this was already tested against,
// and an old saved piece with no `previous` field at all behaves the same
// way (`marker.previous` reads as `undefined`, same falsy base case).
function computeEffectiveTimeline(piece, chunkSet, marker, options = {}) {
  if (!marker) return computeTimeline(piece, chunkSet, options);

  const original = computeEffectiveTimeline(piece, chunkSet, marker.previous || null, options);
  const { practiceChunks, transitions, combos } = chunkSet;
  const chunkById = Object.fromEntries(practiceChunks.map((c) => [c.id, c]));
  const remainingChunks = marker.remainingChunkOrder.map((id) => chunkById[id]).filter(Boolean);
  const remainingIds = new Set(remainingChunks.map((c) => c.id));
  // A transition/combo only ever rode into the remainder indirectly, via
  // this neighbor check — never checked against its OWN logged status.
  // Pass 65 reported this precisely: once both of a transition's flanking
  // chunks (or a combo's one anchor chunk) had been practiced, the
  // connector dropped out of this filter permanently, even with zero
  // doneDays of its own — stranded on whatever day the original
  // computeTimeline call gave it, unmovable by any future reschedule, no
  // matter how many times the piece was rescheduled again. Pass 65 shipped
  // only this neighbor-inference filter as a mitigation, not a fix for
  // that exact gap (its own bug report says so explicitly) — kept here
  // unchanged, since a connector whose neighbor genuinely IS still
  // remaining should still ride along with it exactly as before.
  //
  // remainingConnectorIds (Pass 73 follow-up) is the real fix: a direct,
  // self-status check via computeRemainingConnectorIds below, carried on
  // the marker alongside remainingChunkOrder. `|| []` handles a marker
  // saved before this field existed — it just falls back to the
  // neighbor-only behavior above, exactly as it always did.
  const remainingConnectorIds = new Set(marker.remainingConnectorIds || []);
  const remainingTransitions = transitions.filter(
    (t) => remainingConnectorIds.has(t.id) || t.linkedIds.some((id) => remainingIds.has(id))
  );
  const remainingCombos = combos.filter((c) => remainingConnectorIds.has(c.id) || remainingIds.has(c.linkedIds[0]));

  const asOfDay = clamp(marker.asOfDay, 1, original.days.length);
  const remainingDayCount = Math.max(1, original.days.length - asOfDay + 1);
  // Tier 2 placement inside the nested computeTimeline call below converts
  // each chunk's nextDueDate (a real calendar date) into a plan-day-int
  // relative to *that* call's own day 1 — which, for this rescheduled
  // remainder, is asOfDay's calendar date, not the original plan's day 1.
  // Without this override, subPiece would keep the original piece.startDate
  // while sub.days[] is only remainingDayCount long, so a nextDueDate
  // computed against the wrong (too-early) day-1 anchor would resolve to a
  // day number far past sub.days[]'s actual bounds and get silently
  // dropped by snapOrDrop — not a crash, but a real review quietly
  // vanishing from the rescheduled plan.
  const originalStartDate = piece.startDate || todayISODate();
  const { keptPlan: _kept, ...basePiece } = piece;
  const subPiece = { ...basePiece, daysToLearn: remainingDayCount, startDate: addDaysISO(originalStartDate, asOfDay - 1) };
  const subChunkSet = {
    practiceChunks: remainingChunks,
    transitions: remainingTransitions,
    combos: remainingCombos,
    all: [...remainingChunks, ...remainingTransitions, ...remainingCombos],
  };
  // Today's plan day in the remainder's own numbering (its day 1 is asOfDay).
  const subOptions = options.asOfDay != null ? { asOfDay: options.asOfDay - asOfDay + 1 } : {};
  // Pass 151: a settings change does not move rest days. The remainder sits on the
  // same week pattern as the plan it replaces, not one restarted at its own day 1
  // (which also left the carried-over reviews below landing on rest days).
  if (marker.keepsPast) {
    subOptions.restFlags = original.days.slice(asOfDay - 1).map((d) => d.type === "rest");
    // Nor does it remove the final run-through day, however few days are left.
    subOptions.keepFinalDay = original.days[original.days.length - 1].type === "consolidation";
  }
  const sub = computeTimeline(subPiece, subChunkSet, subOptions);

  const mergedDays = [
    ...original.days.slice(0, asOfDay - 1),
    ...sub.days.map((d, i) => ({ ...d, dayNumber: asOfDay + i })),
  ];
  // Pass 151: the remainder only schedules what it places again, so the later
  // reviews of everything else (practiced chunks and joins, and whatever stays on
  // today's or a past day) would drop off the plan. A marker written by a settings
  // change (`keepsPast`) carries them over from the full plan.
  if (marker.keepsPast) {
    const share = reviewPriceShare(piece);
    const anyById = Object.fromEntries([...practiceChunks, ...transitions, ...combos].map((c) => [c.id, c]));
    // The final run-through day lists chunks to play, which is not placing them.
    const placedAgain = new Set(
      sub.days.filter((d) => d.type !== "consolidation").flatMap((d) => [...d.newChunkIds, ...d.specialChunkIds, ...d.reviewChunkIds])
    );
    for (let i = asOfDay - 1; i < mergedDays.length; i++) {
      const extra = original.days[i].reviewChunkIds.filter(
        (id) =>
          anyById[id] &&
          !remainingIds.has(id) &&
          !placedAgain.has(id) &&
          !mergedDays[i].reviewChunkIds.includes(id) &&
          mergedDays[i].type === "learning"
      );
      if (!extra.length) continue;
      const added = extra.reduce((sum, id) => sum + anyById[id].effort * EFFORT_TO_MIN * share, 0);
      mergedDays[i] = { ...mergedDays[i], reviewChunkIds: [...mergedDays[i].reviewChunkIds, ...extra], minutes: Math.round(mergedDays[i].minutes + added) };
    }
  }

  // `sub` is a whole plan in its own right: its day numbers restart at 1,
  // where 1 means asOfDay. `mergedDays` above already re-bases them;
  // introducedDay has to be re-based by the same offset or it reports
  // sub-plan numbers as if they were absolute plan days.
  //
  // Getting this wrong is not cosmetic — computeScheduleStatus (the only
  // external reader) counts a chunk as behind when
  // `introducedDay[id] < currentDay`. Un-shifted, every rescheduled chunk
  // looks like it was introduced on day 1-2-3 while currentDay is asOfDay
  // or later, so all of them stay "behind schedule" and the banner never
  // clears — making the Reschedule button look like it did nothing, even
  // though the marker saved and the plan really was rebalanced.
  const shiftedIntroducedDay = Object.fromEntries(
    Object.entries(sub.introducedDay).map(([id, day]) => [id, asOfDay + day - 1])
  );

  return {
    days: mergedDays,
    learningDays: asOfDay - 1 + sub.learningDays,
    consolidationDays: sub.consolidationDays,
    halfPoint: sub.halfPoint,
    // Chunks not in the rescheduled remainder (already practiced) keep
    // their original introduction day; only the re-placed ones shift.
    introducedDay: { ...original.introducedDay, ...shiftedIntroducedDay },
    // No day-shifting needed here (a tier number isn't a day) — just the
    // same "already-practiced chunks keep their old value, the remainder
    // gets its freshly-recomputed one" merge introducedDay already uses.
    // Previously dropped entirely by this wrapper (computeTimeline's own
    // return includes it, but this recursive merge built its own object
    // from an explicit field list that didn't) — nothing reads it yet, but
    // there's no reason a rescheduled piece's tier data should be any less
    // available than a never-rescheduled one's.
    introductionTierById: { ...original.introductionTierById, ...sub.introductionTierById },
  };
}

// The day a marker's remainder sits on. Past the end of the plan it is the last
// day (computeEffectiveTimeline clamps it there), so everything that asks whether
// a day is before or after the reschedule has to clamp it the same way. Compared
// unclamped, the last day counted as "before" and read its own work as moved, and
// the work showed on no screen.
function markerDay(piece, marker) {
  const length = Number(piece.daysToLearn);
  return length >= 1 ? Math.min(marker.asOfDay, length) : marker.asOfDay;
}

export function getEffectiveTimeline(piece, chunkSet, options = {}) {
  return withKeptDays(computeEffectiveTimeline(piece, chunkSet, piece.rescheduleMarker, options), piece, chunkSet);
}

/* ------------------------------------------------------------------ */
/*  Pass 151: today and past days stay as they were                    */
/* ------------------------------------------------------------------ */

// No day's task list is stored: the whole plan is worked out from the piece's
// settings every time. So a difficulty or settings change used to rewrite today
// (and past days). Just before such a change, `applyPlanChange` saves days 1 to
// today on the piece as `keptPlan` ({ throughDay, days, efforts, moved? }), and the new
// plan starts tomorrow. `keptPlan` is absent until then and never added by a
// load. `efforts[day]` keeps the price of each task as that day showed it, so
// "planned about N min" on a kept card does not move either. It is kept day by
// day: one day's figure must never stand in for another's.

// The kept day objects are laid over the computed ones, on copies (callers
// mutate the lists). `introducedDay` follows the kept days, except for a chunk
// the current reschedule marker has placed again, which keeps its new day.
function withKeptDays(timeline, piece, chunkSet) {
  const kept = piece.keptPlan;
  if (!kept || !Array.isArray(kept.days)) return timeline;
  // A reschedule made after the plan had ended puts its work on the last day, so
  // a kept copy of that day would cover it.
  const marker = piece.rescheduleMarker;
  const onLastDay = marker && !marker.keepsPast && marker.asOfDay > timeline.days.length;
  const through = Math.min(kept.throughDay, kept.days.length, timeline.days.length - (onLastDay ? 1 : 0));
  if (!(through >= 1)) return timeline;
  // A kept day can name a task the piece no longer has: a focus block goes when its
  // chunk stops being Difficult. No screen can draw it, so it is left out, with its
  // minutes. It is left out here and not from keptPlan, so rating it back restores it.
  const exists = new Set(chunkSet.all.map((c) => c.id));
  const share = reviewPriceShare(piece);
  const keptDay = (i) => {
    const day = copyDay(kept.days[i]);
    let gone = 0;
    const still = (list, rate) =>
      list.filter((id) => {
        if (exists.has(id)) return true;
        gone += (keptEffortFor(piece, id, i + 1) || 0) * EFFORT_TO_MIN * rate;
        return false;
      });
    day.newChunkIds = still(day.newChunkIds, 1);
    day.specialChunkIds = still(day.specialChunkIds, 1);
    day.reviewChunkIds = still(day.reviewChunkIds, share);
    if (gone) day.minutes = Math.max(0, Math.round(day.minutes - gone));
    return day;
  };
  const days = timeline.days.map((d, i) => (i < through ? keptDay(i) : d));
  // Never let the kept days hide work. If a chunk not yet practiced is on the plan
  // as worked out but nowhere once the kept days are laid over it, the two no longer
  // belong together (the reschedule made beside them is gone), so show it as worked out.
  const listed = new Set(days.flatMap((d) => d.newChunkIds));
  const hidden = (id) => !listed.has(id) && !((piece.progress[id] || {}).doneDays || []).length;
  if (timeline.days.slice(0, through).some((d) => d.newChunkIds.some(hidden))) return timeline;
  const replaced = new Set(piece.rescheduleMarker ? piece.rescheduleMarker.remainingChunkOrder : []);
  const introducedDay = { ...timeline.introducedDay };
  days.slice(0, through).forEach((d) => {
    [...d.newChunkIds, ...d.specialChunkIds].forEach((id) => {
      if (!replaced.has(id)) introducedDay[id] = d.dayNumber;
    });
  });
  return { ...timeline, days, introducedDay };
}

function copyDay(d) {
  return { ...d, newChunkIds: [...d.newChunkIds], specialChunkIds: [...d.specialChunkIds], reviewChunkIds: [...d.reviewChunkIds] };
}

// What a task cost on a kept day, or null when nothing was kept for `day`.
export function keptEffortFor(piece, chunkId, day) {
  const prices = piece && piece.keptPlan && piece.keptPlan.efforts && piece.keptPlan.efforts[day];
  const effort = prices ? Number(prices[chunkId]) : NaN;
  return Number.isFinite(effort) && effort > 0 ? effort : null;
}

// The prices one day shows: what an earlier change kept for it, else today's
// price of the listed tasks. `ids` null means every task, which today needs,
// because the live due list can put any of them on today's screen.
function pricesFor(piece, chunkSet, day, ids) {
  const kept = piece.keptPlan && piece.keptPlan.efforts && piece.keptPlan.efforts[day];
  if (kept) return kept;
  const effortById = Object.fromEntries(chunkSet.all.map((c) => [c.id, c.effort]));
  const wanted = ids || Object.keys(effortById);
  return Object.fromEntries(wanted.filter((id) => effortById[id] != null).map((id) => [id, effortById[id]]));
}

// Days 1 to `through` of the plan as it is shown now, ready to be kept.
function keepDays(piece, timeline, chunkSet, through) {
  const today = elapsedDay(piece);
  const days = timeline.days.slice(0, through).map(copyDay);
  const efforts = {};
  days.forEach((d, i) => {
    efforts[i + 1] = pricesFor(piece, chunkSet, i + 1, i + 1 === today ? null : idsOn([d]));
  });
  // And what already read as moved on each. Later practice must not turn a day that
  // read "Tasks rescheduled" back into one that reads behind.
  const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
  const moved = {};
  days.forEach((d, i) => {
    const ids = movedIdsForDay(d, piece, byId);
    if (ids.size) moved[i + 1] = [...ids];
  });
  return { throughDay: through, days, efforts, ...(Object.keys(moved).length ? { moved } : {}) };
}

export function hasLoggedPractice(piece) {
  return Object.values(piece.progress || {}).some((e) => e && e.sessions && e.sessions.length > 0);
}

// Fields that move the schedule's pacing. Changing one re-places missed work as
// well (what a Settings save always did); any other change leaves missed work
// on its day. A minutes-a-day plan's length is worked out from the piece, so a
// new rating changes it without being a change of pace: only the person's own
// number counts there.
const pacingFieldsFor = (piece) =>
  piece.scheduleMode === "minutes"
    ? ["minutesPerDay", "practiceDaysPerWeek", "scheduleMode"]
    : ["targetDate", "daysToLearn", "practiceDaysPerWeek", "scheduleMode"];
// A change to one of these replaces the chunks or renumbers the days, so there
// is nothing to keep: the new plan applies at once.
const REPLACES_PLAN_FIELDS = ["totalMeasures", "chunkMode", "customChunkSize", "startDate"];

function idsOn(days) {
  return days.flatMap((d) => [...d.newChunkIds, ...d.specialChunkIds, ...d.reviewChunkIds]);
}

function sameDays(a, aChunks, b, bChunks) {
  const describe = (timeline, chunkSet) => {
    const effort = Object.fromEntries(chunkSet.all.map((c) => [c.id, c.effort]));
    return JSON.stringify(
      timeline.days.map((d) => [
        d.type,
        d.minutes,
        d.newChunkIds.map((id) => [id, effort[id]]),
        d.specialChunkIds.map((id) => [id, effort[id]]),
        d.reviewChunkIds.map((id) => [id, effort[id]]),
      ])
    );
  };
  return describe(a, aChunks) === describe(b, bChunks);
}

// The piece to save when a change to `before` would produce `after`. `after`
// carries `before`'s marker and keptPlan.
//   { kind: "same" }     the plan does not move: keep `after` as it is.
//   { kind: "now" }      nothing to keep (nothing logged, chunks replaced, or the
//                        new schedule ends before tomorrow): the caller saves as
//                        it always did.
//   { kind: "tomorrow" } `piece` keeps days 1 to today and re-plans from the next.
//                        With no later day in the plan, every day shown stays.
export function applyPlanChange(before, after) {
  if (REPLACES_PLAN_FIELDS.some((f) => before[f] !== after[f])) {
    const { keptPlan, ...rest } = after;
    return { kind: "now", piece: rest };
  }
  const beforeChunks = generateAllChunks(before);
  const beforeTimeline = getEffectiveTimeline(before, beforeChunks);
  let afterChunks = generateAllChunks(after);
  const afterTimeline = getEffectiveTimeline(after, afterChunks);
  if (sameDays(beforeTimeline, beforeChunks, afterTimeline, afterChunks)) return { kind: "same", piece: after };
  if (!hasLoggedPractice(before)) {
    const { keptPlan, ...rest } = after;
    return { kind: "now", piece: rest };
  }

  const today = elapsedDay(before);
  const through = Math.min(today, beforeTimeline.days.length);
  if (!(through >= 1)) return { kind: "now", piece: after };

  const keptPlan = keepDays(before, beforeTimeline, beforeChunks, through);
  // Past the plan's end today is not one of its days, but it is still today.
  if (today > through) keptPlan.efforts[today] = pricesFor(before, beforeChunks, today, null);
  const keptDays = keptPlan.days;

  // The rest of the plan is a reschedule of what has not been practiced, from
  // tomorrow. A plan already past its end has no tomorrow inside it, so the
  // remainder starts today, after the kept days.
  const pacing = pacingFieldsFor(after).some((f) => before[f] !== after[f]);
  let next = after;
  if (afterTimeline.days.length <= through) {
    // No day after today, before or after: every day shown simply stays.
    if (beforeTimeline.days.length <= through) return { kind: "tomorrow", piece: { ...after, keptPlan } };
    // A new schedule that ends before tomorrow leaves nothing to keep beside it.
    if (pacing) {
      const { keptPlan: _gone, ...rest } = after;
      return { kind: "now", piece: rest };
    }
    // A new rating is no reason for a minutes plan to end before tomorrow.
    next = { ...after, daysToLearn: before.daysToLearn };
    afterChunks = generateAllChunks(next);
  }
  // What a kept day still owes: a task an earlier reschedule moved off that day
  // is not on it any more, and must be placed again like any other.
  const beforeById = Object.fromEntries(beforeChunks.all.map((c) => [c.id, c]));
  const listed = new Set(
    keptDays.flatMap((d) => {
      const moved = movedIdsForDay(d, before, beforeById);
      return [...d.newChunkIds, ...d.specialChunkIds].filter((id) => !moved.has(id));
    })
  );
  const todays = through === today ? keptDays[through - 1] : null;
  // Today's list as shown: what an earlier reschedule moved off it is not on it.
  const movedToday = todays ? movedIdsForDay(todays, before, beforeById) : new Set();
  const onToday = new Set(todays ? [...todays.newChunkIds, ...todays.specialChunkIds].filter((id) => !movedToday.has(id)) : []);
  const stays = pacing ? onToday : listed;
  const untouched = (id) => ((next.progress[id] || {}).doneDays || []).length === 0;
  const chunkIds = afterChunks.practiceChunks.map((c) => c.id).filter(untouched);
  const connectorIds = computeRemainingConnectorIds(next, afterChunks);
  const left = pacing ? [...chunkIds, ...connectorIds].filter((id) => onToday.has(id)) : [];
  const marker = {
    asOfDay: today === through ? today + 1 : today,
    remainingChunkOrder: chunkIds.filter((id) => !stays.has(id)),
    remainingConnectorIds: connectorIds.filter((id) => !stays.has(id)),
    previous: before.rescheduleMarker || null,
    ...(pacing ? {} : { keepsPast: true }),
    ...(left.length ? { leftOnToday: left } : {}),
  };
  return { kind: "tomorrow", piece: { ...next, rescheduleMarker: marker, keptPlan } };
}

// The piece as a reschedule leaves it. `marker` is the remainder as
// computeRescheduleRemainder worked it out; `extend` is the longer plan, when
// the reschedule also extends it. Also restarts the 14-day no-practice reminder.
export function withReschedule(piece, marker, extend = {}, today = todayISODate()) {
  // Today's list and the past days are read from the plan as it was, never from the longer one.
  const chunkSet = generateAllChunks(piece);
  const timeline = getEffectiveTimeline(piece, chunkSet);
  const longer = { ...piece, ...extend };
  const lengthens = Object.keys(extend).length > 0;
  const lastDay = lengthens ? getEffectiveTimeline(longer, generateAllChunks(longer)).days.length : timeline.days.length;
  const placed = placeRemainder(piece, timeline, marker, { practicedToday: piece.lastLoggedAt === today, lastDay });
  const next = { ...longer, rescheduleMarker: placed, reminderResetAt: today };
  // Keep the days before the new plan starts, wherever it would otherwise redraw them.
  const through = Math.min(placed.asOfDay - 1, timeline.days.length);
  const redraws = lengthens || piece.keptPlan || placed.asOfDay > elapsedDay(piece);
  if (redraws && hasLoggedPractice(piece) && through >= 1) next.keptPlan = keepDays(piece, timeline, chunkSet, through);
  else if ("keptPlan" in piece) next.keptPlan = null;
  return next;
}

// A reschedule made on a day already practiced starts tomorrow, and what is on
// today's list is not moved. Otherwise it starts today. `practicedToday` is
// passed in so this never reads the clock for it.
export function placeRemainder(piece, timeline, marker, { practicedToday, lastDay }) {
  const today = elapsedDay(piece);
  if (!practicedToday || today >= lastDay) return marker;
  const day = timeline.days[today - 1];
  // Only what today's list actually shows. A task already moved to a later day is
  // not on it, and counting it as "on today" would take it off the plan altogether.
  const byId = Object.fromEntries(generateAllChunks(piece).all.map((c) => [c.id, c]));
  const moved = day ? movedIdsForDay(day, piece, byId) : new Set();
  const onToday = new Set(day ? [...day.newChunkIds, ...day.specialChunkIds].filter((id) => !moved.has(id)) : []);
  const connectorIds = marker.remainingConnectorIds || [];
  const left = [...marker.remainingChunkOrder, ...connectorIds].filter((id) => onToday.has(id));
  return {
    ...marker,
    asOfDay: today + 1,
    remainingChunkOrder: marker.remainingChunkOrder.filter((id) => !onToday.has(id)),
    remainingConnectorIds: connectorIds.filter((id) => !onToday.has(id)),
    ...(left.length ? { leftOnToday: left } : {}),
  };
}

// A review whose due date has passed sits on its original bounded-timeline
// day forever, unaddressed, looking exactly like a still-open task —
// duplicating what mergeLiveDueReviews (lib/maintenance.js, Pass 66)
// already, separately, surfaces on today's actual screen. This has nothing
// to do with rescheduling: computeTimeline has no notion of "today" at
// all, so once a review's placement day has passed, nothing else in the
// pipeline ever revisits it.
//
// A review sitting on any day *before* realCurrentDay, not logged on that
// exact day, is unconditionally also live-due right now — no separate
// nextDueDate comparison is needed to know that. Tier 2 placement (above)
// derives a review's day number directly from its nextDueDate via the
// same startDate anchor elapsedDay/getCurrentDay use, and snapOrDrop only
// ever snaps a placement *forward*, never backward — so a placement day
// strictly earlier than today can only exist because its nextDueDate
// calendar-maps to a date that has already passed.
//
// Scoped to exactly when mergeLiveDueReviews would actually be surfacing
// this same review live elsewhere: computeDueReviews suppresses its whole
// due list for a paused/archived or mid-revival piece, so stripping a
// review here too in that state would make it vanish with nothing live to
// point to instead — worse than leaving it, not better.
//
// Applied once, centrally, to whatever getEffectiveTimeline already
// produced, rather than as a per-surface check: every consumer of
// timeline.days[] (Timeline, Day view, Week view, Overview's first-week
// list, Master Agenda) gets the corrected reviewChunkIds for free, and
// classifyDayCompletion/countBehindDays stop reading a stale review as
// still-incomplete work too — the same way they already stopped reading a
// swept chunk that way (isDayFullySwept, above). Doesn't touch day.minutes
// — same "don't bother re-costing a stale day" precedent isDayFullySwept
// already set (a swept day's header still shows its original, stale
// minutes figure too).
export function withLiveReviewStatus(timeline, piece, realCurrentDay) {
  if ((piece.status || "active") !== "active" || isInRevival(piece)) return timeline;
  const days = timeline.days.map((day) => {
    // Consolidation days blanket reviewChunkIds with every practice chunk
    // regardless of ladder state (computeTimeline, above) — a completely
    // different mechanism (the whole-piece run-through, tracked via the
    // synthetic "__consolidation__" progress key, not each chunk's own
    // doneDays) that happens to reuse the same field name. Treating those
    // as stale Tier 2 reviews would be wrong, not just redundant — mirrors
    // mergeLiveDueReviews' own identical skip (lib/maintenance.js) for the
    // same reason.
    if (day.type === "consolidation") return day;
    if (day.dayNumber >= realCurrentDay || !day.reviewChunkIds.length) return day;
    // Only a genuine Tier 2 review (already on the ladder, entry.nextDueDate
    // set) is guaranteed to also be live-tracked by computeDueReviews —
    // that function's own gate requires nextDueDate, full stop
    // (lib/maintenance.js). A Tier 1 "first touch" review (above) is
    // placed for a chunk that's never been logged at all, so it never has
    // a nextDueDate and is never surfaced by computeDueReviews either —
    // treating it as "stale" the same way would make it vanish here with
    // nothing live to point to instead, exactly the failure mode this
    // function exists to avoid. Confirmed live: without this guard, every
    // never-touched chunk's first-touch review disappeared, mislabeled
    // "Now due — see today" even though nothing showed there.
    const staleReviewIds = day.reviewChunkIds.filter((id) => {
      const entry = piece.progress[id] || {};
      if (!entry.nextDueDate) return false;
      const doneDays = entry.doneDays || [];
      return !doneDays.includes(day.dayNumber);
    });
    if (!staleReviewIds.length) return day;
    return {
      ...day,
      reviewChunkIds: day.reviewChunkIds.filter((id) => !staleReviewIds.includes(id)),
      staleReviewIds,
    };
  });
  return { ...timeline, days };
}

// A chunk only counts as "missed" once its scheduled day has actually passed
// and it still has zero logged sessions — not simply because it hasn't been
// checked off yet today, and not from a same-day confidence dip.
//
// A paused or archived piece never reports missed chunks: pausing is
// specifically meant to stop the schedule from judging a plan the learner
// has deliberately stepped away from (confidence itself keeps decaying via
// the usual recency math in computeAutoConfidence — only this "behind
// schedule" flag is suppressed). remainingChunkIds is still computed either
// way since it's also used to feed rescheduling once the piece is active
// again.
export function computeScheduleStatus(piece, practiceChunks, timeline, currentDay) {
  const remainingChunkIds = [];
  let missedCount = 0;
  const scheduleActive = (piece.status || "active") === "active";
  practiceChunks.forEach((c) => {
    const touched = ((piece.progress[c.id] || {}).doneDays || []).length > 0;
    if (touched) return;
    remainingChunkIds.push(c.id);
    if (!scheduleActive) return;
    const introducedOn = timeline.introducedDay[c.id];
    if (introducedOn && introducedOn < currentDay) missedCount++;
  });
  return { missedCount, remainingChunkIds };
}

// Which transitions/combos have never been logged at all — computeScheduleStatus's
// "ever touched" check (above), applied directly to connectors instead of
// practice chunks. Every reschedule call site used to call
// computeScheduleStatus with chunkSet.practiceChunks only, so a
// transition/combo's own doneDays never factored into "what's remaining"
// anywhere — the only signal available was computeEffectiveTimeline's
// neighbor-inference filter (see the comment there), which can't tell "this
// connector itself is untouched" apart from "this connector's neighbors are
// untouched." Confirmed as a real, reported bug (Pass 65); this direct
// check is what actually closes it (Pass 73 follow-up) — feeds
// marker.remainingConnectorIds, which computeEffectiveTimeline reads
// alongside (not instead of) the neighbor check.
//
// Ungated by currentDay, matching remainingChunkIds' own scope exactly — a
// connector not yet due still belongs in a fresh marker's remainder just
// as an unintroduced practice chunk does; day-gating only matters for
// deciding whether to alert instead of reschedule (see handleReschedule/
// planRescheduleForPieces, which additionally check timeline.introducedDay
// for that specific decision).
export function computeRemainingConnectorIds(piece, chunkSet) {
  // Pass 141: on review model 2 a transition or combo is not a task, so none
  // is ever "remaining" (and no reschedule marker carries one).
  if (isReviewModelV2(piece)) return [];
  const untouched = (x) => ((piece.progress[x.id] || {}).doneDays || []).length === 0;
  return [...chunkSet.transitions, ...chunkSet.combos].filter(untouched).map((x) => x.id);
}

// What a fresh rescheduleMarker should look like right now for the active
// piece, given what's genuinely still untouched — the exact computation
// handleReschedule (App.jsx) uses to decide both its confirmation message
// and the marker it saves, extracted so a second call site (handleSavePiece,
// for a pacing-only Settings edit — see below) can reuse the identical
// "what's actually left" logic instead of drifting from it over time.
// `marker` is null when there's nothing to protect (every practice chunk
// introduced and no connector both untouched and overdue) — the same
// condition handleReschedule's dialog already declines to open for.
//
// Anchors asOfDay to elapsedDay(piece) — the real, unclamped calendar day —
// rather than accepting a currentDay/realCurrentDay from the caller.
// Reported live: extending a piece's target date from a plan that had
// already fully expired (the common "very behind" case this function
// exists for) produced a WORSE "days behind" figure than before the
// extension. Cause: App.jsx's realCurrentDay is getCurrentDay(piece,
// CURRENT plan length) — clamped to whatever daysToLearn was *before* the
// extension being applied in this same action. Building the marker from
// that stale, clamped value bakes in the OLD plan's last day as asOfDay;
// once the piece is saved with a longer daysToLearn, every day between
// that stale asOfDay and the real elapsed day is freshly populated with
// "remaining" content that was never actually lived through on those
// specific days, so it all reads as newly "behind" — confirmed live: 9
// days behind before, 30 after extending the target date by two weeks.
// elapsedDay(piece) has no dependency on plan length at all, so it's
// always the right anchor regardless of whether this same action is also
// changing daysToLearn — computeEffectiveTimeline's own
// `clamp(marker.asOfDay, 1, original.days.length)` still does the actual
// day-count clamping, against whatever the CURRENT plan length is at read
// time. For a piece not past its own plan, elapsedDay(piece) and the old
// realCurrentDay parameter were always numerically identical, so this is
// a no-op for the common case and only changes behavior for the exact
// already-expired-plan case this bug lived in.
export function computeRescheduleRemainder(piece, chunkSet, timeline) {
  const asOfDay = elapsedDay(piece);
  const status = computeScheduleStatus(piece, chunkSet.practiceChunks, timeline, asOfDay);
  const remainingConnectorIds = computeRemainingConnectorIds(piece, chunkSet);
  const qualifyingConnectorIds = remainingConnectorIds.filter(
    (id) => timeline.introducedDay[id] && timeline.introducedDay[id] < asOfDay
  );
  const marker =
    status.remainingChunkIds.length > 0 || qualifyingConnectorIds.length > 0
      ? { asOfDay, remainingChunkOrder: status.remainingChunkIds, remainingConnectorIds, previous: piece.rescheduleMarker || null }
      : null;
  return { remainingChunkIds: status.remainingChunkIds, remainingConnectorIds, qualifyingConnectorIds, marker };
}

// Pass 97 — splitting a chunk keeps the parent's own id on the first half
// (generatePracticeChunks derives ids from start measure, which the first
// half doesn't move), so a marker's remainingChunkOrder still resolves the
// parent's id to a real chunk after the split — just a smaller one. A
// marker's remainingChunkOrder is a frozen historical snapshot, looked up
// against the CURRENT chunk set every time computeEffectiveTimeline
// processes it — so once the parent's id resolves to the first half, the
// second half needs to ride along with it in every layer of the `previous`
// chain that still lists the parent, or that layer's own computeTimeline
// call schedules the first half alone and never learns the second half
// exists at all. A layer where the parent was already touched as of that
// snapshot (not in remainingChunkOrder to begin with) is left untouched —
// nothing to insert after. `marker` may be null (nothing to patch).
export function insertSplitHalfIntoMarkerChain(marker, firstHalfId, secondHalfId) {
  if (!marker) return marker;
  const insertAfter = (order) => {
    if (!order || !order.includes(firstHalfId)) return order;
    const next = [...order];
    next.splice(next.indexOf(firstHalfId) + 1, 0, secondHalfId);
    return next;
  };
  return {
    ...marker,
    remainingChunkOrder: insertAfter(marker.remainingChunkOrder),
    ...(marker.leftOnToday ? { leftOnToday: insertAfter(marker.leftOnToday) } : {}),
    previous: insertSplitHalfIntoMarkerChain(marker.previous, firstHalfId, secondHalfId),
  };
}

// What to tell someone before they change something that moves the plan
// (Pass 151): whether the plan moves, and when. Null during a revival, which has
// no calendar plan. Must stay true to applyPlanChange and splitPlan above and
// below.
export function planChangeNote(piece, change) {
  if (isInRevival(piece)) return null;
  const practiced = hasLoggedPractice(piece);
  if (change === "difficulty") {
    if (!practiced) return "A new difficulty changes your plan right away, because nothing is logged yet.";
    // A focus block belongs to a Difficult chunk, so it cannot be kept once the chunk is not one.
    const focus =
      !isReviewModelV2(piece) && generateAllChunks(piece).combos.length
        ? " One exception: a chunk that stops being Difficult loses its focus block."
        : "";
    // A plan set by date has nothing after its last day for a new rating to change.
    if (piece.scheduleMode !== "minutes" && elapsedDay(piece) >= piece.daysToLearn) {
      return `Your plan has no days after today, so a new difficulty leaves your days as they are.${focus}`;
    }
    return `A new difficulty changes your plan starting tomorrow. Today and past days stay as they are.${focus}`;
  }
  const rebuilds = { chunkSize: "chunk size", measureCount: "measure count", startDate: "start date" }[change];
  if (rebuilds) {
    return practiced
      ? `A new ${rebuilds} rebuilds your whole plan as soon as you save, including today and past days.`
      : `A new ${rebuilds} rebuilds your plan as soon as you save.`;
  }
  return "Splitting changes your plan right away, and can change today's tasks.";
}

// Splitting a chunk, as the plan sees it (Pass 151). A day already shown keeps
// the same measures, now as two cards. The marker is only re-taken from today
// when it is a real reschedule and today isn't being kept: re-taking it
// otherwise would drop the second half from today and move missed work.
export function splitPlan(piece, chunkSet, timeline, firstHalfId, secondHalfId) {
  const kept = piece.keptPlan;
  const marker = piece.rescheduleMarker;
  const retake = marker && !marker.keepsPast && !(kept && kept.throughDay >= elapsedDay(piece));
  const base = retake ? computeRescheduleRemainder(piece, chunkSet, timeline).marker || marker : marker;
  const patch = { rescheduleMarker: base ? insertSplitHalfIntoMarkerChain(base, firstHalfId, secondHalfId) : marker };
  if (!kept) return patch;
  // The join to the next chunk now starts at the second half, under a new id.
  const rightJoin = `t_${firstHalfId}_`;
  const renamed = (id) => (id.startsWith(rightJoin) ? `t_${secondHalfId}_${id.slice(rightJoin.length)}` : id);
  const withHalf = (ids) => ids.flatMap((id) => (id === firstHalfId ? [id, secondHalfId] : [renamed(id)]));
  const efforts = {};
  Object.entries(kept.efforts || {}).forEach(([day, prices]) => {
    const next = Object.fromEntries(Object.entries(prices).map(([id, effort]) => [renamed(id), effort]));
    if (next[firstHalfId] != null) {
      next[firstHalfId] /= 2;
      next[secondHalfId] = next[firstHalfId];
    }
    efforts[day] = next;
  });
  patch.keptPlan = {
    ...kept,
    efforts,
    ...(kept.moved ? { moved: Object.fromEntries(Object.entries(kept.moved).map(([day, ids]) => [day, withHalf(ids)])) } : {}),
    days: kept.days.map((d) => ({
      ...d,
      newChunkIds: withHalf(d.newChunkIds),
      specialChunkIds: withHalf(d.specialChunkIds),
      reviewChunkIds: withHalf(d.reviewChunkIds),
    })),
  };
  return patch;
}

// Per-day completion status for a single timeline day, relative to
// currentDay: "future" | "done" | "behind" | "empty". Pure and side-effect
// free, written once (Pass 45) specifically so Pass 46 (Timeline tab) can
// reuse it against the same day objects rather than duplicating this logic.
//
// A day at or after currentDay is always "future" — nothing to judge yet.
// A day before currentDay with nothing scheduled at all (a rest day, or any
// other day the plan assigned no new material, review, or transition to)
// is "empty" — there was nothing to do, so it's neither done nor behind.
// Kept distinct from "done" specifically so a caller can still gray an
// empty past day out (it's still over) without implying real work was
// completed there. "empty" used to collapse into "done" ("vacuously,"
// nothing to miss) — corrected on request, since that read as a
// struck-through "Nothing scheduled" row on Overview's first-week list. A
// day with something scheduled is "done" only if every chunk it scheduled
// (newChunkIds + specialChunkIds + reviewChunkIds) has that exact day
// number in its own doneDays; otherwise "behind".
//
// Deliberately checks each chunk's own doneDays for *that specific day*,
// not just "has this chunk ever been touched" the way computeScheduleStatus
// above does — a chunk logged on some other day still leaves this one
// incomplete.
//
// A consolidation day's reviewChunkIds lists every practice chunk
// (never empty, so it can't land on the "empty" branch below), but logging
// that day's run-through (handleLogRunThrough, App.jsx) only ever writes
// the synthetic "__consolidation__" progress entry, never each individual
// chunk's own doneDays — so the per-chunk check below can't see it.
// Resolved: the user's call is that logging the run-through satisfies that
// day's schedule outright, the same as any other day's task list being
// checked off, so a consolidation day is judged by "__consolidation__"'s
// own doneDays instead of the individual chunk ids it blankets. See
// docs/Decisions.md#scheduling.
//
// Only what is still OWED on this day is judged. An id movedIdsForDay
// (below) says a reschedule has already relocated — or that was simply done
// on some other day — no longer belongs to this day, so it doesn't count
// against it. Before this, a day where some tasks were done on time and the
// rest were moved off by a reschedule stayed "behind" forever: nothing was
// left to do there, and no reschedule could clear it (each one re-moved the
// same already-moved tasks), so the "N days behind" banner never went away
// no matter how many times Reschedule was clicked. A day whose ids were ALL
// moved has nothing owed and reads "empty", same as a rest day.
// `chunkById` is optional like countBehindDays'/isDayFullySwept's (it lets a
// connector that rode along via a linked practice chunk be recognized as
// moved) — pass it; omitting it can only under-detect a move, so a day may
// read "behind" that shouldn't.
export function classifyDayCompletion(day, piece, currentDay, chunkById = {}) {
  if (day.dayNumber >= currentDay) return "future";
  const allIds = [...day.newChunkIds, ...day.specialChunkIds, ...day.reviewChunkIds];
  if (!allIds.length) return "empty";
  if (day.type === "consolidation") {
    const consolidationDoneDays = (piece.progress["__consolidation__"] || {}).doneDays || [];
    if (consolidationDoneDays.includes(day.dayNumber)) return "done";
    // A run-through is on a plan's last day. One before it is a kept copy of an
    // older plan's last day: a reschedule cannot move it, so it is not owed.
    return day.dayNumber < Number(piece.daysToLearn) ? "empty" : "behind";
  }
  const moved = movedIdsForDay(day, piece, chunkById);
  // A day IN the rescheduled remainder (at or after the marker's day) can list
  // a chunk that was already done from an EARLIER day than this one. A single
  // device never gets there: it only logs a chunk on its own card, and a marker
  // lists only chunks untouched when it was made. Two devices can: one
  // reschedules (so the marker lists the chunk) while the other, not knowing,
  // logs it on its own earlier schedule, and merging the two (Pass 117) leaves
  // the chunk both listed and done. Doing a chunk EARLIER than the day it is
  // placed on means that day doesn't owe it, so it doesn't make the day behind.
  // Scoped to introductions/connectors (a review always has earlier done-days),
  // to days at or after the marker's day (earlier days are movedIdsForDay's),
  // and to EARLIER completions only: a chunk done on a later day than its
  // placement was late, and the day stays behind, exactly as before. Without a
  // marker nothing changes.
  let marker = piece.rescheduleMarker;
  while (marker && marker.keepsPast && day.dayNumber < marker.asOfDay) marker = marker.previous;
  const introOrConnectorIds = new Set([...day.newChunkIds, ...day.specialChunkIds]);
  const doneEarlier = (id) =>
    marker != null &&
    day.dayNumber >= markerDay(piece, marker) &&
    introOrConnectorIds.has(id) &&
    ((piece.progress[id] || {}).doneDays || []).some((d) => d < day.dayNumber);
  const ids = allIds.filter((id) => !moved.has(id) && !doneEarlier(id));
  if (!ids.length) return "empty";
  const allDone = ids.every((id) => ((piece.progress[id] || {}).doneDays || []).includes(day.dayNumber));
  return allDone ? "done" : "behind";
}

// A day whose entire original task list was swept into a reschedule
// (getEffectiveTimeline only replaces days from the marker's asOfDay
// onward — an untouched day further back still carries its stale
// pre-reschedule newChunkIds/specialChunkIds/reviewChunkIds) reads as
// "moved elsewhere," not as still-incomplete work. TodayTab/TimelineTab/
// DayChecklist each already collapsed this locally to a plain "Tasks
// rescheduled" line (Pass 48) rather than re-showing content that now
// lives on its new day; extracted here (Pass 74 follow-up) so
// countBehindDays below can apply the identical rule instead of counting
// a fully-swept day as still behind — before this, the schedule banner
// kept citing a stale "N days behind" figure immediately after a
// reschedule, even once every day-list surface and the catch-up scan had
// already caught up (confirmed live: 18 days behind, pre- and
// post-reschedule, identically).
//
// A connector (transition/combo) id is never itself in
// marker.remainingChunkOrder (that list is practice-chunk ids only), even
// when it genuinely rode along into the rescheduled remainder —
// getEffectiveTimeline moves a transition whenever either linked chunk
// remains, and a combo whenever its one linked chunk does; the linkedIds
// fallback below mirrors that. `chunkById` is optional and defaults to
// `{}`: without it, a connector can still be recognized as moved via
// `marker.remainingConnectorIds` (Pass 73) directly, just not via the
// linkedIds fallback — so omitting it can only undercount a sweep, never
// overcount one.
//
// Found-and-fixed gap: only checking the *current* marker misses an id
// that was swept by an *earlier* reschedule and has *since* been
// completed — by the time a later reschedule runs, it's no longer
// "remaining" (it's done), so it drops out of that marker's
// remainingChunkOrder, and its original, pre-first-reschedule day never
// learns it was ever moved. The fix doesn't need to walk the whole
// history of rescheduleMarker.previous links to find out, though —
// walking every past marker is answering an unnecessarily roundabout
// version of the real question. What actually matters is simpler and
// doesn't reference markers at all: has this id been done on some day
// OTHER than this one? If so, its presence here is stale regardless of
// *why* (an earlier reschedule's relocation, or simply logged ahead of
// schedule before this day arrived) — one O(1) lookup against doneDays,
// same cost whether the piece was rescheduled once or fifty times.
// Guarded to `!doneDays.includes(day.dayNumber)` specifically so a day
// that's genuinely, fully done *on this exact day* still renders its real
// content (and gets its own "done" treatment from classifyDayCompletion)
// rather than being swallowed into "Tasks rescheduled" too.
//
// That "done elsewhere" check is scoped to newChunkIds/specialChunkIds
// only — never reviewChunkIds. A reschedule marker's remainingChunkOrder/
// remainingConnectorIds only ever track introduction/connector placement;
// a review was never a candidate for being "remaining" in that sense to
// begin with (Tier 2 placement is a wholly separate mechanism — see
// Algorithms.md's "Timeline — scheduler"). A chunk under review always
// has *some* prior doneDays (that's why it's due for review again) that
// almost never include *this* review's own day until it's actually
// logged — applying the same "done elsewhere" test to reviewChunkIds
// would misread nearly every genuine, still-open review as stale and
// silently swallow it into "Tasks rescheduled". Caught before shipping by
// a regression test built specifically to probe this.
// Which of a day's own ids has the current rescheduleMarker already
// relocated elsewhere — extracted from isDayFullySwept's own private
// isMovedId (below), which used to only ever surface this as a single
// collapsed "is EVERY id on this day moved" boolean. That's correct for
// deciding whether to collapse a day to "Tasks rescheduled" wholesale, but
// wrong for anything that also needs to know WHICH ids specifically — a
// day with a mix of some moved ids and one genuinely still-open item
// (e.g. an unresolved Tier 2 review, which is deliberately never
// "moved" — reviews were never a reschedule candidate to begin with, see
// the comment on that branch below) doesn't fully sweep, so
// isDayFullySwept correctly says so — but every current renderer
// (DayChecklist, TimelineTab, WeekView, MasterAgendaTab) responded to
// "not fully swept" by rendering the day's ENTIRE original id list
// unfiltered, including the ids this function already knew were moved.
// Reported live: checking off the one genuinely-open item on such a day
// left the moved chunk sitting there alone, looking exactly like a fresh,
// newly-appeared task — it had been there the whole time, just previously
// alongside the item that was actually still due, and nothing had ever
// filtered it out on its own.
export function movedIdsForDay(day, piece, chunkById = {}) {
  // Pass 151: a marker written by a settings change that left past days alone
  // does not mark anything on them as moved; the one before it still does.
  let marker = piece.rescheduleMarker;
  while (marker && marker.keepsPast) marker = marker.previous;
  const ids = [...day.newChunkIds, ...day.specialChunkIds, ...day.reviewChunkIds];
  // Pass 151: what read as moved when this day was kept still does, unless the
  // task has since been logged on this very day.
  const doneHere = (id) => ((piece.progress[id] || {}).doneDays || []).includes(day.dayNumber);
  const before = (piece.keptPlan && piece.keptPlan.moved && piece.keptPlan.moved[day.dayNumber]) || [];
  const keptMoved = ids.filter((id) => before.includes(id) && !doneHere(id));
  // Pass 151: a reschedule never takes anything off today's own list. Made on a day
  // already practiced it starts tomorrow, and today's list is saved as it was shown
  // (`keptPlan`). A reschedule made after the plan had ended saves no list for today.
  const keptThrough = (piece.keptPlan && piece.keptPlan.throughDay) || 0;
  const todaysKeptList = day.dayNumber === elapsedDay(piece) && day.dayNumber <= keptThrough;
  if (marker == null || day.dayNumber >= markerDay(piece, marker) || todaysKeptList || !ids.length) {
    return new Set(keptMoved);
  }
  const introOrConnectorIds = new Set([...day.newChunkIds, ...day.specialChunkIds]);
  // Pass 151: `leftOnToday` is what a new schedule would have placed again but left
  // on today's list. To a day before today it was moved all the same.
  const left = day.dayNumber < marker.asOfDay - 1 ? marker.leftOnToday || [] : [];
  const placed = (id) => marker.remainingChunkOrder.includes(id) || left.includes(id);
  const isMovedId = (id) => {
    // Genuinely completed on this exact day — never "moved," full stop,
    // regardless of what the neighbor-inference fallback below would
    // otherwise say. Found live while verifying the filtering fix this
    // function exists for: a transition logged exactly on its own day
    // was still being flagged as moved purely because ITS NEIGHBOR chunk
    // happened to be untouched — the fallback exists to decide whether a
    // connector should ride along into a reschedule's remainder (a
    // forward-looking "does this need fresh placement" question), never
    // to override the backward-looking "was today's own task already
    // satisfied" one. Without this, a day with real, on-time completed
    // work could still collapse to "Tasks rescheduled" solely because a
    // linked chunk elsewhere hadn't been touched yet.
    // Since Pass 151 this holds for a review too.
    if (doneHere(id)) return false;
    if (introOrConnectorIds.has(id)) {
      const doneDays = (piece.progress[id] || {}).doneDays || [];
      if (doneDays.length > 0) return true;
    }
    if (placed(id)) return true;
    if (marker.remainingConnectorIds && marker.remainingConnectorIds.includes(id)) return true;
    const c = chunkById[id];
    if (!c || !c.linkedIds) return false;
    return c.kind === "combo" ? placed(c.linkedIds[0]) : c.linkedIds.some(placed);
  };
  return new Set([...keptMoved, ...ids.filter(isMovedId)]);
}

export function isDayFullySwept(day, piece, chunkById = {}) {
  const ids = [...day.newChunkIds, ...day.specialChunkIds, ...day.reviewChunkIds];
  if (!ids.length) return false;
  const moved = movedIdsForDay(day, piece, chunkById);
  return ids.every((id) => moved.has(id));
}

// One shared classification for "this day has nothing to show" across the
// four day-list surfaces (Day view/DayChecklist, Timeline, Week view,
// Master Agenda) — each used to run its own separate
// items.length/isDayFullySwept/staleReviewIds checks and render its own
// near-identical (but not quite identical — "Now due — see today" vs
// "Already due — see Daily Practice" vs no fallback text at all on
// Timeline) copy for the same three underlying states. Reuses
// isDayFullySwept directly rather than duplicating its logic; does not
// touch it or withLiveReviewStatus — only how their existing outputs get
// turned into display copy.
//
// Three possible results:
//  - null: real content remains after both filters (the reschedule sweep
//    and stale-review removal) — render the day normally, no note.
//  - "rescheduled": isDayFullySwept(day, piece, chunkById) is true — every
//    item this day originally scheduled ended up moved by a reschedule.
//  - "empty": nothing remains and isDayFullySwept is false. Two different
//    ways to land here collapse to the same display text: a day that
//    genuinely never had anything scheduled, and a day whose only content
//    was a review withLiveReviewStatus has since pulled out for
//    staleness (day.reviewChunkIds already reduced to empty by the time
//    this runs) — with no rescheduleMarker sweep involved either way. Per
//    the request, the staleness case gets no special-cased copy of its own
//    anymore ("Already due"/"Now due" are gone) — it just reads the same
//    as any other empty day.
export function classifyDayEmptyState(day, piece, chunkById = {}) {
  if (isDayFullySwept(day, piece, chunkById)) return "rescheduled";
  const hasContent = day.newChunkIds.length > 0 || day.specialChunkIds.length > 0 || day.reviewChunkIds.length > 0;
  return hasContent ? null : "empty";
}

// How many distinct timeline days are "behind" (per classifyDayCompletion)
// as of currentDay — a day-count sibling to computeScheduleStatus's
// chunk-count missedCount, for surfaces that want to say "N days behind"
// instead of "N chunks behind" (a day with several missed chunks only
// counts once here). Each day is judged only on what's still owed on it —
// classifyDayCompletion drops any task a reschedule already moved off that
// day — so a fully-swept day (isDayFullySwept, above) and a day that's
// half done and half moved both stay out of this count. Only a day with
// something genuinely still owed, and not done, is "behind".
export function countBehindDays(piece, timeline, currentDay, chunkById = {}) {
  return timeline.days.filter((d) => classifyDayCompletion(d, piece, currentDay, chunkById) === "behind").length;
}

// Will the not-yet-started work actually fit in the days this plan has
// left? A rough sanity check on a reschedule, not a scheduling decision:
// rescheduling packs things in as tightly as it can either way, so this
// only ever decides whether the user gets a heads-up first.
//
// Lifted out of App.jsx's per-piece handler in Pass 21 so the bulk
// "Reschedule all" path can ask the same question about each piece without
// a second copy of the formula. The 0.65 is the same day-fill factor the
// rest of the scheduler uses (see computeDaysNeededForMinutesPerDay), and
// the 5-minute floor on minutesPerDay guards a divide-by-something-tiny.
//
// `connectors`/`remainingConnectorIds` default to `[]` — optional, so a
// call site that only cares about practice-chunk fit doesn't have to pass
// them — but omitting them for a piece whose only remaining work is
// transitions/combos silently reports `fits: true` no matter how much of
// that work is actually outstanding, since remainingEffort would then be
// computed from practice chunks alone. Reported live (indirectly): a
// piece with every practice chunk already learned and 9 untouched
// transitions still got told everything "fits" into whatever single day
// was left in its plan, so no extension was ever offered — reschedule
// then had nowhere to put those 9 transitions but that one day (~3 hours
// of work). Both current call sites (handleReschedule, App.jsx;
// planRescheduleForPieces, below) already have chunkSet and
// remainingConnectorIds in scope and now pass them.
export function estimateRescheduleFit(piece, practiceChunks, timeline, asOfDay, remainingChunkIds, connectors = [], remainingConnectorIds = []) {
  const remaining = new Set(remainingChunkIds);
  const remainingConnectors = new Set(remainingConnectorIds);
  const remainingEffort =
    practiceChunks.reduce((s, c) => (remaining.has(c.id) ? s + c.effort : s), 0) +
    connectors.reduce((s, c) => (remainingConnectors.has(c.id) ? s + c.effort : s), 0);
  const availableDays = Math.max(1, timeline.days.length - asOfDay + 1);
  const requiredDays = Math.max(
    1,
    Math.ceil(((remainingEffort * EFFORT_TO_MIN) / 0.65) / Math.max(5, piece.minutesPerDay))
  );
  return { availableDays, requiredDays, fits: requiredDays <= availableDays };
}

// Shared by handleReschedule's single-piece "doesn't fit" extension
// (App.jsx) and planRescheduleForPieces' bulk "already past its plan"
// extension below — same formula in one place, so a future change to how
// this is sized can't fix one call site and silently leave the other
// stale, which is exactly how Pass 39's clamped-vs-real-elapsedDay bug
// happened in the first place (see docs/Decisions.md#scheduling).
// `anchorDay` is the caller's chosen "day 1 of the extension" — always the
// real elapsedDay(piece), never the clamped currentDay/asOfDay, so the
// result actually covers today in one step. `targetDate` is null for
// scheduleMode: "minutes" (never set in that mode — see
// Data-Model.md#the-piece-object).
export function computeReschedulePastPlanExtension(piece, anchorDay, requiredDays) {
  const daysToLearn = anchorDay - 1 + requiredDays;
  const targetDate = piece.scheduleMode === "minutes" ? null : addDaysISO(piece.startDate, daysToLearn - 1);
  return { daysToLearn, targetDate };
}

// A plan set by a date that has run out. There is no day left inside it to move
// work to, however little there is.
export function isPastTargetDate(piece, timeline) {
  return piece.scheduleMode !== "minutes" && elapsedDay(piece) > timeline.days.length;
}

// What the single Reschedule button offers besides moving work into the days
// left: a longer plan when the work doesn't fit, or when the target date has
// passed. null when neither, and the work is moved within the plan as it is.
export function rescheduleExtensionFor(piece, timeline, { fits, requiredDays }) {
  const pastDate = isPastTargetDate(piece, timeline);
  if (fits && !pastDate) return null;
  return { ...computeReschedulePastPlanExtension(piece, elapsedDay(piece), requiredDays), pastDate };
}

// "Reschedule all" (Pass 21) — the multi-piece form of what the per-piece
// Reschedule button has always done. Answers, for a whole pieces map:
// which pieces are behind schedule *right now*, and what rescheduleMarker
// should each of them get?
//
// Pure and side-effect free, exactly like computeScheduleStatus above: it
// only reports the markers, it never writes them. App.jsx puts the result
// behind one confirmation and then persists it. Keeping the selection rule
// here rather than in the click handler is what makes it testable at all
// (the test suite is lib-level only — CLAUDE.md).
//
// A piece is included only when every one of these holds:
//   * status is "active" — paused/archived pieces are deliberately out of
//     reach of schedule pressure, the same suppression computeScheduleStatus
//     and computeDueReviews already apply.
//   * it isn't mid-revival — revival replaces the original plan's pacing
//     entirely, so rebalancing that plan underneath it is meaningless.
//   * its plan isn't *actually* finished yet (isPlanActuallyComplete, Pass
//     39 — see that function) — genuinely done means "behind schedule" is
//     no longer a meaningful question; without this, every finished piece
//     would be swept into a bulk reschedule forever (getCurrentDay clamps,
//     so computeScheduleStatus keeps reporting stale misses — see
//     shouldShowScheduleBanner below). **Was `elapsedDay(piece) >
//     timeline.days.length` through Pass 38** — the same calendar-only
//     check shouldShowScheduleBanner used to make, and the same bug: a
//     days-mode piece whose target date passed with real work still
//     outstanding got silently excluded from "Reschedule all" right when it
//     needed it most. Fixed alongside the rest of Pass 39 rather than left
//     as a sibling gap — see docs/Decisions.md#scheduling.
//   * it actually has misses (missedCount > 0) and something left to move.
//
// asOfDay comes from getCurrentDay, i.e. the piece's *real* current day —
// never a browsed/overridden day. Each piece is anchored to its own plan
// day, not to a single shared day number: the pieces in a bulk reschedule
// generally started on different dates.
//
// One malformed piece is skipped and logged rather than throwing, matching
// how MasterAgendaTab already walks this same pieces map — a bulk action
// across every piece shouldn't be all-or-nothing on one bad record.
//
// Shared by planRescheduleForPieces and findStuckBehindPieces below — both
// need to answer "is this piece even a candidate to consider at all"
// before asking their own, different follow-up question, and both need to
// agree on that first answer or the two lists could disagree about a piece
// neither of them actually meant to disagree about (e.g. one treating a
// paused piece as a candidate and the other not). Returns `null` for a
// piece that's out of consideration entirely (missing, inactive, mid-
// revival, no real timeline, or its plan is actually complete), otherwise
// `{ chunkSet, timeline, asOfDay, cutoffDay }`.
//
// asOfDay and cutoffDay answer two different questions and must not be
// conflated. asOfDay (`getCurrentDay`, clamped to `timeline.days.length`)
// anchors a reschedule marker at a real timeline day — it has to stay
// clamped, or a marker built from it would point past the end of
// `timeline.days`. cutoffDay is for "how behind is this piece" checks
// (missedCount, countBehindDays) instead: once a piece's whole calendar
// plan has elapsed (`elapsedDay(piece) > timeline.days.length`), nothing
// is "not yet due" anymore, but asOfDay's clamp leaves the literal last
// day perpetually judged against itself (`dayNumber >= currentDay` is
// always true when both equal `timeline.days.length`) — so it can never
// register as behind under that reckoning, no matter how overdue it
// really is. cutoffDay bumps one past the last day specifically in that
// situation, mirroring the identical `timeline.days.length + 1` MasterAgendaTab's
// own needsReschedule branch already uses for its `behindDaysCount`.
//
// **Found in review, before commit, same session:** without cutoffDay,
// `findStuckBehindPieces` below used asOfDay for its own countBehindDays
// check, which meant it could never register the literal last day of an
// already-expired plan as behind, while MasterAgendaTab's own
// needsReschedule branch (which already used length+1 for the identical
// question) could. Confirmed by direct calculation — the arithmetic gap
// itself is real and unambiguous (`classifyDayCompletion` always reads
// `day.dayNumber === timeline.days.length` as `"future"` when currentDay
// is clamped to that same value) — but a live, end-to-end repro through
// this scheduler's actual introduction-window logic was NOT obtained: in
// every configuration tried, a transition/combo that's still genuinely
// untouched by the time a piece is fully past its plan always turned out
// to also have an earlier occurrence (introduction or a Tier 1/2 review)
// well before the last day, which the *old*, unbumped cutoff already
// caught correctly — so the gap this closes may be real but narrower or
// rarer in practice than first assessed. Kept anyway: it's a strict
// correctness improvement with zero measured regressions (full existing
// test suite passed unmodified), not a speculative one bolted on for a
// scenario proven not to occur.
function eligiblePieceContext(piece) {
  if (!piece) return null;
  if ((piece.status || "active") !== "active") return null;
  if (isInRevival(piece)) return null;

  const chunkSet = generateAllChunks(piece);
  const timeline = getEffectiveTimeline(piece, chunkSet);
  if (!timeline || !timeline.days || !timeline.days.length) return null;
  if (isPlanActuallyComplete(piece, chunkSet, timeline)) return null;

  const asOfDay = getCurrentDay(piece, timeline.days.length);
  const cutoffDay = elapsedDay(piece) > timeline.days.length ? timeline.days.length + 1 : asOfDay;
  return { chunkSet, timeline, asOfDay, cutoffDay };
}

export function planRescheduleForPieces(pieces) {
  const plans = [];
  Object.entries(pieces || {}).forEach(([pieceId, piece]) => {
    try {
      const ctx = eligiblePieceContext(piece);
      if (!ctx) return;
      const { chunkSet, timeline, asOfDay, cutoffDay } = ctx;

      const { missedCount, remainingChunkIds } = computeScheduleStatus(
        piece,
        chunkSet.practiceChunks,
        timeline,
        cutoffDay
      );
      const remainingConnectorIds = computeRemainingConnectorIds(piece, chunkSet);
      // A connector counts toward eligibility only once it's actually due —
      // the same introducedDay < cutoffDay gate missedCount applies to
      // practice chunks — so a connector that simply hasn't been introduced
      // yet doesn't force a piece into "Reschedule all" prematurely. Pass 73
      // follow-up to Pass 65: without this, a piece with every practice
      // chunk touched but a genuinely stuck, overdue connector was excluded
      // here exactly like it was in handleReschedule's single-piece guard.
      const qualifyingConnectorIds = remainingConnectorIds.filter(
        (id) => timeline.introducedDay[id] && timeline.introducedDay[id] < cutoffDay
      );
      // Simplified from an earlier version that OR'd in a second,
      // provably-redundant condition (remainingChunkIds.length === 0 &&
      // remainingConnectorIds.length === 0) — whenever this first check is
      // false, that second one always was too (missedCount > 0 implies
      // remainingChunkIds > 0; a qualifying connector implies
      // remainingConnectorIds > 0), so it never independently changed the
      // outcome. Found in review, removed rather than left as dead weight.
      if (missedCount === 0 && qualifyingConnectorIds.length === 0) return;

      const fit = estimateRescheduleFit(
        piece,
        chunkSet.practiceChunks,
        timeline,
        asOfDay,
        remainingChunkIds,
        [...chunkSet.transitions, ...chunkSet.combos],
        remainingConnectorIds
      );

      // A piece whose target date has already passed (not just "tight
      // within what's left") has no meaningful "pack into what's left"
      // option left — asOfDay is already clamped to the plan's last day, so
      // there's no calendar room to pack into. Bulk reschedule used to just
      // leave such a piece exactly as behind as it found it (see the fix
      // this addresses, below); now it pushes the target date out to fit,
      // the same way the single-piece "Change target date" button would.
      // Days-mode only — a minutes-mode piece in this state already has its
      // own separate, automatic fix (App.jsx's effect,
      // computeMinutesModeAutoExtend) that runs the moment it's opened, no
      // button needed; giving it a second, differently-sized fix here would
      // just reintroduce two formulas answering the same question. See
      // docs/Decisions.md#scheduling.
      const extend = isPastTargetDate(piece, timeline)
        ? computeReschedulePastPlanExtension(piece, elapsedDay(piece), fit.requiredDays)
        : null;

      plans.push({
        pieceId,
        piece,
        missedCount,
        // Carried so the one bulk confirmation can name the pieces whose
        // remaining work realistically won't fit — the per-piece button
        // gives that warning in full, and the bulk path shouldn't be the
        // less-informative way to do the same thing.
        fit,
        // `previous: piece.rescheduleMarker` chains this reschedule onto
        // whatever the piece's last one was (or null, its first) — see
        // computeEffectiveTimeline for why a piece rescheduled more than
        // once needs that chain instead of always re-deriving from the raw,
        // never-rescheduled schedule.
        //
        // asOfDay here is elapsedDay(piece) — the real, unclamped calendar
        // day — NOT the `asOfDay` local above (getCurrentDay, clamped to
        // the CURRENT/pre-extend plan length). Same bug computeRescheduleRemainder
        // was fixed for (see its comment in this file): when `extend` also
        // grows daysToLearn in this same action, a marker anchored to the
        // old plan's last day leaves every day between that stale point and
        // today freshly populated with "remaining" content that was never
        // actually lived through, reading as newly behind — this is a
        // second, independent copy of that exact computation that drifted
        // out of sync with the fix, not covered by it. `asOfDay` (clamped)
        // is still the right anchor for `fit` above — "does what's left fit
        // in what THIS plan currently has left" is genuinely about the
        // current, pre-extension length.
        marker: { asOfDay: elapsedDay(piece), remainingChunkOrder: remainingChunkIds, remainingConnectorIds, previous: piece.rescheduleMarker || null },
        extend,
      });
    } catch (e) {
      console.error(`Error planning reschedule for piece ${pieceId}:`, e);
    }
  });
  // Furthest behind first — that's the order the confirmation lists them in,
  // so the piece most in need of this is the one the user reads first.
  // Sorting on missedCount alone (found in review) always ranked a
  // connector-only piece dead last, however long its connector had been
  // stuck, since such a piece's missedCount is always 0 by construction —
  // folding in the connector count gives it a real, if simple, weight in
  // the ordering instead of an implicit "least behind" default.
  plans.sort((a, b) => (b.missedCount + b.marker.remainingConnectorIds.length) - (a.missedCount + a.marker.remainingConnectorIds.length));
  return plans;
}

// Pieces that are genuinely behind by day-count (countBehindDays — the
// same signal ScheduleBanner and Master Agenda's per-piece badge use) but
// that planRescheduleForPieces above will never include, because they have
// no untouched practice-chunk material (`remainingChunkIds`) for a
// reschedule to actually move. Everything they've introduced has been
// touched at least once; what's still open is a transition, combo, or
// review sitting unlogged past its day — a reschedule genuinely can't help
// there, the same reasoning handleReschedule's single-piece path already
// encodes as an explanatory alert instead of silently doing nothing (see
// docs/Decisions.md#scheduling).
//
// Exists so a caller that widens its own "is this piece behind" check to
// match Master Agenda's badge (countBehindDays, not just missedCount) can
// still tell the two groups apart and say something honest about the
// difference, instead of a piece just silently vanishing from a bulk
// reschedule's confirmation with no explanation. Shares
// eligiblePieceContext with planRescheduleForPieces so the two functions
// can never disagree about which pieces are even candidates to begin
// with — only about what to do with a candidate once found.
export function findStuckBehindPieces(pieces) {
  const stuck = [];
  Object.entries(pieces || {}).forEach(([pieceId, piece]) => {
    try {
      const ctx = eligiblePieceContext(piece);
      if (!ctx) return;
      const { chunkSet, timeline, cutoffDay } = ctx;

      // remainingChunkIds doesn't depend on which day it's evaluated
      // against (it's a plain "ever touched at all" check) — cutoffDay
      // vs. asOfDay makes no difference here, only for countBehindDays
      // below.
      const { remainingChunkIds } = computeScheduleStatus(piece, chunkSet.practiceChunks, timeline, cutoffDay);
      if (remainingChunkIds.length > 0) return; // planRescheduleForPieces already has this one covered

      // Pass 73 follow-up to Pass 65: a piece with a genuinely stuck,
      // overdue connector (transition/combo, never logged) is now ALSO
      // covered by planRescheduleForPieces — it must be excluded here too,
      // or it would show up in both lists at once (once as reschedulable,
      // once as "nothing to reschedule"), the exact contradiction this
      // function exists to prevent. Same qualifying condition
      // planRescheduleForPieces itself applies.
      const qualifyingConnectorIds = computeRemainingConnectorIds(piece, chunkSet).filter(
        (id) => timeline.introducedDay[id] && timeline.introducedDay[id] < cutoffDay
      );
      if (qualifyingConnectorIds.length > 0) return;

      const chunkById = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
      if (countBehindDays(piece, timeline, cutoffDay, chunkById) > 0) {
        stuck.push({ pieceId, piece });
      }
    } catch (e) {
      console.error(`Error checking stuck-behind state for piece ${pieceId}:`, e);
    }
  });
  return stuck;
}

// Is this piece's plan actually finished, or just past its calendar
// length? Those used to be treated as the same question (`elapsedDay >
// timeline.days.length`, everywhere a surface needed to know "is this
// piece past its plan") — but a piece whose target date passed with real
// work still outstanding isn't done, it's behind, and Pass 39 exists
// specifically to stop conflating the two. What counts as "actually
// finished" splits by scheduleMode, per
// docs/Decisions.md#scheduling's days-vs-minutes asymmetry:
//
//   * "days" — the deadline was a deliberate choice, so running past it
//     doesn't excuse unfinished work. Every item computeTimeline actually
//     scheduled — chunkSet.all: practice chunks, transitions, and combos
//     (generateAllChunks never puts section run-throughs or the synthetic
//     "__consolidation__" entry in `all` — see chunking.js — so neither
//     one is required here; flagged in Decisions.md rather than assumed,
//     since a piece-level "everything, including the final run-through,
//     was played" bar was never specified) — must have at least one
//     logged session (`doneDays.length > 0`).
//   * "minutes" — there was never a deadline to run past in the first
//     place, so "finished" is just Stage 3's real definition: every
//     practice chunk's ladder card at Holding (`isPieceLearned`,
//     lib/ladder.js). See `computeMinutesModeAutoExtend` below for what
//     keeps the plan itself growing to fit until that's true, instead of
//     this ever reporting "finished" purely because the calendar ran out.
// `markedLearnedElsewhere` is a manual, unconditional override (Settings —
// "finished away from the app") for a piece genuinely learned outside
// MeasureOne, which can otherwise never satisfy either branch below: a
// "days" piece never gets every item logged, and a "minutes" piece never
// reaches isPieceLearned's per-chunk Holding bar, if its practice never
// actually happened inside the app. Checked first and short-circuits both
// the calendar gate and the completeness check, so setting it flows the
// piece into every isPlanActuallyComplete-gated behavior at once — Archive
// unlocks, Start revival unlocks, the schedule banner and bulk reschedule
// stop judging it — the same way genuinely finishing the plan would. See
// docs/Decisions.md#open-questions.
export function isPlanActuallyComplete(piece, chunkSet, timeline) {
  if (piece.markedLearnedElsewhere) return true;
  if (elapsedDay(piece) <= timeline.days.length) return false;
  if (piece.scheduleMode === "minutes") return isPieceLearned(piece, chunkSet);
  // Pass 141: on review model 2 only the base practice chunks are tasks, so a
  // transition or combo (no schedule, no progress of its own) cannot hold the
  // plan open. Every other piece still counts them.
  if (isReviewModelV2(piece)) return (chunkSet.practiceChunks || []).every((c) => (((piece.progress[c.id] || {}).doneDays) || []).length > 0);
  return (chunkSet.all || []).every((c) => (((piece.progress[c.id] || {}).doneDays) || []).length > 0);
}

// How many days computeMinutesModeAutoExtend (below) grows a minutes-mode
// plan by each time it fires. Not derived from anything — just enough
// runway that a piece still consolidating doesn't need to re-trigger this
// every single day. Matches Holding's own default startIntervalDays
// (docs/Repertoire-Lifecycle.md's ladder table) rather than being a bare
// arbitrary number.
const MINUTES_AUTO_EXTEND_STEP_DAYS = 14;

// scheduleMode: "minutes" mirror of the days-mode "past the plan with real
// work left" case above (isPlanActuallyComplete) — see
// docs/Decisions.md#scheduling for the asymmetry this generalizes. A
// minutes-mode piece never had a deadline to protect, so instead of a
// reschedule prompt, the plan just grows automatically to keep producing
// real content until the piece is actually learned (isPieceLearned).
// Reuses reconcileMinutesPerDaySchedule's rescheduleMarker-gated floor
// (below) to make the extension stick across reload — CLAUDE.md: don't
// touch that floor without keeping it, or this silently reverts.
//
// Returns null when no extension is warranted (wrong scheduleMode, still
// inside the current plan, or already learned). Otherwise a
// { daysToLearn, rescheduleMarker } patch, applied by the caller the same
// way handleReschedule's own minutes-mode branch already applies its
// (manually-triggered) result.
export function computeMinutesModeAutoExtend(piece, chunkSet, timeline) {
  if (piece.scheduleMode !== "minutes") return null;
  if (elapsedDay(piece) <= timeline.days.length) return null;
  if (isPieceLearned(piece, chunkSet)) return null;

  // Sized off the real elapsed day, not timeline.days.length, so a piece
  // that's sat unopened for far longer than one step still catches up in
  // a single extension rather than needing several reactive re-fires to
  // converge.
  const target = elapsedDay(piece) + MINUTES_AUTO_EXTEND_STEP_DAYS;
  if (target <= piece.daysToLearn) return null;

  const { remainingChunkIds } = computeScheduleStatus(piece, chunkSet.practiceChunks, timeline, timeline.days.length);
  // Same gap Pass 65/73 fixed for handleReschedule/planRescheduleForPieces,
  // flagged but deliberately left unfixed here at the time — by the point
  // this auto-extend fires, introduction is normally long complete
  // (comment below), which is exactly the state where a connector's own
  // logged status (not its neighbors') is the only thing that can tell
  // computeEffectiveTimeline it still needs a placement. Without this, a
  // stuck, never-logged transition/combo on a minutes-mode piece could
  // never be caught by this auto-extend path at all, even though the
  // single-piece and bulk reschedule paths both now catch the identical
  // case.
  const remainingConnectorIds = computeRemainingConnectorIds(piece, chunkSet);
  return {
    daysToLearn: target,
    // asOfDay is pinned to the *new* final day — not `timeline.days.length`,
    // the anchor handleReschedule's own marker uses — so getEffectiveTimeline's
    // splice only ever re-packs that one trailing day. By the time this
    // auto-extend fires at all, introduction is normally long complete
    // (computeTimeline's own halfPoint rule guarantees it within the
    // *original* plan), so remainingChunkIds is typically empty here —
    // and an empty remainingChunkOrder anchored at the *old* last day
    // would blank Tier 1/2 placement for the *entire* newly-extended
    // region (getEffectiveTimeline gives a chunk no presence at all in
    // the re-packed sub-plan unless it's in remainingChunkOrder).
    // Anchoring at the new last day instead means only that single
    // trailing day goes unplaced; everything else keeps the full, real
    // placement computeTimeline produces against the larger daysToLearn.
    rescheduleMarker: {
      asOfDay: target,
      remainingChunkOrder: remainingChunkIds,
      remainingConnectorIds,
      previous: piece.rescheduleMarker || null,
    },
  };
}

// Whether the schedule-behind-schedule banner (ScheduleBanner.jsx) should
// render at all — Pass 16, redefined in Pass 39. `currentDay` (App.jsx's
// realCurrentDay, fed into computeScheduleStatus above) is clamped to
// timeline.days.length via getCurrentDay (lib/utils.js), so once a piece
// runs past its own plan it stays pinned at the last day forever — and
// computeScheduleStatus keeps finding chunks introduced before that pinned
// day with zero sessions, reporting a nonzero missedCount indefinitely.
// "Behind schedule" stops being a meaningful question once the plan is
// *actually* over (isPlanActuallyComplete — no longer just "the calendar
// ran out," see that function for why the two aren't the same question):
// the piece has moved into ongoing maintenance (computeDueReviews,
// lib/maintenance.js), the same condition TodayTab.jsx's `pastPlan` uses to
// switch into that mode. Takes `piece`/`chunkSet` (rather than a
// precomputed `elapsedDay` number, Pass 16's original signature) because
// isPlanActuallyComplete needs both the real piece and its full chunk set,
// not just one derived number — still a pure function of its inputs, same
// as every other export here.
//
// The last argument was originally always `computeScheduleStatus`'s
// missedCount (base practice chunks only). Same-session follow-up to Pass
// 70: ScheduleBanner.jsx now passes `countBehindDays` instead — a piece
// with every practice chunk touched but a transition, combo, or review
// still unlogged past its day is genuinely still behind, and missedCount
// alone couldn't see that (it never looks past practiceChunks), which used
// to suppress this banner — including Today's Practice's "Go to Day N"
// button, whose own day-search already had no such blind spot — for a
// piece that plainly still needed it. This function itself doesn't care
// which count it's handed; it just needs "is anything behind" as a number
// greater than zero.
export function shouldShowScheduleBanner(piece, chunkSet, timeline, behindCount) {
  if (isPlanActuallyComplete(piece, chunkSet, timeline)) return false;
  return behindCount > 0;
}

// Whole days since anything was logged, or null when nothing ever was.
export function daysSinceLastLogged(piece, today = todayISODate()) {
  return piece.lastLoggedAt ? daysBetweenInclusive(piece.lastLoggedAt, today) - 1 : null;
}

// A weekly-escalating "this plan has stalled" reminder — distinct from
// computeRevivalTriggers' 60-day staleness reason (lib/revival.js), which
// (as of this same change) only fires once a piece's plan is actually
// finished (isPlanActuallyComplete). That gate left a real gap: a piece
// still mid-learning whose target date has already passed, with no
// practice logged in weeks, got no equivalent nudge at all. This fills
// that gap without touching revival's own mechanism.
//
// Fires only for a piece that's active (mirrors every other
// schedule-related banner's own status gate — paused/archived pieces are
// consistently excluded from these throughout the app), not already in
// revival (revival is its own recovery flow with its own messaging), has
// logged practice at least once (`piece.lastLoggedAt` truthy — the same
// precondition computeRevivalTriggers' staleness check already requires;
// deliberately not extended with a `piece.createdAt` fallback for a piece
// never touched at all, since that's a different situation than "went
// quiet after being practiced"), and whose plan isn't actually complete.
//
// Returns null when none of that applies. Otherwise
// `{ daysSinceLogged, milestoneDays, targetDatePassed }` —
// `milestoneDays` steps in flat weekly increments (14, 21, 28, ...) off
// `daysSinceLogged` rather than displaying that raw, daily-changing number,
// so the reminder's wording only changes once a week instead of every day
// it's shown.
export function computeAbandonedPlanReminder(piece, chunkSet, timeline) {
  if ((piece.status || "active") !== "active") return null;
  if (isInRevival(piece)) return null;
  if (!piece.lastLoggedAt) return null;
  if (isPlanActuallyComplete(piece, chunkSet, timeline)) return null;

  const daysSinceLogged = daysSinceLastLogged(piece);
  // Pass 151: rescheduling or changing the target date counts the 14 days
  // again from that day. The number shown is still the days since a session.
  const since = piece.reminderResetAt > piece.lastLoggedAt ? piece.reminderResetAt : piece.lastLoggedAt;
  if (daysBetweenInclusive(since, todayISODate()) - 1 < 14) return null;

  const milestoneDays = Math.floor(daysSinceLogged / 7) * 7;
  const targetDatePassed = elapsedDay(piece) > timeline.days.length;
  return { daysSinceLogged, milestoneDays, targetDatePassed };
}
