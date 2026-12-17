// Pass 143 — how many days a "minutes per day" plan needs, for a piece on review
// model 2 (docs/Algorithms.md#review-model-v2-planned, "Minutes plans").
//
// The rule this replaces (`computeDaysNeededForMinutesPerDay`, lib/scheduling.js,
// still used for a piece on today's plan) packs every chunk, join and focus block
// into days at three times its price (the learning and "two reviews") and ignores
// what the new ladder really asks for. For a piece on model 2 it was measured to
// give the SAME length at 30 and at 60 minutes a day (each join and focus block
// cost more than the budget on its own), and a plan far heavier than the budget.
//
// What this does instead is what the card asked for: PLAY THE PLAN FORWARD with the
// real code. A simulated learner does every task the real timeline lists for each
// day and logs each as a Full pass, through the real ladder, windows, forms and
// due list, until every chunk is in Holding. The plan is long enough when the
// AVERAGE time of those practice days is no more than the budget plus a 10%
// leeway (MINUTES_PLAN_LEEWAY, below). A search finds
// the shortest such length. Nothing here is a second formula for how long a chunk
// takes: it reads the schedule's own price (`effort * EFFORT_TO_MIN`, a review at
// `reviewPriceShare(piece)` of that, and `runThroughPrice` for a run-through), so a change
// to that price (a different EFFORT_TO_MIN or review share, a later pass) moves every
// length by itself at the next load.
//
// Rules this file keeps (each has a test):
//  - It is a pure function of the piece's STRUCTURE (measures, difficulty, chunking,
//    practice days a week, the budget, the run time, the ladder settings). It never
//    reads the clock, the piece's progress, its start date or its reschedule marker:
//    daysToLearn is re-derived on every load, so a value that depended on today's
//    date or on what was logged would move every time the app opened.
//  - The learner is simplified on purpose: every attempt is a Full pass, at a
//    constant tempo (no target tempo is simulated, so there are no strong passes).
//    A real learner is slower, so this is the SHORTEST the plan could be.
//  - It never throws into a page load: any failure falls back to today's rule.
import { generateAllChunks } from "./chunking";
import {
  getEffectiveTimeline,
  withLiveReviewStatus,
  ladderContextFor,
  tier1DoneAfterSession,
  isReviewModelV2,
  reviewPriceShare,
  reconcileMinutesPerDaySchedule,
} from "./scheduling";
import { computeLadderAdvance, withDueByDate, isPieceLearned } from "./ladder";
import { computeDueReviews, mergeLiveDueReviews } from "./maintenance";
import { nextReviewForm, prepareReturn, contextForForm, isReturnDue } from "./reviewForms";
import { EFFORT_TO_MIN } from "./constants";
import { addDaysISO } from "./utils";

// The longest plan this derives: six months (the owner's limit, 2026-11-22). A piece
// whose budget cannot be met inside it gets this length and `fits: false`, and
// Settings says so in plain words. The reschedule-extend floor (reconcile, below)
// is not held to it: a reschedule may push a plan past six months on purpose.
export const MAX_MINUTES_PLAN_DAYS = 183;
// The shortest plan the search tries (the scheduler wants five practice days or so
// before it adds a final run-through day).
export const MIN_MINUTES_PLAN_DAYS = 7;

// A fixed calendar for the simulation. Only the gaps between dates matter, so any
// start does; it is never the piece's own start date (see "never reads the clock").
const SIM_START = "2000-01-03";

// What the simulation reads from the piece, and nothing else. Anything the timeline
// or the ladder reads is listed here or set below; a field that is not here cannot
// change a length (a name, notes, recordings, the piece's own progress).
const STRUCTURE_FIELDS = [
  "totalMeasures",
  "measureDifficulty",
  "chunkMode",
  "customChunkSize",
  "recurringMode",
  "recurringMeasures",
  "recurringPairs",
  "chunkSplitPoints",
  "sections",
  "practiceDaysPerWeek",
  "minutesPerDay",
  "typicalRunSeconds",
  "ladderConfig",
];

export function planStructureOf(piece) {
  const out = {};
  STRUCTURE_FIELDS.forEach((k) => {
    if (piece[k] !== undefined) out[k] = piece[k];
  });
  return out;
}

// Pass 150 added the two options, for the days-mode "min/day" figure (below). Left out,
// the piece is what Pass 143's minutes plan always simulated: planned by minutes, on
// review model 2.
function simulationPiece(structure, days, { scheduleMode = "minutes", reviewModel = 2 } = {}) {
  return {
    id: "minutes-plan-simulation",
    ...structure,
    startDate: SIM_START,
    daysToLearn: days,
    scheduleMode,
    targetBPM: null,
    progress: {},
    reviewModel: reviewModel === 2 ? 2 : null,
    status: "active",
  };
}

// One logged Full pass, the way App.jsx's handleLogSession records a judged attempt
// (the same real functions; test/review-sim-helper.mjs keeps the other hand-kept
// copy, and a test compares the two, so a change to handleLogSession is changed in
// three places or that test fails). No undo snapshot: the simulation never undoes.
function logFullPass(p, chunkSet, chunkId, day, date, form, partnerIds) {
  const result = "pass";
  const bpm = 60;
  const cleanReps = 5;
  const progress = { ...p.progress };
  // The piece's own plan (Pass 150 plays today's plan too; on it no form is ever sent).
  const ret = prepareReturn({ onModelTwo: isReviewModelV2(p), chunkId, progress, outcome: result, sentForm: form, sentPartnerIds: partnerIds });
  Object.keys(ret.progress).forEach((id) => {
    if (ret.progress[id] !== progress[id]) progress[id] = ret.progress[id];
  });
  const prev = progress[chunkId] || { doneDays: [] };
  const doneDays = prev.doneDays.includes(day) ? prev.doneDays : [...prev.doneDays, day];
  const sessions = [
    ...(prev.sessions || []),
    { day, loggedAt: Date.parse(`${date}T10:00:00`) + (prev.sessions || []).length, loggedDate: date, cleanReps, bpm, outcome: result, durationSeconds: 0, ...ret.formFields },
  ];
  if (!ret.plan.runLadder) {
    progress[chunkId] = { ...prev, doneDays, sessions, flagSnapshot: undefined };
    return { ...p, progress };
  }
  const ctx = contextForForm(ladderContextFor(p, chunkSet.practiceChunks.find((c) => c.id === chunkId), prev, date), ret.plan);
  const advance = computeLadderAdvance(
    {
      stage: prev.stage,
      consecutivePasses: prev.consecutivePasses,
      consecutiveStabilizingFails: prev.consecutiveStabilizingFails,
      practiceBPM: prev.practiceBPM != null ? prev.practiceBPM : bpm,
      targetBPM: null,
      tier1Done: prev.tier1Done,
      needsRelearning: prev.needsRelearning,
      suggestedStartingBPM: null,
      stabilizingEntryBPM: prev.stabilizingEntryBPM,
      settlingEntryBPM: prev.settlingEntryBPM,
      holdingEntryBPM: prev.holdingEntryBPM,
      tempoRatchetK: prev.tempoRatchetK,
      holdingReviewCount: prev.holdingReviewCount,
    },
    { result, effectiveness: "high", asOfDate: date, cleanReps, bpm },
    p.ladderConfig,
    ctx
  );
  const entry = {
    ...prev,
    doneDays,
    sessions,
    currentBPM: bpm,
    stage: advance.stage,
    consecutivePasses: advance.consecutivePasses,
    consecutiveStabilizingFails: advance.consecutiveStabilizingFails,
    practiceBPM: advance.practiceBPM,
    nextDueDate: advance.nextDueDate,
    tier1Done: tier1DoneAfterSession(p, prev, advance.tier1Done, date),
    needsRelearning: advance.needsRelearning,
    stabilizingEntryBPM: advance.stabilizingEntryBPM,
    settlingEntryBPM: advance.settlingEntryBPM,
    holdingEntryBPM: advance.holdingEntryBPM,
    tempoRatchetK: advance.tempoRatchetK,
    holdingReviewCount: advance.holdingReviewCount,
    flagSnapshot: undefined,
  };
  progress[chunkId] = withDueByDate(entry, advance.dueByDate || null);
  return { ...p, progress };
}

// Plays a plan of `days` calendar days forward until every chunk is in Holding.
// Returns the minutes of each PRACTICE day played (rest days and the final
// run-through day are not practice days here), the same days as rows
// ({ day, minutes, runThroughMinutes }, for the tests that compare them with
// test/review-sim-helper.mjs) and the day the last chunk reached Holding (null
// when it never did within `days`).
export function playMinutesPlan(structure, days) {
  return playPlan(simulationPiece(structure, days), days, { untilLearned: true });
}

// The day loop itself, shared by the minutes plan above and the days-mode figure
// below (Pass 150). `untilLearned` stops on the day the last chunk reaches Holding
// (a minutes plan's length is set by that day); otherwise every day of the plan is
// played, as a plan set by a date runs to its date. `learnedDay` is the first day
// every chunk was in Holding either way. On today's plan (no review model) a review
// is the plain chunk at its own price, as in test/review-sim-helper.mjs.
function playPlan(start, days, { untilLearned }) {
  let p = start;
  const modelTwo = isReviewModelV2(p);
  // The review price pass: a review costs this share of the learning price, as the timeline and
  // the due list price it (1 on today's plan, 0.7 on model 2).
  const reviewShare = reviewPriceShare(p);
  const minutes = [];
  const rows = [];
  let learnedDay = null;
  for (let d = 1; d <= days && (!untilLearned || learnedDay == null); d++) {
    // The chunk grid never depends on what has been logged, so it is made once a day.
    const chunkSet = generateAllChunks(p);
    const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
    const date = addDaysISO(SIM_START, d - 1);
    // What the app lists for this day: the timeline, stale reviews stripped, the live
    // due list merged in (TodayTab's own steps, as test/review-sim-helper.mjs does).
    const timeline = withLiveReviewStatus(getEffectiveTimeline(p, chunkSet, { asOfDay: d }), p, d);
    const day = timeline.days[d - 1];
    if (!day || day.type !== "learning") continue;
    const merged = mergeLiveDueReviews(day, computeDueReviews(p, chunkSet, date));
    const ids = [...new Set([...merged.newChunkIds, ...merged.specialChunkIds, ...merged.reviewChunkIds])];
    const reviewIds = new Set(merged.reviewChunkIds);
    // A run-through placed on the day is time on the day (Pass 142); it is not a task
    // and logs nothing against a chunk.
    const runThroughMinutes = day.runThroughMinutes || 0;
    let total = runThroughMinutes;
    for (const id of ids) {
      const isReview = reviewIds.has(id) && !merged.newChunkIds.includes(id) && !merged.specialChunkIds.includes(id);
      if (modelTwo && isReview && isReturnDue(p.progress[id], date)) {
        // A return takes a form and is priced at that form's own measures (Pass 141).
        const f = nextReviewForm(byId[id], chunkSet, p.progress);
        total += f.formChunk.effort * EFFORT_TO_MIN * reviewShare;
        p = logFullPass(p, chunkSet, id, d, date, f.form, f.partnerIds);
        continue;
      }
      // The next-day touch is a review too (a Tier 1 review before the first return).
      total += byId[id].effort * EFFORT_TO_MIN * (isReview ? reviewShare : 1);
      p = logFullPass(p, chunkSet, id, d, date, null, null);
    }
    minutes.push(total);
    rows.push({ day: d, minutes: total, runThroughMinutes });
    if (learnedDay == null && isPieceLearned(p, chunkSet)) learnedDay = d;
  }
  return { minutes, rows, learnedDay };
}

const average = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

// How far over the minutes per day the average practice day may run and still count
// as fitting: 10% (the owner's word, 2026-12-01; the same band the scheduler's own
// minutes plans use). The simulated learner is perfect, and a real day swings around
// its average anyway, so the plan is not lengthened for a few minutes. The budget the
// person set is unchanged everywhere it is shown; only this test of "fits" has the band.
export const MINUTES_PLAN_LEEWAY = 0.1;

// Does a plan of `days` fit the budget? Learned inside the plan, and the average
// practice day (from day 1 to the day the last chunk reached Holding) no more than
// the budget plus its leeway. What happens after the piece is learned is maintenance,
// shown as due reviews, and does not set the length.
function fitsAt(structure, budget, days) {
  const { minutes, learnedDay } = playMinutesPlan(structure, days);
  return learnedDay != null && average(minutes) <= budget * (1 + MINUTES_PLAN_LEEWAY);
}

// How the search finds the length: a bisection between the shortest plan tried and six
// months. Whether a plan "fits" is NOT smooth in its length: near the shortest the
// ladder can finish, a longer plan sometimes fails where a shorter one fits (the last
// chunk reaches Holding a day after the plan's end, then a day before; measured on a
// 60-measure piece: fits at 96 days, not at 99, 100, 101, 104, ...). So the answer is
// "a length that fits, and the day before does not", not "the shortest that ever
// fits", and a few lengths above it may not fit. A weekly walk down from six months
// was tried and was no steadier as the budget changed (measured on 22 budgets), so it
// was not kept. The top of the range tries the last few days, so one unlucky day
// cannot read as "does not fit in six months". `fits` is a parameter so a test can
// check the search on its own, without the simulation.
const TOP_DAYS_TRIED = [MAX_MINUTES_PLAN_DAYS, MAX_MINUTES_PLAN_DAYS - 3, MAX_MINUTES_PLAN_DAYS - 6];

export function searchMinutesPlan(structure, budget, fits = fitsAt) {
  let hi = null;
  for (const d of TOP_DAYS_TRIED) {
    if (fits(structure, budget, d)) {
      hi = d;
      break;
    }
  }
  if (hi == null) return { days: MAX_MINUTES_PLAN_DAYS, fits: false };
  let lo = MIN_MINUTES_PLAN_DAYS - 1;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(structure, budget, mid)) hi = mid;
    else lo = mid;
  }
  return { days: hi, fits: true };
}

const CACHE_LIMIT = 64;
const planCache = new Map();
const dayCache = new Map();

// For the tests only: the memory above would hide a change of behavior between two calls.
export function clearMinutesPlanCache() {
  planCache.clear();
  dayCache.clear();
}

// Pass 150 — the days-mode "At least N/day on average" figure (ScheduleFields, and the
// Settings summary). A plan set by a date used to show a figure that priced only the
// first time each chunk is learned (`minutesPerDayForDaysPlan`, lib/scheduling.js), so
// it was a third to two thirds of what the plan really asks: it left out every return
// to a chunk already learned (Pass 144 measured it at 0.67 of the updated plan's real
// load and 0.31 of today's plan's, on plans of 30 to 120 days; on a plan of three weeks
// or less its padding, 1 / 0.65 and LIBERAL_FACTOR, could outweigh the returns). This plays the piece's own plan forward with the
// same learner as the minutes plan, at the plan's own length and on the piece's own
// review plan, to its last day, and reports the average practice day.
//
// DISPLAY ONLY. The saved `minutesPerDay` of a piece planned by days still comes from
// the earlier rule, because three things read it as an input (the reschedule check's
// "at your current pace", the revival plan's daily packing, and today's plan's final
// run-through day) and the owner chose not to change any schedule (2026-12-03). The
// learner is perfect (every attempt a Full pass), so the figure is the LEAST a real
// learner should expect on average, which is why the line says "at least".

// What this simulation reads from the piece: the minutes plan's list without the
// budget, which a plan set by a date never reads (the final run-through day on today's
// plan does, and it is not a practice day here). Kept out so the saved minutes per day,
// which ScheduleFields rewrites, cannot move the figure or bust the memory.
const DAYS_PLAN_FIELDS = STRUCTURE_FIELDS.filter((k) => k !== "minutesPerDay");

export function daysPlanStructureOf(piece) {
  const out = {};
  DAYS_PLAN_FIELDS.forEach((k) => {
    if (piece[k] !== undefined) out[k] = piece[k];
  });
  return out;
}

// Every practice day of a plan set by a date, played to its last day. `reviewModel` is
// 2 for the updated plan, anything else for today's plan.
export function playDaysPlan(structure, days, reviewModel) {
  return playPlan(simulationPiece(structure, days, { scheduleMode: "days", reviewModel }), days, { untilLearned: false });
}

// The figure is rounded UP to the next 5 minutes (the earlier figure did the same), so
// it never reads lower than the played-forward average.
export const DAY_FIGURE_STEP = 5;

// { minutes, average, practiceDays, learnedDay } for a piece planned by days, or null
// when there is nothing to show (a piece planned by minutes, no practice day, nothing
// to practice) or the simulation fails, in which case the caller shows the saved
// minutes per day as before; it never throws into a page. `minutes` is what to show,
// `average` the exact played-forward average. Pure: never reads the clock, the start
// date, the progress or a reschedule marker (the plan is the whole plan from its first
// day, as the earlier figure was). Remembered per structure, length and review plan,
// so a Settings page that re-renders on every keystroke runs it once. `play` is
// there so a test can make it fail.
export function averagePracticeDay(piece, play = playDaysPlan) {
  if (!piece || piece.scheduleMode !== "days") return null;
  // A revival's plan is packed from the saved minutes per day itself (computeRevivalPlan),
  // not from this timeline, so the saved figure is the true one there.
  if (piece.revival && piece.revival.active) return null;
  const days = Math.max(1, Math.round(Number(piece.daysToLearn) || 1));
  const model = isReviewModelV2(piece) ? 2 : null;
  const structure = daysPlanStructureOf(piece);
  const key = JSON.stringify({ structure, days, model });
  if (play === playDaysPlan && dayCache.has(key)) return dayCache.get(key);
  let result;
  try {
    const { minutes, learnedDay } = play(structure, days, model);
    const avg = average(minutes);
    result =
      minutes.length && avg > 0
        ? Object.freeze({
            minutes: Math.max(DAY_FIGURE_STEP, Math.ceil(avg / DAY_FIGURE_STEP) * DAY_FIGURE_STEP),
            average: avg,
            practiceDays: minutes.length,
            learnedDay,
          })
        : null;
  } catch (err) {
    if (typeof console !== "undefined") console.warn("Days plan: could not play the plan forward, showing the saved minutes per day.", err);
    return null;
  }
  if (play === playDaysPlan) {
    if (dayCache.size >= CACHE_LIMIT) dayCache.delete(dayCache.keys().next().value);
    dayCache.set(key, result);
  }
  return result;
}

// { days, fits } for a piece on review model 2 planned by minutes per day. `fits` is
// false when even MAX_MINUTES_PLAN_DAYS cannot meet the budget (days is then the
// maximum). Remembered per structure: a search is about nine simulated plans, and
// this runs on every load and every time Settings re-reads the schedule.
export function modelTwoMinutesPlan(piece) {
  const structure = planStructureOf(piece);
  const budget = Math.max(5, Number(piece.minutesPerDay) || 30);
  const key = JSON.stringify(structure);
  const hit = planCache.get(key);
  if (hit) return hit;
  const result = searchMinutesPlan(structure, budget);
  if (planCache.size >= CACHE_LIMIT) planCache.delete(planCache.keys().next().value);
  planCache.set(key, Object.freeze(result));
  return result;
}

// The one function every load path calls in place of
// scheduling.js's reconcileMinutesPerDaySchedule (storage.js's validateAndMigratePiece
// and pieceMerge.js): a piece on today's plan, or planned by days, goes straight to
// it and is untouched; a piece on model 2 planned by minutes gets the plan-forward
// count. The reschedule-marker floor is that function's, applied to either.
// `plan` is the day count itself; a test passes one that fails to prove the fallback
// (lib/accountSync.js's planSettle takes a `build` for the same reason).
export function reconcileMinutesPlan(piece, plan = modelTwoMinutesPlan) {
  if (piece.scheduleMode !== "minutes" || !isReviewModelV2(piece)) return reconcileMinutesPerDaySchedule(piece);
  let days;
  try {
    days = plan(piece).days;
  } catch (err) {
    // Never break a page load: today's rule is what every piece had before.
    if (typeof console !== "undefined") console.warn("Minutes plan: could not play the plan forward, using the earlier rule.", err);
    return reconcileMinutesPerDaySchedule(piece);
  }
  return reconcileMinutesPerDaySchedule(piece, days);
}

// Settings' "Update this piece's review plan" button and its way back
// (App.jsx's handleSetReviewModel) go through this. Switching the plan changes
// what a minutes-per-day piece's length should be (the earlier rule's count and the
// plan-forward count differ), and a load re-derives it anyway, so without this the
// piece showed the OLD length until the next load or Settings save (found in Pass
// 143's review). A piece planned by days gets the switch and nothing else, exactly
// as before. Never reads the clock or the piece's progress, like everything here.
export function pieceWithReviewModel(piece, model, plan = modelTwoMinutesPlan) {
  const switched = { ...piece, reviewModel: model === 2 ? 2 : null };
  return switched.scheduleMode === "minutes" ? reconcileMinutesPlan(switched, plan) : switched;
}
