# Decisions

> **Purpose:** A durable log of significant product/design decisions — what
> was decided, why, and what alternatives were considered — so reasoning isn't
> lost when the person who made the call isn't in the room (or the chat) anymore.
> **Audience:** Anyone about to revisit a past decision — future-you especially,
> since "why did we do it this way" is the question this doc exists to answer
> without re-deriving it from scratch.
> **Scope:** Decisions with lasting rationale. Not a changelog (see `git log`
> for that) and not current feature status (see [Roadmap.md](Roadmap.md)).
> **Related:** [Product-Principles.md](Product-Principles.md) ·
> [UX-Principles.md](UX-Principles.md) · [Roadmap.md](Roadmap.md)
> **Update when:** A significant decision is made — especially one that
> overturns a previous entry here (mark the old one superseded, don't delete
> it) — or an open question below gets resolved.

Entries are grouped by theme, newest-relevant first within each group. Each
entry: the decision, why, and alternatives considered where known.

## Punishment mechanics

**Decision: no streak concept anywhere in the app — no "current streak,"
"longest streak," streak-freeze mechanics, or "days since last practiced."
Treated as permanent product policy, not a one-off preference.**

- **Why:** A broken streak discourages exactly when discouragement is least
  helpful, and a long streak becomes something to anxiously protect rather
  than a healthy signal to act on.
- **Alternative shipped instead:** rolling-window consistency ("9 of last 14
  days") and a non-alarming heatmap (teal for practiced, neutral — not red —
  for untouched days).
- See [Product-Principles.md](Product-Principles.md#no-punishment-mechanics)
  and [UX-Principles.md](UX-Principles.md#visual-language-is-never-punitive).

## Confidence scoring

**Decision: confidence must be reps-and-tempo-quality-weighted, not "a
session happened."**

- **Why:** An earlier version let any logged session count as full credit
  regardless of how few clean reps or how slow the tempo — logging fewer
  clean reps at a lower BPM didn't move the score at all, which defeated the
  entire point of "confidence is earned."
- See [Algorithms.md](Algorithms.md#confidence).

**Decision: a manual override (`manualConfidence`) always wins over the
computed score, with no conditions.**

- **Why:** The formula is a hand-tuned heuristic (see
  [Research.md](Research.md)), not ground truth; the learner's own judgment
  about their own playing should never be overridden by an approximation.
- **Known accepted gap:** no set-date is recorded for the override, so
  historical reconstruction (`computeConfidenceAsOf`) can't correctly
  exclude an override that didn't exist yet at the reconstructed date. Not
  fixed — see [Data-Model.md](Data-Model.md#known-simplifications-worth-knowing-about).

## Scheduling

**Decision: "behind schedule" triggers only on a chunk whose scheduled day
has already passed with zero sessions logged — never a same-day cumulative
comparison.**

- **Why:** The earlier cumulative planned-vs-actual comparison incorrectly
  flagged "behind schedule" on the very day something was completed, before
  the day was even over.
- See [Algorithms.md](Algorithms.md#behind-schedule-detection).

**Decision: transitions are scheduled as soon as both flanking chunks are
introduced, not batched into the back half.**

- **Why:** An early version delayed transitions unnecessarily via an
  index-based spread (`i % backSpan`-style), which meant seam-practice was
  needlessly deferred even when both sides were already learnable.
- **Watch for regression:** that same offset pattern legitimately belongs on
  the *combos* loop — if it reappears on the *transitions* loop, that's the
  bug returning. See [Algorithms.md](Algorithms.md#timeline--scheduler).

**Decision (Pass 89): introduction order is difficulty-first, not raw
measure order — hard chunks and their immediate measure-neighbors move to
the front of the introduction queue, ahead of easier material that comes
earlier in the piece.**

- **Why:** A hard passage sitting late in a piece's raw measure order used
  to wait its turn behind everything before it, regardless of difficulty —
  so the material most likely to need the most repetitions got the least
  runway before the plan's own deadline. Front-loading it instead gives it
  more total practice time across the plan.
- **Mechanism:** `sortPracticeChunksForIntroduction`
  (`lib/scheduling.js`) sorts a copy of `practiceChunks` into 4 tiers
  before the existing effort-spreading placement loop (the loop itself is
  untouched — only the order it's fed changes): tier 0 (a chunk whose
  trouble spots just resolved — no data source yet, since the Trouble-spot
  pass hasn't shipped, so this tier is always empty for now, built early so
  that pass doesn't need to touch this sort again), tier 1 (hard chunks),
  tier 2 (a hard chunk's immediate array-neighbor — one measure-chunk
  before or after it), tier 3 (everything else). Ties within a tier keep
  measure order via a stable sort.
- **Neighbor definition confirmed, not assumed:** tier 2's "immediate
  measure-neighbor" is `practiceChunks[i-1]`/`practiceChunks[i+1]` — the
  same adjacency `generateComboChunks` (`lib/chunking.js`) already uses to
  build a combo around a hard chunk. Checked against that function before
  building this, rather than inventing a second definition of adjacency.
- **Accepted, not chased:** a hard chunk's neighbor's own neighbor (one
  degree further out) stays at tier 3 — this pass only reaches one degree
  out, not a wider blast radius around each hard chunk.
- **Deliberate UX consequence:** day one of a plan no longer necessarily
  shows the piece's literal opening measures — it shows whichever material
  is highest-priority under this order, which can be a hard passage from
  anywhere in the piece. A learner expecting "day one starts at the
  beginning" will see something different for a piece with hard material
  later on.
- **Scope, deliberately bounded:** this pass only reorders *which day a
  chunk is introduced on* — it doesn't touch daily-load balancing (a
  separate, later smoothing pass) and doesn't change transitions' or
  combos' own placement logic, which already depend only on
  `introducedDay` lookups (never chunk-array position) and so need no
  changes to keep working correctly under the new order.
- See [Algorithms.md](Algorithms.md#timeline--scheduler).

**Fix (same-session follow-up to Pass 90, on direct request): tier 2's
neighbor check must survive a rescheduled remainder's gaps.**

- **Why:** rescheduling reuses `computeTimeline` on a *filtered*
  `practiceChunks` — only whatever's still unpracticed, per
  `getEffectiveTimeline`. The original neighbor check compared array
  position (`practiceChunks[i-1]`/`[i+1]`), which happens to equal true
  measure adjacency on the pristine, gapless list this sort normally
  receives — but once rescheduling removes an already-practiced chunk from
  the middle, two chunks that are *not* really next to each other in the
  piece can end up array-adjacent purely because whatever used to sit
  between them is gone. Confirmed as a real, reproduced bug (not
  hypothetical): a chunk two measure-chunks away from a hard one got
  wrongly promoted to tier 2 once the chunk actually between them had
  already been practiced and dropped out of the remainder — its own
  genuine neighbor still got correctly prioritized, but so did this
  unrelated, farther-away chunk.
- **Important nuance: this was never "rescheduling doesn't know about the
  new rules."** Rescheduling calls the very same `computeTimeline` that
  Pass 89/90 modified — the tier-sort and the daily-workload smoothing both
  already ran on a reschedule's remainder before this fix, correctly. The
  bug was narrower and easy to conflate with that broader-sounding
  framing: only the *neighbor* half of tier 2 broke, and only once a chunk
  from the middle of the sequence had already been removed.
- **Fix:** match neighbors by actual measure boundary
  (`prevChunk.end + 1 === c.start` / `c.end + 1 === nextChunk.start`)
  instead of raw array index. The two are equivalent on the pristine list
  (nothing changes there — the existing [Pass 89] tests still pass
  unchanged), and boundary matching correctly finds *no* neighbor across a
  gap instead of inventing a false one.
- **Same-session follow-up within this fix:** `introductionTierById` was
  also being silently dropped by `getEffectiveTimeline`'s own explicit
  return shape (it never spreads `computeTimeline`'s full result) — fixed
  by merging it the same way `introducedDay` already is. Nothing reads it
  yet outside this pass's own smoothing and tests, but there's no reason a
  rescheduled piece's tier data should be any less available than a
  never-rescheduled one's.
- Verified by reverting the fix and re-running the new regression test to
  confirm it actually fails, then restoring it — same standard this
  codebase already holds every regression test to.
- See [Algorithms.md](Algorithms.md#timeline--scheduler) and
  [Algorithms.md](Algorithms.md#rescheduling).

**Decision: add a bounded review-load smoothing pass to the scheduler.**
**Superseded by Pass 90 — see the decision below.** Accurate history of
what shipped originally, not a description of current behavior: this
pass only ever moved Tier 2 reviews, and only ever measured load against
a single `scheduleMode: "days"`-shaped average with no minutes-mode
variant.

- **Why:** Fixed-offset spaced review (`[1,3,7,14]` days after introduction)
  meant any day with a lot of new introductions produced a correspondingly
  overloaded review day later on — daily practice time swung heavily even
  though the plan's *average* load was reasonable.
- **Approach chosen:** nudge individual overloaded review instances ±1–2
  days within their valid window (never before intro+1, never past the plan
  end) rather than redesigning the offset system itself — a targeted fix
  over a bigger rework, since the offsets themselves work fine on average.
- See [Algorithms.md](Algorithms.md#timeline--scheduler).

**Decision (Pass 90): replace the reviews-only smoothing pass above with
one unified daily-workload smoothing mechanism covering introduction,
transitions/combos, and reviews together — not the two running side by
side.**

- **Why now:** the difficulty-first reorder (Pass 89) can concentrate
  several heavy chunks onto the same front day; the old mechanism could
  only ever relieve that by moving *reviews*, never the introductions
  actually causing it.
- **Confirmed before building, not guessed at — two real forks:**
  1. *Replace vs. run alongside.* Two mechanisms with different overload
     thresholds, each blind to what the other just moved, risked
     undoing each other's fixes on the same day. Resolved: replace, one
     mechanism, one set of thresholds.
  2. *Sequencing inside `computeTimeline`.* Transitions/combos/reviews all
     compute their placement directly from `introducedDay` — if smoothing
     could still move a chunk's introduction *after* those existed,
     whatever was anchored to it would go stale (a transition scheduled
     off a day its own chunk no longer occupies). The two options were:
     settle introduction first, or let anything move and reflow whatever
     depended on it. This codebase has no existing mechanism for that kind
     of reflow — building one would be a meaningfully bigger, riskier
     change than resequencing one phase earlier. Resolved: settle
     introduction first (Phase A.5 in Algorithms.md), so a practice
     chunk's `introducedDay` is permanently final before rules 2-4 ever
     read it; only transitions/combos/reviews are eligible for the later,
     broader pass.
- **The band, and why it's scheduleMode-aware:** ceiling 125%/floor 80% of
  the relevant average for `scheduleMode: "days"`; ceiling 110%/floor 90%
  of `piece.minutesPerDay` for `scheduleMode: "minutes"` — that mode's
  whole premise is a fixed daily budget, not a derived average, so its
  band is relative to that fixed number instead.
- **Move selection:** lowest-priority item first (Pass 89's tier; an
  untiered item — a transition, combo, or a review of one — defaults to
  tier 3), same-tier ties broken by smallest size. When more than one
  forward candidate would help, the one leaving the smaller *combined*
  distance outside the band (source + destination together) wins — a move
  that would just relocate the same overshoot elsewhere, or make the total
  worse, is declined outright rather than forced.
- **A pre-existing test needed updating, not just re-running, as a direct
  result:** `test/scheduling.test.mjs`'s "three chunks due on the same
  overloaded day" test used to assert all three always relocate, under the
  old mechanism's cruder accept-a-move rule (destination's current load + a
  flat 6-minute margin < source's current load — blind to whether the
  destination itself ends up newly overloaded). Confirmed by running that
  exact fixture against the pre-Pass-90 code: it does relocate all three,
  but by chaining each one forward across multiple passes into
  progressively worse territory (day 9 → days 11/12/13) rather than
  settling nearby — a symptom of the old rule having no concept of "is this
  actually still a problem," just "is there anything even slightly lighter
  nearby." Under the new, stricter rule, exactly one of the three stays on
  day 9 in that fixture, because every candidate move for it would make the
  *combined* overshoot worse, not better — the test's expected count of
  reviews left behind changed from 0 to 1 to match this, with the reasoning
  recorded inline.
- See [Algorithms.md](Algorithms.md#timeline--scheduler).

**Decision: reserve only the final day as a pure consolidation/run-through
day, not a larger tail.**

- **Why:** Earlier iterations reserved a much bigger tail for pure
  run-throughs, which wasted the back half of the plan on repetition instead
  of targeted transitions/combos/review work.

**Decision: the Timeline wizard step fixes a real calendar deadline date
(`piece.targetDate`) rather than a raw day count, and a separate
`piece.practiceDaysPerWeek` (3–7) bakes actual rest days into the generated
plan instead of assuming every calendar day is a practice day.**

- **Why:** Asking for "days to learn it" as a bare number forced the user to
  do the date math themselves, and silently assumed 7-day-a-week practice —
  unrealistic for most learners and in tension with
  [Product-Principles.md](Product-Principles.md#no-punishment-mechanics)'s
  spirit of not designing around an idealized, uninterrupted practice
  schedule. This is a separate calendar-date surface from the open question
  below about Progress's velocity-based projection — see that entry for how
  the two now relate.
- **Approach chosen:** `computeTimeline`'s day array still spans
  `daysToLearn` as a plain 1..N sequence — `daysToLearn` now just means
  *calendar* days instead of *practice* days. Rest days are computed once
  (`computeRestDayFlags`, spreading `7 - practiceDaysPerWeek` rest days
  evenly across every rolling 7-day window via the same running-accumulator
  technique already used for spreading new-chunk introduction by effort) and
  every placement step — new-chunk introduction, transitions, combos, spaced
  review — walks the filtered list of non-rest day indices instead of the
  raw range. This kept `getCurrentDay` (calendar-day-since-plan-start —
  originally `createdAt`, now `startDate`, see the entry below) completely
  unchanged, since "day N" is still exactly N calendar days after the plan
  began; only *what gets scheduled onto* a given day number changed.
- **Alternative considered:** keeping `daysToLearn` as a practice-day count
  and giving `getCurrentDay` its own weekly-pattern-aware calendar mapping.
  Rejected — every UI surface that reads `timeline.days[i].dayNumber`
  (Timeline, Progress, Today) treats it as an opaque plan index, so pushing
  the rest-day logic into `computeTimeline` alone touched far less of the
  app than teaching `getCurrentDay` and every calendar-facing consumer about
  a weekly cadence.
- See [Algorithms.md](Algorithms.md#timeline--scheduler).

**Decision: `getCurrentDay` anchors on an explicit `piece.startDate`, not
`piece.createdAt`.**

- **Why:** `createdAt` is set once, at record-creation time, and — critically
  — an *imported* piece's `createdAt` came from whatever the source backup
  file had, unmodified. A backup containing pieces set up weeks or months
  earlier would import with that stale `createdAt` intact, so `getCurrentDay`
  (calendar-day-since-`createdAt`) immediately computed an elapsed-day count
  far past the plan's length — the piece landed on its last scheduled day (or
  the final consolidation/run-through day) the moment it was imported, even
  though the user hadn't practiced it yet in this app. The Master Agenda tab
  surfaced this loudly (see below) because it evaluates every piece's current
  day at once, but the same bug affected the single-piece Today/Overview
  views too, just less visibly since there was nothing to compare against.
- **Approach chosen:** added `piece.startDate` (an explicit "YYYY-MM-DD",
  editable on the Schedule tab, defaulting to today) as the sole scheduling
  anchor. `createdAt` reverts to pure bookkeeping — sort order in the piece
  switcher and work grouping, nothing else. On import, `createdAt` is always
  reset to the import moment (staggered per piece to preserve relative
  order), while `startDate` is *kept* if the source already had one (so
  restoring your own backup of an in-progress piece doesn't reset it to day
  1) and otherwise defaults to the import date. Pieces already saved without
  `startDate` are backfilled to today and immediately re-persisted at load
  time (`validateAndMigratePiece` / `loadPiecesFromStorage` in storage.js) —
  a transient per-render fallback would have meant a never-revisited piece's
  "day 1" kept drifting forward to whatever day it happened to load on,
  since there'd be nothing durable to diff against.
- **Alternative considered:** deriving `startDate` from `createdAt` on
  legacy/imported pieces instead of defaulting to today. Rejected — that's
  exactly the bug being fixed; a stale `createdAt` is stale regardless of
  which field reads it.
- See [Data-Model.md](Data-Model.md), [Algorithms.md](Algorithms.md#timeline--scheduler).

**Decision: `autoChunkSize()` always returns 4 measures, regardless of piece
length — the previous 2/4/8/12 tiering by `totalMeasures` (≤32/≤80/≤160/>160)
was removed.**

- **Why:** User-directed simplification after noticing "Determine
  automatically" gave an 106-measure piece 8-measure chunks instead of the
  4 they expected everywhere. Explicitly chose the flat-4 option over either
  leaving the tiering as-is or only changing the wizard's starting value.
- **Consequence:** existing pieces using `chunkMode: 'auto'` on longer pieces
  (>80 measures) will regenerate with smaller, more numerous practice chunks
  than before the next time their timeline recomputes — this is a real
  change to those pieces' schedule structure, not just new-piece defaults.

**Decision: `daysToLearn` reconciliation for `scheduleMode: "minutes"` moved
out of `ScheduleFields`'s `useEffect` into a pure function
(`reconcileMinutesPerDaySchedule`, `lib/scheduling.js`) called from piece
load (`validateAndMigratePiece`) and from the backup-import merge, not just
from the Wizard/Settings UI.**

- **Why:** A user reported importing several pieces set to a fixed
  `minutesPerDay` (e.g. 15) that instead showed tasks far exceeding that
  per day, with every piece landing on the same ~14-day plan regardless of
  its actual size. Root cause: `computeTimeline` treats `daysToLearn` as a
  given input and never checks it against `minutesPerDay`; the code that
  derives "how many days does this budget actually need" only existed as a
  React `useEffect` inside `ScheduleFields`, which is only mounted while a
  human has the Wizard's or Settings' Schedule panel open. A piece loaded
  from storage or merged in from an imported backup never passed through
  that component, so `daysToLearn` just kept whatever value the stored/
  imported data happened to carry — including a backup hand-edited to
  change `minutesPerDay` without updating `daysToLearn` to match, a
  workflow this project's own docs already call out as legitimate (see the
  import-matching decision above).
- **Approach chosen:** extracted the derivation as a pure function taking
  `chunkSet` directly (matching the existing convention of
  `computeTimeline(piece, chunkSet)` and friends), reused by both the live
  UI effect and the two non-UI entry points. Also folded an estimate of
  spaced-review load into the day-count derivation, which the original
  `ScheduleFields` version didn't account for at all — without it, the
  derived day count was "enough" for introduction alone but still ran over
  budget once review load landed on top. See
  [Algorithms.md](Algorithms.md#deriving-daystolearn-from-minutesperday-schedulemode-minutes).
- **Known limitation, not fixed here:** this derivation estimates a day
  count, it doesn't cap any individual day. `computeTimeline`'s own
  placement (new-chunk introduction spread only across the first half of
  learning days, per the rule above) means early days can still run
  somewhat over `minutesPerDay`, and a piece whose chunk size is large
  relative to a very tight budget can have a single introduction cost more
  than the entire daily budget on its own — no number of extra days fixes
  that specific case; only a smaller chunk size would. Redesigning
  `computeTimeline`'s placement itself to hard-cap daily minutes was judged
  out of scope for this fix.

**Decision (Pass 21): "Reschedule all" (Master Agenda) is the multi-piece
form of the existing per-piece Reschedule button — same marker shape, same
rebalancing logic, applied across every eligible piece behind a single
confirmation.**

- **`planRescheduleForPieces` (`lib/scheduling.js`)** selects the
  behind-schedule pieces and builds each one's `rescheduleMarker` anchored
  to *that piece's own* current day, not a single shared day number —
  pieces in a bulk reschedule started on different dates. It deliberately
  leaves alone: paused/archived pieces, pieces mid-revival (revival
  replaces the plan's pacing entirely), pieces past the end of their own
  plan (no meaningful "behind schedule" once a piece has moved to
  maintenance), and pieces with every chunk already practiced. One
  malformed piece is skipped rather than taking the whole bulk action
  down. Results are ordered furthest-behind first.
- **Follow-up fix, same pass:** the bulk confirmation originally gave
  *less* information than doing the same pieces one at a time — the
  per-piece dialog checks whether the not-yet-started work actually fits
  in the days left and says so, the bulk path didn't. Fixed by lifting
  that check into a shared `estimateRescheduleFit` (`lib/scheduling.js`)
  used by both dialogs, so they can't drift apart; the bulk dialog names
  the pieces that won't fit and points at the per-piece button for detail,
  rather than stacking one full warning per piece.
- **Follow-up fix, same pass — the more serious one:** non-active pieces
  have to be saved to `localStorage` by hand during a bulk reschedule,
  because the app's save effect only ever persists the *active* piece.
  The original write happened *after* the in-memory state update and
  reported failure through the storage-error banner — but that same state
  change re-runs the save effect, which re-derives the banner purely from
  the active piece's result, silently clearing a failure that belonged to
  a different piece. A partly-failed bulk reschedule would look
  successful on screen and revert on the next reload. Fixed: the
  hand-written pieces are now saved *first*, only what actually saved is
  applied to state, and a failure is reported via `window.alert` (which
  the save effect can't overwrite) naming the piece that failed. Verified
  by stubbing `localStorage` to reject one non-active piece mid-bulk-save.
- **Consequence noted here at the time, since resolved (see below):** at
  the time of this pass, the app only ever auto-persisted the active
  piece, so this fix had to save non-active pieces by hand — any future
  multi-piece-writing feature would have needed to do the same. **That's
  no longer true.** A Pass 29 follow-up generalized the save effect itself
  to persist every entry in `pieces` on any change, not just the active
  one, closing this gap at the root rather than leaving each feature to
  work around it locally — see the [UX](#ux) section below for that fix.
  Pass 32a's sidebar-reorder feature (`moveGroup`, `App.jsx`) writes to
  multiple non-active pieces and relies on that generalized effect
  directly, with no hand-written `savePieceToStorage` calls of its own —
  confirmed working via an actual reload, not just this note.

**Decision (Pass 21): "Pick a random piece to practice" (Master Agenda)
picks only from pieces with actual work today.**

Eligible pool is every piece with a scheduled learning day or a due
maintenance review as of the date being viewed — the same pieces already
shown as cards on that day's agenda. Pieces mid-revival are excluded, same
reasoning as everywhere else revival opts out of day-based scheduling:
revival work isn't scheduled to a day, so "practice this today" doesn't
apply to it. Offered only from two or more eligible pieces — picking "at
random" from a single candidate is just a slower way to click its card.

**Decision (Pass 21): `RandomStartPanel` (originally revival-only) now
also covers a maintenance due-review session, on the same "don't let
yourself choose the starting point" reasoning.**

Generalized rather than duplicated: it accepts either a ready-made
cross-piece pool (built via the exported `chunkEntry` helper, so labelling
can't drift between the revival and maintenance callers) or the original
single-piece props, which `RevivalTab` still passes unchanged. Sections
stay in the pool only in the single-piece (revival) form — a section that
isn't due isn't part of a due-review session, so including it there would
misrepresent what's actually due.

**Decision: the single-piece reschedule confirmation, when the remaining
work doesn't fit the days left, offers a concrete way out instead of just a
warning — different concrete actions depending on `scheduleMode`.**

- **`scheduleMode: "days"`:** two buttons — change the target date to a
  suggested one, or reschedule into the existing (tighter) window. The
  suggested date is computed from the same `requiredDays` estimate
  `estimateRescheduleFit` already returns (`newDaysToLearn = currentDay -
  1 + requiredDays`, then that many days out from `piece.startDate`) — not
  a second, independently-tuned calculation. "Reschedule into the existing
  window" is the pre-existing single-button behavior, unchanged.
- **`scheduleMode: "minutes"`:** a single button, not a choice. There is no
  target date to offer changing — one was never set in this mode
  (`minutesPerDay` is the fixed input, `daysToLearn` the derived output),
  and there's no "protect the tight deadline" alternative worth offering
  either, since minutes-mode has no calendar deadline to protect in the
  first place. The only sensible action is to extend `daysToLearn` to fit,
  at the same `minutesPerDay` — decided directly by the user (not inferred)
  after the first version of this feature surfaced a real bug (below).
- **The day/days pluralization in this dialog was also fixed** — plural
  except for exactly 1 ("1 day remains" / "N days remain"), no parenthesized
  "day(s)".
- **A real bug, found on critical review of the first version (which only
  built the "days" mode path, extended verbatim to "minutes" mode by
  writing `daysToLearn` directly): the extension silently reverted on the
  next reload for a `scheduleMode: "minutes"` piece.** `daysToLearn` in
  that mode is unconditionally recomputed from total effort and pace by
  `reconcileMinutesPerDaySchedule` (`lib/scheduling.js`) on every load,
  with no notion of days already elapsed without practice — it doesn't
  know a reschedule just extended the plan, so it silently overwrote the
  extension back down. Verified concretely (not just reasoned about):
  seeded a behind-schedule minutes-mode piece, extended it, confirmed
  `daysToLearn` was correct immediately, reloaded, watched it revert. The
  banner gave no sign anything was wrong either way — "behind schedule"
  correctly waits for a day to actually lapse before flagging misses, so
  the reverted extension wouldn't have shown a symptom until days later.
- **The fix:** `reconcileMinutesPerDaySchedule` now floors its recomputed
  value at the piece's existing `daysToLearn` *while a `rescheduleMarker`
  is in effect* — never shrinks a deliberate extension back down, but
  changes nothing when there's no marker (every pre-existing minutes-mode
  piece) or when the marker is present but `daysToLearn` was never actually
  extended (the ordinary "reschedule anyway" path, which never touches
  `daysToLearn` at all — the floor is a true no-op there). The floor clears
  itself the moment the piece is next saved from Settings, since that
  already clears `rescheduleMarker` — so an intentional pace/measure edit
  still recomputes from scratch as it always did. Verified with 5 new
  `lib/scheduling.js` tests (CLAUDE.md: lib-level regression coverage,
  the component layer has none), one of which was confirmed to actually
  fail by reverting the floor and watching it go red.
- **Consequence for later work:** `piece.targetDate` is a `scheduleMode:
  "days"`-only *input* to the scheduler, never itself read by
  `computeTimeline` — `daysToLearn` is the only field that actually drives
  plan length, in both modes. A feature that writes `targetDate` expecting
  it to change the schedule on its own, without also touching
  `daysToLearn`, will silently do nothing.

**Decision: fix `computeTimeline`'s new-chunk introduction spread from a
per-day-reset accumulator to a cumulative-boundary assignment.**

- **Why:** User-reported: when a piece's material doesn't divide evenly
  across the front-half window, the overflow was piling onto the last
  day(s) instead of spreading out. Root cause: the accumulator reset to 0
  at every day advance and was capped at the last front day, so once
  `dayIdx` reached it there was nowhere else for the remainder to go — every
  chunk from that point on landed on that one day. Confirmed concretely, not
  just reasoned about: 10 equal-effort chunks across 8 front days landed 7
  days with 1 chunk each and the 8th with 3.
- **Approach chosen:** each front day now owns an equal proportional slice
  of `totalNewEffort`, and a chunk is assigned to whichever slice it falls
  into by comparing its running total *before* being added against those
  slice boundaries — walked forward with a running total that's never reset
  per day, so drift corrects against the whole remaining total instead of
  compounding onto whatever day happens to be last.
- **A first draft of this fix traded one bug for another:** comparing each
  chunk's *midpoint* against the boundaries (rather than its start) fixed
  the last-day pile-up but could push even the very first chunk past day
  one's boundary, leaving day one with nothing introduced at all — found
  while testing the fix, not assumed. Comparing each chunk's *start*
  instead guarantees day one always gets at least the first chunk: the
  running total is 0 before it, and 0 is always less than a positive
  boundary.
- **Consequence:** a placement-only change inside `computeTimeline`, a pure
  derivation off `piece` — nothing persisted changed. Any existing piece
  with chunks not yet introduced will get different (more even)
  introduction-day placements the next time its schedule recomputes — the
  same category of consequence as the `autoChunkSize` flattening decision
  above: a real change to derived schedule structure for already-in-progress
  pieces, not just new-piece behavior. Not verified against a real piece
  with partial practice history reloaded under the new placement — only
  reasoned through (progress/sessions are untouched by this change) and
  covered indirectly by the full existing scheduling test suite.
- **Verified:** two new `lib/scheduling.js` tests (CLAUDE.md: lib-level
  regression coverage only, no component-layer harness) — one reproducing
  the last-day pile-up directly, one guarding the start-vs-midpoint
  distinction — both confirmed to actually fail against the pre-fix code.
- See [Algorithms.md](Algorithms.md#timeline--scheduler).

**Decision (Pass 39): "the calendar ran out" and "the plan is actually
finished" are not the same question — and what counts as "finished" itself
splits by `scheduleMode`, generalizing the same days-vs-minutes asymmetry
the reschedule-confirmation decision above already established for the
"doesn't fit" case.**

- **Why:** the motivating symptom, reported directly: a piece behind
  schedule whose calendar days had elapsed went *silent* instead of
  continuing to warn — `shouldShowScheduleBanner` suppressed the "N chunks
  behind schedule" banner the moment `elapsedDay(piece) >
  timeline.days.length`, with no regard for whether anything was actually
  missed, and both `TodayTab`'s `pastPlan` and `MasterAgendaTab`'s
  per-piece day lookup made the identical calendar-only judgment to switch
  into the maintenance/due-list view. All three were really asking "has
  the clock run out," when the question that actually matters is "is there
  still real work left."
- **Stage 3 was decided but never built as a real rollup** (see
  [Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented)):
  "a piece is learned once every practice chunk's ladder card has reached
  Holding" existed only as prose. This pass implements it as
  `isPieceLearned(piece, chunkSet)` (`lib/ladder.js`) and builds the
  piece-level "is the plan actually finished" rollup,
  `isPlanActuallyComplete(piece, chunkSet, timeline)` (`lib/scheduling.js`),
  on top of it — see [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan)
  for the mechanics. `shouldShowScheduleBanner`, `TodayTab`'s `pastPlan`,
  and `MasterAgendaTab`'s per-piece day lookup all now call this one
  function rather than each repeating (and eventually drifting from) the
  same calendar-only comparison — the same "one function, every surface
  calls it" pattern `computeDueReviews` already established
  ([Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#how-maintenance-surfaces-in-the-ui-built)).
- **The asymmetry, generalized rather than reinvented:** the existing
  reschedule-confirmation decision above already splits `"doesn't fit"`
  by `scheduleMode` — `"days"` offers the learner a choice (change the
  target date, or cram into what's left) because the deadline was a
  deliberate one worth protecting or deliberately abandoning; `"minutes"`
  just extends automatically, since there was never a deadline to protect
  in the first place. This pass applies that identical reasoning to the
  calendar-*elapsed* case instead of the plan-doesn't-*fit* case:
  - **`"days"`** — running past a deliberately-chosen deadline doesn't
    excuse unfinished work, so it doesn't quietly graduate to "complete."
    `isPlanActuallyComplete` additionally requires every item
    `computeTimeline` actually scheduled (`chunkSet.all`) to have at least
    one logged session. When that's not yet true, `TodayTab` surfaces a
    new banner ("Past your target date… Reschedule to pick a new target
    date, or fit what's left into the time you have") that calls the
    *existing* `onReschedule` prop — already wired to `handleReschedule`,
    already opening the Pass 36 reschedule-confirmation modal with exactly
    the days-mode choice this needs. **No new modal or flow was built**,
    per the pass's own explicit scope — see "Deliberately deferred," below.
  - **`"minutes"`** — there was never a deadline to protect, so instead of
    a prompt, the plan just keeps growing automatically
    (`computeMinutesModeAutoExtend`, reusing
    `reconcileMinutesPerDaySchedule`'s existing `rescheduleMarker`-gated
    floor — CLAUDE.md's explicit warning not to break that floor is why
    this pass touches `lib/scheduling.js` rather than adding a second,
    parallel extension mechanism) until `isPieceLearned` is true, at which
    point — and only then — the piece reads as actually complete and
    switches to maintenance.
- **Scope, deliberately narrow (per the pass's own instruction):**
  - Building a brand-new reschedule-prompt UI for the days-mode case was
    explicitly out — Pass 36 already shipped the enhanced confirmation
    modal (pluralization fix, target-date suggestion); this pass triggers
    it, rather than duplicating it.
  - `computeLadderAdvance` (how a chunk's `stage` itself advances) is
    untouched — this pass only *reads* the existing `stage` field via
    `isPieceLearned`.
  - Whether section run-throughs or the synthetic `"__consolidation__"`
    entry should count toward a `"days"`-mode piece's completeness was
    flagged rather than guessed at (see
    [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan)) —
    `generateAllChunks` structurally excludes both from `chunkSet.all`
    already, so `isPlanActuallyComplete` doesn't require either one, but
    whether it *should* — e.g. whether a piece is really "done" without
    ever logging the final full run-through — is an open product question,
    not a technical one this pass had grounds to resolve on its own.
- **Two real gaps found during implementation, deliberately left
  unfixed and flagged here rather than folded in as drive-by scope:**
  1. `handleReschedule`'s own "anything left to reschedule?" guard
     (`status.remainingChunkIds.length === 0` → no-op) is
     *practice-chunks-only*, matching `computeScheduleStatus` — but the
     new days-mode completeness bar this pass adds is *`chunkSet.all`*
     (practice chunks, transitions, **and** combos). In the narrow case
     where every practice chunk is touched but a transition or combo
     isn't, `isPlanActuallyComplete` correctly still shows the new
     reschedule nudge, but clicking its button would currently no-op
     silently, since `handleReschedule` sees nothing to reschedule.
     Widening `handleReschedule`'s own definition of "remaining work" — and
     by extension what `rescheduleMarker.remainingChunkOrder` and
     `getEffectiveTimeline`'s tail-splice mean — was judged too large a
     change to make as a side effect of this pass, since it's an existing,
     working mechanism with its own established (practice-chunk-scoped)
     semantics used well beyond just this new banner.
  2. `planRescheduleForPieces` (Master Agenda's bulk "Reschedule all")
     still excludes any piece with `elapsedDay(piece) > timeline.days.length`
     outright — the exact same calendar-only judgment this whole pass
     exists to correct, just in a sibling code path this pass's Touches
     didn't name. Left as-is rather than folded in: `MasterAgendaTab`'s own
     per-piece card, once past its plan with real work remaining, is now
     simply omitted from the agenda that day (see the next bullet) rather
     than contributing a `missedCount`, so it never actually reaches
     `behindItems`/the bulk button in the first place — the two gaps don't
     currently compound into a visibly broken promise, but they're the
     same bug and worth fixing together in a follow-up pass rather than
     independently.
- **`MasterAgendaTab`'s per-piece card, for a `"days"`-mode piece past its
  target date with real work remaining, is an omission, not a new prompt.**
  Before this pass, once `dayNumber > timeline.days.length`, the function
  either showed a (possibly misleadingly partial or empty) maintenance-due
  card or silently dropped the piece — `computeDueReviews` only ever
  returns *ladder* reviews for chunks already logged at least once, so a
  piece with real never-touched material left could show 0 due items and
  vanish, or show a due list that looks like "everything left" when it
  isn't. This pass's fix — gate that whole branch on
  `isPlanActuallyComplete` instead of the raw day comparison — stops the
  misrepresentation, but doesn't replace it with a new "needs reschedule"
  card: building one would have meant a second, novel UI surface for a
  case the pass's own "deliberately deferred" list explicitly ruled out
  building fresh prompt UI for. The piece is simply left off the agenda
  for that day, the same way every other "nothing to show" guard already
  in that function behaves. A learner in this state still gets the new
  `TodayTab` prompt once they open the piece directly (or, for a
  minutes-mode piece, the plan just keeps extending on its own) — Master
  Agenda not also surfacing it is a real, narrower gap than the
  reschedule-not-fully-fitting case above, flagged for a deliberate human
  decision on a follow-up pass rather than resolved unilaterally here.
- **A real, pre-existing interaction surfaced (not caused) by manual
  browser verification:** `handleReschedule`'s extension size
  (`estimateRescheduleFit`) sizes relative to the *clamped* current day
  (`getCurrentDay`), not the real unclamped `elapsedDay`. For a piece only
  slightly behind, one click is enough. For a piece far enough past its
  plan that this pass's new banner fires, a single click may only close
  part of the gap — `elapsedDay` can still exceed the freshly-extended
  `timeline.days.length`, leaving both the "N chunks behind schedule"
  banner and the new "Past your target date" banner still showing, needing
  another click. Confirmed concretely: a piece seeded 10 real days past a
  5-day plan took three successive "Change target date" clicks (5→7→9→11
  days) before `elapsedDay` finally cleared `timeline.days.length`. This is
  existing `handleReschedule`/`estimateRescheduleFit` sizing behavior, not
  something this pass changed — every click *does* make real, correct
  progress (the remaining chunks re-pack into genuinely new days each
  time) — but it's a mildly surprising UX property now that this pass's
  own banner makes "still not caught up" visible in a way it wasn't
  before. Not fixed here (`estimateRescheduleFit`'s sizing formula isn't
  in this pass's Touches); flagged for whoever next touches that formula.
- **Verified:** new `lib/scheduling.js` tests for `isPlanActuallyComplete`
  (both `scheduleMode`s, including the "calendar gate comes first" case —
  every chunk already at Holding but still within the plan reads as *not*
  complete) and `computeMinutesModeAutoExtend` (no-op cases, the real
  extension case, and that applying its own output actually clears the
  "past plan" condition in one step even after a long absence); new
  `lib/ladder.js` tests for `isPieceLearned`; the Pass 16
  `shouldShowScheduleBanner` suite rewritten around the new
  `(piece, chunkSet, timeline, missedCount)` signature, including the
  specific case that used to be the bug ("past the plan but real work
  remains" now asserts the banner **shows**, where it used to assert the
  opposite). **Also verified live in the browser**, not just via unit
  tests, for both `scheduleMode`s: a seeded `"days"`-mode piece push past
  its target date with nothing logged showed the new reschedule nudge
  (not "plan complete"), and clicking through it into the existing modal
  and confirming an extension worked exactly as the per-piece Reschedule
  button always has; the same piece with every `chunkSet.all` item logged
  correctly read as complete and switched to the maintenance/due-list view
  with both banners gone; a seeded `"minutes"`-mode piece well past its
  original day count with chunks still in Settling/Stabilizing had
  `daysToLearn` auto-extend on load (confirmed via `localStorage`, not
  just the rendered UI) and kept showing real, currently-due Tier 2
  reviews inside the newly-extended region; marking every chunk Holding
  and reloading stopped the auto-extend (`daysToLearn` unchanged on a
  further reload) and switched the same piece to "Plan complete —
  maintenance" with a live due-reviews list. `npm test`: 388/388.
- See [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan)
  and
  [Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented).

**Decision (Pass 39 follow-up): a critical review of the Pass 39 build,
requested by the user before committing, found three real gaps — all three
fixed the same session rather than logged and left.**

- **Why a review at all:** the user asked for a skeptical second-engineer
  pass over just the session's changed files before committing, explicitly
  not the implementer re-confirming their own summary. The review found no
  P1s (nothing broken or silently wrong), but did surface concrete P2s,
  three of which were worth fixing immediately rather than deferring:
  1. **`handleReschedule` could silently no-op.** `isPlanActuallyComplete`'s
     `"days"`-mode bar covers `chunkSet.all` (practice chunks, transitions,
     combos), but the reschedule mechanism itself only ever knows how to
     re-place *practice chunks* — a transition/combo rides along with its
     neighboring chunk's touched status, not its own. So the new "past your
     target date" nudge (`TodayTab`) could correctly say real work remains
     while every practice chunk was actually touched (only a transition or
     combo left) — in which case clicking its Reschedule button did
     nothing, silently, since `handleReschedule`'s own guard
     (`remainingChunkIds.length === 0`) saw nothing to act on. **Fixed**:
     `TodayTab` now distinguishes the two cases (`hasReschedulableWork`) and
     shows different copy — "Nothing to reschedule, check View all" with a
     button that switches view mode, instead of a Reschedule button, when
     only a transition/combo is left. `handleReschedule` also got a plain
     `window.alert` backstop for the same state, in case it's ever reached
     some other way. Widening the reschedule mechanism itself to also
     independently re-place transitions/combos (rather than working around
     the gap in the UI) was considered and rejected as too large a change
     to make as a side effect of this fix — see
     [Algorithms.md](Algorithms.md#rescheduling) for why `getEffectiveTimeline`'s
     splice logic makes that non-trivial.
  2. **Master Agenda didn't mirror Today's Practice.** A `"days"`-mode piece
     past its target date with real work remaining got a card on Today's
     Practice (Pass 39's build) but was simply omitted from Master Agenda —
     not wrong, but a real gap the user asked to close. **Fixed**: Master
     Agenda now shows a matching "needs reschedule" card for the same
     state. Fixing this correctly also required swapping
     `planRescheduleForPieces`' own stale `elapsedDay(piece) >
     timeline.days.length` exclusion for `isPlanActuallyComplete` (the same
     fix applied everywhere else this pass) — otherwise the new card would
     drive the "N pieces are behind schedule" bulk banner into naming a
     piece that "Reschedule all" would then silently skip.
  3. **A `"minutes"`-mode piece sitting inactive in the background could go
     invisible on Master Agenda.** The auto-extend effect
     (`computeMinutesModeAutoExtend`) only ever runs for the *active*
     piece — a background piece past its own (stale) day count and not yet
     learned would hit the same `isPlanActuallyComplete === false` path the
     fix above uses for `"days"`-mode pieces, but showing it a "needs
     reschedule" card would be wrong: `"minutes"`-mode never shows a
     reschedule prompt anywhere else, it just self-heals. **Fixed**: Master
     Agenda now computes the same extension *for display only* (a pure,
     in-memory patch to the piece object used just for that render, nothing
     written to storage) so the piece shows real, current scheduled content
     — exactly what it would show once actually opened — rather than a
     prompt or an omission. The real, persisted extension still only
     happens via the existing `App.jsx` effect once the piece is opened.
  - **A related, explicitly requested change bundled into the same fix:**
    "Log practice" and "Pick a random piece to practice" on Master Agenda
    now always land on Today's Practice for that piece, not Piece
    Overview — landing on the dashboard when you clicked something that
    says "practice" was an unnecessary extra step. `switchToPiece` (App.jsx)
    took an optional target-tab parameter rather than adding a parallel
    function; Revival's "Open piece →" button deliberately keeps routing to
    Overview, unchanged — Revival has its own separate entry surface, and
    Today's Practice isn't a meaningful landing spot for a piece mid-revival
    (it can show a stale bounded-plan view, or the maintenance-suppressed
    state, neither of which is what a revival-mode piece needs).
- **A fourth, independently reported gap, same review round: the reschedule
  sizing quirk.** `handleReschedule`'s "doesn't fit" extension sized off
  `currentDay` (clamped to the plan's length via `getCurrentDay` once
  you're past it), not the real unclamped `elapsedDay`. For a piece only
  slightly behind, the two are identical; for a piece genuinely far past
  its plan, sizing off the clamped value could leave the
  freshly-extended plan still short of *today*, needing several more
  clicks to actually converge. **Confirmed concretely, not just reasoned
  about**: a piece seeded 10 real days past a 5-day plan took three
  successive "Change target date" clicks (5→7→9→11 days) before `elapsedDay`
  finally cleared `timeline.days.length`. **Fixed**: the formula now
  anchors to `elapsedDay(piece)`. Re-verified live with a more extreme case
  (16 days past a 5-day plan) — one click now fully converges.
- **Verified:** `npm test`: 394/394 (17 new tests across the four fixes,
  covering `isPlanActuallyComplete`'s minutes-vs-days split, the new
  `hasReschedulableWork` logic is component-level and untestable per
  CLAUDE.md's lib-only test policy, so verified live in-browser instead).
  Manually verified in-browser, for each of the four fixes independently:
  the transition-only banner correctly shows "Nothing to reschedule" with a
  working "View all" button and no dead Reschedule button; a days-mode
  piece past its target date got the new Master Agenda card, and clicking
  "Log practice" on it landed directly on Today's Practice, showing both
  the existing "N chunks behind schedule" banner and the new nudge
  together; a seeded background (inactive) minutes-mode piece past its
  stale day count showed real, current Day-N content on Master Agenda
  rather than a prompt or nothing; the sizing fix confirmed via the
  10-days-past-a-5-day-plan case above. Revival's "Open piece →" button
  confirmed still routing to Overview, unchanged.
- See [Algorithms.md](Algorithms.md#rescheduling).

**Decision (Pass 39 follow-up, second round): bulk "Reschedule all" now
pushes a piece's target date out when its plan has already fully elapsed,
rather than only ever repacking within days that no longer exist.**

- **Why:** found during the same critical-review pass above, but judged
  worth a separate round rather than folding in: applying only a
  `rescheduleMarker` (what "Reschedule all" always did) leaves `daysToLearn`
  untouched, so a `"days"`-mode piece whose target date has already fully
  passed stays past its own plan even after a "successful" bulk
  reschedule — its Master Agenda "needs reschedule" card (the fix above)
  would never actually clear. The single-piece "Change target date" button
  already solves exactly this for one piece at a time; the bulk button had
  no equivalent.
- **Fix:** `planRescheduleForPieces` now computes an `extend` patch
  (`computeReschedulePastPlanExtension`, the same formula the single-piece
  sizing fix above uses — extracted into one shared function specifically
  so the two paths can't drift apart the way `currentDay` vs. `elapsedDay`
  already had) for any `"days"`-mode piece whose own plan has fully
  elapsed; `null` for everything else, including a `"minutes"`-mode piece
  in the equivalent state (which already has its own separate, automatic
  fix and doesn't need a second one from this path — see
  [Algorithms.md](Algorithms.md#rescheduling)). `handleConfirmReschedule`
  applies `extend`'s `daysToLearn`/`targetDate` alongside the marker, for
  both the active piece and every other piece in the batch.
- **The confirmation wording was drafted and shown to the user before
  writing any code**, per their explicit ask. Final wording: pieces getting
  an automatic extension are named in their own sentence ("N of these — X,
  Y — are past their target date entirely. Rescheduling will also push
  their target dates out to fit, at the same pace."), separately from the
  pre-existing "probably won't fit" warning, which now only applies to
  pieces that are merely tight but still inside their own plan — the base
  sentence's blanket "and each piece keeps its own target date" is dropped
  whenever any piece in the batch is actually having its date moved, so it
  never states something false.
- **A real, pre-existing bug was found while verifying this — not fixed,
  logged as an open issue below.** See [Open questions](#open-questions).
- **Verified:** new `lib/scheduling.js` tests for `planRescheduleForPieces`'s
  `extend` field (a genuinely past-plan `"days"`-mode piece gets one sized
  correctly; a merely-tight-but-within-plan piece gets `null`; a
  `"minutes"`-mode piece past its own plan gets `null` even with real
  untouched work, confirming the deliberate exclusion) and a standalone
  `computeReschedulePastPlanExtension` describe block. Manually verified in
  the browser: the exact proposed wording rendered correctly (singular
  case, "Pass39c Bulk Test is past its target date entirely..."); clicking
  through extended `daysToLearn`/`targetDate` correctly and the piece
  immediately showed real, current tasks instead of the reschedule card.
  `npm test`: 394/394.

**Decision (Pass 39 follow-up, third round): the single-piece reschedule
dialog no longer offers "reschedule into current plan days" once a piece's
target date has already fully passed.**

- **Why:** the open issue found while verifying the bulk-extend fix above
  (full mechanism in [Open questions](#open-questions)) traces back to a
  single root cause — a piece whose plan has *already fully elapsed* still
  had "reschedule into current plan days" offered as if it were a real
  alternative to extending. Choosing it packs every remaining chunk onto
  what's effectively a single already-past day (`estimateRescheduleFit`'s
  `availableDays` floors at 1 there), which is exactly the state that later
  makes the piece permanently unrecognizable as behind schedule. Asked to
  restate the bug in plain language and propose a fix; two options were
  offered — (1) stop offering the trap-creating choice in the first place,
  and (2) make "Reschedule all" resilient to a piece already stuck this
  way, so it stays discoverable even after the fact. **The user chose (1)
  only** — the safer, narrower fix; (2) remains open (see below).
- **Fix:** when `handleReschedule` detects the piece is a `"days"`-mode
  piece whose own plan has already fully elapsed (`elapsedDay(piece) >
  timeline.days.length`, not just "doesn't fit"), the suggestion carries
  `singleChoice: true`. The confirmation modal renders one button —
  "Change target date to X" — instead of two, and the message states
  plainly that the target date has already passed rather than framing it
  as a choice. A piece that's merely tight but still inside its own plan is
  completely unaffected — both buttons still show, exactly as before.
- **Verified:** manually in the browser, both cases side by side — a piece
  seeded 15 days past its own 10-day plan showed exactly one button
  ("Change target date to Sep 19"); a piece merely tight but still on day 5
  of a 20-day plan showed both buttons, unchanged. `npm test`: 394/394,
  build clean.
- See [Algorithms.md](Algorithms.md#rescheduling).

**Decision (Pass 48 follow-up): `getEffectiveTimeline` now chains through
a piece's whole reschedule history via `rescheduleMarker.previous`, instead
of always re-deriving the pre-reschedule portion from the raw, never-
rescheduled schedule.**

- **Why:** found while investigating a P2 issue flagged during Pass 48's
  own code review, then reproduced live, not left as a hypothetical.
  Rescheduling a piece a *second* time discarded whatever the *first*
  reschedule had actually placed for every day between the old `asOfDay`
  and the new one — `original` (the source for everything before the
  *current* marker's `asOfDay` inside `getEffectiveTimeline`) was always
  `computeTimeline(piece, chunkSet)`, the plan as if zero reschedules had
  ever happened, no matter how many times the piece actually had been.
  Confirmed with a real sequence: reschedule once, practice and log a
  chunk on its new placement, reschedule again — the day that chunk was
  practiced on reverted to showing a completely different, unrelated,
  never-touched chunk instead. The underlying session was never lost
  (`piece.progress[id].doneDays` stayed correct throughout); this was
  purely `getEffectiveTimeline`'s display losing track of it.
- **Fix:** each new `rescheduleMarker` now also carries `previous` — the
  marker that was in effect immediately before it, or `null` for a piece's
  first-ever reschedule. `getEffectiveTimeline`'s internal helper
  (`computeEffectiveTimeline(piece, chunkSet, marker)`) computes the
  pre-`asOfDay` portion by recursing on `marker.previous` instead of always
  calling `computeTimeline` directly — a once-rescheduled piece (the
  overwhelmingly common case) hits the same base case as before, so nothing
  changes for it. All three places that construct a marker
  (`App.jsx`'s `handleReschedule`; `planRescheduleForPieces` and
  `computeMinutesModeAutoExtend`, both `lib/scheduling.js`) now set
  `previous: piece.rescheduleMarker || null`.
- **A real, deliberately-accepted limit: this can't repair a piece whose
  second reschedule already happened before this fix existed.** That
  piece's marker was saved without a `previous` link, and the intermediate
  placement it would need to recover was never persisted anywhere — the
  history is genuinely gone, not just unfixed. Confirmed directly: a piece
  from this same session's own earlier testing, already rescheduled twice
  under the old code, still shows the reverted content after the fix
  landed; a *freshly* double-rescheduled piece shows correctly. It corrects
  itself the next time that piece is rescheduled again, since that
  reschedule's marker is built fresh, under the fixed code.
- **No cap on the `previous` chain's length** — a piece rescheduled 20
  times carries 20 links. Accepted as the simpler fix: rescheduling is a
  deliberate, occasional action, not something expected to run often enough
  for chain length or recursion depth to matter in practice. Worth
  revisiting only if that assumption turns out wrong.
- **Verified:** a new regression test
  (`test/scheduling.test.mjs`, "getEffectiveTimeline must chain through a
  piece's reschedule history") reproduces the exact scenario above —
  confirmed it actually fails with the fix reverted (temporarily restored
  the old single-`computeTimeline` base case, watched the test fail, then
  restored the fix and watched it pass), per
  [AI-GUIDELINES.md](AI-GUIDELINES.md#verify-a-regression-test-can-actually-fail).
  `npm test`: 412/412 (one pre-existing test's expected marker shape
  updated to include `previous: null`, not weakened — brought in line with
  what the single-piece path now correctly produces too). Manually
  reproduced live in the browser: a chunk practiced on its first-reschedule
  placement displayed as unstarted, on the wrong day, after a second
  reschedule with the bug present; displayed correctly, checked, with its
  real logged session, after the fix.
- See [Algorithms.md](Algorithms.md#rescheduling).

**Decision (Pass 49): single-section run-throughs become a repeating gate
(due → not due → due again) instead of unlocking once and staying
available forever.**

- **Why:** the prior behavior — `computeSectionRunThroughs` showing a
  section's run-through permanently once every chunk had a single logged
  session — meant the run-through panel was a permanently-available option
  sitting in the background rather than a real task tied to actual
  progress. Requested: a section's run-through should become due again
  every two further sessions per chunk after the first (threshold
  sequence 1, 3, 5, 7, ... — a flat "+2" step forever), with a
  locked/grayed preview on the day before the next threshold is crossed.
- **Mechanism:** `sectionRunThroughGate(section, piece, bySectionId)`
  (`lib/chunking.js`), computed fresh on every call from live session
  counts, no persisted "unlocked" state. `minCount` (the section's slowest
  chunk's session count) odd ⇒ due; `due` reduces to a parity check since
  1/3/5/7/... are exactly the odd numbers. `lockedPreview` covers the day
  a single uniquely-slowest chunk's next session would cross the section
  into being newly due. See
  [Algorithms.md](Algorithms.md#section-run-throughs) for the full
  mechanics, including why the two states are mutually exclusive by
  construction.
- **Fixed in the same pass, before ever committing:** the first cut of the
  gating metric used raw `sessions.length`, the same value
  `isSectionLearned` checks — which meant a skipped Interleaved attempt or
  an unconfirmed provisional session (both stored in the same array)
  advanced the gate as if it were a completed rep. Switched to
  `loggedSessions(sessions).length` (`lib/utils.js`). Deliberately **not**
  applied to `isSectionLearned` itself — that function is asking a
  different question ("has this chunk been touched at all," used by
  Overview's "sections learned" stat) and the two are allowed to disagree.
- **Deliberately not decided:** whether section-**pair** run-throughs
  (`kind: "section-transition"`, "Sections combined") should get this same
  repeating treatment once they first unlock, or whether staying a
  one-time "unlock and forget" drill is actually correct for them (they're
  already a later-stage, whole-piece-touched drill, arguably a different
  kind of thing than an early check-in). Left untouched on purpose — see
  [Open questions](#open-questions).
- **Verified:** `npm test` green (5 new regression tests, confirmed to
  actually fail by reverting the `loggedSessions()` fix before landing
  it — 3 of 5 caught the reverted bug immediately, the other 2 were
  strengthened after passing by coincidence on the first attempt). Manually
  in the browser: practiced a real section's chunks across several
  sessions and confirmed the run-through appeared/locked/reappeared at the
  exact expected thresholds (1, then hidden at 2, then locked at the
  penultimate session, then due again at 3), including the combo/transition
  case for a section spanning a hard-difficulty chunk.
- See [Algorithms.md](Algorithms.md#section-run-throughs).

**Decision (Pass 50): Piece Map's grid shows only base practice chunks;
transitions and combos are reached through a new "Related chunks" field
in the chunk-detail modal instead of their own grid tiles.**

- **Why:** the grid previously interleaved practice chunks, transitions,
  and combos as separate tiles, so it didn't run cleanly m.1 through the
  piece's last measure. Filtering to `kind === "section"` chunks alone
  gives that for free, since practice chunks are generated as contiguous,
  non-overlapping ranges.
- **Mechanism:** `findRelatedChunks(chunk, allChunks)` (`lib/utils.js`) —
  `findComboUnderlyingChunks` (`lib/revival.js`) run in reverse, reusing
  `rangesOverlap`. No `kind` filter needed to keep it correct in both
  directions: base chunks can never overlap each other by construction, so
  the same one function finds a base chunk's transitions/combos, or a
  transition/combo's base chunks, without special-casing. Clicking a
  related-chunk link opens *that* chunk's own detail in the same modal
  (`setSelected`, unchanged mechanism) — including its own related chunks
  in turn, so navigation never dead-ends even though a transition/combo
  has no grid tile of its own to return to.
- **Deliberate exception:** the filter is skipped when `PieceMapTab`'s
  `sequentialMode` prop is set — Revival's reassessment pass
  (`RevivalTab`) passes a different, already-curated chunk list
  (practice chunks + transitions, no combos) that it walks one at a time
  via its own Previous/Next, and unconditionally filtering would have
  silently dropped transitions from that flow entirely. Discovered by
  tracing `RevivalTab`'s usage before implementing, not after — a blanket
  filter would have been a real, silent regression to a feature this pass
  never intended to touch.
- **Verified:** `npm test` green (6 new tests for `findRelatedChunks`,
  mirroring `findComboUnderlyingChunks`'s existing test style). Manually
  in the browser: confirmed a 64-measure piece's grid ran mm.1–4 through
  mm.61–64 with no gaps and no transition/combo tiles; confirmed a
  base-chunk-to-transition-to-base-chunk round trip through "Related
  chunks," and a base-chunk-to-combo-to-all-three-base-chunks round trip
  for a section containing a hard-difficulty chunk.
- See [Architecture.md](Architecture.md).

**Decision (Pass 51): Progress's new "Estimated vs. actual practice time"
panel covers practice chunks, transitions, combos, and single-section
run-throughs — not the whole-piece consolidation run-through, and not
section-pair run-throughs.**

- **Why excluded, whole-piece run-through:** `"__consolidation__"` isn't a
  real chunk object — no `effort`, no `measureCount`, nothing to derive an
  estimate from. Structural, not a judgment call.
- **Why excluded, section-pair run-throughs:** the request's own enumerated
  list of covered kinds named single-section run-throughs specifically,
  and this codebase already treats single-section and section-pair
  run-throughs as two distinct, separately-named mechanisms (Pass 49
  above). Taken at face value rather than assumed to mean both.
- **Mechanism:** estimate is `effort * EFFORT_TO_MIN` for the three kinds
  that already carry a stored `effort`. Section run-throughs don't (see
  [Data-Model.md](Data-Model.md#practice-chunks-vs-sections-vs-transitions-vs-combos-vs-run-throughs))
  — their estimate is derived locally in `ProgressTab.jsx` from the same
  `measureCount * avgDifficulty` math transitions/combos already use
  (neither of those has a recurring-material discount either, so no
  `effortMultiplier` term is missing). "Recently practiced" reuses the
  Consistency panel's own trailing window rather than a second,
  independently-chosen number. Actual time sums *all* sessions'
  `durationSeconds`, skipped/provisional included — same "the time was
  genuinely spent either way" rule `sumPracticeSeconds` already
  established, not `loggedSessions()`-filtered like judgment-based
  metrics elsewhere on this same tab.
- **Chart scaling deliberately diverges from "Actual vs. planned
  progress"** (the pattern this panel reuses the visual language of): each
  item's pair is scaled to its own taller bar, not one shared scale across
  every item. A shared scale would make a two-minute chunk invisible next
  to a forty-minute run-through; the point here is each item's own
  estimate-to-actual ratio, not relative magnitude across different items.
- **Found and fixed in a follow-up, before this shipped in the sense of
  being trusted:** a critical review surfaced (by reproducing it live, not
  just reasoning about it) that a section with a backwards range
  (`end < start`) made the derived-effort math return `NaN`, which then
  poisoned *both* bars for that item via a shared `Math.max` denominator —
  including the otherwise-valid actual-minutes bar. Root-caused to
  `SectionsEditor.jsx` accepting a backwards range with zero validation
  (see the entry immediately below); this panel also got its own local
  guard (skip the item entirely if `measureCount < 1`) as defense for data
  already malformed before that fix existed.
- **Verified:** `npm test` green. Manually in the browser: built a real
  test piece, logged genuine sessions with real minutes across all four
  covered kinds, and hand-checked every resulting estimate against the
  underlying formula by hand — all matched exactly, including the derived
  section-run-through estimate. Separately reproduced the `NaN` case live
  (a backwards section with a real logged session), confirmed the exact
  predicted failure, then reproduced the fix removing it.
- See [Data-Model.md](Data-Model.md#practice-chunks-vs-sections-vs-transitions-vs-combos-vs-run-throughs).

**Decision/bug fix (same session as Pass 51): `SectionsEditor.jsx`
accepted a section's `end` before its `start` with no validation at all —
fixed by normalizing on every edit, not just flagged.**

- **What was wrong:** each start/end `NumberInput` in the Sections editor
  (Wizard and Settings both use this shared component) commits
  independently on blur. Nothing checked the pair together, so setting
  `end` below the section's current `start` (or vice versa) saved
  cleanly — no error, no red outline, no visual sign anything was wrong.
  Reachable through completely ordinary use, not a contrived edge case.
- **Why it mattered:** every consumer of `piece.sections[].start/end`
  (`weightedDifficultyFromArray`, `chunksBySectionId`, section run-through
  gating, Piece Map, and now Progress's estimated-vs-actual panel) assumes
  `start <= end` and never re-checks it. A backwards range made
  `weightedDifficultyFromArray` divide by a zero-or-negative count,
  producing `NaN` or `-0` depending on exactly how backwards it was.
- **Fix:** `updateSection` (`SectionsEditor.jsx`) now normalizes with a
  min/max swap on every commit — `{ start: Math.min(start, end), end:
  Math.max(start, end) }` — the same pattern `resizeSections`
  (`lib/utils.js`) already uses for the analogous "total measures
  changed" case, rather than inventing a new one. A valid edit (the
  common case) is unaffected; only an edit that would leave the pair
  backwards gets auto-corrected.
- **Verified live, before and after:** reproduced the exact bug (set a
  12-measure section to `mm. 2–1`, saved, confirmed the `NaN` appeared in
  Progress's new panel and visibly collapsed both of that item's bars),
  then applied the fix and reproduced the *same* edit sequence
  self-correcting to `mm. 1–2` on commit instead. `npm test` green, build
  clean.
- See [`CLAUDE.md`](../CLAUDE.md)'s "Rules that matter every session" for
  the standing invariant this establishes.

**Decision (Pass 70 + same-session follow-ups): "N chunks behind" became
"N days behind" everywhere it's shown, and the shared reschedule banner's
own visibility widened to match.**

- **What changed:** a new `countBehindDays(piece, timeline, currentDay)`
  (`lib/scheduling.js`) counts distinct timeline days `classifyDayCompletion`
  calls `"behind"`, as a day-count sibling to `computeScheduleStatus`'s
  chunk-count `missedCount`. `ScheduleBanner`, Master Agenda's per-piece
  badge/footer, and Overview's first-week note all display this instead of
  `missedCount` now — several missed chunks piled on one day used to
  inflate the shown number past the actual number of days a learner needs
  to catch up on.
- **Found in review, before commit, and fixed the same session:** switching
  Master Agenda's badge/footer *text* to `behindDaysCount` without also
  switching its footer *color* left the two disagreeing — a piece could
  read "N days behind schedule" in plain ink instead of the alarming
  brick color every other "behind" state uses. Fixed by driving all three
  (badge, text, color) off `behindDaysCount` — `missedCount` is no longer
  read anywhere inside `MasterAgendaTab`'s `renderPieceCard`.
- **A deeper, deliberately-requested follow-up:** `missedCount` only ever
  looks at base practice chunks (`computeScheduleStatus`'s `practiceChunks`
  loop) — it has no visibility into transitions, combos, or reviews. That
  meant a piece with every practice chunk touched at least once, but a
  transition/combo/review still sitting unlogged past its scheduled day,
  read as fully caught up to `shouldShowScheduleBanner` — the shared
  banner (Overview, Today's Practice, Timeline) went completely silent,
  even though Today's Practice's own "Go to Day N" catch-up button
  (`findEarliestBehindDay`, Pass 67) had *already* found a real day to
  jump to via the same `classifyDayCompletion` scan `countBehindDays` now
  reuses — the button was computed correctly and then hidden behind this
  narrower gate. `shouldShowScheduleBanner` now takes `countBehindDays`
  instead of `missedCount`, closing that dead end.
- **Initially left un-widened, then fixed the same session on direct
  request: the bulk "Reschedule all" mechanism** (`behindItems` filter on
  `MasterAgendaTab`, and `planRescheduleForPieces`/`handleRescheduleAll` in
  `App.jsx`). The risk that stopped this the first time was real: a piece
  whose only open item is a transition/combo/review genuinely has no
  untouched practice-chunk material for a reschedule to move (same
  reasoning the single-piece `handleReschedule` already encodes in its own
  graceful-empty-state alert — "there's nothing left to reschedule... check
  View all"). Widening `behindItems` to `behindDaysCount` without also
  widening the click-time path would let a piece appear in the "N pieces
  are behind schedule" panel yet contribute nothing to
  `handleRescheduleAll`'s plan list — and if it were the *only* qualifying
  piece, clicking "Reschedule all" would silently do nothing at all, with
  no explanatory message the way the single-piece path has.
  - **The actual fix, once asked for:** a new `findStuckBehindPieces(pieces)`
    (`lib/scheduling.js`) finds exactly the pieces `planRescheduleForPieces`
    will never include — same eligibility gate (active, not mid-revival,
    real timeline, plan not actually complete), refactored into a shared
    internal `eligiblePieceContext(piece)` helper so the two functions
    can't drift apart on *that* question — but where
    `remainingChunkIds.length === 0` and `countBehindDays(...) > 0`.
    `planRescheduleForPieces` itself is otherwise unchanged (same public
    contract, same return shape — its existing test suite passed unmodified
    after the refactor). `MasterAgendaTab`'s `behindItems` now reads
    `behindDaysCount`, matching its own per-card badges. `handleRescheduleAll`
    calls both functions: if `planRescheduleForPieces` finds nothing at all
    but `findStuckBehindPieces` does, an explanatory `window.alert` names
    those pieces and points at "View all" on Today's Practice — the bulk
    form of `handleReschedule`'s existing single-piece message. If
    `planRescheduleForPieces` finds *some* pieces but not all of what the
    panel counted, the confirmation dialog gets an extra paragraph naming
    the excluded ones and why, so its count can never silently diverge from
    what the panel promised.
- **Verified:** `npm test` green — 572 tests, including five new
  `findStuckBehindPieces` tests (a piece with every practice chunk touched
  but a transition stuck is found here and *not* by
  `planRescheduleForPieces`; a piece with real reschedulable material is
  *not* double-counted here; paused/archived/mid-revival/genuinely-finished
  pieces are excluded, matching `planRescheduleForPieces`' own exclusions)
  and the `shouldShowScheduleBanner` regression test noted above.
  Re-ran the full suite again after the `planRescheduleForPieces` refactor
  specifically to confirm its existing ~15 tests still passed unmodified —
  they did. Manually in the browser: the existing behind-schedule test
  piece (real untouched chunks, not the stuck-only case) still shows "1
  piece is behind schedule" and a "Reschedule all" confirmation dialog with
  no stuck-note paragraph, confirming the ordinary case is unaffected by
  this widening. The stuck-only scenario (every practice chunk touched,
  only a transition/combo left) was verified via the regression tests
  above rather than hand-built in the browser — reproducing it through the
  UI would mean manually logging every chunk in a real multi-chunk piece
  while deliberately never logging one specific transition, which the
  fixture-based test proves more reliably and repeatably than a one-off
  manual pass could.
- **Verified (Pass 70's original day-count display change):** `npm test`
  green (a regression test constructs a piece with every practice chunk
  logged but its transitions never touched, and asserts
  `shouldShowScheduleBanner` returns `false` with the old `missedCount`
  signal and `true` with the new `countBehindDays` one — see
  `test/scheduling.test.mjs`). Manually in the browser: the existing
  behind-schedule test piece shows the identical "11 days behind" figure
  across Overview, Today's Practice, Timeline, and Master Agenda's badge
  and footer (color included) after this change, confirming no regression
  in the common case.
- See [Algorithms.md](Algorithms.md#behind-schedule-detection).

**Decision (Pass 65, mitigated but not fixed; Pass 73, the actual fix): a
connector's own logged status is now checked directly, instead of being
inferred from its neighbors.**

- **The bug, reported precisely by the user and confirmed directly against
  the code:** `computeScheduleStatus` — the function every reschedule path
  uses to decide what's "remaining" — was called with
  `chunkSet.practiceChunks` only, at every call site
  (`handleReschedule`/`App.jsx`, `planRescheduleForPieces`/`lib/scheduling.js`).
  Transitions and combos never entered its "remaining" concept at all.
  Worse, `getEffectiveTimeline`'s own `remainingTransitions`/`remainingCombos`
  filters didn't check a transition's or combo's own logged status either —
  they inferred it indirectly, from whether at least one of its
  flanking/linked chunks was still untouched. Once both flanking chunks had
  been practiced at least once, a transition dropped out of that filter —
  even with zero `doneDays` of its own — and was never re-placed by any
  future reschedule. It just kept whatever day the original
  `computeTimeline` call gave it, permanently, no matter how many times the
  piece was rescheduled. A partial, deliberate mitigation already existed
  in `handleReschedule`: when literally every practice chunk was touched,
  it showed an explanatory alert instead of silently doing nothing — but
  that only covered the case where nothing else was left at all. When
  other chunks were still genuinely remaining elsewhere in the piece, a
  reschedule proceeded normally and stranded the transition/combo with no
  warning whatsoever. Pass 65 shipped as scoped, confirmed by the user — a
  closer look afterward found real coordination gaps this scope didn't
  cover, spun off as Pass 73.
- **What Pass 73 initially assumed, and where that assumption broke:**
  Pass 73's own build order treated Pass 65's neighbor-inference filter as
  the *shipped fix* to coordinate other code around, not as the mitigation
  Pass 65's own bug report already named it. Attempting the originally
  scoped build (widen `handleReschedule`'s guard, keep
  `remainingChunkOrder` practice-chunk-only) surfaced a real, verified
  mechanical contradiction: an empty `remainingChunkOrder` can never
  satisfy a neighbor-membership filter, so "let the reschedule proceed"
  under that scope would have changed nothing observable for the
  connector. This was presented back to the user rather than guessed
  through, together with the two narrower options considered (suppress the
  alert without relocating anything; force an already-touched neighbor's
  id into `remainingChunkOrder` anyway, risking that chunk being
  re-scheduled as if newly unlearned). **The user asked for a third
  option: fix the actual root cause Pass 65's report identified.**
- **The fix:** `computeRemainingConnectorIds(piece, chunkSet)`
  (`lib/scheduling.js`) is `computeScheduleStatus`'s "ever touched" check
  applied directly to `chunkSet.transitions`/`chunkSet.combos` — no
  neighbor inference. Every marker constructor
  (`handleReschedule`/`planRescheduleForPieces`) now carries this as a new
  `marker.remainingConnectorIds` field, and `computeEffectiveTimeline`
  checks it *alongside* (not instead of) the original neighbor-inference
  filter, so a connector whose neighbor genuinely is still remaining still
  rides along exactly as before. Verified this doesn't misplace anything
  even when a connector's own neighbors are absent from the rescheduled
  remainder's chunk set (because they're already touched): `computeTimeline`'s
  transition/combo placement already falls back to the sub-plan's own
  halfway point when a linked chunk isn't present in that specific call's
  own chunk set — confirmed directly against a real piece, not just
  reasoned about. The one alternative rejected: forcing an already-touched
  neighbor's id into `remainingChunkOrder` just to give the old filter
  something to match, which would have re-scheduled that neighbor as if
  newly unlearned.
- **Coordinated alongside the fix:** `handleReschedule`'s guard and
  `planRescheduleForPieces`' eligibility check both now treat a
  "qualifying connector" (untouched AND actually overdue — the same
  `introducedDay < currentDay` gate `missedCount` applies to practice
  chunks) as an independent reason to proceed instead of
  alerting/excluding. The confirmation dialog for a connector-only
  reschedule now says "N transition(s)/focus block(s)" instead of the old,
  literal "0 chunk(s)". The three "is this moved" display checks
  (`DayChecklist.jsx`/`TodayTab.jsx`/`TimelineTab.jsx`) each now also check
  `marker.remainingConnectorIds` directly, alongside their pre-existing
  (and already-correct) neighbor check. `findStuckBehindPieces` (Pass 70's
  own follow-up) was updated to exclude a piece now handled via a
  qualifying connector, so it can't appear in both "reschedulable" and
  "nothing to reschedule" in the same confirmation flow.
- **Same-session follow-up, flagged then requested:**
  `computeMinutesModeAutoExtend`'s own marker construction
  (`lib/scheduling.js`) also builds a `rescheduleMarker` — initially left
  out of scope and flagged as a related gap, then fixed once asked for.
  This is arguably the call site where the bug matters most: this
  function's own existing comment already notes that `remainingChunkIds`
  is "typically empty here," since `computeTimeline`'s halfPoint rule
  guarantees every practice chunk was introduced well within the
  *original* plan by the time a minutes-mode piece needs auto-extending —
  meaning a connector's own logged status was the *only* signal that could
  ever have caught a stuck one on this path. Fixed with the identical
  pattern: `computeRemainingConnectorIds(piece, chunkSet)` computed
  alongside `remainingChunkIds`, carried as
  `rescheduleMarker.remainingConnectorIds`. `estimateRescheduleFit`'s
  effort estimate stays practice-chunk-only — a connector-only reschedule's
  "does this fit" check doesn't factor in the connector's own time cost (in
  practice this doesn't produce a wrong "doesn't fit" warning, since zero
  remaining practice-chunk effort trivially always "fits").
- **Verified:** `npm test` green — 575 tests, including three new tests
  that confirm actual *relocation* (not just that eligibility/guard logic
  passes), one per marker-constructing call site
  (`handleReschedule`, `planRescheduleForPieces`,
  `computeMinutesModeAutoExtend`): a piece with every practice chunk
  touched but one transition genuinely stuck is rescheduled/extended, and
  the transition is confirmed present in the resulting remainder's own
  days, not just absent from an alert. Three pre-existing tests were
  updated to match the new, correct behavior — one asserted a
  stuck-connector piece had "nothing to reschedule" (that was the bug; now
  it correctly finds something), one needed its expected marker shape
  updated for the new field, and one needed its fixture to actually touch
  every chunk (including transitions) to mean what its name claimed.
  Manually in the browser: built a real 12-measure piece, logged every
  practice chunk while deliberately leaving its two transitions untouched,
  confirmed the reschedule dialog said "2 transition(s)/focus block(s)"
  (not "0 chunk(s)"), applied it, and confirmed across Timeline, "View
  all", and single Day view that the transitions' old single-item days
  collapsed to "Tasks rescheduled" while old days with a genuine mix of
  moved and still-legitimate content correctly stayed live (Pass 48's
  partial-day rule, unaffected) — and that the transitions reappeared as
  live, loggable content on new days within the rescheduled remainder. The
  `computeMinutesModeAutoExtend` fix itself was verified at the unit-test
  level only (not separately reproduced live in the browser) — its
  trigger condition (a minutes-mode piece already past its own day count)
  is the same mechanism already covered end-to-end for the other two call
  sites, and the fix is line-for-line the same pattern.
- **Same-session follow-up, found in a critical second-pass review before
  commit, all three fixed on request:**
  1. **`handleRescheduleAll` (`App.jsx`) had the identical "0 chunk(s)"
     wording bug** the single-piece dialog had already been fixed for —
     missed the first time because that message wasn't touched during the
     original fix, and before this pass, `planRescheduleForPieces` could
     never have included a connector-only piece in the first place, so the
     bug was unreachable until the fix above made it reachable. Now sums
     `remainingConnectorIds` across every included piece the same way
     `totalChunks` already summed `remainingChunkOrder`, and names both
     ("N chunk(s) and N transition(s)/focus block(s)") using the identical
     three-way phrasing the single-piece dialog uses. Verified live: built
     a second connector-only test piece, triggered "Reschedule all" across
     it plus a genuinely-missed-chunks piece, and confirmed the dialog read
     "16 chunk(s) and 17 transition(s)/focus block(s)" — the connector
     count checked out exactly against both pieces' own untouched
     transitions, including the ordinary piece's, which had never been
     specifically exercised before.
  2. **`planRescheduleForPieces`'s eligibility guard had a second,
     provably-redundant OR'd condition** left over from an earlier,
     more defensive first draft of the connector fix — whenever the first
     half of the check was false, the second half always was too (a
     missed practice chunk implies `remainingChunkIds > 0`; a qualifying
     connector implies `remainingConnectorIds > 0`), so it never
     independently changed the outcome. Simplified to the one condition
     that actually does the work; full test suite re-confirmed unchanged
     behavior.
  3. **The "furthest behind first" sort in the same function keyed on
     `missedCount` alone**, which is always exactly 0 for a
     connector-only piece by construction — meaning such a piece always
     sorted dead last in the bulk confirmation's naming order, no matter
     how long its connector had actually been stuck. Now sorts on
     `missedCount + remainingConnectorIds.length`, a simple combined
     weight that at least gives a stuck connector some influence on the
     order instead of an implicit "least behind" default. New regression
     test: two connector-only pieces with different connector counts,
     confirming the one with more sorts first rather than by insertion
     order (the previous behavior when both tied at `missedCount === 0`).
  - **Verified:** `npm test` green — 576 tests. Manual browser
    verification of fix (1) as described above; fixes (2) and (3) are
    pure logic/ordering changes with no new browser-observable surface
    beyond what the existing verification already covered.
- See [Algorithms.md](Algorithms.md#rescheduling).

**Decision (Pass 74): reschedule and the schedule banner anchor to the
real current day, not whichever day is currently being browsed.**

- **The bug, reported precisely: a reschedule confirmed while browsing a
  past day (via Timeline or Today's Practice's day-nav) saved a marker
  anchored to that past day, not today** — e.g. clicking Reschedule while
  paged to day 19 wrote `rescheduleMarker.asOfDay: 19` even though real
  elapsed time put "today" at day 29. `App.jsx` had always computed two
  separate values — `realCurrentDay` (real elapsed time, clamped to the
  plan) and `currentDay = dayOverride || realCurrentDay` (whichever day
  Timeline/day-nav is currently showing) — but `handleReschedule`'s
  `computeScheduleStatus` call, its overdue-connector filter,
  `estimateRescheduleFit`, and the marker's own `asOfDay` all read the
  browsed `currentDay`. `ScheduleBanner`'s `countBehindDays` call inherited
  the same bug at one remove, since it just took whatever `currentDay` its
  caller passed straight through.
- **The fix:** every one of those reads now uses `realCurrentDay` instead.
  `ScheduleBanner` takes a `realCurrentDay` prop and no longer accepts
  `currentDay` at all — nothing else in the component read it, so once its
  one internal use switched, the prop itself was removable rather than
  merely unused. `OverviewTab`, `TodayTab`, and `TimelineTab` (the three
  `ScheduleBanner` call sites) each gained a `realCurrentDay` prop threaded
  from `App.jsx`'s existing variable. `TodayTab`'s `findEarliestBehindDay`
  (the Pass 47 catch-up-button scan) got the identical fix for the
  identical reason — its scan boundary and `classifyDayCompletion` call
  now use `realCurrentDay`, so the button's target can't shift depending
  on what's on screen. Every *other* `currentDay` use in those three
  components — the day-list display, week-index selection, and per-day
  completion checks for whichever day is actually being browsed — is
  deliberately untouched; those are correctly about the browsed day, and
  conflating them with schedule-eligibility was never the bug.
- **Checked and confirmed still safe, not changed reflexively:**
  `TodayTab`'s `needsRescheduleNudge`/`hasReschedulableWork` (the "past
  your target date" prompt, and the practice-chunk-only reschedulability
  gate feeding it) both compute off `currentDay`, matching the pattern this
  pass fixed everywhere else — but `needsRescheduleNudge` is itself gated
  on `isRealToday`, which is only ever true when `currentDay === realCurrentDay`
  by construction. Verified this by reading the surrounding code rather
  than trusting the variable name alone, per the pass's own instruction not
  to change it reflexively just because it matched the pattern.
- **On successful confirm, `App.jsx` now also resets `dayOverride` to
  `null`** (`handleConfirmReschedule` and
  `handleConfirmRescheduleWithExtension`) — the same reset `onJumpToday`
  already used. Once a reschedule anchors correctly to `realCurrentDay`,
  there's nothing incomplete left before today for a browsed past day to
  keep showing, so landing back on today automatically is both the fix's
  natural consequence and what the original bug report actually wanted.
- **Same-session follow-up, found during this pass's manual verification
  and fixed on request:** `countBehindDays` had no notion of Pass 48's
  "fully swept into a reschedule" collapse the way `TodayTab`/
  `TimelineTab`'s own day lists do (they apply an `isFullySwept` check
  before calling `classifyDayCompletion`; `countBehindDays` didn't).
  Confirmed live: immediately after a reschedule that swept every
  pre-reschedule day, `ScheduleBanner` still read "18 days behind
  schedule" — the same figure as before the reschedule — even though every
  one of those days now correctly showed "Tasks rescheduled" and the
  earliest-behind-day scan (which does apply the sweep filter) correctly
  found nothing, so the "Go to Day N" button disappeared while the
  adjacent day-count kept citing the stale number. Not something
  `realCurrentDay` anchoring caused — `countBehindDays` was already
  anchored to the correct day both before and after that fix; it simply
  never learned about the sweep.
  - **The fix:** `isDayFullySwept(day, piece, chunkById = {})`
    (`lib/scheduling.js`) extracts the one rule `TodayTab`/`TimelineTab`/
    `DayChecklist` each already duplicated locally — a day before the
    marker's `asOfDay` whose every scheduled id is accounted for on the
    marker (directly, or a connector riding along via a linked practice
    chunk) reads as moved, not behind. `countBehindDays` gained a fourth,
    optional `chunkById` parameter and now excludes a fully-swept day from
    its count. Every call site (`ScheduleBanner`, `OverviewTab`,
    `MasterAgendaTab`'s two sites, `findStuckBehindPieces`) was updated to
    supply a `chunkById` built from whatever chunk set it already had in
    scope — none needed a new one computed just for this. The three
    existing local `isFullySwept` implementations were deliberately left
    alone: they already worked correctly and weren't the reported bug, so
    folding them into the shared function too would have been an
    unrequested refactor riding along with a bug fix.
  - **Verified:** four new regression tests
    (`test/scheduling.test.mjs`, "Pass 74 follow-up — countBehindDays
    excludes days fully swept into a reschedule") — a fully-swept day
    excluded even with nothing logged; a day with a genuine mix of swept
    and still-real content still counts (only a *fully* swept day is
    excluded); a day at or after the marker's `asOfDay` is never treated
    as swept; and the connector-linkedIds fallback only fires when
    `chunkById` is actually supplied. Confirmed each of the two
    exclusion-behavior tests can actually fail: temporarily reverted
    `countBehindDays` to drop the `isDayFullySwept` filter, re-ran the
    suite, watched both fail with the exact stale counts the bug produced
    (2 instead of 0, 1 instead of 0), then restored the fix. Manual,
    in-browser: rebuilt the same reproduction piece as the anchoring fix
    above, rescheduled it from "18 days behind," and confirmed the banner
    disappeared entirely afterward (the piece is genuinely no longer
    behind) on Overview, Timeline, and Today's Practice alike — instead of
    the stale "18 days behind schedule" it showed before this follow-up.
- **Verified (the `realCurrentDay`-anchoring fix itself):** `npm test`
  green — 580 tests total, including the four new ones above (the
  anchoring fix itself changed no `lib/`-level behavior — every edit there
  is either prop threading or which already-existing variable a call site
  reads, both living in `App.jsx`/component props). Manual, in-browser,
  with a real piece (`startDate` set ~18 days in the past, 39-day plan,
  zero sessions logged): confirmed the banner read "18 days behind
  schedule" identically whether browsing day 1 (past), day 30 (future), or
  real-today (day 19); confirmed the "Go to Day 1" catch-up target didn't
  move across any of those browsed days; clicked Reschedule while parked
  on day 1 and confirmed via `localStorage` that the saved
  `rescheduleMarker.asOfDay` was `19` (real today), not `1`; confirmed the
  confirm landed back on "Day 19 of 39" with no "(viewing)" suffix, and
  that the catch-up button was gone (nothing left for it to point at, now
  that Pass 73 is also shipped); confirmed Overview's and Timeline's
  banners read correctly ("18 days behind schedule") even when switched to
  directly from Today's Practice while still parked on a past day, without
  returning to today first.
- See [Algorithms.md](Algorithms.md#rescheduling).

**Decision (Pass 75, follow-up to Pass 73): Week view and Master Agenda
get the same reschedule-sweep collapse Day view and Timeline already had —
built as calls to the existing shared `isDayFullySwept`, not new local
logic.**

- **The report:** a rescheduled day still showed its stale, real-looking
  tasks in Week view; clicking into the identical day (Day view) already
  correctly read "Tasks rescheduled." The pass's own build instruction was
  explicit that a *partial* port (Pass 73's own-state connector check
  alone, without the original Pass 48 neighbor-based condition, or vice
  versa) would still be wrong for the ordinary case — these two surfaces
  had never had *either* half.
- **Why this came out simpler than the instruction implied:** the same
  session's earlier Pass 74 follow-up had already consolidated the three
  existing duplicated `isMovedId`/`isFullySwept` closures
  (`DayChecklist`/`TodayTab`/`TimelineTab`) into one shared
  `isDayFullySwept(day, piece, chunkById)` (`lib/scheduling.js`), which
  already carries both halves — the direct marker-membership check and the
  connector-linkedIds fallback. So "build the full logic" here meant
  calling that one function from two more places, not writing a fourth and
  fifth copy of it. Worth flagging as a genuine, if small, build-order
  discovery: had Pass 75 been written before that consolidation happened,
  its own instruction to "build the full logic, not a partial port" would
  have been asking for a real port of ~15 lines of duplicated closure code
  into two more files, not a two-line call site addition — the actual
  work this pass needed was smaller than the pass description anticipated,
  purely as a downstream benefit of an unrelated same-session refactor.
- **`WeekView.jsx`:** computes `isFullySwept` per day inline (next to the
  existing `specialIsCombo` line) and branches on it in the same order
  Timeline's day cards already use — `consolidation` → `rest` →
  `isFullySwept` → normal content. No new prop needed; `piece` was already
  passed in from `TodayTab`.
- **`MasterAgendaTab.jsx`:** computes `isFullySwept` once per piece inside
  the `agendaData` `useMemo` (where `chunkById` is already built for this
  piece) and carries it as a new field on the pushed item, the same
  pattern `behindDaysCount` already uses. `renderPieceCard` — the one
  render function shared by both the Learning-phase and Maintenance-due
  card lists, so both get the fix from a single change — branches on it
  right after its existing `consolidation` check.
- **The "review" question — initially flagged, not built, per the pass's
  own instruction; resolved later the same session once the user came
  back and asked for it directly.** The pass offered two readings of
  "review should be pulled forward the same way" and required confirming
  which was meant before writing any review-specific code. Confirming it
  directly with the user surfaced a third, more precise framing, and
  tracing the actual mechanism (`computeTimeline`'s Tier 2 placement,
  `lib/scheduling.js`) showed the real issue isn't reschedule-specific at
  all — a review's placement day can go stale relative to today
  regardless of whether a reschedule ever happened, since `computeTimeline`
  has no concept of "today" to begin with. Fixing it properly touched
  every past-day display surface in the app, not just this pass's two
  files — the user chose to scope it out as its own effort at first,
  rather than build it under an expanded, unplanned scope, then asked for
  exactly that effort once Pass 75 itself was done and committed. See
  [Open questions](#open-questions) for the full write-up, including the
  fix and a real Tier-1-review bug found and corrected before it shipped.
- **Verified:** full test suite green (580 tests — no `lib/`-level code
  changed, `isDayFullySwept` itself untouched, only two new callers) and
  `npm run build` clean. Manual, in-browser, reproducing the original
  report: built a test piece 18 days behind schedule, confirmed Week view
  showed real content pre-reschedule, rescheduled it, and confirmed every
  swept day (16, 17, 18) now reads "Tasks rescheduled" in Week view,
  matching Day view exactly for the same day (16) checked side by side.
  Same check for Master Agenda: browsing its date picker to a swept day
  (Aug 30) showed "Tasks rescheduled" on the piece's card; browsing to a
  genuinely still-scheduled day (Sep 5, post-reschedule) showed real
  content and a correct "3 days behind" badge — confirming the new check
  doesn't over-collapse a day with legitimate remaining work.
- See [Algorithms.md](Algorithms.md#rescheduling).

**Decision (Pass 83): the abandoned-plan reminder's Master Agenda banner
is a new, independently-gated banner, not folded into the existing "N
days behind schedule" one.**

- **Context:** `computeAbandonedPlanReminder` (`lib/scheduling.js`) needed
  a Master Agenda surface for the case where a piece's plan calendar has
  fully run out with real work left (`targetDatePassed`), matching the new
  Overview banner. `MasterAgendaTab.jsx` already computes exactly that
  condition per-piece as `needsReschedule` inside its `agendaData` loop —
  reused directly rather than re-derived.
- **Why not just extend the existing `behindItems`-based banner:** the two
  conditions look almost identical in the common case (a piece whose whole
  plan has elapsed with real work left is nearly always also "behind" by
  `countBehindDays`), which made merging them the obvious first instinct.
  Rejected once cross-checked against the pre-existing, still-open
  "Reschedule all" open question above (a piece rescheduled once via "cram
  into what's left" while already past its own plan can permanently read
  `behindDaysCount === 0` and silently drop out of `behindItems` forever).
  Gating the new banner on `behindItems.length > 0` too would have hidden
  exactly the piece most in need of it — the one already stuck by that bug.
  Built and gated independently instead: `pastTargetDateItems =
  learningItems.filter(item => item.needsReschedule)`, its own banner,
  its own condition.
- **Verified live:** a piece whose 10-day plan started 25 days ago (target
  date fully passed, nothing logged) produced its own "1 piece has passed
  its target date" banner alongside — not instead of — the separate "N
  pieces are behind schedule" banner, with different (correct) counts:
  1 vs. 5 active pieces in the test fixture, confirming the two conditions
  are genuinely not interchangeable in practice, not just in theory.
- See [Algorithms.md](Algorithms.md#the-abandoned-plan-reminder-pass-83).

**Decision (Pass 92): the four day-list surfaces' separate "nothing left
here" checks consolidate into one shared `classifyDayEmptyState`, reusing
`isDayFullySwept` rather than duplicating it — and the staleness-specific
copy ("Already due"/"Now due") is deleted outright, not reworded.**

- **The report:** `DayChecklist.jsx`, `TimelineTab.jsx`, `WeekView.jsx`,
  and `MasterAgendaTab.jsx` had each grown their own slightly different
  version of "is there really nothing to show for this day" — an
  `items.length === 0` check, an `isDayFullySwept` call, and a
  `day.staleReviewIds` check, combined differently in each file — and each
  rendered its own near-but-not-quite-identical copy for the same three
  underlying states: real content remains, everything was rescheduled
  away, or nothing remains at all. Timeline's version of the third case had
  no fallback text at all — a genuinely empty, never-scheduled day rendered
  nothing in its card body.
- **The consolidation:** `classifyDayEmptyState(day, piece, chunkById =
  {})` (`lib/scheduling.js`) reuses `isDayFullySwept` internally rather
  than re-deriving the same sweep logic, and returns `null` (real content
  remains — render normally), `"rescheduled"` (`isDayFullySwept` is true),
  or `"empty"` (nothing remains and `isDayFullySwept` is false). Neither
  `isDayFullySwept` nor `withLiveReviewStatus` themselves changed — this
  only changes how their existing outputs get turned into display copy,
  confirmed precisely against the request's own framing before writing any
  code.
- **The `"empty"` case deliberately merges two previously-distinct
  situations into one string, per the request:** a day that genuinely
  never had anything scheduled, and a day whose only content was a review
  `withLiveReviewStatus` had already pulled out for staleness
  (`day.staleReviewIds`). Before this pass, the second case got its own
  copy — Day view's "Already due — see Daily Practice," the other three
  surfaces' "Now due — see today" — explaining *why* the day looked empty.
  That copy is deleted outright, not reworded or preserved as a fallback:
  a day emptied purely by staleness now reads "Nothing scheduled." exactly
  like any other empty day, with no explanation of what used to be there.
  This was the request's explicit call, not a simplification made
  unilaterally while implementing.
- **Wording unification, not just logic unification:** the four surfaces
  had never agreed on exact copy even for the *shared* cases —
  `DayChecklist`'s "Nothing scheduled." (with period) was treated as
  canonical; Week view's "Nothing scheduled" (no period) and Master
  Agenda's "No tasks scheduled" both changed to match it. "Tasks
  rescheduled" was already identical across all four and needed no change.
- **What stayed out of scope, on purpose:** Master Agenda's two other
  "nothing scheduled"-adjacent strings — the whole-agenda summary label
  (`"Busy day"`/`"Moderate"`/`"Light"`/`"Nothing scheduled"`, driven by
  `agendaData.totalMinutes` across every piece) and the Learning sub-tab's
  whole-list empty state (`"Nothing scheduled"` / `"No active pieces have
  practice scheduled for this day"`) — both answer "is there anything for
  *any* piece today," a different question from "does *this* piece's *this*
  day have anything," and neither was touched.
- **Verified:** four new unit tests (`classifyDayEmptyState` describe
  block, `test/scheduling.test.mjs`) covering all three return values, plus
  the specific case the request called out by name — a day emptied purely
  by staleness must read `"empty"`, never `"rescheduled"`. Full suite green
  (715 tests). Manual, in-browser, across three fixtures: a day whose only
  content was a stale review read "Nothing scheduled." on all four surfaces
  (not the old "due"/"see today" wording); a day fully swept by an actual
  reschedule still read "Tasks rescheduled" on all four, unchanged; a
  genuinely empty, never-rescheduled day on Timeline specifically now read
  "Nothing scheduled." where it previously rendered no text at all; and a
  day with partial staleness (a real chunk remaining alongside a stale
  review) rendered normally on all four, with no note about the missing
  review.
- See [Algorithms.md](Algorithms.md#timeline--scheduler) (Pass 92 note, end
  of section).

**Same-session follow-up, per direct request: Timeline and Week view's
"Rest day" label is gone — a rest day now reads "Nothing scheduled.",
same as any other day with nothing to do.**

- **The report:** Timeline and Week view special-cased `d.type === "rest"`
  with its own "Rest day" text, while Day view and Master Agenda — which
  never had a "Rest day" branch at all — already showed the exact same
  rest day as "Nothing scheduled." The user's own reasoning for closing
  this gap: Interleaved practice and section run-throughs remain
  accessible from Daily Practice regardless of what the day itself has
  scheduled, so a "Rest day" label implying nothing is available was
  actively misleading, not just inconsistent phrasing across surfaces.
- **The fix:** removed the `d.type === "rest"` branch from both
  `TimelineTab.jsx` and `WeekView.jsx`. A rest day has no `newChunkIds`/
  `specialChunkIds`/`reviewChunkIds` by construction, so it now falls
  through to the same `classifyDayEmptyState` call every other day on
  these two surfaces already goes through, landing on `"empty"` →
  "Nothing scheduled." — no new logic needed, since the shared function
  built earlier this session already answered this correctly for every
  day type it was ever called on; the only thing wrong was that these two
  files short-circuited past it for rest days specifically before it ever
  got a chance to run.
- **`d.type` itself is untouched** — still drives the day-card's CSS class
  (`` `day-card clickable ${d.type}` ``) for whatever visual distinction
  exists there; only the text branch was removed.
- **Verified:** full suite green (715 tests, unchanged — no `lib/`-level
  code touched by this follow-up) and a clean `npm run build`. Manual,
  in-browser: built a piece with `practiceDaysPerWeek: 5` (which produces
  real `type: "rest"` days, confirmed via direct `computeTimeline` output
  before testing in the browser — days 4 and 7 of the fixture), and
  confirmed both Timeline and Week view now show "Nothing scheduled." for
  those exact days instead of "Rest day," matching what Day view and
  Master Agenda already showed for the same days.
- See [Algorithms.md](Algorithms.md#timeline--scheduler) (Pass 92
  same-session follow-up, end of section).

**Decision: a past day counts as "behind" only for tasks still owed on it —
tasks a reschedule already moved to a new day never count against the old
one.**

- **Reported:** after "Reschedule remaining days" → "Change target date,"
  the banner still said "2 days behind"; clicking Reschedule again seemed to
  do nothing and the banner never went away.
- **Why it happened:** a day where some tasks were done on time and the rest
  were moved by the reschedule was neither "fully swept" nor "done" under the
  old checks, so it stayed "behind" no matter what — there was nothing left
  to do on it, and no reschedule could clear it (each just re-moved the same
  tasks). Reproduced against the real scheduler: 14 → 5 → 5 → 5 across a
  reschedule and two more.
- **The rule now:** a day is judged only on what's still owed on it. Moved
  tasks don't count; if none are left it's simply empty, and if what's left
  is all done, the day is done. One shared check (`classifyDayCompletion`)
  answers this for the banner, the "N days behind" figure, Master Agenda's
  badge, the "Go to Day N" button, and the Timeline/Overview ✓ — so they
  can't disagree.
- **Visible side effects, accepted:** a half-done, half-moved day now shows
  the same ✓/strikethrough as any finished day on Timeline and Overview, and
  Overview's week list describes only what was owed that day (and says
  "Tasks rescheduled" for a fully-moved day, like the other four day lists).
- **Alternatives considered:** fixing only the banner's count and leaving the
  per-day classification alone — rejected: it would leave two definitions of
  "behind" that could contradict each other on screen (a ✓ on Timeline next
  to a banner still naming that day), the duplication Passes 45 and 74 were
  written to remove.
- Regression tests: `test/scheduling.test.mjs`, "[regression] a day is
  judged only on what's still owed on it" (fail on the old logic — checked).
  See [Algorithms.md](Algorithms.md#half-done-half-moved-days-a-day-is-judged-only-on-whats-still-owed).

### Today stays put, one banner (Pass 151, 2026-12-28)

**Reported:** day 1 showed one task (a Difficult chunk). After practicing it and
lowering the rating to Challenging, other measures appeared the same day with a
new time estimate. Cause: the plan is worked out from current settings, and a
Settings save also re-planned from today.

**Decided (her word, "Go ahead with all four"):**
1. A piece with nothing logged yet applies a change at once.
2. A reschedule on a day with practice logged starts tomorrow, else today.
3. A change of measure count or chunk size still applies at once.
4. The fix may touch Timeline, Daily Practice, the practice card and the backup
   and sync files.

**Also decided while building:** a start-date change applies at once (the day
numbers themselves move). A change that is not about pacing does not move missed
work; a pacing change does, as a Settings save did before.

**Added the same day at her request:** a one-line warning beside difficulty,
chunk size, measure count, start date and Split a chunk, saying when the plan
will change (`planChangeNote`).

**Fixed after an independent review, before the merge (2026-12-30).** The review
found three faults in the first build, each now covered by a test that failed
without the fix.
1. Measures could drop off the plan after a file import or after two copies were
   put together, because the kept days outlived the reschedule made beside them.
   **Her decision:** draw the plan fresh after an import or a combine.
2. Today and past days could still change: on the last day or past the target
   date, on a reschedule to a new date, and after a second rating change.
3. A new rating dropped later reviews of joins and of today's chunks.
While fixing them, a worse case of the second turned up: easing a Difficult chunk
left its focus block listed on today, a task that no longer existed, which the
screen could not draw.

**A second independent review, and its fixes (2026-12-30).** It found two of the
three fixes incomplete. Both are fixed, each with a test that failed first.
1. Today could still lose tasks after Reschedule, a new target date or a new
   number of practice days: a skipped chunk's review and the joins beside it, and
   even a join already finished that day. Now nothing is taken off today's saved
   list, and work logged on a day is never read as moved off it.
2. With fewer than 7 practice days a week, a new rating still dropped later
   reviews, and moved rest days. The remainder now keeps the week's rest days.
   **Taken on the review's recommendation, not asked:** rest days stay where they
   are after a rating change.

Found while checking those, and fixed: a new rating with fewer than five practice
days left removed the final run-through day.

**Logged and not fixed from the second review.**
- Switching a piece's review plan on a practiced day can change today's due list.
- Older, also on the live version: a date plan past its date with only a little
  left, after a plain Reschedule, can show the leftover measures on no screen. The
  reviewer proposed it as its own task. **Fixed 2027-01-01**
  ([below](#leftover-work-past-a-plans-end-2027-01-01)).
- Older, also on the live version: splitting a chunk after a reschedule can turn
  an empty past day into one that reads behind.

**The reviewer's check of those fixes (2026-12-30): safe to merge after the
owner's hand checks.** One more point, logged and not fixed (the reviewer's
numbers, not reproduced by the builder).
- After one rating change in the middle of a plan, the busiest day still ahead can
  be heavier than on the live version: 25% or more heavier in 140 of 471 made-up
  cases (130 before the second round of fixes). The typical day and the total work
  are the same. One traced example: seven joins, each with one side already
  practiced, land on one day (195 minutes against 160).

**Left open.**
- A new rating can still take a later review off the plan for a chunk skipped
  before today, when the new rating puts all its reviews on days already gone.
  Working the plan out afresh does the same.
- A reschedule on the last day of a plan puts what is left onto today: there is no
  later day in the plan.
- Splitting a chunk goes through `splitPlan`: both halves stay on today and
  missed days stay behind (found in review and fixed). Not tried in the app.
- Splitting a chunk on a piece that has no saved days (no setting changed
  since practice began) can still reorder today's tasks, as it did before this
  pass. Splitting is not a setting; not changed here.
- A focus spot, or a change arriving from another device, is not covered by the
  rule: those can still change today. A file import or a combine draws the whole
  plan fresh.
- A two-device merge keeps one device's saved days (the one that reaches further,
  or the one beside the reschedule it takes), so the other device's version of
  those days is dropped without a question.
- A focus block whose chunk stops being Difficult is removed, from today and past
  days too. Keeping it visible would mean every screen drawing a task the piece no
  longer has; not built.
- A device on the previous version ignores `keptPlan` and can still show a
  changed day until it is reloaded.
- A join or combo's kept time estimate is scaled from the chunk's, so it can be
  a minute off.
- Master Agenda's "Reschedule all" fit estimate does not count that a piece
  practiced today starts tomorrow.
- Overview's separate "past your target date" prompt on Daily Practice can still
  appear with the behind banner.
- In a minutes-a-day plan, once a change has written a marker the existing floor
  stops the plan getting shorter. A Settings save already did this; easing a
  rating on Daily Practice now does too. A harder rating still lengthens it.
  Measured in review, with every chunk rated Workable: 101 days against 67 (earlier
  plan) and 183 against 83 (updated plan).

**Smaller points from the review, logged and not fixed (2026-12-30).**
- On the updated plan, a new rating can change today's review from a combo to the
  chunk on its own.
- The "your pace" line on today's card uses the new rating (from reading the code,
  not seen).
- The clean-reps target on today's card changes with the rating.

**Older than this pass, seen while checking the fixes, not changed.** Random runs
showed the first two on the live version too; the third and fourth come from reading
the code (the fourth was also seen in a browser against a stand-in account service).
- A second reschedule can turn a past day that read "Tasks rescheduled" back to
  behind. Likely cause: only the latest reschedule is asked what it moved. Much
  rarer since this pass (7 against 300 in 3,000 random runs).
- Splitting a chunk after a reschedule can, rarely, leave measures on no day
  (3 of 3,000 random runs).
- A reschedule, and a change of pace, drop the later reviews of transitions.
- "Get changes" on a piece changed on both devices takes the newer copy's settings
  and drops the reschedule, so it can put back an older target date. Review and the
  automatic update merge by part and keep it.

### Leftover work past a plan's end (2027-01-01)

**The bug.** A date plan past its date with only a little left: Reschedule asked no
question about the date (the work "fit" the one day counted as left), saved a marker
later than the plan's last day, and the work showed on no screen. Nothing was deleted.
The marker's day was clamped to the last day where the work is placed
(`computeEffectiveTimeline`) and not where a day is judged to be before or after the
reschedule (`movedIdsForDay`, `classifyDayCompletion`).

**Decided (the owner, 2027-01-01): Reschedule moves a passed target date**, however
little is left, as "Reschedule all" already did. The Pass 39 follow-up had decided the
same ("not just doesn't fit"), but its check sat inside the doesn't-fit branch.

**Fixed.**
- The two readers clamp the marker's day like the placement does (`markerDay`). This is
  read-side, so a piece already saved this way shows its work again with no data change:
  on the plan's last day, which is the day Daily Practice shows.
- A copy of past days kept by Pass 151 no longer covers a last day that holds the
  leftover.
- `rescheduleExtensionFor` offers the new date whenever the date has passed.
- A run-through day before the plan's last day is not owed (`classifyDayCompletion`). It
  is a kept copy of an older plan's last day, nothing could clear it, and with the date
  now moving it read "1 day behind" for good. Pass 151 had already done this to
  "Reschedule all" and "Change target date".

Tests: `test/reschedule-past-date.test.mjs`, each part broken on purpose and caught.

**Left open.**
- A minutes-a-day piece past its length, after "Reschedule all" and then opened, gets
  the leftover two weeks ahead (the automatic extension). Seen in a lib-level run, not
  changed.
- A piece saved the broken way that then had a rating change (possible only between the
  Pass 151 release and this fix) may keep the work listed as moved. Moving the target
  date later places it again.

## Spaced repetition & maintenance

**Status: the stage-math engine, Tier 1/Tier 2 review scheduling,
post-run-through logging (stop count + the rough/lost flag mode), and
Revival's three auto-trigger conditions off that logged data are built and
live (Passes 1–7). A live "what's due" query beyond the current plan's
bounded length is now scoped (see the Pass 8 decision at the end of this
section) but not built.** Full design:
[Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built).
Evidence behind several choices below: [Research.md](Research.md).

**Decision: "learned" is redefined as every practice chunk's
spaced-repetition ladder card reaching Holding, not a calendar date
(`daysToLearn` running out).**

- **Why:** Closes the long-standing gap flagged in
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented) —
  nothing previously rolled per-chunk state up into a piece-level "done"
  milestone. A piece that consolidates fast now genuinely graduates fast;
  one that doesn't, doesn't, regardless of what the original plan guessed.
- **Consequence:** at the time this decision was made, `computeProgressTier`
  and `computeConfidence` were both unaffected — this doesn't resolve
  which of the app's "how good is this chunk" signals is canonical, it
  just defines a separate, piece-level "done" condition on top of
  whichever chunk-level signal(s) end up mattering. **Partially superseded
  by Pass 6**: `computeProgressTier` now reads `stage` directly too (see
  the decision below), so it's no longer independent of this one in the
  literal sense — both now key off the same ladder rung. Still true,
  though: this remains a piece-level rollup (every chunk at Holding) that
  nothing yet computes, distinct from `computeProgressTier`'s existing
  per-chunk bucketing that merely happens to also read `stage` now.
  `computeConfidence` itself is still unaffected, unchanged from the
  original claim.

**Decision: learning-review and maintenance are one continuous ladder
mechanism, not two separate systems.**

- **Why:** Avoids exactly the "parallel systems" pitfall
  [AI-GUIDELINES.md](AI-GUIDELINES.md#prefer-extending-existing-systems-over-creating-parallel-systems)
  warns about — a piece doesn't switch into a differently-built
  "maintenance mode," it just has more of its cards sitting at the top of
  the same ladder every chunk has ridden since introduction.

**Decision (implemented, Pass 5): during the front-loaded introduction
window, reviews split into a near-mandatory Tier 1 (one-time, ~day 1) and
a flexible Tier 2 (the normal ladder cadence, allowed to roll later under
budget pressure) — lateness is schedule slack, never a review failure.**

- **Why:** New-chunk introduction and due reviews compete for the same
  daily budget while the piece is still being introduced. Letting reviews
  always win risks missing the "whole piece touched by the halfway point"
  coverage rule; letting introduction always win risks losing
  freshly-introduced material before it's ever reinforced. The two-tier
  split resolves the contention asymmetrically instead of picking one
  side outright: Tier 1 protects the fast, steep early-forgetting window
  (near-mandatory); Tier 2 absorbs the actual schedule pressure (flexible),
  because research on spacing found reviewing late costs gradually more
  while reviewing early costs almost nothing — see
  [Research.md](Research.md).
- **Alternatives considered:** reviews always take priority over
  introduction (rejected — breaks the coverage guarantee); introduction
  always takes priority (rejected — risks losing freshly-introduced chunks
  before Stabilizing's first real review).
- **Scope:** only applies during the front-loaded introduction window.
  Once nothing new is being introduced, due reviews simply compete
  oldest-due-first.
- **What actually shipped, beyond the design above** — three specifics
  three separate follow-up entries below cover in full:
  Tier 1 has to check for existing session history, not just ladder stage,
  to avoid mis-scheduling a "first touch" for an already-practiced legacy
  chunk; Tier 2's "rolls later under pressure" had to be made strictly
  forward-only after a bug let it drift a review earlier than its actual
  due date; and only ever the *next* due review is shown per chunk, not a
  precomputed future sequence, since that's all `nextDueDate` can express
  at any given moment. See
  [Algorithms.md#timeline--scheduler](Algorithms.md#timeline--scheduler)
  rule 4 for the mechanics.

**Decision: Tier 1 requires zero logged sessions, not just `stage === null`,
before it schedules a chunk a "first touch" review.**

- **Why:** Found via a Codex review of the Pass 5 diff, not anticipated in
  the original design. Migration (`backfillProgressLadderState`,
  `lib/storage.js`) sets `stage: null` on *every* pre-existing progress
  entry that predates the ladder feature — including a chunk with a long,
  real practice history logged before this feature existed. `stage` alone
  can't tell "genuinely never touched" apart from "practiced a lot, just
  not by this system yet." Without the additional check, every
  already-in-use piece would have had its practiced chunks wrongly
  scheduled a "first touch" review the moment this scheduling model went
  live — confirmed as reproducible with a test piece carrying 10 real
  logged sessions on a `stage: null` chunk.
- **Consequence:** a chunk in that state (real history, no ladder state
  yet) gets no review placed at all until it's next logged — at which
  point `handleLogSession` gives it real ladder state and it starts
  taking the Tier 2 path like any other chunk already on the ladder. No
  review is worse than a wrong one here; there was no principled due-date
  to derive for a chunk the ladder has no record of, short of retroactively
  replaying its whole pre-ladder session history through
  `computeLadderAdvance` — judged out of scope for this fix, not built.

**Decision: Tier 2's review-load smoothing only ever moves a review
*later*, never earlier than its actual due date.**

- **Why:** Found via manual browser verification during the Pass 5 build,
  not a Codex finding. The smoothing pass was reused unchanged from the
  pre-ladder fixed-offset system, which nudged a review ±1 or ±2 days in
  either direction — harmless there, since a fixed-offset review had no
  specific "due date" to violate. Reused as-is for Tier 2, that same
  bidirectional nudge could cascade a review *backward* across the
  smoothing pass's 3 iterations, chasing whichever neighboring day was
  least loaded at each step: a chunk with a real, correctly-computed due
  date of day 5 ended up placed on day 2 in one observed case — three days
  before it was ever due.
- **Consequence:** the smoothing pass's candidate days for a Tier 2 item
  are `day + 1`/`day + 2` only, never `day - 1`/`day - 2`. Matches the
  design's own framing — "rolls to the next day under budget contention"
  — literally, not just in spirit.

**Decision: `computeDaysNeededForMinutesPerDay`'s per-item review-cost
padding is reduced from a fixed 4 touches (`REVIEW_OFFSETS.length`) to a
rough 2.**

- **Why:** Found via Codex review of the Pass 5 diff. This estimate
  budgets extra effort per introduced item to account for review load
  landing on top of introduction later, so a "minutes per day" plan's
  length doesn't undercount what a day actually costs. It was written
  against the old fixed-offset scheduler, which guaranteed every item
  exactly 4 future review touches; `computeTimeline` no longer guarantees
  any fixed count (Tier 1/Tier 2 above), so the old constant systematically
  overestimated how many days a plan needs.
- **Why 2, not 1 or 0:** this function has no visibility into how a plan
  will actually be used (how often a chunk gets logged, how it performs),
  so there's no way to compute an exact figure here — only a deliberately
  rough, conservative one. Dropping all the way to 1 (or 0) risked
  under-provisioning and reintroducing the exact "technically enough for
  introduction alone, still runs over budget once review lands" bug this
  estimate exists to prevent (see the "days" mode's own padding, same
  section of [Algorithms.md](Algorithms.md#deriving-daystolearn-from-minutesperday-schedulemode-minutes)).
  2 was chosen as a middle ground, not derived — same "hand-picked, not a
  hard cap" spirit as the rest of this estimate.
- **Consequence:** "minutes per day" pieces set up after this change get a
  meaningfully shorter estimated plan length than before for the same
  inputs (roughly half, in one measured case) — not a bug, correcting an
  estimate that had been overshooting since Pass 5 landed.

**Decision: Holding's interval expansion reuses `adaptiveReviewOffsets`'s
existing 0.6×/1×/1.4× effectiveness multiplier rather than a new
multiplier system.**

- **Why:** Same reasoning as the Tier 1/2 split above — a second,
  independently-tuned multiplier system doing essentially the same job
  would be exactly the kind of duplication
  [AI-GUIDELINES.md](AI-GUIDELINES.md#prefer-extending-existing-systems-over-creating-parallel-systems)
  flags.

**Decision: replace the flat pass/fail session outcome with three tiers —
full pass, soft miss, real fail — and add `practiceBPM`, a per-chunk
"currently being asked for" tempo distinct from `targetBPM`.**

- **Why:** Grading every session against a distant fixed `targetBPM`
  (e.g. a deliberate overlearn tempo) produced repeated "almost but not
  quite" sessions that read as failure when the target itself was fine,
  just ungraded incrementally — the "plateau via frustration" problem.
  `practiceBPM` ratchets incrementally so tempo progress is graded against
  where the learner actually is, not the eventual goal — originally
  sketched here as +2 full pass / −2 soft miss / ~−8 to −10 real fail, but
  the real fail step shipped at −2 as well, the same magnitude as the
  other two; see the dedicated decision on this later in this section
  ("a real fail costs `practiceBPM` the same 2 BPM as a soft-miss").
- **Resolved:** the existing "how did it feel" effectiveness input does
  not survive as a separate input — folded into a single fail-only
  override instead. See the dedicated decision on this later in this
  section ("the old free-standing 'how did it feel' 3-tap effectiveness
  input... is removed").

**Decision (implemented, Pass 7): revival gets three independent,
separately-checked auto-trigger conditions (stop count > 5 on a
run-through; a combo or 2+ regular chunks flagged lost, checked as
current-state, not per-event; 60+ days since anything logged) rather than
one unified formula.**

`computeRevivalTriggers(piece, chunkSet)` (`src/lib/revival.js`)
implements this, called from `OverviewTab` to drive the "This piece might
be due for a revival" banner (suppressed while a revival is already
active). Returns every condition that independently fired, not just the
first — see [Algorithms.md](Algorithms.md#revival-auto-triggers-pass-7-gated-on-plan-completion-since-pass-83)
for the full mechanics.

- **Why:** Conditions 1 and 2 can only fire if a run-through was actually
  attempted and logged. A piece nobody's touched in two months has no data
  to trip those even though it would almost certainly meet them if
  attempted — condition 3 is a distinct fallback for exactly that case,
  not a diluted version of the other two. Unifying them into one formula
  would hide that a piece can fail this test for a reason none of the
  logged-data conditions can see.
- **Note on condition 2's scope:** "regular practice chunks" and "a combo"
  deliberately excludes transitions — a transition flagged lost doesn't
  count toward either half of this condition, even though it's a real
  chunk-shaped entity with the same `flag` field. Transitions are seams
  between chunks, not independent practice content, so a transition alone
  going lost isn't the "large chunk lost" signal this condition is for.
- **Note on `lastLoggedAt: null`:** condition 3 deliberately does not fire
  when nothing has ever been logged at all. It reads as a fallback for a
  piece with real but aging activity, not a catch-all for a
  freshly-created piece with zero data — a brand-new piece isn't "overdue
  for revival," it just hasn't started.

**Bug fix (found and fixed while building condition 3 above): `lastLoggedAt`
was silently excluding run-through activity, which would have made
condition 3 fire falsely for exactly the pieces most likely to be revival
candidates via condition 1.**

- **What was wrong:** `computeLastLoggedAt` (`src/lib/storage.js`), which
  recomputes `piece.lastLoggedAt` fresh on every piece load, explicitly
  skipped the `"__consolidation__"` progress key when scanning for the
  most recent session date. That exclusion predates Pass 7 — it was
  originally written for `backfillProgressLadderState`'s ladder-state
  backfill, where skipping the synthetic entry is correct (it isn't a real
  chunk, so it has no ladder stage to backfill), and `computeLastLoggedAt`
  copied the same `key === "__consolidation__"` guard without it actually
  applying to what that function does.
- **The consequence:** a piece practiced *only* via full run-throughs
  (Pass 6's stop-count logging, no individual chunk sessions at all) would
  have `lastLoggedAt` stuck at whatever it last was before the exclusion
  — `null` for a piece that had never logged a real chunk session — on
  every reload, even immediately after logging a run-through. In a single
  browser session this wasn't visible (`handleLogRunThrough` in `App.jsx`
  sets `piece.lastLoggedAt` directly in memory on every call, independent
  of the storage-layer recompute), but the discrepancy surfaced the moment
  the page reloaded and `validateAndMigratePiece` recomputed it from
  scratch. That's exactly the scenario condition 1 (stop count > 5) is
  built to catch, so the piece most likely to actually need this fix was
  also the piece most likely to give condition 3 a wrong answer.
- **The fix:** removed the `"__consolidation__"` special case from
  `computeLastLoggedAt` entirely — it now scans every progress entry's
  `sessions` uniformly, `"__consolidation__"` included. Verified with new
  regression tests (`test/storage.test.mjs`) covering a piece whose only
  activity is a run-through, and a run-through that is/isn't more recent
  than a real chunk session.
- **Why this wasn't a two-line silent patch:** discovered during manual
  browser verification of condition 3 (setting `piece.lastLoggedAt`
  directly in `localStorage`, then finding it reset on reload) — flagged
  to the user as a discovery per the pass's own "surface it, don't
  silently adjust" instruction, then fixed as a separate, explicit step
  once confirmed. See [Data-Model.md](Data-Model.md#the-piece-object)'s
  `lastLoggedAt`/`progress` field comments for the corrected behavior.
- **Separate, smaller fix caught in self-review:** `computeRevivalTriggers`
  itself originally guarded `piece.progress` with `|| {}` for condition 1
  but dereferenced `piece.progress[c.id]` directly (unguarded) for
  condition 2 — inconsistent, and a real (if unreachable in practice,
  since `App.jsx` always passes a post-migration piece) crash risk if ever
  called with a bare `piece` object. Fixed by deriving `progress = piece.progress || {}`
  once and using it throughout the function; covered by a regression test
  passing `{}` as the whole piece.

**Decision (implemented): combos do not get their own revival task by
default. Revival relearns the underlying content normally (the anchor hard
chunk, plus whichever neighboring chunk(s) the combo's midpoint-to-midpoint
range overlaps); if any of that underlying content produces a real fail,
the combo escalates into its own explicit revival task; if everything
relearns cleanly, no task is ever generated.**

`computeComboEscalations` and `findComboUnderlyingChunks`
(`src/lib/revival.js`) implement this, rendered in `RevivalTab.jsx` as a
"Needs another look" panel. The "lost" flag mentioned below (now
`progress[id].flag === 'lost'`, built in Pass 6) doesn't drive this
escalation mechanism at all — escalation is computed live from session
outcomes regardless of any flag, so there's nothing to "clear" in the
first place — see the consequence note below. What Pass 6's flag data
feeds instead is Revival's separate stop-count/lost-flag auto-trigger
conditions above (`computeRevivalTriggers`, built in Pass 7) — a
different mechanism from combo escalation, reading the same field for a
different purpose (deciding whether to *offer* a revival at all, not
what to relearn once one's running).

- **Why:** This supersedes the current `computeRevivalPlan` code comment
  (`src/lib/revival.js`), which excludes combos from revival statically
  and unconditionally — investigated directly: that comment was written
  confidently, alongside the code, in the commit that first built Revival,
  but has no trace anywhere (this doc included) of the exclusion
  specifically being surfaced and confirmed, unlike every other
  genuinely-discussed revival scoping call below, which lists alternatives
  considered. Treated as an unreviewed assumption, not a settled decision,
  and now superseded by the dynamic behavior above.
- **Alternatives considered:** (a) exclude combos entirely, as the current
  code does — rejected because it leaves a "lost" flag with no path to
  clearing, risking either a permanently-flagged combo or revival
  re-triggering immediately after it just finished, since the condition
  that caused the trigger is never actually resolved. (b) always give
  combos their own dedicated revival task — rejected as likely redundant,
  since a combo isn't independent content, it's composite territory
  already covered by relearning its constituent chunks.
- **Resolved: a single real fail is enough**, confirmed with the user —
  not the ladder's two-consecutive-fails threshold. Revival is already
  "something's wrong" mode by the time it's running, unlike ordinary
  practice, where that dampening exists specifically to avoid overreacting
  to one bad day.
- **Resolved: escalation is a live derivation, not a task written into
  `piece.revival.plan`.** `computeComboEscalations(piece, chunkSet)`
  recomputes on every render from `piece.progress` session history
  (filtered to `loggedAt >= revival.startedAt`) — it isn't stored
  anywhere, and `computeRevivalPlan`'s stored output is never mutated to
  insert it. Confirmed with the user over the alternative (append a new
  day to `revival.plan.days`): matches this codebase's existing rule that
  `chunkSet`/`timeline` are pure, unpersisted derivations off `piece`
  (CLAUDE.md) — a derivation can't drift out of sync with what actually
  happened, and automatically stops returning a combo once nothing in the
  qualifying history is a fail, so "the flag clears automatically" (this
  decision's original framing, written before the "lost" flag it assumed
  existed was actually built) falls out for free rather than needing an
  explicit clear step. Rendered in `RevivalTab.jsx` as a separate "Needs
  another look" panel, not folded into the day-by-day list — so no
  fabricated "day N+1" that would misleadingly imply it's genuinely
  scheduled/ordered rather than an urgent flag.
- **Architectural note, superseded by the above:** the original write-up
  of this decision assumed a revival plan couldn't stay a fixed list
  generated once upfront, the way `computeRevivalPlan` builds it
  ([Algorithms.md#revival](Algorithms.md#revival)) — expecting a decision
  point mid-revival that could *insert* a task that wasn't there at the
  start. What got built sidesteps that entirely: `computeRevivalPlan`'s
  output is still exactly that fixed, once-generated list (confirmed by a
  regression check — identical output whether or not any fails occurred),
  and the escalated task lives entirely outside it as a parallel, live
  derivation. Worth knowing for [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-unifying-idea)'s
  broader claim that the ladder and revival share "the same shape of
  problem" needing persisted, event-driven state instead of a pure
  derivation — the ladder genuinely does (Pass 2's `computeLadderAdvance`
  writes real state), but revival's combo-escalation piece of that claim
  turned out not to, once actually built. This is still the first concrete
  piece of revival's "not fully specced" internal structure, and whatever
  replaces or extends
  `computeRevivalPlan` needs to account for it generally, not just for
  combo-handling. See
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#revival-auto-triggers)
  for the full write-up.

**Decision: `computeComboEscalations` judges each underlying chunk strictly
by its own latest qualifying session, never by a single global
"most recent session across everything" — took three iterations to land
correctly, worth recording why.**

- **Why:** the first version pooled every underlying chunk's sessions
  together with the combo's own dedicated-task sessions and picked one
  globally-newest session across all of them to decide pass/fail. That's
  wrong whenever the chunks disagree: if chunk A failed and chunk B was
  *later* passed, B's unrelated pass incorrectly cleared A's still-standing
  failure — the combo would stop showing as "Needs another look" even
  though the content that actually failed was never relearned. A second
  version (in reaction to that bug) swung to the opposite failure mode:
  scanning for "any fail ever" during the revival run, with no recency
  check at all — this fixed the false-clear but introduced a new bug, a
  combo pinned permanently escalated for the rest of the run even after
  the chunk that failed was subsequently relearned cleanly, because one
  early fail could never be outweighed by anything later.
- **Landed on:** each underlying chunk is judged independently by its own
  latest qualifying session (`latestQualifyingSession`, filtered to
  `loggedAt >= revival.startedAt`) — never compared against a different
  chunk's timestamp. The combo's own dedicated-task sessions get a
  separate, distinct role rather than being pooled in as just another
  source: a fail there always (re-)escalates same as any underlying
  chunk's fail, and a pass there is the *one* thing allowed to override a
  still-failing underlying chunk — but only if that pass is more recent
  than every underlying chunk's own latest fail, so a stale combo-task
  pass logged before a chunk's most recent failure can't paper over it.
  See `src/lib/revival.js`'s `computeComboEscalations` — the code comment
  there records this same history in more implementation detail.
- **Consequence:** this is why `computeComboEscalations` is structured as
  per-chunk `latestQualifyingSession` lookups plus a distinct combo-task
  check, rather than one pooled-and-sorted session list — that shape looks
  more complex than "just check the newest session," but the simpler shape
  is the one that was tried twice and found wrong.

**Decision: starting tempo is three distinct concepts — suggested, user-selected,
and demonstrated — not the single system-computed "starting tempo" an earlier
version of this decision described. Superseded below; see
[Algorithms.md](Algorithms.md#starting-suggested-and-demonstrated-tempo) for
the full mechanics.**

- **Why revised:** the first pass at this (a `getStartingBPM(piece, chunk)`
  function, a flat 75%/65%/55%-of-target fraction by difficulty, written
  straight into `practiceBPM` on first log) resolved the old "starting
  practice tempo" open question but conflated three things a later review
  asked to be kept separate: a system *recommendation*, the learner's own
  *choice*, and later *proof* they can go faster. Auto-writing the
  recommendation into `practiceBPM` meant the "suggestion" silently became
  a decision the learner never actually made.
- **1. Suggested starting tempo** (`getSuggestedStartingBPM`,
  `lib/confidence.js`) — guidance only, never written into
  `piece.progress` by anything. The flat-fraction formula is also revised:
  a diminishing-returns power-law curve (`base * (target/100)^k`,
  per-difficulty) replaces the flat fraction, because a flat percentage of
  target scaled linearly and got unreasonable at high targets (a 240 BPM
  "easy" chunk suggesting ~180 is not a gentle starting point). `base`/`k`
  per difficulty are hand-fit against four product-supplied
  (target, difficulty) → suggested-BPM calibration points — hand-picked,
  not derived from a study, same status as every other tunable constant
  here (see [Research.md](Research.md)).
- **2. User-selected starting tempo** — `handleLogSession` (`App.jsx`)
  seeds `practiceBPM` from whatever the learner actually logs the first
  time they touch a chunk, exactly like the pre-`getStartingBPM`
  placeholder behavior — but no longer "an accident of the first session":
  `ChecklistItem` now surfaces the suggestion as both a field placeholder
  and an explicit one-time note ("choose whatever tempo lets you play
  accurately and comfortably, slower is fine") on first encounter only, so
  the learner is actually choosing, informed, rather than anchoring on
  whatever they happened to type. **`practiceBPM` values already seeded
  under the earlier conflated behavior are left as-is, not backfilled** —
  unchanged from the original reasoning: backfilling would rewrite lived
  practice history based on a number that was never really chosen, and
  there's no clean way to tell whether a chunk's *current* `practiceBPM`
  still reflects that seed or has long since ratcheted past it.
- **3. Demonstrated tempo** (`computeDemonstratedTempoBaseline`,
  `lib/ladder.js`) — new. 3+ clean reps at a bpm above the chunk's current
  `practiceBPM`, on a `pass` or `soft-miss` outcome (never `fail`),
  replaces the baseline outright instead of the usual +2 incremental step.
  **Confirmed with the user: "perfect rep" means "clean rep"**
  (`session.cleanReps`) — not a stricter, separate concept. The equivalence
  this codebase already used (no finer-grained per-rep quality signal
  exists in the data model) was the correct reading, not just a stand-in
  for a missing one.
- **Consequence:** the re-learning design's rule 4 (resetting a chunk's
  tempo to "whatever it would start at during introduction") resets to the
  *suggestion* (concept 1) specifically, now that it's cleanly separated
  from the learner's actual baseline — built in Pass 11, not Pass 14 as
  this entry originally expected; see the `needsRelearning` decision below.

**Decision: stage lengths, graduation pass-counts, tempo floors, and
practiceBPM ratchet step sizes (`ladderConfig.bpmSteps`) are all stored as
piece-level tunable data from the start, with no editing UI built yet.**

- **Why:** Keeps a future tuning UI additive rather than requiring a data
  migration later — same rationale as other tunable-but-hand-picked
  constants in this codebase (see [Research.md](Research.md)). The step
  sizes were added to this list after the fact (the ladder engine build,
  `lib/ladder.js`, initially hardcoded them as local constants, matching
  the doc's original "hand-picked, not a study" framing) — moved into
  `ladderConfig` once the user asked for them to be tunable too, same as
  everything else on this list.

**Decision (superseded — see the Pass 26 follow-up decision later in this
section): a real fail costs `practiceBPM` the same 2 BPM as a soft-miss
or the step a full pass gains — not the ~8–10 BPM pullback originally
sketched in [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#per-chunk-tempo-target-practicebpm).**

- **Why:** User call, made while reviewing the ladder engine build. The
  original range was a placeholder guess, not derived from anything; this
  simplifies the three outcomes to one consistent step size rather than
  three differently-scaled ones. `ladderConfig.bpmSteps.fail` defaults to
  `-2`, `.pass` to `2`, `.softMiss` to `-2`.
- **Consequence:** since it's stored as tunable data (see decision above),
  a future per-piece override could still reintroduce a steeper fail
  penalty without a code change if that turns out to matter in practice.
- **Superseded:** the user asked to revisit this after Pass 26 shipped —
  a real fail no longer uses this flat step at all; it resets `practiceBPM`
  to the recorded per-stage entry tempo instead, falling back to this
  `-2` step only when no entry tempo is recorded yet for the stage it
  demotes into. `.softMiss` and `.pass` are unaffected — this decision
  still governs those two. See the "Decision (Pass 26 follow-up): a real
  fail resets practiceBPM..." entry later in this section.

**Decision: Holding's interval-growth math reuses the existing 0.6×/1×/1.4×
effectiveness multiplier (the same one `adaptiveReviewOffsets` already
uses) as its *only* growth mechanism — the piece-level
`holding.intervalGrowthFactor` field from the config's first draft was
removed, not just left unused.**

- **Why:** [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built)
  explicitly says Holding's growth should reuse the existing multiplier
  "rather than introducing a second multiplier system" — a standalone
  `intervalGrowthFactor` tunable sitting alongside that reused multiplier
  would have been exactly the duplication the doc warned against, even
  though it was harmless (unread) as first drafted. Removed once the
  ladder engine (`lib/ladder.js`) made the redundancy concrete rather than
  theoretical.

**Decision: a "low effectiveness" full pass while in Holding can make the
*next* review interval shorter than the one that just elapsed (the 0.6×
multiplier applies below 1, same as it does for ordinary review), and this
is intentional, not a bug to guard against.**

- **Why:** Confirmed with the user: if a review is technically a full pass
  but felt shaky, that's exactly when the next check-in should come
  *sooner*, not later — an early-warning signal folded into the existing
  interval math rather than a separate mechanism. Holding otherwise reads
  as pure growth in the stage table (["expands ~1.5–2× per pass"](Repertoire-Lifecycle.md#the-ladder-three-stages)),
  which could easily have been read as "never shrinks" — worth recording
  explicitly since that reading was the more obvious one.

**Decision: the "two consecutive fails while in Stabilizing" signal
(`needsRelearning` in `lib/ladder.js`) stays a standalone flag on that one
chunk's ladder state — it is *not* wired into Revival as a fourth
auto-trigger condition.**

- **Why:** Confirmed with the user. Revival's three documented auto-trigger
  conditions ([Repertoire-Lifecycle.md#revival-auto-triggers](Repertoire-Lifecycle.md#revival-auto-triggers))
  are all piece-wide (a run-through's stop count, a lost combo/chunks, 60+
  days of no logging at all); this signal is chunk-scoped, and folding a
  single-chunk problem into a whole-piece recovery flow was never part of
  that design. What (if anything) reads this flag — and what "a short
  structured re-learning pass" (the doc's original phrasing) concretely
  means — is still undecided; this only resolves that it isn't Revival.
- **Consequence:** `ChunkProgress` gained a new field,
  `consecutiveStabilizingFails`, to make this signal computable at all —
  `consecutivePasses` alone can't distinguish a first fail from a second,
  since a fail always resets it to 0. Added to the migration in
  `storage.js` and `Wizard.jsx`'s `defaultPiece()` alongside the ladder
  engine build. See [Data-Model.md](Data-Model.md#the-piece-object).
- **Superseded:** the "what should read this flag" question above is now
  answered and built — see the next entry.

**Decision: what the `needsRelearning` signal should actually do — four
rules, agreed with the user. Built in Pass 11.**

Answers the question the entry above deliberately left open.

- **1. Re-learning *replaces* review, never runs alongside it.** Confirmed
  with the user, whose reasoning is the rule worth keeping: *"it's either
  ready for longer interval review or it's not."* A chunk cannot
  simultaneously be something you're rebuilding and something you're
  testing retention on. **Concrete consequence:** while a chunk is in this
  state it must produce **no due reviews at all** — both `computeTimeline`'s
  review placement and `computeDueReviews` (`lib/maintenance.js`) have to
  skip it. Worth stating explicitly, since "leave the reviews running too"
  is the easy accidental implementation. **Built**: `progress[id].needsRelearning`
  is now a persisted, sticky boolean (set the moment the fail streak hits
  2, carried forward across subsequent calls via `computeLadderAdvance`'s
  `chunkLadderState.needsRelearning` input) — both `computeTimeline`'s Tier
  2 loop and `computeDueReviews` check it first and skip the chunk outright.
- **2. Exit is dual — the normal graduation rule *or* a manual override.**
  No special exit criterion is needed. Stabilizing already graduates on 4
  consecutive full passes and is the **only** stage with no tempo floor
  (`ladderConfig.stabilizing.tempoFloorFraction: null`), so its passes
  count on reps alone regardless of speed — already tempo-agnostic, and
  therefore already compatible with a rebuilding phase that isn't about
  tempo. The manual override on top follows the existing
  automatic-with-a-manual-escape-hatch pattern (`manualConfidence` over
  `computeAutoConfidence` — see
  [Product-Principles.md](Product-Principles.md#always-provide-a-manual-escape-hatch)).
  **Built**: `computeLadderAdvance`'s pass branch clears the flag itself
  when a graduation-out-of-Stabilizing pass fires; `handleClearRelearning`
  (`App.jsx`) is the manual half — a direct field write, the same shape as
  `handleSetManualConfidence`, no snapshot to restore. **Also resets
  `consecutiveStabilizingFails` to 0**, confirmed with the user after the
  fact: without this, the streak that triggered the flag (already at 2)
  survives a manual clear, so the very next fail reads as fail #3 (still
  `>= 2`) and re-flags instantly instead of behaving like an ordinary
  single fail. The automatic exit path needs no equivalent fix — any real
  pass already resets the streak to 0 on its own, so by the time 4 of them
  graduate a chunk out, the streak has long since been at 0 regardless.
- **3. Reuse the `lost` mechanism, but never show the user that word.**
  Functionally this lands a chunk in the same state Pass 6's manual `lost`
  flag already produces (forced to Stabilizing, `nextDueDate` pinned to
  today), so the mechanism is reused (the fail branch pins `nextDueDate` to
  `outcome.asOfDate` at the moment the flag turns on) rather than calling
  `applyRunThroughFlag` itself — reusing that function directly wasn't
  possible without also clobbering `consecutiveStabilizingFails`/
  `practiceBPM`, which it deliberately never touches (see Post-run-through
  logging above), so `computeLadderAdvance`'s own fail branch reproduces
  just the pin-to-today part inline instead. **Label, confirmed with the
  user: "Needs reinforcement"** — history-agnostic, reads correctly whether
  the chunk was once solid and decayed, or never consolidated in the first
  place. Surfaced on the Piece Map: a small icon on the grid cell, plus a
  labeled row with a "Clear, resume review" button in the chunk detail
  modal (`PieceMapTab.jsx`) — the rule-2 manual override control.
- **4. The practice tempo resets.** A rebuilding chunk restarts at a
  genuinely slow tempo rather than keeping its ratcheted `practiceBPM` (two
  fails step it down only 4 BPM in total, nowhere near "start over").
  **Built, now that Pass 9 closed the blocking gap**: resets to
  `getSuggestedStartingBPM(piece, chunk)` (concept 1 of the three-concept
  tempo split above) — the same moment `needsRelearning` turns on, not
  reapplied on later fails while already flagged. `getSuggestedStartingBPM`
  needs the full `piece`/`chunk`, which `lib/ladder.js` doesn't have, so —
  same pattern as `targetBPM` — the caller resolves it: `ChecklistItem.jsx`
  computes it unconditionally (not just on first encounter) and passes it
  through `sessionInput.suggestedStartingBPM` to `handleLogSession`.
- Built in Pass 11. See
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-ladder-three-stages).

**Decision: `needsRelearning` caps displayed confidence the same way the
`rough`/`lost` flags do — `Math.min(score, 20)`, added in the same pass
after a post-implementation review caught the gap, not part of the
original four rules above.**

- **Why:** The rough/lost cap exists specifically so a stale manual
  override can't paper over a flag the learner is actively looking at (see
  Post-run-through logging above). `needsRelearning` reuses the exact same
  underlying ladder state (forced to Stabilizing) that `lost` produces —
  leaving it uncapped would reopen precisely the contradiction that
  earlier decision closed, just reachable by a different route (two
  Stabilizing fails instead of a manual run-through flag) that happened to
  not exist yet when that cap was first built.
- **Value, confirmed with the user:** same 20 as `lost`, not a distinct
  number — functionally the same state, so no reason to invent a third
  tier. Combined with any `flag` cap via `Math.min` of both, so a chunk
  carrying both `flag: 'rough'` and `needsRelearning: true` at once (not
  reachable through the shipped UI today, but not prevented by the data
  model either) shows the stricter of the two rather than one silently
  overriding the other.
- **Verified live, not just unit-tested**: manually forced a chunk into
  `needsRelearning` in the browser, set a manual confidence override of
  90, and confirmed the displayed number stayed at 20 — see the browser
  verification note in [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-short-structured-re-learning-pass-built).

**Decision: the old free-standing "how did it feel" 3-tap effectiveness
input (`EFFECTIVENESS_OPTIONS`) is removed, folded into a single "needs
more work" checkbox that overrides the objective pass/soft-miss/fail
judgment straight to `fail`.**

- **Why:** Matches the lean already recorded in
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#session-outcomes-three-tiers-not-two)
  and the wording of the pass that built this ("...pass/soft-miss/fail,
  with manual override"). The old input overlapped heavily with the new
  objective judgment; keeping both would mean logging asks the same
  question twice in different words.
- **Consequence:** `session.effectiveness` stops being written by new
  sessions — `session.outcome` ('pass'/'soft-miss'/'fail') is the field
  going forward. `computeAutoConfidence` (`confidence.js`) and
  `adaptiveReviewOffsets` (`scheduling.js` — no longer itself called by
  `computeTimeline` as of Pass 5, but still exported and still correct if
  called) both read `outcome` now instead, via a shared `sessionOutcome()`
  helper that falls back to mapping old
  `effectiveness` values for sessions logged before this change (low→fail,
  good→soft-miss, high→pass — chosen to preserve each value's old
  0.6/1/1.4 multiplier effect, not as a claim that "good" truly meant
  "soft-miss"). Nothing recomputes or migrates old sessions in place; they
  keep reading correctly through the fallback instead.

**Decision: ProgressTab's effectiveness-distribution panel is updated in
the same pass, not left stale — renamed "Outcome breakdown," charting
pass/soft-miss/fail instead of low/good/high.**

- **Why:** It reads `session.effectiveness` directly; leaving it
  untouched after the decision above would mean it silently stops
  reflecting anything real for every session logged going forward. Small,
  contained change (`constants.js` gained `SESSION_OUTCOME_META` in place
  of `EFFECTIVENESS_OPTIONS`; `ProgressTab.jsx` swapped the field it reads
  and the labels it shows) — confirmed with the user as worth doing now
  rather than flagging as a gap, given how cheap it was once the fold-in
  decision above was made.

**Decision: same-day multi-session logging is keyed by a precise
timestamp (`session.loggedAt`, epoch ms) — every logged attempt is kept as
its own record, none overwritten by day alone.**

- **Why:** The design notes wanted a semantic Tier-1/due-review/re-attempt
  keying scheme, but classifying which of those a given log action *is*
  is a distinct problem from Tier 1/Tier 2 review *scheduling* (built in
  Pass 5) — scheduling decides what to show as upcoming; this would mean
  tagging what a session *was*, after the fact, which nothing does yet.
  Timestamp keying is buildable now without guessing at that
  classification, and doesn't foreclose adding the semantic scheme later
  (a `loggedAt`-keyed record can still gain a `kind` tag once that exists).
- **Consequence:** `ChecklistItem.jsx` had to change beyond just the
  logging form — its "checked" state used to hide the form entirely once
  a session existed for the day, which would have made a second same-day
  log unreachable through the UI even though the data model now supports
  it. The form now stays visible alongside the "Logged: ..." summary, and
  the mark-done icon becomes an "undo most recent" control rather than a
  toggle. Discovered by testing in-browser, not anticipated when scoping
  the pass — worth remembering that a data-layer fix doesn't automatically
  mean the UI path to exercise it exists.
- **Known limitation, not addressed here:** undoing a session
  (`handleUnlogSession`) removes the record but does not roll back the
  ladder state (`stage`/`practiceBPM`/etc.) that session's outcome already
  advanced — same "no undo history" spirit as BPM zones and difficulty
  reassessment (see Data-Model.md's known simplifications). **Now scoped as
  a defect rather than an accepted limitation — see the next entry.**

**Decision (built, Pass 10): session undo should fully reverse the
ladder, via a per-session snapshot — and until it does, the UI must stop
implying that it already has.**

Raised by the user, whose framing is the point: the checkbox reads as
"this didn't happen," so a partial undo is a UI honesty problem as much as
a data one.

- **Why this is a defect, not a limitation:** undo predates the ladder.
  When a session was only a record, deleting the record *was* a complete
  undo. The ladder later gave sessions lasting consequences —
  `stage`, `consecutivePasses`, `consecutiveStabilizingFails`,
  `practiceBPM`, `nextDueDate` — and undo was never revisited. The
  behaviour was carried forward as "no undo history," alongside BPM zones
  and difficulty reassessment, but it isn't really the same thing: those
  never claimed to reverse anything.
- **User-visible harm:** the two "how good is this chunk" scores fall out
  of sync — `computeConfidence` reads sessions and drops, while
  `computeProgressTier` reads `stage` and stays high
  ([Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them)).
  Worse, a mis-logged pass that pushed `nextDueDate` weeks out keeps that
  date after the undo, so the chunk silently leaves the review rotation
  while its history says it was never practised. On a Holding chunk that
  can be the difference between a 14-day and a ~70-day gap.
- **Approach:** snapshot the pre-session ladder state and store it **on the
  session record itself** (not on the chunk entry), so multiple sessions in
  one day each carry their own "before" picture and undo simply pops the
  last one. Six small fields; storage cost is negligible. This is the same
  snapshot-and-restore pattern `flagSnapshot` already uses successfully for
  rough/lost flags in `handleSetFlag` (`App.jsx`) — proven in the same
  file, just never extended to session logging.
- **The genuinely hard corner, and the scope that avoids it:** restoring a
  snapshot rewinds to a moment in time, so undoing a *non-latest* session
  would silently erase every later session's effects too — inherent to any
  forward-moving state machine, not a flaw here. Full generality needs
  replaying everything after the undone point, which is impossible today:
  manual actions (`applyRunThroughFlag` for rough/lost, `handleUpdateBPM`)
  also move the ladder and are not recorded as replayable events. **Scope
  the fix to the most recent session only** — which covers the real case
  ("I just mistyped that") — and leave older sessions on today's partial
  behaviour, stated plainly in the UI.
- **Do the honest label regardless.** Even before the data work, the undo
  control should not imply the schedule rewinds. That half is cheap,
  independent, and worth having on its own.
- **Migration:** sessions logged before this exists carry no snapshot.
  Undo on those must fall back to current behaviour rather than guess at a
  reconstruction — the same "don't guess, say so" rule applied to
  `flagSnapshot`'s malformed-shape guard.
- **Related:** pairs naturally with the starting-BPM open question, since
  both are ladder-entry concerns.
- **Built as designed above, Pass 10 — implementation notes:** the field is
  named `session.ladderSnapshot` (see [Data-Model.md](Data-Model.md#the-piece-object)).
  "Most recent session only" is checked against the chunk's *entire*
  `sessions` array (`lastIdx === sessions.length - 1`), not just the
  sessions logged on the `day` being undone — a session for an earlier
  plan-day logged after a later plan-day's session (e.g. working ahead,
  then going back to log something missed) is correctly treated as
  non-latest and falls back, exactly per the scoping above. The honest-UI
  half lives in `ChecklistItem.jsx`: it recomputes the same
  latest-session-plus-valid-snapshot check the handler will use and shows
  distinct copy ("Undo most recent log" vs. "Remove most recent log," with
  matching tooltips) *before* the click, not just distinct behavior after
  it.
- **Follow-up fix (found in review, same pass): a full undo also clears a
  rough/lost flag applied on top of the undone session.** Without this, a
  session could be flagged rough/lost, then undone — reverting the ladder
  state but leaving the flag standing on top of a ladder state that no
  longer existed, and leaving `flagSnapshot` pointing at a restore point
  (the post-session, pre-flag state) that was itself now invalid. Fixed by
  reusing an existing invariant rather than inventing a new check:
  `handleLogSession` already unconditionally clears `flagSnapshot` on
  every real session log, so `flagSnapshot` still being present at
  full-undo time *proves* the flag was applied after this session with
  nothing logged in between — safe to clear both `flag` and
  `flagSnapshot` in that case. A flag with no `flagSnapshot` (predates
  this session, or survived a later real log — the same "genuine progress
  can't be discarded by the flag cycle" rule `handleLogSession` already
  enforces) is left untouched, same as before this fix.

**Decision: ladder stage/consecutivePasses do not feed into
`computeAutoConfidence` — confidence and the ladder stay two independent
signals, at least for now.**

- **Why:** Confirmed with the user, matching this pass's own stated
  recommendation. Folding stage into confidence would mean guessing at a
  weighting before Stage 3 ("learned") is actually defined — premature,
  and avoidable by just not doing it yet. Keeps `computeAutoConfidence`
  and `computeLadderAdvance` fully independent: one reads `session.outcome`
  history for its own purposes, the other is driven by the same outcomes
  through `handleLogSession`, but neither reads the other's derived state.
- **Revisit when:** Stage 3 ("learned") is actually implemented — see
  [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them).

**Decision: the post-run-through rough/lost flag (Pass 6) merges into and
replaces the existing `progress[id].weakSpot` boolean, rather than living
alongside it as a separate field.**

- **Why:** Flagged as this pass's one blocking question — resolved with
  the user before implementation started, not silently picked during it.
  `weakSpot`'s only two consumers (`computeRevivalPlan`'s weak-spots-first
  sort in `lib/revival.js`, and `RevivalTab`'s flagged-chunks list/count)
  both already treated it as a plain boolean — "flagged or not" — with no
  code anywhere distinguishing degrees of flagged-ness. Widening that same
  field to a tri-state `undefined | 'rough' | 'lost'` and updating both
  call sites to check "is anything set" instead of "is it `true`" is a
  one-line change at each site, not a redesign — versus keeping two
  separate manual "this chunk needs attention" flags per chunk, which
  would mean Revival's reassessment modal and the Piece Map's run-through
  flag independently claiming to mean roughly the same thing.
- **Consequence:** `progress[id].weakSpot` no longer exists;
  `progress[id].flag` is the single field. Revival's sequential
  reassessment modal now sets the same field the Piece Map's flag cycle
  does (same control, `PieceMapTab`'s "Run-through flag" button, reused
  as-is rather than duplicated) instead of a dedicated weak-spot toggle.
  `computeRevivalPlan`'s prioritization is unchanged in effect (flagged
  chunks first, then lowest confidence) — rough and lost are treated alike
  for that ordering, not a three-tier sort, per the same "no behavioral
  redesign" reasoning above.
- See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging)
  and [Data-Model.md](Data-Model.md#the-piece-object).

**Decision: an already-saved piece with the old `weakSpot: true` reads
that forward as `flag: 'rough'` on migration, rather than the field
silently going unread.**

- **Why:** Found in a post-ship diagnostic, not anticipated when the merge
  decision above was made. The merge only changed which field *new* code
  reads; it didn't address data saved *before* the merge shipped.
  `weakSpot: true` on an old piece isn't deleted by that change, but
  nothing reads it anymore either — a silent, no-error loss of visibility
  (the flag icon, Revival's flagged list, `computeRevivalPlan`'s
  prioritization all stop showing it) rather than a crash, which is why it
  wasn't caught by build or tests. 'rough' rather than 'lost' because the
  old field only ever meant "needs attention," carrying no severity signal
  to map onto lost's stronger "demote to the floor" meaning.
- **Consequence:** `backfillProgressLadderState` (`lib/storage.js`)
  converts on load — covers a regular app load, a brand-new import, and a
  merged import alike, since all three funnel through
  `validateAndMigratePiece`. An already-set `flag` always wins over a
  leftover `weakSpot`, so this can't overwrite a flag set after Pass 6.
  `weakSpot` is deleted once converted, not left sitting unread — this
  codebase's general lean against keeping dead fields around (CLAUDE.md).
- See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging).

**Decision: clearing a rough/lost flag reverts the ladder schedule change
the flag caused, not just the flag value itself.**

- **Why:** Found in the same diagnostic. The original implementation
  demoted `stage`/`nextDueDate` on flagging but never reversed it on
  clearing — "untouched" is documented to mean "held fine"
  (Repertoire-Lifecycle.md), but a chunk cycled through rough and back
  stayed permanently demoted, contradicting that. User confirmed the
  fix direction directly: clearing should revert the chunk's schedule to
  what it would be without the flag.
- **Consequence:** `progress[id].flagSnapshot` (see
  [Data-Model.md](Data-Model.md#the-piece-object)) captures
  `{ stage, consecutivePasses, nextDueDate }` once, on the untouched→rough
  transition only — not re-captured on rough→lost, so it always holds the
  state from before *any* flag in the cycle. Restored and deleted when the
  flag clears. **Known edge case, deliberately handled conservatively:**
  if a real session gets logged while flagged, `handleLogSession` deletes
  the snapshot instead of letting it linger — a genuinely-earned ladder
  advance must never be silently discarded by a later "never mind" on the
  flag. In that case, clearing the flag leaves `stage`/`nextDueDate`
  wherever the flag's demotion last set them rather than reverting past
  the real progress; there's no attempt to reconstruct what the schedule
  "should" be by replaying history.
- See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging).

**Decision: `computeProgressTier` (the Overview "Practice progress" bar)
buckets a chunk by its spaced-repetition ladder `stage`, not its
most-recently-logged session's clean-rep count.**

- **Why:** Found in the same diagnostic. The rep-count version was
  entirely independent of the new rough/lost flag — a chunk with strong
  practice history could get flagged "lost" (capping its confidence low
  everywhere else) and still show as "Mastered" in this one bar, the
  exact "visible contradiction" [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging)
  explicitly rules out, just via a display path Pass 6's own verification
  checklist hadn't named. Confirmed with the user: use `stage` rather
  than `computeConfidence` for this specific bar, since the ladder is the
  more meaningful long-term-retention signal for a bar that's always
  meant "how much of this is really learned," where confidence's
  recency-weighted, session-to-session read was always a coarser proxy
  for that same question.
- **Known landmine, confirmed acceptable rather than blocking:** a chunk
  with real practice history from before the ladder existed migrates in
  with `stage: null` (`backfillProgressLadderState`,
  [Data-Model.md](Data-Model.md#known-simplifications-worth-knowing-about) — the same reason
  Tier 1 review scheduling has an equivalent guard,
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#introduction-window-review-scheduling-tier-1--tier-2)).
  Such a chunk reads as "Learned" (the lowest touched tier) rather than
  "Untouched" or "Mastered" until it's logged again and picks up a real
  stage. User confirmed this isn't worth guarding further given how
  little existing user data there is to be affected by it — noted here
  rather than silently accepted, in case that changes once real usage
  exists.
- **Consequence:** `PROGRESS_TIER_META`'s four labels are unchanged;
  only what feeds the bucketing changed. `PartSwitcher`'s untouched-measure
  count (the only other caller) is unaffected, since it only ever checked
  the `untouched` bucket, whose own condition (`sessions.length === 0`)
  didn't change.
- See [Algorithms.md](Algorithms.md#confidence) and
  [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them).

**Decision: two silent-failure risks caught in self-review get a
`console.warn` and a safe fallback, not a silent misclassification.**

- **Why:** A skeptical self-review (requested explicitly, before
  committing) flagged that `computeProgressTier`'s stage bucketing
  treated any unrecognized `stage` value the same as a legitimate one —
  wrong data would silently land in "Learned" with no trace. Separately,
  `handleSetFlag`'s `flagSnapshot` restore trusted the snapshot's shape
  unconditionally — a future write path producing a differently-shaped
  snapshot would silently write `undefined` into a chunk's `stage`/
  `nextDueDate` rather than fail visibly. Neither was reachable through
  today's UI, but both were real gaps a future change could hit.
- **Consequence:** `computeProgressTier` (`lib/confidence.js`) now imports
  the same `STAGES` list `lib/ladder.js` already used internally
  (exported for this reuse) and warns if `stage` isn't `null` or one of
  the three known values, before falling back to "learned" exactly as
  before. `handleSetFlag` (`App.jsx`) now checks the snapshot has all
  three expected fields before trusting it; on a malformed snapshot it
  warns and skips the restore entirely, leaving `stage`/`nextDueDate`
  wherever the flag's last demotion set them rather than overwriting them
  with `undefined`. Both keep this codebase's existing "never crash on
  bad data" convention (e.g. `lib/ladder.js`'s own defensive fallback to
  `'stabilizing'`) — the fix is closing the *silent* part, not
  introducing a throw.
- See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging).

**Decision (built — Pass 8): the live "what's due beyond the plan"
maintenance query surfaces in both Master Agenda and the per-piece Today
tab, via one function shared by both, not a new tab or Master Agenda
alone.**

- **Why:** [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#explicitly-not-designedbuilt-here)
  left this genuinely undecided even after Pass 7 shipped — which UI
  surface(s) show due-maintenance reviews changes how big this pass is and
  which files it touches, so it wasn't safe to guess going in. Scoped with
  the user before starting implementation: a new dedicated tab would
  duplicate Master Agenda's existing cross-piece daily view; Master Agenda
  alone would leave the per-piece Today tab dead-ending at "Day N of N"
  forever for a piece past its plan, with no way to see what's actually
  due for that one piece.
- **Consequence:** one new pure function, `computeDueReviews(piece,
  chunkSet, asOfDate)` (`src/lib/maintenance.js`), reads
  `progress[id].nextDueDate` — already a real calendar date, not a
  plan-day int (see the `ChunkProgress` entry, Data-Model.md) — directly
  against `asOfDate`, entirely independent of `timeline.days[]` /
  `computeTimeline`. Both surfaces call the *same* function rather than
  Master Agenda getting its own lightweight summary query — confirmed with
  the user: one source of truth, Master Agenda just renders less of the
  same result than Today tab does. `TodayTab.jsx` gained a second render
  branch for the past-plan case (prev/next day nav disabled in that mode —
  there's no bounded plan grid left to page through; "View all" still
  reaches the original plan); `MasterAgendaTab.jsx`'s "skip if `dayNumber >
  timeline.days.length`" guard became a call into this function instead of
  a skip. Due items log through the same `ChecklistItem` the bounded plan
  uses, keyed to the elapsed day number, so there's one
  logging/undo/ladder-advance path rather than two.
- **Suppression rules, confirmed rather than assumed:** a paused or
  archived piece never surfaces due-maintenance items — consistent with
  pause/archive already meaning "off my daily plate" for schedule pressure
  generally ([Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#pause--archive-built)),
  not a special case invented for this pass. A piece with an active
  revival (`piece.revival.startedAt` set) also suppresses ordinary
  due-maintenance items, since revival is already "something's wrong,
  working through it" mode and showing routine maintenance items alongside
  it would compete for attention with no clear priority between them.
- **Scoped out:** any forward-looking window (due-in-N-days) — strictly
  "due as of today," matching what [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built)
  actually asks for; nothing in the design calls for a maintenance
  calendar view.
- **Built in Pass 8**, essentially as scoped above. This entry was
  originally recorded ahead of implementation (same as the original ladder
  design was recorded before Pass 1) and has since been reconciled against
  what actually shipped; the one place the scoping was wrong is the
  next decision below.
- See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#explicitly-not-designedbuilt-here)
  and [Algorithms.md](Algorithms.md#whats-due--the-live-maintenance-query).

**Decision (Pass 8): "has this piece run past its plan?" is answered by an
unclamped elapsed-day derivation in each surface, not by `getCurrentDay`
— which structurally cannot answer it.**

- **Why:** the scoping above (and the pass description written from it)
  assumed the past-plan case could be detected as "`currentDay` exceeds
  `timeline.days.length`". That state **cannot occur**: `getCurrentDay`
  (`lib/utils.js`) `clamp`s to `[1, totalDays]`, so a 10-day plan that
  started three months ago still reports day 10. Detection therefore has
  to come from elapsed calendar days since `piece.startDate`, compared
  against `timeline.days.length`, without the clamp.
- **Consequence — this fixed a latent bug nobody had filed.** Because of
  the clamp, Master Agenda's pre-existing `dayNumber >
  timeline.days.length` guard *never fired for today*: a piece past its
  plan silently re-rendered its last scheduled day, every day,
  indefinitely (in testing, a stale "Full run-through of the piece" as
  today's task). Correcting the detection removed that as a side effect,
  so Pass 8 is a bug fix as well as a feature.
- **Resolved (follow-up commit):** Pass 8 shipped this derivation inline in
  both `TodayTab.jsx` and `MasterAgendaTab.jsx`, with the two copies
  differing slightly (Master Agenda floored at 1 for a future `startDate`,
  TodayTab didn't) — flagged rather than folded in, since `lib/utils.js`
  was outside the pass's stated scope. It's since been extracted to
  `elapsedDay(piece)` in `lib/utils.js`, and **`getCurrentDay` is now
  derived from it** (`clamp(elapsedDay(piece), 1, totalDays)`) rather than
  repeating the same date arithmetic a third time — so the clamped and
  unclamped forms can't drift. Behaviour verified unchanged on both
  surfaces, in-plan and past-plan. The counting itself has since been fixed
  too — see the DST decision immediately below.
- **Related, unchanged:** `ScheduleBanner` still runs off the clamped
  `currentDay`, so a piece past its plan can show "N chunks behind
  schedule" above its maintenance due list. Pre-existing, not a Pass 8
  regression, and arguably wrong next to a completed plan given the
  "a late review is slack, never a failure" rule — but out of scope.

**Decision (built — Pass 66): `computeDueReviews` runs unconditionally at
both call sites, not just once a piece is past its whole bounded plan —
closing the gap where a review overdue *inside* an active plan had no live
surface until the plan ran out.**

- **Why:** a chunk's `nextDueDate` is a real calendar date (the Pass 8
  decision above), and `computeTimeline` places each review on exactly one
  plan day at generation time. If that placement day passed without the review being
  logged, the review was stuck: `computeDueReviews` — the function built
  specifically to answer "what's due" independent of the bounded plan —
  only ever *ran* once the whole plan had run out (`TodayTab`'s `pastPlan`
  gate, `MasterAgendaTab`'s equivalent `dayNumber > timeline.days.length`
  branch). A piece with 50 days left in a 60-day plan and one review 9 days
  overdue had no way to see or log it from "today" at all — only by paging
  day-nav back to the exact day it was originally placed on.
- **Two ways to close it, resolved before starting:** (a) drop the
  `pastPlan`/past-plan gate on the existing call and merge its result into
  the current day's own `reviewChunkIds`; or (b) teach `computeTimeline`
  itself to roll a past-due review forward onto today. (b) was rejected:
  it would give `computeTimeline` a `currentDay`/"now" input it has never
  needed, complicating its signature and meaning `chunkSet`/`timeline`'s
  existing memoization (a pure derivation off `piece` alone — see
  `CLAUDE.md`) would need to key on the current day too. It also wouldn't
  cover the already-past-plan case on its own — `computeDueReviews` would
  still be needed there regardless — so (b) likely builds two mechanisms
  for one problem. (a) reuses a function that's already correct and
  already tested, and touches nothing about `computeTimeline`'s contract.
- **Consequence:** `mergeLiveDueReviews(day, dueItems)`
  (`lib/maintenance.js`) folds `computeDueReviews`'s result into a plan
  day's own `reviewChunkIds`, filtering out any id already present so a
  review due *exactly* today (already placed there by `computeTimeline`)
  doesn't render twice. Both `TodayTab`'s day-view checklist and
  `MasterAgendaTab`'s per-piece review chip row call it, scoped to real
  "today" only — day-nav browsing a different day, or Master Agenda's date
  picker on a non-today date, still shows that day's plan as originally
  scheduled, since due-ness is "as of today" only (the Pass 8 decision
  above's "scoped out" note is unchanged by this pass). `minutes`/`totalTime`
  deliberately isn't merged: a plan day costs a review at a flat 3 minutes
  (`computeTimeline`'s `minutesFor`) while `computeDueReviews` costs one at
  `chunk.effort * EFFORT_TO_MIN` — genuinely two different estimates, and
  folding them together would mix rather than reconcile them. Flagged, not
  resolved: which of the two should govern if this is ever reconciled is
  an open question.
- **Untouched by this pass:** the review's original, now-past placement
  day still reads "behind" via `classifyDayCompletion` exactly as before —
  that's accurate history, not the bug this pass fixes. `computeScheduleStatus`'s
  "never counts a review as missed" policy (no-penalty design, see the
  Pass 5 decision above) is also untouched — this pass is about
  visibility, not about making a late review count against the schedule.
  Interleaved mode's eligible-item list (`TodayTab`'s `interleaveItems`)
  and the Reassess panel's `todaysRanges` still read the plan day's
  *original*, unmerged `reviewChunkIds` — a newly-surfaced live-due item
  is loggable from the day checklist but doesn't yet appear in either of
  those; flagged as a possible follow-up, not decided. **Update, Pass
  69's same-session follow-up (see the Interleaved-mode decision
  below):** `interleaveItems` no longer reads any day's `reviewChunkIds`
  at all, merged or not — it's now a piece-wide filter over live ladder
  `stage`, which appears to close this half of the gap as a side effect
  (reasoned through, not separately reproduced against this exact
  scenario). `todaysRanges` is untouched and still has the gap described
  here.
- See [Algorithms.md](Algorithms.md#whats-due--the-live-maintenance-query).

**Same-session follow-up, per direct request: a review is now priced by
difficulty everywhere, not just in `computeDueReviews` — closing the exact
`minutes`/`totalTime` disagreement flagged above, and correcting a
day-count risk in `scheduleMode: "minutes"` planning that the disagreement
had been masking.**

- **Why:** underestimating how long a hard chunk's review actually takes
  isn't just a cosmetic display gap — for a `scheduleMode: "minutes"`
  piece, the day-count estimator (`computeDaysNeededForMinutesPerDay`) folds
  an assumed review cost into how many days it decides the plan needs. If
  that assumption runs low specifically for the hardest chunks, the
  estimator can under-provision days for exactly the material most likely
  to need real review time — a plan that looks like it fits the stated
  daily budget on paper but doesn't once review load actually lands.
- **Consequence:** `computeTimeline`'s `minutesFor` (`lib/scheduling.js`)
  now prices `reviewChunkIds` with the identical formula it already used
  for `newChunkIds`/`specialChunkIds` — `chunk.effort * EFFORT_TO_MIN` —
  replacing a flat 3-minutes-per-touch figure that ignored the chunk's own
  difficulty. `computeDaysNeededForMinutesPerDay` gets the matching fix:
  each chunk's review-padding term changes from a flat, difficulty-blind
  constant (`(2 * 3) / EFFORT_TO_MIN`, added once per item) to
  `c.effort * REVIEW_TOUCHES_PER_ITEM` (`REVIEW_TOUCHES_PER_ITEM = 2`,
  unchanged — only what each touch costs changed, not how many touches are
  assumed). `mergeLiveDueReviews` (the Pass 66 decision immediately above)
  now folds a merged item's `minutes` into `day.minutes` too, since the two
  sides no longer disagree.
- **Consequence for existing tests, verified as expected rather than a
  regression:** two pre-existing tests in `test/scheduling.test.mjs` had
  their expected numeric outputs change. A Tier 2 same-day-review-pileup
  smoothing test previously left exactly one of three same-day reviews
  behind (three flat-3-minute reviews, 9 minutes total, wasn't enough of an
  overload to relocate all of them); with accurate per-chunk pricing the
  same pileup is 30 minutes, clearing the smoothing pass's relocation
  threshold for all three. A `computeDaysNeededForMinutesPerDay` padding
  test's expected day count rose from 14 back to 28 for its fixture — the
  14 was itself computed on top of the same under-costed assumption being
  fixed here, so once review cost is corrected, the true padding this
  fixture needs is legitimately higher; both tests' comments were rewritten
  with the exact math rather than just the new numbers, and both were
  confirmed to fail back to their old values when the fix was temporarily
  reverted.
- **Untouched:** `REVIEW_TOUCHES_PER_ITEM`'s value (2, a deliberately rough
  stand-in for "the first couple of ladder touches a chunk will likely
  pick up") — this fix changed what each touch costs, not how many touches
  are assumed. The `+6`-minute move-worth-it threshold in Tier 2's
  smoothing pass (`lib/scheduling.js`) is also untouched — a general
  anti-churn margin, not itself derived from the per-review cost figure,
  so it wasn't in scope for this fix even though its practical effect
  shifted as a result of reviews now costing more on heavy-pileup days.

**Same-session follow-up, found in a critical self-review before
committing (not part of the original request): `mergeLiveDueReviews`
skips consolidation days entirely, closing a silent minutes-inflation gap
the merge itself introduced.**

- **Why:** neither `TodayTab`'s `ConsolidationPanel` nor
  `MasterAgendaTab`'s card renders `reviewChunkIds` or `minutes` for a
  consolidation ("full run-through") day — it's just "play through the
  whole piece," by design, unrelated to this pass. Before this guard, a
  transition or combo with an overdue live-due review landing on a piece's
  consolidation day would still get merged in, silently adding its minutes
  to `day.minutes` — and therefore Master Agenda's total-planned figure —
  with no line item anywhere on screen accounting for the extra time. Not
  a hypothetical: reproduced live (a 60-day piece whose consolidation day
  landed on "today," with an overdue transition review) — the total read
  higher than `minutesPerDay` with nothing on the card explaining why,
  before the fix; confirmed reading back to exactly `minutesPerDay` after
  it.
- **Consequence:** `mergeLiveDueReviews(day, dueItems)` now returns `day`
  unchanged, untouched, when `day.type === "consolidation"` — before doing
  anything else. The overdue item isn't lost: it still surfaces normally
  on any other day, or once the piece is past its whole plan (the
  unrelated `pastPlan`/`DueReviewPanel` path, which never reads a `day`
  object at all). This only stops it from being double-counted into a day
  that was never going to itemize it either way.
- **Consequence for tests:** one new regression test in
  `test/maintenance.test.mjs` asserts `mergeLiveDueReviews` returns the
  *exact same object* (not just an equal one) for a consolidation day fed
  a genuinely overdue item — confirming no merge is attempted at all,
  not just that the visible result happens to look unchanged.

**Decision: day counting goes through `daysBetweenInclusive` everywhere —
fixing a DST undercount that made due reviews permanently invisible for
pieces started before the spring transition.**

- **The bug:** `elapsedDay`/`getCurrentDay` (`lib/utils.js`) floored the
  millisecond gap between two *local* midnights. A spring-forward day is 23
  hours, so the interval is `n × 24 − 1` and the floor lands a day short.
  Not a changeover-day glitch — it held for the whole ~8 months between the
  March and November transitions.
- **Why it mattered more than an off-by-one label:** `computeTimeline`
  converts a chunk's `nextDueDate` to a plan day with `daysBetweenInclusive`
  (`Math.round`, `scheduling.js`), so the app was running *two different
  day-numbering conventions at once*. For a piece started before the spring
  transition they disagreed by one — and since both advance together each
  day, a review genuinely due today was placed permanently one day ahead
  and **never became visible**. Reproduced before the fix (`America/Denver`,
  2026-08-11, piece started 2026-02-01): the app read "Day 191 of 250 —
  Nothing scheduled" while the review due *that day* sat on day 192.
- **The fix:** `elapsedDay` now calls `daysBetweenInclusive` instead of
  doing its own arithmetic, so one counting function backs both "what day
  is it" and "what plan day is this date". `getCurrentDay` stays derived
  from `elapsedDay`. Verified after: the same piece reads day 192 and the
  due review appears today; pieces started after the transition are
  unaffected and render byte-identically.
- **Stored day numbers were deliberately not migrated.** `doneDays` and
  `sessions[].day` hold plan-day ints recorded under the old counting, so
  for affected pieces they now sit one behind. Checked each consumer:
  `computeScheduleStatus` tests `doneDays.length > 0`, not day equality, so
  behind-schedule detection is unaffected; `computeAutoConfidence`'s
  recency term reads one day staler, which is negligible; the only visible
  artifact is that a session logged *today, before the fix landed* loses
  its checkmark. Rewriting historical session data to chase that was judged
  the riskier option — sessions already carry an authoritative `loggedDate`,
  and `day` is a convenience key.
- **Found** while verifying the `elapsedDay` extraction above, not by a
  user report; logged as an open question first, then fixed as its own pass
  rather than folded into unrelated work. See
  [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan).

**Decision (Pass 14): a repeat soft-miss only escalates to a real fail when
both the current and the previous shortfall were reps-driven — a tempo-only
shortfall (required reps hit, just under `practiceBPM`) can never be the
fail trigger, in either session of the pair, no matter how many times it
repeats.**

- **The bug:** `classifySessionOutcome`'s escalation rule
  (`previousOutcome === "soft-miss" → "fail"`) read only the previous
  session's *outcome label*, not *why* it was a soft-miss. A soft-miss can
  come from two different signals — insufficient clean reps, or full reps
  but under tempo — and the rule treated them identically. A learner who
  hit every required rep, twice in a row, but logged a couple BPM under a
  `practiceBPM` that was already stepping down in their favor (soft-miss
  steps it down by 2) got auto-classified `"fail"` on the second session —
  a real stage demotion, and after two such fails while in Stabilizing,
  `needsRelearning` fires and resets `practiceBPM` back to the suggested
  starting tempo. Nothing about their playing regressed; they were
  penalized for a tempo technicality the ladder was already correcting
  for on its own.
- **Options considered, presented to the user before writing any code:**
  1. Raise the repeat threshold from 2 to a tunable N before escalating.
     Simplest patch, but doesn't remove the false-fail case — just delays
     it, and adds another hand-picked constant to the pile in
     [Research.md](Research.md).
  2. **(Chosen)** Only let a reps-driven repeat escalate to fail; a
     tempo-only shortfall never can, however many times it repeats.
  3. Remove BPM from the pass/fail gate entirely — "pass" becomes
     reps-only, and tempo only paces how `practiceBPM` steps. The most
     thorough fix to the underlying philosophy, but the widest blast
     radius: it would have required changing `computeLadderAdvance`'s pass
     branch (which currently always steps `practiceBPM` up on a pass), and
     would change what counts as `effectiveness: "high"`, what can
     graduate a stage, and what `revival.js`'s combo-escalation can ever
     see as a fail from tempo alone (`sessionOutcome(s) === "fail"`,
     `computeComboEscalations`).
- **Why option 2:** it fully eliminates the false-fail case (not just
  delays it, unlike option 1) while keeping the change contained to
  `classifySessionOutcome` and its one caller (`ChecklistItem.jsx`) — it
  doesn't touch what "pass" means, what graduates a stage, or what revival
  can see, unlike option 3. It also preserves the original rule's intent:
  genuine stagnation (reps not coming together, session after session)
  should still surface as a real fail; it just no longer conflates that
  with a learner who is solidly meeting reps and only needs a little more
  time on tempo.
- **The fix:** `classifySessionOutcome` (`src/lib/confidence.js`) gained a
  `previousCleanReps` parameter. Escalation now requires
  `cleanReps < requiredReps` on **both** the current session and the
  previous one (`previousCleanReps < requiredReps`) — checking only the
  previous session's reps would have let an asymmetric case slip through:
  a reps-solid-but-slow session right after a genuinely bad one would
  still have wrongly escalated if the check only looked backward. No
  schema change was needed — `previousCleanReps` is read off the previous
  session's already-stored `cleanReps`, mirroring how `ladderSnapshot`
  already exposes the previous `practiceBPM`. `ChecklistItem.jsx` passes
  it through from `priorSessions[priorSessions.length - 1]`. `ladder.js`
  needed no change — it only ever consumed the returned outcome label, and
  that label's meaning (pass/soft-miss/fail) didn't change, only *when*
  "fail" gets assigned did.
- **Known limitation, reviewed and accepted — not a defect to fix:**
  `previousCleanReps` is compared against the `requiredReps` in force
  *now*, not the one that applied when that earlier session was actually
  logged. So reassessing a chunk's difficulty between two sessions makes
  the look-back judge the earlier session by the newer standard. Confirmed
  acceptable with the user: a difficulty reassessment realistically happens
  either within the first couple of encounters with a chunk or later once
  tempo has risen substantially, and in both cases what matters is that the
  chunk is *eventually* judged by the appropriate standard — which it is,
  from the reassessment onward. Recording the per-session standard would
  mean a new persisted field on every session record plus a backfill rule
  for all existing history; deliberately not built. The direction of the
  error is safe regardless: the Pass 14 rule escalates on a strict subset
  of what the pre-Pass-14 rule escalated on, so it can never produce a
  `"fail"` the old code wouldn't have produced too.
- Verified with new unit tests in `test/confidence.test.mjs`, including a
  direct reproduction of the original false-fail scenario and the
  asymmetric-repeat cases above. See
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#session-outcomes-three-tiers-not-two).

**Decision (Pass 14): `currentBPM` joins `ladderSnapshot` and is reverted by
session undo — the contained patch, not the larger "remove the field and
derive it from `sessions`" rewrite.**

- **The bug (previously logged as an open question, now closed):**
  `currentBPM` (the tempo last actually *played*, distinct from the
  ladder's `practiceBPM`) wasn't one of the six fields Pass 10's
  `ladderSnapshot` captured — "six small fields" was a deliberate scope
  call then, not an oversight. The consequence: after undoing a chunk's
  only session, `stage`/`practiceBPM`/`sessions` all correctly read as
  untouched, but `currentBPM` still held the undone session's value, and
  `computeAutoConfidence` reads it directly — so a fully-reverted chunk
  could still show a nonzero confidence score off a tempo no remaining
  session justified.
- **Two routes were possible, and the user picked the contained one:** add
  `currentBPM` to the snapshot (done), versus deleting the stored field
  entirely and deriving it from `sessions` (last session's `bpm`, or
  absent). The second is cleaner in principle — it removes this whole
  class of bug rather than patching one instance — but it touches every
  consumer of `currentBPM` (`computeAutoConfidence`, Progress's tempo-trend
  sparkline, the import merge's field-level recency rules) and wants its
  own pass with its own verification. Still available as a future
  simplification; nothing here forecloses it.
- **Backward compatibility was the real trap, and is the reason this
  wasn't a two-line change.** `handleUnlogSession` gates the full restore
  behind an `isValidSnapshot` check that requires specific keys to be
  present. Adding `currentBPM` to that check would have made *every
  already-saved session* fail validation at once, silently downgrading all
  existing logged sessions to record-only removal — a real regression on
  live data, in the exact code path that exists to protect it. Instead
  `currentBPM` follows `needsRelearning`'s established precedent: restored
  when present, deliberately *not* part of the validity check.
- **Unlike `needsRelearning`, there's no correct constant to fall back
  to.** An older snapshot restores `needsRelearning` as `false` because
  `false` was true of every such snapshot (the flag didn't exist yet to be
  set). No equivalent exists for a tempo — an older snapshot simply never
  recorded it. Reconstructing it from the remaining sessions was rejected
  as a guess: `currentBPM` can also be set by hand through
  `handleUpdateBPM`, so the last remaining session's `bpm` isn't reliably
  what the field held. A snapshot missing the key therefore leaves
  `currentBPM` untouched — exactly the pre-Pass-14 behavior, no better and
  no worse — consistent with the same "does not guess or reconstruct" rule
  the non-latest-session fallback already follows.
- Verified with new tests in `test/session-undo.test.mjs`: undoing a
  chunk's only session clears `currentBPM`, undoing the latest of several
  restores the previous session's tempo, and a regression test proves an
  older snapshot without the key still restores the six original fields
  instead of failing validation.

**Decision (Pass 26): task-card clarity is display/confirmation-only —
state the requirement up front, confirm before an under-logged attempt
saves silently, and rename the "soft-miss"/"fail" display labels. No
change to `classifySessionOutcome` or `computeLadderAdvance` — Pass 14's
classification stands exactly as shipped.**

- **Requirement line and confirm-before-save:** implemented as scoped, no
  open questions. See the build note in
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#session-outcomes-three-tiers-not-two)
  for the exact mechanics and the deliberate exclusions (zero-rep attempts,
  attempts already meeting the requirement, and attempts where
  `manualFail` is already checked all skip the confirm step).
- **The label renames were an explicit user decision, not a guess** — the
  request that scoped this pass named the requirement ("rename soft-miss")
  but cut off before naming a replacement, so implementation paused and
  presented options rather than picking one:
  - `"soft-miss"` → **"Partial pass"**, chosen from
    {"Partial pass", "Not yet", "Close, not yet"} — picked for reading as a
    plain, literal statement of what happened (matching "Full pass"/"Real
    fail" as one consistent naming pattern) rather than an editorialized
    one.
  - `"fail"` → **"Needs rework"** (was "Real fail") — raised mid-pass, not
    originally in scope: the user's first suggestion for this label
    ("try again next time at a slower tempo") was checked against what a
    real fail actually does and found to describe only the tempo pullback,
    not that a fail *also* demotes the chunk a stage on the ladder (and,
    on a second consecutive fail while already in Stabilizing, resets
    `practiceBPM` outright via `needsRelearning`) — exactly the kind of
    "chunk doesn't progress without the learner knowing why" gap this pass
    exists to catch. Re-presented as {"Step back", "Needs rework", keep
    "Real fail"}; "Needs rework" chosen. It doesn't spell out the stage
    demotion any more literally than "Real fail" did, but was confirmed
    acceptable — seeing the chunk again soon isn't a surprise once it
    reads as needing rework.
  - Both are display-label-only changes. The internal outcome values
    stay `"soft-miss"`/`"fail"` everywhere in code (`classifySessionOutcome`'s
    return value, `computeLadderAdvance`'s branches, `session.outcome`
    persisted on every session record) — renaming those would be a
    classification-adjacent change, explicitly deferred, and unnecessary
    besides: `SESSION_OUTCOME_META` (`src/lib/constants.js`) is the only
    place either display string lived, read dynamically by both
    `ChecklistItem.jsx` and `ProgressTab.jsx` — confirmed by grep, not
    assumed.
- **Flagged during this pass, resolved the same day — see the dedicated
  decision below:** choosing two distinct labels made an existing
  asymmetry visible that the old "Soft miss"/"Real fail" pairing didn't
  surface as clearly: a partial pass and a real fail step `practiceBPM`
  down by the *same* amount. The user asked for this to be looked into —
  see "Decision (Pass 26 follow-up): a real fail resets practiceBPM to the
  recorded tempo..." below for the three options presented and the one
  chosen.
- **Other technical wording reviewed at the time, one item acted on the
  same day:** `PieceMapTab.jsx`'s needs-relearning hint read "...rebuilds
  consistency in Stabilizing" — an internal ladder-stage name leaking
  directly into user-facing copy. Flagged, not fixed, when this pass
  shipped (renaming it read as a separate wording question). The user
  settled it immediately after — see "Decision (Pass 26 follow-up):
  rename the Piece Map's stage-name leak" below. Separately, and NOT
  revisited: a tempo-only shortfall (full reps, under `practiceBPM`)
  originally didn't trigger the confirm step, reasoned at the time that
  the requirement line already states the tempo floor up front — the user
  disagreed and asked for it to be added; see the same follow-up decision.

**Decision (Pass 26 follow-up, same day): widen the confirm-before-save
step to also cover a tempo-only shortfall, and rename the Piece Map's
"Stabilizing" leak to "the Introductory phase."**

- **Confirm step widened:** `submitLog` (`ChecklistItem.jsx`) now also
  confirms when reps fully meet the requirement but the achieved tempo is
  under `practiceBPM` — "You logged 3 clean reps at 90 BPM — under the
  102+ BPM needed to progress this chunk. Save anyway?" Reverses the
  original Pass 26 reasoning above ("the requirement line already states
  the tempo floor, nothing new to surface") on the user's explicit
  pushback: stating a requirement up front doesn't guarantee it was read
  or registered in the moment, and it's easy to log a tempo a little under
  target without noticing that doing so is what turns the session into a
  `"soft-miss"`. The two shortfall checks (reps, tempo-only) are mutually
  exclusive by construction — a reps shortfall is checked and handled
  first, so an attempt that's short on *both* still only sees the reps
  message, unchanged from the original Pass 26 behavior. Still skipped
  when `manualFail` is checked or on a zero-rep attempt, same reasoning as
  the original bullet. Still display/confirmation-only — no change to
  `classifySessionOutcome`.
- **"Stabilizing" renamed:** the literal string in
  `PieceMapTab.jsx`'s needs-relearning hint changed from "Stabilizing" to
  "the Introductory phase." Confirmed by grep that this was the only
  user-facing occurrence of any internal stage name anywhere in the app —
  `STAGES`, every `stage: "stabilizing"` value, and every code comment
  stay exactly as they are; only the one rendered JSX string changed. No
  `STAGE_LABEL`-style lookup table was introduced for this — "Settling"
  and "Holding" aren't displayed to a learner anywhere today, so building
  a mapping for values that don't have a second use yet would be
  speculative, not requested.
- Verified in-browser against a piece with real ladder state (two
  consecutive manual fails to trigger `needsRelearning: true`, confirmed
  in `localStorage` before checking the UI): the Piece Map's chunk detail
  modal shows the new phrase, and `npm test` stays at 223/223 (neither
  change touches tested pure functions).

**Decision (Pass 26 follow-up): a real fail resets `practiceBPM` to the
recorded tempo the chunk had the last time it freshly entered the stage
the fail demotes it INTO — not the flat −2 step a partial pass gets.**

- **Reopens a decision made once already, at the user's explicit
  request.** `lib/ladder.js` originally shipped with "a real fail costs
  `practiceBPM` the same 2 BPM as a soft-miss, not the steeper ~8–10 BPM
  pullback originally sketched" (see the dedicated decision earlier in
  this section). The user asked to revisit it directly. Presented back
  three concrete readings rather than guessing which one "the original
  demoted stage's tempo" meant:
  1. Reuse `getSuggestedStartingBPM` (the same reset `needsRelearning`'s
     rule 4 already applies) on *every* real fail.
  2. Restore something closer to the original pre-launch sketch: a flat,
     steeper pullback (e.g. −8 to −10 BPM), not tied to any specific past
     value.
  3. Track and restore the `practiceBPM` a chunk had the last time it was
     newly *at* the stage a fail demotes it *into*.
  The user picked **option 3** — the most literal reading, and the only
  one of the three that needed new persisted state, since nothing before
  this recorded "tempo at stage entry."
- **New fields: `stabilizingEntryBPM` / `settlingEntryBPM` /
  `holdingEntryBPM` on `ChunkProgress`** — the `practiceBPM` a chunk had
  the moment it most recently, freshly entered each named stage. Three
  flat scalar fields, not one nested `stageEntryBPM` object — deliberately,
  not an oversight: `storage.js`'s `ladderStateDiffers`/`mergeProgress`
  compare every ladder field with `!==`, which does *reference* equality
  on an object (two freshly-parsed JSON objects with identical contents
  are never `===`), so a nested object would have made every chunk with
  this field look like a false-positive import conflict. Flat scalars
  compare correctly by value, same as every other ladder field already
  does — caught in review before it shipped, not found as a bug after.
- **The mechanics (`lib/ladder.js`'s `computeLadderAdvance`):** a real
  fail looks up the recorded entry tempo for the stage it demotes INTO —
  `entryBPM[newStage]` — and resets `practiceBPM` there when a value is
  recorded, falling back to the ordinary −2 step when nothing's recorded
  yet (a chunk migrated in without history for that stage). This covers
  the ordinary case too, not just a "real" demotion between different
  stages: a fail while already in Stabilizing (`demote("stabilizing")`
  returns `"stabilizing"` — no stage change) resets to Stabilizing's own
  recorded entry tempo, which is exactly what you'd want a fail there to
  do. A chunk's very first-ever session seeds `stabilizingEntryBPM` from
  the just-chosen starting tempo, since that session IS Stabilizing's
  first entry — there's no earlier moment to have recorded. A graduating
  pass records the new stage's entry tempo the same way a fail-driven
  demotion does, so a later fail back down has something real to reset to.
  Rule 4 (`needsRelearning`'s `suggestedStartingBPM` reset) still wins
  outright over this — a stale/broken chunk getting flagged is a bigger,
  more deliberate reset than "go back to where this stage last was," and
  the two mechanisms were kept independent rather than merged.
- **Migration:** `backfillProgressLadderState` (`storage.js`) has no real
  per-stage history to reconstruct for a piece saved before this existed,
  so it treats "right now" as if the chunk just froze-entered whichever
  stage it's currently at — its current `practiceBPM` becomes that one
  stage's entry tempo; the other two stay `null` until a real transition
  gets recorded going forward. Same non-destructive, no-history-to-lose
  spirit as the rest of this migration.
- **Undo:** the three fields joined `ladderSnapshot`
  (`App.jsx`'s `handleLogSession`/`handleUnlogSession`) the same way
  `currentBPM` did earlier this pass — optional, not part of the
  `isValidSnapshot` gate, so a session logged before this existed still
  fully undoes rather than silently downgrading to record-only removal.
- Verified with new tests in `test/ladder.test.mjs` (including the full
  round trip: graduate into Settling at one tempo, climb well past it,
  fail back down to Stabilizing, confirm it resets to Stabilizing's own
  recorded entry tempo — not Settling's, and not a flat −2 off the climbed
  value), `test/storage.test.mjs` (migration backfill), and
  `test/session-undo.test.mjs` (full reversal, plus the same
  backward-compatibility regression `currentBPM` got: an older snapshot
  missing the new keys still restores everything else normally). Also
  verified manually in-browser against the real UI end to end — graduated
  a live chunk into Settling, climbed further, triggered the fail, and
  confirmed `practiceBPM` reset to the recorded Stabilizing entry tempo
  (not Settling's, not a flat step), then confirmed undo fully restored
  the pre-fail state. `npm test`: 237/237.

**Decision: Interleaved mode's "skip, just save time" action gets a
dedicated `skipped: true` branch inside `handleLogSession`, not a
zero-rep/zero-BPM call through the normal path (Pass 29).**

- **Why:** `classifySessionOutcome` treats a session with no clean reps as
  a genuine fail (`!cleanReps` short-circuits to `"fail"`). Someone
  declining to report an outcome mid-rotation is not the same event as a
  reported failed attempt, and silently recording a fail (which demotes
  the chunk's stage) would be actively wrong. The branch appends a session
  record (time, `loggedDate`) and sets the piece's `lastLoggedAt`, but
  returns before `computeLadderAdvance` runs — `stage`/`practiceBPM`/
  `nextDueDate` are left exactly as they were.
- **Alternative considered:** a separate handler
  (`handleLogSkippedSession`) alongside `handleLogSession`. Rejected —
  both write to the same `progress[id].sessions`/`doneDays` shape
  `handleLogSession` already owns, and forking that into two functions
  would mean two places could drift on that shape over time. One function,
  one new early-return branch.
- **Revised after code review, same pass — "log time without marking
  completed" is a general rule, not an Interleaved-only quirk:** the first
  version of this branch still added the day to `doneDays`, on the theory
  that Recent Practice History needed it to be visible. Two problems, both
  raised in review and fixed together rather than patched separately:
  1. Marking a chunk "done" with no outcome recorded misrepresents what
     happened — the user should be able to log time on any chunk without
     that being treated as completing it, and decide separately, during or
     outside Interleaved mode, whether/when to actually log a real
     attempt. Fixed by dropping the `doneDays` write from the skip branch
     entirely; a skip only ever appends to `sessions`.
  2. That same `sessions` array is what `computeAutoConfidence`,
     `computeProgressTier`, `formatLadderStatus`, and several Progress-tab
     stats (consistency days, tempo trend, outcome breakdown) all read as
     evidence of *judged* practice. A skipped record has no
     `outcome`/`effectiveness`, so `sessionOutcome` returns `null` for it —
     as the most recent session it silently muted `computeAutoConfidence`'s
     last-outcome pass/fail multiplier, and it inflated the outcome
     breakdown's denominator without landing in any of the three buckets,
     pulling every real percentage down. Fixed with one shared predicate,
     `loggedSessions(sessions)` (`lib/utils.js`, `!s.skipped`), read by
     every one of those consumers instead of the raw `entry.sessions`.
     `sumPracticeSeconds` deliberately does **not** use it — a skip's time
     still counts toward total time practiced, since saving that time was
     the whole point of the button.
  3. (Caught in the same pass, not user-reported but a direct consequence
     of the above.) `ChecklistItem` renders whichever session is most
     recent for a given chunk/day regardless of which view surfaced it —
     Day view, Week, View all, and the past-plan due-review panel all
     share it. A skipped session has no `cleanReps`/`bpm`, so it rendered
     literally `"Logged: undefined consecutive clean reps at undefined
     BPM"` if that chunk/day was viewed anywhere outside Interleaved mode.
     Fixed with a dedicated render branch for `session.skipped` ("Skipped
     in Interleaved practice — not marked done").
- Verified with `test/interleave-skip.test.mjs` (doneDays explicitly
  asserted unchanged by a skip, both alone and followed by a real log the
  same day), `test/confidence.test.mjs` (a trailing skip doesn't move
  `computeAutoConfidence`'s score, `computeProgressTier` reads a
  skip-only chunk as "untouched", `formatLadderStatus` treats it as no
  history), `test/utils.test.mjs` (`loggedSessions` filters correctly;
  `sumPracticeSeconds` still counts a skip's time), and
  `test/old-piece-interleave-compat.test.mjs` (the whole path — real
  `validateAndMigratePiece`, then eligibility, then a skip — run against a
  piece shaped like a genuine pre-ladder save, not a fixture built to
  already match this pass's assumptions). Every new test was confirmed to
  actually fail when the corresponding fix was reverted, not just pass
  against the fixed code. Also verified manually in-browser end to end
  against a hand-seeded old-format piece (no `ladderConfig`, no `stage`,
  legacy `effectiveness`-keyed sessions): migrated cleanly, showed the
  correct backfilled time-practiced total, became Interleave-eligible once
  advanced to Settling exactly like a native chunk, skip left `doneDays`/
  confidence/ladder state untouched and correctly excluded the skip from
  Recent Practice History and the outcome breakdown, the Day view
  rendered the new "Skipped in Interleaved practice" line instead of the
  old "undefined" text, and a follow-up real log then marked the day done
  normally. `npm test`: 315/315.

**Decision: a soft-miss/fail AUTO-classified during Interleaved practice is
saved provisionally — real reps/BPM recorded, but not applied to the
ladder until the learner confirms or discards it — rather than committing
immediately like a normal logged session (Pass 29 follow-up).**

- **Why:** raised directly by the user — interleaved retrieval practice
  routinely produces worse-looking results than the same chunk would get
  in focused, blocked practice, while still being the more effective
  practice for long-term retention. Auto-demoting a chunk's stage the
  instant a rougher-than-usual interleaved attempt lands would punish
  exactly the practice this feature exists to encourage, and would cut
  against [Product-Principles.md](Product-Principles.md)'s permanent "no
  punishment mechanics" rule in a new, narrower way this codebase hadn't
  had to consider before (existing punishment-avoidance work — "a review
  arriving late is schedule slack, never a failure" — is about *timing*,
  not about discounting a worse-than-usual *result*).
- **Options considered, from the user directly:**
  1. Block and prompt right when the rough result lands ("save as-is or
     redo?"). Rejected — it interrupts the rotation's flow every time an
     interleaved attempt comes out worse than blocked practice would,
     which per the whole premise here is expected and common, not
     exceptional.
  2. Commit as-is, no special handling (today's behavior at the time).
     Rejected — doesn't address the actual concern; a real fail still
     demotes the chunk immediately regardless of context.
  3. **Chosen: save the attempt, don't auto-commit it.** No blocking
     dialog — the rotation keeps moving. Resolution happens later, on that
     chunk's own card, wherever it's next viewed (Day view, Week, View
     all, the due-review panel, Revival, or the same chunk's own turn
     coming back around in Interleaved mode) — same "not marked completed
     until resolved" shape the skip fix (above) already established, just
     with real numbers attached instead of none.
  A companion question — should a full PASS get the same provisional
  treatment? — was asked and answered explicitly: no. Only soft-miss/fail
  go provisional; a clean pass has nothing worth deferring a decision
  about.
- **Mechanism, reusing what already existed rather than inventing new
  ladder semantics:** `handleLogSession` gets one more branch,
  `provisional: true` (same shape as the `skipped` branch it sits beside —
  save the record, return before `computeLadderAdvance`, don't touch
  `doneDays`), and two small new handlers —
  `handleConfirmProvisionalSession` (finally runs the saved outcome through
  `computeLadderAdvance`, dated to the confirm moment, and stamps a
  `ladderSnapshot` so the **existing, unmodified** `handleUnlogSession` can
  still fully reverse it later) and `handleDiscardProvisionalSession`
  (removes the record, no ladder snapshot needed since nothing was ever
  applied). No new session-history data structure, no parallel logging
  path, no changes to `computeLadderAdvance` or `classifySessionOutcome`
  themselves.
- **UI, threaded through the existing shared component rather than
  built new:** `ChecklistItem` — used by Day view, Week, View all, the
  due-review panel, and Revival — gets a third render branch alongside
  the existing session/skip ones: reps/BPM logged, what outcome it would
  register as, and Confirm/Discard buttons. `InterleavePanel` shows the
  same summary inline (not a popup) if the currently-rotating chunk
  already has an unresolved provisional session from an earlier turn, so
  it isn't silently lost mid-session either. `SectionRunThroughPanel` was
  deliberately left unwired — it only ever renders synthetic `sr_`-id
  run-through chunks, which are excluded from `chunkSet.all` by design
  (`CLAUDE.md`), so they can never reach Interleaved mode and can never
  carry a provisional session; wiring props into an unreachable path
  would be dead code, not defensiveness.
- Verified with `test/interleave-provisional.test.mjs` (provisional save
  leaves doneDays/stage/practiceBPM/nextDueDate untouched; confirm applies
  the saved outcome and dates the ladder math to the confirm moment, not
  the original attempt; confirm targets only the most recent *provisional*
  session for that day, not an already-resolved one logged the same day;
  discard removes cleanly with no ladder effect; both are no-ops with
  nothing pending) — each test confirmed to actually fail when the
  corresponding behavior was reverted. Also verified manually in-browser
  end to end: logged a reps-shortfall attempt in Interleaved mode, confirmed
  no blocking dialog appeared and the ladder (stage/practiceBPM/nextDueDate)
  stayed untouched while the real reps/BPM were saved; saw the same
  "Unresolved from earlier" summary in both InterleavePanel (the chunk's
  next turn) and Day view (`ChecklistItem`); clicked Confirm and watched
  `computeLadderAdvance` apply for real (consecutivePasses reset,
  practiceBPM stepped down, nextDueDate rescheduled 7 days from the confirm
  date, `doneDays` gained the original attempt day, a `ladderSnapshot` was
  stamped) with the due-review item correctly dropping off today's list
  once its due date moved to the future; seeded a second provisional
  attempt and clicked Discard, confirming the record vanished with zero
  effect on stage/practiceBPM and the Progress tab's outcome breakdown/
  practice history reflecting only the two real, resolved sessions.
  `npm test`: 324/324.

**Decision: leaving Interleaved mode with an unconfirmed provisional log warns and, on confirmation, discards it — reversing the "resolve whenever, no deadline" model the provisional-logging decision above just established (user-directed follow-up, same lineage).**

- **Why:** raised directly by the user, as a deliberate narrowing of the earlier design — an unresolved provisional session left open indefinitely was judged more likely to be silently forgotten than genuinely revisited later.
- **Scope, decided narrowly rather than broadly (user's explicit choice between two offered options):** the warning fires only while Interleaved mode is *actively on screen* (`viewMode === "interleave"`) with a provisional from *that* rotation still pending — not for any older, unrelated provisional sitting unresolved elsewhere in the piece. Leaving means any of: switching to Day view/Week/View all, navigating to a different app tab, or switching to a different piece. Confirming discards every pending chunk in that rotation and lets the navigation proceed; cancelling blocks the navigation and touches nothing.
- **A real technical ceiling, surfaced before writing any code:** modern browsers force their own generic wording on the native "close this tab" (`beforeunload`) dialog and ignore any custom message a page supplies — a limitation of the browser, not this app. Given that, the user chose (their explicit call, offered as a tradeoff) to only warn for in-app navigation, where the exact requested wording *does* show, and to not attempt a `beforeunload` handler that could only ever show generic browser text.
- **Mechanism:** `TodayTab` (which owns `viewMode` and the eligible-chunk list) computes the live risk and reports it up to `App.jsx` via `onInterleaveRiskChange` (lifted `useState`, not a ref — see the implementation note below on why a ref-registration version of this was tried first and abandoned), since `App.jsx` is what actually owns sidebar/piece-switcher navigation (`CLAUDE.md`: "App.jsx: state + layout only"). One shared function, `confirmAndDiscardProvisional`, is used both by `App.jsx` itself (sidebar nav, `switchToPiece`) and passed down to `TodayTab` (its own segmented-control buttons) as `onConfirmLeaveInterleaved`, so the warning text and discard behavior can never drift between the two call sites.
- **Two real bugs found and fixed while building this, both only surfaced by manual browser testing, not by code review:**
  1. **An infinite render loop.** The first version of the risk-reporting effect ran on every render with no dependency array, and called `onInterleaveRiskChange` with a freshly-constructed `{ chunkIds, day }` object literal every time — a *new object reference* even when the actual chunk ids and day hadn't changed. React's state setter saw that as a real change every time, re-rendering, re-running the effect, sending yet another new object: `Maximum update depth exceeded`, reproduced live, not theoretical. Fixed by keying the effect's dependency array on `interleavePendingChunkIds.join(",")` (a stable string derived from the actual content) instead of either the raw array or no dependency array at all.
  2. **A silent persistence bug**, found only by explicitly reloading the page after a piece-switch discard and checking whether it survived — the in-memory result looked correct the whole time, which is exactly why this needed a reload check, not just a post-click assertion. `switchToPiece` discards the *old* piece's provisional session and reassigns `activePieceId` to the *new* piece inside the same event handler, so both land in the same React batch. The auto-save `useEffect` (`App.jsx`) had been scoped to "persist only the active piece when it changes" since it was first written — a reasonable assumption right up until this pass, since nothing before it ever mutated a piece other than the currently-active one in the same tick a piece-switch also happened. By the time that effect re-ran, `activePieceId` already pointed at the *new* piece, so it saved the new piece and never separately re-saved the old one — the discard was computed correctly in `pieces` state but never reached `localStorage`, silently reverting on the next reload. Fixed at the root rather than special-cased for this one call site: the effect now saves every entry in `pieces` whenever that object changes, removing the "only active" assumption entirely rather than teaching one more handler to route around it (bulk reschedule, elsewhere in `App.jsx`, had already independently hit the same "only active" gap and worked around it locally — this fix is the generalized version of that same fix). Verified with an actual page reload after the discard, not just an immediate read. Trade-off, not fully load-tested: every piece in `pieces` is now re-serialized and re-written to `localStorage` on any single piece's change, not just the changed one — fine for the handful of pieces a musician realistically has open, untested at a large piece count or against a piece with a very long session history.
- **A third gap, found on critical review after the above shipped, not during the original build: two more sidebar controls changed `activeTab`/`activePieceId` without going through the guard at all.** The "Edit piece" button (`startEditing`) and finishing the "+ Add new piece" wizard (`handleComplete`) both live in the persistent sidebar, visible from Interleaved mode same as the nav list and piece switcher, and both were missed in the original implementation because the review-then-build pass only exercised the three routes it had explicitly set out to test, not an exhaustive audit of every place `setActiveTab`/`setActivePieceId` is called in `App.jsx`. Not a data-loss bug — neither path discarded anything on its own, they just silently skipped the warning — but squarely inside what "a different app tab, or a different piece" was already understood to mean. Fixed the same way as the other three: one `if (!guardLeavingInterleaved()) return;` line at the top of each handler. For `handleComplete` specifically, gating at the very top means a cancelled leave attempt also skips creating the new piece — verified deliberately, not incidentally: the wizard modal stays open (`wizardOpen` is only set to `false` further down in the same function, which a `return` above it never reaches) with the learner's already-entered fields intact, so cancelling costs nothing beyond having to click "Generate my plan" again once the pending log is dealt with.
- **Verification note:** the persistence bug specifically is not something a pure-function unit test would have caught or would meaningfully validate — it lived entirely in *React's state-batching order relative to an effect's dependency array*, not in any computable input/output logic. This repo has no React render harness (`CLAUDE.md`), so the real verification for all three bugs was live browser testing: reproducing the infinite loop via the console warning, then confirming it was gone; reproducing the lost discard via an actual reload, then confirming the reload preserved it after the fix; and for the two missed routes, confirming both the cancel path (nothing created/discarded, wizard data preserved) and the confirm path (discards, proceeds, survives a reload) same as the original three.
- Verified with `test/utils.test.mjs` (`hasPendingProvisionalSession` — the day-scoped pending check) and `test/interleave-leave-warning.test.mjs` (mirrors of `confirmAndDiscardProvisional`/`guardLeavingInterleaved`, since both are closures inside `App.jsx`: prompts with the exact wording, discards every pending chunk id on confirm, discards *nothing* on cancel, no-ops with nothing pending). Both confirmed to actually fail when the corresponding behavior was reverted — this coverage is at the shared-function level, so it already covered the two routes found in review without needing new tests once they were wired to the same function. Manually verified in-browser, end to end, for all **five** leave routes (Today's Practice's own Day view/Week/View all buttons, the sidebar nav list, the piece switcher, the "Edit piece" button, and finishing the "Add new piece" wizard) — for each: the cancel path blocks the action and preserves the provisional; the confirm path shows the exact requested wording, discards, proceeds, and survives a real reload; and normal navigation with nothing pending proceeds with zero `confirm()` calls at all, confirmed via an instrumented call counter. `npm test`: 352/352.

**Decision (Pass 69): Interleaved practice needs two graduated chunks to unlock, not one, and its rotation duration is graded by the current chunk's own difficulty instead of a flat 4 minutes.**

- **Why the threshold moved:** a single qualifying chunk can't actually
  rotate against anything — Interleaved practice's whole premise is
  switching between different material. The old `interleaveItems.length
  === 0` gate let the button enable the instant exactly one chunk
  graduated, into a mode with nothing to interleave. Moved to `< 2`
  (`TodayTab.jsx`); the lock hint now distinguishes "no chunks have
  graduated" from "only one chunk has graduated" — a state the old gate
  never needed to describe, since it only ever had one locked state to
  explain.
- **Why the duration is graded:** requested directly, as a tuning
  refinement to the flat interval Pass 29 shipped with (still explicitly
  not user-configurable — see
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29)).
  `ROTATION_SECONDS_BY_DIFFICULTY = { easy: 120, medium: 180, hard: 240 }`
  (`InterleavePanel.jsx`) replaces the flat `ROTATION_SECONDS = 240`;
  `hard` keeps the exact original value, `easy`/`medium` rotate faster.
- **A real bug caught before shipping, not shipped as scoped:** the
  rotation-trigger `useEffect`'s dependency array was `[running,
  items.length]` — it doesn't include `index`/`current`, so the
  `setInterval` closure keeps whatever chunk was current when the effect
  last (re)ran. `advance()` moves `index`/`current` forward *without*
  this effect re-running, so a naive read of
  `current.chunk.difficultyLabel` inside the existing closure would keep
  checking a stale chunk's threshold against a live chunk's elapsed time
  after a mid-session rotation. Fixed by adding `current?.id` to the
  dependency array, tearing the interval down and rebuilding it on every
  rotation — `resetTurn()` (already called from `advance()`) already
  zeroes `elapsedSeconds`, so this doesn't change any existing reset
  behavior, it only fixes which chunk's threshold the rebuilt interval
  checks against.
- **Verified:** manually, in-browser, using a `Date.now()` override to
  fast-forward real elapsed time without waiting out actual 2/3/4-minute
  intervals — confirmed each difficulty's rotation fires at its own
  threshold (not the old flat 240s, and not another difficulty's
  threshold): an easy chunk advanced at ~125s, a medium chunk advanced at
  ~183s but was confirmed to *not* advance at 185s while showing as hard
  (proving the check is genuinely per-chunk, not "whichever is
  shortest"), and a hard chunk correctly waited past 240s. `npm test`:
  592/592 — no `lib/` changes, both touched files are components.

**Same-session follow-up, per direct request: the eligible-chunk pool
(`TodayTab`'s `interleaveItems`) is scoped to every graduated chunk in the
whole piece, not just whatever the currently-viewed day happens to
schedule.**

- **Why:** raised directly by the user, immediately after this pass's own
  summary flagged — as a discovery, not a decision — that the pool was
  today-scoped. Previously built from `todaysIds`
  (`[...day.newChunkIds, ...day.specialChunkIds, ...day.reviewChunkIds]`,
  de-duplicated) filtered by `isInterleaveEligible` — meaning a chunk that
  graduated past Stabilizing on an earlier day was invisible to
  Interleaved mode entirely unless it also happened to be scheduled (or,
  for a past-plan piece, live-due) on the exact day being viewed.
- **The fix:** `interleaveItems` now filters `chunks` (`chunkSet.all` —
  every practice chunk, transition, and combo in the piece, already a
  prop this component receives) directly by `isInterleaveEligible`, with
  no day-scoping and no de-duplication needed (`chunks` has no duplicate
  ids the way `todaysIds` could). Nothing downstream needed to change:
  session logging already attributes to `todaysDayNumber` independent of
  which chunk from the pool is being practiced, and the
  pending-provisional check (`hasPendingProvisionalSession`) is keyed the
  same way.
- **Confirmed safe against one specific worry, not just assumed:** could a
  chunk flagged `needsRelearning` now wrongly surface piece-wide? Traced
  through `computeLadderAdvance` (`lib/ladder.js`) directly — the flag can
  only be *set* while `stage === "stabilizing"` (rule 1's own condition),
  and `demote("stabilizing")` is a floor (stays at `stabilizing`), so a
  freshly-flagged chunk never has `stage` advance past Stabilizing at the
  moment it's flagged. Graduating a flagged chunk *out* of Stabilizing
  auto-clears the flag in that same transition (the pass branch's own
  comment: "graduating out of Stabilizing (the only stage a flagged chunk
  can be in)"). The two states — `needsRelearning: true` and `stage` past
  Stabilizing — are mutually exclusive by construction, so
  `isInterleaveEligible` already excludes every flagged chunk regardless
  of pool scope; this wasn't a gap to fix.
- **A likely, not separately verified, side effect on an older flagged
  gap:** a Pass 66 follow-up entry above flagged that a review only
  surfaced *live* (via `mergeLiveDueReviews`, folded into
  `dayForChecklist` — not the plan day's own original, unmerged
  `reviewChunkIds`) never appeared in `interleaveItems`, since the old
  pool read the unmerged `day` directly. Since the pool is no longer
  built from any day's placement at all — only from live ladder `stage`
  — a chunk with a live-due review that's past Stabilizing is now
  included unconditionally, which appears to close that gap as a side
  effect. Not deliberately reproduced against that exact original
  scenario, so this is a reasoned inference from reading both mechanisms,
  not a confirmed fix — worth a direct check before relying on it.
- **Verified:** manually, in-browser — built a piece where only one chunk
  was scheduled for the day being viewed, with all three chunks marked
  graduated (their next reviews weeks away, not due that day or any day
  soon). Confirmed Interleaved mode unlocked immediately ("1 OF 3") and
  rotation correctly stepped through all three, despite only one being on
  that day's own schedule. `npm test`: 592/592.
- See [Algorithms.md](Algorithms.md#isinterleaveeligible--interleaved-modes-eligibility-rule-pass-29).

**Decision: `practiceBPM`'s pass/soft-miss step becomes gap-proportional (a "tempo ratchet"), replacing the flat `ladderConfig.bpmSteps` deltas that had driven it since Pass 1 — and a soft-miss now steps `practiceBPM` forward instead of backward.**

- **Why:** the flat `+2`/`−2` step moved a chunk 40 BPM below target at
  exactly the same pace as one only 2 BPM away — the ladder's stage/interval
  math already scales with how solid a chunk is, but the actual tempo climb
  never did. Requested directly by the user as Pass 59.
- **Formula:** `gap = targetBPM - practiceBPM`; `step = clamp(round(k *
  gap), 1, kCapBpm)`, with `k` defaulting to 0.3 and `kCapBpm` to 8
  (`ladderConfig.tempoRatchet`, merged field-by-field in
  `mergeLadderConfig` the same way `bpmSteps` already is). The 1-BPM floor
  means a pass/soft-miss always moves `practiceBPM` at least 1 BPM forward,
  even for a chunk already at or past `targetBPM` — though `stepBPM`'s
  pre-existing cap-at-`targetBPM` can still flatten the *net result* back
  down regardless (see the overlearning bonus below for the one path
  allowed past that cap). No `targetBPM` to be proportional against falls
  straight back to the old flat `bpmSteps.pass`/`bpmSteps.softMiss` step,
  unchanged — this pass doesn't invent a gap-based number from nothing.
- **A soft-miss no longer costs tempo.** Once the step became
  gap-proportional, a flat backward step on soft-miss fought against the
  ratchet's own logic (a chunk struggling on reps but still near target
  would get yanked disproportionately far back). Instead, a soft-miss
  **halves the chunk's own adaptive rate** (a new persisted per-chunk flat
  scalar, `progress[id].tempoRatchetK`, alongside — not nested inside —
  `practiceBPM`/the `...EntryBPM` fields, following that exact precedent so
  `storage.js`'s ladder-state diffing/merge keeps comparing every field by
  `!==`) and applies the step at that halved rate: still forward, just
  slower. Two consecutive qualifying passes afterward restore `k` to the
  configured default — reusing `consecutivePasses` rather than a new
  counter, since that counter already resets to 0 on every soft-miss and
  demote, so reaching 2 within the same stage already means "two clean
  passes back to back" with no new bookkeeping needed. A real fail resets
  `k` to default outright too, regardless of which of the three existing
  `practiceBPM`-reset paths fired — new state, since none of those paths
  had any adaptive rate to reset before this pass.
- **Overlearning bonus, and why its cap is deliberately looser than
  everything else:** when a logged `bpm` clearly beats what was actually
  asked (`outcome.bpm > practiceBPM`, not merely equals it), the step
  widens to `max(normalStep, round(0.5 * (bpm - practiceBPM)))` — rewarding
  a learner who's clearly capable of more than the ladder was asking for
  that session, rather than making them wait out several more
  ratchet-sized steps to get there. The **result** is capped at `1.15 ×
  targetBPM`, computed and capped separately from `stepBPM`'s normal
  `Math.min(stepped, targetBPM)`, since this is the one path deliberately
  allowed to push `practiceBPM` *above* target — a small headroom margin so
  a chunk that's already demonstrably solid isn't immediately re-capped
  down to exactly `targetBPM` the moment it's clearly exceeded it. Never
  applies on top of `computeDemonstratedTempoBaseline` (which still takes
  priority exactly as before this pass, including its own cap-at-`target`,
  never `1.15×`) and never applies with no `targetBPM` (nothing to cap
  against). `ChecklistItem` surfaces an "Overlearning" note whenever the
  chunk's persisted `practiceBPM` currently sits above `targetBPM` — every
  other path (the flat step, the ratchet step, the demonstrated-tempo
  override) caps at `targetBPM` and never exceeds it, so that condition
  alone is an exact proxy for "the bonus fired and is still in effect,"
  with no new flag needed from `computeLadderAdvance` itself. **A known,
  accepted consequence, not a bug to chase:** once `practiceBPM` sits above
  `targetBPM` from a bonus, the very next *ordinary* (non-bonus) pass —
  gap now negative, ratchet step floors at 1, `stepBPM`'s own cap-at-target
  applies — snaps `practiceBPM` straight back down to exactly `targetBPM`,
  and the note disappears. This is the direct, intended consequence of
  only the bonus path being allowed past `stepBPM`'s cap; making the
  overlearning state "sticky" across an ordinary pass wasn't part of what
  was asked for, and wasn't built.
- **Deliberately untouched:** the fail branch's flat `bpmSteps.fail` step
  itself (already effectively dead in practice — `stabilizingEntryBPM` gets
  seeded the moment a chunk first enters Stabilizing, and a fail's
  `demote()` always lands back on Stabilizing as the floor, so the
  entry-tempo reset almost always wins over the flat step long before this
  pass, and nothing about that priority order changed here);
  `computeDemonstratedTempoBaseline` itself; and exposing `k`/`kCapBpm` in
  Pass 17's `LadderConfigEditor` (`SettingsTab`) — a natural follow-up, not
  required for the mechanism to function with sane defaults.
- Verified with `test/ladder.test.mjs` (the gap-proportional formula across
  a range of gaps, respecting both the 1-BPM floor and the `kCapBpm`
  ceiling; a soft-miss halving `k` and still stepping forward at the halved
  rate; two consecutive clean passes fully restoring `k`; a fail resetting
  `k` via all three `practiceBPM`-reset paths; the overlearning bonus
  applying only when `bpm` beats `practiceBPM`, capping the result at
  `1.15×targetBPM` — including a float-precision guard, since
  `1.15 * 100 === 114.99999999999999` in raw JS — and never overriding
  `computeDemonstratedTempoBaseline`; a `null` `targetBPM` falling back to
  the untouched flat step). Every pre-existing `ladder.js`/`session-undo`/
  `storage.js` test that hardcoded a flat `+2`/`−2` step's exact resulting
  `practiceBPM` was individually re-derived under the new formula and
  updated (not just re-run for a green suite) — the step magnitude
  genuinely changed for any chunk with a `targetBPM` set, which is most of
  them, so a large fraction of pre-existing ladder tests needed their
  expected numbers recomputed, not just re-confirmed. `npm test`:
  458/458.
- **Two real bugs found on review after the above shipped, both fixed the
  same session, not deferred:**
  1. **`Wizard.jsx`'s `defaultPiece()` would crash a brand-new piece's
     first logged session.** It hardcodes a literal `ladderConfig` (not
     run through `mergeLadderConfig` — `App.jsx`'s `handleComplete`
     deliberately doesn't put a freshly-created piece through
     `validateAndMigratePiece`) that had been updated with `bpmSteps` long
     ago but was missed for `tempoRatchet` when this pass first shipped —
     so `ladderConfig.tempoRatchet.k` was `undefined` for any piece
     created via the Wizard until its next reload. Fixed by mirroring
     `tempoRatchet` into that literal, same as `bpmSteps` already is.
  2. **`App.jsx` never actually threaded `tempoRatchetK` through
     `handleLogSession`/`handleUnlogSession`/`handleConfirmProvisionalSession`
     when this pass first shipped** — the pure `computeLadderAdvance`
     function and its persistence contract were correct and fully tested,
     but the three closures that call it (mirrored in
     `test/session-undo.test.mjs`/`test/interleave-provisional.test.mjs`
     for exactly this reason — no React render harness exists) never read
     `prevEntry.tempoRatchetK` in, never wrote `advance.tempoRatchetK`
     back out, and never captured it in `ladderSnapshot`. In the real app
     this meant `k` silently reset to the default on every single call
     instead of persisting — no crash, but the entire halve/recover/reset
     lifecycle never actually took effect. Fixed by adding `tempoRatchetK`
     to the same seven spots `stabilizingEntryBPM` already occupies across
     those three handlers (in, out, and the optional/not-`isValidSnapshot`
     snapshot-restore treatment), plus updating `session-undo.test.mjs`'s
     mirror (the one file whose own mirror is exhaustive across every
     ladder field, unlike `interleave-skip.test.mjs`/
     `interleave-provisional.test.mjs`'s narrower, already-partial
     mirrors) and adding three new undo-reversal tests for it. Verified
     live in-browser end to end, not just via the mirrored tests: created
     a real piece through the Wizard (confirming fix 1), seeded a
     non-default `tempoRatchetK`, logged a real pass through the actual
     UI and confirmed via `localStorage` that the resulting step size used
     the seeded rate (not silently the default), logged a second
     consecutive pass and confirmed `k` recovered to default, then clicked
     Undo and confirmed `k` reverted to the pre-recovery value — the exact
     mechanism `session-undo.test.mjs`'s new tests check, reproduced for
     real. `npm test`: 461/461.
- **A skeptical second-engineer review (user-requested, same session) of
  every file this pass touched found three more real issues.** One fixed
  outright, one left alone on the user's explicit call (a standing
  decision this pass shouldn't override unilaterally), one left as
  documented, tested behavior rather than given new persisted state it
  didn't need:
  1. **Fixed: the migration backfill for `tempoRatchetK` caused a real
     false-positive import conflict, described above under "Corrected
     after review, same session" — see
     [Algorithms.md](Algorithms.md#tempo-ratchet-pass-59) for the
     mechanics and `test/storage.test.mjs`'s two new
     `diffImportedPiece` regression tests (one proving the false conflict
     is gone, one proving a genuine `tempoRatchetK` disagreement is still
     caught).
  2. **Left alone, on the user's explicit choice:** the overlearning bonus
     can trigger the already-known, already-reviewed-twice "a same-session
     tempo jump doesn't get graduation credit until the next session"
     quirk (see the `clearsStageFloor`-ordering item in
     [Open questions](#open-questions) below) through a second path —
     confirmed by direct reproduction (a bonus-driven jump from 50 to 73
     against a 70 floor: `practiceBPM` correctly lands at 73, but
     `graduated: false` and the pass isn't counted, exactly the
     pre-existing symptom). Presented to the user as a real choice, not
     assumed: the actual fix means reordering `computeLadderAdvance`'s
     floor-check timing, which is exactly the change the standing
     decision already declined twice, on the grounds that a one-session,
     self-correcting delay doesn't justify the risk of reordering an
     already-dense function. **The user chose to leave it.** The open
     item below is updated to note the bonus as a second trigger path,
     not treated as a new, separate issue.
  3. **Left as documented/tested behavior, not given new state:** `k`
     recovery (`passesIfCounted >= 2`) is gated by the same stage-floor
     check graduation counting already uses — reusing
     `consecutivePasses` (as this pass was explicitly asked to do, rather
     than adding a new counter) means a chunk sitting below its stage's
     tempo floor doesn't advance that counter at all, floor-clearing or
     not. Consequence, confirmed by direct simulation: a chunk that
     soft-misses while well below Settling/Holding's tempo floor keeps
     ratcheting at the halved rate for as long as it takes `practiceBPM`
     to *climb* to that floor — which, being at the halved rate, takes
     longer than it otherwise would. Self-correcting (it does recover,
     once floor-clearing), not data-destructive, and Stabilizing has no
     floor so this can't happen there. A real, independent fix (decoupling
     recovery from the floor) would need a second persisted counter,
     which directly contradicts this pass's own "reuse the existing
     counter, don't add a new one" instruction — judged disproportionate
     for a cosmetic recovery-speed delay, not put to the user as a
     from-scratch choice the way item 2 was, since there's no standing
     decision here to override, just this session's own engineering
     judgment. Documented here and covered by a new regression test in
     `test/ladder.test.mjs` (`Pass 59: tempo ratchet — k recovery is
     gated by the same stage floor graduation uses`) so the exact
     contour is asserted, not just narrated.
  - `npm test`: 465/465 (462 before this round: 2 new `diffImportedPiece`
    tests, 1 new k-recovery-floor-gating test).

**Decision (built — Pass 60): "tempo maintenance mode" is computed live off
`practiceBPM`/`targetBPM`, never persisted per chunk — confirmed exitable
by construction, not something needing explicit exit or flapping-prevention
logic.**

- **Why:** once a chunk's `practiceBPM` is already close to `targetBPM`,
  the tempo ratchet's gap-proportional step (Pass 59, above) doesn't need
  to keep chasing the gap at the chunk's own adaptive rate — a small,
  pinned rate is enough to keep nudging forward near the top without risk
  of an oversized single-session step. `ladderConfig.tempoRatchet` gains
  two new fields for this, extending the same object Pass 59 introduced
  rather than a separate namespace: `tempoAchievedThreshold` (default 0.85,
  adjustable up to 1.0 — the fraction of `targetBPM` at/above which a chunk
  is "in maintenance") and `maintenanceK` (default 0.05 — the pinned rate
  substituted at that point).
- **Resolved before building anything, not assumed: no new persisted
  per-chunk field.** `inTempoMaintenance = targetBPM != null && practiceBPM
  != null && practiceBPM >= targetBPM * tempoAchievedThreshold`
  (`isInTempoMaintenance`, `lib/ladder.js`) is recomputed every time it's
  needed, matching this codebase's existing preference for computed-live
  over persisted-and-tracked wherever the inputs are already available
  (the same spirit as `chunkSet`/`timeline` being pure derivations, never
  persisted — `CLAUDE.md`). This makes exit free: a fail's existing
  entry-BPM reset (Pass 26 follow-up) dropping `practiceBPM` back below the
  threshold means the very next check simply reads `false` again — no
  explicit "exit maintenance mode" code path, and nothing that can go stale
  or flap, since it's never state to begin with.
- **The substitution happens only at the point a step size is computed,
  never overwrites what's tracked.** `progress[id].tempoRatchetK` — the
  chunk's own adaptive rate — keeps stepping/halving/recovering exactly as
  Pass 59 already has it, on every branch, regardless of whether
  maintenance mode is active for that particular session. Only the `k`
  value fed into `tempoRatchetStepSize` at the two call sites (the
  soft-miss and pass branches) is swapped for `maintenanceK` while
  `inTempoMaintenance` is true. Concretely: a soft-miss in maintenance mode
  still halves the *tracked* rate and persists the halved value, same as
  always — but the *step actually taken* that session uses `maintenanceK`,
  not the halved rate. There's nothing to "restore" once maintenance mode
  exits, since the tracked rate was never touched by it in the first place.
- **Explicitly not connected to ladder `stage`.** Raised directly by the
  user during scoping and stated here for the record: this has nothing to
  do with Stabilizing/Settling/Holding or `demote()`'s fail-driven
  demotion, which already happens today independent of anything in this
  decision. `inTempoMaintenance` is a tempo-*stepping-rate* concept only —
  a chunk can be in maintenance mode at any stage, and demotion on fail is
  completely unaffected by it.
- **Explicitly not connected to `isPieceLearned`/`isPlanActuallyComplete`,
  on purpose, not an oversight.** The pass description that scoped this
  work mentions a chunk in maintenance mode should eventually "stop
  counting toward the plan being not done yet" — genuinely unresolved, and
  the user has said explicitly they'll define what that means once they
  reach it; this pass does not guess, and does not wire `inTempoMaintenance`
  into either function regardless of what it turns out to mean. Likely
  candidate when it is resolved, per the user: Pass 30's "tempo climbing"
  nudge (`hasClimbingTempo`, `lib/confidence.js`) — a chunk in maintenance
  mode has, by definition, already climbed as far as it currently needs to.
  Tracked as an explicit open item below, not silently decided.
- **"Keeps its normal review frequency" and "still has to earn its way
  through remaining stage-graduation requirements at the usual pace" are
  satisfied by non-interference, not new code.** `nextDueDate`/interval
  math (`intervalForStage`) and `consecutivePasses`/`clearsStageFloor`
  read/write exactly the same fields this pass doesn't touch — stated here
  explicitly, per the pass description's own instruction, rather than
  adding code that would just duplicate something already true by
  construction. **Flagged for Pass 61, if that pass reworks Holding's
  floor mechanism**: this claim is only verified against *today's*
  escalating-tempo-floor design; Pass 61 will need to re-check it once
  what Holding's floor means actually changes, rather than assuming it
  still holds.
  **Re-checked (Pass 61): still holds, and is now simpler, not weaker.**
  Pass 61 retired Holding's tempo floor entirely (`clearsStageFloor`'s
  Holding branch always returns `true`), so there's no floor left for
  `isInTempoMaintenance` to interact with at all — the two mechanisms
  (which `k` a step uses, vs. whether a Holding pass counts toward
  interval growth) were already fully independent before this pass and
  remain so after it, with one fewer moving part on the Holding side.
  `intervalForStage` itself is untouched by Pass 61, so review frequency
  is unaffected either way. See the Pass 61 decision immediately below.
- **`Wizard.jsx` follow-up, found in review and fixed the same session, per
  direct request — originally flagged rather than fixed outright, since it
  fell outside this pass's stated Touches list.** `Wizard.jsx`'s
  `defaultPiece()` hardcodes a literal `ladderConfig` (used as-is for a
  brand-new piece — `App.jsx`'s `handleComplete` doesn't run a
  freshly-created piece through `mergeLadderConfig`, exactly the mechanism
  Pass 59 itself already found and fixed once for its own fields, same
  section above). Its `tempoRatchet: { k: 0.3, kCapBpm: 8 }` literal hadn't
  been updated with this pass's two new fields. Traced through rather than
  assumed before fixing: this was **not a crash** the way the Pass 59
  version of this bug was — `targetBPM * undefined` is `NaN`, and any
  comparison against `NaN` is `false`, so `isInTempoMaintenance` simply
  read `false` unconditionally for a brand-new piece, and `maintenanceK`
  (only read inside the `inTempoMaintenance ? ... : ...` branch) was never
  actually dereferenced. The real consequence was narrower: a piece created
  via the Wizard silently couldn't enter tempo maintenance mode for its
  first session, until the app was reloaded once
  (`loadPiecesFromStorage`'s `mergeLadderConfig` backfills the two fields
  into the in-memory piece on every load, whether or not the persisted JSON
  itself was ever re-saved with them). **Fixed**: `tempoRatchet` now reads
  `{ k: 0.3, kCapBpm: 8, tempoAchievedThreshold: 0.85, maintenanceK: 0.05 }`
  in `Wizard.jsx`, the exact same one-line mirror Pass 59 already made once
  for its own fields.
- Verified with `test/ladder.test.mjs` (`Pass 60: tempo maintenance mode`):
  `isInTempoMaintenance`'s true/false boundary at the threshold and with
  missing inputs; flipping back to `false` after a fail, off the same live
  formula with no special-cased exit branch; a pass's step size using
  `maintenanceK` in maintenance mode vs. the chunk's own tracked `k`
  outside it (same starting chunk, only the threshold config differs,
  isolating the substitution as the one variable); the persisted
  `tempoRatchetK` staying exactly what Pass 59's own bookkeeping would
  produce regardless of which `k` the step itself used; and a soft-miss in
  maintenance mode still halving and persisting the real tracked rate while
  the step taken uses `maintenanceK`. Deliberately did **not** add
  `tempoAchievedThreshold`/`maintenanceK` to this test file's shared
  `LADDER_CONFIG` fixture used by every pre-existing test (including every
  Pass 59 test above) — without those two fields the live check
  deterministically reads `false` there (same `NaN`-comparison reasoning as
  the `Wizard.jsx` finding above), so every pre-existing test's behavior is
  provably unaffected; this pass's own tests use a local config override
  instead, the same pattern the file already used for one-off
  `tempoRatchet` overrides (e.g. `smallCapConfig`). `npm test`: 476/476.
- See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#session-outcomes-three-tiers-not-two).

**Decision (built — Pass 61): Holding's escalating tempo floor is retired
outright — meeting the rep requirement is sufficient on its own for a
Holding pass to count toward interval growth — replaced by a periodic
rep-only harder check every 4th review, tracked by a new
`progress[id].holdingReviewCount`.**

- **Why:** requested directly by the user — Holding no longer needs its
  own tempo gate on top of the rep requirement; the harder-to-satisfy
  check moves to reps instead, on a fixed cadence rather than an
  escalating tempo threshold.
- **Precisely what retired, and what didn't:** `clearsStageFloor`'s
  Holding branch (`lib/ladder.js`) now always returns `true` —
  Stabilizing (already no floor) and Settling (flat fraction of
  `targetBPM`) are completely unchanged, both in code and in every
  existing test. This is **not** the same thing as
  `classifySessionOutcome`'s `clearsTempo` check (`bpm >= practiceBPM`,
  deciding whether a session is a pass/soft-miss/fail at all) — that
  function is untouched, confirmed by a new pair of regression tests
  (`test/confidence.test.mjs`) rather than left to be assumed from the
  fact that the file wasn't edited there.
- **The new mechanism:** `progress[id].holdingReviewCount` counts every
  logged Holding review (pass, soft-miss, *or* fail — confirmed explicitly,
  not passes only), via one shared rule,
  `nextHoldingReviewCount(stage, newStage, holdingReviewCount)`
  (`lib/ladder.js`), used identically by all three `computeLadderAdvance`
  outcome branches: `0` on a fresh promotion into Holding, `+1` on any
  review logged while already in Holding, unchanged otherwise. On the
  review where the count-about-to-be-logged is a multiple of 4 (the 4th,
  8th, 12th... since the chunk's most recent fresh entry into Holding),
  `resolveRequiredReps` (`lib/confidence.js`) resolves one more clean rep
  than the baseline; every other review resolves to baseline. Applies on
  top of the existing flat 2-rep run-through override (Pass 27) too, not
  just the difficulty-based table.
- **A real architectural touch-point, not a one-function change — matched
  what the pass description warned it might be.** `resolveRequiredReps`
  gained two new, optional parameters (`stage`, `holdingReviewCount`),
  defaulting to "no bump" when omitted. `ChecklistItem.jsx`'s call site
  needed updating to actually pass them — but turned out to need **no new
  prop threaded in**: `entry` (`piece.progress[chunk.id]`) was already in
  scope there for unrelated reasons, and both new fields live on it. This
  is a discovery worth flagging on its own — the pass description
  hedged "ChecklistItem.jsx, if resolveRequiredReps' call site needs new
  data passed in that it doesn't already have," and it turned out it
  already had everything needed.
- **`computeAutoConfidence`'s own `resolveRequiredReps(chunk)` call
  (`lib/confidence.js`) is deliberately left unchanged, not extended to
  pass `stage`/`holdingReviewCount`.** That function scores *every past
  session* retrospectively for a chunk's confidence percentage; applying
  today's live `holdingReviewCount` backward onto sessions logged before
  the chunk was ever in Holding (or before this pass existed at all) isn't
  what "the required-clean-reps threshold for *that one session*" (the
  pass description's own framing) asked for, and doing so wasn't part of
  this pass's Builds. The optional-parameter design makes this the default
  behavior for any call site that doesn't opt in, rather than something
  that needed a separate carve-out.
- **Migration/storage, following the exact pattern `tempoRatchetK`
  (Pass 59) already established** — three spots in `lib/storage.js`, not
  one, all in scope since the file itself was already in this pass's
  Touches list: `backfillProgressLadderState` (defaults to `0`, same
  "no real history to reconstruct, treat an already-in-Holding chunk as if
  it just arrived" spirit as the entry-BPM fields), `LADDER_STATE_FIELDS`
  (so import-conflict detection considers it), and `mergeProgress`'s
  explicit per-field list (so a re-import actually carries it through per
  `ladderChoice`, rather than silently taking whichever side's raw value
  the `{...e, ...i}` spread happened to land on regardless of the user's
  choice — the exact class of bug `tempoRatchetK` was added there to
  avoid).
- **The three now-unread `ladderConfig.holding.tempoFloorStartFraction`/
  `tempoFloorStepFraction`/`tempoFloorCapFraction` fields are left in the
  schema, not removed, and `LadderConfigEditor` still exposes them,
  correctly labeled, under its "Holding" heading — found in review, not
  fixed, since neither `storage.js`'s config defaults nor
  `LadderConfigEditor.jsx` were in this pass's Touches list for removal.**
  A user can now "tune" a setting that has zero effect, with nothing in
  that UI indicating it's gone inert. Left as a flagged gap rather than
  silently cleaned up or silently left undocumented. **Removed outright, in
  a later session, on direct request** — see [Open questions](#open-questions)
  below for the resolution.
- **Two more real gaps found in review, initially left unfixed (outside
  this pass's Touches list), then fixed the same session per direct
  request as an explicit same-session follow-up:**
  1. **`App.jsx` wasn't updated at first, and the feature didn't actually
     work end to end without it.** `handleLogSession`, `handleUnlogSession`
     (restoring from `ladderSnapshot`), and `handleConfirmProvisionalSession`
     all read/write ladder fields through **explicit, hand-maintained
     field lists**, not a wholesale object spread — confirmed by reading
     the code, not assumed, and confirmed to be exactly the same pattern
     that caused Pass 59's own real bug ("`App.jsx` never actually
     threaded `tempoRatchetK` through," found and fixed the same session
     Pass 59 shipped — see above). `holdingReviewCount` was a brand-new
     field on `computeLadderAdvance`'s input/output shape, and none of
     those three lists included it at first: `prevEntry.holdingReviewCount`
     was never read into `computeLadderAdvance`'s input, and
     `advance.holdingReviewCount` was never written back into
     `progress[chunkId]`. **Fixed**: all seven of the same spots
     `tempoRatchetK` already needed (three in `handleLogSession` —
     `ladderSnapshot`, the `computeLadderAdvance` input, the persisted
     output; one optional-restore line in `handleUnlogSession`; the same
     three in `handleConfirmProvisionalSession`) now carry
     `holdingReviewCount` the same way. `test/session-undo.test.mjs` —
     described elsewhere in this doc as the one App.jsx mirror file that's
     "exhaustive across every ladder field," since there's no React render
     harness to test the real closures directly — was updated to match at
     all four of its own mirrored spots, plus three new regression tests
     (logging increments and undo restores the pre-session count; undoing
     a fresh promotion into Holding restores a *leftover* count from an
     earlier Holding stint, not `0`; an older snapshot missing the field
     restores everything else normally, same optional-field convention as
     `tempoRatchetK`). `test/interleave-provisional.test.mjs` and
     `test/interleave-skip.test.mjs` were deliberately **not** extended to
     mirror this field — both were already narrower, partial mirrors
     before this pass (missing the entry-BPM fields and `tempoRatchetK`
     too, not just this new one), and their own tests don't exercise it;
     matching their pre-existing scope rather than making them
     inconsistently more complete than their siblings. Verified live, not
     just via the mirrored tests: seeded a Holding chunk at
     `holdingReviewCount: 3` (so review #4 needs the bump), confirmed the
     UI correctly asked for 5 reps, logged a real session through the
     actual app, and confirmed via `localStorage` that the persisted count
     advanced to `4` — before this fix, the identical steps left it frozen
     at `3` forever, reproduced directly.
  2. **`InterleavePanel.jsx`'s own `resolveRequiredReps(chunk)` call
     (line ~87) also wasn't updated at first, and it performs real
     classification** (feeds `requiredReps` straight into
     `classifySessionOutcome`, same as `ChecklistItem`), not just display.
     `isInterleaveEligible` explicitly includes chunks at
     `stage === "holding"`, so a chunk on its 4th/8th/12th Holding review
     reachable through Interleaved mode was judged against the plain
     baseline there, while the exact same review logged through the
     normal Day-view checklist correctly required one more rep — a real,
     reachable inconsistency between two logging paths for the identical
     review, not a hypothetical. **Fixed**: the call now reads
     `resolveRequiredReps(chunk, entry.stage, entry.holdingReviewCount)`,
     the identical one-line fix `ChecklistItem.jsx` already had — `entry`
     was already in scope there too, so this needed no new prop either.
     Not separately unit-tested (a `.jsx` component, same "no render
     harness" constraint as the rest of this codebase's UI layer) — the
     underlying `resolveRequiredReps` logic this now correctly feeds is
     already exhaustively tested in `test/confidence.test.mjs`.
- **A third real bug, found in a user-requested skeptical second-engineer
  review of this session's diff, and fixed the same session: the migration
  backfill for `holdingReviewCount` defaulted an untouched chunk to the
  literal `0` instead of `null` — the exact same false-positive
  import-conflict bug `tempoRatchetK` already had once (see the Pass 59
  decision above), reintroduced here for a new field by not following that
  precedent.** A piece migrated through `validateAndMigratePiece` (as every
  already-loaded piece is) would carry a real `0` on a chunk that had never
  touched Holding, while a raw backup exported before this field existed
  has no `holdingReviewCount` key at all — `0 !== null` (`undefined` reads
  as `null` in the comparison) registered as genuine ladder-state
  divergence, forcing the import-conflict picker on an otherwise
  byte-identical re-import. **Reproduced directly before fixing**, not
  just inferred from reading the code — a standalone script called the
  real `diffImportedPiece` with exactly this shape and confirmed
  `hasDivergence: true` where it should have been `false`, then confirmed
  the real `validateAndMigratePiece` itself now backfills to `null`.
  **Fixed** at every spot that materializes this field with a fallback:
  `storage.js`'s backfill (`null`, not `0`), and both of `App.jsx`'s
  `ladderSnapshot` capture sites (`handleLogSession`,
  `handleConfirmProvisionalSession`, plus their `test/session-undo.test.mjs`
  mirror) — the same "chunk that's never touched Holding has no count to
  be `0` of" fix, since a materialized `0` written into a session's own
  undo-snapshot would resurface the identical bug via undo instead of via
  migration. **Deliberately unchanged**: `computeLadderAdvance`'s own
  `chunkLadderState.holdingReviewCount || 0` (and `resolveRequiredReps`'s
  matching `(holdingReviewCount || 0) + 1`) — both already treat `null`
  and `0` identically at the one point that actually needs a real number,
  so this fix changes nothing about the real ladder math, only the
  backfilled/snapshotted shape. Covered by three new regression tests in
  `test/storage.test.mjs`, mirroring the exact `tempoRatchetK` pair this
  bug reproduced: the false-conflict case now resolves cleanly, a genuine
  disagreement between two real numbers is still caught, and — the one
  case the fix could plausibly have overcorrected — `0` (a chunk that has
  genuinely entered Holding, zero reviews in) vs. absent (never entered at
  all) is confirmed to still register as real divergence, not swallowed by
  treating every falsy value as equivalent.
- Verified with `test/ladder.test.mjs` (Holding no longer gates on tempo
  regardless of how far `practiceBPM` is from `targetBPM`; a fresh
  promotion into Holding resets `holdingReviewCount` to `0`; all three
  outcomes increment it while already in Holding; an integration test
  chaining five real `computeLadderAdvance` calls and checking
  `resolveRequiredReps` at each step lines up exactly [4, 4, 4, 5, 4]),
  `test/confidence.test.mjs` (`resolveRequiredReps`'s boundary at every
  multiple of 4, backward-compatible omission, the run-through-baseline
  interaction, and `classifySessionOutcome`'s tempo check proven
  unaffected), `test/session-undo.test.mjs` (the three App.jsx-mirror undo
  tests described above), and `test/storage.test.mjs` (the three
  null-vs-zero regression tests described just above). Re-ran the full
  pre-existing test suite rather than assuming — **found, while doing so,
  that no pre-existing automated test actually exercised Holding's old
  escalating floor at all** (the "Tempo floor gating" describe block in
  `test/ladder.test.mjs` covered Settling, Stabilizing, and the
  no-`targetBPM` case, but never Holding specifically) — so this pass's
  own new tests are genuinely new coverage for that mechanism's
  replacement, not a modification of an existing, passing test. `npm
  test`: 497/497.
- See [Algorithms.md](Algorithms.md#holdings-periodic-harder-check-pass-61)
  and [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-ladder-three-stages).

**Decision (built — Pass 62): a live-derived "tempo goal projected N+ days
away" warning, forward-simulating the real ladder math under a neutral
best-case assumption, with a fixed 90-day bar — not compared against
`piece.targetDate` at all.**

- **Why:** requested directly by the user — nothing before this pass could
  answer "at the current pace, is this chunk's tempo goal even realistic
  on any reasonable timeline?" `formatLadderStatus` (Pass 15) shows the
  *next* review date, one step ahead; nothing projected further than that.
- **The simulation reuses `computeLadderAdvance` itself, not a
  reimplementation** — `simulateTempoConvergence` (`lib/ladder.js`) calls
  it in a loop, feeding a synthetic `{ result: "pass", effectiveness:
  "good" }` outcome each time. "Good," not "high": "always passes" is
  already one optimistic assumption; effectiveness "high" would stack a
  second one on top of it for no product reason. Confirmed by a direct
  cross-check test (`test/ladder.test.mjs`): a fixture engineered to
  converge in exactly one simulated step produces a `days` value that
  matches an independent, direct `computeLadderAdvance` call's own
  `nextDueDate` exactly — proof the simulation is driving the real
  function's math, not separate arithmetic that happens to agree.
- **The tempo goal is `tempoAchievedThreshold` × `targetBPM` (Pass 60's
  maintenance-mode bar), not `targetBPM` outright** — confirmed with the
  user rather than assumed. Once `practiceBPM` crosses that threshold, the
  chunk's own step size already drops to the pinned `maintenanceK` rate
  (`isInTempoMaintenance`); demanding a literal 100%-of-target finish line
  in the simulation would mean projecting past the point this module's own
  math already treats the chunk as "there."
- **`MAX_SIMULATION_STEPS` (500) is a real guarantee, not a defensive
  nicety for cases that were always going to converge anyway.** Under the
  current tempo-ratchet math a pass's step size floors at 1 BPM whenever
  there's a real gap left to close, so ordinary chunks converge in well
  under the cap. But `ladderConfig.tempoRatchet.kCapBpm` is user-editable
  (Settings' `LadderConfigEditor`, Pass 17) — set to exactly `0`, it
  collapses the step-size formula's outer clamp to `0` for every step,
  forever, and `practiceBPM` can never move again. Reproduced directly in
  `test/ladder.test.mjs` (a `kCapBpm: 0` fixture runs the full cap and
  returns `converged: false` promptly, not a hang) — this is the scenario
  the cap exists for, not a hypothetical.
- **The 90-day warning bar (`TEMPO_CONVERGENCE_WARNING_DAYS`) is fixed,
  the same for every piece regardless of `scheduleMode`** — explicitly
  requested this way, not derived from `piece.targetDate`,
  `piece.daysToLearn`, or any other piece-specific value.
  `simulateTempoConvergence` doesn't take a `piece` argument at all and
  never reads a scheduling field, so there's no days-mode/minutes-mode
  branch anywhere in it — verified directly with a test that runs the same
  chunk ladder state through two fixtures standing in for a days-mode piece
  (`targetDate` set, no `minutesPerDay`) and a minutes-mode piece
  (`daysToLearn`/`minutesPerDay` set, no `targetDate`) and asserts
  byte-identical (`deepEqual`) output.
- **Live-derived, not persisted — no "warned" flag.** Same pattern
  `hasClimbingTempo` (Pass 30) and `isPieceLearned` (Pass 39) already use:
  `PieceMapTab`'s chunk-detail modal recomputes the simulation fresh on
  every render from whatever's currently in `piece.progress[id]` /
  `piece.ladderConfig`, starting from `todayISODate()`. Verified live in
  the browser, not just by reasoning about the code: a chunk seeded at
  practiceBPM 20 / target 200 in Holding read "266+ days away — over 3
  months at this pace" in the modal; logging one more real full-pass
  session on that same chunk (no page reload) updated it to "252+ days
  away" on the very next render.
- **Placement: `PieceMapTab`'s chunk-detail modal**, in the same
  `detail-stats` block Pass 15 already surfaces Stage/Next review in — the
  pass description's own suggested location, confirmed rather than
  second-guessed since nothing about the investigation surfaced a reason
  to prefer somewhere else. Renders as a "Tempo goal" row using the same
  `--brick` warning color `needsRelearning`'s hint already uses, but only
  when `tempoConvergenceExceedsWarning` is true — unlike Stage/Next review,
  which always show, this row is a warning, not a permanent stat, so it
  disappears entirely once the projection is a non-issue (not applicable,
  or under the bar).
- **Explicitly deferred, not decided:** any comparison against
  `piece.targetDate` (a days-mode-relative version of this warning) —
  the pass description was explicit that the fixed 90-day bar is the whole
  mechanism, not a placeholder for a deadline-aware one. Whether a
  deadline-relative version would also be useful (e.g. "this chunk's
  tempo goal is projected past your target date," distinct from "this
  chunk's tempo goal is projected to take a long time regardless") is an
  open product question, not ruled out — just genuinely out of scope for
  this pass.
- Verified with `test/ladder.test.mjs` (`Pass 62: simulateTempoConvergence`):
  the direct cross-check against `computeLadderAdvance` described above;
  both the convergent and non-convergent (`kCapBpm: 0`) cases terminate
  within `MAX_SIMULATION_STEPS`; a fixture under 90 days shows no warning
  and one over 90 days does; hitting the cap always counts as exceeding
  the warning bar; the days-mode/minutes-mode `deepEqual` cross-check; and
  the three "not applicable" cases (no `targetBPM`, no `practiceBPM` yet,
  already at/above goal). `npm test`: 507/507.
- See [Algorithms.md](Algorithms.md#tempo-convergence-simulation-pass-62).

### Review model overhaul (decided 2026-11-16)

**Status: decided. Pass 136 (docs only) records it; Passes 137 to 144 build it, in
order, and Tier 13 (time estimates) follows. Passes 138 and 139 are built (see
[Review model, Pass 138 build](#review-model-pass-138-build-2026-11-16) and
[Review model, Pass 139 build](#review-model-pass-139-build-2026-11-17)); the rest is not.** The rules themselves are written once, in
[Algorithms.md](Algorithms.md#review-model-v2-planned); this entry holds the reasons, what was
rejected, the simulation record and the limits of that simulation. The story for a reader of the
lifecycle is in [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#review-model-v2-planned).

**Decision: replace the one-size ladder (fixed gaps, four passes in each stage, transitions and
combos riding their own ladders) with a model where a chunk earns its way up by passes that
depend on its difficulty and the plan's length, reviews have a window instead of a day, and a
chunk's return takes a form.** It applies to a piece only when `piece.reviewModel` is `2`; pieces
in progress keep the old model until the owner presses "Update this piece's review plan", and
new pieces get the new one only when she says so.

- **Why.** The owner's own use found that the old ladder's reviews of easy early material ate the
  last weeks of a plan, and she had not realised that every transition and combo rides its own
  ladder (a 100-measure piece has about 25 chunks but about 55 things returning for review,
  more than twice the work). A simulation across 48 scenarios (below) showed today's fixed gaps
  leave the daily load lumpy and some chunks short of Holding on short plans.
- **The ten rules are numbered in Algorithms.md and are not repeated here.** The reasons for the
  ones the bullets below do not cover:
  - *Rule 1, the pass table.* Today every chunk needs four passes in each stage whatever its
    difficulty or the plan's length. The owner's table gives an easy chunk on a short plan one pass
    and a Difficult chunk on a long plan five; it replaced a first table she gave earlier the same
    day. A minutes plan reads the longest row because her word was to assume the longest plan length.
  - *Rule 2, passes.* A Full pass at 85% or more of target tempo counting double was confirmed on
    2026-11-15. Clean reps in a row (her answer, 2026-11-16) is also the substitute for the dropped
    Clean and Miss counter. A chunk never moves up on its first session, so the session that
    introduced it can never promote it, even where the table says 1.
  - *Rule 3, the next-day touch.* The design notes already promised a touch the day after
    introduction. Checked 2026-11-16: `computeTimeline`'s first-touch branch returns for any chunk
    that has a stage or a session, so the touch vanishes the moment the introduction is logged and
    the first return is four days later, and `tier1Done` is carried through the three session
    handlers but never set to true. The design conversation's run put the cost of a touch for
    Difficult chunks at about 1 to 3 minutes a day (not re-run for this pass).
  - *Rule 9, the timer alert.* It gives soft help when clean reps are not coming, without a
    one-tap error count (rejected below) and without a lower-tempo button.
  - *Rule 10, the switch.* So a piece in progress is never changed without the owner pressing the
    button, and so the model can meet new pieces first.
- **Why Holding's maximum is 30 days for every plan, and not shorter for a short plan.** The first
  version of the rule capped Holding at 35% of the plan, held to 14 to 30 days, so a one-month plan
  capped Holding at 14 days. The owner changed it: Holding is also what carries a piece into
  maintenance after the plan ends, resurfacing parts at longer gaps. Re-running with the 30-day
  maximum gave the same grid-wide evenness (0.41) and the same completion (the cap rarely binds
  inside a plan; the 75-day plans read 0.43 against 0.42). Maintenance cost, for the record (the
  design conversation's arithmetic, not re-run): a 200-measure piece is 50 chunks, so
  chunk-by-chunk reviews at 30-day gaps are about 1.7 a day, about 10 minutes a day at a third of
  the app's price and 29 at full price. That is why a clean whole-piece run-through counting for
  the chunks inside it matters (rule 5). **[Overturned 2026-11-22: a run-through counts for no chunk, so it
  does not reduce this load. See "Review model, Pass 142 build".]**
- **Why a window and not a day.** A fixed gap cannot give way to a heavy day. A window lets the
  placement put a review on a lighter day inside it and be forced only at its latest day.
  Ranges without that placement rule were worse than fixed gaps in the design conversation's
  earlier single-piece run (evenness 0.78 against 0.47; not re-run for this pass), so the two
  are one decision.
- **Why one ladder per chunk with joins as forms.** From the design conversation's scratch runs
  (104 measures, a 1.5-month plan, the app's review price; average minutes a day, then busiest
  week; not re-run for this pass): today's structure, every join on its own ladder, 110 and 165;
  joins keeping their own schedule but counting toward their chunks, 84 and 130; a join coming
  back once and then retiring, 60 and 99; never coming back, 55 and 89; the owner's own idea,
  one ladder per chunk with joins as forms in its rotation, 43 and 69. The owner's reading: a
  join's first appearance counts as a review, not as new material, and combos belong only on
  Difficult chunks' rotations. Much of the saving is that a join's first appearance is priced as
  a review; that was raised before it was decided.
- **Why a chunk moves up only on its own turn.** A join covers only part of a chunk, so credit
  from a neighbour's transition banks half a pass but cannot promote. The next-day touch likewise
  counts but cannot promote.
- **Why run-throughs start early.** A single final-day run-through was unintuitive to the owner;
  starting them when the last chunk is introduced (about halfway) and repeating every 3 practice
  days also gave the lowest load in the simulation and left the last week light. A clean one
  moves the stable chunks inside it, at any time of day. **[The last sentence was overturned 2026-11-22:
  a run-through is not a review for any chunk. The early schedule stands. See "Review model, Pass 142
  build".]**
- **Why a third of each day is protected.** The problem it answers is the one the owner met:
  reviews of old material eating the time meant for new and newly learned material. At least a
  third of each day stays for new material and chunks that have not yet had their third review;
  unused time goes back to reviews.
- **Worst first** replaces oldest-first (the owner's decision; no further reason was recorded).
  The order: last outcome, then how far below target tempo, then the earlier stage, then the
  most overdue. Pass 149 adds "ran long last time" (time compared with what is typical for that
  chunk size at the same review number: the owner's addition).
- **Rejected, with reasons.**
  - *Gaps as a share of the days remaining.* In the design conversation's run it piled work into
    the plan's final weeks (the last week at 78 to 91 minutes a day against 16 to 26) and raised
    load 45 to 90% (not re-run for this pass). The version kept measures the share against the
    plan's whole length, with a minutes plan on a 3-month basis.
  - *One-tap "how did the tries go" buckets* (to give the app a tempo-help signal). Errors would
    be under-reported; the entry field asks for the best run in a row instead.
  - *A Clean and Miss counter* for overlearning. Dropped for now (the owner, 2026-11-15); the
    substitute is requiring clean reps in a row plus the timer alert. It may return.
  - *A fourth ladder tier.* Holding already is the expanding tier.
  - *A Holding maximum of 70 days* (today's). The owner proposed a maximum around 30 (and then
    30 for every plan length, above); in the simulation the cap rarely binds inside a plan, so it
    costs the plan nothing and it is what keeps a piece resurfacing after the plan ends.
  - *A separate "light review" of stable chunks.* The owner's test instead: a stable chunk gives 2
    clean in 2 or 3 tries, or it is not that stable.
  - *A lower-tempo button on the timer alert.* The learner can record a lower tempo on the card.
  - *Changing pieces in progress without being asked.* Hence the switch.
- **Answers the owner gave (2026-11-16) that shape the build.** Clean reps must be consecutive; a
  10-minute alert rung from the fourth session on (to test); a stable chunk may be pushed back by
  up to 2 extra intervals (not 1); a review that runs past its alert still counts toward moving up
  for now; a chunk keeps earned passes when a reschedule changes the plan's length; the
  "typical run time" piece field is built with the run-through pass (142); the pass table's
  30, 60 and 90 day boundaries, each upper bound included, so a plan of exactly 30 days reads the
  first row (confirmed 2026-11-16).

**The simulation record (so a later pass can re-check it against the real code).** Re-run on
2026-11-16 for this pass against this repository's chunking and scheduling code (commit
`4912ed7`), and it reproduced the figures the design conversation had reported. The scratch
scripts are not committed. 48 scenarios: piece lengths 60, 100, 200 and 400 measures; three
difficulty mixes (mostly easy, balanced, mostly hard); plans of 30, 45, 75 and 120 days; 7
practice days a week; every pass a Full pass; review price at a third of the app's, and again
at the app's full price. "Evenness" is the coefficient of variation of daily minutes (the
standard deviation of a day's load as a share of the average; lower is more even).

| | Today's fixed gaps | The rule decided (windows as a percentage of the plan, Holding maximum 30) |
|---|---|---|
| Evenness, mean of 48 (reviews at a third) | 0.61 | **0.41** |
| Evenness, worst scenario | 1.21 | 0.70 |
| Evenness, reviews at full price | 0.65 | 0.46 |
| Busiest week against the average, mean | 1.68 | 1.39 |
| Total hours against today's | 1.00 | 1.03 (about 3% more) |
| Chunks in Holding at the end, worst scenario | 58% | 100% |
| Scenarios with some chunk short of Holding | 29 of 48 | 0 of 48 |
| Chunk visits per chunk | 5.3 | 7.1 |

By plan length (evenness, reviews at a third), today against the rule: 30 days 0.51 against
0.38; 45 days 0.54 against 0.35; 75 days 0.62 against 0.43; 120 days 0.75 against 0.47. By
piece length: 60 measures 0.81 against 0.55; 100 measures 0.64 against 0.43; 200 measures 0.50
against 0.33; 400 measures 0.47 against 0.32. Chunks in Holding at the end by plan length, today:
80% (30 days), 88% (45), 99% (75), 100% (120); the rule: 100% at every length. Piece length
matters more than difficulty mix (the three mixes read 0.40 to 0.41). The same grid for a plain
days-based range (Stabilizing 2 to 7, Settling 4 to 12 days, Holding plus or minus 40%) gave 0.42
overall. Writing the windows as a percentage of the plan wins on plans of two months or less (30
days 0.38 against 0.43; 45 days 0.35 against 0.41) and is level or very slightly worse beyond
(75 days 0.43 against 0.42; 120 days 0.47 against 0.45; the only difference there is the
percentage rule's Stabilizing window starting at 3 days and not 2). The design conversation had
called the two "identical" at about three months and over; the re-run does not quite show that.

*One figure to avoid mixing up:* Pass 140's card quotes "about 0.38 variation" for the simulation.
That is the 30-day plan's mean (0.38); the grid's mean for the decided rule is 0.41. A later pass
re-checking the real placement should compare against 0.41 (grid) and 0.61 (today), and against
the per-length figures above.

**What the simulation did not model, and assumed.** It is the design conversation's script, not
the app: it imports `generateAllChunks` and `computeTimeline` to lay out introductions and prices,
but the ladder, the placement and everything about reviews is the script's own, so it does not yet
test the real placement (Pass 140 does that). It assumed: every pass a Full pass and every
run-through clean; a run-through costs 8 minutes per 100 measures (a guess; Pass 142 adds the
real field); reviews at one third of the app's price, and at full price; a join or combo visit
priced at its own effort; the placement is "forced reviews at their latest day, then fill
toward a target load, most overdue first", where **the target load was the average daily load
of today's rules on the same piece**, not the new plan's own average (the real placement's target
is the plan's average load, so total hours may differ). **Not modelled:** the protected third of
each day; the slip of up to 2 extra intervals; Partial passes and Needs rework; the next-day
touch for a chunk whose learning session was not a Full pass (only for Difficult chunks).
**What it leaves:** a light second half, the second half's average daily load being 0.65 of the
first half's (today's rules 0.47), because all introductions end by the plan's midpoint. **It
also credited a join differently from the rule as written**: the chunk whose turn it was got a
full pass and only the neighbour half. See the open questions below.

**Open questions this decision leaves** (also in Algorithms.md; not resolved by this pass):
- *Credit on a join, and on a combo.* As above: the rule gives each chunk a join covers half a
  pass; the simulation gave the visiting chunk a full pass and only the neighbour half. How a
  combo return is credited is not stated. Both change how fast a Difficult chunk climbs.
  **Settled 2026-11-21 in Pass 141** (see [Pass 141 build](#review-model-pass-141-build-2026-11-21)): a join is half a pass each, never the visiting chunk's own turn; a combo is the
  chunk's own turn plus half a pass for each neighbour; re-measured.
- *The "second half is light" outcome.* All introductions finish by the plan's midpoint, so the
  back of a plan is light (the second half at 0.65 of the first half's load in the re-run). The
  owner has not decided whether to spread introductions later (about 65% of a minutes plan was
  suggested and is untested) or give the freed time to polish. **Owner: Pass 143**, not in that
  pass unless she decides. **Measured in Pass 143** (real code, the app's own price, a plan set by minutes per day): the second half is
  not light (1.05 to 1.20 times the first); not built ([Pass 143 build](#review-model-pass-143-build-2026-11-22)).
- *The Holding maximum is applied to the window* (the stricter reading, Pass 140's wording);
  Pass 136's card applied it to the gap.
- *Whether the protected third, the slip of up to 2 extra intervals and the plan's own average
  as the fill target hold up in the real placement.* The simulation modelled none of the three
  (above). Pass 140 measures the real placement; Pass 144 re-ran the 48-scenario grid ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).

### Review model, Pass 138 build (2026-11-16)

**Built:** the per-piece switch (`piece.reviewModel`, `null` = today's plan, `2` = the overhaul), the real next-day touch for a
piece on the new plan, the timer alert and the "in a row" wording. The rules are in
[Algorithms.md](Algorithms.md#review-model-v2-planned) (rules 3, 9 and 10, each with a "Built in Pass 138" paragraph). **Decisions
made while building, each on the owner's go-ahead to the recommendation** (she said "Go ahead" to a plan that listed them; she did not
answer the four questions one by one, so any of them can be reversed):
- **A touch the learner skips is dropped quietly** (not carried to the next practice day). It follows from the existing rule that a
  past-day review of a chunk that has a `nextDueDate` is treated as stale, not owed (`withLiveReviewStatus`), so it never counts as
  behind; the chunk's ordinary return, four days after the learning session today, takes over. Alternative not taken: carry it to the
  next practice day, which would need `computeTimeline` to know today's date.
- **The touch counts from the date the chunk was actually learned**, not the planned day, so a chunk learned two days late has its
  touch two days later. Counting from the planned day would put the touch in the past, where it is dropped as stale.
- **`tier1Done` means "the first session on a later day than the learning session has been logged"** on a piece on the new plan, set
  for any chunk then, not only one that owed a touch. Whether a touch is owed is derived (`nextDayTouchState`), so a piece switched to
  the new plan after chunks were already returned to does not suddenly owe a pile of old touches: a chunk with a later-day session
  reads as touched even where `tier1Done` was never set.
- **A done touch stays on its own day** in the plan (placed while `doneDays` includes that day), so its card and Undo stay where the
  learner logged it; undo restores `tier1Done` from the session's snapshot like every other ladder field.
- **Base practice chunks only.** Transitions and combos keep today's Tier 1 first touch on the new plan until Pass 141 turns them into
  forms. For the new plan, a never-logged **Workable** chunk is no longer promised a touch in the plan view (only a Difficult chunk
  is, the one case known before its first session); a piece on today's plan is unchanged, checked against the code before this pass on
  400 generated pieces.
- **The timer alert fires at the card's planned time, not at fixed limits (the owner's change, 2026-11-16, after the first build).** The
  design as decided had 20 minutes on a chunk's first session, 15 on the next two and 10 from the fourth, with a table in `lib/ladder.js`.
  She asked for "the initial suggested time instead of arbitrary intervals", so the alert now fires at `plannedMinutesFor(chunk)`
  (Pass 137's helper in `lib/plannedMinutes.js`, merged to `main` while this pass was open; this pass first wrote its own copy
  and dropped it for theirs), the minutes the plan puts on that card, and the table is gone. Reasons: it needs no separate hand-picked number
  (the plan's own estimate, itself a guess in Research.md, is the single source), a Workable chunk planned at 10 minutes is no longer
  allowed 20, and it will follow Pass 145's learned estimates by itself. Consequences: a Difficult 4-measure chunk now alerts at 30 minutes
  (it was 20) and a Workable one at 10; the same minutes apply to a review of that chunk; a section run-through
  has no planned time, so it never alerts (Pass 137 found the same and left the price to Passes 142 and 145). **Two follow-ups the same day, on her word:** the alert's words went
  back to "You've been on this chunk for N minutes" (a first version said "You've reached the N minutes planned for this chunk"; she
  preferred the original), and the alert has a **floor of 5 minutes** (`TIMER_ALERT_FLOOR_MINUTES`, `timerAlertMinutes` in
  `lib/scheduling.js`), so a chunk planned at 3 minutes alerts at 5. The floor is on the alert only: `plannedMinutesFor` keeps
  the plan's own price, because the card shows that number as it is. The alert is on Daily Practice cards only, not in Interleaved mode (one timer for the whole rotation, whose point is short
  turns). The "mark the exact spot" half and the "Add a focus spot" button show only where focus spots are on for the piece.
- **The review plan panel is on the Settings landing page** and shows for every piece. **Pass 144 (2026-11-23) left it there and left new pieces on the earlier plan** ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).

**Open, found while building** (none blocks a later pass; each has the owner listed):
- *The touch counts as an ordinary pass in today's ladder.* It advances `consecutivePasses` like any Full pass and cannot move a chunk
  up alone only because a stage needs more than two passes today. **Closed in Pass 139**: a touch is capped at one pass and never
  promotes, for a piece on the new plan ([Pass 139 build](#review-model-pass-139-build-2026-11-17)).
- *A touch after a reschedule's `asOfDay` is not placed for a chunk already done*, because the chunk set a reschedule recomputes from
  leaves done chunks out. Rare (a Difficult or non-Full-pass chunk logged the day before a reschedule). **Looked at in Pass 140 and left
  open** (see [that build](#review-model-pass-140-build-2026-11-19)); it was **Owner: Pass 140**, when it
  rebuilds placement.
- *Account Review words the switch from the raw field name* ("Review model", with the values "2" and "not set") if two devices disagree
  about it, because `accountSync.js`'s field list has no entry for it and that file was outside this pass's list. **Owner: Pass 144**
  (which decides the default and checks the whole model), or any earlier pass that touches that list. **Closed in Pass 144:** `FIELD_INFO` has an entry, so the question reads "Review plan: the updated plan on this device, the earlier plan on your other device" ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).
- *A non-latest session undone leaves `tier1Done` as it was* (the existing fallback removes only the record), so a touch whose
  session is undone that way still reads as touched. Same limit as every other ladder field.
- *The alert inherits the plan's own estimate* (`EFFORT_TO_MIN`, hand-picked: Research.md), so it is only as good as the planned time.
  **Owner: Pass 145** (learned estimates, and a price for a section run-through, which `plannedMinutesFor` leaves `null`; Pass 142 priced only the
  whole-piece run-through and left this one). **Pass 145 built the learned estimate (display only, [Pass 145 build](#your-own-pace-pass-145-build-2026-12-06)); a section run-through still has no price.**

### Review model, Pass 139 build (2026-11-17)

**Built:** the pass table, strong passes, the half-credit function and the per-piece override (rules 1 and 2 of
[Algorithms.md](Algorithms.md#review-model-v2-planned), with a "Built in Pass 139" paragraph under rule 2), for **base practice
chunks of a piece on `reviewModel` 2**. A piece on today's plan is unchanged: `computeLadderAdvance` gets a `null` context and
returns what it always did, checked against **160 recorded cases from the code before the pass**
(`test/fixtures/ladder-before-pass-139.json`, generated by a seeded script from commit `d141d10`, with no new keys on the result).
**Decisions made on the owner's go-ahead** ("Go ahead" to a plan that listed them with recommendations; she did not answer one by one, so
any can be reversed):
- **A strong learning session counts as two but still cannot promote**; the next-day touch always counts exactly one, strong or not.
- **Overshoot promotes and the next stage starts at 0**, nothing carried over (as today). A chunk that has enough passes but was held back
  (first session, learning day, touch) keeps them and moves up at its next own turn.
- **Settings' ladder editor shows the pass table for a piece on the new plan** (Stabilizing and Settling by Workable, Challenging,
  Difficult; the plan length it follows; "set by you" on a changed cell; "Reset to automatic"). **The two "Passes to graduate" boxes
  stay, relabelled "(Review and Focus block cards)", rather than being hidden**: transitions and combos still read them until Pass 141,
  so hiding a live setting would have been wrong. This is a small departure from the plan she approved ("replace the boxes").
- **The Holding maximum on the new plan is a separate box** (blank means automatic, 30 days; `overrides.holdingMaxDays`). **The old
  "Maximum interval (days)" box also stays visible on a new-plan piece**, because until Pass 140 reviews still use it; the editor says
  so under the box. Nothing reads the new number yet.
- **A half pass reads "2.5/4 to Building"**, and a count above what is needed is shown as full ("3/3").
- **Plan-length boundaries** 30, 60 and 90 days, upper bound included, as already recorded as confirmed on 2026-11-16.
**Decisions I made while building, not in the plan she approved** (each is easy to change; she should say if she disagrees):
- **A chunk moves up only on or after the day its next review is due (the owner's decision, 2026-11-17, option 2 of the two edge cases
  below; she chose it over leaving both as built).** The card said only "the first logged session never promotes". Built first as three
  patches (the learning day, the touch, and what a "touch" is), then replaced the same day by this one rule, which covers all of them: a
  repeat on the learning day, the next-day touch, a second attempt on the touch's day, and an early unscheduled look the day after learning
  (including for a Workable chunk, which owes no touch). Passes are still counted; the chunk moves up at its first session on or after the due
  day, however late (a late review is slack). A chunk with no `nextDueDate` (older data) is not held back. It is `sessionDate <
  nextDueDate` in `ladderContextFor`. **Consequences to know:** it is stricter than today's plan about extra practice (today four extra
  sessions on one day graduate a stage); every logged pass moves the next review out from that session, so an early look also delays the
  due day, as it always has; and a Partial pass then a Full retry the same day counts the retry but waits for the review that follows the
  Partial pass. It fits Pass 140, which places a review on any day inside its window and keeps `nextDueDate` as the earliest day.
- **What is a "touch".** The first session on a later day, for a chunk that owes one (rule 3), logged before the date its ordinary return
  was due. It counts one pass (`maxCredit`) and, being before that date, cannot promote. A session on or after the return date is the
  chunk's own turn even when the touch was skipped. Pass 138 sets `tier1Done` on the first later-day session either way.
- **Only base practice chunks use the table.** Transitions, combos and section run-throughs get a `null` context and keep
  `graduationPasses` until Pass 141. The "old graduationPasses go dormant" in the card is true for base chunks only.
  **A section run-through is not a pass for anything** (the owner asked, 2026-11-17, and it is pinned by a test): it is logged on its own
  `sr_<sectionId>` key, so no practice chunk's count, stage or sessions change; it gets no table, no strong pass and no own-turn rule; and
  it does have a rep requirement, a flat 2 clean reps in a row (Pass 27, `RUN_THROUGH_REQUIRED_REPS`). Its own `sr_` entry still runs
  today's ladder (a Full pass or Partial pass is recorded against it) and that state is read by nothing but the Cold-Start gate's "has a
  session". The whole-piece "Full run-through" has no reps at all (it logs a stop count and never reaches the ladder). Rule 5's "a clean
  one counts as one pass" for those was never built: the owner took the credit out on 2026-11-22, so "clean" needs no meaning.
- **A strong pass counts double only in Stabilizing and Settling.** In Holding the count drives how far the next gap grows
  (`intervalForStage`); doubling it would stretch the gaps before Pass 140 rebuilds them. A pass below the stage's tempo floor
  (Settling's 70%) still counts for nothing, strong or not.
- **The tempo projection on Piece Map follows the table** (`simulateTempoConvergence`'s optional fourth argument), so a Difficult chunk
  on a long plan is not projected as if it needed 4 passes. Fewer passes can make the projection longer, not shorter, because the chunk
  reaches the longer gaps sooner.
- **The setting is `ladderConfig.overrides`, never materialized.** `mergeLadderConfig` builds the config from a named key list, so the
  key is carried only when a piece already has it and a default of `null` would have changed every piece's fingerprint. After "Reset to
  automatic" the key is removed, so the piece is byte-for-byte what it was (a test pins it).
- **`ladderContextFor` lives in `lib/scheduling.js`** beside `nextDayTouchState` and `tier1DoneAfterSession`, so `App.jsx`'s two handlers
  that call `computeLadderAdvance` add one thin call each. **No new per-chunk ladder field was added**, so the three-handler and backfill
  checklist in AI-GUIDELINES did not apply; `consecutivePasses` itself can now be fractional on the new plan (Data-Model.md).
**Closes** Pass 138's open item "the touch counts as an ordinary pass in today's ladder": a touch is one pass and cannot promote.
**Checks:** 61 new tests (1,925 in all); 24 deliberate breakages, each caught by a named test (first-session guard, due-day rule
removed, the due day itself blocked, a chunk with no due date blocked, a late session blocked, touch not capped, touch cap on the return
day, 85% to 90%, `>=` to `>`, strong pass counts one, strong pass in Holding,
half credit promotes, half credit adds 1, a table cell, the 60-day boundary, minutes plans reading the first row, override ignored, reset
leaving overrides, empty overrides stored, load dropping overrides, load materializing them, a Partial pass keeping its count, the half
display, the capped display, the table read on today's plan, the table read for a section run-through); seen in a real browser on a fresh piece on the new plan at `[::1]:5173`
(the table and its plan-length sentence, "set by you" and "Reset to automatic", the saved override surviving Save and a reload, the old
piece's editor unchanged, a first session at table value 1 staying put, a second same-day session not promoting, the touch counting one
and not promoting, the chunk moving up on its own turn, a 90 BPM pass at a 100 target counting two, "2/3 to Steady" on the card and on
Piece Map). The browser run moved stored session dates back a day (test data on an empty address) to reach the later-day cases;
the app cannot be given another clock. **Seen again after the due-day change (same day):** a chunk learned yesterday, then the touch today (one
pass, stays in Introductory), then a second attempt the same day (counted, "1/1 to Building", still Introductory, which before the change
moved it up), then on its due day (moved up to Building). **Not seen:** the real preview, Safari, and a piece switched over from today's plan with history.
**Open, found while building** (none blocks a later pass):
- **Closed 2026-11-17 by the owner's due-day rule (above):** a second session on the touch's own day, and an early voluntary session the
  day after learning for a Workable chunk, no longer promote. Both were seen in the first browser run before the change.
- **`recoversTempoRatchetK` reads the count** (`passesIfCounted >= 2`), so one strong pass now restores the tempo rate and, once Pass 141
  adds half credit, so can a join. The tempo ratchet is not part of these rules; left as it was.
- **Half credit would apply to a chunk flagged for re-learning** (`addHalfPass` only looks at the stage, and a flagged chunk is in
  Stabilizing); Pass 141 decides whether it should.
- **A piece switched over from today's plan keeps its counts** and reads the table from its next pass: a chunk that already has more
  than the table asks moves up on its next own turn. This is the "keeps what it has earned" rule applied to a switch.
- **The simulation in this entry has not been re-run**; the pass table is a ladder rule and Pass 140 measures the real placement.
- Account Review words a conflict over `ladderConfig` as "Maintenance ladder settings" (one part, asked); two devices changing different
  cells of the table are one question, not two. Not changed.

### Review model, Pass 140 build (2026-11-19)

**Built:** review windows, placement on the lightest day, the protected third, the slip and worst-first order (rules 6 to 8 of
[Algorithms.md](Algorithms.md#review-model-v2-planned), each with a "Built in Pass 140" paragraph), for **base practice chunks of a piece on
`reviewModel` 2**. A piece on today's plan is unchanged: **14 recorded pieces from the code before the pass** (`test/fixtures/timeline-before-pass-140.json`,
generated by a seeded script from commit `4082e91`, played forward with passes, partial passes, fails and missed days, days and minutes plans) give a
timeline and due lists identical to before (`test/review-windows.test.mjs`); `computeDueReviews` adds no key to any of their items.
**Her answers to the plan (2026-11-19):** a review inside its window reads just "Ready to review", with the latest day only as a discreet tooltip; the stop
rule is "an average evenness worse than 0.45 is bad" (the measured average is 0.41, so the pass stands); fold in Pass 138's open item only if it is small
(it is not: below); change the ladder editor's helper sentences.
**Her answers to the hand-off (2026-11-20):** keep the near-tie widening as shipped (`PLACEMENT_NEAR_TIE_SHARE` 2); keep the protected third for now **and log it to
revisit** (below); commit; she has not switched any real piece to the new review plan.

**What was measured (the card's check on the real code), 48 plans** (4 piece lengths, 60 to 400 measures; 3 difficulty mixes; 30, 45, 75 and 120 days;
7 practice days a week; the learner does everything on the plan and every pass is a Full pass; reviews at the app's own price; evenness is the spread of
the days' minutes over their mean, the design simulation's measure), same plans on today's rules and on the new plan:

| | today's rules | new, strictly the lightest day | new, as shipped (near ties earlier) | new, always the earliest day |
|---|---|---|---|---|
| mean variation of the daily load | 0.466 | 0.407 | **0.410** | 0.441 |
| chunks in Holding at the plan's end | 51% | 91% | **98%** | 100% |
| lowest plan's Holding share | 0% | 73% | 84% | 100% |
| busiest week against the average | 1.58 | 1.53 | 1.51 | 1.54 |
| total hours against today's | 1.00 | 0.98 | 1.01 | 1.12 |

By plan length, variation (30, 45, 75, 120 days) today 0.43, 0.43, 0.48, 0.53; as shipped 0.36, 0.38, 0.43, 0.47. Holding today 0%, 12%, 92%, 100%; as shipped
100%, 99%, 91%, 100%. In 47 of 48 plans the new plan is more even than today's. **The design simulation's 0.41 against 0.61 is not comparable** (and its
"identical at 3 months" was already found not to reproduce, above): the real code also carries every transition and combo on its own fixed gaps, and has no
joins (141) or early run-throughs (142), so today's rules read 0.47 here, not 0.61. **What the simulation could not say and this did:** the protected third
costs evenness (0.407 with it, 0.380 without, on the literal placement), and the slip rarely acts; placement variants (earliest day under the target, ties
within 10% or 25% of the lightest day) all landed within 0.401 to 0.412, so the card's rule was kept in form.

**Decisions made while building, none in the plan she approved** (each is easy to change; she should say if she disagrees):
- **Near ties go to the earlier day (`PLACEMENT_NEAR_TIE_SHARE` = 2), a widening of the card's "ties to the earlier day".** The strictly-lightest rule left
  91% of chunks in Holding (82% on the 75-day plans, below today's 92% there). Taking the earliest day whose load is within two average
  days' worth of minutes of the lightest day gives 98% at 0.410, for 1% more time. Always taking the earliest day gives 100% but 0.441 and 12% more time. **Setting
  the constant to 0 restores the card's rule exactly** (a test pins both).
- **One pass over what is known, not day by day.** The plan only knows each chunk's NEXT review, so reviews are placed in one pass after everything else
  (introductions, touches, transitions, combos and reviews with no window): nearest latest day first, worst first on ties, each on the lightest (near-tied
  earliest) day of its window, with the protected third and the slip as in rule 7. The design simulation's "fill each day up to a target" was not rebuilt:
  its target was the average load of the whole run, which this plan cannot know. **The target is the average daily minutes over the practice days still
  ahead, counting each chunk's next review at its earliest day**; scaling it by 1.25, 1.5 or 2 moved the variation by less than 0.01.
- **The plan reads today's date (`computeTimeline(piece, chunkSet, { asOfDay })`)** because a review may sit on any day inside its window but not on a day already
  gone, and `computeTimeline` had no clock. Only a piece on model 2 reads it (default `elapsedDay`); a piece on today's plan never does, so its timeline is still
  a pure function of the piece. `App.jsx`'s timeline memo gained the date as an input. **A cost:** the placement of a review can move when other days change
  (the existing smoothing already nudges reviews up to two days); to be watched in use.
- **`dueByDate` is ABSENT when there is no window and never stored as `null`**, unlike the checklist in AI-GUIDELINES ("backfill null"). The checklist's reason is
  the import comparison (`LADDER_STATE_FIELDS`), which already reads a missing key and a null as the same, and a null on every entry would change every piece's
  fingerprint and upload every piece again. `effectiveDueByDate` reads it defensively (absent, equal or earlier than `nextDueDate` = the same day).
- **The Holding gap grows with the passes in a row (`consecutivePasses` after the session)**, so a Partial pass in Holding returns it to the first gap, and the
  old `effectiveness` multiplier (0.6 / 1 / 1.4) no longer acts on these chunks. The card did not mention either.
- **A review whose window is open is "available", not "due", in the due list**; `mergeLiveDueReviews` forces only the due ones onto today, so an available review
  stays where the plan put it. The past-plan lists show both ("Ready to review"; Master Agenda says "ready to review" when none is due yet). The tempo projection on
  Piece Map takes the middle of each window (neither its earliest nor its latest day is the usual one).
- **"Established" means four logged sessions** (the learning session and three reviews), my reading of "has had its third review"; fewer is protected.
- **The simulation of two devices (`test/pieceMerge.test.mjs`) now runs every other seed on the new plan and checks the window's latest day.** The existing
  simulation never produced a window, so a re-break (the union merge dropping `dueByDate`) first passed all 300 runs; it was a hole, as the rule says. After the
  new invariant (the combined record's `nextDueDate` and `dueByDate` both come from the side that practiced last) the same break fails two runs. Green at seeds 1 to
  3,000 and 1 to 1,000 (`SIM_RUNS=3000`).
- **Smoothing keeps its old role** for transitions, combos and reviews without a window; windowed reviews are not smoothed (the placement already looks at the load).

**What this means for later passes:**
- **Pass 141** (joins as forms): transitions and combos still have single dates and old gaps, and they are the part of the load the placement cannot move. When they
  stop being tasks, re-run the measurement (`test/review-windows.test.mjs`): the 0.41 here will move.
- **Pass 142/143** (143 built 2026-11-22, and it measured the opposite for minutes plans: see [Pass 143 build](#review-model-pass-143-build-2026-11-22)): the "second half is light" structure is still there (variation by plan length rises from 0.36 at 30 days to 0.47 at 120); nothing here spreads
  introductions later.
- **Pass 144**: re-run the 48-plan grid with joins and run-throughs; the harness is `test/review-sim-helper.mjs` and takes minutes of work to extend. **Done in Pass 144** ([Pass 144 build](#review-model-pass-144-build-2026-11-23)): evenness 0.374, Holding 0.908 (worst plan 0.733).
- **Pass 149** ("ran long last time") goes between the tempo gap and the stage in `compareReviewPriority`.

**Open, found while building** (none blocks a later pass):
- **Pass 138's open item stays open: a next-day touch after a reschedule's `asOfDay` is not placed for a chunk already done.** It is not a few lines in the same
  function as the placement: it would need `computeEffectiveTimeline` to place a touch for chunks outside the remainder, snapped off rest days, and not twice where
  the ordinary return lands on the same day. Rare. Owner: none yet (the next pass that touches `computeEffectiveTimeline`).
- **After a reschedule, reviews of chunks learned before it reach the plan only through the live due list, and now only from their LATEST day.** The remainder's chunk
  set leaves them out, so they were always list-only, but a review used to show from its due date and now shows "due" from its latest day (a few days later). The
  due list itself still shows them as "available" in the past-plan view; mid-plan after a reschedule they are only merged once due. Owner: none yet; the fix is
  to merge "available" items whose chunk the reschedule left out.
- **A review's placement can move between days as the other days change** (above). The ladder never reads where a review was placed, only the logged outcome, so
  nothing is lost; the card the learner sees is today's.
- **Holding is below 90% on 5 of the 48 plans, all of them 75 days long** (84% to 88%: a 60-measure and a 200-measure plan of mostly easy chunks, and 60, 200 and 400 measures of mostly hard ones); today's rules are below 100% on 35 of the 48. A plan of 61 to 90 days reads the 3, 4, 4 / 3, 4, 5 rows of the pass table and a window of 3 to 12 days, and chunks introduced late in the first half run out of days. **Re-measured in Pass 144, after joins stopped being tasks: 22 of 48 plans are below 90% (all on 45 and 75 day plans), 7 below 80%, and the cause is the join rule** ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).
- **The protected third as built costs about 0.03 of evenness** (0.407 with it, 0.380 without, on the literal rule). It follows the owner's rule; whether it is worth
  that is hers. **Her word, 2026-11-20: keep it for now, and REVISIT it.** Owner: the Pass 144 re-run of the 48-plan grid (with joins and run-throughs in), or
  sooner if she asks; the comparison to make is the same grid with the third held back and not, and the lever is the `Math.max(target / 3, ...)` term in
  `placeWindowedReviews`. **Done in Pass 144: the cost is now 0.011 of evenness (0.372 with it, 0.361 without) and 0.006 of Holding; kept as it is** ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).
- **Tolerance is a tuning number with no study behind it** (Research.md). It was chosen from five values on the one grid. **Kept as shipped on her word, 2026-11-20.**
- **A device on the previous version** (a tab or phone left open) logs a chunk of a piece on model 2 with its own single date: its handler copies the old entry,
  so a stale `dueByDate` stays beside the new `nextDueDate`. `effectiveDueByDate` ignores one that is not later than `nextDueDate`, but one that is would read as a
  window up to a few days too wide, until a device with this version next logs that chunk. Nothing is lost.

**Checks:** 121 new tests (`test/review-windows.test.mjs`; 2,046 in all), the recorded-before fixture, the 48-plan measurement inside the suite, the two-device
simulation extended and green at seeds 1 to 3,000 and 1 to 1,000 (`SIM_RUNS=3000`). **34 deliberate breakages of the code, all caught** (the windows' shares and
limits, `dueByDate` never written, stored as null, trusted when stale, not restored by undo, carried by the snapshot for every piece, placement ignoring the earliest
day, today, the lightest day, ties, closed windows, the forced latest day, the protected third, a third not held back, the slip, the near-tie allowance (0 and
1000), an available review forced onto today, status missing, days late from the wrong day, worst-first order and its steps, "Ready to review" turned into "Overdue",
no latest day in the tooltip, the import merge keeping a stale window, a window given to today's plan in three ways). **Three needed a new test first** (a third
held back when protected work is small; the tempo gap before the stage; a piece switched back to today's plan with a window left on a chunk), and one more in the
simulation (the union merge dropping `dueByDate` passed all 300 runs until the check on the combined record's two dates was added). **Seen in a real browser** on a
throwaway piece at `[::1]:5173` (eight days in, today day 9): a review whose window opened today read "Ready to review" with "Due by Nov 24" in the tooltip; a
transition read "due today" as before; logging that review moved it to Settling with a window of 4 to 12 days (`nextDueDate` and `dueByDate` saved, the card's "Go to
next scheduled practice" pointing at Day 13, the window's earliest day), and both survived a reload; a new chunk logged on a future day got its Stabilizing window
(2 to 7 days) and Undo put both dates back (the `dueByDate` key removed); Master Agenda showed the day without error; no console errors. **Not seen:** the real preview,
Safari, Interleaved mode and the revival reassessment (whose card lines were changed and only built), Piece Map's "Next review" tooltip, a rough or lost flag on a chunk
with a window (`handleSetFlag`'s two new lines have no test; `App.jsx`'s handlers cannot be tested), a rescheduled piece on the new plan, a piece switched over from
today's plan with history, and a real day-by-day run in use.

### Review model, Pass 141 build (2026-11-21)

**Built:** rule 4 of [Algorithms.md](Algorithms.md#review-model-v2-planned): for a piece on `reviewModel` 2, transitions and combos are no longer
tasks, and a base chunk's return takes a form (the chunk, a join with a neighbour, a combo for a Difficult chunk). The rules, the files and the
readers decided are in the "Built in Pass 141" paragraph under rule 4 and the "One consequence" paragraph there. A piece on today's plan is unchanged
(the 14 recorded timelines of `test/review-windows.test.mjs` still match; no ladder code path for it changed).
**Her answers (2026-11-21):** "go with your picks" to the two credit questions the design left open, and "yes touch extra readers".
**The picks, and the principle behind them** (credit follows how much of a chunk was played): a join is half a pass for each of its two chunks, including the
chunk whose return it is, and is never that chunk's own turn (so it cannot move it up); a combo is the visiting chunk's own session (it can move up) and half a
pass for each neighbour. She also asked where the other half of a pass comes from: nothing supplies it; half passes bank in the neighbour's running
`consecutivePasses` (it can read 2.5) and the move up still needs a Full pass on the neighbour's own return.

**What was measured (the card's check, on the real code), the same 48 plans as Pass 140** (the learner does everything on the plan and every pass is a Full pass;
the harness `test/review-sim-helper.mjs` now logs a return in its form, through the same `prepareReturn` the app uses):

| | today's rules | Pass 140 build (joins still tasks) | **Pass 141, her picks** | variant: a join gives the visiting chunk a full pass |
|---|---|---|---|---|
| mean variation of the daily load (lower is more even) | 0.466 | 0.410 | **0.385** | 0.378 |
| chunks in Holding at the plan's end, mean | 51% | 98% | **90%** | 97% |
| chunks in Holding, the worst plan | 0% | 84% | **72%** | 80% |
| busiest week against the average | 1.58 | 1.51 | **1.49** | 1.48 |
| total hours against today's | 1.00 | 1.01 | **0.44** | 0.43 |

By plan length (30, 45, 75, 120 days), variation 0.286, 0.342, 0.403, 0.510 (today 0.426, 0.429, 0.475, 0.534) and Holding 100%, 81%, 80%, 98% (today 0%, 12%,
92%, 100%). More even than today's in 44 of 48 plans. **Her stop rule from Pass 140 (an average evenness worse than 0.45 is bad) holds: 0.385.** The hours fall to
0.44 of today's because a transition and a combo no longer have an introduction and a ladder of their own (a 100-measure piece had about 25 chunks and 55 ladder
items). **What her pick costs, said plainly:** Holding at the plan's end drops from 98% to 90% (72% in the worst plan, a 45-day or 75-day plan of 400 measures),
because one return in three is a join that cannot move its chunk up and gives it only half a pass. The variant in the last column (the simulation's version: a join
is a full pass for the visiting chunk and half for its neighbour) keeps 97%; it is a one-line change in `formCreditPlan` (`visitorMaxCredit` and
`visitorCanPromote`), and the harness measures it the same way. She has not been asked to choose again; this is information for her.

**Decisions made while building, none in the plan she approved** (each is easy to change; she should say if she disagrees):
- **A repeat is a make-up, not a step.** A return that was not a Full pass is repeated as the plain chunk (as I said in the plan), and `rotationState` does not let
  that repeat move the rotation either way, so a failed join still leaves the join to come after the chunk is played again. (The first version counted the repeat
  as a step and skipped the join.)
- **A Full pass on a join also steps the visiting chunk's tempo and restarts its window** like any return (it runs `computeLadderAdvance` with its credit capped at
  0.5 and promotion off), so `practiceBPM` moves on a join pass. A join that is not a Full pass runs no ladder at all: no date moves, no tempo moves, the chunk stays owed.
- **A neighbour is "introduced" when it has anything logged or a ladder stage**, read from progress alone, so the form needs no timeline. Credit only reaches a neighbour
  in Stabilizing or Settling (`addHalfPass`); a neighbour in Holding or with no ladder is given nothing and nothing is recorded for it.
- **No new ladder field.** The form is derived from the sessions, so none of the three session handlers' hand-maintained field lists, the storage backfill or
  `LADDER_STATE_FIELDS` needed a change (checked). What is new is on the SESSION: `form`, `partnerIds`, `partnerCredits`, all optional and absent elsewhere
  ([Data-Model.md](Data-Model.md)).
- **Pricing by form** reaches the timeline (a review's minutes and the placement's load), `computeDueReviews`/`computeDueOnDate` and the card. The next-day touch is priced as the
  chunk (the first return is the chunk form). In a rescheduled remainder the chunk set is a filtered one, so a join whose neighbour is missing from it is priced as the chunk
  while the card (built from the full set) can show the join: a small mismatch in minutes, never in credit.
- **Revival and the day estimate were left alone on purpose** (see "Not done" under rule 4).
- **Three existing tests changed, each for a stated reason:** Pass 138's "transitions keep today's first-touch rule on a piece using the new plan" now asserts they have no
  task (and that today's plan still places them); Pass 140's "a chunk with no window is placed on its day as before" allows the existing smoothing pass to nudge a review up to
  two days (it now does, because there are no connectors to share the load); Pass 140's Holding-and-hours test now reads 0.85 mean, 0.65 worst and hours between 0.3 and 0.7
  of today's, with the old figures in its comment.

**Found by the independent review (Quincy Jones, 2026-11-21) and fixed before commit.** *P1:* Daily Practice listed no due review at all for a piece on the new plan. `TodayTab` calls
`computeDueReviews(piece, { all: chunks }, today)` and Week view `computeDueOnDate(piece, { all: chunks }, ...)`, a set with only `all`, and the first version read `chunkSet.practiceChunks` for a
piece on the new plan and found nothing (the message read "Nothing due today", a finished-plan piece with three overdue reviews). Every test passed a full chunk set, so none could see it. **Fixed
in `lib/reviewForms.js`'s `completeChunkSet`** (a missing `practiceChunks`, `transitions` or `combos` is cut out of `all` by kind), called at the top of `computeDueReviews`, `computeDueOnDate` and
`nextReviewForm`; five new tests call them exactly as the two screens do, and two of them fail if the call is dropped (checked). Seen again in the browser on a finished-plan test piece on the new plan:
Daily Practice read "Due today: 3h 5m planned" with ten cards (nine joins and one Focus block, each saying which measures to play), a Focus block logged as a combo (the chunk moved up to Settling,
each neighbour got half a pass and no session, the Difficult chunk's own count 2.5 to a move up), and Week view listed today's reviews and the next one as "Ready". *P2s, now stated:* **the fall to 44% of today's hours and
to 90% of chunks in Holding is the owner's credit rules at work** (a join is half a pass each and never a chunk's own turn), and a real learner may do less joining than the simulation, which does
every task listed; the three limits of Pass 140's whole-plan test were loosened for it (Holding mean 0.95 to 0.85, worst plan 0.80 to 0.65, hours 0.85 to 1.15 of today's replaced by 0.3 to 0.7).
**Pass 140's own "98% against 51%" is the figure with joins still tasks**; with joins as returns it is 90%, and the review reports that Pass 139's smaller pass counts alone gave about 89% there (not
re-measured here). The two-device loss of a half pass and the proposed "join" wording are logged below.

**Open, found while building** (none blocks a later pass):
- **A half pass can be lost when two devices both changed the neighbour.** It lives in the neighbour's `consecutivePasses`, not in a session, so `unionProgressEntries` takes the
  ladder state from the side whose latest judged session is later; the other side's half pass can drop. It never invents credit (the loss is conservative). The seeded merge
  simulations do not produce forms; one unit test checks that tagged sessions survive a union. Owner: none yet.
- **A Partial pass or failed join changes no ladder, but it is still the visiting chunk's latest session**, so confidence and Rule 8's "last outcome" ordering read it. That may
  put a chunk first in the worst-first list for a join that went badly. Left as is.
- **Undo of a review is not reachable from the card** (a logged review's card turns read-only once its next date moves on, Pass 90, for every review and every plan). The
  function-level reversal is tested and the handler's code was read, but a click on it was never seen. If that is ever fixed, the handler already reverses both chunks.
- **Wording is proposed:** "Today's review is a join: play mm. 23 to 26, where this chunk meets its neighbour. A Full pass counts as half a pass for each of the two chunks.",
  the Focus block sentence, and Piece Map's "Next review: a join, mm. ...". She has not seen it on a real device.
- **Pass 144** re-runs the grid with run-throughs; the harness is ready to take a variant for the join credit. **Done in Pass 144:** a visiting chunk given an ordinary session on a join (the neighbour still half) reaches Holding 0.979 against 0.908 ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).

**Checks:** 2,075 tests pass (29 new in `test/review-forms.test.mjs`, 3 existing ones changed as listed above); the merge simulations stay green at seeds 1 to 3,000 and 1 to 3,000
(`SIM_RUNS=3000`, 229 tests, piece and technique). **Seven deliberate breakages, each caught by a named test** (a join that can promote, a join that gives its neighbour nothing,
Undo ignoring that the neighbour moved on, a join that is not a Full pass still running the ladder, `isPlanActuallyComplete` counting connectors again, the timeline placing
transitions again, the due list listing connectors again); the source was verified byte for byte after each. `npm run build` succeeds (it needed `npm ci` in this worktree).
**Seen in a browser on a fresh test piece on the new plan (the dev server, not her data):** Daily Practice showed "Today's review is a join: play mm. 23 to 26" on a review
card with the form's own price (25 min planned); logging it with 4 reps at 75 BPM saved a session tagged `form: join` with `partnerIds` and `partnerCredits`, the visiting chunk went from
2 to 2.5 and its window moved, the neighbour went from 2 to 2.5 with no new session and its dates untouched, and a reload read the same from storage; Piece Map's chunk detail said
"Next review: this chunk" after the join and no longer listed joins under "Related chunks"; no console errors. **Not seen:** a Focus block card and a Partial pass on a join in the
app (both unit-tested), Undo by a click (not reachable, above), Safari, a phone, a piece rescheduled on the new plan, a revival of a piece on the new plan, and her own pieces
(none is on the new plan).

### Review model, Pass 142 build (2026-11-22)

**Built:** rule 5 of [Algorithms.md](Algorithms.md#review-model-v2-planned), for a piece on `reviewModel` 2 only: early whole-piece run-throughs, a
"Typical run time at target tempo" field, a price for a run-through, and a "how did that feel?" number from 1 to 10. The rules and the files are in the
"Built in Pass 142" paragraph under rule 5. A piece on today's plan is unchanged (the 14 recorded timelines of `test/review-windows.test.mjs` still match,
and no day of such a piece carries a new key).

**The owner's decision that changed the pass (2026-11-22, before the build): a run-through is not a review for any chunk.** The design had a clean run-through
give one pass to every chunk past Stabilizing whose last visit was at least its stage's earliest gap ago, and restart that chunk's window; the pass card carried
it and the plan summary of the same day repeated it. She said: "Don't have full piece runthroughs count towards reviews." It was replaced by a number she asked
for ("add an inconsequential 'how did that feel?' with numbers 1-10, and if there was a previous runthrough, that runthrough's number"). **What this removed:**
the credit step, the flag handler's clawback, the ladder and `maintenance.js` changes, and the two decisions about what "clean" means and whether a run-through can
move a chunk up (both moot). **What it did not remove:** the early schedule, the typical run time field and the price.

**Her go-ahead and picks (2026-11-22):** "go", on a plan that stated these defaults, which she did not change: the new field settles by the most recent change
(`RECENCY_FIELDS`; she had said a new piece field is asked until she says otherwise, and this pick is her saying it for one field, like `targetBPM`); a section
run-through's price is left to Pass 145; the first run-through is the practice day after the last introduction; one that would fall on the last practice day is
dropped; it sits on top of that day's other work; "your current tempo" is the measure-weighted average of the chunks' tempos; the median of logged run-throughs is used
as it is; the number is one per run-through, 1 to 10, with a "1 is rough, 10 is great" hint; Progress's history line is unchanged; a piece on today's plan gets no
rating and no price on its final-day card.

**Decisions made while building, none in the plan she approved** (each is easy to change; she should say if she disagrees):
- **Not a new day type.** The pass card said "a new day type in `computeTimeline` (the consolidation day is the model)". It is a `runThroughMinutes` field on an
  ordinary `learning` day instead, because the run-through sits on top of the day's other reviews, and a new type would have hidden every other task on the day
  from every place that reads `type === "consolidation"` (seven files) and the many that read "learning". The final day is still the only `consolidation` day.
- **Never owed, never behind.** `classifyDayCompletion` and the behind count read only the three id lists, so a skipped run-through can never make a day or a
  piece "behind". Nothing was written for this: it is the shape, and a test pins it.
- **Rounded to whole minutes, at least 1, in the plan.** A price that moved by seconds with every logged session would move the day's other work (the placement of
  windowed reviews reads each day's load) for no reason.
- **The price is read from progress, so the plan moves a little as tempos rise** (a typical run time is scaled by target tempo over current tempo, never below the
  run time). Early on, before the chunks have tempos, it is the run time as it is.
- **"Previous run-through" means the latest earlier plan day with a number**, and an unrated one is skipped (it says nothing about how it felt). A second attempt on
  the same earlier day wins over the first.
- **The rating is on the new plan only**, as the plan she approved said. Showing it on a piece on today's plan too is a one-line change (`onNewPlan` in
  `RunThroughLogger`, `DayChecklist.jsx`).
- **An existing test changed, for a stated reason:** `test/settingTimes.test.mjs` pins the exact list of settings the most recent change settles (her approved list);
  `typicalRunSeconds` was added to it.

**What it costs in time, measured on the real code (not a simulation of a learner: the plan as designed, every task listed, the guess price of 8 minutes per 100
measures):** 16 plans (60, 100, 200 and 400 measures; 30, 45, 75 and 120 days; balanced difficulty; 7 practice days a week). Run-throughs per plan 5, 7 to 8, 12 to 13
and 20 to 21 by plan length. **Time added: about 2.5 minutes per practice day on average, and it grows with the piece (0.8 to 0.9 for 60 measures, 1.3 to 1.4 for 100,
2.5 to 2.7 for 200, 5.0 to 5.3 for 400), because the price is per measure. As a share of the plan's planned minutes: 6% to 7% at 30 days, 8% to 10% at 45, 13% to 16% at
75 and 21% to 23% at 120, mean 12.7%.** Longer plans carry more of them because the back half of a new-plan piece is light and the run-throughs keep coming every 3
practice days all the way to the end. The price is the guess; a real run time will change it. **This is the cost of taking the credit out**: the design's argument that a
clean run-through would reduce the review load (the Holding maintenance estimate of about 10 minutes a day at a third of the app's price, 29 at full price, for a 200-measure piece)
no longer applies, and the run-throughs only add. **Owner: Pass 144's whole-model check**, which should also look at whether every 3 practice days is the right rhythm now
that a run-through gives nothing back (`RUN_THROUGH_EVERY_PRACTICE_DAYS`, a guess, Research.md); a longer rhythm is a one-line change. **Pass 144 corrected the percentages above and kept 3:**
the 6% to 23% is a share of the plan as first drawn; against what a learner really spends it is 1.6% to 3.3% ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).

**Open, found while building** (none blocks a later pass):
- **FIXED after review (Quincy Jones, 2026-11-22), on the owner's word: `WeekView`, `TimelineTab` and `OverviewTab` day cards showed a run-through's minutes with no line for it**
  (Overview read "Nothing scheduled" next to 10m). Each now names it (a "Run-through, whole piece" chip; "whole-piece run-through" in Overview's week list), and a day with only a
  run-through is no longer described as empty. These three files were outside the pass card's Touches list; she approved adding them.
- **A past day that a reschedule swept shows "Tasks rescheduled" and not its run-through card** (`classifyDayEmptyState` says "rescheduled" when every task moved,
  and a run-through is not a task). A run-through logged on such a day stays in `__consolidation__` and in Progress's history.
- **FIXED after review (Quincy Jones, 2026-11-22), on the owner's word: revival's stop-count trigger read every `__consolidation__` session**, so once a plan was complete an early
  run-through with more than 5 stops (normal for a piece not yet learned) fired "A recent run-through needed more than 5 stops". An early run-through's session now carries
  `early: true` and `computeRevivalTriggers` skips it; the final day's run-through and sessions saved before this (no mark) count as before. Chosen over "recent only" because
  a mid-plan run-through is never a sign a piece needs revival. `lib/revival.js` was outside the pass card's Touches list; she approved it.
- **A device on the previous version** drops `typicalRunSeconds` and the `feel` number when it saves a piece (an unknown key may or may not survive an older build's
  whitelisted writes); not tried here.
- **The minutes-per-day day count (`computeDaysNeededForMinutesPerDay`) does not know about run-throughs** (Pass 143 owns it; **built in Pass 143**, which counts them: [Pass 143 build](#review-model-pass-143-build-2026-11-22)), so a minutes-mode plan on the new
  plan can run a little over its daily budget on a run-through day.
- **Wording is proposed:** "Whole-piece run-through", "Play through the whole piece. It is practice, not a review: it does not change when any chunk comes back.",
  "How did that feel? (optional)", "1 is rough, 10 is great. Last run-through: 7 (Nov 18).", "Planned: about N min at your current tempo". She has not seen it on a real device.

### Review model, Pass 143 build (2026-11-22)

**Built:** the day count of a plan set by minutes per day, for a piece on `reviewModel` 2: the plan is played forward with a simulated
learner and the shortest length that fits the budget is used, with a six-month limit and an alert. Rules, files and the seeded report:
[Algorithms.md](Algorithms.md#minutes-plans-on-review-model-2-pass-143). A piece on today's plan is unchanged (44, 75 and 152 days
recorded before the pass; a test).

**The card's starting assumption was wrong, and it changed the pass.** The card (and Pass 136's note) said the earlier rule
overestimates for the new plan, so a plan came out too long with a nearly empty second half. Played forward with the real code it is the
opposite: the rule gave the same length at 30 and 60 minutes a day (it counts joins and focus blocks as items, each costing more than the
budget) and a plan averaging 52 minutes a day on a 30-minute budget. The honest length at the app's own price is much longer (100 measures at
30 minutes a day does not fit in six months). Presented to the owner with the numbers before building.

**Her answers (2026-11-22).** (1) "use recommended as long as the length will go down after 145": the condition is not met by the roadmap
(Pass 145 is display only and changes no plan; Pass 148 is opt-in at create or reschedule), so she was told, with how the length would move
if the price of a return fell, and said "build it anyway". (2) "make 6 months the upper limit before showing an alert": built as a plan
capped at 183 days with the alert, and the earlier 3-month note replaced by it for a piece on model 2 (my reading; she can say if she
meant otherwise). Her picks 3 to 5 were not answered one by one and were taken as recommended: introductions are not spread later (the
measured second half is not light), the stated margin is on the average (a per-day cap cannot hold), and the days-mode "min/day needed"
figure is left for Pass 144. The new file `src/lib/minutesPlan.js` was accepted in the same message.

**Decisions made while building, none in the plan she approved:**
- **Playing forward, not a second formula** (the card's preference), and **bisection, not a weekly walk.** A walk down from six months was
  built first to answer the jitter in "fits" (below); on 22 budgets it was no steadier and cost more simulations, so it was dropped. The
  test of "a longer plan always fits" was written first and failed on the walk too: it cannot be promised.
- **A new module, and `reconcileMinutesPerDaySchedule` takes an optional second argument** (the count to use). The simulation needs
  `maintenance.js`, which imports `scheduling.js`, so it cannot live in `scheduling.js` without a circular import; the one-argument call is
  byte-identical, so the floor exists once. **Two files outside the card's Touches list changed by one import line each**
  (`storage.js`, `pieceMerge.js`: they call the new function); a test fails if either calls the old one directly.
- **The learner is perfect and the tempo is constant** (no strong passes): the SHORTEST plan. Stated in the code and the docs.
- **Strict average, no leeway.** *(Changed 2026-12-01: she chose a 10% leeway; see "Review model, Pass 144 build", "The minutes plan's leeway".)* The three seeded pieces (of nine) that did not fit were 2% to 44% over; a 10% leeway (the band the scheduler uses for
  a minutes plan) would turn the nearest into fits (100 measures at 30 minutes a day averaged 33 at six months). Hers to decide; see below.
- **The cost:** 0.1 to 1.3 seconds the first time a model-2 minutes piece loads (60 to 400 measures), remembered per structure after. The pass's
  review timed it again on a busy machine: 0.3 to 0.6 seconds at 48 to 100 measures and about 1 to 2 seconds at 400, once per structure and again
  on each structure edit in Settings. It runs on the load path, so a first load of a big piece waits for it. **Not deferred** (keeping the stored
  length until the search finishes would need an asynchronous load, which is a larger change); no model-2 minutes piece is real yet. Revisit if
  one is slow on a real device.

**Open, found while building** (none blocks a later pass):
- **Fixed after the pass's review (2026-11-22): switching a minutes piece to the new plan, or back, now re-derives its length at once**
  (`handleSetReviewModel` goes through `pieceWithReviewModel`, `lib/minutesPlan.js`; a piece planned by days gets the switch and nothing
  else). It was a bare `reviewModel` write, so Settings showed the old length until the next load or save. This went into `App.jsx`, outside
  the card's Touches, on the review's request; the logic is in `lib/` so six tests could pin it (the length after a switch equals what a reload
  gives, both ways; the reschedule floor holds across a switch; the failing-simulation fallback; the handler must use the function), each
  caught by a deliberate breakage.
- **The days-mode "At least N min/day needed" figure still counts joins and is introduction only** (Pass 144; **fixed in Pass 150**, [Pass 150 build](#review-model-pass-150-build-2026-12-04), display only). Real plans cost 2 to 4 times it. **Measured in Pass 144 and left: dropping the joins would move it further from the real load, not closer** ([Pass 144 build](#review-model-pass-144-build-2026-11-23)).
- **A longer typical run time shortens the plan** (60 measures at 60 minutes: 126 days, 105 with a 10-minute run, 80 with 30): the real
  placement fills toward the plan's average load, so heavier days bring reviews earlier. Real behavior of the placement, but odd to read.
- **Fitting is jittery in the plan's length near the shortest** (a length can fit where the next one does not), so a length is "one that
  fits", not "the shortest ever"; a test pins what is promised and a search test pins the top-of-range guard.
- **The lengths are all about the price of a return.** Nothing in 145 to 148 lowers them by itself; a change to `EFFORT_TO_MIN` or to how a
  return is priced does, at the next load. Pass 146 (scoring against her backup) is what would say whether the price is too high.
- **The 14-day auto-extension and `isPlanActuallyComplete`'s minutes rule are untouched** and still decide what happens when a real plan runs
  out; a real learner is slower than the simulated one, so a plan at the edge will usually extend.
- **A device on the previous version re-derives the OLD length for a piece on the new plan planned by minutes** (a phone or tab left open): on its next load or save it
  writes the earlier rule's day count, and the newer device's merge-then-reconcile writes the new one back. Only a piece on `reviewModel` 2 in minutes mode is affected, and
  none is real yet; it ends when both devices are on this version. Not tried.
- **Changing the measures, the difficulty grid or the chunk size in Settings re-runs the search for a piece on the new plan planned by minutes:** about 0.1 to 0.5 seconds at 100 to
  200 measures and about 1 second at 400, once per distinct change (remembered after), so rapid clicking on a big piece's difficulty grid can feel slow. Not measured in a browser.
- **Wording is proposed:** "This plan will not fit in 6 months at this pace", "At 15m/day, this piece needs more than 6 months at the app's
  current time estimates. The plan is set to 6 months, ending around May 23, and some days will run longer than 15m. If you want to have it down
  sooner, increase your daily practice estimate.", "More than 6 months needed at this pace, so the plan is set to 183 days, around May 23". Seen in a
  browser on a test piece (a throwaway address, not hers); she has not seen it on a real device.
- **Found in the pass's independent review (2026-11-22, no P1).** Jitter, measured: a 100-measure piece learns inside a 117-day plan, not a
  126-day one, and again at 135; one minute of budget moves the length by up to 10 days (budget 33: 182 days, 34: 172, 35: 164). Kept for Pass 144
  together with the strict-or-10%-leeway question. **For her: 100 measures at 30 minutes a day now reads "will not fit in 6 months" (the earlier
  rule said 75 days), and 100 measures at 45 reads about 110 days.** Not seen in a browser by the review: Settings (changing minutes per day,
  the 6-month banner) and the reload-after-reschedule floor.

### Review model, Pass 144 build (2026-11-23)

**Merged 2026-12-04 (PR #112, merge commit `662b98b`), live as `index-Dak8jgat.js` on all four addresses** (read from outside that evening: the file holds this pass's
ladder-editor hint). The branch also carries the 10% leeway and the hidden ladder boxes (her word, 2026-12-01), her join and min/day decisions (2026-12-03) and Quincy's
review of those two changes (2026-12-04, below). The owner has no real piece on the updated plan set by minutes per day (her answer, 2026-12-04), so the re-flow found in
that review touches none of hers. Her hand checks are still open (the last item below).

**Built:** the whole-model check of Passes 138 to 143. It adds no rule. (1) The 48-plan grid re-run on the real code with joins and run-throughs in, and three
variants measured (below). (2) A committed test, `test/review-model-whole.test.mjs`: an 18-plan recorded subset, and ONE piece taken through every step a person
would meet (introductions, the next-day touch, windows, joins and Focus blocks, an early run-through, a flagged chunk, a Partial pass, an Undo, a reschedule twice
after a break, a reload and a merge with a second device's copy). (3) A sweep of the screens' wording. (4) The account Review's words for the review plan
switch. (5) Her decision on the default. `test/review-sim-helper.mjs` gained `runThroughMinutes` on each row of `runPlan` and `measureRun(..., { withRunThroughs: true })`;
the default reads as it always did, so every number recorded before this pass stands.

**Decided (her word, 2026-11-23: "Go ahead" to my four recommendations):**
- **New pieces stay on the earlier plan.** `Wizard.jsx`'s `defaultPiece()` still writes `reviewModel: null`. The reasons I gave her: open sign-up is live, so a flip
  changes the first plan every new person gets; she has not yet used the updated plan on a real piece or seen the join and Focus block wording on a real device; and
  the Holding shortfall below is open. **Flipping it later is one line there** (`reviewModel: 2`): the wizard's minutes-per-day length already follows
  `isReviewModelV2(draft)` (Pass 143). Hers to say, after her hand checks.
- **"Update this piece's review plan" stays where it is** (Settings landing page, every piece), with its wording refreshed (below). No note on a piece's Overview.
- **The account Review's words for the switch were fixed** (below): a labels table only.
- **The days-mode "min/day needed" figure is measured and NOT changed** (below): the number goes back to her first.

**The grid, re-measured on the real code.** 48 plans: 60, 100, 200 and 400 measures; mostly easy, balanced and mostly hard; 30, 45, 75 and 120 days; 7 practice days a
week; a learner who does every task the plan lists and logs each as a Full pass (a perfect learner: a real one logs Partial passes and misses days). Evenness is the
spread of the daily minutes over their mean (lower is more even); Holding is the share of chunks in Holding on the last day. The 18-plan subset kept as a test is
100 and 400 measures at 30, 75 and 120 days, with loose bands; the 48-plan run in `test/review-windows.test.mjs` is unchanged.

| All 48 plans | Today's plan | The updated plan |
|---|---|---|
| Evenness of the daily load (tasks only) | 0.466 | 0.374 |
| Same, early run-throughs counted | not applicable | 0.372 |
| Busiest week against the average week | 1.58 | 1.47 |
| Chunks in Holding on the last day (average, worst plan) | 0.511, 0.00 | 0.908, 0.733 |
| Hours a plan asks for (average) | 265 | 117 (120 with run-throughs): 0.44 of today's |

| By plan length | Evenness today | Evenness updated (run-throughs in) | Holding today | Holding updated |
|---|---|---|---|---|
| 30 days | 0.43 | 0.29 | 0.00 | 1.00 |
| 45 days | 0.43 | 0.33 | 0.12 | 0.83 |
| 75 days | 0.48 | 0.39 | 0.92 | 0.82 |
| 120 days | 0.53 | 0.48 | 1.00 | 0.98 |

- **Where the updated plan does worse than today's.** Evenness in 2 of 48 plans (100 and 400 measures, mostly hard, 120 days: 0.57 against 0.52, and 0.38 against
  0.36). **Holding in 18 of 48:** every one of the twelve 75-day plans (0.73 to 0.88 against 0.89 to 1.00) and six 120-day plans by 1 to 7 points. Today's plan does
  not reach Holding at all on a 30-day plan and on 12% of a 45-day one, which is what the updated plan fixes.
- **Two numbers recorded earlier no longer hold.** Pass 136's "every chunk in Holding in all 48 plans", and Pass 140's "below 90% on 5 of the 48 plans". Now 22 of 48
  are below 90% (10 on 45-day plans and 12 on 75-day plans) and 7 are below 80% (all mostly hard pieces on 45 or 75 days). This is what Pass 141 recorded as 0.98 to 0.90
  when joins stopped being tasks; the 45-day plans were not named then.
- **The cause is the join rule (hers).** A join counts half a pass for each of its two chunks and is never the visiting chunk's own turn (2026-11-21). Measured with
  that ONE rule changed in a scratch copy, the visiting chunk's join counted as an ordinary session and the neighbour still given half: Holding 0.979 (worst plan 0.80,
  two plans below 90%, 75-day plans 0.93), evenness 0.366, hours the same (0.44 of today's). So the shortfall is that rule and nothing else. **Not changed: her rule, her call.**
- **The protected third, re-measured with joins and run-throughs in.** Held back: evenness 0.372 to 0.361, Holding 0.908 to 0.914, plans below 90% 22 to 19. Pass 140
  measured about 0.03 with joins still tasks; most of that left with them. Kept as shipped (her word, 2026-11-20: keep it for now); it is now a 0.011 question.
- **The run-through rhythm** (every 2, 3, 5 or 7 practice days): evenness with run-throughs in 0.367, 0.372, 0.374, 0.378; Holding 0.910, 0.908, 0.905, 0.900; the time
  they take, as a share of the minutes a learner really spends, by plan length (30, 45, 75, 120 days): every 2 days 2.1%, 3.0%, 3.9%, 4.8%; every 3 days (shipped) 1.6%, 2.0%, 2.6%,
  3.3%; every 5 days 0.9%, 1.4%, 1.7%, 2.1%; every 7 days 0.6%, 0.9%, 1.3%, 1.5%. The rhythm barely moves evenness or Holding; it is a time price. **Kept at 3**
  (`RUN_THROUGH_EVERY_PRACTICE_DAYS`, a one-line change either way).
- **A correction to Pass 142's cost figure.** Pass 142 reported the run-throughs as 6% to 23% of a plan's time. That was a share of the plan's DESIGNED minutes, the
  timeline as first drawn before anything is logged (200 measures, 45 days: 1,348 minutes, of which the run-throughs were 112). A learner who does every listed task
  each day does about four times that (5,857 minutes), because each review's window opens from the learner's own logging, so the first drawing holds only part of the returns.
  Against the minutes actually done, run-throughs are 1.6% to 3.3% by plan length (2.5% on average, at most 4.5% in the 18-plan subset). The "about 2.5 minutes per practice
  day" figure stands. **Found while measuring, for whoever reads a plan's total (Tier 13, a finish forecast):** the plan as first drawn holds about a quarter of the
  minutes a learner ends up doing on the updated plan (three plans measured; not measured on the earlier plan).
- **"A light second half" is gone for plans set by days too.** On the 48 plans the second half averages 1.25 times the first (1.08 to 1.44; 1.31 at 30 and 45 days, 1.19
  at 75 and 120), the same finding Pass 143 made for plans set by minutes. Pass 143 left "does the second half matter for a plan set by days" to this grid: it does
  not, so spreading introductions later has no evidence behind it on either kind of plan. It stays unbuilt.
- **The days-mode "At least N min/day needed" figure.** Pass 143 left it here because it counts joins as tasks. Measured on the 48 plans: the figure averages 90 minutes a day;
  the updated plan really averages 125 (the figure is below it in 48 of 48 plans, at 0.67 of it) and today's plan 269 (0.31). **Dropping the joins, as proposed, takes the figure
  to 34 (0.29 of the real number): further from the truth, not closer.** The figure only ever priced learning (it holds no reviews), so it understates on either plan; counting
  joins happens to cover some of the gap. It does not drive a days-mode plan (the plan uses its own average load), only what is displayed and `piece.minutesPerDay`.
  **Not changed; hers:** leave it, or make it say what the plan really asks (a separate small pass).

**The screens' wording, every sentence changed.**
- Settings, Review plan panel. On the updated plan it said: "This piece uses the updated review plan. It adds a next-day review for Difficult chunks and for any chunk
  whose first session wasn't a Full pass. More changes to reviews will come to the updated plan over time." It now says what the plan does: a chunk moves up after a number
  of passes that depends on its difficulty and the length of the plan; a review can happen on any day inside a short window and the app puts it on a lighter day; joins and
  Focus blocks come back as part of a chunk's own reviews, not as separate tasks; Difficult chunks, and any chunk whose first session wasn't a Full pass, get a next-day
  review; once every chunk has been learned a whole-piece run-through is planned every few practice days. On the earlier plan the same list follows "This piece uses the
  earlier review plan. The updated plan changes how reviews work."
- Ladder editor (`LadderConfigEditor.jsx`) on a piece on the updated plan. Six labels said "(Review and Focus block cards)" ("Passes to graduate" twice, "Review every
  (days)" twice, "Starting interval (days)", "Maximum interval (days)"); they were first marked "(earlier plan only)". A hint said these cards "still use" the boxes "until they
  are reworked", and another said the maximum "is now used only by Review and Focus block cards". **Both were untrue from Pass 141 on:** a join or Focus block has no ladder, and
  nothing reads the gap boxes or the two pass-count boxes for a chunk on the updated plan (`nextReviewDates` ignores the old gap when a window exists; `computeLadderAdvance` takes
  the pass count from `ctx.passesNeeded`). **Then hidden, on her word (2026-12-01, "hide on updated plan pieces"):** on a piece on the updated plan the six boxes are not drawn at all
  (`{!newPlan && ...}` in `LadderConfigEditor.jsx`); the values stay in `ladderConfig`, untouched, so they are there again, as she left them, if the piece is switched back to the earlier plan.
  The two hints say so. The tempo floors, the pass-table boxes and "Maximum interval on the new plan" stay.
- Nothing else in `src/components` or the strings in `src/lib` described the old rules. Searched: "4 passes", "four", "Review every", "every N days", "final day", "next-day",
  "a join", "Focus block", "graduate". The Interleaved "graduate past Stabilizing" sentences are about stages and are true; the final-day panel's "No new material today. Play
  through the whole piece..." is true on both plans. Comments are exempt and were not swept.

**The account Review's words.** Two devices that disagree about the review plan used to be asked "Review model: 2 on this device, not set on your other device", because
`FIELD_INFO` (`lib/accountSync.js`) had no entry for `reviewModel`. It now has one: "Review plan: the updated plan on this device, the earlier plan on your other device."
This closes the Pass 138 open item that named Pass 144 as owner. A labels table only: nothing that is sent, compared or fingerprinted changed (the 341 account tests pass
unchanged apart from the new one). **CLAUDE.md says a change to `lib/accountSync.js` should be tried on a preview first; this one has not been seen on a preview.**

**The test file.** `test/review-model-whole.test.mjs`: the recorded 18-plan subset (evenness better than today's and within 0.42; run-throughs really in the load and
at most 4% of the time on average; Holding better than today's overall, at least 0.95 on 30 and 120 day plans; a KNOWN SHORTFALL band for 75-day plans that fails when the
plan improves, so the docs are updated with it) and one piece through everything, step by step. The story's pieces that are not in `lib/` are mirrors of App.jsx's handlers
(`handleUnlogSession`, `handleSetFlag`, `handleLogRunThrough`), written line for line like `test/session-undo.test.mjs`'s: **if one of those handlers changes, change its
mirror.** What it cannot see: anything in `components/`, and App.jsx's wiring of these functions.

**Checks.** 2,166 tests pass (19 new: 18 in `test/review-model-whole.test.mjs`, 1 in `test/accountSync.test.mjs`; 1 skipped as before); `npm run build` succeeds. The merge simulations were NOT re-run wider
(nothing in either engine changed; the account change is a label). Seen in a browser on a throwaway address (`http://[::1]:5173`, two seeded test pieces and a piece made by the real wizard, all removed again; her data
and the addresses she uses were not touched): the Settings Review plan panel's new wording on both plans, the in-page "Update the review plan" question and the switch (stored `reviewModel` 2, the other piece unchanged),
the six boxes in the ladder editor (first marked "(earlier plan only)", then hidden on 2026-12-01: see below), **a piece made by the real wizard starts on the earlier plan** (`reviewModel: null`), no console errors. **Seen again after the boxes were hidden (2026-12-01, a piece made by the real wizard on a throwaway address, `127.0.0.1:5173`; no real data):** on the earlier plan the Settings edit page shows all six boxes (Review every 4 and 7,
Passes to graduate 4 and 4, Starting interval 14, Maximum interval 70: the defaults); after "Update this piece's review plan" it shows none of them and keeps the pass table, the two tempo floors and "Maximum interval on the new plan", with both hints reading as written;
after "Switch back" the six boxes return; no console errors. **Not seen:**
Safari or a phone, a real piece, the account Review question on screen (only its text, in a test), and the new wording at a narrow width.

**Deliberate breakages (13, each re-broken in turn and put back, all caught in the end):** a join can move its chunk up (**MISSED by the new file at first**, and my first reading of why was wrong: I put it down to the half-pass cap being a second guard. Quincy's review (2026-11-26) re-broke it as `visitorCanPromote: null` in `formCreditPlan` and the new file still passed, while `test/review-forms.test.mjs` failed 3. The real cause: in the 30-day run no join ever landed on the count its chunk needed, so the check had nothing to see. Step 4 now primes one chunk half a pass short of moving up, on or after its due day, and checks that a Full-pass join leaves it where it is while the same pass on its own turn moves it up. Re-broken again both ways, `visitorCanPromote: null` and the `canPromote` line in `contextForForm` removed: the new file fails each time, "c9 moved up on a join"); a join gives its neighbour nothing;
transitions are tasks again on the updated plan; Undo no longer takes a neighbour's credit back; a flag no longer pins the review to today; a window loses its latest day; the next-day touch is gone; a load writes `reviewModel` onto every piece; **a merge drops the window of a chunk both devices changed (MISSED at first:
the story merged two different chunks, so the combining code never ran; a check on the same-chunk merge was added and now catches it)**; the "how did that feel?" number changes a run-through's price; a run-through every practice day; a join's half pass made a full pass for the visiting chunk (the join rule changed: caught on purpose, by the
known-shortfall band and the join check); the account Review forgets the switch's words. Both re-breaks that "didn't fail" were holes in the test, as the project's rule says to treat them, and both were closed.

**The minutes plan's leeway (her word, 2026-12-01: "have 10% leeway for minutes per day plans").** `fitsAt` in `lib/minutesPlan.js` now accepts a plan whose average practice day is at most the
minutes per day times 1.1 (`MINUTES_PLAN_LEEWAY`); it was strictly the minutes per day. Measured on the real code, strict against 10%: 100 balanced measures at 45 minutes 107 days, 89;
100 easy at 30 minutes 121, 104; 100 hard at 60 minutes 111, 100; 100 hard at 45 minutes did not fit, 164; 200 at 60 minutes did not fit, 179; 200 at 90 minutes 102, 94; **100 balanced at 30 minutes did not
fit in six months and fits at 182 days**; 60 balanced measures stay 126 days at every budget (the ladder's own shortest length) and a loose budget is unchanged. Not changed: what is shown as the
person's minutes per day, the six-month limit, the search, the cache, or a piece on the earlier plan or planned by days. A re-break (leeway 0, 20%, or the band not applied) fails 3, 1 and 3 of the 42
tests in `test/minutes-plan.test.mjs`. **Effect on stored data:** `daysToLearn` of a minutes piece on the updated plan is re-derived at every load, so such a piece gets its new length the next time it loads
(and uploads once, as any changed piece does). No real piece is known to be on it (new pieces start on the earlier plan, and Settings' "Update this piece's review plan" is the only
way on), but that is not checked: since open sign-up anyone can press that button. *(Corrected 2026-12-04: this used to say "no such piece is real yet".)* **Found in Pass 144's review
(2026-12-04): such a piece that is already in progress re-flows from day 1 when its length moves, and days practised as planned can read "behind" until a reschedule.** See the open item
below and [`Algorithms.md`](Algorithms.md#minutes-plans-on-review-model-2-pass-143).

**The join rule and the min/day figure, decided (2026-12-03).** *The min/day figure:* her word, "fix the m/day in a separate pass". It was started in its own
session from `main` (branch `claude/xenodochial-wilson-08f939`) and is not built here. *The join rule:* her word, "I think i'd like my version". She had understood
that after a join A to B, the join B to C comes up soon, so B's two halves make a whole pass (the first and last chunk getting a whole turn instead). **That was
never built:** Pass 141 recorded "nothing supplies it; half passes bank". Her worry ("won't the chunk just indefinitely have a .5 useless credit?") is right in
substance, and the code shows why. A chunk moves up only on its own turn, which adds a whole pass. The count goes back to 0 at a move-up (`passesAfter` in
`computeLadderAdvance`), and a Partial pass resets it too. So an unpaired half helps only if a second half arrives before the chunk moves up; otherwise it is
thrown away. Measured on the 48 plans with today's rule:
- 980 halves were thrown away at a move-up, and 84 chunks ended their plan holding an unpaired half.
- After a chunk got a half, its other half came next only about 40% of the time.
- On 75-day plans, a chunk reached its count on a join 136 times in 9 plans, and each time waited a median 6 days for its next whole turn.

*Her version, as measured in a scratch copy.* The choices below are mine and are to be confirmed when the version is built:
- A chunk left with an unpaired half after a join or Focus block has its next turn brought forward, to a window from tomorrow to the day after.
- That turn is the join on the chunk's other side, and on it the chunk may move up (two halves are a whole turn).
- The first and last chunk, or a chunk whose neighbour on that side is not learned yet, play the chunk itself whole instead.
- That join's neighbour gets half, so the chain goes on until it reaches a chunk in Holding or one not learned yet.
- A chain join counts as the chunk's join in its usual order.

| 48 plans | today's rule | one-line variant | **her version** |
|---|---|---|---|
| chunks in Holding at the end, mean | 0.908 | 0.979 | **0.983** |
| worst plan | 0.733 | 0.800 | **0.840** |
| plans below 90% | 22 | 2 | **1** |
| 75-day plans | 0.822 | 0.926 | **0.983** |
| evenness (lower is more even) | 0.374 | 0.367 | **0.427** |
| busiest week against the average | 1.47 | 1.45 | **1.49** |
| practice time against today's rule | 1.00 | 0.98 | **1.055** |
| joins played | 4,412 | 4,243 | **7,971** |
| halves thrown away at a move-up | 980 | 2,037 | **301** |

My scratch copy of today's rule reproduces the grid above exactly (0.374, 0.908, 0.733, 22), so the three columns compare like with like. **Her answer on "soon" (2026-12-03): "soon can also mean the same day, but as a general rule, try to put it in a
different spot in the list than immediately after or before its other half join."** So the brought-forward turn may land the same day, placed in the day's list
apart from the join that gave the half (not right before or after it). Not re-measured: the figures above used tomorrow to the day after; the building pass measures
her rule as stated.

**What her version costs:**
- About 5.5% more practice time (8% on 45-day plans).
- Less even days: 0.427 against 0.374. That is still inside her Pass 140 stop rule (an average worse than 0.45 is bad) and more even than the earlier plan's 0.466. By plan length it is 0.460 at 75 days and 0.535 at 120.
- About 80% more joins.
- 30-day plans dip from 1.00 to 0.986.

**To be built as its own pass after this one is merged.** It touches:
- `lib/reviewForms.js` and the ladder context.
- The session handlers in `App.jsx`, because a neighbour's dates now move.
- Undo: `reversePartnerCredits` must put the neighbour's dates back.
- The learner in `lib/minutesPlan.js` and `test/review-sim-helper.mjs`, so minutes plan lengths will change.
- A piece already in progress whose minutes-plan length that change moves: it re-flows from day 1 and can read "behind" (the open item below, found 2026-12-04). Decide first whether this pass protects it.
- The recorded tests.

**Open, found while building** (none blocks a later pass):
- **Holding on 45 and 75 day plans (the join rule): decided 2026-12-03, her version (the other half comes soon), to be built in its own pass after this one merges.** See "The join rule and the min/day figure, decided" above. Until then the test pins today's shortfall.
- **The days-mode "min/day needed" figure** understates on either plan: decided 2026-12-03, fixed in its own pass (its own session), not here. **Done in Pass 150** ([Pass 150 build](#review-model-pass-150-build-2026-12-04)): it now reads "At least N/day on average", played forward on both plans, display only.
- **The ladder editor's six boxes that do nothing on the updated plan: hidden (her word, 2026-12-01).** Closed. They come back on the earlier plan with the values she had.
- **Strict average against 10% leeway for minutes plans: decided, 10% (her word, 2026-12-01).** Built after the Pass 144 commit, as its own change (`lib/minutesPlan.js`), see "The minutes plan's leeway" above. **The 117-against-126-day jitter and the first-load cost** (Pass 143's) were not looked at again: no new data.
- **A minutes plan in progress re-flows when its length moves (found in Pass 144's review, 2026-12-04; not fixed).** A piece on the updated plan planned by minutes per day gets its
  length re-derived at every load, and the whole plan is laid out again from day 1, so a change of the app that moves the length (the 10% leeway shortens it; Pass 143's merge
  lengthened it) can make days practised exactly as planned read "behind": with a perfect learner, 2 to 28 days behind after 10 to 40 days of practice. Reschedule clears it (back to 0
  in every case tried, the length unchanged) and nothing is lost. Only pieces on the updated plan and planned by minutes per day; none is known to be real. The length must stay a pure
  function of the structure (Pass 143), so the fix is not "keep the stored length"; one possibility is an automatic reschedule at today when a load changes the length of a piece with
  practice. Measurements: [`Algorithms.md`](Algorithms.md#minutes-plans-on-review-model-2-pass-143). Owner: the join pass, which will move every such length again.
- **The plan as first drawn holds about a quarter of the real minutes** (above): relevant to Tier 13's finish forecast (Pass 147). Owner: Pass 147.
- **The grid's learner is perfect.** No Partial passes, no missed days; the joint test covers one Partial pass and a break before a reschedule, not their effect on a whole plan.
- **Hand checks are hers:** a fresh piece from an empty screen, a phone and Safari, and the join and Focus block wording on a real device. Not done by Pass 144.

### Review model, Pass 150 build (2026-12-04)

**The days-mode figure tells the truth.** A plan set by a target date shows one figure under the date. It priced only the first time each chunk is
learned, so it was 0.67 of what the updated plan really asks and 0.31 of what today's plan asks (Pass 144's grid). Her word on 2026-12-03 was to fix it
in its own pass ("fix the m/day in a separate pass"). The pass was planned in its own session from `main`, and she gave the plan a "go ahead" to four
recommendations. No backlog card covered it, so the number is the next free one (145 is "your own pace", display only, a different thing).

**Her decisions (2026-12-03, "go ahead"):**
1. **Both review plans get the true figure**, not only the updated plan. New pieces still start on today's plan (Pass 144), and that is where the
   figure was furthest off. She was told the side effect: on today's plan the over-2-hours note now shows for most mid-size pieces (100 measures in
   45 days reads at least 2h 35m a day), because that is what that plan really asks at the app's price.
2. **"At least N/day on average"**, not "About N" and not the old words. The learner is perfect, so the average is the least a real learner should
   expect. Days vary, too. **No new "won't be learned by this date" message** in this pass: when a plan is too heavy, the over-2-hours note says so,
   with the same number.
3. **Pass 150.**
4. **Display only.** The saved `minutesPerDay` is unchanged. Found while planning: three things read that saved value as an input, not as a label.
   They are `estimateRescheduleFit` ("at your current pace (N/day)"), `computeRevivalPlan` (its daily packing) and `computeTimeline`'s final
   run-through day on today's plan (`d.minutes = piece.minutesPerDay`). Writing the true figure there would change reschedules, revival plans and
   today's-plan timelines. The task's rule was "display only, a piece on today's plan keeps a byte-identical schedule".

**Built.**
- `averagePracticeDay` (`lib/minutesPlan.js`) plays the plan forward with Pass 143's learner. It runs at the plan's own length, on the piece's own
  review plan, to its last day, and reports the average practice day rounded up to 5 minutes. To do that, Pass 143's day loop became `playPlan`
  with two options. Left out, they give exactly what `playMinutesPlan` did: its recorded lengths and its drift test are unchanged. The learner's
  `prepareReturn` now reads the piece's plan, and a return takes a form only on the updated plan. `test/review-sim-helper.mjs` has the same gate.
- The earlier rule moved, unchanged, from `ScheduleFields.jsx`'s effect to `minutesPerDayForDaysPlan` (`lib/scheduling.js`), so a test can pin the
  SAVED value. A test compares it value for value with the inline rule as it stood, on 540 combinations.
- `ScheduleFields.jsx` shows the new figure on the line ("At least N/day on average") and in the over-2-hours note ("at least N/day on average").
  The Settings summary's "Schedule" line shows it too. A revival, a plan set by minutes, nothing to practice and a failed simulation all show the
  saved figure as before.
- `test/days-plan-figure.test.mjs`, 21 tests: recorded figures on both plans, the drift guard against the helper on both plans, the whole plan to
  its date, the rounding, the old figure not shown (a lib test and source checks of the two screens), the saved rule pinned, nobody else calls it,
  the cases with no figure, and purity.

**Measured** (7 practice days a week; "earlier figure" is what the screen showed before):

| Piece | Days | Earlier figure | Today's plan | Updated plan |
|---|---|---|---|---|
| 60 measures, balanced | 30 | 40 | 100 | 55 |
| 60 measures, mostly hard | 45 | 45 | 135 | 55 |
| 100 measures, mostly easy | 75 | 20 | 85 | 40 |
| 100 measures, balanced | 45 | 50 | 155 | 70 |
| 200 measures, balanced | 75 | 60 | 250 | 105 |
| 200 measures, mostly hard | 120 | 55 | 275 | 120 |
| 400 measures, balanced | 120 | 75 | 375 | 170 |

**Checks.** 2,190 tests (2,189 pass, 1 skipped as before; 21 new in `test/days-plan-figure.test.mjs`); `npm run build` succeeds. **13 deliberate breakages, each put back:** 12 caught (the figure is the earlier rule; the line, the over-2-hours note or the Settings summary shows the saved figure; the saved rule changed; the new figure saved as minutes per day; a plan set by a date stopped once learned; simulated as a minutes plan; a revival given a figure; the saved minutes per day read; rounded to the nearest 5 instead of up; a failed simulation thrown into the page). One was not caught and is not a fault: dropping the "updated plan only" gate on a return's form changes nothing, because on today's plan no session carries a form, so `nextReviewForm` always answers the plain chunk; the gate stays, to match `test/review-sim-helper.mjs`. **Seen in a browser** on a throwaway address (`127.0.0.1:5173`, a piece made by the real wizard, deleted afterwards through Delete this piece; none of her addresses or data touched): the wizard's schedule step read "At least 1h 35m/day on average" for its default (100 Workable measures, 21 days, today's plan), "At least 1h 15m" at 45 days and "At least 2h 5m" at 7 days with the over-2-hours note reading "at least 2h 5m/day on average", each equal to `averagePracticeDay` called in the same page; after Generate my plan the saved minutes per day was 25 (the earlier rule) and the Settings summary read "45 days, at least 1h 15m/day on average"; after "Update this piece's review plan" it read "at least 35m" with the saved value still 25; the edit page read "At least 35m/day on average", 50m at 5 practice days a week; no console errors. **Not seen:** a phone, Safari, a real piece.

**Open, found while building** (none blocks another pass):
- **On a plan of about three weeks or less the figure can now be LOWER than before** (measured on 12 pieces of 32 to 200 measures per length: lower on
  every 7-day plan on both review plans, most 10-day plans, and 10 of 12 14-day plans on the updated plan; from 30 days on never lower, and 2 to 4
  times higher on today's plan). The earlier figure padded every price by 1 / 0.65 and LIBERAL_FACTOR (1.85 times in all); the timeline, the
  cards' "planned about N min" and this figure use the schedule's own price, unpadded, as the pass was asked to. Short plans hold few returns, so
  there the padding outweighed them. **Decided 2026-12-04, her word "Keep it honest":** no cushion. The line asks what the plan's own days
  ask, at the price the cards show; "At least ... on average" already says a real day runs longer. (Asked with 60 measures: 7 days read
  3h 15m before, now 2h 20m on today's plan and 1h 40m on the updated one; 30 days read 40m before, now 1h 40m and 55m.)
- **The saved minutes per day still understates, where it is read.** The reschedule heads-up says "at your current pace (N/day)" with it. Switching a
  plan from a date to minutes per day carries it over as the budget, so the minutes plan comes out longer than the date it replaced. Both are as
  before this pass (display only, her decision 4). Changing what the reschedule check and revival read is its own decision.
- **The figure is the whole plan from its first day, not what is left of it**, as the earlier figure was. A piece halfway through shows the whole
  plan's average. "What is left" is Pass 147's finish forecast.
- **It rests on the app's price** (`EFFORT_TO_MIN`; on today's plan a review costs what learning the chunk costs), which has not been checked against
  real practice. Pass 146 scores that price; a change to it moves this figure at the next render.
- **The learner is perfect**, so real days run longer than the figure on average, and the busiest tenth of days ran 1.4 to 1.9 times it.
- **The join pass** (her version, decided 2026-12-03) will move the updated plan's figure by itself. That is expected, and nothing is stored.
- **Cost:** one simulation per change of date, practice days a week or structure, remembered after. On a Mac it took 8 to 250 ms for 60 to 400
  measures. Not timed on a phone.
- **Not seen:** a phone, Safari, a real piece of hers.

### Your own pace, Pass 145 build (2026-12-06)

**Built:** `lib/pace.js` (the figures, the card's estimate, the Progress rows), `lib/cardPrefs.js` (two per-device switches), `components/PracticeCardsContext.js`,
a "Practice cards" panel on the Settings landing page, a "your pace" line on `ChecklistItem`, a "Your pace" panel on Progress, and an `interleaved: true` mark on
a logged Interleaved turn. Display only: nothing that plans reads it ([Algorithms.md](Algorithms.md#your-own-pace-pass-145)).

**Her decisions (2026-12-05).** Keep "planned about N min" and add "your pace: about M min" only with enough history; a Settings panel named **Practice cards**
holding an on/off switch for the timer reminder, covering all pieces, kept per device, on by default; no reminder on a section run-through (it has none); a second
switch she added, "Show technique on Daily Practice" (Daily Practice only: Master Agenda and the Technique page unchanged); **review share starts at 0.7**; lowering the
PLANNED review price is its own later pass (a session was started for it the same day); and **two logs of one chunk on one day are averaged if they ended in two
different passes, added if they are part of completing one pass.** The "go" to build came after she saw the formulas.

**No "time left" (her word, 2026-12-07, before anything was committed).** As first built, a chunk started on an earlier day read "your pace: about N min left"
(the whole estimate minus the minutes spent, never below one first review). Her words: "Dont' show 'n min left' becuase this is still an estimate that could
change drastically." Removed: a started chunk now reads the same whole figure as an untouched one, the same way "planned about N min" does. Showing nothing on a
started chunk was the other way to read it; I took the smaller change and told her.

**My readings, for her to overrule.** "Pass" is a Full pass. Attempts after a day's last Full pass are left out. A day with no Full pass adds everything. The
switch place for technique (she did not choose between the Settings panel and a Hide button on the panel itself; I took the panel). **I told her section
run-throughs "get the pace line but no reminder": wrong.** They have no price and no size, so they get neither; correcting it here and in the hand-off.

**Choices made while building.**
- **History is every piece's together** (the card on the backlog says so), by difficulty label; a chunk's own time is its own piece's. Chunks whose ids no
  longer exist (a piece edit regenerated them) are not read.
- **An untimed attempt on the way to a Full pass drops that whole stretch,** not just the attempt: the other choice reads a total with a hole in it as a short one.
- **A context, not props.** Six places render a `ChecklistItem` (TodayTab's due list and two more, DayChecklist's three); `PracticeCardsContext` carries the pace
  and the switches, so a call site cannot forget them. Defaults: everything on, no pace, so a card outside the provider behaves as before.
- **Interleaved is marked, not guessed.** The one gap was an Interleaved Full pass (logged straight, no `provisional` key). Adding `interleaved: true` to a
  logged turn (conditional spread: no key on any other session, no fingerprint of an existing piece moves) closes it for new practice. Old ones count.
- **The switches are not in the account.** Own localStorage key `measureone-card-prefs`, only what differs from "on" is stored, nothing for a device that never
  changed one. Not a piece field, so no merge part, no fingerprint, no upload.
- **The technique switch hides the panel on Daily Practice only,** and the day's "includes N technique" total on Master Agenda is unchanged: technique stays
  out of every schedule path.

**Checks.** 52 new tests (`test/pace.test.mjs`, `test/card-prefs.test.mjs`); 10 deliberate breakages in `lib/pace.js` and one import of it into `scheduling.js`, each
caught. Seen in a browser on a seeded test piece (an isolated pane, never her real data): the pace line on a new chunk, a started chunk and a
passed chunk; both switches (timer note shown at 31 minutes with the switch on, absent with it off; technique panel gone on Daily Practice and present on Master
Agenda); the Progress panel; an Interleaved turn saved with `interleaved: true` and no other session carrying it.

**Left open.**
- **No estimate for a section run-through.** It has no effort. A pace for it could come from its own earlier run-throughs; not built.
- **A Full pass logged before a plan edit moved a chunk's measures** is read as that chunk's. Rare; not handled.
- **The cap needs 5 timed attempts of a difficulty** to take a typical one from, so the first few chunks are uncapped.
- **The review price is still the learning price in the schedule** (the cards' "planned" for a review), until the later pass lowers it to 0.7. *(Done 2026-12-17: see "Review model, review price pass build" below.)*
- **The Interleaved Full pass before this pass counts** (indistinguishable).
- **`App.jsx`'s wiring and the cards have no automated test;** the functions they call do, and the source contract for the marker is grepped.
- **Not seen:** a phone, Safari, a real piece of hers.


### Review model, review price pass build (2026-12-17)

**Built:** on a piece on review model 2, a review is planned at **0.7 of the price of learning the same chunk** (`REVIEW_PRICE_SHARE` in `lib/constants.js`, read only
through `reviewPriceShare(piece)` in `lib/scheduling.js`, which is exactly 1 for every other piece). Five readers apply it and must agree: the timeline (`reviewEffortOf`),
the due list (`computeDueReviews`, `computeDueOnDate`), the minutes plan's simulated learner (`lib/minutesPlan.js`), the test helper (`test/review-sim-helper.mjs`)
and the practice card (the planned time and the timer reminder, through a `priceShare` prop the two live review callers pass). The next-day touch is priced at 0.7 too.
Design: [Algorithms.md](Algorithms.md#a-reviews-price-on-the-updated-plan-the-review-price-pass).

**Her decisions.** 2026-12-05: a review costs 0.7 of learning on the updated plan (her words had been "1/2-1/3 less"; she chose 0.7), as a pass of its own after Pass 145,
because Pass 145's pace share is a different number (a share of her own logged learning time, never stacked on this). 2026-12-06, answering the plan's three recommendations:
**"Go ahead"** to (1) the next-day touch also at 0.7, (2) one constant, no Settings box, listed as hand-picked in [Research.md](Research.md), and (3) no real model 2 minutes-per-day
piece of hers exists (told "none" on 2026-12-04), so the in-progress re-flow stays with the join pass. 2026-12-17: told to start once Pass 145 had merged (PR #115, `faf7251`).

**Measured on the real code** (perfect learner, the 18-plan grid, the updated plan, before and after; `lib/` only, a scratch script outside the repository):

| | before | 0.7 |
|---|---|---|
| Average practice day, run-throughs counted | 161.9 min | 122.3 min (x0.75) |
| Busiest day | | x0.70 |
| Evenness (variation of the daily load, lower is better) | 0.365 | 0.323 |
| Chunks in Holding at the end, mean (worst plan) | 0.943 (0.740) | 0.945 (0.760) |
| 75-day plans in Holding | 0.833 | 0.843 |
| Early run-throughs as a share of real time (mean, max) | 2.5%, 4.5% | 3.3%, 6.0% |

A plan set by minutes per day, length in days (before to 0.7): 60 balanced 126 to 117; 100 balanced at 30 min a day 182 to 111; at 45 or 60 89 to 88; at 45 on 5 days a week
156 to 91; 100 mostly hard at 60 100 to 96; 200 balanced at 60 179 to 126; **200 balanced at 45 did not fit in six months and now fits, in 172**; 100 mostly easy at 30 104
to **106** (one length moved up, because whether a length fits is jittery near the shortest the ladder can finish; a test pins that this is not promised away). The average day those
plans really ask is lower (100 balanced at 60: 49 to 35). A plan set by a date, the figure under "Learn it by" (Pass 150): 60 in 30 days 55 to 40, 100 in 45 days 70 to 55, 100 in 90
days 50 to 40, 200 mostly easy in 120 days 70 to 55. **A piece on today's plan is identical** in every reading (lengths 44, 75, 152; its recorded timelines; the figures 100,
155, 115, 150): the gate returns exactly 1, and `x * 1` is exact.

**Choices made while building.**
- **The share is a function of the piece, and the card gets it as a prop.** A revival card is also role "review" and the revival plan packs it at the full price, so the card
  cannot infer the share from its role. `DayChecklist` (live review cards) and `TodayTab`'s due list pass it; a historical card, a revival card and a learning card pass nothing.
- **The 5-minute floor of the timer reminder is taken after the share** (`timerAlertMinutes(chunk, share)`): a review planned at 4 minutes still reminds at 5, as a learning card does.
- **The due list's starting price stays the plain `effort * EFFORT_TO_MIN`,** with the form's own price (and the share) set in `addReturnForm`; on model 2 every due item is a base chunk with a form, so a second multiplication there was dead code (found by a breakage that no test could fail, and removed).
- **The test helper restates the default price** rather than calling `reviewPriceShare`, so a drift between the two fails a test instead of agreeing with itself.
- **A join or combo is priced over its own measures, then times 0.7,** as the form's measures already priced it.

**Found while building.**
- **Pass 150's regression test needed one assertion changed.** It asserted that the figure under "Learn it by" is always above the saved minutes per day of the earlier rule (the "needed" line). On short updated-plan plans the earlier rule can now sit AT or ABOVE the real average (60 in 30 days: earlier rule 40, real average 39.2; 60 mostly hard in 45 days: earlier rule 45, real average 39.7). The figure is display only and the saved value still feeds the reschedule check, the revival plan and today's plan's final run-through, so nothing moves; the test now asserts, for the updated plan, that the figure is the played-forward average and not the earlier rule's number, and keeps the old assertion for today's plan.
- **A join or combo credits a neighbour half a pass, which can change that neighbour's form later the same day.** So the day's plan (made at the start of the day) can differ from what the learner pays after logging. Pre-existing and not caused by this pass; the timeline-against-learner test compares only days where every review is a plain return.
- **Run-throughs became a larger share of a lighter plan** (2.5% to 3.3% of real time on average, 6.0% at most). Pass 144's test band for it was 0.06 and is now 0.065. Not a decision to change run-throughs; flagged.

**Checks.** 2,259 tests (17 new, in `test/review-price.test.mjs`; eight recorded values re-recorded on purpose, all on the updated plan; none on today's plan); 21 deliberate breakages
(17 in the first run and four after): 19 caught; the two that were not were a control change that does not alter behavior (kept to show the run can say "no difference") and a second
multiplication in the due list that turned out to be dead code, which I removed; the build is green; the seeded two-device simulations at 1,500 runs (piece and technique engines, tab sync and account sync: 648 tests, 0 failures; not the 3,000 / 1,000 that CLAUDE.md names for an engine change, which this pass does not touch). **Seen in a browser** (the pane's own storage, two test pieces I seeded and removed, never her data): on a model 2 piece at day 12, "Day 12: 34m planned" with two new Workable chunks at "planned about 10 min" and a Challenging review at "planned about 14 min" (it read 20 before this pass); the same piece with the review plan switched off reads "Day 12: 1h 30m planned" and the same review at "planned about 20 min"; Settings' figure under "Learn it by" read "At least 45m/day on average" for a 56-day plan (60 before this pass, checked against the library's own number); no console errors.

**Left open.**
- **A piece in progress on the updated plan re-flows when its length is re-derived.** A minutes-per-day piece gets a new `daysToLearn` at its next load, so days practised exactly as planned can read "behind" until a Reschedule: 200 balanced at 90 min a day went 94 to 87 days, and a perfect learner read 1, 8 and 28 days "behind" after 10, 20 and 40 days. A plan set by a date did not move (0 in every case tried). Same problem Pass 143 logged on 2026-12-04; **owner: the join pass.** The owner has no such piece; a stranger's is not known.
- **A past, read-only card on a model 2 piece shows the full price for a review** (it is not told the share). A past review's logged minutes are the truth, and the planned figure there is only context.
- **Hand-picked.** 0.7 is her number, not derived from a study. Pass 145's own learned share (starts at 0.7) will show whether it is right for her.
- **`computeDaysNeededForMinutesPerDay` still prices a review at the full price** (it serves today's plan and is the model 2 fallback when the play-forward fails); a fallback that fails is rare and rounds long, which errs on the safe side.
- **Not seen:** a phone, Safari, a real piece of hers.

## UX

**Decision: a day whose original content has moved elsewhere shows what was
actually completed there, not nothing — a full, read-only card, not a
plain text note.**

- **Why:** `computeTimeline` recomputes fresh on every render — it's a live
  projection of the current schedule, not a permanent record. A transition/
  combo Pass 90's smoothing relocates, or a review whose due date has since
  advanced past this specific occurrence, simply stops appearing on the day
  it actually happened, even though the underlying session data
  (`doneDays`/`sessions[]`) never lost it. Browsing back to that day showed
  nothing there at all — reported directly, from someone trying to go back
  and check a day after a "Focus block" card had moved.
- **Two things confirmed before building, not guessed at:** which screens
  (Daily Practice only, for now — Timeline/Week/Master Agenda don't render
  individual item cards today, only rolled-up range badges, so extending
  this there is a distinct, larger change) and what a historical entry
  should look like (a full `ChecklistItem`-shaped card, not a plain
  summary line — chosen over the lighter option specifically for visual
  consistency with everything else on the page, at the cost of a bigger
  UI change: `ChecklistItem` needed a genuine read-only mode, not just a
  new line of text).
- **A "go to next scheduled practice" link was added on the same request**
  — since the item's occurrence here is no longer live, the natural
  follow-up is "so where did it go," answered by searching the live
  schedule forward from this day for the next place this id appears
  (skipping the consolidation day, which would otherwise trivially "match"
  every chunk).
- **Same-session follow-up, once actually seen rendered:** trimmed after
  looking at it live — the requirement line, the Spaced Repetition status
  line, and the separate `Completed here` tag all came out. The first two
  describe what's still needed *going forward*; a historical card is
  answering a different question ("what happened"), already fully covered
  by the "Logged: ..." line, so both read as noise once seen next to it.
  The tag came out for a sharper reason, not just declutter: sitting on a
  specific day already means "this happened here" — a card that needs to
  also *say* that is telling the reader something the day heading already
  told them. The dashed card border is what's left to mark a card
  historical at a glance.
- See [Algorithms.md](Algorithms.md#historical-cards-on-daily-practice).

**Decision: Piece Map chunk detail opens as a real modal, not inline below
the grid.**

- **Why:** The inline version put detail below the fold, making it
  effectively invisible without scrolling — a real usability bug, not a
  style preference.
- See [UX-Principles.md](UX-Principles.md#detail-on-demand-uses-a-real-modal-not-inline-expansion).

**Decision (Pass 37): the chunk-detail modal's card redesign (stats
collapsed into a bottom "Chunk Info" section, Target BPM shown as a
read-only setup value instead of an always-open input, "Set manually" and
the "Confidence override" heading/auto-calculated note removed) is scoped
to `sequentialMode` only — i.e. revival's reassessment pass. Ordinary
(non-revival) Piece Map editing keeps the modal's original layout,
unchanged.**

- **The scoping question:** `PieceMapTab` (`components/tabs/PieceMapTab.jsx`)
  is one shared component rendering this modal in two places — the
  ordinary Piece Map tab, and embedded (with `sequentialMode`) inside
  `RevivalTab`'s reassessment pass. Pass 37's brief asked for the redesign
  without settling whether it should land in both call sites or just one.
- **Why sequentialMode only, not both:** the brief justifies removing "Set
  manually" as "redundant with the 5-tier quick-rate system directly above
  it" — but Quick rate (`CONFIDENCE_PRESETS`, a `sequentialMode`-gated
  block) has never rendered outside `sequentialMode`. Removing "Set
  manually" everywhere would have deleted the *only* way to move a chunk
  from auto-calculated confidence into a manual override in ordinary Piece
  Map, with nothing there to replace it — a real functional loss, not a
  redundant control. That alone settles the question: the redesign
  (all of it, not just the confidence-override piece, since presenting the
  two call sites inconsistently would be its own confusion) is gated to
  `sequentialMode`.
- **One shared dependency needed a narrow exception:** the "remove the word
  'optional' next to the notes field" part of the brief lives in
  `MemoryAnchorField.jsx`'s hardcoded label, a component also used by
  `ChecklistItem`/`DayChecklist` (ordinary practice logging), which Pass 37
  wasn't scoped to touch. Rather than duplicate the field just to vary one
  word, `MemoryAnchorField` gained an `optional` prop (default `true`,
  preserving "Notes — optional" everywhere it isn't passed); `PieceMapTab`
  passes `optional={!sequentialMode}`. This is a one-line, backward-compatible
  addition to a file outside Pass 37's stated Touches list — flagged here
  rather than silently folded in.
- **What's actually new, sequentialMode only:** the existing stats block
  (difficulty/confidence/sessions/stage/etc.) moves from the top of the
  card into a collapsed `<details className="chunk-info">Chunk Info`
  section at the bottom; Target BPM defaults to a read-only line ("N BPM —
  set at piece setup") with a "Change for this chunk" button that reveals
  the input, rather than an always-open `NumberInput` (state resets on
  every chunk switch, so Next/Previous doesn't leave the editor open on the
  next chunk); a `tip-line` note next to Current BPM clarifies it means the
  fastest tempo playable *accurately right now*, not the eventual goal;
  "Set manually" and the "Confidence override" heading/auto-calculated-%
  note are gone (the manual-value `NumberInput` + "Reset to automatic"
  still render, unlabeled, whenever a chunk already has a manual value from
  Quick rate). See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#revival-built-mvp).

**Decision: the practice-log checkbox submits the log directly, not just a
"done" toggle.**

- **Why:** Users kept reaching for the checkbox out of habit expecting it to
  log the session; the "Log practice" button was a second, easily-missed
  step. Made the checkbox do what users already expected instead of
  correcting the habit.

**Decision: Reassess-difficulty's Apply both commits and closes the panel in
one action.**

- **Why:** It used to be two separate steps, which read as an unfinished
  flow rather than a deliberate one.

**Decision: clean-reps target widened to 3–5 depending on difficulty (from a
flat 2–4).**

- **Why:** Better matched to per-difficulty repetition needs rather than one
  range for every chunk regardless of difficulty.

**Decision: removed the "quick counts" alternative UI from both
`DifficultyEditor` (a total easy/medium/hard count, randomly scattered
across the piece) and `RecurringEditor` (a bare count of recurring
measures, `recurringMode: "basic"`) — the measure-precise grid / mapped-pairs
UI is now the only option in the wizard and Settings.**

- **Why:** Difficulty and recurring material are never actually evenly or
  randomly distributed across a real piece — the quick-count modes existed
  as a faster-entry shortcut, but the randomized/approximate placement they
  produced didn't reflect anything true about the piece, undermining the
  whole point of difficulty-aware and recurring-aware scheduling.
- **Backward compatibility:** `piece.diffMode` and `recurringMode: "basic"`
  / `recurringMeasures` remain in the data model and `generatePracticeChunks`
  still honors them — this only removed the UI to *choose* those modes going
  forward, so pieces already saved with them keep working unchanged. See
  [Data-Model.md](Data-Model.md#known-simplifications-worth-knowing-about).

**Decision (Pass 20): the Analytics tab is gone. Its two panels now live in
Progress, in this exact order — "Confidence by difficulty" immediately after
"Outcome breakdown," then "Recurring material payoff," then "Recent practice
history" last as before.**

This pins down the placement that was previously agreed only as "near
effectiveness calibration, somewhere unobtrusive" (the panel since renamed
"Outcome breakdown" — see [Spaced repetition & maintenance](#spaced-repetition--maintenance)
above). Progress's full panel order is now:

1. Headline stat cards (consistency count, most improved)
2. Consistency heatmap
3. Actual vs. planned progress
4. Projected finish
5. Tempo trend
6. Outcome breakdown
7. **Confidence by difficulty** ← folded in
8. ~~Recurring material payoff~~ ← folded in, **removed again in Pass 32b**
   (see below) — item 9 now follows item 7 directly
9. Recent practice history

- **Why here:** "Confidence by difficulty" renders the same horizontal
  distribution bars (`analytics-bars`) as "Outcome breakdown" — putting them
  adjacent makes the page read as one group of "how is the work distributed"
  charts, after the group of time-based trend charts (2–5) and before the raw
  log (9). It also satisfies "unobtrusive" literally: both folded-in panels
  are below the fold, after everything that answers *am I on track*.
- **Why "Recurring material payoff" goes second of the pair:** it's a single
  standing sentence about the plan, with no per-day or per-chunk dimension —
  not a trend and not a distribution. Placing it after the charts keeps it
  from splitting them, and keeps the raw practice log at the bottom of the
  page where it belongs.
- **Deliberately not done:** the metrics themselves were not redesigned.
  This was pure relocation — same computations, same copy, same markup, only
  the `<h1>Analytics</h1>` tab header dropped (Progress already has one).
  Whether either panel is measuring the right thing is a separate question,
  untouched here.
- **Consequence:** `AnalyticsTab.jsx` is deleted and the `analytics` entry is
  out of `NAV_BASE` (`src/App.jsx`). The `.analytics-*` CSS classes stay —
  they were always shared with Progress's outcome bars and are not
  Analytics-specific despite the name.

**Decision (Pass 32b, supersedes part of Pass 20 above): the "Recurring
material payoff" panel is removed from Progress outright, not just
relocated again.**

- **What went:** the panel itself, and the four variables that only fed it
  (`recurringChunks`, `fullEffort`, `actualEffort`, `minutesSaved` in
  `ProgressTab.jsx`), plus the now-unused `EFFORT_TO_MIN` import that only
  those variables consumed.
- **What stayed:** recurring material's actual effect on scheduling —
  the reduced effort cost baked into `lib/chunking.js` — is completely
  untouched. This was a display-only removal; recurring chunks still cost
  less scheduling effort, the app just no longer shows a sentence saying
  so on Progress. "Confidence by difficulty" (the other Pass 20 fold-in)
  stays exactly where Pass 20 put it, now followed directly by "Recent
  practice history."
- **Why not addressed here:** no rationale was recorded for *why* the
  panel was removed (the pass instructions specified the removal directly,
  without discussion) — if that reasoning matters later, it isn't captured
  in this doc.
- **Consequence:** the numbered panel-order list above is stale as written
  for item 8 — left in place with a strikethrough rather than renumbered,
  since renumbering would make a past decision read as if it always
  matched today's page, which it didn't.

**Decision (Pass 20): an unresolvable id in "Recent practice history" is
handled by *category*, not by a blanket null check — and section
run-throughs are a valid category, not a failure.**

Found while verifying the fold-in above: Progress crashed outright on a real
piece. `ProgressTab` did `chunkById[id].start` with no guard, so an
unresolvable id threw and React unmounted the **whole tab** — every panel,
not just the offending row.

- **Why it mattered more than it looked:** the trigger wasn't corrupt data.
  `sr_<sectionId>` run-through ids are written into `piece.progress` by
  normal logging but are deliberately excluded from `generateAllChunks`'s
  `all` array, so they are *never* resolvable through the chunk set on any
  piece. **Every user who ever ticked off a section run-through had a dead
  Progress tab.** Confirmed pre-existing by reverting `ProgressTab.jsx` to
  its committed version and reproducing the identical crash.
- **The rejected first fix:** guard the lookup and label everything
  unresolvable as stale. This *worked* and *stopped the crash*, but was
  wrong — it silently relabels a real, current run-through as a leftover
  from an old plan. Caught only by checking the rendered output against
  known data rather than trusting "no longer crashes" as success. **A guard
  that stops an exception is not automatically a correct fix.**
- **What shipped instead:** four ordered cases —
  `__consolidation__`, live chunk, `sr_` resolved off `piece.sections`, then
  genuinely stale. Full rules in
  [Algorithms.md](Algorithms.md#practice-history-labels).
- **Stale entries keep their day but never get invented measures.** The
  practice really happened, so erasing the row would be a lie; naming
  measures we can't derive would be a bigger one. They collapse into one
  "N passages from an earlier version of this plan" note rather than
  repeating per id.
- **No `console.warn` on either unresolvable path.** Both are expected
  states — unlike the malformed ladder snapshots in `App.jsx`, which do warn
  because they indicate something genuinely wrong.

**Decision (Pass 20): the history logic moved into `lib/history.js` and got
22 tests, at the user's explicit request, after the fix was already
working.**

- **Why:** the fix was verified only by hand in a browser, because the test
  suite is lib-level and there is no harness for rendering components —
  so nothing would have caught a re-break. Rather than build a component
  test setup, the logic moved to where testability already exists.
  `computePracticeHistory(piece, chunks, limit)` returns
  `[{ day, label, unresolvedCount }]`; `unresolvedCount` is exposed
  specifically so tests can assert behavior without pinning display copy.
- **The tests were verified to be capable of failing.** Both bugs were
  deliberately re-introduced and the suite re-run: the unguarded lookup
  produced 8 failures (exactly the run-through and stale-id tests), and
  forcing section lookups to fail produced 3 (exactly the naming tests).
  A test that passes without being able to fail proves nothing — this check
  is worth repeating whenever a regression test is added here.
- **Consequence / precedent:** this is the standing answer to "component
  logic can't be tested." Move it to `lib/`. `npm test`: 256 → 278.

**Decision (Pass 22): the week view is navigation-only — no logging happens
from it, in either mode.**

A third view mode ("Week", between "Day view" and "View all" in
`TodayTab`) showing 7 days as cards, current day ringed, each card a link
into that day's own view. `components/tabs/today/WeekView.jsx`.

- **Why read-only, decided at the start of the pass rather than after
  building it:** two reasons, and the second is the one that settles it.
  A logging row needs clean reps, BPM, a timer and the suggested-tempo
  line — more than a 7-across grid can hold without becoming the day view
  again. More importantly, **a session logged from a cell that isn't today
  would be keyed to the wrong day**, and the maintenance ladder reads those
  day numbers to decide when a chunk next comes due. A grid invites
  clicking any cell, so inline logging there is an invitation to write
  ladder-corrupting data. The day view stays the single place work is
  recorded.
- **The window slides rather than paging fixed weeks:** it centres on the
  current day (day 7 of 21 shows days 4–10) and clamps at both ends, so
  the current day is always visible and the window is always a full 7 days
  when the plan has them. A plan shorter than 7 days shows all of itself.
  Deliberately different from `TimelineTab`, which pages *fixed* week
  blocks (days 1–7, 8–14) because it's showing the whole plan, not
  answering "what's around me now".
- **The highlighted cell is labelled "Today" or "Viewing"**, matching the
  tab header's existing `(viewing)` suffix — the current day can be a
  browsed day, and the two must not look alike.
- **Known duplication, accepted rather than fixed:** the card body — the
  New/Focus/Review groups with merged ranges — is now written twice, here
  and in `TimelineTab`. Not extracted to a shared card, because
  `TimelineTab` was outside the pass's scope and the two cards have
  genuinely different heads (plan-day + calendar date + highlight vs. plan
  day alone). **Anything changing day-card presentation must now change
  both files.** Extract if a third caller ever appears.
- **No CSS was added** — `.week-grid` and `.day-card` already existed for
  `TimelineTab`, so this reuses them; the current-day ring is an inline
  style. If that highlight is wanted elsewhere it should become a real
  class in `App.jsx`'s stylesheet rather than a third inline copy.

**Decision (Pass 22): in maintenance mode the week shows only today, and
says so — it does not leave the days ahead looking empty.** **Superseded,
in a later session, on direct request: the boundary below moved after
all — see the resolved open question, [Open questions](#open-questions),
"Should a piece in maintenance get a genuinely forward-looking week."**
The reasoning immediately below explains why this was the right call *at
the time*, not why the later reversal was wrong — kept for that context.

Past the end of a bounded plan there are no plan days left, so the week
view falls back to 7 calendar days around today. At the time, only today's
cell could carry content (the live due list); the days ahead read "Not due
yet" and the panel stated plainly that maintenance reviews come due one
day at a time.

- **Why it couldn't do better, at the time:** `computeDueReviews` answers
  "what is due as of this date" and nothing answered "what will be due on
  Thursday" — a forward-looking window was explicitly scoped out (see
  [Spaced repetition & maintenance](#spaced-repetition--maintenance),
  "Scoped out"). This was a deliberate design boundary, not an unfinished
  cell — until the later session's `computeDueOnDate` addition gave the
  days ahead something real to show.
- **Why not just leave them blank:** a blank cell reads as "nothing due
  Thursday," which is a promise this data cannot make — the honest state is
  "not known yet." Same principle as the rest of the app: don't imply
  information the model doesn't have. This reasoning is exactly why the
  later fix computes each day's *own* newly-due items rather than an
  accumulating "due by then" list — it still never implies more than it
  knows.

**Decision (Pass 23): learning-phase logging (`ChecklistItem`) gets an
inline, editable free-text note per chunk, reusing `piece.memoryAnchors`
rather than a new field — and the field's visible label changes from
"Memory anchor" to "Notes" everywhere it appears.**

- **No new data shape.** `piece.memoryAnchors` was already a flat
  `{ [id]: string }` map keyed by chunk/transition/section id, editable
  only from the Piece Map modal and previously shown only during revival.
  Confirmed against the actual code before writing anything new against
  it (the pass's own first instruction) rather than trusting
  Data-Model.md's existing description at face value. `lib/storage.js` is
  untouched by this pass — nothing about the shape needed to change.
- **The read became universal; the edit control did not.** `ChecklistItem`
  now reads a chunk's note straight off `piece.memoryAnchors` unconditionally,
  instead of requiring an explicit `memoryAnchor` prop from each caller.
  Editing is offered only where a write handler (`onSetMemoryAnchor`) is
  actually passed in — currently only `DayChecklist`, i.e. ordinary
  learning-phase logging. **Side effect worth knowing:** because the read
  is unconditional, notes now also surface (read-only) in the maintenance
  due-review panel, which never showed them before. Not deliberately
  scoped in — a consequence of reading straight off the piece rather than
  threading a second prop through every caller. Harmless, but a change in
  where this data is visible.
- **"Notes," not "Memory anchor," in the UI — component/prop names
  unchanged.** The data was never actually revival-specific (durable
  per-chunk metadata, read during ordinary practice too per
  Data-Model.md), but the old label described one *use* of the field (a
  mnemonic recall hook) rather than the field itself, discouraging the
  ordinary "watch this" observations that come up while learning. Renaming
  the component/prop (`MemoryAnchorField`, `memoryAnchor`,
  `onSetMemoryAnchor`) was deliberately left alone — that would touch every
  call site for a cosmetic win, not the persisted key itself, so there's
  no data-migration reason to do it now.
- **Known, pre-existing quirk this pass extends rather than introduces:**
  `ChecklistItem` is keyed by chunk id + role, not remounted on plan-day
  navigation, so if the same chunk+role reappears the next day, React
  reuses the component instance and the note editor's open/closed state
  can carry over, showing stale unsaved text. Reps/BPM/timer inputs
  already had this; the note editor is one more piece of state riding the
  same pre-existing pattern, not a new one.

**Decision (Pass 32a): the sidebar piece switcher sorts by a new persisted
`piece.sortOrder`, not `createdAt`, and is user-reorderable.**

- **Reorder UI moves whole switcher rows, not individual pieces within a
  work.** A row is either a standalone piece or an entire multi-movement
  work; up/down controls swap two adjacent rows and re-rank every piece to
  a fresh `0..n-1` sequence. Movement order *within* a work is untouched —
  still `createdAt`-driven via `groupPiecesByWork`/`partsOfWork`
  (`lib/works.js`) — confirmed before building anything special-cased for
  it that a work's movements already stay visually contiguous "for free":
  `groupPiecesByWork` groups on the position of a work's first-encountered
  movement in the sorted list, regardless of that movement's own
  `sortOrder`, so no work-specific reorder logic was needed at all.
- **Migration defaults `sortOrder` to the piece's own `createdAt`** rather
  than a freshly-computed cross-piece rank — since every already-loaded
  piece gets the same treatment, sorting by `sortOrder` reproduces exactly
  the `createdAt` order those pieces already had, so nothing reshuffles on
  first load after this shipped.
- **Import gets its own explicit order choice, not the usual
  most-recently-updated rule.** Every other scalar field on a matched
  piece resolves import conflicts by comparing `updatedAt` (see
  `mergeImportedPiece` above) — right for practice data, wrong for display
  arrangement. An unstale re-import (e.g. syncing a backup from a second
  device right after manually reordering here) must never silently
  reshuffle the switcher just because its timestamp happens to be newer.
  `sortOrder` was pulled out of that generic recency rule into its own
  per-import "keep what's here" / "use the imported order" pick in
  `ImportPiecesModal`, applied uniformly to every matched piece in that
  import (a single choice, not per-piece — order is a whole-list
  arrangement, no meaningful per-row "divergence" the way ladder state
  has one). Defaults to "existing" so an import never moves anything
  unless asked.
- **Found and fixed on critical review, not during the original build:**
  the reorder handler's `updatePiece` calls originally built the updated
  piece from a variable captured at render time instead of from the
  `current` value React hands the updater function — every other call
  site in `App.jsx` uses the live value. Not reachable as a live bug given
  this app's synchronous, single-tab architecture, but inconsistent with
  the established pattern and a landmine if that ever changes; fixed to
  match convention.
- **Deliberately deferred, flagged rather than folded in:** cross-work
  reordering semantics beyond what's obviously already free (this pass
  confirmed contiguity is free; it did not investigate whether more
  elaborate cross-work ordering rules are needed).

**Decision (Pass 125, the owner's request, 2026-10-27): the piece list scrolls
by itself while a piece is dragged near its top or bottom edge.**

- **The problem, as reported.** While trying Pass 122b on a preview the owner
  could not drag a piece "farther than the number of spots visible on the
  screen" and had to drag it in several hops to reach the top. The sidebar's
  list shows about seven rows (`max-height: 240px`, `overflow-y: auto`) and
  scrolls inside that window; a row moves by native drag and drop, and not
  every browser scrolls such a window while a drag is held at its edge (it did
  not in her Safari). So a piece could only be dropped on a row already in view.
  It had been this way since the list became reorderable (Pass 32a), and has
  nothing to do with Pass 122b. Several hops also touch more pieces than one
  drag does (a drag re-ranks every piece it passes), which gives a longer list
  more chances to meet another device's change.
- **What was built.** `lib/dragScroll.js`. While the dragged piece is within 36 px
  of the list's top or bottom edge the list scrolls that way, 8 px per 16 ms tick
  at the edge (or past it) and slower the further from it (a step is never 0
  inside the zone, and 0 on its inner border); a list too short for two full zones
  gets two half-height zones. It stops at once on a drop and on the end of a drag
  (including one released with no drop), and by itself if the list hears nothing
  from the drag for 700 ms, which is what happens when the pointer leaves the list
  (a browser fires "dragover" every 50 to 350 ms while a drag is held over it). A
  `dragleave` is deliberately not used: it fires between rows too, and not every
  browser reports where the pointer was, so acting on it could stop the scrolling
  every time a row passed under the pointer (something I could not rule out in
  Safari from here). `App.jsx` only connects it: the list's `onDragOver` reports
  the pointer, and a drop and `onDragEnd` stop it. The arithmetic and the
  timer loop are in the library and tested (`test/dragScroll.test.mjs`); the
  loop's timer and clock can be replaced so a test never waits.
- **Calls made** (each one constant in the file, easy to change): the zone is 36 px
  and the top speed about 500 px a second (about 15 rows a second, only right at
  the edge: half way into the zone it is half that, and the first pixel in is a
  slow creep), enough to cross a long list in a couple of seconds; a browser that
  already scrolls such a window natively (Chrome may) adds its own scrolling to
  this, so there it moves a little faster than in Safari, which was judged better
  than detecting the browser; it is scrolling done in JavaScript rather than a
  taller list (a taller list would push the rest of the sidebar down while it is
  open and would only move the limit).
- **Not changed:** what a drop does (`moveGroupTo`), the ranks it writes, the
  list's height, the mobile layout (the same list, absolutely positioned), touch
  screens (native drag and drop is a mouse and trackpad feature there as before),
  and keyboard use (there is none for reordering).
- **Open (also in the open questions at the end of this file):** the
  list keeps scrolling for up to 0.7 seconds after the pointer leaves it while still in
  the edge zone (the cost of not acting on `dragleave`); and in a browser that already
  scrolls such a list natively the two add up. (It was first not seen in Safari or with a
  real mouse; the owner's check on the preview, 2026-10-27, worked.)
- **Checked.** `npm test`: 1,496 pass when built on its own base, 1,574 after Pass 122b
  was merged in on 2026-10-27 (20 new either way); 19 of 20 deliberate breakages
  caught by a test (the 20th cannot change any output: the ramp is 0 on that
  border either way). In a real browser (the real app, 14 pieces, a synthetic drag
  holding the pointer where a person would): a piece grabbed at the bottom and
  held near the top edge reaches the top in about half a second and a drop on the
  first row puts it first, in one drag; the same the other way; scrolling stops
  at once on a drop and on a cancelled drag; held in the middle of the list, or
  with no drag under way, nothing scrolls; an ordinary short drag behaves exactly
  as before; the phone layout works the same. Tried again on the result of merging `main` in
  (12 pieces, both directions): the same, and Pass 122b's reorder note is still written by the
  drop. The pane's driver has no "hold the button down" step and Safari is not
  available where it was built, so all of the above used a synthetic drag. **Seen by the
  owner** in Safari, with a real drag, on the preview of pull request 76 on 2026-10-27:
  the check worked. Pull request 76 was merged the same day.

**Decision (user-directed): a chunk's first-encounter card states no BPM at
all — not the piece's target tempo, not a suggested starting tempo — next
to its reps requirement. Only reps are stated as a requirement there.**

- **Trigger:** two issues surfaced back-to-back in the same conversation.
  First, `getSuggestedStartingBPM`'s diminishing-returns curve (see
  [Algorithms.md](Algorithms.md#starting-suggested-and-demonstrated-tempo))
  was only calibrated at targets >= 100 BPM and could recommend a tempo
  *above* a low target (65 BPM target → 67 BPM "suggestion") — fixed with
  `MIN_STARTING_TEMPO_BUFFER` (15 BPM, `lib/confidence.js`), clamping the
  suggestion to `min(raw curve, target - 15)`. Second, once that was fixed,
  the user pointed out the deeper issue: `ChecklistItem` was showing
  "Target tempo: 65 BPM" and "Suggested starting tempo: 50 BPM" as prose
  lines sitting right next to "Need 3 clean reps to progress this chunk" —
  reading as a tempo requirement on the very first attempt, even though
  `requirementText` already correctly states a reps-only requirement then
  (`practiceBPM == null`), and `classifySessionOutcome` treats a null
  `practiceBPM` as already-cleared, so no tempo is actually enforced yet.
  The suggestion undermines its own disclaimer ("slower is fine") by being
  stated as a specific number in the same breath as a stated requirement.
- **Fix, scoped precisely to first encounter.** Both lines in
  `ChecklistItem` (`src/components/tabs/today/ChecklistItem.jsx`) are now
  gated on `!isFirstEncounter` — the same flag (`practiceBPM == null &&
  entry.sessions.length === 0`) already used elsewhere in this component,
  not a new concept. Once a real session is logged (or, for the Target
  tempo line, even after just a skipped/provisional Interleaved-mode
  entry — `isFirstEncounter` is `false` the moment `sessions.length > 0`,
  stricter than the old `practiceBPM == null` check that line alone used),
  both lines can show again exactly as before.
- **The "BPM achieved" input's placeholder deliberately keeps showing
  `suggestedStartingBPM`.** Ghost text in an empty input is a different UX
  register from an assertive sentence — it doesn't read as a stated rule,
  and removing it entirely would leave a first-time learner with zero
  starting-point guidance. Only the prose lines were removed.
- **`getSuggestedStartingBPM`'s return value is untouched and still fully
  wired through** — `handleLogSession`'s persisted `suggestedStartingBPM`,
  `needsRelearning`'s rule 4, and the placeholder above all still consume
  it; only its *first-encounter visible sentence* is gone. `InterleavePanel`
  needed no change: by construction (chunks there have already graduated
  past Stabilizing) `isFirstEncounter` is never true in that surface, and
  it never rendered either line to begin with.

**Decision (Pass 43): Overview gets a one-click "Continue learning"
shortcut into Today's Practice, under the title card — hidden during an
active revival, relabeled "Continue maintenance" once the plan is actually
finished.**

- **Why:** Overview previously had no way to jump into practice itself,
  only into Revival (via "Start/Continue revival") or via the sidebar's
  own "Today's Practice" nav item.
- **Destination, not a new navigation concept:** the button calls the
  existing `onSelectDay(null)` — the same "reset to real-time" sentinel
  `onJumpToday` already uses — instead of a new handler, so it lands
  exactly where the sidebar's own nav item would, including resetting any
  stale day the app happened to be showing.
- **Hidden, not relabeled, during revival:** "Start/Continue revival" is
  already the primary action for that state in the same area; showing
  both would be two competing primary buttons at once.
- **Relabel, not hide, once the plan is actually finished
  (`isPlanActuallyComplete`, Pass 39):** the destination (Today's Practice)
  is still meaningful in maintenance — `computeDueReviews` still surfaces
  content there — so hiding the shortcut would remove something still
  useful. "Continue maintenance" reuses Master Agenda's existing
  Learning/Maintenance/Revival vocabulary rather than inventing new terms.

**Decision (Pass 45): Overview's "first week" list now shows which past
days were actually completed, via a new shared
`classifyDayCompletion(day, piece, currentDay)` (`lib/scheduling.js`) —
written standalone so the Timeline tab can reuse it instead of duplicating
the logic.**

- **What it returns:** `"future"` (day ≥ currentDay), `"done"` (every chunk
  the day scheduled has that exact day in its own `doneDays`), `"behind"`
  (something scheduled, not all done), or `"empty"` (nothing scheduled at
  all — a rest day, or any other empty day). A past day is grayed whether
  `"done"`, `"behind"`, or `"empty"`; only `"done"` gets struck through.
- **`"empty"` is deliberately its own state, not folded into `"done"`.**
  Grayed-but-not-struck reads as "nothing to do here"; struck-through
  "Nothing scheduled" read as claiming work was completed that never
  existed. It was actually built the first way (empty collapsed into
  `"done"`) and corrected to a separate `"empty"` state once the
  struck-through "Nothing scheduled" row was pointed out — not designed
  right from the start.
- **Today's row gets a "(behind N chunks)" note** when
  `computeScheduleStatus`'s existing `missedCount` is nonzero — reused
  directly, not recomputed, per
  [AI-GUIDELINES.md](AI-GUIDELINES.md#prefer-extending-existing-systems-over-creating-parallel-systems).
- **Known gap, fixed in a later session:** a consolidation day's
  `reviewChunkIds` lists every practice chunk, but logging that day's
  run-through (`handleLogRunThrough`, `App.jsx`) only ever writes the
  synthetic `"__consolidation__"` progress entry, never each individual
  chunk's own `doneDays` — so a logged consolidation day used to still read
  `"behind"` here. **Resolved on direct request**: `classifyDayCompletion`
  now checks `"__consolidation__"`'s own `doneDays` for a consolidation day
  instead of the per-chunk list — see
  [Open questions](#open-questions) for the resolution. See
  [Algorithms.md](Algorithms.md#behind-schedule-detection). **Since
  Pass 46**, the Timeline tab reuses this same `classifyDayCompletion` call
  for its own past-day graying/check mark, so this gap now reads the same
  way on a third surface, not just Overview's first-week list. **Since
  Pass 67, more likely to actually surface to a learner, not just a fourth
  surface:** Today's Practice's catch-up-button scan (`findEarliestBehindDay`)
  now runs unconditionally instead of behind a practice-chunk-only
  pre-check (`hasBehindWork`, removed). That old pre-check accidentally
  masked this exact gap whenever every practice chunk was otherwise done —
  the button simply never showed. With the pre-check gone, a piece that's
  fully caught up except for this consolidation-day quirk can now show
  "Go to Day N" and send the learner to a day they already logged. Not
  destructive (no data is touched, and the day's own content still shows
  it was done) — just a more visible instance of a gap that was already
  here, found during Pass 67's own review rather than newly introduced by
  it.
- **Known gap, the note half fixed in a later session: not revival-aware.**
  A piece that's both mid-revival and behind on its *original*
  (pre-revival) schedule used to still show the "(behind N chunks)" note
  and first-week graying against that original plan, not the revival plan
  the learner is actually following. Not a new inconsistency on its own —
  `ScheduleBanner` already shows "N days behind schedule" during revival
  today — but it's a second surface carrying the same one. **Since Pass
  46, make that three surfaces**: the Timeline tab's own past-day
  graying/check mark reuses the same `classifyDayCompletion` call, with
  the same lack of revival-awareness. **Resolved, the text-note half, on
  direct request**: `OverviewTab` now suppresses the note while
  `isInRevival(piece)`. The "graying" half turned out not to be a
  distinct, separately-suppressable thing on closer look — see
  [Open questions](#open-questions) for the full resolution.

**Decision (Pass 46): the Timeline tab gets completion states and its own
reschedule entry point — a direct application of Pass 45's shared
classifier plus one new entry point, nothing more.**

- **Completion states:** every day card runs `classifyDayCompletion(d,
  piece, currentDay)`. A non-`"future"` day gets a `day-past` class
  (opacity 0.55, matching the weight Overview already uses); a `"done"` day
  additionally gets a small, muted `Check` icon next to its day number —
  not a strikethrough, since a card grid reads differently than Pass 45's
  text list even though the classification itself is identical, reused
  rather than duplicated.
- **Reschedule entry point:** Timeline had none before this. Rather than
  build a second button/modal pairing, it renders the same `ScheduleBanner`
  component Overview and Today already do, passed the same
  `piece`/`chunkSet`/`timeline`/`currentDay`/`onReschedule` props.
- **Verified:** manually in the browser — a piece rescheduled behind
  schedule showed matching gray/check states across every past day, and
  the reschedule banner appeared and worked identically to Overview's.
  `npm test`: 411/411.
- See [Algorithms.md](Algorithms.md#behind-schedule-detection).

**Decision (Pass 47): Today's Practice gets a "Go to Day N" catch-up
button — an alternative to Reschedule, not a replacement — folded into the
same `ScheduleBanner`, not a second banner.**

- **Why:** the point is to always have a way to get to the last incomplete
  task, regardless of whether the learner wants to actually rebalance the
  plan or just go finish what's sitting there. Rescheduling changes the
  plan itself; this just moves the learner to old, still-valid work.
- **Visibility (original gate, superseded by Pass 67 below):** shows
  whenever `computeScheduleStatus`'s `remainingChunkIds` is non-empty and
  at least one of those chunks was introduced on a day before today —
  **deliberately fires even when today's own checklist also has
  incomplete items**, not only when today's checklist is empty. Raised
  directly by the user after the first version read a stricter, "only when
  today is otherwise done" condition from the pass prose; corrected on the
  spot ("it should definitely show up if there are incomplete tasks"). The
  "fires even with other incomplete items" intent survives Pass 67's
  change intact — only the practice-chunk-only scope of the pre-check was
  the problem, and that check is gone outright, not narrowed.
- **Target-finding:** scans `timeline.days` from day 1 forward, using
  `classifyDayCompletion` (Pass 45) to find the first `"behind"` day,
  reusing the same definition of "incomplete" every other completion
  surface already uses rather than inventing a second one.
- **Merged into `ScheduleBanner`, not a second banner:** built as its own
  standalone banner first, directly below `ScheduleBanner`; on request,
  folded into the same banner instead once both existed side by side and
  visibly stacked. `ScheduleBanner` (`components/ScheduleBanner.jsx`) took
  two new optional props, `earliestBehindDay`/`onDayChange` — Overview and
  Timeline don't pass them and render exactly as before; Today's Practice
  passes both, gets a second button and different copy ("Life happens.
  Rebalance incomplete tasks across your remaining plan days, or pick up
  where you left off.") in the same banner. Placed above the first task
  card, not below the checklist, per explicit request — the point is to be
  seen without scrolling past everything else first.
- **Verified:** manually in the browser, both before and after the merge —
  button appears/hides correctly, jumps to the correct day, and Overview/
  Timeline's banner is provably unchanged (same copy, same single button).
  `npm test`: 411/411 throughout.
- **A real bug found here, fixed in the Pass 48 entry below:** the day
  search above has no idea a day it finds might later be collapsed by Pass
  48's fix — see that entry.
- See [Algorithms.md](Algorithms.md#behind-schedule-detection).

**Decision (Pass 48): a day whose entire original task list was swept
into a reschedule collapses to a plain "Tasks rescheduled" line — Timeline
and Today's Practice (single-day view and "View all") alike — instead of
re-showing content that's since moved elsewhere.**

- **Why:** `getEffectiveTimeline` only replaces days from the reschedule's
  `asOfDay` onward; an untouched day further back keeps its exact
  pre-reschedule `newChunkIds`/`specialChunkIds`/`reviewChunkIds`, which is
  now a stale duplicate of wherever that same content actually got moved.
- **Only collapses when EVERY original item moved.** A day with any mix of
  done, still-legitimately-scheduled, and moved items renders completely
  normally — no per-item filtering within a day, by design (a mixed day
  can still show a moved item's stale chip alongside its real, current
  placement elsewhere; accepted as the trade-off for keeping this a
  whole-day decision, not a per-task one).
- **No destination reference on the collapsed line** ("Tasks rescheduled,"
  never "moved to day N") and **no special-casing for more than one
  reschedule** — re-evaluated against whatever `piece.rescheduleMarker`
  currently holds on every render, same as everything else here.
- **A day's list routinely contains a transition or combo id, which is
  never itself in `rescheduleMarker.remainingChunkOrder`** (that list —
  built by `computeScheduleStatus` — only ever tracks *practice*-chunk
  ids), even when the transition/combo genuinely rode along with an
  untouched neighbor into the rescheduled remainder. A day-1-style day
  with zero specials is the only case a bare "is this id in
  `remainingChunkOrder`" check would ever collapse correctly — nearly
  every day past the first has at least one transition, since a
  transition is always introduced the day right after both its flanking
  chunks. Confirmed by direct calculation before deciding the scope:
  literal list-membership alone would have satisfied this pass's own
  "several fully-untouched past days" verification criterion for exactly
  one day. Fixed by recognizing a transition/combo as "moved" whenever its
  linked practice chunk(s) are in `remainingChunkOrder` — mirroring
  `getEffectiveTimeline`'s own relocation filter (including combos'
  asymmetric "only `linkedIds[0]`" rule) rather than inventing a new
  definition of "moved."
- **Verified TodayTab's single-day view can reach a fully-swept day** —
  the pass's own description flagged this as something to check, not
  assume ("it shouldn't, day nav should skip past it"). It can: Previous/
  Next-day are plain ±1 steps with no skip logic at all, confirmed by
  navigating there directly. Not an extra bug to fix — `DayChecklist.jsx`
  is the same component behind both View all and the single-day view, so
  the one collapse check already covers this reachable path.
- **A real bug found and fixed in the same session:** the Pass 47 catch-up
  button's day search had no idea a day it found could since be collapsed
  by this — it kept finding the earliest *original* behind day (reliably
  day 1, once any reschedule has happened) and sending the learner to a
  screen with nothing on it. Confirmed live: after a reschedule and enough
  simulated time passing, the button read "Go to Day 1" and led to a bare
  "Tasks rescheduled" line. Fixed by giving that search the same
  `isMovedId`/`isFullySwept` check and having it skip a day the check
  applies to, continuing to scan forward — confirmed live again afterward:
  the button correctly read "Go to Day 3" (the actual earliest day with
  real incomplete content) and led there.
- **Verified:** built a piece with a mixed day (one done chunk, two moved
  ones) alongside several fully-swept days, rescheduled it, and confirmed
  in the browser on both Timeline and Today's Practice: fully-swept days
  read "Tasks rescheduled," the mixed day still rendered its full real
  checklist, and the moved chunks correctly appeared on their new day.
  `npm test`: 412/412 (see the getEffectiveTimeline entry above for the
  regression test).
- See [Algorithms.md](Algorithms.md#rescheduling) and
  [Algorithms.md](Algorithms.md#behind-schedule-detection).

**Decision (Pass 67): the Pass 47 catch-up button's `hasBehindWork`
pre-check is removed — `findEarliestBehindDay`'s own scan is now the sole
source of truth for both whether the button shows and which day it
targets.**

- **Why:** the Pass 47 entry above's "Visibility" bullet describes the
  original gate — `computeScheduleStatus`'s `remainingChunkIds` non-empty
  and at least one of those chunks introduced before today — which only
  ever looked at *practice chunks*. A piece where every practice chunk had
  a logged session, but a past transition, combo, or live-due review still
  had zero `doneDays` for its day, read as "nothing behind" and hid the
  button even though `findEarliestBehindDay`'s own scan (via
  `classifyDayCompletion`, item-type-agnostic since Pass 45) would have
  found and pointed at that day correctly on its own.
- **Fix:** delete `hasBehindWork` entirely; call `findEarliestBehindDay()`
  unconditionally. Its own `dayNumber >= currentDay` boundary and existing
  `isFullySwept` skip (Pass 48) already do everything the pre-check was
  trying to do, just correctly and for every scheduled item type.
  `ScheduleBanner.jsx` needed no change — its `hasCatchUp` gate already
  keyed off `earliestBehindDay` alone; the narrower precondition was only
  ever layered on in `TodayTab.jsx`.
- **Verified:** a scratch script reproducing `findEarliestBehindDay`
  verbatim over real `computeTimeline`/`generateAllChunks` fixtures (the
  component itself has no test harness — see
  [AI-GUIDELINES.md](AI-GUIDELINES.md)) confirmed the button now renders
  and targets the correct day when every practice chunk is logged but a
  transition is behind, still doesn't render when nothing is behind, and
  still skips a fully-swept rescheduled day. `npm test`: 563/563.
- See [Algorithms.md](Algorithms.md#behind-schedule-detection).

**Decision (Pass 68): `SectionRunThroughPanel` only renders on real
"today" — `sectionRunThroughGate`/`computeSectionRunThroughs` themselves
are untouched.**

- **Why:** those two functions (`lib/chunking.js`) answer "is this due
  right now" off current, live session counts, with no day parameter —
  correct for what they're actually asked, per the Pass 49 decision above.
  But `SectionRunThroughPanel` rendered that same live answer regardless of
  which day the learner was actually looking at, so browsing back to a
  completed past day (or forward past today) showed *today's* due/locked
  state mislabeled as that day's own — and logging one from a past day
  would have silently attributed the session to `currentDay`, backdating
  it, since `SectionRunThroughPanel` passes `currentDay` straight through
  to `ChecklistItem` as the day a logged session gets attributed to.
- **Fix:** thread `isRealToday` (already computed by `TodayTab` for other
  panels) into `SectionRunThroughPanel`, and return `null` — skipping the
  `computeSectionRunThroughs` call itself, not just hiding its result —
  whenever it's false. The backdating risk is closed for free by the same
  gate: once the panel only ever renders when `isRealToday`, `currentDay`
  at render time is always the real current day by construction, so it
  needed no separate fix.
- **Deliberately not touched:** `sectionRunThroughGate`'s due/locked math
  and the parity-check threshold sequence (Pass 49) — the bug was entirely
  in *when* the answer got displayed, not in the answer itself, so no day
  parameter was added to either function.
- **One implementation deviation from how this was scoped:** doing the
  early return literally *before* the existing `useMemo` call (skipping
  the hook itself on a non-today render) would violate React's rules of
  hooks — this component never unmounts when the learner navigates days,
  so `isRealToday` flips on the same mounted instance across renders,
  and conditionally skipping a hook call between renders of one instance
  throws ("Rendered fewer hooks than expected"). Implemented instead as
  `useMemo(() => (isRealToday ? computeSectionRunThroughs(...) : []), […,
  isRealToday])` followed by the early return — same "skip the real
  computation" property, no crash risk.
- **Verified:** manually in the browser with a throwaway test piece —
  confirmed the panel shows (unlocked, loggable) on today; disappears when
  browsing to a completed past day; does not retroactively appear on a day
  before a session that had just pushed the section's count to its next
  due threshold; and stays hidden on a non-today day across Week view,
  View all, and Interleaved mode alike (not just Day view), since the
  panel sits outside `TodayTab`'s `viewMode` conditional entirely and this
  one gate covers all of them. `npm test`: 563/563, unchanged (no `lib/`
  logic changed).
- See [Algorithms.md](Algorithms.md#section-run-throughs).

**Decision (Pass 84): the "today" tab is relabeled Daily Practice
everywhere it's named in the app, and its own `<h1>` now renders only on
the real current day.**

- **Why:** a plain rename request, plus a request to stop the heading (and
  its "(viewing)" qualifier) from implying the tab has a per-day identity
  worth restating on every browsed day — the day-count line under it
  already communicates which day is showing.
- **Renamed:** `NAV_BASE`'s "today" entry label (`App.jsx`), and the three
  `window.alert`/`window.confirm` strings that reference the tab by name
  (the single-piece "nothing left to reschedule" alert, and both halves of
  the bulk "Reschedule all" stuck-pieces message).
- **Heading gating:** `TodayTab.jsx`'s `<h1>` is now `{isRealToday &&
  <h1>Daily Practice</h1>}` — the same `isRealToday`-gates-a-display-element
  idiom Pass 68 established for `SectionRunThroughPanel` (see
  [UX-Principles.md](UX-Principles.md#a-browsed-day-is-not-now--live-unscoped-state-must-not-leak-onto-it)),
  reused here for a plain heading rather than a live due-status computation.
  The `" (viewing)"` suffix on the "Day X of Y" line was removed at the same
  time — that line still renders on every day, real-today or browsed,
  just without the now-redundant qualifier (the heading's own absence
  already signals "not today").
- **Deliberately not touched:** anything that determines `isRealToday`
  itself, and every other tab's own heading behavior — this pass only
  changed Daily Practice's own header.
- **Verified:** manually in the browser with a throwaway test piece — sidebar
  reads "Daily Practice"; the heading shows on real today and disappears
  entirely (no gap, no leftover text) when browsing to another day via
  day-nav or Timeline; "Day X of Y" displays correctly, unqualified, on
  both. The two reschedule alert paths were fired live (not just read from
  source) by seeding a test piece into a "stuck" state — every practice
  chunk and transition logged, but pushed behind schedule via a backdated
  `startDate` — and reading the resulting `window.alert` calls off the
  console, since native dialogs are suppressed in the automated browser;
  see [AI-GUIDELINES.md](AI-GUIDELINES.md) for that technique. `npm test`:
  592/592.
- **Same-session follow-up, once a critical review flagged it:**
  `DayChecklist.jsx` carried two literal microcopy strings ("see Today's
  Practice") the pass itself had left out of its stated Touches list — a
  real, live inconsistency between the tab's name everywhere else and
  this specific line of copy, not caught until a skeptical second pass
  over the diff asked what was still open. Fixed the same way as the rest
  of the rename (find-and-replace, no logic touched); re-verified `npm
  test`: 592/592 (unchanged, since this is component text with no `lib/`
  logic behind it — no test harness exists for component rendering, see
  [AI-GUIDELINES.md](AI-GUIDELINES.md)). **Found while verifying this
  follow-up, flagged rather than folded in unprompted, then fixed once
  asked for explicitly:** `ProgressTab.jsx` had two more "check items off
  in Today's Practice" lines, on the Outcome-breakdown and
  Recent-practice-history empty states — now also renamed, verified live
  against a fresh piece's actual empty state (not just a compiled-output
  check) — see [Open questions](#open-questions) below.

**Decision (Pass 85): `.ghost-btn:disabled` gets a real visual treatment —
`{ opacity: 0.45; cursor: not-allowed; }` (`App.jsx` CSS) — matching the
existing `.primary-btn`/`.danger-btn:disabled` pattern exactly.**

- **Why:** the request named one symptom (the Interleaved practice button
  looking identical whether enabled or disabled), but the actual gap was
  that `.ghost-btn` itself had no `:disabled` rule anywhere in the shared
  stylesheet — a class-level bug, not a one-button bug. Fixed at the
  class level rather than patching the Interleaved button alone.
- **Audit (asked for, not exhaustive rework):** grepped every `ghost-btn`
  use for a conditional `disabled` prop and found exactly three real
  sites — not just the one named. (1) The Interleaved practice button
  (`TodayTab.jsx`, `interleaveItems.length < 2`, untouched gating logic
  from Pass 69). (2) Revival reassessment's chunk-nav "Previous" button
  (`PieceMapTab.jsx`, `sequentialMode`, disabled on the first item) — had
  *no* prior styling at all, same bug as the Interleaved button, previously
  unnoticed. (3) Settings' "Archive piece" button — already had a bespoke
  inline-style workaround for this exact gap (see the follow-up below).
  Every other `disabled` button in the app is a `.primary-btn`,
  `.danger-btn`, or `.icon-btn`, all already styled — unaffected.
- **0.45, not 0.4:** `.primary-btn:disabled` uses `0.45`, `.danger-btn:disabled`
  uses `0.4` — two slightly different existing values to choose between.
  Picked `0.45` specifically to match the Archive button's own pre-existing
  inline workaround exactly (see below), so that button's look doesn't
  shift at all once the workaround is removed.
- **Verified:** `npm test`: 592/592 (pure CSS, no logic touched). Live in
  the browser: the Interleaved button confirmed disabled+grayed with 0
  graduated chunks *and* with exactly 1 (Pass 69's `< 2` threshold means 1
  must still be disabled, not just 0 — checked both, not only the
  boundary's obvious side), then confirmed fully enabled-looking at 2.
  The Revival "Previous" button confirmed grayed on item 1 of a real
  reassessment flow, normal on item 2. All via actual computed
  `opacity`/`cursor`/`disabled` reads, not just a screenshot glance.
- **Same-session follow-up, once asked for explicitly:** Settings'
  "Archive piece" button had a bespoke `ARCHIVE_LOCKED_STYLE = { opacity:
  0.45, cursor: "not-allowed" }` inline-style constant (`SettingsTab.jsx`)
  — a manual workaround for exactly this gap, predating this fix. Now
  redundant, since the new shared rule produces an identical result.
  Removed the constant and both `style={...}` props referencing it,
  keeping only `ARCHIVE_LOCKED_TITLE` (the tooltip text, unrelated to the
  visual fix). Re-verified live, both places this button renders (piece
  "active" and "paused" status): still grays identically, now via the CSS
  class alone (`hasInlineStyle: false`), tooltip text still present. This
  button was the subject of a past documented regression (Pass 43/45 —
  `pointerEvents: "none"` silently killing the tooltip, see the entry
  above and [AI-GUIDELINES.md](AI-GUIDELINES.md)) — confirmed that fix
  wasn't undone by this cleanup.
- **A real, hedged finding from testing, not just inherited belief:** the
  removed `SettingsTab.jsx` comment used to claim `.ghost-btn:hover`
  (unlike `.primary-btn:hover:not(:disabled)`/`.danger-btn:hover:not(:disabled)`,
  it has no `:not(:disabled)` guard) still shows the brass hover tint on a
  disabled button, calling it "a minor, harmless cosmetic quirk." A real
  mouse hover on a disabled ghost-btn in this session's test browser
  (`computer` tool, not a scripted `dispatchEvent`) showed `:hover`
  technically matching (`btn.matches(':hover')` → `true`) but *no* visual
  change at all — border-color and background stayed at their non-hover
  defaults. Cross-checked against hovering an *enabled* ghost-btn in the
  same session to confirm the hover mechanism itself works (it does: brass
  border, tinted background). So the old "harmless quirk" doesn't actually
  reproduce in this browser — genuinely verified, not assumed. **Not
  fixed anyway, and not claimed to be universally true:** only checked in
  one browser engine; `.ghost-btn:hover` was deliberately left without a
  `:not(:disabled)` guard either way, since the fix requested was styling
  the disabled state, not auditing the hover rule. See
  [AI-GUIDELINES.md](AI-GUIDELINES.md#a-docs-claim-about-existing-behavior-is-a-claim-not-a-fact--check-it).

**Decision (Pass 93): Settings splits into app-wide settings and a
separate "Edit piece settings" page — confirmed by mockup before any code,
per the request's own Step 0.**

- **The mockup step caught real preference mismatches before
  implementation, not after.** A static HTML page (reusing the app's own
  CSS, nothing committed) showed three framed views — the trimmed landing
  page, the edit page with a proposed "Applies immediately" group below
  Save/Discard, the sidebar button on a non-Overview tab — before any
  React code was written. The user's answers changed the recommended
  design on two of the three flagged forks: Focus spots, the revival
  tempo field, and "Mark as learned elsewhere" moved from the
  recommended "outside the draft, applies immediately" group into the
  draft form itself (saved with Save changes, discarded with Discard);
  "Mark as learned elsewhere" also gained a confirmation dialog, on the
  user's own reasoning that flipping it can reclassify a piece's whole
  schedule state. Only Practice status and Delete stayed in the
  immediate-apply group. Piece details survived as "Current piece
  details," trimmed to drop the Sections/Chunk size/Recurring material
  rows that are now only editable, never just read, on the edit page.
- **A real, unrelated bug was found while implementing the confirmed
  design, not invented to justify a rewrite:** the edit page's Save
  handler wrote the whole draft — a snapshot of the piece taken when
  editing started — back over the live piece. Since three of the moved
  controls (Focus spots, the revival tempo, "Mark as learned elsewhere")
  now live inside that same draft, and the two that stayed outside it
  (Practice status, Delete) already acted on the live piece immediately,
  Save could silently undo a Pause/Archive done from the same page, or
  wipe out practice logged, a rating changed, or a revival ended while
  the page sat open. Reproduced live: rate a chunk from Daily Practice
  while the edit page is still open elsewhere, return, click Save — the
  rating was gone.
- **Fixed with an allow-list (`EDIT_FORM_FIELDS`, `lib/pieceEdit.js`),
  not a block-list, on purpose.** `mergeEditedPiece(livePiece, draft)`
  takes only the fields the form actually edits from the draft and keeps
  everything else — `progress`, `memoryAnchors`, `status`, the rest of
  `revival`, `lastLoggedAt`, `sortOrder` — from the live piece. An
  allow-list fails loud: forget to add a new form field to the list and
  the edit simply doesn't save, caught the first time anyone tries it. A
  block-list fails silent: forget to add a new *non-form* field to a
  protected list and Save quietly wipes it the next time someone edits
  the piece while something else touched that field — the exact bug
  this was built to fix, reintroduced by the opposite mistake. Verified
  by temporarily reverting the fix and re-running the same live repro
  (confirmed it reproduces), then restoring it (confirmed it doesn't) —
  not just reasoned through. 11 new regression tests
  (`test/piece-edit.test.mjs`), including the exact chunk-size-change
  case (re-homing progress onto new chunks must read live progress, not
  the draft's stale copy, or newly-logged practice is lost in the same
  way).
- **Verified:** full test suite green (726 tests, 11 new), clean build.
  Manual, in-browser: the sidebar button opens the edit page from all
  seven tabs; Pause/Archive/Resume/Reactivate, Mark as learned elsewhere
  (Cancel/OK/Undo), Focus spots, Delete, and the revival tempo field all
  work exactly as before from their new locations; Discard reverts a
  Focus spots or revival-tempo change while leaving a same-page Pause
  intact; the leave-confirmation for an unresolved Interleaved provisional
  or a running revival assessment timer still fires when the sidebar
  button is clicked from Daily Practice.
- See [Architecture.md](Architecture.md#main-ui-components) (the `SettingsTab`
  row) for the full page layout and
  [AI-GUIDELINES.md](AI-GUIDELINES.md#verify-a-regression-test-can-actually-fail)
  for the general pattern this data-loss fix followed.

**Decision (Pass 94): small UI fixes — one width rule for form controls, an
exit for Interleaved mode, the catch-up button hidden on its own day, modal
button spacing, and the obsolete "Tempo ratchet" editor removed.**

- **One width rule instead of per-site patches.** A toggle or standalone
  button directly inside a `.field` (or an add-row `.pairs-list`) used to
  stretch to the column's full width — a flex column's default
  `align-items: stretch` — and each site that noticed had patched it with its
  own inline `alignSelf: "flex-start"`. One CSS rule (`.field > .segmented`,
  `.field > .ghost-btn`/`.primary-btn`/`.danger-btn`, `.pairs-list >
  .ghost-btn`) now covers them all; the two inline patches that were direct
  children of a `.field` (Wizard's focus-spots toggle, `ScheduleFields`'
  practice-days toggle) were deleted. Text inputs, selects and textareas
  deliberately stay full width; the sidebar's `.ghost-btn.full` is
  intentionally full width. Patches on controls that are *not* in a `.field`
  (Master Agenda's sub-tab toggle, Overview's "Continue learning", the
  Interleaved button, etc.) were left, since the rule wouldn't cover them.
  **Audit finding beyond the listed sites:** the "Add section / Add tempo
  zone / Copy ranges from sections / Add recording / Add document / Add
  repeated passage" buttons were also stretched (they sit in `.pairs-list`,
  not `.field`), so that one selector was added to the same rule.
- **Interleaved exit.** The "Interleaved practice" button reads "Exit
  interleaved practice" while in the mode and returns to Day View — through
  `leaveInterleaved`, like every other exit, so an unconfirmed provisional
  session still gets the warn-and-discard prompt. Its "needs two qualifying
  chunks" disable applies only to entering, so a pool that drops below two
  mid-session (e.g. confirming a failed attempt demotes a chunk back to
  Stabilizing) can't trap you in the mode. Returning to the *previous* view
  mode instead of Day View was considered and deliberately not built.
- **Catch-up button on its own day.** `TodayTab` passes `earliestBehindDay`
  as `null` when it equals the browsed day. `ScheduleBanner` itself is
  untouched — Pass 74 made it `realCurrentDay`-only on purpose.
- **Modal footers.** `.modal-foot` gained `gap: 12px` and `flex-wrap: wrap`;
  the two-button footers still sit left/right, and the reschedule dialog's
  four buttons no longer touch when they wrap.
- **"Tempo ratchet" removed from `LadderConfigEditor` (UI only).** The three
  `ladderConfig.bpmSteps` fields were an editor for the old flat step sizes,
  which the gap-proportional `tempoRatchet` (Pass 59) replaced as the
  primary mechanism; the flat values are now only the fallback for a chunk
  with no target BPM. The config, storage, Wizard defaults and
  `lib/ladder.js` are untouched, so tempo behavior is unchanged (verified: a
  no-target chunk logged at 60 BPM moves to 62). **Flagged consequence:**
  anyone who customized `bpmSteps` keeps their values but can no longer
  edit them. Removing `bpmSteps` from config/storage/`ladder.js` entirely
  would need a hardcoded fallback and a decision about those customized
  pieces — not done here. The Stabilizing/Settling "Tempo floor (fraction of
  target)" fields are a different, still-live setting and stay.

**Decision: no em dashes in user-facing copy (Pass 80, redone after Pass
104).**

- **What:** every string the app displays was reworked to drop its em dash,
  about 125 across 30 files, each rewritten as a period, comma, colon, or
  parenthetical, whichever read most naturally. A bare "—" empty
  placeholder became "n/a". A focus spot row in Piece Map's chunk detail
  uses the middle dot it already used for its other separator ("name ·
  m. 24 · Open"). Master Agenda's Status labels use a colon ("Busy day: 3
  pieces scheduled", "Light: technique only"), overriding Pass 102's
  em dash, which was only chosen to match the others.
- **Why redone:** the original Pass 80 (Sep 4) was built on a branch that
  was never pushed or merged. By the time that came up, `main` had moved
  on through Passes 81–104, including new copy with em dashes of its own,
  so the change was rebuilt from scratch on current `main` rather than
  rebased.
- **Guard:** `test/copy-style.test.mjs` compiles every file in `src/` with
  esbuild (comments stripped, strings kept) and fails if an em dash
  survives. It exists because the rule alone wasn't enough: `CLAUDE.md` and
  `docs/` are full of em dashes, and new copy keeps picking up the habit
  from them. Comments and docs stay exempt by design. The house-style rule
  is in [AI-GUIDELINES.md](AI-GUIDELINES.md#no-em-dashes-in-user-facing-copy).

**Fix: Progress's "Actual vs. planned progress" chart — four bugs, reported
from a screenshot of a 57-day plan.**

- **Overflowed the card.** Each day's column had a fixed minimum width, so
  a plan past about 40 days ran off the right edge. Columns now shrink to
  fit (`.progress-chart.by-day`, scoped so the "Estimated vs. actual
  practice time" chart, which shares the base classes, is unchanged).
- **Every 5th day's bars sat higher.** Only numbered days rendered a label,
  and the label pushed that column's bars up, reading as a spike every five
  days. Every column now reserves the same label slot.
- **"Planned" double-counted after a reschedule.** A running sum of each
  day's `newChunkIds` counted every chunk the learner hadn't started twice:
  on its original day and again where the reschedule moved it. Real data:
  35 planned on a 27-chunk piece, 80 on a 24-chunk one. Each chunk now
  counts once, on its first planned day. **Chosen over "count each chunk at
  its current planned day"**, which would rewrite past days so a
  reschedule made the learner look like they had been on schedule all
  along; first appearance keeps the past as it was actually planned.
- **"Actual" drew bars on future days**, carrying today's total forward.
- The math moved to `computeIntroductionProgress` (`lib/history.js`) so the
  double-count has a regression test (`test/history.test.mjs`), confirmed
  to fail with the old running sum. See
  [Algorithms.md](Algorithms.md#actual-vs-planned-progress).
- **Not fixed, noticed while verifying:** at mid-size windows (roughly
  820–1180px) the Consistency heatmap above this chart holds the whole page
  wider than the window. Pre-existing and unrelated to this chart; left for
  its own change.

## Data model

**Decision: `piece.sections` (musical form) and practice chunks are kept as
fully separate concepts, even though practice chunks carry the legacy
internal `kind: "section"` — accepted as a known naming wart rather than
fixed immediately.**

- **Why not fixed yet:** Renaming touches scheduling/generation code broadly
  for a purely cosmetic (to a reader, not the user) improvement; correctly
  filed as [Roadmap.md](Roadmap.md) housekeeping rather than urgent.

**Decision: storage is real `localStorage`, not the Claude.ai-artifact-only
`window.storage` API used during the app's original artifact phase.**

- **Why:** `window.storage` doesn't exist outside the Claude.ai sandbox;
  swapped during the migration to a real Vite project so the app can run
  anywhere.

**Decision: importing a backup matches each imported piece against existing
pieces (by id, then by name+composer) and merges non-destructively into the
match, instead of always creating a new piece.**

- **Why:** The only edit surface for some fields (before a matching Settings
  UI exists, or for anyone comfortable hand-editing JSON) is to export,
  change the file, and re-import — e.g. changing every piece's
  `minutesPerDay` at once. Re-importing an *unmodified* backup used to append
  a full second copy of every piece, because id collision was treated as "a
  different piece that happens to reuse an id" and given a fresh random id
  rather than as "this is the same piece" — so the single most natural
  round-trip (export, edit, re-import) reliably produced duplicates of
  everything.
- **Approach chosen:** `findMatchingPiece` / `mergeImportedPiece` in
  `lib/storage.js`. A field the import actually provides wins (so an
  intentional edit like `minutesPerDay` takes effect), but a field the import
  leaves blank/missing never erases what the existing piece already has.
  `progress` (practice history) merges per chunk and per session rather than
  one side replacing the other, specifically so a *stale* re-import (edited
  by hand from an older export) can't wipe out sessions logged in the app
  since that export was taken. `id`/`createdAt` are never touched by a
  merge — the piece already exists; only `workId` gets re-derived
  (`ensureWorkId`), same as any other edit. **Revised — "the import wins
  whenever it's present" no longer applies unconditionally to every field.**
  A subset (`status`, and per-chunk `currentBPM`/`targetBPM`/
  `manualConfidence`) now goes through `preferByRecency` instead of plain
  `preferPresent`, gated on each side's `updatedAt` — see the entry below and
  [Algorithms.md](Algorithms.md#import-merge). `minutesPerDay` and most other
  scalar fields are unaffected by that change and still follow the original
  "present wins" rule described above.
- **Alternative considered:** matching by id only. Rejected on its own — the
  fallback name+composer match matters too, e.g. a piece shared from another
  device/session that never had the chance to collide on id but is
  obviously "the same song."

**Decision (superseded by Pass 13, below): on import, a chunk's ladder
state (stage, consecutive-pass streak, current practice tempo, next
review date) always keeps the existing piece's value over the imported
one, rather than picking whichever is actually more advanced.**

- **Why:** `mergeProgress` (`lib/storage.js`) was found silently
  regressing this exact state — re-importing an older backup rolled a
  chunk's stage/tempo/etc. back to whatever that old file had, even when
  the piece had since progressed further in the app, with no warning
  shown. Unlike `minutesPerDay` or similar fields (where an intentional
  hand-edit in the export file is expected to win on re-import), there's
  no legitimate case for hand-editing ladder state directly in an
  exported JSON file, so protecting it outright — rather than letting an
  import's value win whenever it's merely "present," the way
  `preferPresent` treats other fields — was judged the safer default.
- **Known issue, since resolved by Pass 13 (below):** this was a blunt
  rule, not real conflict resolution. It fixed the common case
  (re-importing an older copy of the *same* piece) but "existing always
  wins" was wrong for the opposite case — restoring a backup that's
  genuinely more advanced than what's on this device (e.g. importing from
  a second device practiced on more recently) — where the import's
  more-advanced state was silently discarded instead, with no warning
  shown either way.

**Decision: Pass 13 replaces that blunt rule with `diffImportedPiece`
(`lib/storage.js`) — updatedAt alone resolves the common "one side is
cleanly the older copy" cases automatically (in *either* direction, fixing
the "opposite case" gap above along the way), and only a genuine
tie/unknown-timestamp combined with real per-chunk ladder differences
counts as actual divergence, surfaced to the user as a "keep what's here"
vs. "use the imported version" picker in `ImportPiecesModal`.**

- **Why:** the blunt rule above was safe but wrong roughly half the time
  it mattered; the alternative sketched at the time this was deferred
  (rebuild ladder state from merged session history instead of trusting
  either snapshot) would have meant recomputing `computeLadderAdvance`
  fresh from every merged session — a much larger change, and still
  wouldn't resolve the case where the two sides *genuinely* diverged
  (both progressed independently since a common point) rather than one
  simply being stale. A real user choice, only asked for when there's
  actually something to choose between, was judged the more direct fix.
- **Approach:** `diffImportedPiece(existing, imported)` compares
  `updatedAt` first — whichever side is strictly newer wins outright, no
  picker shown, same spirit as `preferByRecency` already applies to
  status/BPM/confidence (see above) but now extended to ladder state,
  which that mechanism never covered. Only when `updatedAt` is tied
  (including both sides missing it entirely) *and* the two sides'
  `stage`/`consecutivePasses`/`consecutiveStabilizingFails`/`practiceBPM`/
  `nextDueDate`/`tier1Done` actually differ on some chunk both have
  progress on does it report real divergence — `ImportPiecesModal` then
  shows the picker per matched piece, and `App.jsx`'s
  `handleConfirmImport` re-derives the diff at confirm time (same
  "re-check against current state, don't trust the modal's opening
  snapshot" pattern `findMatchingPiece` already uses) and passes the
  resolved side into `mergeImportedPiece`'s new `ladderChoice` parameter.
- **Deliberately scoped to one whole-piece choice, not per chunk** —
  matches the original framing of this question ("choose which history
  to keep"), and a piece with genuine divergence on multiple chunks
  simultaneously is expected to be rare enough that per-chunk granularity
  wasn't worth the added UI. Flagged as a possible future refinement, not
  built.
- **Not addressed by this pass:** `flagSnapshot` (undo-scratch data) and
  `flag` itself are unaffected — neither is "ladder state" in the sense
  this question was ever about. `needsRelearning` (Pass 11) is also not
  part of the divergence comparison or the picker's resolution — it isn't
  in `mergeProgress`'s existing protected-fields list either, so it was
  left exactly as it already behaved (plain "imported wins if present")
  rather than silently folding it into this fix. Worth a deliberate look
  in a later pass.

**Decision: `piece.status` and a chunk's `currentBPM`/`targetBPM`/
`manualConfidence` are protected from a stale re-import by a real recency
comparison (`piece.updatedAt`), not just by whether the import happens to
have a value.**

- **Why:** Found alongside the ladder-state issue above, but distinct from
  it — these fields went through plain `preferPresent`, so *any* backup
  with a value for them won outright, including a plainly older one.
  Concretely: re-importing an old backup after pausing a piece could
  silently make it active again; re-importing after a manual confidence
  override or a fresh tempo log could silently roll either back — with no
  warning shown in either direction, the exact failure mode a prior
  data-reliability review flagged as a real (not hypothetical) risk.
- **Approach:** `piece.updatedAt` (new field, [Data-Model.md](Data-Model.md#the-piece-object))
  is bumped on every local mutation via `updatePiece` (`App.jsx`) — the
  single funnel every piece change already goes through. `mergeImportedPiece`
  computes `importIsStale` from comparing each side's `updatedAt` (missing
  reads as 0, so an import from before this field existed is always treated
  as the older side) and threads it into a new `preferByRecency` helper,
  which `preferPresent`'s callers for these specific fields now use instead.
  Full mechanics: [Algorithms.md](Algorithms.md#import-merge).
- **Deliberately narrower than the ladder-state problem above, at the time:**
  this did not touch ladder state at all (`stage`/`consecutivePasses`/
  `practiceBPM`/`nextDueDate`/etc. still always kept the existing value,
  unconditionally). This fix only closed the narrower, blunter gap: a plain
  older backup no longer won by accident on fields where "present" and
  "correct" used to be treated as the same thing. Ladder state itself was
  left unconditional until Pass 13 (below), which extends this same
  recency-based idea to it and adds a real "choose which history to keep"
  picker for the cases recency alone can't resolve.
- Regression-tested: `test/storage.test.mjs`.

**Decision: a failed `localStorage` write is surfaced to the user, not
silently discarded.**

- **Why:** `savePieceToStorage`/`saveActivePieceIdToStorage` (`lib/storage.js`)
  caught every write exception and did nothing else with it — most likely to
  actually fire as `QuotaExceededError`, since session history only ever
  grows and there's no server-side backup to fall back on. A save that
  silently didn't happen was indistinguishable from one that did; a learner
  could keep practicing for weeks believing everything was recorded.
- **Approach:** both functions now return `{ ok: true }` or
  `{ ok: false, error }` instead of swallowing the exception. `App.jsx`'s
  active-piece persistence effect checks the result and sets a
  `storageError` flag; a banner ("Your last change couldn't be saved…") with
  an Export-backup shortcut shows whenever it's true, and clears itself the
  next time a save actually succeeds — no manual dismissal needed, since the
  underlying condition (storage full/unavailable) either resolves or it
  doesn't.
- **Scoped narrowly:** this surfaces the failure; it doesn't retry the write,
  free up space automatically, or change what triggers `QuotaExceededError`
  in the first place — that was the separate auto-backup-reminder idea,
  **built in Pass 12, below.**
- Verified in-browser with a simulated quota failure (see the session that
  shipped this fix) as well as `test/storage.test.mjs`.

**Decision: a recurring "back up your data" nudge (Pass 12), separate from
the storage-error banner above — surfaced once a day-plus has passed since
the last export (or since first use, if never exported), and dismissible
only per-instance, not permanently.**

- **Why:** the storage-error banner above only fires *after* a write has
  already failed — useful, but reactive. With no server-side persistence at
  all, a backup that's stale or has never been taken is a real risk before
  anything actually breaks, not just after. This is the item the previous
  entry above deferred as "a separate, not-yet-built item."
- **Approach:** a single app-level `measureone-last_exported_at` timestamp
  (not per-piece — one export already bundles every piece together), with
  `measureone-first_use_at` as a lazily-seeded fallback anchor for a
  piece/app that's never been exported at all, so upgrading into this
  feature doesn't retroactively treat a long-time never-exported user as
  instantly overdue. `isExportReminderDue` (`lib/storage.js`) is a pure
  function over those two anchors plus "now," kept separate from the
  localStorage reads themselves so it's cheaply unit-testable the same way
  the rest of this file's pure functions are.
- **Dismissible without being permanently silenceable:** the dismissed flag
  is plain in-memory React state, never persisted — reloading the page (or
  the reminder becoming due again later) always re-surfaces it. Deliberately
  not a "don't show again" checkbox — a recurring reminder about a real,
  ongoing risk (no server-side backup) shouldn't be quietly opt-out-able
  once, the same reasoning behind the storage-error banner above never
  offering a permanent dismissal either.
- **Found and fixed in the same session's code review, before this was
  first committed:** the banner's "Export backup" action originally had no
  guard against a piece-less state — reachable (unlike the pre-existing
  Settings export button, which only ever renders once a piece exists) the
  moment `exportReminderDue` goes true on a fresh install with nothing
  created yet, or after deleting a last remaining piece. Fixed by gating the
  banner on `pieceList.length > 0`. Separately, `handleConfirmExport`
  originally ignored whether `saveLastExportedAt` actually succeeded — a
  quota failure there would have silently claimed "you're backed up" for
  the rest of the session. Fixed by checking the result and setting the
  existing `storageError` flag on failure, reusing the mechanism above
  rather than inventing a second one.
- Verified: `test/storage.test.mjs` (the reminder-due cadence — stale,
  recent, missing, and boundary-exact cases) plus a manual in-browser pass
  forcing an old `lastExportedAt`, confirming the banner appears, dismisses
  per-instance but returns on reload, and clears (with the timer reset) once
  a real export completes.

**Decision (Pass 24): `piece.documents` — reference documents (sheet music
PDF, fingerings, program notes) hosted elsewhere — follows `recordings`'
shape and pattern exactly: `[{ id, label, url }]`, its own `DocumentsEditor`/
`DocumentsList` pair modeled on (not sharing code with) `RecordingsEditor`/
`RecordingsList`, migrated the same way (`documents: piece.documents || []`
on load).**

- **Not generalized into one shared component with recordings**, despite
  being structurally identical (`{id, label, url}`, same add/update/remove
  shape) — the pass's own instruction was to generalize only if it turned
  out trivial, and recordings/documents are different enough in intent (a
  reference to listen to vs. one to read) that sharing now would make a
  later divergence — a document-type field, upload support — an awkward
  prop-threading exercise instead of a local edit. Revisit if a third list
  like this ever appears.
- **Follow-up fix, same pass: documents now merge additively on import,
  matching every other `{id, ...}` list.** Originally shipped without being
  added to `MERGE_FIELDS_HANDLED_SEPARATELY` / given a `mergeById` call in
  `mergeImportedPiece` (`lib/storage.js`) — found in review before this was
  ever committed. Without the fix, an imported backup would silently
  *replace* the existing documents list wholesale rather than merge it by
  id, unlike `recordings`/`bpmZones`/`sections`. Fixed to match; regression
  test added (`test/storage.test.mjs`) and verified capable of failing by
  reverting the fix and re-running it.
- **Explicitly deferred, not this pass:** actual file upload/storage of the
  PDF itself, or any in-app viewing/annotation — a much larger feature
  (real file storage, likely IndexedDB or a backend, not `localStorage`).
  This field is purely a link out; the file is never fetched or stored by
  the app.

**Decision (Pass 24 follow-up, user-directed): Target tempo (BPM) moved
from the "Schedule" step/panel to the "Piece" step/panel — genuinely
relocated, not duplicated — and Tempo zones, Recordings, and Documents
became directly reachable from the Wizard's first step too, without
touching Settings.**

- **What actually moved vs. what got added.** `targetBPM`'s `NumberInput`
  moved out of `ScheduleFields` and into `BasicsFields` — since
  `BasicsFields` is genuinely shared between `Wizard` and `SettingsTab`,
  this single change relocated the field in *both* places at once: it now
  lives in Settings' "Piece" panel (previously "Schedule"), and in the
  Wizard's step 1 ("Piece," previously step 5 "Set your schedule").
  Verified no duplication: exactly one panel in the edit form has the
  field, not two.
- **Tempo zones/Recordings/Documents were deliberately *not* folded into
  `BasicsFields`** the same way, even though the ask was "add them on this
  tab" for the wizard specifically. `BasicsFields` also renders inside
  Settings' "Piece" panel — folding these three editors into it would have
  made them render a *second* time there, on top of Settings' existing
  dedicated "Tempo zones"/"Recordings"/"Documents" panels. Instead, all
  three are rendered directly inside `Wizard.jsx`'s step-1 JSX, reusing the
  exact same editor components Settings uses, so Settings is completely
  unaffected — confirmed by reading the actual rendered panel list (9
  panels, no duplicate titles) after the change.
  All three stay fully optional; `canAdvance()` for step 1 never checked
  them and still doesn't.
- **Corrects a doc claim that was true in intent but false in the code.**
  `CLAUDE.md`, `Architecture.md`, and `Product-Principles.md` all already
  claimed `BpmZonesEditor` and `RecordingsEditor` were "shared, used in
  both Wizard and Settings" — checked against the actual git history of
  `Wizard.jsx` and found this was never true; neither component (nor
  `ScheduleFields`'s BPM field, before this pass) had ever been rendered
  in the wizard. Not a regression, just aspirational documentation that
  outran the code. This pass is what makes the claim true, and the three
  docs were updated to also list `DocumentsEditor`.
- **Answers a question raised during this pass: what happens to tempo
  tracking with no target BPM configured anywhere?** Traced through
  `getDefaultTargetBPM`/`getSuggestedStartingBPM`/`clearsStageFloor`
  (`lib/confidence.js`, `lib/ladder.js`) rather than guessed: the first
  logged session always seeds a chunk's own `practiceBPM` regardless of
  target, and every session after that is graded against that
  self-referential value, not an absolute one. The one place an actual
  target matters is the Settling/Holding stage's tempo-floor graduation
  check — with no target anywhere, that check's math reduces to comparing
  against zero, so it's satisfied automatically. Net effect: nothing
  crashes without a target, but the floor safeguard silently becomes a
  no-op, and the "suggested starting tempo" / "Target tempo: X BPM" hints
  never appear. Independently confirmed by an existing test,
  `test/ladder.test.mjs`'s "No targetBPM configured means no floor to gate
  against — pass always counts". This is itself part of the argument for
  moving the field somewhere more visible.
- **Found and closed in the same pass, not left as debt:** the code review
  before this landed found `docs/User-Flows.md` and `docs/UX-Principles.md`
  state the same "shared editor components" list `CLAUDE.md`/
  `Architecture.md`/`Product-Principles.md` do, but had been missed when
  those three were updated — still only the original six editors. Closed:
  both now list `DocumentsEditor` too, and `UX-Principles.md` gained a note
  on the Tempo-zones/Recordings/Documents exception (rendered directly in
  `Wizard.jsx`, not folded into the shared `BasicsFields` wrapper).

## Multi-movement works

**Decision: a multi-movement work is a grouping label over ordinary pieces —
each movement is a full, self-contained piece sharing a `workId` — not a
nested structure inside one piece.**

- **Why:** movements differ in length, difficulty, section layout, deadline
  and readiness; a violin sonata's slow movement may be revival material while
  the finale is being learned from scratch. Modelling each as a piece means
  chunking, scheduling, confidence, rescheduling, revival and storage all work
  on movements for free, with no branching. The alternative — parts nested
  inside a piece — would have forced every one of those systems to learn about
  parts, for no gain.
- **Consequence accepted:** setting up a five-movement work means running the
  wizard five times. That's real friction, but each run is genuinely different
  data (measures, sections, difficulty, schedule), so a combined flow would
  mostly be the same wizard in a loop. "Add a movement" preseeds and locks
  what actually is shared (work title, composer) to cut the repetition.

**Decision: no rolled-up "work progress" percentage.**

- **Why:** averaging a 300-measure Allegro with a 40-measure Menuetto produces
  a number that means nothing musically, and inviting comparison between
  movements at different stages is exactly the kind of pressure
  [Product-Principles.md](Product-Principles.md#no-punishment-mechanics) rules
  out. `PartSwitcher` shows each movement's own figure instead.

**Decision: `workId` is derived from `workName`, never entered directly.**

- **Why:** it keeps the user-facing model to one field ("what's the work
  called?") and makes promotion free — typing a work title on an existing
  standalone piece in Settings groups it, clearing the title ungroups it, with
  no separate "convert to work" action to build or explain.

**Decision: the work title is shown exactly once on a movement's Overview —
in the hero card's eyebrow — not also as `PartSwitcher`'s own heading.**

- **Why:** `PartSwitcher` used to render `<h3>{workName}</h3>` at the top of
  its own panel, directly below the hero card, whose eyebrow already names
  the work (`piece.workId && piece.workName ? piece.workName : "Now
  practicing"`). A multi-movement piece's Overview was showing the same
  title twice, in two visually separate cards, one screen height apart.
  `PartSwitcher` dropped the heading; the `workName` prop it used to take is
  gone from both `PartSwitcher` and its one call site (`OverviewTab`). A
  `margin-top` on `.part-switcher .part-list` that existed only to space
  content below the removed heading was trimmed too, so the panel's top
  padding matches every other panel's instead of reading as extra-generous.
- **Found via:** a code-review pass explicitly asked to be skeptical of a
  prior pass's own claim that a *different* line (the "N movements, N
  plans" summary under the measure-count line) contained the duplicate
  title. It didn't — checked against the actual Pass 38 commit and live
  rendering, that line has never had title text in it. The real duplication
  was one card down, not in the line the original instructions named. Don't
  stop at disproving a specific claim if the underlying complaint it was
  gesturing at ("I see the title twice") is still real — keep looking for
  where it actually lives.

**Decision: once "Multiple movements" is selected, a blank work title now
blocks proceeding — in both the Wizard ("Next") and Settings ("Save
changes").**

- **Why:** the Wizard case is a straightforward confusing-dead-end
  prevention — nothing catastrophic happens (the piece would just silently
  never join a work despite the toggle showing "Multiple movements"), but
  it's confusing and easy to not notice. The Settings case is more serious:
  `ensureWorkId` (`lib/works.js`) demotes a piece with a blank work title
  back to standalone — `workId: null` — even if it already had siblings.
  Clearing an existing multi-movement piece's title in Settings (by
  accident, or by not realizing the field was blank) silently detaches it
  from its work, with no warning, while its sibling movements keep pointing
  at the same `workId` and simply lose that one piece from their
  `PartSwitcher` list. The single-piece "switch back to 'A single piece'"
  path is unaffected — that's a deliberate, explicit demotion action (it
  clears `workName` itself as part of the toggle), not an accidental blank.
- **Mechanism:** `BasicsFields` owns the single/multi toggle as local
  `useState`, invisible to either `Wizard`'s or `SettingsTab`'s own
  `canAdvance()`/save-gating logic. Both gained an optional
  `onMultiPartChange` callback prop on `BasicsFields` to mirror that state
  up. `Wizard` mirrors it into a plain `useState` (correct on first mount,
  since Wizard itself remounts fresh every time it opens). `SettingsTab`
  can't rely on that same trick — `editDraft`/`editing` deliberately live in
  `App.jsx`, not `SettingsTab`, specifically so switching tabs mid-edit
  doesn't lose the draft — so `SettingsTab` never unmounts between edit
  sessions and needs an explicit `useEffect` keyed on `editing` to reset the
  mirrored value each time a new edit session starts.
- **Known parallel gap, not fixed:** Settings' "Save changes" still isn't
  gated on piece name or total measures being non-blank/non-zero, the way
  the Wizard already was before this session. See
  [Open questions](#open-questions).

## Revival

**Decision: revival reassessment reuses `manualConfidence` (via a fast
5-preset UI) rather than introducing a separate 0-4 confidence scale.**

- **Why:** The Revival brief asked for a re-rating flow "using the existing
  0-4-style confidence scale already in the app" — but no such scale exists
  in the codebase; confidence is a continuous 0-100 score
  (`computeConfidence`) with a 0-100 manual override (`manualConfidence`)
  that already wins over the computed score unconditionally. Rather than
  inventing a new persisted scale to match a brief that assumed one, revival
  reassessment exposes the existing override through `CONFIDENCE_PRESETS`
  (originally Shaky/Rough/OK/Solid/Rock solid → 0/25/50/75/100; relabeled
  Lost/Rough/OK/Comfortable/Solid in Pass 54, same five values — see
  below), which is exactly what the brief's "sets a new current confidence
  baseline, separate from the historical log" requirement already
  describes. See
  [AI-GUIDELINES.md](AI-GUIDELINES.md#prefer-extending-existing-systems-over-creating-parallel-systems).
- **Alternative considered:** a new `progress[id].revivalConfidence` field
  on a literal 0-4 scale. Rejected — would have created a third "how good is
  this chunk" score alongside `computeConfidence` and `computeProgressTier`,
  which [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them)
  already flags as an unresolved problem, not a pattern to repeat.

**Decision (Pass 54): revival's sequential reassessment no longer sets
`progress[id].flag` — the flag toggle is removed from `PieceMapTab`'s
chunk-detail modal specifically when `sequentialMode` is true, and
`CONFIDENCE_PRESETS` is relabeled to match.**

- **What actually changed:** the "Run-through flag" field (`PieceMapTab.jsx`)
  is now wrapped in `!sequentialMode`, following the exact scoping
  precedent Pass 37 already established for this same shared component
  (see the Pass 37 decision below) — ordinary (non-revival) Piece Map
  keeps the flag toggle exactly as it was, cycling
  untouched→rough→lost→untouched. Separately (same values, labels only),
  `CONFIDENCE_PRESETS` (`lib/constants.js`) is now
  Lost/Rough/OK/Comfortable/Solid — safe as one shared constant rather
  than a revival-specific copy, since the "Quick rate" row that renders it
  has always been gated to `sequentialMode`, never shared with non-revival
  UI.
- **What this does *not* touch:** `progress[id].flag` itself, its
  demote-and-pin ladder effect (`applyRunThroughFlag`, see
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging)'s
  "Flag mode on the Piece Map"), its confidence cap, and both of its
  consumers — `computeRevivalPlan`'s flagged-first sort and `RevivalTab`'s
  "Flagged chunks" summary panel — are all unchanged. This pass removes
  one of the two ways `flag` could be set (revival's own sequential
  reassessment, added alongside Piece Map's own toggle in Pass 6), not the
  field, the sort, or the panel.
- **Real, visible consequence, not an oversight:** since revival's
  reassessment can no longer set `flag` directly, `RevivalTab`'s "Flagged
  chunks" panel will typically stay empty going forward unless a chunk
  gets flagged separately through ordinary Piece Map outside of revival.
  A chunk rated "Lost" via Quick Rate still gets prioritized to the front
  of the generated plan on its own — `computeRevivalPlan` sorts flagged
  chunks first, then lowest confidence first, and a "Lost" rating
  (`manualConfidence: 0`) wins that second tiebreaker unassisted, with no
  flag involved. Verified live: rating a chunk "Lost" and generating a
  plan puts it first, with the "Flagged chunks" panel correctly absent
  (nothing flagged).
- **Intro copy simplified to match:** "Reassess where things stand" no
  longer mentions flagging chunks "rough" or "lost" (removed along with
  the control it described), and gained a new opening instruction — "Play
  through the piece from beginning to end" — that wasn't there before.

**Decision: `computeRevivalPlan` is a new, separate function — not a reuse
or parameterization of `computeTimeline`.**

- **Why:** `computeTimeline`'s core behaviors (spread new-chunk introduction
  across the first half, defer combos to the back half, adaptive review
  offsets keyed off introduction day) exist specifically to manage
  first-time introduction of material. Revival has no "introduction" concept
  — everything was already learned once — so adapting `computeTimeline`
  would mean threading a `isRevival` flag through most of its branches for
  behavior that doesn't apply. Reused instead: the same underlying
  primitives (`generateAllChunks`, `effort`, `EFFORT_TO_MIN`,
  `piece.minutesPerDay`) and the same greedy day-packing pattern
  `ScheduleFields` already uses. See [Algorithms.md](Algorithms.md#revival).

**~~Decision: during an active revival, `piece.revival.performanceTempo`
overrides even an explicit per-chunk `targetBPM`, not just the piece-wide
default.~~ — reverted, Pass 35.**

- **Original why:** A performance tempo collected at revival entry
  represents a deliberate, current intent (e.g. "this needs to be 120 for
  the recital") that should supersede tempos set while first learning the
  piece, even where a chunk already has its own explicit target from that
  earlier phase.
- **Why reverted:** the override was silent and total — a chunk's own
  explicit target vanished from the tempo ladder with no visible indication
  of which source (`performanceTempo` vs. the chunk's own `targetBPM`) was
  actually driving it, and there was no way to opt a single chunk out. On
  reflection this created more confusion than the "deliberate intent" case
  it was meant to serve. `getRevivalTargetBPM` (`lib/revival.js`) now
  resolves exactly like the non-revival path: `entry.targetBPM ||
  getDefaultTargetBPM(piece, chunk)`. See
  [Algorithms.md](Algorithms.md#revival).
- **What happened to the field:** `piece.revival.performanceTempo` is left
  stored-but-unread on any piece saved before Pass 35, rather than actively
  migrated away — non-destructive, and nothing reads it, so there's no
  correctness reason to touch already-saved data. New pieces
  (`defaultPiece()`, Wizard.jsx) and pieces getting a from-scratch
  `revival` default (storage.js, for a piece with no `revival` object at
  all) no longer include the field going forward. The UI that collected and
  edited it — a "Performance tempo" input in both `RevivalEntryModal`
  (entry) and `RevivalTab`'s "Revival settings" panel (mid-revival) — is
  removed outright, not just disconnected, since keeping either would
  imply the value still does something.
- **`tempoLadderStartFraction` moved to revival entry:** previously
  hardcoded to `0.6` at `handleStartRevival` (App.jsx) and only editable
  from `RevivalTab`'s mid-revival settings panel. As of Pass 35 it's
  collected in `RevivalEntryModal` at the same point `purpose` and
  `lastPlayedDate` already were, and stays editable afterward from
  `RevivalTab`'s "Revival settings" panel (now holding just this one
  field). The Wizard's "reviving an old piece" toggle (Wizard.jsx step 0)
  doesn't collect this itself — it only sets `startAsRevival`, which opens
  `RevivalEntryModal` on completion (`App.jsx`'s `handleComplete`), so that
  single modal is the actual entry point for both ways a revival can start.

**Decision: allow starting a piece directly in revival mode from the Wizard,
not just from an existing piece via the Piece Overview dashboard.**

- **Why:** Not every piece a musician wants to track was originally learned
  *through this app* — someone might want to add a piece they learned years
  ago and haven't touched since, without pretending to "learn it fresh"
  first. A toggle on the Wizard's final Review step lets Setup run
  normally (still required — revival planning reuses `generateAllChunks`/
  `effort`) and then opens the revival entry modal on completion instead of
  landing on Piece Overview.
- **Why this didn't need new machinery:** `RevivalTab`'s reassessment flow
  already only reads `piece.progress`, which is empty for a new piece by
  default — "zero sessions logged" was already a valid starting state, not
  a special case to build for.

**Decision (built — Pass 19, extended in a follow-up): Master Agenda's
Revival subtab shipped as piece-level cards only, then gained chunk-level
detail — shown as highest-priority items, not as "today's work."**

- **Why this needed deciding at all:** Pass 19 was scoped as a pure
  presentation split of data Master Agenda already computed, into three
  subtabs (learning / maintenance / revival). The first two were exactly
  that. The third was not: **Master Agenda computed no revival data at
  all**, and by documented design never had — `computeDueReviews` excludes
  pieces in revival ("revival is already 'something's wrong' mode"), and
  such pieces are usually past their original plan window, so they simply
  didn't appear. There was no existing bucket to split out.
- **Consequence, as originally shipped:** rather than pull per-chunk items
  from `computeRevivalPlan` (new computation, and squarely inside what the
  pass had deferred), the subtab listed each in-revival piece with its
  purpose, where it is in the flow (reassessment / plan ready), and a link
  into the piece. `MasterAgendaTab` also skips in-revival pieces when
  building the other two lists, so a piece appears in exactly one subtab
  rather than showing stale original-plan content alongside its revival
  card. That skip still stands; only the card's detail level changed.
- **~~Deliberately left open — revisit~~ — resolved, built as a follow-up:**
  the Revival subtab now *does* show chunk-level detail, matching the
  granularity of the other two subtabs, per the user's call.
  - **The mismatch that had to be resolved first:** the other subtabs show
    "today's work" because a learning plan is dated — day 1, day 2, day 3.
    A revival plan is not. It's a priority-ordered list, and RevivalTab
    states outright that everything in it is loggable any day, in any
    order. So there is no "today's revival measures" to display. Resolved
    by showing the **highest-priority items** instead, labelled *Start
    here* rather than a date-implying tag — the first plan day is exactly
    the top-priority block, since `computeRevivalPlan` sorts flagged
    first, then weakest confidence, then packs to the daily budget.
  - **Mid-reassessment** (no plan generated yet) the card says
    "Reassessment in progress" and then shows the same priority items,
    computed live: `computeRevivalPlan` is a pure function of progress +
    chunks and never reads `revival.plan`, so it works off
    partially-reassessed data. Once a plan exists, the **stored** plan is
    preferred, so this agrees with what RevivalTab shows rather than
    silently diverging from it if progress has moved on since generation.
  - **No time estimate on these cards, and revival minutes stay out of the
    "Total planned" banner** — that number means committed daily work, and
    revival items are explicitly not scheduled to a day. Showing a time
    would imply a commitment the plan doesn't make.
- **Known consequence of the skip, not yet decided:** starting a revival on
  a piece that is still mid-learning now hides that piece's ordinary
  plan-day card while the revival runs. Consistent with the existing
  suppression philosophy, but nothing prevents that combination today, and
  it has not been confirmed as the wanted behaviour.

**Decision (built — Pass 19 follow-up): "is this piece in revival?" has one
definition, `isInRevival(piece)` in `lib/revival.js`, standardized on
`revival.active`.**

- **Why:** `piece.revival` records an in-progress run two ways — the
  `active` boolean and the `startedAt` timestamp — and both are set and
  cleared together by `handleStartRevival`/`handleEndRevival` (App.jsx).
  Because both were live, call sites drifted into checking different ones:
  App.jsx's nav, `OverviewTab`, and `storage.js`'s import merge read
  `active`, while `computeDueReviews` (`lib/maintenance.js`) and
  `TodayTab`'s suppression copy read `startedAt`. **This was never a live
  bug** — the two cannot disagree through any path the app itself takes —
  but it left one rule written down twice, in two shapes, with nothing
  keeping them in step. Caught in self-review while building Pass 19's
  Master Agenda subtabs, which would otherwise have added a third copy.
- **Why `active` and not `startedAt`:** answering this yes/no question is
  `active`'s entire job, whereas `startedAt` has a real second one — it's
  the cutoff `computeComboEscalations` uses to decide which logged sessions
  belong to the current run. Each field now does only what it's for, and
  `computeComboEscalations` deliberately still reads `startedAt` directly,
  as a timestamp rather than as a flag.
- **Consequence:** every boolean revival gate in the app now routes through
  `isInRevival` — `App.jsx` (nav item, tab render, `handleOpenRevival`),
  `OverviewTab`, `TodayTab`, `MasterAgendaTab`, `computeDueReviews`,
  `getRevivalTargetBPM`, and `storage.js`'s `mergeImportedPiece`. Behaviour
  is unchanged in every case; the only reachable difference would be
  externally-produced data (a hand-edited backup) setting one field without
  the other, which now resolves consistently instead of per-call-site.
  Locked with regression tests in `test/revival.test.mjs`, including one
  asserting `computeDueReviews` suppresses maintenance for exactly the
  pieces `isInRevival` reports.
- **Manually verified end-to-end (follow-up).** Initially this shipped
  covered by unit test only, with the five UI gates unverified at the
  wiring level. That gap has since been closed: a throwaway piece was
  created, driven into revival, and each gate checked in both states —
  `App.jsx`'s nav item (absent → "Revival" appears), its revival tab
  render, `OverviewTab`'s button ("Start revival" → "Continue revival"),
  `TodayTab`'s suppression copy, and `MasterAgendaTab`'s filter (the piece
  moving from the learning list to the revival list, with the total across
  subtabs unchanged). All five correct. The throwaway was deleted and the
  real saved piece confirmed byte-identical afterwards.
- **Found while verifying:** `TodayTab`'s revival suppression copy is only
  reachable once a piece is *past its plan*, since that message lives in
  the past-plan branch. For a piece still inside its plan, an active
  revival does not change the Today tab at all — it keeps showing the
  normal day-by-day plan. See the open question on gating revival, below,
  for why that matters.
- **The scope note that produced this:** the fix touches `lib/maintenance.js`,
  which Pass 19 had explicitly placed out of scope ("no change to
  `computeDueReviews`"). It was flagged rather than folded into that pass,
  and done separately once confirmed — the pass boundary held.

**Decision (Pass 38): the Revival tab's title-card subheading drops the
purpose/last-played recap in favor of a plain "Returning '{piece}' to its
former glory," as part of a broader pass making revival-mode copy read
less clinical (user-directed — flagged as "too jargon-y/clinical" after a
copy audit; see also Pass 24's rewrites to the reassessment and
"needs another look" panel hints, same motivation).**

- **Consequence, not explicitly decided:** `revival.purpose` (why this
  revival was started — performance/lesson/enjoyment/checking) and
  `piece.lastPlayedDate` are still collected at revival entry
  (`RevivalEntryModal`) but are no longer displayed anywhere during an
  active revival — the Revival tab header showed them before this pass;
  `MasterAgendaTab`'s revival card also dropped its purpose blurb in the
  same pass. `lastPlayedDate` is still shown on Piece Overview
  independent of revival state (see
  [Data-Model.md](Data-Model.md#the-piece-object)), so that field isn't
  orphaned; `revival.purpose` now has no display surface at all. Whether
  that's fine (the purpose mattered only at entry, to shape tone/tempo) or
  a real information loss (a returning user forgets why they started this
  revival) wasn't explicitly weighed — flagged here rather than decided.

**Decision (Pass 78): Today's Practice redirects to a single panel while a
revival is active, instead of showing the piece's regular bounded plan
underneath it.**

- **The bug this fixes:** `DueReviewPanel` (the past-the-plan due-reviews
  view) already had its own `isInRevival` suppression copy — "Maintenance
  reviews are set aside while a revival is running" — but that was the
  *only* place in `TodayTab` that checked revival state. Every other view
  mode (Day, Week, Interleaved, All Tasks) kept rendering the piece's
  regular plan, with its own checklist items, review due-dates, and
  section run-throughs, completely independent of — and stale relative to
  — the separate plan Revival was actually generating and tracking. A
  learner mid-revival who opened Today's Practice by habit would see and
  could log against a plan that had nothing to do with what they were
  actually supposed to be doing.
- **Why a redirect panel, not removing "Today" from the sidebar:**
  considered and rejected as a bigger UX change than this pass needed —
  removing a persistent nav item is a more disruptive, more visible change
  than swapping what appears under an item that's still there, and it
  would have made "Today's Practice" behave differently from every other
  tab (all of which stay in the nav regardless of piece state). The
  redirect panel is the same idea `DueReviewPanel` already established for
  its own narrower case, generalized to the whole tab rather than
  reinvented — "Today" stays visible and clickable throughout a revival,
  it just lands on an explanation-plus-button instead of a checklist.
  `DueReviewPanel`'s own copy and behavior are untouched by this pass.
- **Mechanics:** the check
  (`isInRevival(piece)`, already imported) sits in `TodayTab.jsx` after
  every Hook call — never before one, which would violate React's rules of
  hooks — but before the `return` that branches on `viewMode`, so it's
  independent of which mode was last selected and of whether
  reassessment/plan-generation has happened yet (`isInRevival` only reads
  `revival.active`). See
  [Algorithms.md](Algorithms.md#isinrevival--one-definition-of-in-revival).

**Decision (Pass 83): both "Start revival" buttons, and all three of
`computeRevivalTriggers`' conditions, are gated behind the same piece's
plan actually being complete (`isPlanActuallyComplete`).**

- **What shipped:** `OverviewTab.jsx`'s title-card "Start/Continue
  revival" button and the auto-trigger banner's own "Start revival" button
  are both disabled (with an explanatory title) until
  `isPlanActuallyComplete(piece, chunkSet, timeline)` is true —
  `!revivalActive` already excludes a piece already in revival from either
  check, so this only ever gates a piece that hasn't started one yet.
  `computeRevivalTriggers(piece, chunkSet, planComplete)` (`lib/revival.js`)
  takes a new third argument and returns `{ triggered: false, reasons: [] }`
  immediately when it's falsy, before checking any of its three
  conditions. See
  [Algorithms.md](Algorithms.md#revival-auto-triggers-pass-7-gated-on-plan-completion-since-pass-83).
- **Why all three conditions, not just staleness:** the request that
  started this only named the 60-day staleness reason — revival is "a
  piece you've already learned that's gone stale," so a piece still
  mid-learning going quiet isn't that. Verifying that fix live surfaced
  the identical contradiction for the other two: flagging 2 chunks
  `'lost'` on an unfinished test piece still showed "this piece might be
  due for a revival" right next to the button the same pass had already
  disabled — a rough run-through or a lost flag on unfinished material is
  exactly as little "due for a revival" as staleness is. Extended to all
  three once this was pointed out, rather than leaving two of three
  conditions carrying the same bug that had just been fixed for the third.
- **Implementation shape:** a single early return
  (`if (!planComplete) return { triggered: false, reasons: [] };`) rather
  than three separate `if` guards, since the requirement is now uniform
  across all three conditions. This also retired the banner's own inner
  "Start revival" button's `disabled`/`title` guard as dead code —
  `revivalTriggers.triggered` can no longer be true unless `planComplete`
  already is, by construction, so a button that only ever renders inside
  that `triggered` branch can never actually need to be disabled.
- **What this does and doesn't resolve of the longer-standing "gate
  revival entry behind maintenance" open question:** see
  [Open questions](#open-questions) below — short version: it fixes the
  actual contradiction that question was worried about, using the
  already-existing `isPlanActuallyComplete` derivation instead of the
  persisted `piece.stage` field that question's original design assumed
  would be needed, but that substitution has its own new consequence for
  a piece "finished away from the app" that was never fully logged in
  this app.

**Decision (Pass 87): Revival's reassessment phase gets its own dedicated
component (`ReassessSequencePanel`) instead of continuing to share
`PieceMapTab` via a `sequentialMode` prop.**

- **Why retire the sharing:** `sequentialMode` had grown into roughly a
  dozen conditional branches inside `PieceMapTab` (Quick rate, the
  reassess-difficulty panel, the assessment timer and its whole leaving-
  guard/cross-tab-risk apparatus, the BPM-override toggle, the collapsed
  Chunk Info section, the Previous/Next/Finish footer — see the "Since
  Pass 37/54/68/76/77" entries in [CLAUDE.md](../CLAUDE.md) for how each
  was added incrementally) layered on top of a component whose other
  caller (ordinary Piece Map) never used any of them. Every one of those
  branches was a place a future change to either mode could silently leak
  into the other. Splitting them into two components with no shared prop
  surface removes that risk structurally rather than relying on continued
  discipline about which branch to touch.
- **What actually moved vs. what's new:** every carried-over control
  (Quick rate, the reassess-difficulty panel, the assessment timer,
  Current/Target BPM including the override flow, Related chunks, Notes,
  the collapsible Chunk Info stats, the climbing-tempo hint, Previous/
  Next/Finish) is the same code, relocated — not rebuilt. What's actually
  new is the segmented per-chunk progress bar and the "Progress" modal
  (grid of difficulty-tinted, checkmark-when-rated squares) — see
  [Algorithms.md](Algorithms.md#revival) for both.
- **In-cell numbers in the Progress modal — resolved with the user before
  building:** the originating request said "no in-cell numbers once the
  piece has enough chunks to make them illegible," which read as
  potentially wanting numbers to show below some chunk-count threshold.
  Asked directly rather than picking a threshold unilaterally; the answer
  was to omit in-cell numbers unconditionally and rely on a hover tooltip
  (`title={formatRange(...)}`) instead — one consistent rule with no
  piece-size branch, rather than an arbitrary cutoff that would need
  picking and then explaining.
- **Styling is inline, not new `App.jsx` CSS-string rules — a scope
  decision, not a design one:** this codebase keeps all CSS in one
  hand-written string inside `App.jsx` (see `CLAUDE.md`'s Tech stack
  section) — the only place new visual rules could normally go. This
  pass's stated touched-file list did not include `App.jsx`, unlike Pass
  86 immediately before it (a much smaller visual change) which did. Two
  genuinely new visual elements needed *some* styling to be usable at all
  — the segmented bar and the Progress-modal grid of squares — so rather
  than either reading that omission as silent permission to add `App.jsx`
  CSS anyway, or leaving new UI completely unstyled, both were built with
  inline `style={{...}}` props scoped entirely to the new component file,
  matching a pattern this codebase already uses in a few places (e.g.
  `RandomStartPanel.jsx`'s one-off inline styles) rather than always
  reaching for a new global class. Flagged explicitly rather than folded
  in silently: a future pass should decide whether these inline styles
  get promoted into `App.jsx`'s CSS string for consistency with the rest
  of the app's styling approach, or whether inline styles are fine to
  leave as-is for a component this self-contained.
- **A pre-existing bug found, not fixed:** `RevivalTab` has never threaded
  an `onClearRelearning` handler down into the reassessment UI — the
  "Clear, resume review" button on a `needsRelearning` chunk has been a
  silent no-op there since before this pass (`PieceMapTab`'s old
  `sequentialMode` branch had the identical gap: `onClearRelearning`
  defaulted to a no-op and nothing passed a real one from `RevivalTab`).
  `ReassessSequencePanel` reproduces this exactly rather than silently
  fixing it (which would need `App.jsx` wiring outside this pass's
  touched-file list) or silently dropping the button (an unrequested
  behavior change either way). Flagged here for a human decision on
  whether it's worth a follow-up pass — someone using "Clear, resume
  review" mid-reassessment today gets no feedback that the click did
  nothing.

**Decision (same-session follow-up to Pass 87, on direct request —
superseded one session later by Pass 88, kept below as accurate history
rather than rewritten): the tempo ladder's starting-BPM control moves off
the Revival tab entirely — set once at revival entry, editable afterward
only from Settings.**

- **Why:** the "Revival settings" card sitting above the reassessment
  panel on every visit to the Revival tab was judged unnecessary
  clutter on a screen whose actual job is working through chunks one at a
  time — a mid-revival tempo-ladder tweak is a rare, deliberate action, not
  something that needs a permanent home on the main tab.
- **What moved where:** `RevivalEntryModal` (revival entry) is completely
  unchanged — it already collected this value before this decision, and
  still does. The mid-revival *editing* UI (same BPM field, same
  min/max-from-target-BPM bounds, same flat-0.6-fallback-with-tip-line
  behavior when the piece has no `targetBPM`) moved verbatim into
  `SettingsTab.jsx`'s top-level (non-editing) view, as its own "Revival
  settings" panel gated on `isInRevival(piece)` — visible only while a
  revival is actually active, same spirit as the existing "Mark as learned
  elsewhere" panel just above it. `App.jsx` re-threads the same
  `onSetTempoLadderFraction` handler (`handleUpdateRevival`) to
  `SettingsTab` instead of `RevivalTab`; nothing about how the value is
  stored or consumed downstream (`computeTempoLadder` and everything built
  on it) changed at all.
- **Why Settings and not, say, a modal from the Revival tab:** Settings
  already holds every other "occasional, not core-loop" piece-level
  control (Pause/Archive, Mark as learned elsewhere, editing the piece
  itself) — this is the same category of action, not a new pattern.

**Decision (Pass 88): Revival is folded into Today's Practice — no
dedicated tab, no sidebar nav item, no separate `activeTab` value.**

- **Why:** Revival's reassessment and plan phases are, functionally,
  "what to work on right now" — exactly the question Today's Practice
  already answers for a piece's ordinary calendar-driven plan. Giving that
  same question a second, parallel tab only while a revival happens to be
  active was the thing being undone here, following the precedent
  Interleaved mode already set: a *mode* reached from within a tab, not a
  standing nav entry that appears and disappears depending on state.
- **What actually moved vs. what's new:** every piece of `RevivalTab.jsx`'s
  content (the reassessment phase via `ReassessSequencePanel`, the
  generated-plan phase's Random start / Flagged chunks / "Needs another
  look" combo escalations / day-by-day checklist) is the same code,
  relocated into `TodayTab.jsx` behind `isInRevival(piece)` — not rebuilt.
  `RevivalTab.jsx` itself is deleted, not deprecated-in-place. Nothing
  about `ReassessSequencePanel` (Pass 87) changed — it's rendered from a
  different parent, with the same props.
- **Why the ordinary view suppresses entirely rather than merging:** a
  revival's plan is priority-ordered, not scheduled to a date — the whole
  premise of Day/Week/Interleaved/All Tasks, `ScheduleBanner`, and the
  past-target-date nudge is a calendar, which a revival doesn't have.
  Layering revival content *alongside* the ordinary view (rather than
  replacing it, as Pass 78 already established for the old redirect) would
  mean showing controls that don't apply to what's currently being worked
  on. This was explicitly named as out of scope to reconsider — Overview's
  and Timeline's own `ScheduleBanner`s staying revival-*unaware* (still
  showing calendar-pressure banners for a piece whose calendar is
  currently irrelevant) is a known, deliberately deferred gap, not an
  oversight; a future pass would need to decide whether that's worth
  fixing or is fine left alone since those two tabs remain fully
  browsable and their banners are just inapplicable noise, not broken.
- **Reassessment finishing now generates the plan immediately — resolved
  per direct follow-up, not the pass's original framing.** The original
  build order carried over `RevivalTab`'s existing two-step flow (finish
  reassessment → see a "Reassessment complete" interstitial → click
  "Generate revival plan" separately). Asked directly, the answer was that
  the second step is pure friction with no value: there's no scenario
  where a learner wants to finish reassessment and *not* see a plan next.
  `onFinishReassessment` now computes and stores the plan in the same
  `updatePiece` call. Verified live, not just reasoned through, that this
  also covers **redoing** reassessment: `onReopenReassessment` only flips
  `reassessmentComplete` back to `false`; finishing a second time runs
  through the identical `onFinishReassessment` path, so a redo produces a
  fresh plan the same way the first pass did, with no special-casing
  needed for "this is a regeneration, not a first generation."
- **"Redo reassessment" survived; the panel it lived in didn't.** Removing
  the "Reassessment complete" interstitial (now dead — there's no
  reachable state where `reassessmentComplete` is true and `revival.plan`
  is still null) also removed the "Redo reassessment" button that used to
  live inside it, alongside "Generate/Regenerate revival plan." Redo is
  still a real, needed action (rate something differently after seeing the
  plan; start over after a long gap), so it was relocated rather than
  dropped — next to "End revival" in the new Revival header inside Today's
  Practice, shown only once `reassessmentComplete` is true. This placement
  is a judgment call the request didn't specify; flagged rather than
  presented as an obvious, unambiguous choice. The old panel's rated-count
  summary line ("N of M rated, N flagged") has no replacement anywhere in
  the new plan view — a deliberate simplification (that count is already
  visible during the reassessment phase itself, right before it's needed),
  not an oversight.
- **The tempo-ladder Settings panel from the immediately preceding session
  is removed, not left in place.** That panel (see the decision directly
  above this one) was built one session before this pass, on direct
  request at the time. This pass's own request explicitly named and
  overrode it: "not relocated to Settings either." Rather than treat the
  prior session's decision as a constraint to work around, it was read as
  superseded by this pass's more specific, more recent instruction — the
  control is gone from the app entirely now, collected once at revival
  entry and never exposed for editing again. `onSetTempoLadderFraction`
  (`App.jsx`) had no caller left once both `RevivalTab` and the Settings
  panel were gone, and was deleted rather than kept as dead wiring.
- **Master Agenda's Revival grouping confirmed unaffected, not assumed
  safe.** Its `subTab === "revival"` filter reads `revival.active`
  directly and never referenced the `"revival"` `activeTab` value this
  pass retired; its "Open piece →" button calls `switchToPiece(pieceId)`
  with no second argument, which already defaulted to `"overview"` before
  this pass and still does. Verified live (not just read in source):
  opening a mid-revival piece from that subtab lands on Piece Overview,
  matching what the code implied. One unrelated, pre-existing stale string
  was noticed in passing and left alone since `MasterAgendaTab.jsx` isn't
  a file this pass touches: `subTab === "revival"`'s status text includes
  "Reassessment complete — plan not generated yet," a state this pass's
  own "generate the plan immediately" change makes unreachable going
  forward. Flagged for whoever next has a reason to edit that file.

**Decision (same-session follow-up, direct request): revival's
reassessment sequence walks base practice chunks only — a transition
("Review" tag elsewhere in this UI) is no longer part of what gets
Quick-rated.**

- **Why:** raised directly after using the feature — "I didn't realize
  revival included reviews (and transitions?)." Reassessment's whole point
  is playing through the piece and setting a fresh confidence baseline
  chunk by chunk; a transition is connecting material, not something a
  learner naturally thinks of as its own thing to individually rate the way
  a real chunk is. `ReassessSequencePanel`'s `chunks` prop (and the
  `ratedCount`/"N of M rated" it drives) now comes from a new
  `revivalBaseChunks` (`TodayTab.jsx`, `chunkSet.practiceChunks` only)
  instead of `revivalItems` (`practiceChunks` + `transitions`).
- **What stays unscoped, deliberately:** the generated plan itself
  (`computeRevivalPlan`, `lib/revival.js`) still schedules transitions for
  practice — a genuinely different question ("what should I practice this
  revival") than "what do I walk through and rate right now," and
  transitions still need review even though they're not individually
  reassessed. The ad hoc, bottom-of-plan "Reassess difficulty" quick-pick
  panel (`revivalTodaysRanges`) and `RandomStartPanel` are both also
  unscoped (still every base chunk + transition) — neither is "a revival
  reassessment" in the sense the request named; they're a different,
  already-working mechanism for re-rating or warming up on anything in the
  plan, at any point, not the one-time walk-through sequence.
- **A related bug was found (and briefly fixed) while verifying this,
  then the whole field it was fixing was removed — worth recording both
  steps, not just the end state.** `ReassessSequencePanel`'s "Related
  chunks" field was, at the same time, relocated into a new Chunk Info
  dropdown (also on request). It's computed via
  `findRelatedChunks(selectedChunk, chunks)` — had `chunks` simply become
  base-chunks-only with no other change, this search would always have
  come back empty, since base practice chunks never overlap each other's
  ranges by construction (only a transition or combo overlaps a base
  chunk's range). That was fixed with a second, separate prop,
  `relatedChunkPool`, wired to the broader `chunkSet.all` pool
  `PieceMapTab`'s own Related Chunks field already searches. **Then, on
  direct same-session follow-up ("remove the related chunks section for
  now"), the field was removed outright** rather than kept in its
  just-fixed form — `relatedChunks`, `relatedChunkPool`, and the
  `findRelatedChunks` import are all gone from `ReassessSequencePanel`
  again; `TodayTab.jsx` no longer passes the prop. "For now" reads as
  temporary rather than a verdict that this field has no place here, so a
  future request could reasonably bring it back — in which case the
  pool-scoping bug above would need re-fixing, not just the field
  re-added. `PieceMapTab`'s own Related Chunks field (ordinary,
  non-revival Piece Map) was never touched by any of this — always a
  separate render path, not a shared component.

## Lifecycle

**Decision — superseded for Archive specifically (see below): pause/archive
(`piece.status`) is a manual, user-set toggle with no automatic
transitions — not a computed "this piece is learned" state.**

- **Why:** at the time, [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented)
  flagged "what formally defines learned" as unresolved (since resolved in
  design, not yet implemented — see
  [Spaced repetition & maintenance](#spaced-repetition--maintenance) above),
  and
  [AI-GUIDELINES.md](AI-GUIDELINES.md#when-youre-not-sure) says not to
  silently resolve an open question while building something adjacent to
  it. Pause/archive doesn't need that question answered — it's scoped to
  "take this off my daily agenda," which the user is always in the best
  position to decide, consistent with
  [Product-Principles.md](Product-Principles.md#always-provide-a-manual-escape-hatch).
- **Alternative considered:** auto-suggesting archive once every chunk hits
  some confidence threshold. Rejected for the same reason `computeProgressTier`
  and `computeConfidence` were never unified into one "done" signal — see
  [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them) —
  there isn't yet a single trustworthy number to threshold against.
- **Consequence:** pause and archive behave identically everywhere except
  their Settings copy and button set — both suppress the schedule banner and
  drop the piece from the Master Agenda. Confidence decay is untouched by
  either: `computeAutoConfidence`'s existing recency term already fades an
  untouched piece whether or not `status` exists, so no second decay
  mechanism was built. See
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#pause--archive-built) and
  [Algorithms.md](Algorithms.md#behind-schedule-detection).

**Superseding decision: "Archive piece" (Settings' "Practice status" panel)
is now disabled — grayed, with an inline reason and a hover title — until
`isPlanActuallyComplete(piece, chunkSet, timeline)` (Pass 39) says the
piece's plan is actually finished. Pause is untouched.**

- **Why:** requested directly — archiving was previously possible at any
  point in a piece's plan, with no signal that the plan itself wasn't done.
  Reuses `isPlanActuallyComplete` directly rather than a new check, per
  [AI-GUIDELINES.md](AI-GUIDELINES.md#prefer-extending-existing-systems-over-creating-parallel-systems).
- **Only Archive changed.** Pause keeps behaving exactly as the decision
  above describes — no computed condition, available any time. The two
  buttons sit side by side in the same panel and now deliberately behave
  differently.
- **Tension flagged, not resolved:** a piece the learner has genuinely
  abandoned mid-plan — not finished, never going to be — can't be archived
  under this rule until it either finishes, or (for a `scheduleMode:
  "days"` piece) runs past its calendar with every scheduled item logged.
  Pause is the only escape hatch for that case today, and it isn't a
  semantic match ("set this aside for now" vs. "I'm done with this,
  permanently"). Not decided which way to resolve — see
  [Open questions](#open-questions).
- **Consequence:** `chunkSet`/`timeline` are now passed into `SettingsTab`
  as props from `App.jsx`, the same way every other tab already receives
  them, rather than recomputed locally inside `SettingsTab` — an early
  version of this fix recomputed them locally (to stay within a
  narrowly-scoped file-touch instruction) before being corrected to reuse
  the existing values instead. See [Architecture.md](Architecture.md).

## Cross-piece views

**Decision (Pass 42): the first cross-piece summary (`AllPiecesTab`) is
deliberately bounded — a per-piece row (progress %, confidence %, days
since last touched, time practiced) plus a total-time stat, nothing more.**

- **Scope explicitly settled with the user before building**, rather than
  guessed at: candidates on the table were this summary table, a
  consistency/streak view (which calendar days across pieces were touched
  by *any* piece), or both. The consistency view was scoped out entirely —
  no existing `lib/` function computes it, so building it would mean new
  aggregation logic from scratch, which the pass was explicitly asked to
  avoid. This is *not* the "cross-piece repertoire health dashboards" item
  already listed under Maintenance mode in [Roadmap.md](Roadmap.md) — no
  lifecycle-state detection, no health scoring, just a summary table.
- **Placement:** reached via a "View all pieces" button on `ProgressTab`,
  using a button-triggered `activeTab` value ("all-pieces") never added to
  `NAV_BASE` — the same shape `revival` already uses. Chosen over a new
  sidebar entry because it's a smaller IA commitment and matches the user's
  own request; can be promoted to a real nav item later if the view earns
  its place.

**Decision: `AllPiecesTab`'s per-piece confidence uses `elapsedDay(piece)`
(real, unclamped calendar days since `startDate`), not the timeline-clamped
`getCurrentDay(piece, timeline.days.length)` other screens use for whichever
piece is currently active.**

- **Why not just match the other screens:** `getCurrentDay` clamps to the
  plan's last day and *stays pinned there forever* once a piece runs past
  its own plan — it doesn't just read differently, it freezes. Two pieces
  neglected for very different lengths of time (two weeks overdue vs. six
  months overdue, neither reopened since) would show the exact same
  confidence number under `getCurrentDay`, because both clamp to the same
  day. For a view whose purpose includes surfacing which pieces have gone
  stale, that's a real cost, not a cosmetic difference — `elapsedDay`'s
  "keep decaying with real time" behavior is the more informative default
  here, even though it's the one that doesn't match `OverviewTab`.
- **What matching the other screens would actually require:** not a one-line
  swap. `getCurrentDay` needs `timeline.days.length` as its clamp bound,
  which means computing a real timeline per piece
  (`getEffectiveTimeline`/`computeTimeline`), not just `generateAllChunks` —
  `MasterAgendaTab` already pays this cost for every piece, so it's not
  prohibitive, just more than what's here now. Doing it *correctly*, matching
  what `MasterAgendaTab` actually shows for a "background" piece (one that
  isn't the currently-open one), would also mean replicating
  `computeMinutesModeAutoExtend`'s display-only extension — otherwise an
  overdue `scheduleMode: "minutes"` piece would show a stale, frozen number
  here instead of the "keeps growing" one Master Agenda deliberately built
  for exactly that case (see the Pass 39 notes in [CLAUDE.md](../CLAUDE.md)).
  Switching to `getCurrentDay` without that second piece would trade one
  small inconsistency (drifts from Overview for an overdue piece) for a
  different, arguably worse one (freezes exactly where that mechanism was
  built to stop freezing).
- **Explicitly confirmed with the user, not a unilateral call**: raised as a
  flagged trade-off after a code review; the user chose to keep `elapsedDay`
  rather than have the fuller `getCurrentDay`-plus-auto-extend version built.
  Revisit if this view's purpose shifts toward "match every other screen
  exactly" rather than "surface staleness honestly."
- Practical effect for most pieces, most of the time: no difference at all —
  the two functions agree for any piece still inside its own plan window,
  which is the common case. They diverge only for a piece that's fallen
  behind its own schedule and hasn't been reopened since.

**Includes per-piece error isolation** (a `try`/`catch` around each piece's
row computation, plus an outer one around the whole loop) — the same
two-layer shape `MasterAgendaTab`'s `agendaData` computation already uses
for the same "loop over every piece at once" risk: one malformed piece
shouldn't be able to take down a view whose entire point is showing every
piece. Added after a code review flagged its absence (found by comparison
against `MasterAgendaTab`'s existing pattern, then verified by actually
injecting a piece with `measureDifficulty: null` into `localStorage` and
confirming it was skipped with a logged error rather than crashing the
page).

**Decision (same-session follow-up): the consistency/streak view scoped
out of `AllPiecesTab`'s first version, above, was built after all — the
user tried the page and asked for it directly, along with two smaller
additions (a "Back to current piece" button, and narrowing "time
practiced" to the current week).**

- **The consistency heatmap reads `session.loggedDate` directly, not the
  plan-relative day numbers `ProgressTab`'s own per-piece heatmap uses.**
  Different pieces have different `startDate`s, so plan-day 5 on one piece
  and plan-day 5 on another aren't the same calendar day — a cross-piece
  view needs a shared axis, and every session already carries a real
  calendar date. This turned out simpler than the per-piece version, not
  harder: no `__consolidation__` special-casing was needed (its sessions
  carry `loggedDate` too, confirmed by checking `App.jsx`'s run-through
  logging directly rather than assuming), where `ProgressTab`'s version
  has to read `doneDays` separately for that case.
- **Window is a fixed trailing 14 calendar days**, not the piece's own plan
  length (which doesn't exist at the cross-piece level) — 14 was chosen to
  match the existing "of last N days practiced" stat `ProgressTab` already
  uses, not picked freshly.
- **"Touched" excludes skipped and provisional sessions**, via the
  existing `loggedSessions()` — the same rule the per-piece heatmap
  already uses. Time practiced (a separate stat, below) is more generous
  on purpose: a skipped session still spent real time, even though it
  isn't a judged attempt.
- **"Time practiced" changed from all-time to the current week (Monday
  through today)**, both the per-row figure and the header total. No
  existing helper did week-boundary math (checked before writing one); new
  `startOfWeekISO`/`sumPracticeSecondsSince` (`lib/utils.js`) do only that,
  reusing `sumPracticeSeconds`'s existing "skipped time still counts" rule
  rather than introducing a second philosophy about what counts as
  practice time on the same page.
- **"Back to current piece"** reuses the exact `onSelectPiece` callback the
  table's own rows already call — no new navigation mechanism, just a new
  place to trigger the existing one, passed the currently-open piece's id.
- All three pieces of new `lib/` logic are tested (`test/utils.test.mjs`),
  including a DST-transition regression for the Monday calculation and a
  case that would have caught the two-line `startOfWeekISO` bug this pass
  actually reintroduced and caught during its own verification.

## Documentation

**Decision: fold the standalone `measureone-context-summary.md` (previously
kept outside the repo, in a local Downloads folder) into this `docs/`
directory rather than keeping it as a separate, un-tracked file.**

- **Why:** Product-decision history that lives outside the repository is
  invisible to anyone (human or AI) working from the repo alone, and is one
  lost file away from disappearing entirely. Its content now lives here (this
  file) and in [Roadmap.md](Roadmap.md); nothing from it should be treated as
  living only in that external file going forward.

**Decision (2026-10-16): `CLAUDE.md` is rules and orientation, not a pass-by-pass
changelog. Each pass gets one line there; its detail lives in `docs/` and `git log`.**

- **Why:** the file had grown to 2,473 lines (about 166 KB), loaded into every
  session, and most of it was a "Since Pass N" paragraph per pass that repeated what
  `docs/` and `git log` already hold. The few rules that stop a silent regression were
  hard to find among them, and the history lived in two places that could drift. It is
  now about 915 lines (65 KB).
- **Kept:** the every-session rules (lightly tightened), the rules that were buried in
  old pass paragraphs and still prevent a regression (for example a late review is
  slack, the Interleaved leave-guard, `resolveRequiredReps` having two callers, review
  cost priced in three places, the Cold-Start key staying out of `__consolidation__`),
  the accounts, sync and deploy rules (tightened), a short "Open threads" paragraph, a
  "Find things" table, and one line per pass for Passes 29 to 118. The owner chose the
  one-line-per-pass entries, and chose to keep the accounts and deploy rules in this
  file rather than move them to `docs/`, because they have to be seen before anyone
  touches that code.
- **Moved:** `NumberInput`'s two optional props to [Architecture.md](Architecture.md#main-ui-components),
  and the "logged today" lesson to [AI-GUIDELINES.md](AI-GUIDELINES.md#an-undo-keyed-to-a-yesno-like-logged-today-has-to-undo-everything-the-yesno-counts).
  Everything else dropped is in `docs/` (start with the pass's Decisions entry) or in
  `git log`. Three code names existed only in the old file; all three are retired code.
- **How it was checked:** a script compared every code name and rule-like sentence in
  the old rules and kept paragraphs with the new file (what differed was read by hand:
  retired code, history, or detail documented elsewhere); every code name in the new
  file exists in the repo; the link and anchor check found 0 broken; `npm test` passes.
- **Recovering anything:** `git show 209d77a:CLAUDE.md` is the last pass-by-pass version.
- **Convention from now on:** a new pass adds one line to "What each pass added"; a rule
  goes under "Rules that matter every session" only if forgetting it breaks something
  silently; everything else goes in `docs/`. If this file grows back toward a
  changelog, compact it again.

## Cold-Start check

**Decision (Pass 56): the escalating 3/7/14/28/... "prompt due" check is
implemented as a pure, uncached recomputation off `piece.lastLoggedAt`
alone — comparing today's crossed threshold against the same computation
one day earlier — rather than a persisted "which threshold was last shown"
flag written by an automatic effect.**

- **Why:** the pass's own text suggested a fairly specific mechanism —
  "track which threshold has already been shown this gap cycle (e.g. a
  `lastPromptedThreshold` value)... reset it to null whenever any new
  session gets logged," and named Pass 39's `computeMinutesModeAutoExtend`
  effect (auto-applied, scoped to the active piece) as the established
  pattern for this class of problem. Building that literally first
  surfaced a real timing hazard: an effect that writes "this was shown"
  the moment a threshold becomes due triggers a re-render whose *very
  next* computation reads its own just-written state and immediately
  un-shows the panel it had only just decided to show — functionally
  never visible to a real user, despite technically rendering for one
  React commit. Making that work at all requires either (a) extra
  same-day-tolerance bookkeeping (a `lastPromptedDate` alongside the
  threshold, so the write doesn't retroactively hide the render that
  triggered it) *and* a separate cross-cycle anchor (so a stale
  high-water-mark from an old, escalated cycle doesn't wrongly suppress a
  lower threshold in a brand new one — three persisted fields in total,
  worked through and rejected in favor of), or (b) the live-derivation
  approach actually shipped, which needs no stored state and has no
  self-cancellation hazard to guard against in the first place, per
  [AI-GUIDELINES.md](AI-GUIDELINES.md#prefer-extending-existing-systems-over-creating-parallel-systems)'s
  spirit of not introducing a new kind of persisted "unlocked" state when
  an existing pattern already covers it — see the very similar reasoning
  for [Algorithms.md's section run-throughs](Algorithms.md#section-run-throughs)-style live derivations
  throughout this codebase (`sectionRunThroughGate`, `chunkSet`/`timeline`,
  `isPlanActuallyComplete`).
- **What's preserved, what's different:** every literal behavior the pass
  asked for still holds — fires once on the day a threshold is newly
  crossed, stays quiet through the days in between, escalates through
  3 → 7 → 14 → 28 → ..., and a fresh gap cycle after any new session is
  logged is never suppressed by memory of an old, more-escalated cycle
  (verified in `test/coldStart.test.mjs`, including a regression test for
  exactly that cross-cycle case). What's different is purely internal:
  `piece` gains no new persisted field for this at all — `App.jsx` needed
  no new `useState`/`useEffect` beyond the two log/unlog handlers
  (`handleLogColdStart`/`handleUnlogColdStart`), since `TodayTab`/
  `ColdStartPanel` compute `coldStartDueThreshold(piece)` fresh on every
  render, the same way `TodayTab` already computes `elapsedDay`/
  `pastPlan`/`dueItems` locally without needing App.jsx to precompute and
  thread them down.
- **Consequence:** this is an interpretive judgment call on an
  underspecified implementation detail, not a product-behavior deviation —
  flagged here explicitly per
  [AI-GUIDELINES.md](AI-GUIDELINES.md#when-youre-not-sure) so a human can
  course-correct if a literal persisted-flag mechanism was actually
  wanted for some reason not visible from the pass description alone
  (e.g. wanting the "already shown" state visible/editable in an exported
  backup). See [Algorithms.md](Algorithms.md#the-repeating-escalating-prompt)
  for the full mechanics.

**Decision: Cold-Start sessions write to a new synthetic
`piece.progress["__cold_start__"]` key, never appended to
`"__consolidation__"`'s existing sessions array.**

- **Why:** `computeRevivalTriggers` (`lib/revival.js`) already reads every
  `"__consolidation__"` session's `stopCount` indiscriminately for its
  ">5 stops" trigger. A Cold-Start session's shape carries no `stopCount`
  at all (see the feedback-shape decision below) — blending the two would
  silently corrupt that trigger's meaning the moment a Cold-Start session
  landed among consolidation-day ones. Separately, Progress's recent
  practice-history list would blend a deliberately-cold gap test in with
  routine scheduled consolidation days, losing a distinction worth
  keeping (the two answer different questions: "did today's scheduled
  run-through go smoothly" vs. "how does this piece hold up after being
  left alone for a while").
- **Consequence, since fixed (same session, on review):** `lib/storage.js`'s
  `backfillProgressLadderState` and `ladderStateDiffers` special-cased
  `"__consolidation__"` by name and were initially **not** updated to do
  the same for `"__cold_start__"` — `lib/storage.js` wasn't in the
  originating pass's touched-file list. Harmless in practice (every
  backfilled ladder field landed on the same deterministic default
  regardless of key) but inconsistent, and found during a follow-up
  critical review. Fixed by introducing a shared `NON_CHUNK_PROGRESS_KEYS`
  list both functions read from, so a third such key later only needs
  adding in one place. See
  [Data-Model.md](Data-Model.md#pieceprogress-keys-are-not-guaranteed-to-exist-in-the-chunk-set).
  The same review pass found `computePracticeHistory` (`lib/history.js`)
  had an analogous, actually-user-visible gap — `"__cold_start__"`
  deliberately carries no `doneDays`, and that function indexed purely off
  `doneDays`, so a logged Cold-Start session never appeared on Progress's
  "Recent practice history" list at all. Fixed by indexing
  `"__cold_start__"` sessions off their own `day` field instead (deduped
  per day, mirroring `doneDays`' own semantics) — see
  [Algorithms.md](Algorithms.md#logging-a-separate-synthetic-key-not-__consolidation__).

**Decision: the feedback form is exactly two fields — `avgBpm` (a number)
and `notes` (free text) — with no structured stop-count/memory-break/used-score
inputs, and the result is log-and-display only; nothing computes off it
yet.**

- **Why:** simplified from a richer first scoping pass, resolved before
  implementation started (not a call made during this session). Stops and
  memory breaks are folded into the free-text notes instead of tallied
  live, which is also why this pass's logging panel doesn't reuse
  `"__consolidation__"`'s dedicated "Times stopped" `NumberInput` — a
  cold-start check is meant to be one uninterrupted play-through, with
  reflection afterward, not a live tally during it.
- **Since built (Pass 58, same session):** the manual "overall piece
  confidence" override this bullet originally deferred now exists
  (`piece.manualOverallConfidence`), and the connection it anticipated —
  a completed Cold-Start result prompting an update to it — was built as
  a same-session follow-up once explicitly requested. See
  [Overall piece confidence](#overall-piece-confidence) below for both.
  Comparing `avgBpm` against `targetBPM`/`practiceBPM` and surfacing a
  derived delta remains explicitly deferred, not built.

**Decision (same session, found via an independent critical review pass):
`ProgressTab`'s "Outcome breakdown" panel silently diluted its own
percentages whenever a `"__consolidation__"` or `"__cold_start__"` session
existed — fixed by excluding both from the denominator, not just skipped/
provisional sessions.**

- **Why:** `allSessions` there was built from `loggedSessions(entry.sessions)`
  across every progress entry, which only drops `skipped`/`provisional`
  sessions. A `"__consolidation__"` or `"__cold_start__"` session is
  neither — it's a synthetic, non-chunk entry with a `stopCount` or
  `avgBpm` instead of an `outcome`/`effectiveness`, so `sessionOutcome()`
  returns `null` for it. Left in, it inflated the denominator
  (`allSessions.length`) without ever landing in the pass/soft-miss/fail
  numerator, silently pulling every real percentage down — bars that no
  longer summed to 100%, with no error anywhere. **This is not a new class
  of bug**: the identical mechanism was already found and fixed once for
  skipped sessions specifically (see
  [Spaced repetition & maintenance](#spaced-repetition--maintenance),
  "Outcome breakdown" item) — that fix (routing through `loggedSessions()`)
  just never anticipated a session that's neither skipped/provisional NOR
  chunk-shaped. `"__consolidation__"` has silently had this exact problem
  since Pass 6; Cold-Start added a second source of it, which is what
  surfaced it on review.
- **Fix:** a new `allJudgedSessions(piece)` (`lib/confidence.js`, next to
  `sessionOutcome`) — `loggedSessions()` plus a
  `.filter(s => sessionOutcome(s) !== null)` — replaces the inline
  computation in `ProgressTab.jsx`. Extracted to `lib/` rather than left
  inline specifically so the fix has a regression test
  (`test/confidence.test.mjs`), per CLAUDE.md's "logic that needs a
  regression test belongs in `src/lib/`" rule — a component-level inline
  computation can't be unit-tested at all in this codebase (no rendering
  harness). Verified live: a piece with 4 real pass sessions, 1 real fail,
  and 1 `"__cold_start__"` session now correctly shows 80%/0%/20% (summing
  to 100%), not diluted by the cold-start session sitting in neither
  bucket.
- **Not otherwise audited**: whether any *other* Progress-tab stat has the
  same class of gap for `"__consolidation__"`/`"__cold_start__"` wasn't
  exhaustively re-checked beyond what this review pass happened to trace
  (the Consistency panel's separate `practicedDays` counter was checked
  and found to already handle both keys correctly, via its own generic
  `loggedSessions` pass — no fix needed there).

**Decision: `ColdStartPanel`'s `avgBpm`/`notes` form fields are cleared by
a `useEffect` keyed on `coldStartDueThreshold`, not left as plain
component state.**

- **Why:** found via review — `TodayTab` always renders
  `<ColdStartPanel>` unconditionally; it's the component's own `null`
  return (not an unmount) that makes it disappear once due-threshold logic
  says nothing's currently due. Without an explicit reset, a note typed
  but never submitted would survive the panel going quiet (e.g. the user
  logs a different, regular session on the piece, resetting the gap) and
  could silently reappear pre-filled the next time a threshold fires days
  later, in the same continuous browser session.
- **Not independently verified end-to-end**: reproducing the exact
  multi-day, no-reload sequence live isn't practical (the app has no
  "advance the calendar" affordance to test with), so this is verified by
  code inspection — the effect's dependency (`dueThreshold`, a primitive)
  correctly re-fires on every null→non-null transition — plus a live check
  that the change doesn't regress the normal show/submit/clear flow.
  Flagged rather than asserted with full confidence, per
  [AI-GUIDELINES.md](AI-GUIDELINES.md#when-youre-not-sure).

## Overall piece confidence

**Decision (Pass 58): the aggregation formula is an effort-weighted
average of `computeConfidence` across every practice chunk, confirmed with
the user before writing any code (the pass's own explicit instruction,
since the request itself left this open).**

- **Why:** offered two candidates — a plain (unweighted) mean, or
  weighting each chunk by its `effort` value. Recommended effort-weighted
  for consistency with how this codebase already weights everything else
  time/effort-related (`EFFORT_TO_MIN`-based scheduling, revival, and
  maintenance math) — a long or hard passage should move a piece-level
  confidence number more than a short easy one, the same way it already
  commands more of the practice budget everywhere else. Confirmed by the
  user before implementation started.
- **Consequence:** `computeAutoOverallConfidence(piece, practiceChunks,
  currentDay)` (`lib/confidence.js`) reads each chunk through
  `computeConfidence` (not `computeAutoConfidence`), so a per-chunk manual
  override or rough/lost/`needsRelearning` cap already shapes the rollup —
  no separate handling needed for those cases. See
  [Algorithms.md](Algorithms.md#overall-piece-confidence-pass-58) for the
  formula itself and
  [Data-Model.md](Data-Model.md#overall-piece-confidence-a-rollup-not-a-third-independent-score)
  for why this isn't a third entrant in the existing "two scores" table.

**Decision: touched `App.jsx` even though it wasn't in this pass's listed
touched-file set.**

- **Why:** the pass's own "Builds" text requires "a way to set/clear the
  manual override inline" on `ProgressTab` — that control cannot write
  `piece.manualOverallConfidence` anywhere without a handler that calls
  `updatePiece`, and every piece mutation in this app funnels through an
  App.jsx-owned handler (CLAUDE.md's rule). There was no way to build the
  explicitly-requested control without this touch. A prior, similar
  situation (see [Lifecycle](#lifecycle) above) already found that
  contorting code to avoid a narrowly-scoped touch instruction produces
  worse code than just making the necessary, minimal touch — the same
  call was made here: one small handler
  (`handleSetManualOverallConfidence`), mirroring the existing
  `handleSetManualConfidence` exactly, one prop threaded into the existing
  `<ProgressTab>` call. Nothing else in `App.jsx` was touched.

**Decision: initially shipped without the Cold-Start-completion nudge —
despite Pass 56 having already shipped by the time this pass ran, the
pass's own stated trigger condition for building it — then built it as an
explicit same-session follow-up once asked for directly.**

- **Why held back at first:** the pass's own Touches list didn't include
  `ColdStartPanel.jsx` or the rest of Pass 56's files, and building the
  nudge meant reaching into an already-shipped, already-committed pass's
  code for a piece of work the pass description itself framed in
  explicitly softer language than the override control ("soft
  connection... not a dependency either direction," "a natural moment to
  prompt," an "e.g." example) — read as the optional half of this pass,
  not its structural core, unlike the override control (which is
  genuinely unbuildable without touching `App.jsx`, per the decision
  above). Flagged rather than folded in, per this project's own
  scope-fence instruction.
- **What shipped once asked for:** `ColdStartPanel` (`src/components/tabs/today/ColdStartPanel.jsx`)
  now shows a short, genuinely optional "How would you rate the piece
  overall right now?" prompt immediately after a successful Cold-Start
  log — five quick-tap presets (`CONFIDENCE_PRESETS`, the same ones
  `PieceMapTab`'s revival "Quick rate" control already uses) plus a
  "Skip" button. Picking a preset calls
  `handleSetManualOverallConfidence` immediately (same instant-apply
  escape-hatch shape as every other manual-confidence control in this
  app); Skip dismisses with no trace — nothing is written, and nothing
  persists to be resumed later if the learner navigates away without
  answering either way. Explicitly asked to be optional, not just
  softly-worded as such — confirmed there's no way to reach this prompt
  that blocks or delays anything else on the page.
- **Mechanism, not obvious from the diff alone**: logging a Cold-Start
  session immediately updates `piece.lastLoggedAt` to today, which on the
  very next render makes `coldStartDueThreshold` go back to `null` (see
  [Algorithms.md](Algorithms.md#the-repeating-escalating-prompt)) — without
  a small `justLogged` flag held in local component state, the entire
  panel (including this new prompt) would vanish the instant you log,
  before the prompt could ever be seen. `justLogged` is deliberately not
  persisted anywhere — losing it (by skipping, answering, or just
  navigating away) is harmless by design, matching "optional" in the
  strongest sense: there is nothing to come back to later.

## Focus spots (v1)

**Experimental, Pass 91.** See [Data-Model.md](Data-Model.md#focus-spots-v1)
for the schema and [Algorithms.md](Algorithms.md#focus-spots-v1) for the
mechanism. This entry is the judgment calls behind both — made where the
pass description set a goal without prescribing how, flagged here per that
pass's own instruction to surface them rather than silently resolve them.

- **"Trouble spot" became "focus spot" in every piece of user-facing copy,
  mid-build, on direct request.** Raised during design review, before any
  code existed: "technical work" (the pass's own gate-question wording) and
  "trouble spot" (the mechanism's own name) were being used interchangeably
  for two different things — a category label and an item name — and
  neither fit the general case ("not all trouble spots are necessarily
  technical," and "trouble spots" read as unnecessarily negative). Resolved
  by dropping "technical work" entirely and standardizing on one term,
  "focus spot," everywhere: the Wizard's step name and gate question, both
  panel headings, Settings, and every button/copy line. The internal field
  name (`troubleSpots`, matching this pass's own title) was deliberately
  **not** renamed to match — same internal-name-vs-display-label split this
  codebase already uses everywhere (e.g. `needsRelearning` displays as
  "Needs reinforcement"), and renaming a field mid-pass for a copy-only
  decision would have been real, avoidable churn for zero behavioral gain.
  The wizard's own example copy was broadened at the same time and for the
  same underlying reason ("an awkward stretch, a fast run, a tricky
  fingering" only named technical examples; now includes a rhythm and a
  memory example too) — the label change alone would have been hollow if
  the copy right next to it still only illustrated the narrow case.
- **The wizard's chunk list paginates at 15 chunks/page, with a
  "See mm. X–Y →" / "← Back" link, rather than showing every chunk at
  once or a free-text "type a measure number" input.** Also raised during
  design review: a full list "feels cumbersome" on a bigger piece, but the
  alternative (typed measure-number matching) trades that for real
  ambiguity — no confirmation of which chunk you're actually tagging. The
  paginated list was built and approved as a middle ground; the free-text
  alternative was discussed but never built, and is still open if it turns
  out the list doesn't fully solve the cumbersome feeling in real use.
- **Icon: `Target`, not `Wrench`.** Also a design-review call — a wrench
  reads as "something is technically broken," which is exactly the
  narrowing the "focus spot" rename was trying to get away from. `Flag`
  was considered and rejected: Piece Map already uses that exact icon for
  its own, different rough/lost marking system, and reusing it here would
  blur two unrelated mechanics together.
- **`fromSetup`, not "was this chunk already introduced," is what gates
  introduction** — see [Algorithms.md](Algorithms.md#focus-spots-v1) for
  the full reasoning. Worth restating the core fact here: `chunkSet`/
  `timeline` are pure, stateless derivations (CLAUDE.md), so there is no
  "last time" for `computeTimeline` to compare against — the distinction
  has to be captured at creation time or it can't be recovered later at
  all. This was a real architectural fork, resolved before writing the
  gating logic rather than discovered by a failing test: the naive
  "unresolved spot ⇒ exclude" rule looks obviously correct until you ask
  what happens the moment a spot is added to a chunk that's already on the
  schedule.
- **A gated chunk's transitions/combos are excluded by checking
  `troubleSpotGatedIds` directly, not by checking for a missing
  `introducedDay`.** Found the hard way, not designed up front: the
  missing-`introducedDay` version of this guard broke three pre-existing,
  unrelated tests, because a rescheduled remainder's "stuck" connector
  (its neighbor chunk already completed and filtered out of
  `practiceChunks`) *also* has no `introducedDay`, for a reason that has
  nothing to do with trouble spots, and depends on computeTimeline's own
  `|| sectionsEndDay` fallback to still get placed instead of stranded.
  Fixed by targeting the actual cause instead of the symptom it happened
  to share with an unrelated, already-correct case.
- **Resolving a chunk's last spot seeds `practiceBPM` as the *minimum*
  `resolvedBpm` across every spot on that chunk**, not the most recent one
  or an average. Conservative on purpose: the chunk as a whole can only
  honestly be said to go as fast as its slowest cleared spot. This is a
  direct seed (the same rule `handleLogSession` already uses for a
  chunk's first-ever real session), not a `computeLadderAdvance` call —
  no rep/pass-fail outcome is being judged at the moment a spot resolves,
  only a tempo, so running it through the ladder engine would be judging
  something that was never actually attempted as a ladder rep.
- **Deliberately scoped out, flagged rather than silently folded in
  (per this pass's own scope-fence instruction):**
  - **Renaming the existing "Focus block" combo label to "Combo."** Raised
    in the same design-review conversation that produced the "focus spot"
    rename, specifically because the two would otherwise collide on the
    same screen (Daily Practice can show a "Focus spots" panel heading
    directly above a checklist item tagged "Focus block"). Approved for
    the *mockup*, but "Focus block" is an existing, already-shipped label
    (`ROLE_LABEL.combo`, `lib/constants.js`, referenced across several
    components and docs) — outside this pass's own Touches list, and a
    real collision risk left unresolved in the shipped app until it's
    explicitly asked for as its own change.
  - **A Settings-side list for reviewing/editing/removing focus spots
    after setup.** Explored in the same round of mockup review (click a
    spot to edit, × to remove, grouped by chunk) and well-liked, but this
    pass's own Settings touches are explicitly scoped to just the on/off
    toggle and the default-minutes field — building the full list would
    have been folding in a real, separate feature just because the
    mockup for it already existed.
  - **Wiring a focus-spot session's `durationSeconds` into any aggregate
    "time practiced" figure outside its own card** — `computeTimeline`'s
    `day.minutes` is a pure schedule *estimate*
    (`chunk.effort * EFFORT_TO_MIN`), structurally unrelated to actual
    logged time anywhere else in this codebase (Progress's own "Estimated
    vs. actual" panel exists specifically because those are already kept
    as two different numbers everywhere else) — and `lib/utils.js`'s
    `sumPracticeSeconds`/`sumPracticeSecondsSince` (the actual aggregate-
    total functions) are outside this pass's Touches list. A focus-spot
    session's own card shows its own logged time; it does not yet feed
    Progress's weekly totals or any other cross-piece figure. Flagged as a
    real, human-decidable gap rather than silently reached into an
    out-of-scope file to close it.
  - ~~**Any validation of `position` against real measure numbers, and the
    `length` field.**~~ **The `position`-validation half is resolved — see
    the follow-up below.** `length` is still deferred; nothing in this
    follow-up round touched it.

**Same-session follow-up — critical review before commit, requested
directly by the user ("as a skeptical second engineer, not the author"),
found two P1 bugs and two lower-severity gaps; all four fixed on request:**

- **P1 — a chunk's leading "mark done" checkmark button had no idea a
  chunk could be paused.** `canLog` (`ChecklistItem.jsx`) gated the
  reps/BPM log form and the bottom "Log practice" button, both of which
  are already hidden while `isPaused` — but the leading checkmark button
  sits *before* any of that JSX and was never wired to either. Reproduced
  directly: type reps/BPM into a chunk's card, then (without submitting)
  add a focus spot to that same chunk — the checkmark stayed enabled and,
  if clicked, called `submitLog()` for real, logging a session against a
  chunk the card was simultaneously telling the learner was paused. Fixed
  at the single source — `canLog` itself now reads
  `hasRepsDraft && hasBpmDraft && !isPaused` — so the button's `disabled`,
  its tooltip, and `submitLog`'s own guard all agree automatically, rather
  than patching the button in isolation. The disabled tooltip was briefly
  wrong after this fix (still said "Fill in reps and BPM first" even when
  both were already filled and the real reason was `isPaused`) — caught
  live during verification, not assumed away, and corrected to a
  paused-specific message. Verified live: reps/BPM typed into a chunk,
  then a spot added to it mid-sitting — checkmark button flips to
  `disabled: true` with the correct tooltip.
- **P1 — a focus spot's chunk association was purely an id under which it
  happened to be nested, with nothing to recover it if that id stopped
  meaning the same measures.** This is the bug behind "spots disappearing"
  the user raised directly, and per their own diagnosis it needed more
  than a narrow patch: **a spot's measure position is now a first-class,
  validated field** (`startMeasure`/`endMeasure`, parsed from a required
  `position` label via `parseMeasurePosition`, `lib/utils.js`) that a new
  function, `reassociateTroubleSpots` (`lib/chunking.js`), uses to re-home
  every spot onto whichever *current* chunk's range actually contains it —
  never trusting id continuity alone. That distinction matters because
  chunk ids are just `c${start}`: `customChunkSize` 8 → 4 produces a "c9"
  under *both* chunkings, but 9–16 under the first and only 9–12 under the
  second — an id-existence check alone (`migrateOrphanedProgress`'s own
  check, still correct for what it does) reads that as pure continuity,
  while the spot's own measure says otherwise. Wired into both places a
  piece's chunking can change: live, reactively, in the Wizard (a
  `useEffect` keyed on `chunkSet.practiceChunks`, so the Focus spots step
  never shows a stale association even mid-setup) and in
  `handleSavePiece`'s Settings-edit path (`App.jsx`, chained after
  `migrateOrphanedProgress`, using the piece's real post-edit chunk set) —
  plus a third, defensive pass inside `validateAndMigratePiece` itself
  (`lib/storage.js`) that self-heals *any* piece on every load, closing the
  gap for data that went bad before this fix existed or a hand-edited
  import. `position` is required now, not optional, and validated against
  the piece's own `totalMeasures` at both creation points (the Wizard's
  `FocusSpotsStep` and `ChecklistItem`'s inline add-spot form) — the same
  `parseMeasurePosition` call, so the two can't drift into accepting
  different formats. A spot saved before this validation existed gets a
  best-effort backfill of `startMeasure`/`endMeasure` by re-parsing its own
  existing position text on migration (`backfillSpotMeasures`,
  `lib/storage.js`) — free recovery for a spot whose old text already
  happened to look like a measure reference, and a harmless no-op
  (unchanged, left exactly as it was, not an error) for one that never did.
  **Verified live, not just unit-tested:** built a real piece, added a spot
  at measure 10 while chunk size was 4 (nested under "c9", 9–12), changed
  chunk size to 6 inside the same Wizard session — the spot's own chip
  followed to "mm. 7–12" (the chunk that now actually contains measure 10)
  instead of vanishing from "mm. 9–12," which no longer existed. Saved the
  piece, then changed chunk size again from Settings (6 → 4, "Determine
  automatically") — both spots on the piece re-homed correctly a second
  time through the *Settings* path specifically (a different call site
  than the Wizard's), confirmed via the live Daily Practice screen showing
  the correct new containing-chunk range for each. 20 new lib-level
  regression tests (`test/utils.test.mjs`'s `parseMeasurePosition` describe
  block, `test/chunking.test.mjs`'s `reassociateTroubleSpots` describe
  block) plus 5 more in `test/storage.test.mjs` for the backfill and
  load-time self-heal paths — including the specific "id reused but means
  different measures" scenario as its own named test, not just covered
  incidentally by a broader one. See
  [Data-Model.md](Data-Model.md#focus-spots-v1) for the updated schema and
  [Algorithms.md](Algorithms.md#focus-spots-v1) for where
  `reassociateTroubleSpots` sits in the mechanism.
  - **A real crash bug was found and fixed while building this, before it
    ever reached the user:** the first cut of `validateAndMigratePiece`'s
    self-heal called `generatePracticeChunks` unconditionally, which
    throws on any piece missing `measureDifficulty` — a field this
    migration function has never defaulted (nothing needed it to, before
    now) and several of this file's own pre-existing test fixtures don't
    set. Caught immediately by the full test suite (four unrelated,
    pre-existing tests failing, not just new ones) before this was ever
    treated as done. Fixed by guarding the self-heal behind
    `Array.isArray(migrated.measureDifficulty)` — skips reassociation for
    that narrow shape rather than crash a load path that never used to call
    `generatePracticeChunks` at all.
  - **A second bug in the same self-heal, also caught by the test suite
    before being called done:** the migration's own idempotency test (run
    `validateAndMigratePiece` twice on its own output) crashed on
    `entry.troubleSpots.map` — the existing backfill check
    (`!== undefined`) is true for a literal `null`, which is exactly what
    the *first* migration pass already backfills an absent `troubleSpots`
    to, so a second pass over already-migrated data called `.map` on
    `null`. Fixed by checking `!= null` (loose) instead, which correctly
    treats "never existed" and "already backfilled to null" the same way —
    both fall through to `null`, only a real array gets mapped over.
- **P2 — `computeTimeline`'s introduction-smoothing pass
  (`introItems`, `lib/scheduling.js`) still spread every practice chunk,
  including gated ones, instead of just the introducible ones.** Traced
  through `smoothOverloadedDays`'s own day-matching logic and confirmed
  harmless before this session (a gated chunk's `day: undefined` entry can
  never match a real `sourceDay`, so it was inert, not wrong) — fixed
  anyway for consistency with the rest of the gating mechanism, which
  already computes `introducibleChunks` for exactly this purpose. No new
  test needed: nothing observable changes, confirmed by the full,
  already-comprehensive focus-spot test suite staying green.
- **P2 — the `.checklist-item.paused` CSS rule (dashed border, tinted
  background) existed but was never actually reachable — the card's own
  `className` never included `"paused"`.** A paused card only ever got the
  inline note, never the card-level visual treatment the CSS was written
  for. Fixed by adding `isPaused` to the className alongside `checked`/
  `historical`. Verified live via computed style, not just class presence:
  `getComputedStyle` on a paused card confirmed `border-style: dashed`,
  the brass border color, and the tinted background actually render.

**Same-session follow-up, several smaller rounds of direct user feedback,
all before this pass was ever merged:**

- **The Wizard's Focus-spots Yes/No toggle read as oversized** — `.field`'s
  own default (`align-items: stretch`) stretches any direct child to the
  field's full width, which barely shows on a long-labeled toggle ("A
  single piece" / "Multiple movements") but reads as pure oversized padding
  on a two-word one. Scoped narrowly (`style={{ alignSelf: "flex-start"
  }}` on this one `.segmented` div, not a change to the shared class) so
  every other toggle in the app — several of which genuinely do want the
  full width — is untouched. Verified live: 99px wide instead of spanning
  the field.
- **"Use *a* or *b* for half measures" was added, then relocated, on
  direct request both times.** First cut added it as its own
  always-visible line under the Measure field, in both the Wizard and
  `ChecklistItem`'s add-spot form. Asked to be undone and folded into the
  *existing*, error-only hint instead — "restore the original copy...
  just put [it] after that line" — so the final shape is one line, still
  gated the same way it always was (shown only once the typed text fails
  to parse), reading "Enter a measure number within this piece (e.g. 24,
  24a, or 24-25). Use *a* or *b* for half measures." Applied identically
  to both forms, keeping the precedent this whole feature has followed of
  never letting the Wizard's and `ChecklistItem`'s copy drift apart.
- **The focus-spot card's own checkbox was decorative — a `<span>`, not a
  button — until asked to make it real.** Now a `<button>` once
  `loggedToday`, calling a new `handleUnlogFocusSpotTime` (`App.jsx`).
  **Found live, from the user's own report ("the checkbox seems to be
  working inconsistently"), not caught in initial testing**: the first cut
  only removed the *most recent* session logged today, but `loggedToday`
  is "does *any* session exist for today" — so a second time-log the same
  day (log some time, come back later and log more, an entirely normal
  thing to do) left one click looking like it did nothing, since a session
  from earlier that day was still there. Fixed by clearing *every* session
  logged today in one click instead of just the last one — verified with
  an explicit before/after test (logged twice, 0→1→2 sessions; one
  checkbox click, 2→0, not 2→1).
- **`.focus-spot-icon`'s Target glyph was rendering inverted** — a dark
  circular badge (`background: var(--ink); color: var(--white)`), flagged
  directly as making it "look less recognizable as a target." Every other
  Target icon in this feature (the paused-note, the panel heading) is a
  plain colored glyph with no background; this one was the outlier.
  Matched to that precedent — dropped the background/border-radius/fixed
  size entirely, just `color: var(--brass-deep)` on a transparent
  ground — confirmed via computed style, not just visual impression.
- **Both FocusSpotCard buttons were relabeled**, on direct request: "Log
  time" → "Not yet, log time," "Achieved / Doable →" → "Yes, log BPM." No
  handler changes — `logTime`/`confirmResolve` are unchanged, only the
  button text.
- **A genuine gap, surfaced by the user asking "what happens if you log
  under the default amount required":** nothing did. `troubleSpotDefaultMinutes`
  was read back only in the two setup screens that set it — never once in
  the actual practice flow. Resolving a spot with zero seconds logged was
  fully possible, and would still have permanently seeded the parent
  chunk's `practiceBPM` from an unverified BPM. **Built into a real,
  enforced minimum once asked for directly** — see
  [Algorithms.md](Algorithms.md#focus-spots-v1) for the mechanism
  (`FocusSpotCard`'s countdown-then-count-up timer, both actions disabled
  below the floor). The countdown framing itself came from a question the
  user asked mid-request ("does that make it a countdown timer?") rather
  than an instruction — read as an invitation to build it that way, not
  just answer the question, and confirmed correct by the follow-up (no
  pushback on that framing). The piece-level default was also lowered from
  10 to 5 minutes for a newly-created piece, per direct request, with
  `min={1}` already in place on both editors (unrelated, pre-existing)
  meaning the floor can never be set to 0 and trivially bypassed.
- **The checkmark icon inside `.checklist-check` read as too small** — a
  16px `<Check>` inside a 22px box, flagged simply as "the checks look
  tiny." Bumped to 18px, applied identically everywhere that shared box
  renders a checkmark (`ChecklistItem.jsx`'s checked/historical states,
  `FocusSpotCard.jsx`'s checked/resolved states) rather than just the one
  screen most recently in view, since all four are the same visual
  component and drifting only one of them would have been a new, smaller
  version of the exact inconsistency this whole round of feedback was
  about.

Committed as a single commit (`2dce47d`) once all of the above was done —
the branch was not pushed and no PR was opened in that same request.

**Decision (Pass 96): Piece Map's chunk card gets a Focus spots column,
linked to Today's Practice — display and navigation only, no editing.**

- **Why a shared "arrival target" instead of a per-scenario callback:**
  both the open-spot case (land on real today, scroll to a `FocusSpotCard`)
  and the resolved-spot case (land on a specific plan day, scroll to a
  `ChecklistItem`) reduce to the same two things — which day to select,
  and which DOM id to scroll to once that day's screen has actually
  rendered. Building one mechanism (a DOM id string held in App.jsx state,
  plus one effect) for both, rather than two separate flag-and-effect
  pairs, was the explicit build instruction, not a simplification found
  mid-implementation — and it meant `onSelectDay` only needed one new
  optional argument (`scrollTargetId`), not a new prop.
- **Why `handleSelectDay` grew a second argument instead of a new prop:**
  the pass's own build instruction was explicit that `PieceMapTab` should
  gain exactly three new props (`timeline`, `realCurrentDay`,
  `onSelectDay`) — flagged directly as replacing an earlier draft's claim
  that none were needed, since the earlier draft hadn't yet worked out
  that the day-selection logic (which day a resolved spot's chunk is next
  scheduled) has to live in `PieceMapTab` itself, which needs `timeline`/
  `realCurrentDay` to compute it and `onSelectDay` to act on it. Given
  that constraint, the arrival-target flag couldn't be a fourth prop
  `PieceMapTab` sets directly — `onSelectDay`'s underlying function
  (`handleSelectDay`) absorbs it instead, as an optional `scrollTargetId`
  argument defaulted to `null`. Every other caller of the same
  `onSelectDay` prop (Timeline, Master Agenda, Overview, Week view) calls
  it with one argument and is unaffected; passing `null` unconditionally
  when the caller doesn't ask for a scroll (not only skipping the
  assignment) is what keeps a stale target from an earlier focus-spot
  click from misfiring on an unrelated, later day-select.
- **Why the highlight is a `box-shadow` pulse, not a `background`/
  `border-color` change:** both `.checklist-item` and `.focus-spot-card`
  already use background and border-color to carry real state (checked,
  paused, resolved) — animating either would visually fight that instead
  of layering cleanly on top of it. A `box-shadow` ring is state-neutral
  on both cards and reads clearly regardless of which state class the
  card already has. Uses a CSS `@keyframes` animation rather than a
  React-driven style transition, so it's covered for free by the
  existing app-wide `prefers-reduced-motion` rule instead of needing its
  own check.
- **Why the two-column split is `flex: 1 1 180px` rather than a fixed
  50/50 grid or a hard media-query breakpoint:** Related chunks and Focus
  spots are two lists of very different, unpredictable lengths — a
  chunk with one related transition next to one with three open spots
  shouldn't be forced to the same column width. A flex-basis floor lets
  each column claim only the space its own content needs down to 180px,
  growing to fill the row when it's alone, and wrapping to a stacked
  layout purely from running out of horizontal room — no explicit
  `@media` query, and it stacks at whatever width two 180px-plus-gap
  columns stop fitting, which naturally scales with `.detail-modal`'s own
  480px cap rather than a breakpoint picked independently of it.
- **Why a resolved spot with no further scheduled day gets no live-due-
  review fallback:** explicitly deferred, not overlooked — the pass
  named this exact case as v1 scope, matching `ChecklistItem`'s own
  historical-card precedent (verbatim reused copy: "Not currently
  scheduled again within this plan.") for a chunk whose live schedule
  doesn't currently list it, rather than inventing new wording or new
  logic to chase where a review might resurface later.
- See [Algorithms.md](Algorithms.md#piece-map-focus-spots-linked-to-todays-practice-pass-96)
  for the full mechanism.

## Splitting a chunk (Pass 97)

- **A mockup, and a real sign-off round, before any code.** This pass's own
  build order required it, and it changed real decisions: the panel hides
  entirely rather than showing an empty state when nothing today qualifies
  (the original draft showed explanatory text instead — simpler to just not
  render it, once asked directly); the confirm mechanism is `window.confirm`,
  matching this app's existing precedent for every other no-undo action
  ("Mark as learned elsewhere," "End revival," leaving unlogged practice
  data) rather than a new inline-expand control; and the Settings clear-
  splits behavior became boundary-aware (below) instead of an unconditional
  wipe, directly from the user asking "does changing chunk size only
  overwrite split chunks if the new size doesn't reproduce them?" — the
  mockup review surfaced a real design gap, not just cosmetic feedback.
- **The split points ARE a boundary list, not a separate parallel chunking
  scheme.** The alternative considered (and rejected, implicitly, by even
  attempting it) would have been some kind of override map from old chunk
  id to new sub-chunks. Representing a split as "one more measure the
  uniform grid must also treat as a boundary" instead means
  `generatePracticeChunks` needed one small change (merge two boundary
  sets instead of stepping one), not a second code path — every existing
  consumer (transitions, combos, `computeTimeline`,
  `getEffectiveTimeline`) needed zero changes, since none of them care
  *why* a boundary exists, only that it does.
  - **This also directly answers a real forward-looking question the user
    asked before signing off**: a future "undo this split" / "merge two
    chunks back together" feature (explicitly deferred from this pass, not
    built) is a natural fit for this representation — removing the one
    boundary measure that created the split. What that future feature
    still has to design, which this pass deliberately does NOT solve: what
    happens to two chunks' *history* if either has been practiced
    separately since the split (whose sessions count, whose ladder stage
    wins) — a real merge decision, not a mechanical undo, and explicitly
    left for whenever that pass actually gets built.
- **The floor, not the ceiling, for the midpoint — caught by the pass's own
  worked example, not assumed correct on the first attempt.** An odd count
  splits 2+3 (extra measure to the SECOND half), matching CLAUDE.md's own
  "Split mm. 9-12 into 9-10 and 11-12" wording — that specific example is
  actually an *even* case (4 measures) and doesn't disambiguate ceil vs.
  floor on its own; the odd-count rule ("5 into 2+3") is what pins it down,
  and a first-draft `Math.ceil` implementation passed every even-count case
  while silently getting every odd one backwards (3+2). Caught while
  writing the unit test for the odd case specifically, before any manual
  testing — worth remembering as a reason to write the test for the
  asymmetric case, not just the symmetric ones, whenever a "split in half"
  rule has an odd-count tiebreak.
- **The first half keeps the parent's id — a design consequence, not a
  separate choice.** Once chunk ids are `c${start}` and a split's first
  half doesn't move its own start measure, keeping the same id for it is
  what `generatePracticeChunks` already does automatically; the
  alternative (regenerating a fresh id for BOTH halves) would have meant
  manually migrating the first half's entire progress entry, including its
  session log, for no benefit — pure, unforced extra risk. This is also
  exactly why "sessions[] stays on the first half only" was cheap to build
  correctly: the first half's sessions were never touched or copied at
  all, just left where they already were.
- **A combo anchored to the parent's own reused id is explicitly cleared,
  not left to whatever the recompute happens to produce.** Considered and
  rejected: leaving it alone and trusting that a recomputed combo at that
  id would just be "whatever it is now." Rejected because the combo's own
  range depends on its neighbor context (Pass 89's tier/neighbor logic),
  which the split changes for the first half specifically (its "next"
  chunk in array order is now the second half) — so a stale combo entry
  surviving under a coincidentally-reused id would attribute old history
  to a structurally different block, silently. Deleting it unconditionally
  (harmless when nothing was there) is cheaper and safer than trying to
  detect whether the recomputed combo "is really the same one."
- **The transition-to-next carry-over is checked by literal range
  comparison, not asserted algebraically.** The pass's own text already
  specified this ("carry that record over when the two ranges are
  identical and start fresh when they are not"), and building it that way
  paid off immediately: it's what correctly excludes the 1-measure-second-
  half case without needing a second, hand-derived condition to cover it —
  one comparison handles both the "carries over" and "starts fresh" cases
  by construction, rather than two separately-reasoned branches that could
  drift out of sync with each other.
- **Reschedule-marker chaining: re-snapshot the top layer, but patch every
  ancestor that lists the parent — confirmed necessary by actually
  rescheduling a test piece twice, not assumed from reading the code.**
  The initial reasoning (a marker chain, ancestor snapshots looked up
  against the current chunk set) predicted the ancestor-patching need
  correctly, but the live check mattered: on a piece rescheduled twice
  with an untouched chunk listed in both markers, splitting it after
  finally practicing it produced exactly the predicted result — the
  second half spliced in right after the first in *both* ancestor
  markers' `remainingChunkOrder`, with the freshly re-snapshotted top
  marker correctly NOT listing either half (both already touched as of
  right now). Extracted into a standalone, unit-testable function
  (`insertSplitHalfIntoMarkerChain`, `lib/scheduling.js`) specifically
  because CLAUDE.md is explicit that logic needing a regression test
  belongs in `lib/`, not embedded in an App.jsx event handler.
- **For a never-rescheduled piece, no marker is created — verified to
  actually hold, not just asserted.** The pass allowed creating one if the
  "never rescheduled" Verify test failed without it; it didn't fail. The
  reason, confirmed by the test rather than assumed: `computeScheduleStatus`
  only ever counts an *untouched* chunk as behind, and the second half's
  copied `doneDays` makes it read as touched immediately, regardless of
  where a from-scratch `computeTimeline` recompute happens to place its
  own `introducedDay`. This is the same general property any other chunk-
  set-changing edit already has on this app (a `customChunkSize` change
  mid-plan re-derives introducedDay for everything, unconditionally) — a
  split isn't a special case here, it's covered by an existing invariant.
- **The Settings clear-splits check became boundary-aware, not "always
  clear on any structural edit."** The blanket-clear approach the pass
  first described was explicitly there to avoid *guessing* how an old
  split point maps onto new boundaries — but checking whether the NEW
  grid already reproduces the exact same boundary isn't a guess, it's a
  deterministic membership test with zero risk of producing an odd
  sliver (a surviving point sits exactly where the new grid would have
  put a boundary anyway). This directly resolves the common case the user
  named unprompted — resizing 4 → 2 always preserves every midpoint split
  made under size 4, since half of an even number divides evenly into
  the smaller grid too — with no confirmation dialog needed at all.
- **Load-time self-heal for split points — and the first attempt was
  wrong in a way a test caught.** A post-build review noticed split points
  are only validated at Settings-save time, so a backup import or hand-edited
  file could leave ones the current chunk size can't have produced. The
  obvious fix — re-run `survivingSplitPoints` on every load — would have
  wiped *every legitimate split on every reload* (a real split is never on
  the uniform grid; that rule is the resize question, not the load
  question). Caught only because a "legitimate splits are left alone" test
  was written alongside the "bad ones are cleared" tests and failed against
  the first version. Replaced by `validSplitPoints` (midpoint-tree check,
  see Algorithms.md). Two honesty notes: the review's original
  reproduction (size 3, point 11) did not actually demonstrate an invalid
  state — 11 is a legitimate midpoint of measures 10–12, and the 1-measure
  chunk at the end was the plain size-3 grid's own remainder — so the gap
  was real but its severity was overstated (chunk shapes the app can't
  otherwise create, not data loss or a crash); and
  `handleSavePiece` used to apply the resize rule to *every* structure edit,
  so adding measures at the end of a piece (chunk size unchanged) dropped
  every split with a warning — resolved in the next entry.
- **Adding measures no longer costs you your splits.** Raised directly: if
  only the total changes, the existing chunks shouldn't move — the added
  measures just become new chunks, with an odd remainder at the end getting
  its own (16 → 23 adds a 4-measure chunk and a 3-measure one), and adding
  measures is rare anyway. The original spec ("changing chunk size *or total
  measures* clears the stored split points") predates the boundary-aware
  refinement and treated both edits the same; they aren't the same question.
  A size change removes the old grid (so only what the new grid reproduces
  can survive); a total-only change leaves the grid alone (so everything
  still legitimate stays). Implemented as `splitPointsAfterStructureEdit`
  (`lib/chunking.js`) so the rule is unit-tested rather than living in an
  App.jsx handler; verified live (16 → 23 on a piece with three splits: all
  three kept, two new chunks, no dialog). One nuance worth knowing, not
  caused by splits: if the piece's last chunk was short (say 14 measures,
  last chunk 13–14), growing it extends *that* chunk rather than leaving it
  and starting a new one — existing grid behavior, so a split inside such a
  short last chunk is the one case a total-only edit can still lose (it's
  no longer a midpoint of the lengthened chunk).
- **Piece Map draws a split pair inside one dashed box — added after the
  pass, on direct request, as display only.** Raised while reviewing the
  pre-build mockup ("have the dashed line encircle both split chunks, so
  there is some indication of the original chunk"); the mockup's box was
  first offered as review-only illustration because the pass as written
  said nothing at read time needs to know the halves were once one, and
  `PieceMapTab.jsx` wasn't a file the pass touched. Then asked for as a
  real feature, so it shipped — without contradicting that principle: the
  grouping is *derived live* from `piece.chunkSplitPoints` (which
  `generatePracticeChunks` already needs), adding no new stored
  relationship, so the halves' own data still records nothing about their
  origin. Neutral gray (`--ink-faint`) rather than teal, so the border can't
  be misread as a confidence tier. Known simplification: a chunk re-split
  more than once sits at two split boundaries but can only be drawn paired
  with one neighbor (the earlier split point wins; the other neighbor is
  left standalone) — a two-box visual has no honest way to show a three-way
  grouping, and it's cosmetic. Also the natural future home for a "merge
  these back" affordance, which is still deferred.
- See [Algorithms.md](Algorithms.md#splitting-a-chunk-pass-97) for the full
  mechanism.

## Technique practice

**Designed in Pass 98, built in Passes 99–104.** The full brief is
[Technique-Practice.md](Technique-Practice.md); the hand-picked numbers are
inventoried in
[Research.md](Research.md#technique-practice-constants).
These entries record the design decisions and what each one ruled out.

- **The per-scale practice methods are a new build, not a revival of the
  removed `suggestMethods()`.** [Product-Principles.md](Product-Principles.md#recommend-the-highest-impact-next-action)
  already anticipated this: if a "recommend a specific technique" feature
  came back, it would be new, since `suggestMethods()` no longer exists.
  Technique practice suggests methods for *scales and arpeggios* from a
  library the user controls (star, switch off, add their own), rotated by
  how long since each was used — not a rotating tip attached to a *piece
  chunk* the way Pass 31's removed function worked. Alternative
  considered: reviving `suggestMethods()` and extending it — rejected,
  because the Pass 31 judgment (a fixed per-role requirement line is
  clearer on a chunk card) still holds for chunks and isn't being
  revisited.
- **Unfinished technique tasks carry over to the next day, with the same
  methods; they don't disappear.** Carry-over is what keeps this feature
  consistent with [No punishment mechanics](Product-Principles.md#no-punishment-mechanics)
  and the "never behind" rule: nothing is ever counted as missed, and
  carried tasks count toward the day's 3, so nothing piles up either.
  Alternative considered: let an unfinished day's list vanish at midnight
  and build a fresh one — rejected, because a scale chosen for a reason
  (due, slow, key of the day) would silently lose its turn, and the
  rotation would drift toward whatever the user happened to finish.
- **The circle-of-fifths walk is the last tier, not one input to a single
  score.** Priority order is carried over → repertoire-key and starred →
  slow → walk. Alternative considered: rank every item by one blended
  score (due-ness, slowness, key of the day) — rejected, because tiers are
  easy to explain ("why is this here?") and guarantee that a due
  repertoire scale is never outranked by a walk scale. The cost — the walk
  can be crowded out — is accepted explicitly (Decided 3 and 5 below).
- **Method stars are global per method, not per scale.** Starring "Eyes
  closed" makes it come up more on every scale. Alternative considered:
  per-scale method stars — rejected as far more to manage (13+ methods ×
  every library item) for a preference that is usually about the method,
  not the scale.
- **One pill label, "Repertoire in this key", for every active piece.**
  Alternative considered: different labels for a piece being learned vs.
  one in maintenance or finished (or naming the piece) — rejected as extra
  distinctions that don't change what the user should do with the scale.
- **Check octaves are set in the Add form and Library, not on the task
  card.** Changing them on an item with a saved tempo asks "keep as a
  starting point or start fresh". Alternative considered: an octave
  selector on the card — rejected, because a tempo measured over 2 octaves
  isn't comparable to one over 4, and a per-session selector would quietly
  mix the two in one baseline.
- **Exposure is read as a return interval, not as extra lottery weight.**
  "Due" means enough days have passed since an item was last practiced for
  its target pace; most overdue first. Alternative considered: treat the
  boost as a weighted random chance of being picked — rejected as
  unpredictable (a favorite could go weeks without coming up, or come up
  three days running) and impossible to explain on the Library page.
- **Pace for repertoire-key and starred scales is a days-a-week target,
  not an exposure multiplier on the 24-day lap (Pass 98, confirmed by the
  user).** Starred ≈ 3 days a week, repertoire key ≈ 4 days a week, both
  ≈ 3–4 days a week (alternating weeks). **This supersedes the brief's
  original "5x cap" model**: multipliers of x3 (repertoire) and x2
  (starred), multiplied together and capped at x5, read as a return
  interval of 24 ÷ multiplier — about every 8, 12, and 5 days. That model
  was the alternative considered and rejected: it was much slower than
  the pace the user actually wants (well under once a week for a starred
  or repertoire scale), and it disagreed with the mockup's own Library
  sentence. Known consequence, accepted under Decided 5 below: at this
  pace a single repertoire key with several library items (say four
  minor-form scales and arpeggios) can take most of the 21 weekly task
  slots on its own.
- **Pass 101 calls, made by the user when the Technique page was built:**
  - **Library summary copy uses the days-a-week sentence**
    ([Technique-Practice.md](Technique-Practice.md#mockup-vs-brief) item b),
    even though the Pass 101 card said the mockup's "3 days / 4 days a
    week" sentence must appear nowhere. That card predated the switch to
    days-a-week pace. Alternatives: a sentence with no numbers, or none.
  - **Check-off can be undone** (the mockup's circle toggles both ways).
    Alternative: one-way check-off, with undo left to a later pass.
  - **Adding a scale tops up today's list right away.** Alternative: keep
    the list fixed for the day, which leaves a new user's first day empty.
  - **A new library starts empty**, with a prompt to add a scale.
    Alternative: pre-filling the 24 major and minor scales.
  - **Review fixes before commit:** un-checking doesn't restore a tempo if
    the check octaves changed since (it would undo a keep/start-fresh
    choice); a check-off saved before undo existed is shown as
    un-uncheckable rather than silently ignoring clicks; tempos are
    limited to 30–300 (a typo can't become the baseline); the walk hint
    hides when the key of the day isn't on today's list but keeps naming
    today's key once it's checked off. Also: **no regex lookbehind
    anywhere** — the build targets Safari 14, which can't parse it, so one
    instance blanks the whole app there (`test/browser-compat.test.mjs`).
- **Pass 102 — the same panel on Master Agenda and Daily Practice.** One
  shared list in App state, so a check-off anywhere shows everywhere; real
  today only. Calls made while building it:
  - **Hidden on those two screens when today's list is empty** (library
    empty, or every scale switched off), so a piece's page isn't cluttered
    for someone who doesn't use Technique. The Technique page always shows
    its panel. Alternative: always show it, empty state included.
  - **Status on a scales-only day reads "<tier> — technique only"**
    (confirmed with the user; em dash to match the other labels), instead
    of "Nothing scheduled". Technique minutes count toward the Busy/Moderate
    tier but never toward "N pieces scheduled". Alternatives: "Light,
    technique only" (the card's comma), or leave "Nothing scheduled".
    *Wording since superseded by the Pass 80 redo: all three Status
    labels now use a colon ("Light: technique only"), since no
    user-facing copy uses an em dash — see [UX](#ux).*
  - **The visibility/minutes rule and the Status wording live in
    `lib/technique.js`** (`techniqueTodaySummary`, `agendaStatusLabel`)
    with tests, not in the two screens — found in review: component logic
    can't be tested.
- **Pass 104 — technique data in backups: merged, never replaced.** The
  backup gets a separate `technique` block (own schema version) beside
  `pieces`; old backups and bare-array backups import as before. Merge
  rules (`mergeImportedTechnique`): same item = same form, key (as
  spelled, with minor form), octaves and hands; the more recently
  checked tempo wins and brings its check date and check octaves with it
  (a tempo only means something with its octaves); a tie keeps what's
  here; practice dates are combined; missing scales, custom methods and
  method star/on-off states are added; the walk position is taken from
  the backup only when the library here was empty (a restore). Review
  fixes: an **empty** tempo from a backup (a "Start fresh" elsewhere)
  never replaces a real one here, even with a newer check date — that
  would remove something already here; and a technique block that can't
  be read, or scales in it that can't, are **reported** in the import
  modal and final message instead of skipped silently. Alternative
  deferred on purpose: a per-item conflict picker. Known, accepted: since
  identity uses the key as spelled, a scale saved as "G♭ major" (only
  possible during the brief 26-key list, so only in test data) won't merge
  with an "F♯ major" twin — both stay.
- **Pass 103 follow-up, on direct request — pieces link to scales by the
  key as written, not as sounded.** A piece in G♭ major tags and paces G♭
  major scales, not F♯ major ("technically it's a different key").
  **The key lists never show two separate enharmonic entries** (a
  follow-up to the follow-up, on direct request): a piece's key fields and
  "Add scale or arpeggio" offer the 24 keys, with each enharmonic pair as
  ONE entry labelled with both spellings ("F♯/G♭ major", "D♯/E♭ minor"),
  saved as the first spelling. So a piece and a scale picked from the same
  entry always match. A key stored with the other spelling (an import, or
  the brief 26-key list) still shows as its combined entry (`keyOptionFor`,
  `technique/format.js`). Alternatives considered: splitting the pairs into
  26 separate entries (built briefly, then rejected: "don't show two
  separate enharmonic scales"); showing only the more common spelling
  (rejected because F♯ and G♭ major are about equally common); all 30 key
  signatures; and matching enharmonics as the same key (the Pass 103
  card's rule, superseded). The walk still groups by sound
  (one F♯/G♭ day). The pace itself is unchanged (a repertoire scale is
  still about 4 days a week). In the same follow-up, the "Scales in this
  piece" heading was removed from the key fields (Wizard and Settings), and
  the hint under "Key of the piece" gained "These scales will show up more
  often in your practice routine."
- **Decided 1 — piece links are by key ("Other keys in this piece"), not
  by specific scale.** A piece stores its key and other keys it passes
  through; every library item in those keys gets the repertoire pill and
  pace. Alternative ruled out: linking by specific scale (the mockup's
  "Other scales and arpeggios in this piece" chips) — more precise, but
  asks the user to know which scale forms a passage uses, and misses a
  scale added to the library later.
- **Decided 2 — the slow-tier numbers (slowest third, 7-day cooldown) stay
  as starting values, to tune after real use.** Alternative ruled out:
  settling on different values now, with no usage data to pick them from.
  Listed in [Research.md](Research.md#technique-practice-constants).
- **Decided 3 — if a user stars very many scales, the walk can starve;
  accepted.** Alternative ruled out: a guard against the walk starving
  (for example, always reserving one daily slot for the walk). Starring
  many scales is a choice the user can undo, and a reserved slot would
  push out a due scale the user asked to see more.
- **Decided 4 — a scale that is both repertoire and starred comes up 3–4
  days a week, alternating weeks between 3 and 4.** Confirmed by the user
  when Pass 98 was run. The pass had proposed recording the brief's x5 cap
  (about every 5 days), while the original decision message had said "5
  days a week". Alternatives ruled out: the x5 cap (a lower pace than
  wanted) and 5 days a week (a higher one).
- **Decided 5 — crowding at 3 tasks a day is accepted; the priority order
  stands.** Alternative ruled out: a smaller daily list for the higher
  tiers (capping how many of the 3 slots repertoire/starred scales may
  take), which would break the priority order. Levers kept for later, if
  crowding bothers real use: a settings UI for scales per day, or
  repertoire pace per key rather than per item (see
  [Roadmap.md](Roadmap.md#priority-ordered-backlog)).

## Accounts and backend

**Designed in Pass 105 (2026-09-27), not built.** The full design is
[Accounts-and-Backend.md](Accounts-and-Backend.md); the plain-language case
for the project, and its risks, is
[SOW-Accounts-and-Sync.md](SOW-Accounts-and-Sync.md). Decided 1–5 are the
user's calls; Design A–J were recommended while scoping. Each entry records
what it rules out.

- **Decided 1 — Supabase: one managed service for sign-in, the database
  (Postgres) and, later, file storage.** Alternative ruled out: Firebase,
  the same basic shape from Google
  ([SOW §5.1](SOW-Accounts-and-Sync.md#51-backend-hosting-approach)). The
  SOW's reasons for Supabase: a standard relational database is a closer
  fit to the piece/progress data and isn't locked to one company's format,
  and sign-in, database and file storage come as one package. Renting a
  server and running it all ourselves was ruled out earlier, in the same
  section.
- **Decided 2 — sign-in uses Supabase's built-in email-and-password
  accounts.** Alternative ruled out: a login system of our own
  ([SOW §5.2](SOW-Accounts-and-Sync.md#52-build-auth-yourself-or-use-the-managed-services-built-in-version)),
  which would mean getting password storage, reset emails and session
  security right ourselves, forever. Also ruled out for Phase 1: "sign in
  with Google" (the SOW had it as optional, §4A).
- **Decided 3 — accounts are optional.** Signed out, the app is exactly
  today's app, saving to this browser only; signing in adds a copy in the
  account. Alternative ruled out: requiring an account before the app can
  be used at all (the SOW's other option, §4D).
- **Decided 4 — new accounts are by invitation only until Phase 3.** Open
  sign-up is switched off in the Supabase dashboard, people are invited
  from there, and the app has no "create account" form. Alternative ruled
  out: open sign-up (and a sign-up form in the app) before Phase 3's
  privacy policy, terms and real email provider exist. **Found while
  recording this:** Supabase's built-in email sender only delivers to
  members of the project's own team, so invitations to anyone else fail.
  **Resolved 2026-09-29, the user's call:** during Phase 1 the only account
  is the owner's own, and other people get accounts once email is sorted
  out. Alternatives: accounts made by hand in the dashboard with a starting
  password (works without email, but a forgotten password can't be reset
  by email), and a real email provider now rather than in Phase 3 (needs a
  domain the owner controls and some setup). Both stay available for
  adding people later. Same session: while testing, the test project's
  Site URL (where invitation and reset links open) moves from localhost to
  Pass 109's preview address, so links work from any device. See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#open-questions).
  **Phase 3 (Pass 127, 2026-10-31) ends this in two steps:** Pass 134 starts
  inviting other people, once a real email service is connected, and Pass 135 opens
  sign-up, each only on the owner's word. See "Phase 3 Decided 1" below.
- **Decided 5 — no live multi-device sync in Phase 1.** Decided earlier
  ([SOW §5.3](SOW-Accounts-and-Sync.md#53-is-live-multi-device-sync-required-on-day-one)).
  Alternative ruled out: sync from day one. Phase 1 fixes the data-loss
  problem on its own; sync is Phase 2.
- **Design A — local first.** This browser's copy stays the working copy,
  signed in or not, so the app stays instant and keeps working with no
  connection; while signed in, changes are also sent to the account in the
  background, and the account copy is the durable one. Alternative ruled
  out: reading and writing only the server while signed in — every action
  would need a connection, and a failed request would lose the change.
- **Design B — one row per piece, holding the whole piece object as JSON**
  (exactly what `localStorage` holds today) plus its owner, schema
  version, a revision number, updated-at and deleted-at; one row per
  account for the technique data. Everything read back goes through
  `validateAndMigratePiece` / `validateAndMigrateTechnique`, the same as a
  local load. Alternative ruled out: splitting a piece across many tables
  (sessions, progress and so on) — much more work, every new piece field
  (this app adds them often) would need a database change, and the server
  never needs to look inside a piece.
- **Design C — never overwrite silently.** A device remembers the revision
  it last saw for each row, and an upload only succeeds if the row is still
  at that revision; otherwise it's refused and the piece is held as
  "changed on another device" for the person to settle with the existing
  import picker (`diffImportedPiece` / `mergeImportedPiece`). Alternative
  ruled out: "last save wins", which is the quiet overwrite
  [SOW §6](SOW-Accounts-and-Sync.md#6-risks-and-things-that-could-go-wrong)
  risk 3 warns about.
- **Design D — deleting a piece marks its row deleted (deleted-at), it
  doesn't erase it,** so it can't reappear from another device and can be
  recovered by hand. Deleting the account erases everything (from the
  dashboard in Phase 1, in the app later; see the entry on deleting an
  account below). Alternative ruled out: erasing the row when the piece is deleted — a
  device that still has the piece could upload it again, and a mistaken
  delete would have nothing to recover.
- **Design E — some things stay on the device, not in the account:**
  which piece is open (`activePieceId`), the export-reminder dates, the
  technique corrupt-copy key, and view state. Alternative ruled out:
  putting these in the account as well. They describe this browser, not
  the practice record: which piece this browser has open, when this
  browser last exported a file, a recovery copy of this browser's own
  unreadable data.
- **Design F — the database itself enforces that an account can read and
  write only its own rows** (row-level security), so an app bug can't
  expose someone else's data. The app holds only the public key; the
  secret (`service_role`) key never goes in the app, the repo or Vercel.
  Alternative ruled out: trusting the app's own code to ask only for the
  right rows ([SOW §4E](SOW-Accounts-and-Sync.md#e-security-basics): app
  code is where bugs happen). The secret key is kept out because it skips
  those rules entirely.
- **Design G — connection settings** (`VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY`) live in `.env.local` for local development
  (never committed) and in Vercel's environment settings for the live
  site; when they're missing, the app runs exactly as today with no
  sign-in offered. Alternatives ruled out: making the settings required
  (tests and a fresh checkout would then need a Supabase account to run),
  and committing them to the repo. *Superseded in part by the Pass 108
  entry below: two projects, and the live site gets its settings only at
  go-live (Pass 114), not as soon as they exist.*
- **Design H — new records get ids with a random part (Pass 107);
  existing ids are never rewritten.** Alternatives ruled out: keeping
  timestamp-only ids, which two devices could both generate
  ([SOW §2](SOW-Accounts-and-Sync.md#2-current-state--whats-actually-in-the-codebase-today));
  and rewriting existing ids to the new format, since everything already
  saved, and every backup already exported, refers to the current ones.
- **Design I — sign-in lives in an Account panel on the Settings landing
  page and as a link on the welcome screen.** A new device has no sidebar
  until a piece exists, so Settings alone can't be reached there.
  Alternatives ruled out: sign-in reachable only from inside the app
  (unreachable on a new device, which is exactly where restoring an
  account matters), and a sign-in screen in front of the app (which
  Decided 3 rules out).
- **Design J — the first upload from a device always asks first** ("Back
  up the N pieces on this device to name@example.com?"), so one browser's
  pieces never land in the wrong account by surprise. Alternative ruled
  out: uploading automatically as soon as someone signs in.
- **Pass 108 — two Supabase projects, and the live site connected only at
  go-live (decided by the user, 2026-09-29).** A **test** project
  (`measureone-test`) serves Vercel's Preview environment and local
  development; a separate **production** project is created and given to
  Vercel's Production environment in a new Pass 114 (go-live), after Phase 1
  is done. Until then the live site has no backend settings at all. Why:
  testing never touches the account copy of anyone's real data, and
  accounts reach the live site in one deliberate step instead of the moment
  sign-in code is merged, so each pass can be merged as it's finished.
  Alternative ruled out: one project for everything, connected to the live
  site as well (Design G as first written) — simpler and one free project
  instead of two, but testing would share the database holding real data.
  Cost accepted: Supabase's Free plan allows 2 active projects, so test plus
  production uses both. See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#setup-test-project).
- **Pass 108 — signed-in accounts get only read, add and change; nobody can
  delete a row.** The migration narrows Supabase's default table
  permissions (every privilege, delete and truncate included) to select,
  insert and update for signed-in accounts and nothing for signed-out
  visitors, then row-level security narrows those to the account's own
  rows. There's no delete policy either. Why: pieces are deleted by marking
  them (Design D), so no app code ever needs a real delete; without the
  permission, an accidental delete in a later pass fails with an error
  instead of silently affecting nothing. Rows disappear only when their
  account is deleted, by cascade. Alternatives ruled out: keeping the
  default permissions and relying on the missing delete policy alone
  (would block deletes too, but quietly), and a delete policy for a row's
  own owner (would break Design D).
- **The production project stays on Supabase's Free plan (decided by the
  user, 2026-09-29, for Pass 114).** Consequences accepted: a project idle
  for a week pauses (the account copy stops updating until it's restored
  from the dashboard; practice itself carries on, since the app works from
  this browser's copy first), and there are no automatic backups (the
  account copy is one copy among this browser's copy and exported files,
  and nothing would restore it if Supabase lost the database). Alternative
  ruled out for now: the paid Pro plan (no pausing, daily backups kept 7
  days, from $25 a month as read on supabase.com/pricing on 2026-10-10).
  **Revisited 2026-10-10:** the owner pointed out that the missing backups
  undercut the point of accounts; see Open questions.
  See [Accounts-and-Backend.md](Accounts-and-Backend.md#free-plan-consequences).
- **Design K — the account code is downloaded only when it's needed
  (decided by the user, 2026-09-29, for Pass 109).** The Supabase library
  (about 59 KB compressed, measured in Pass 108, on top of the app's 139
  KB) loads only when someone opens the Account panel to sign in, or on a
  device that already has a signed-in session, so a signed-out visitor
  downloads exactly what they do today, which keeps Decided 3 literally
  true. Alternative ruled out: including it in every visitor's download.
  That's simpler, but it's about 42% more for everyone, including people who
  never sign in. On wifi that's unnoticeable, but on a slow phone
  connection it's maybe half a second on the first open after an update.
  Cost accepted: a little more code in Pass 109, and a short pause the first
  time someone opens sign-in. See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#design).
- **No in-app "delete my account" in Phase 1; deletions done by hand from
  the dashboard (decided by the user, 2026-09-29).** Found in Pass 108:
  the app's public key can't delete a sign-in account, not even the
  caller's own. That takes Supabase's admin powers, which never go in the
  app, the repo or Vercel (Design F), so an in-app delete needs code
  running inside Supabase. For Phase 1's handful of invited people, anyone
  who wants their account gone asks, and the owner deletes it in the
  dashboard; their rows go with it by cascade (checked in Pass 108). Pass
  113 keeps change email or password and sign out. **Before Phase 3's open
  sign-up**, an in-app delete, probably a "delete my account" database
  function in a new migration file, which only ever deletes the caller's
  own account and has nothing to deploy separately (the user's likely
  choice). Alternatives: a Supabase Edge Function holding the secret key
  inside Supabase (Supabase's usual pattern, but more moving parts and a
  separate deploy step), and building the function in Phase 1 now (more
  work before it's needed by anyone). Either way it's a small, deliberate
  exception to "no server code of our own". **Superseded by Pass 130 (2026-11-06):** the in-app delete this entry
  deferred is built, as a database function (the likely choice named here); see the Pass 130 entry.
- **The database keeps the revision count, not the app (decided by the
  user, 2026-09-29, for Pass 110).** Design C's overwrite protection
  depends on every save raising the row's revision by exactly one. A
  database rule (a trigger, in a new migration file) now does that and sets
  updated-at on every change; the app only states the revision it expects
  ("save only if still at 5"). Why: the safety check lives in the database,
  like the security rules, so a later app bug can't quietly weaken it.
  Alternative ruled out: the app sending the next revision number itself
  (works, but a wrong number would silently undermine "never overwrite
  silently"). See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#design).
- **Pass 111 — a deletion is sent to the account only if this session saw the
  piece leave `pieces` (confirmed by the user, 2026-10-03).** The automatic
  backup marks a piece deleted in the account when it disappears from the
  device, but "in the device record and not in `pieces`" is not proof of a
  deletion: a failed or partial load looks the same, and would mark the
  account's copy of everything deleted. So a deletion counts only if this
  session watched the piece go (`noteLocalDeletions`, the `deletedHere` flag
  in the record). Alternative ruled out: inferring deletions from absence
  (simpler, and wrong exactly when something has already gone wrong). See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#keeping-the-backup-current-pass-111).
- **Pass 111 — a false hold and the one-line status were left for Pass 112 on
  purpose (decided by the user, 2026-10-03).** Nobody but the owner could
  reach accounts before go-live, so a mistaken "changed on another device"
  hold (an upload lands, its confirmation is lost, more is logged) and a status
  line that shows one message at a time stayed as they were. **Both were fixed
  in Pass 115** (see the Pass 115 entry below and Open questions).
- **Pass 112 — "Get changes" takes the account's copy without asking only when
  nothing here was waiting AND the account's revision moved, never by a clock
  (confirmed by the user, 2026-10-03).** Anything changed on both sides gets
  the picker, even where the file-import path would have settled it by
  last-changed time: two devices' clocks can disagree, and a wrong guess would
  replace work that was never uploaded. Alternative ruled out: reusing the
  import path's last-changed rule (simpler, but loses work when clocks
  differ). A test that lets the rule apply with a change waiting fails eight
  tests. **Superseded in part on 2026-10-15** (the owner chose "most recent wins,
  item by item", and automatic updates; see "When two copies disagree" under
  Pass 118 below). The rule stays as built, and its tests stay, until Pass 120
  replaces it on purpose. See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#restore-get-changes-and-settle-pass-112).
- **Pass 112 — a piece from the account keeps the account's created date
  (confirmed by the user, 2026-10-03).** A restore then matches the account
  exactly and nothing goes back up; a piece that differs only by created date
  (what a file import leaves behind, since import re-stamps it) counts as the
  same. File import is unchanged. Alternative ruled out: re-stamping on
  restore too (every restored piece would read as changed and upload again).
- **Pass 112 — restoring onto an empty device counts as that device's first,
  checked backup (decided by the user, 2026-10-03; an exception to Design J's
  question).** Everything on the device just came from that account, so
  asking "back up this device?" first would be a question with one answer;
  what's changed there uploads by itself. A device that already holds pieces
  is not marked: the question still comes first.
- **Pass 112 — three choices confirmed after the owner's own checks
  (2026-10-05, "yes to all 3").** The "changed on another device" mark clears
  when the merge is done, not when the merged result has uploaded (the card
  said the latter; waiting would leave the mark on a piece with nothing to
  upload). The account's spare row of a combined piece is marked deleted only
  after this device has made its first backup (until then the combined piece
  can't go up to replace it). A piece here that the account marks deleted is
  never a combine target (otherwise the surviving copy would be combined into
  the stale one and marked deleted too). The spare row is only ever marked
  deleted, never erased (Design D).
- **Pass 113 — "Sign out of all devices" reports honestly and asks in the page,
  and "Require current password when updating" stays off.** The installed
  library removes this device's sign-in even when it couldn't tell the
  service, so after a lost connection other devices were never signed out;
  the handler reads back whether this device is still signed in and says which
  of three things happened (done; signed out here only; nothing changed).
  Other devices keep working until their access token's hour is up.
  Alternative ruled out: treating a lost connection as success, as the
  ordinary sign-out does. The question is asked in the panel, never a
  pop-up (the Pass 110 lesson). With "Require current password" on, Change
  password would need a current-password field the app doesn't have, so it
  stays off, as does "Secure password change" (when on, a sign-in older than
  24 hours is sent to sign in again; Supabase's emailed-code route was not
  used, since it needs an email every time and the built-in sender allows
  only a couple an hour). See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#account-settings-pass-113).
- **Pass 113 — the email-change "replace the account" steps were left
  unrehearsed (the user, before the merge on 2026-10-06: document it as
  something to test later, then merge).** See Open questions.
- **Pass 114 — the account Site URL and redirect list name the address where
  the owner's pieces live, not the shorter one (decided by the user,
  2026-10-10, by setting it).** The live site is served at three addresses
  (`measureone.vercel.app`, `measureone-git-main-measure-one.vercel.app`,
  `measureone-measure-one.vercel.app`) that show the same build, but the
  browser keeps pieces per address, so each is its own copy, and the owner's
  real pieces are at the branch address (found 2026-10-08, when the shorter
  address opened empty). An invitation always opens the Site URL, so it has
  to be the address where the pieces are; the redirect list holds only that
  address (a reset link asked for from another address falls back to the Site
  URL). Alternatives ruled out: the shorter address (cleaner, but empty: the
  pieces would first have to be moved there with an export and an import, and
  the owner's habit changed) and both addresses on the redirect list (the
  card said the live address only, and the fallback already lands on the
  right one). Cost accepted: the branch address is long and tied to Vercel's
  naming; moving to a domain later is one setting plus a Restore (the app has
  no address built in). See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#setup-production-project).
  **Superseded by Pass 128 (2026-11-01):** the owner bought `measureone.app` and the setting was changed
  as predicted here: the Site URL is now `https://measureone.app` and this address stays on the redirect
  list. Kept as the record of why it was the Site URL until then. See "Pass 128" below.
- **Pass 114 — the security checks are a script, run against the test project
  and then production, with the key and passwords typed hidden (2026-10-10).**
  Pass 108's 27 checks were run by hand once and never saved, so go-live could
  only have repeated them from a description. `scripts/check-rls.mjs` (37
  checks: those, plus the revision rule and the two sign-in settings) can be
  re-run after any migration or sign-in setting change; it refuses a secret
  key and any account that already holds data, and passes a "must be refused"
  check only on a real permission error. 37 of 37 on both projects on
  2026-10-10. Alternatives ruled out: repeating the checks by hand (not
  repeatable, no record) and a test inside `npm test` (it needs a real project
  and accounts and must never run on every build). The key prompt is hidden
  because the dashboard shows the secret key beside the public one.
- **Pass 114 — production's sign-in settings match the test project's
  (2026-10-10).** "Require current password when updating" and "Secure
  password change" are off (see Pass 113 above), minimum length 6, sign-ups
  and anonymous sign-ins off. Invitation and reset links last one hour (the
  project's default, 3600 seconds), so an invitation is sent only when its
  person can open it at once. **Superseded by Pass 129 (2026-11-06):** production's links now last
  86400 seconds (24 hours). Kept as the record of why they were an hour until then.
- **Pass 114 — the docs were written before the merge, with a small
  follow-up after (proposed by Claude, 2026-10-10; the owner asked for the
  docs update before merging).** Merging is the moment accounts turn on, so
  the docs for a live state belong in the same merge; what is only known
  afterwards (the owner's first account, backup and phone restore, and the
  go-live date if it isn't the merge day) goes in a docs-only follow-up.
  Alternative ruled out: docs after the merge (the live state would be
  undocumented for a stretch, and a cold start in between would read a wrong
  "no backend" picture).
- **Pass 114 — the way back is "delete the two Production settings, then
  redeploy", not a code revert (2026-10-10).** The merge of Pass 114 contains
  no app code: the account code has been on `main` since Pass 113 and appears
  on a site only while the two settings were present when it was built, so a
  revert would not turn accounts off. A faster Instant Rollback to the
  deployment of `8636cfa` exists but must be followed by deleting the settings,
  and whether it moves the owner's branch address was never tested. See
  [DEPLOYMENT.md](../DEPLOYMENT.md#rolling-back).

- **The account copy is backed up daily by a free GitHub job into a private repository (decided by the user, 2026-10-12).**
  Why: the Free plan keeps no backups, which the owner rightly said undercuts the
  point of accounts, and the owner can't justify paying until the app earns money.
  The job (`Chopinbby/measureone-backups`, see
  [Accounts-and-Backend.md](Accounts-and-Backend.md#backups-of-the-account-copy-2026-10-12))
  saves a dated full copy of the app's tables plus one importable file per person.
  Alternatives ruled out: **Supabase Pro** (from $25 a month: daily backups kept 7
  days, never pauses; nothing to maintain, but a recurring cost and only 7 days of
  history; deferred until the app earns, and the natural upgrade once real people
  depend on it); **exported files only** (free but manual; stays as the independent
  extra layer); a **dump run on the owner's Mac** (needs the Mac awake and a tool
  installed); **switching platform** (none of the free ones checked on 2026-10-11
  combine long free history with sign-in and per-person security; Cloudflare D1
  keeps 30 days of restore points free but is a bare database; a rebuild). Why this
  shape: the whole-database dump is the only way that also covers other people when
  they get accounts (a script that signs in as the owner would see only the
  owner's data and needs a stored login), and it is Supabase's own documented recipe.
  Costs accepted: the database password sits in a GitHub secret (full access to the
  database; resettable at no cost to the app), GitHub becomes another place that holds
  the data (private repository, two-factor on), restoring a whole project is harder
  than pressing Import (rehearsed, and the importable file covers the common case),
  and the free GitHub allowance is used (about a minute a day). Safeguards: only the
  app's two tables are saved (never sign-in tables, with a guard), the run fails if
  row counts go down, a second check fails if the newest backup is over 36 hours old
  (suggested and accepted the same day: GitHub only emails about failed runs, and a
  day its timer skips fails nothing), and the tests and a restore fire drill live in
  the backups repository.

- **Pass 115 — "same" and "changed" made trustworthy before devices sync by
  themselves (built 2026-10-13, on `main` 2026-10-14).** The mechanics are in
  [Accounts-and-Backend.md](Accounts-and-Backend.md#same-and-changed-you-can-trust-pass-115);
  these are the calls and what they cost. **Decisions.md had no entry for this pass
  when it shipped; this one was written in the 2026-10-15 wrap-up from the code, the
  pass's own docs and its commit.**
  1. **The false hold is closed by remembering what each attempt sent.** Built as
     Pass 111's notes proposed: before an upload the device records the fingerprint of
     what it is about to send (`sent`, the last 5, cleared when the account confirms a
     revision); a refused row that equals the current copy, or any of those, is this
     device's own earlier upload and its revision is adopted. A row matching none is
     held, as before. **A call beyond the card:** after adopting an earlier send, that
     one item is tried once more at once, because `App.jsx` doesn't reschedule a run
     that ended without a failure. **Hand-picked:** keeping 5 sends.
  2. **Sessions are compared by content, key order ignored (`mergeSessionArrays`).**
     This also changes file import: two sessions identical except for key order used
     to both be kept and are now one. Accepted, since a backup this app wrote has one
     key order. The workaround `withComparableSessions` is deleted.
  3. **The technique library's last-changed time (`updatedAt`) is not a change; today's
     list and the walk position still are.** Nothing reads `updatedAt` to decide which
     side is newer (grepped), so leaving it out of the comparison loses nothing.
     `dayList` and `walkPosition` stay in on purpose: how they merge was left to Pass
     118. **Cost, accepted:** the library's fingerprint changed once, so every device
     uploaded its library once after the deploy; with two devices open that can
     collide and hold one of them
     ([Pass 118 open item 9](#open-questions)).
  4. **The Account status line shows the held message and the normal line together**
     ("not answering" still replaces both), so a held item no longer hides "N changes
     waiting" or when it last backed up.

- **Pass 116 — the app notices that another device changed something, and applies
  nothing (built 2026-10-13, on `main` 2026-10-15).** The mechanics are in
  [Accounts-and-Backend.md](Accounts-and-Backend.md#noticing-that-another-device-changed-something-pass-116).
  **Written in the 2026-10-15 wrap-up from the code and the pass's own docs; none
  was logged here when it shipped.**
  1. **The check reads only ids and revisions, never the `data` column.** It repeats
     every few minutes while the page is open, so it has to stay a few hundred bytes
     however big the pieces are. A test asserts the recorded selects.
  2. **It is revision-only, and a device's own upload is never "newer".** That rests on
     one fact: the record takes the revision when the account confirms an upload. So a
     result is not believed if an upload, a backup or "Get changes" ran while it was
     reading (`checkRowsUsable`); the next trigger tries again.
  3. **When it runs is one rule in the library (`createAccountChecker`), not in
     `App.jsx`:** at startup 4 seconds after sign-in is known, on focus or when the page
     becomes visible at most once a minute, on the browser's online event, every 5
     minutes while visible, never while hidden, never two at once, and only when signed
     in with the first backup checked. **Hand-picked:** those timings, listed in
     [Research.md](Research.md#account-sync-timings).
  4. **A failed check is not an error.** It shares the uploads' failure count (two in
     a row show "isn't answering") and a good one resets it; it shows no message of
     its own.
  5. **The only surface is one added line in the Account panel** ("Changes from another
     device: 3 pieces. Press Get changes."): no banner, no sidebar mark, and "Get
     changes" is still the only way a change arrives. The last read is kept and re-sorted
     against the device record, so the line goes away by itself.
  **Found, not fixed (owners in brackets):** (a) a lost confirmation can make the line
  say "1 piece" for up to a retry gap; it corrects itself. (b) The technique library
  will often read "newer" while two devices are in use, because each rebuilds today's
  list on its own, the per-device-parts problem (Pass 120). (c) A piece declined in "Get
  changes" is noticed again on every check (the remembered "no", now Pass 122b). **Resolved in
  Pass 122b:** a piece left unticked is remembered and no longer counted. (d) ~~A piece
  deleted here and changed elsewhere isn't reported (Pass 122).~~ **Resolved in Pass 122:** the
  deletion is retried at the newer revision and goes through. (e) The light read pages
  by offset, so a row inserted between two pages can be missed or repeated for one
  check; the next check corrects it.

- **Pass 117 — merging by part, the engine only (2026-10-13).** `lib/pieceMerge.js`
  (new) plus `parts` in the device record; nothing in the app uses it yet. The
  design is [Algorithms.md](Algorithms.md#merging-by-part-pass-117); the record
  side is [Accounts-and-Backend.md](Accounts-and-Backend.md#merging-by-part-pass-117).
  Calls made while building it, each one a place the card left room or was
  contradicted by what the code does, **for the user to confirm (call 1 was replaced at
  her request on 2026-10-14; she confirmed calls 2 to 5 as built on 2026-10-15)**:
  1. **The reschedule marker is not a merge rule: the scheduler was fixed instead
     (first built as a group conflict, then replaced at the user's request).** The
     card's required test ("A reschedules, B logs a chunk A's marker lists") showed
     that merging the marker with B's session leaves a chunk both listed and done, and
     the scheduler read the day it is re-placed on as behind for good. The card's own
     fallback, the marker and progress entries as one group, was built first; it made
     a fresh reschedule plus ANY logging on the other device a question. Asked to fix
     the gap properly, I found it **cannot happen on one device** (the app logs a chunk
     only on its own day's card, and a marker lists only untouched chunks; an earlier
     note here said it reproduced without a merge, but that was with hand-built data).
     `classifyDayCompletion` (`lib/scheduling.js`) now reads a chunk done **earlier**
     than the remainder day it is placed on as not owed on that day, and the group rule
     is gone: the merge keeps A's marker and B's session and asks nothing. Details and
     the narrow scope: [Algorithms.md](Algorithms.md#a-chunk-done-earlier-than-the-remainder-day-its-placed-on-pass-117).
     **Left as is, for the user to know:** the merged day still lists the chunk
     (unchecked) even though it is done; a chunk done LATER than its placement still
     reads behind (the Pass 45 strictness, unchanged). **Rejected:** dropping the chunk
     from the marker at merge time (it moves every other chunk the marker places, under
     logs already made against the old days).
  2. **The structure rule only fires where the two sides' structure values differ.**
     The card says "either side changed any of the four fields AND the other side changed
     progress". Two devices that made the identical split both "changed" structure and
     both changed progress (the new half's entry), which by the card's words would be a
     whole-piece conflict between two copies that agree. Applied as written it can't be
     "agreement, no conflict". Where the values are equal the grid is the same, so their
     entries mean the same chunks.
  3. **`lastLoggedAt` is recomputed from the merged sessions, not "the later of the
     two".** Every load recomputes it, the app's undo doesn't, and a kept chunk entry
     can drop the session that holds the later date; "the later of the two" then fails
     the card's own invariant 4 (shown by breaking it on purpose). It equals the later
     of the two whenever the merged piece holds that session.
  4. **In minutes mode `daysToLearn` is derived, never a conflict** (larger of the two
     when both changed it, then reconciled). The card lists every top-level field as a
     part; for this one field both sides can honestly disagree because it is
     recomputed from other fields on every load.
  5. **A restored or adopted entry has `parts` only when this device holds the version
     the account does.** An adopted row that is just an earlier version of this
     device's own piece has none until the next confirmed upload; a piece with changes
     waiting that was recorded before this pass has none until its next upload, and
     asks.
  **The simulation's conflict rate is not a usage rate.** It deliberately piles edits
  up (1 to 4 per device per round, over 8 to 12 chunks, and every kind of edit given a
  real share), so the same chunk gets logged on both sides far more often than a
  person would. Seeds 1 to 300, every kind of edit: 3,578 syncs, of which 1,831 had
  nothing to bring in, 810 merged cleanly, 347 had part conflicts (holding 461
  single-part conflicts, 236 of them one chunk logged on both sides) and 590 were
  whole-piece conflicts: 26.2 per cent of all syncs, 53.6 per cent of the 1,747 that
  had changes from both sides. Seeds 1 to 100, everyday mix (mostly sessions): 1,182
  syncs, 23.2 per cent, 45.4 per cent of the 603 with changes from both sides; 316 of
  its 329 single-part conflicts are one chunk logged on both sides.
  On the owner's real export, one session added to a different chunk on each side
  merges with no conflict for all 25 pieces.

- **Pass 118 — the technique library across devices, the engine only (2026-10-13).**
  `lib/techniqueMerge.js` (new) plus `parts` in the technique entry of the device
  record; nothing in the app uses it yet. The design is
  [Algorithms.md](Algorithms.md#merging-the-technique-library-by-part-pass-118); the
  record side is
  [Accounts-and-Backend.md](Accounts-and-Backend.md#the-technique-library-by-part-pass-118);
  what a person will see is
  [Technique-Practice.md](Technique-Practice.md#on-more-than-one-device-pass-118).
  The card proposed six rules and asked for each to be confirmed. Where the code or
  the simulation contradicted or sharpened a rule, the call is listed below, and **the
  user answered each on 2026-10-15**: confirmed as built: 1, 2, 3, 6 (a task one side took
  off), 7 and 8, and the two-day walk left as it is; **changed at the user's request:**
  4 (a same-day tempo tie goes to the one logged LATER, by an exact time saved with each
  tempo, "Exact now") and 6 (an undo against a redo goes to whichever device's library
  changed most recently). 9 records what "Exact now" cost.
  1. **Scales and custom methods are never removed by a merge; added on either side is
     added; switching a scale off is a setting. As proposed.** Two scales added apart
     for the same key stay **two**, because ids are what identify a scale (the backup
     merge matches by content; this does not). Not combined: it would have to choose
     which id survives, and today's list and "methods last used" are keyed by id.
  2. **Parts are finer than "one fingerprint per scale".** The device record keeps only
     labels, so with one label per scale, "a star here, a tempo there, on the same
     scale" cannot be told from "the same thing changed on both" and would need the
     other side's values to decide (they are not kept). So a scale is its settings
     (`starred`, `rotation`, `octaves`, `hands`), its tempo check, its last practiced
     date, **each practiced date on its own**, and **each method's last-used date on its
     own**; a method is its star and its switch. A part holding its default is left out.
     Cost: 260 parts, 14.5 KB for the owner's 48 scales.
  3. **Item settings: the card's rule, narrowed by what can actually conflict.** A yes/no
     part (starred, switched off) cannot be changed to two different values, so it never
     conflicts. Octaves, hands and the two settings do: the account's value is kept and
     a notice says "Your other device's change to D major was kept." (one notice per
     scale, however many of its settings differ). **The check octaves are not an
     ordinary setting here**: they are part of the tempo check (`check:<id>`), because a
     tempo only means something over the octaves it was measured over, which is what
     `mergeImportedTechnique` already did. Changed on one side only they travel; changed
     on both, the tempo rules below decide, and two different check octaves on the same
     date with the same tempo give the same notice as a setting.
  4. **Tempos, last checked: `mergeImportedTechnique`'s rules, then the later logged.**
     The newer check wins, an empty tempo never replaces a real one (a "start fresh" keeps
     its date), and a "start fresh" on one side only **does** travel (nothing changed on
     the other). **Not in the card, so a call (answered 2026-10-15):** on the same check
     date a real tempo beats an empty one, and of two different real tempos **the one
     logged later is kept, by the exact time saved with it** (call 9). I first built "the
     account's wins" (`mergeImportedTechnique` keeps "what's here" on a tie, which would
     let two devices keep their own forever); the user asked for the most recent instead.
     A tempo with a time beats one saved before times existed; where neither has a time,
     the account's. Only the device whose tempo was dropped sees the notice ("Your other
     device's tempo for C major was kept."), so the later-logging device sees nothing.
  5. **Practiced dates: each date is a part, not "dates unioned".** A union can't tell "the
     other device added this date" from "this device undid it", so an undo on one side
     would be undone by a union. Per date: added on either side is kept, undone on one
     side only is gone. The last practiced date is the later of the two; **the date each
     method was last used on a scale is a part of its own, the later date winning when
     both sides changed it.** (First built as one list per scale, folded to the later date
     per method when both changed it, on the grounds that a part per method is 13 times
     every scale. The wide simulation, seed 2446, showed the cost: two devices that each
     undid a different use of one scale folded back into exactly the base, and merging the
     result again flipped it, so "merging twice gives the same result" failed. A part per
     method fixes it and costs 1.8 KB for the owner's library.)
  6. **Today's list.** Same date: each task is a part (a task's done state with its tempo
     and undo note; its methods and tier). **Done changed on one side only: that side's.
     Done on both: done, with the details of the side that logged a tempo, of two tempos
     the side the scale's own tempo came from (so the task and the scale agree; first
     built as "the account's", which let them disagree, seed 106). Undone on one side and
     redone differently on the other (answered 2026-10-15): whichever device's library
     changed most recently decides** (`updatedAt`; a tie keeps the completion), and
     **when the undo wins, the tempo that completion logged goes back with it** (the scale
     takes the undone side's tempo check whole; its dates, methods and walk step already go
     back by the ordinary one-sided rules). This is an approximation and says so: the app
     doesn't record when an undo was made, so a device that undid something and then changed
     something else counts as having changed later. First built as "done wins" (a
     completion survives unless undone on one side ONLY); the user chose recency. **A task
     on one list only: the card said "kept". Built: kept if the base
     never had it or if it changed there; taken off if the other side took it off and this
     side left it alone.** Kept-always made a task one device had removed (by switching
     its scale off) come back on every later merge: the simulation showed "merge the
     result again" changing the result and two devices never settling. Different dates:
     the later date's list wins whole. **Two lists built apart on the same day add up to
     more than `scalesPerDay`** (every task kept; trimming is not done, see open
     questions). **Added, not in the card:** a done task puts its scale's day, last
     practiced date and last-used methods back if the merge left them out (an undo on one
     side meeting a redo on the other leaves them out otherwise; it only ever adds).
     **Tried and removed:** dropping an unfinished task of a scale that is switched off
     (the app's own undo of a done task of such a scale leaves exactly that state, and the
     rule made "this device changed nothing" no longer give the account's library).
  7. **The walk: the card's repair, rebuilt on each done task's own step note.** The card
     said: if a task in the key of the day is done on either side and the merged position
     hasn't advanced, advance once with the engine's own advance. Two parts of that stand:
     **the engine's own advance is reused, not copied** (`lib/technique.js` exposes
     `nextWalkPosition` and `walkStepPast`; `completeTask` uses the same one; a 200-library
     test pins them together), and the walk is merged like any part and then repaired.
     **The condition changed.** "A done task in the key of the day" also describes an
     ordinary state (a scale in the next key done out of turn, then the walk steps onto its
     key), so it would step the walk wrongly there. A first version using every done task's
     step note (not only the other side's) was run through the simulation and **stepped the
     walk on a library where both devices already agreed** (seed 51: two keys, a day's steps
     going round in a circle). Built: a step is only taken when it came from the **other**
     side than the walk's own value, still stands where it began, and then once per such
     task. Two devices that did the day's task agree on one step; "advance once per side"
     breaks it (see the re-breaks). **Left, knowingly:** two devices that each did a task for
     a *different day* before syncing both step `p -> p + 1`, which is agreement, so the
     walk steps once for two days (it revisits a key; it does not skip one).
  8. **No recorded "before" asks, and the caller falls back to `mergeImportedTechnique`.**
     The engine answers `status: "ask"`, `reason: "no-base"`; it does not call the backup
     merge itself.
  9. **"Exact now": each tempo saves the time it was logged (the user's choice,
     2026-10-15, over "approximate now", which compared the two libraries' last-changed
     stamps, and over "account's").** A new scale field, `lastCheckedAt` (ms since 1970,
     empty for a tempo saved before this), set by `completeTask(..., now)` (the caller
     passes the time; that file has no clock; `App.jsx`'s handler passes `Date.now()`),
     carried in the undo snapshot, and part of the `check` part. **This took the pass
     outside the card's list of files, on the user's say-so:** `lib/storage.js` (the item
     and undo normalizers, and one line in `mergeImportedTechnique` so the time moves with
     the tempo it belongs to, which is not a change to how backups merge), `lib/technique.js`
     and `App.jsx` (one argument). Costs, told to the user before they chose: every saved
     library reads as changed once (each device uploads its library once after this ships,
     like Pass 115's `updatedAt` change), and a device still running the previous build
     drops the field when it loads. **Why an exact time and not the library's `updatedAt`
     (which is still what undo-against-redo uses):** `updatedAt` is when the device last
     changed ANYTHING, so a device that logged an earlier tempo and then starred a scale
     looks more recent than one that logged a later tempo.
  **What the simulation caught while this was built** (seeds in brackets): the walk repair
  above [51]; a task one side took off coming back on a re-merge [34]; dropped unfinished
  tasks of switched-off scales breaking "unchanged here means exactly the account's
  library" [169]; and last-used methods kept as one list per scale folding two sides'
  undos back into the base, so a second merge flipped the result [2446, found only by the
  sweep past seed 300]. All four are fixed and pinned.
  **Re-breaks, on purpose, each reverted:** (e) "ignore which device changed last, a
  completion always survives an undo": 3 tests fail, among them the undo-against-redo unit
  test and both simulations; (d) "ignore the exact time, a same-day tempo tie goes to the
  account's": 5 tests fail, among them the two tempo unit tests and both simulations;
  (c) "a use undone on one side comes back" (the
  union of the two sides' last-used methods): 5 tests fail, among them the new unit test
  for seed 2446 and both simulations; (a) "union completions even when one side
  undid" (a task is done if either side has it done): 5 tests fail, among them the
  undo-travels unit test and both simulations (seed 1, round 4: "s6 done"); (b) "step the
  walk once for each side that completed a task instead of once for the day": 12 tests
  fail, among them the unit test "both devices did the day's task: the walk steps once,
  not twice", and, with the idempotence and "unchanged here" checks removed from a scratch
  copy of the simulation, the simulation's own walk invariant ("the walk is reachable by
  taking each step at most once", seed 1, round 0).
  **Two mistakes of the simulation's own, found by running it past seed 300 (not engine
  bugs, both fixed in the test):** the walk invariant first said "no further on than the
  furthest side", and seed 694 showed the merge correctly chaining one device's step
  (8 to 9) onto the other's (9 to 12) to stand at 12, past both devices' own walks; seed
  1060 showed the same chaining starting from a device's own walk rather than the base.
  The invariant now says "a side's own, or reached by taking each done task's step note at
  most once", which still fails the once-per-side break.
  **The simulation** (final rules, after the 2026-10-15 changes). Seeds 1 to 300, every
  kind of edit given a real share: 4,836 syncs, 1,113 with nothing to bring in (this
  device's library came back untouched), 1,461 identical, 2,262 merged, with 60 notices
  in all; lists merged: same date 1,939, this side's later 295, the account's later 28;
  2,765 done tasks kept, 202 undos that travelled, 1,379 tasks done on both sides, 99
  syncs where both devices had stepped the walk, 11 walk repairs, 15 practice repairs;
  **300 of 300 runs ended with both devices and the account holding one library.** Seeds
  1 to 100, everyday mix (mostly check-offs and tempos): 1,594 syncs (362 with nothing to
  bring in, 485 identical, 747 merged with 26 notices), 1,305 done tasks kept, 22 undos
  that travelled, 900 tasks done on both sides, 113 walks both devices stepped, 9 walk
  repairs, 10 practice repairs; 100 of 100 converged. **The notice count is not a usage
  rate:** the simulation piles up to 4 edits per device per round on 4 to 11 scales.
  **A wider sweep, once, not committed** (the test file with the run count raised to
  6,000, run on the final rules): seeds 1 to 6000, 96,091 syncs (21,763 with nothing to
  bring in, 29,133 identical, 45,195 merged with 827 notices), 50,523 done tasks kept,
  3,998 undos that travelled, 24,845 tasks done on both sides, 2,018 syncs where both
  devices had stepped the walk, 181 walk repairs, 352 practice repairs: every invariant
  held after every merge and **6,000 of 6,000 runs ended with both devices and the
  account on one library**. It takes about five minutes. An earlier 6,000-run sweep (before
  the 2026-10-15 changes) is what found the last-used-methods bug at seed 2446; the
  committed 300 and 100 did not.
  **On the owner's real export** (48 scales; counts only): one scale starred on one side
  and a different one checked off, at a tempo, on the other: merged with no notice, all 48
  scales kept, starred 0 to 1, tempos 10 to 11, practiced dates 10 to 11, methods last used
  40 to 44, the same library whichever device merges, and a remote equal to the base
  returns this device's library untouched; the walk steps once when both devices did the
  same key-of-the-day task, and an undo travels.
  **Touched beyond the card's list, on the user's say-so (call 9):** `lib/storage.js` (the
  item and undo normalizers, and one line in `mergeImportedTechnique`: `lastCheckedAt`
  moves with the tempo), `lib/technique.js` (`completeTask`'s `now`, the undo snapshot),
  `App.jsx` (one argument, `Date.now()`), and their tests. **Not touched, as the card
  required:** how backups merge the library (apart from that one line) and everything
  that calls it (backups, restore, "Get changes"), and the rest of `App.jsx`.

- **When two copies disagree, the most recent change wins, item by item, and other
  devices' changes are applied automatically (decided by the owner, 2026-10-15).**
  **Status at the 2026-10-26 wrap-up: partly built; the text below is the decision as
  made and its forecasts, kept as written.** What was built from it: other devices'
  changes arrive by themselves, behind a switch that is off by default (Pass 120); but
  Pass 120 **holds** a conflicting part and Pass 121 **asks** about it, so "the most recent
  change wins" is **not** the rule for a conflicting piece part, and the engines' own
  conflict rule did not change (the piece engine still keeps this device's value and lists
  both; the technique engine still keeps the account's, with a notice). The rule IS built in
  two places: a whole-piece deletion wins (Pass 122, open item (iii) below, the owner's
  2026-10-23 answer) and a piece's place in the list is settled by the more recent reorder
  (Pass 122b, 2026-10-25, a dated note rather than a clock on a part; this is the answer to
  open item (ii) for that one part). Items (i) and (iv) are still open.
  **2026-10-28: the rest of the rule is scoped as Pass 126** (a new card, ahead of Pass 124's
  flip); its first step is the owner's choice of how "most recent" is measured, which is open
  item (ii) for every other part. See "Pass 124 re-scoped" under Accounts and backend.
  As first written this said "Nothing here is built. The code still follows the Pass 112
  rule until Pass 120 replaces it" (true then; Pass 120 replaced it only in part). This
  **supersedes in part** the "never by a clock" Pass 112 entry above and changes what
  Passes 120 and 121 are.
  **What was decided** (two direct questions; both answered with the recommended option):
  1. **"Most recent wins", item by item.** For any single value two devices changed
     differently (a tempo, a setting, a check-off or an undo, a piece field), the most
     recent change wins, with no question. **Practice sessions and scales logged on
     either device are always kept**: they are added together, not chosen between.
     **Rejected: "whole copy"**, where the most recent copy replaces the other entirely.
     It is the simplest and never asks, but practice logged on the other device is lost
     whichever way "recent" is counted: 3 sessions on the laptop at 10:00, 1 on an
     offline phone at 9:30, the phone reconnecting at 11:00. Counted by when it was
     changed, the laptop's copy wins and the phone's session goes; counted by when it
     synced, the phone's copy wins and the laptop's 3 go.
  2. **A device brings in other devices' changes by itself** when the app is opened or
     returned to, with no "Get changes" button. **Rejected:** keeping the button.
  **Why.** The owner's picture is one timeline: what was done on the laptop is simply
  there when the phone is picked up, so the latest action is what was meant, an undo
  included. That holds whenever devices are in sync. The only gap is a device that has
  not yet seen the other's action (offline, asleep, or a page left open, as with her
  phone on 2026-10-15), and in that gap "most recent" is the right guess for a single
  value. **Why "always in sync" can't just be assumed:** it needs both devices online,
  both pages awake and the app listening, and the app is offline-first on purpose, so each
  device keeps its own working copy. Today the app only notices other devices' changes
  (every few minutes and when the window is returned to) and never applies them.
  **What it reverses, said to her before she chose.** On 2026-10-03 she confirmed that
  disagreements are never settled by a clock, because "two devices' clocks can disagree,
  and a wrong guess would replace work that was never uploaded". **Cost accepted:** a
  device with a wrong clock can win a single value by mistake, and a stale page can
  briefly act on old information. She had already accepted a clock-based "most recent"
  for tempos and for an undo against a redo (Pass 118, 2026-10-15).
  **What it changes:**
  - **Pass 120** wires both engines in and applies what they merge automatically when
    the app is opened or returned to. A refused upload is merged item by item and sent
    again instead of being held, so the red "changed on another device" banner and
    Review should rarely appear. This subsumes proposal (a) of Pass 118 open item 9.
  - **The engines' conflict rule changes.** The piece engine reports a part both sides
    changed differently, keeps this device's value and lists both ("never resolved in
    the engine"); it will pick the most recent instead. The technique engine's rule
    that the account's value wins for octaves, hands and settings, with a notice, also
    becomes "the most recent wins".
  - **Pass 121 (the question) mostly goes away.** What is left of it is whatever "most
    recent" can't settle: see the open items below.
  - **Unchanged:** practice sessions, practiced dates and scales are always kept; a
    deletion is marked, never erased (Design D); manual export stays. **Qualified
    2026-10-23:** "always kept" no longer holds for a *whole-piece deletion*, which wins
    over practice on another device (open item (iii) below, Pass 122); Design D still holds.
  **Open, to settle with the owner before or in Pass 120 (not decided):**
  (i) **A piece whose chunk grid was changed on one device while the other logged
  practice against the old grid** (the engine's "travel together" case). Progress is
  keyed by chunk id, so it can't be carried across by id: "most recent wins" would either
  lose the other side's sessions or need them re-homed by measure position, as a
  Settings edit does on one device (`migrateOrphanedProgress`).
  (ii) **How "most recent" is measured for a piece part.** The device record keeps a
  fingerprint per part, not a time. What exists is the piece's `updatedAt`, each
  session's own time and, for the technique library, the library's `updatedAt` and each
  tempo's exact time. Options: the piece's `updatedAt` as the stand-in for any part both
  sides changed, or a time kept per part. **Answered 2026-10-28 (Pass 126 step 1): a time
  kept per setting, with `updatedAt` as the fallback where there is none, for single-value
  settings only;** see "Pass 126 step 1" under Accounts and backend. **Built 2026-10-29, merged 2026-10-31** ("Pass 126 build").
  (iii) ~~**Deletions (Pass 122):** if one device deletes a piece and the other practices
  it later, "the later action wins" means either the piece comes back or the practice is
  lost; it needs her answer.~~ **Answered 2026-10-23, built in Pass 122:** "If a piece is
  deleted on another device, it should be deleted everywhere so the practice should be
  lost." A deletion always wins, before or after the other device's practice, with a 30-day
  way back; see the Pass 122 entry below.
  (iv) **A wrong device clock** is not guarded against; the account's own order of
  arrival could break a near tie. Not designed. **Decided 2026-10-28 (Pass 126 step 1): no
  guard for now**; see the same entry.

- **Pass 119 — every tab of one browser stays in step, and one does the account work
  (2026-10-16 to 2026-10-18).** `lib/tabSync.js` (new), `App.jsx`, and the docs; merged as
  pull request #71. The design and the checks are
  [Accounts-and-Backend.md](Accounts-and-Backend.md#several-tabs-of-one-browser-pass-119).
  The card named the cases and left the rest to the build, so these are the calls made
  that a reader might not expect. **The card's own questions were answered by the build;
  the others below were not put to the owner and are logged for her to overrule.**
  1. **The write-time guard was built, not the cheaper "rely on the event" option** (the
     card said "say which you built and why"). The event alone leaves a gap of a few
     milliseconds, and a tab frozen in the background gets no event at all. The guard is
     the same function as the event handler, so the two can't disagree. A first version
     cost about 4.5 ms per save on a heavy piece (180 KB, 1,600 sessions), so a
     byte-for-byte check of the stored text runs first (0.22 ms).
  2. **A tab's own unsaved delete beats another tab's change, and another tab's delete
     beats this tab's unsaved change.** Neither side's change to a piece that is being
     deleted is worth keeping, and the opposite rule brings back a piece the person just
     deleted, which is the bug the pass fixes.
  3. **In a same-part conflict this tab's value is kept** (the card: "keep this tab's
     copy"). The technique engine keeps the *remote* side's value, so the roles are
     swapped for tabs.
  4. **The same chunk logged in both tabs keeps both tabs' sessions** (`tabSync.js`
     folds them). Pass 117's engine treats one chunk's whole progress entry as one part and
     would keep one side whole, dropping a session. The fold is **for tabs only**: it is
     not in `pieceMerge.js` (not on the card's list) and the account path does not use it.
  5. **A piece in use is not touched by another tab, and its own writes are held while
     storage has moved under it.** Writing would overwrite the other tab; merging would be
     applying. The cost, accepted: changes made to that piece while it is in use
     (provisional attempts, in practice) are not on disk until it is idle.
  6. **The lease:** a heartbeat every 10 s, takeover after 30 s without one, every tab
     looks every 2 s (a takeover is never later than 32 s; it was 5 s and measured at 35 s
     in the browser). Only while signed in. **The buttons a person presses (Back up, Get
     changes, Review) are not gated** (they asked for them), **and two device-record writes
     stay in every tab** (noting a deletion, and the startup parts recording), so a delete
     made in a tab without the lease is not forgotten. Web Locks was ruled out by the card
     (not in Safari 14).
  7. **Import and "Reschedule all" were routed through the guard** (`writePieceDirect`).
     Not on the card's list, but both write a piece straight to storage and a guard they
     bypass is a hole.
  8. **Two flaws were found in a pre-commit review and fixed:** storage that can't be read
     at all was read as "every piece was deleted", and a lease claim could be confirmed
     before its 250 ms wait was over. Each has a test that fails without its fix.
  9. **Checked on the real preview, in Safari, with the test account (2026-10-18):** only
     one window sent uploads and looks; the window that did not hold the lease still heard
     and saved what was logged there; closing the holder let the other window take over
     and upload.

- **Pass 121 — a held piece asks one plain question per conflicting part (2026-10-19 to
  2026-10-21; merged 2026-10-23).** `lib/accountSync.js` (`planSettle`, `buildSettleQuestions`,
  `rereadSettleItem`), `lib/pieceMerge.js` (`planPieceMerge`'s `choices`,
  `unionProgressEntries`), `lib/settleFlow.js` and `components/SettleConflictModal.jsx`
  (new), `App.jsx`, and the docs; merged as pull request #73 (the pass, then a follow-up after
  its own review). **This entry was left out when the pass shipped** (the card's file list
  didn't include this document) and is written here, in Pass 122; the design, the checks and
  the review's twelve findings are in
  [Accounts-and-Backend.md](Accounts-and-Backend.md#settling-a-held-piece-one-question-at-a-time-pass-121).
  The calls a reader might not expect:
  1. **It asks; it does not decide.** The 2026-10-15 "the most recent change wins, item by
     item" decision said Pass 121 "mostly goes away". It did not: the card asked for
     questions, the questions were built, and **"most recent wins" is still not built.** A
     conflicting part is held, and then asked about.
  2. **Which pieces ask:** only a piece held WITH the list of conflicting parts Pass 120
     records. A piece held by a refused upload, a file import and the technique library keep
     the whole-piece picker; a piece the questions can't be built for falls back to it, with a
     note.
  3. **The questions are made again when Review opens**, from the account's copy as it is
     now. The recorded list only decides which pieces are asked about. One conflict is one
     question.
  4. **The words.** "This device" and "your other device" (devices have no names). The two
     sentences were the card's; the hints, the "Recommended" tag and the whole-piece sentence
     were additions. **"Removed" (for what an answer throws away) was confirmed 2026-10-21**
     ("removed is fine").
  5. **"Both devices' sessions"** keeps every session from both sides (counted once, by
     content), unions the days practiced and focus spots' own sessions, and takes the rest of
     the chunk's record from the side whose latest judged session is later (a tie goes to
     this device). **The ladder is not replayed**, and a session one side had undone comes
     back. Deliberately deferred.
  6. **Numbers worked out from the target date follow it** (days mode only). Beyond the card;
     found in the browser, where taking one device's date with the other's days gave a piece
     that didn't add up. The one place a conflict is not its own question.
  7. **The follow-up, agreed 2026-10-21** ("I think a first screen is fine"): a first screen
     when three or more practice records offer "both"; a summary before anything is applied,
     with a red box for what would be removed; the account read again at the last step.
     **If the account can't be read at that moment, nothing is applied** (the plan said to
     carry on with the copy already held; stopping is the safer of the two).
  8. **Settling acts only on what it was asked about** (found in the review): it never
     re-adds a piece deleted in another tab and never combines two pieces by name.
  9. **Still open from it:** (a) *size and schedule travel together* (a resize on one device
     against a difficulty edit on the other still gives a piece whose measure count and
     difficulty list disagree; proposed as its own pass, not approved); (b) a piece held by a
     refusal gets no questions (Pass 122b; **done**); (c) remembered answers ("always keep both"),
     deferred with no owner; (d) `foldConflictedProgress` (`tabSync.js`) and
     `unionProgressEntries` are two implementations of "keep both" (**done in Pass 126**: one); (e) Pass 117's open item 2
     (piece order and date added can conflict; Pass 122b; **done**).

- **Pass 122 — a piece deleted on one device is deleted everywhere, with a way back
  (2026-10-23 to 2026-10-24).** `lib/recentlyDeleted.js` and
  `components/RecentlyDeletedModal.jsx` (new), `lib/accountSync.js`, `App.jsx`,
  `SettingsTab.jsx`, `ImportPiecesModal.jsx`, `DeletePieceModal.jsx`, tests and the docs. The
  design, the checks and the found items are
  [Accounts-and-Backend.md](Accounts-and-Backend.md#a-piece-deleted-on-one-device-is-deleted-everywhere-with-a-way-back-pass-122).
  **The owner's rule, 2026-10-23, answering open item (iii) ("the piece comes back, or the
  practice is lost"):** *"If a piece is deleted on another device, it should be deleted
  everywhere so the practice should be lost."* A deletion always wins, over practice logged on
  another device before or after it. **Two earlier statements are therefore qualified:**
  the 2026-10-15 "practice sessions are always kept" (no longer true for a whole-piece
  deletion), and Passes 112 and 120's "nothing is removed by itself" (no longer true with the
  automatic switch on, for a deletion from the last 30 days). Design D is untouched: a deleted
  piece is only marked, never erased. **Cost, accepted by the rule:** practice a device logged
  and never backed up before a deletion reaches it is lost with the piece (the red banner
  counts the sessions), and with the switch on there is no "remove from just this phone".
  **Her other answers:**
  - **A way back: yes** ("do you want a way back, such as recently deleted for 30 days?"). 30
    days is her number, not a measured one (tracked in [Research.md](Research.md#account-sync-timings)).
  - **Switch off:** "Get changes" still lists a deleted piece with "Delete it here too" and
    nothing is removed by itself. **Automatic removal only for deletions from the last 30
    days**, so anything removed by itself can be restored; older ones are only listed.
  - **Notices:** a red page banner only when practice was lost, otherwise a quiet line in the
    Account panel.
  - **Two passes, not one** (2026-10-24), and then the split, the added files and the combine
    note were approved ("go ahead with the split, the files, and the note"). **122b was built
    afterwards** (the next entry): the remembered "These are different pieces", the
    blank-composer box, never asking about piece order or date added, and questions for a piece
    held by a refused upload.
  **Calls made while building it, for her to overrule:**
  1. **A refused deletion is retried once** against the newer revision (the card; the one
     exception to "a refusal is never retried"). Safe because only `deleted_at` is set: what
     the other device logged stays in the row, so Restore brings it back with that practice.
     A deleted piece can no longer be held.
  2. **A combine's duplicate is told apart by a note, not a same-name check** (the card, and
     she confirmed it): the marked-deleted row carries `mergedInto`. It is the first time the
     app writes anything but a piece's own copy into a deleted row's data. **A combine made
     before this pass has no note** and looks like a deletion (Accounts-and-Backend found item
     3, with a question for her).
  3. **Keep it and Restore go through the ordinary apply step**, not a replace, so a piece
     this device still holds that differs from the account's copy is merged by the Pass 112
     rules rather than overwritten. Not spelled out on the card.
  4. **A piece held as "changed on another device" is removed too** when the deletion is why
     its upload was refused: the hold goes with it.
  5. **The banner and the Account panel offer "Keep it" on a combine's duplicate** because
     they are built from the light look, which never reads data; it answers that it can't be
     kept and changes nothing. A limitation, not a choice (found item 2).
  6. **The 30 days run on this device's clock** against the account's `deleted_at`; nothing
     is erased either way (open item (iv), a wrong device clock, is not guarded).
  7. **The quiet banner warns before a one-click "Delete it here too" throws away changes the
     account never got.** Found in the pre-commit review (2026-10-25): the Account panel's list
     and the "Get changes" window already said so, the banner did not.
  8. **A piece this device never synced is never removed by itself** (the owner's call,
     2026-10-25: "fix so that imports can't be removed"). Found in the pre-commit review: a
     file import keeps a piece's id, so a piece you deleted and then imported again matched the
     account's deleted row and, with the switch on, was removed again within a minute. Now
     automatic removal needs a recorded sync for the piece (`wasSyncedHere`), both when choosing
     what to fetch and again when removing; the rest is listed with the two buttons. **What it
     does not do:** an import merged into a piece this device had already synced is an ordinary
     change, and a deletion made elsewhere still wins over it (her rule; marking imports would
     change the stored format). She also answered that she has no combined copies in the last 30
     days, so call 2's gap (older combines carry no note) touches nothing today.
  **Resolved by it:** Pass 111's later-passes item 3 (a deleted-here piece held), Pass 112's
  item 6 (no undelete), Pass 116's found item 4 (deleted here and changed elsewhere), and open
  item (iii). **Not resolved here, then done in 122b:** Pass 112's items 5 and 9 and Pass 116's
  found item 3.
  **Found and not fixed:** a piece in use is downloaded again every 5 seconds, not every
  minute (Pass 120's left-open item, more reachable here); a card being typed into or timed is
  not "in use", so a removal takes it with the piece. **From the pre-commit review
  (Accounts-and-Backend.md, Pass 122 found items 9 to 13):** item 9, a re-imported piece being
  removed again with the switch on, was FIXED (call 8); still open: "Restore" next to a
  same-named piece combines instead of restoring; a deletion held before this pass stays held;
  the delete window's "every other device" is stronger than what a device with the switch off
  does.

- **Pass 122b — what the person said no to is remembered, and order follows them
  (2026-10-25).** `lib/accountSync.js`, `lib/pieceMerge.js`, `lib/tabSync.js` (one argument),
  `App.jsx`, `ImportPiecesModal.jsx`, `SettingsTab.jsx`, tests and the docs. The design, the
  checks and the found items are
  [Accounts-and-Backend.md](Accounts-and-Backend.md#what-the-person-said-no-to-is-remembered-and-order-follows-them-pass-122b).
  **The owner's answers (2026-10-25), on the backlog card:** remember a declined NEW piece too
  (Pass 116 found item 3); **one "Ask me again about what I said no to" button** as the way back
  (not a list, and not a backup file); **piece order follows her between devices**. **Calls made
  while building it, for her to overrule** (she had left, and asked for the pass to be built):
  1. **When both devices reordered differently: the most recent reorder wins (the owner's answer,
     2026-10-25, after the pull request was open: "it should remember the most recent reorder").**
     The pass was first built with the card's own proposal, "the order already in the account
     wins, silently", the one point still marked "proposed, confirm"; she overruled it. Built as a
     small dated note, `piece.switcherOrder = { at, ids }`, that every drag leaves in the pieces
     it changes (the WHOLE arrangement, not a rank per piece, so the last drag wins as a whole
     list however the rows travel and whichever of them reach a device first). Calls inside it:
     (a) the list shown is the latest note held by any piece, and a merge keeps the later of two,
     never as a question; (b) a new reorder is stamped after any reorder the device has already
     SEEN (`nextOrderStamp`), so a device whose clock runs behind still wins when it reorders
     after receiving the other's; only two reorders made without either device having seen the
     other are judged by the clocks, which is the one place a wrong clock can pick the wrong
     winner; (c) a piece the note does not list (added after it) follows the listed ones;
     (d) a backup file never brings a note in, and choosing "Use the imported order" is a reorder
     of its own, stamped now; (e) two copies being combined keep the note of the piece that is
     here; (f) nothing extra is saved or uploaded for a drag: the note goes into the pieces whose
     rank changed (and the one dragged), as the rank always did. **Considered and not built:**
     stamping every piece with a time (a drag would change, upload and, if the other device had
     changed it meanwhile, hold every piece), and a time per piece with the later winning piece
     by piece (two drags made apart would blend into a list neither device showed, which is not
     "the most recent reorder"). `softWins` (the account's, or this tab's) now only decides what
     nothing can date: no note on either side.
  2. **A declined combine in Get changes also keeps the copy off the device.** The card says "no
     window opens again", and a first version that only remembered the pair opened one (the copy
     became a new piece). In a restore the copy arrives as its own piece, as the card says.
  3. **"Select none" leaves everything off and remembers it,** with a line in the window saying
     so. The kinder rule (leave a row alone unless it was unticked by hand) would need the
     window to track touches; not built.
  4. **The window's button works with nothing ticked** ("Leave these off"); it was disabled,
     which made "no" impossible for a single piece.
  5. **Pieces with the same rank are ordered by date added, then id,** so two devices show the
     same list (merging a reorder piece by piece can leave a tie).
  6. **"Keep it" and "Restore" forget any answer about the piece first.**
  7. **The answers are this device's,** not the account's (an account-level answer is a stored
     change and a question about whose "no" counts).
  8. **The wider simulation found a too-strict check** (seed 311 on `main`, before this pass):
     minutes-mode `daysToLearn` is re-worked by the merge so a reload gives the same piece; the
     engine was right and the check was relaxed for that one part, with the reason in the test.
  **Resolved by it:** Pass 112's later-passes items 5 and 9, Pass 116's found item 3, Pass 117's
  open item 2, Pass 120's for-later item 2 (for a piece that still knows what it last synced).
  **Still open:** a "not now" that is not a "no"; answers that follow the person to other
  devices; a tab or phone on the previous version drops the answers when it saves the record (and
  writes a rank with no note, which a noted reorder beats); "always keep both"; size and schedule
  travelling together; and **an unexplained "pieces changed on another device" banner seen on the
  owner's first preview run, not reproduced** (the first item of "What the person said no to,
  and the reorder note (Pass 122b): what is still open" in the open questions below).

- **Pass 123 — the app opens with no connection (2026-10-28).** `public/sw.js` (new),
  `src/main.jsx`, `lib/accountSync.js` (`describeSyncStatus`'s `offline`), `App.jsx`,
  `test/browser-compat.test.mjs`, tests and the docs. The design, the checks and the found items are
  [Accounts-and-Backend.md](Accounts-and-Backend.md#opening-the-app-with-no-connection-pass-123).
  **The owner's answers (2026-10-28):** option A, a small hand-written service worker (the others were a
  plugin, `vite-plugin-pwa`, and nothing), and the wording "Working offline. Everything is saved on this
  device and will back up when you're connected." **Why A:** no new dependency, a few dozen lines, the
  easiest to reason about and to switch off. Its risk, a browser stuck on an old version, is met by asking
  the network first for the page and by a way back (a self-removing worker swapped in for the file) that
  was tried before the pass was handed over. **Calls made while building it, for her to overrule:** a
  warm-up when the worker is installed (otherwise the app opens offline only from the visit after next),
  one failed attempt is enough for the offline wording, `skipWaiting` and `clients.claim`, a cap of 60
  saved files, `update()` on every visit, and the Safari-compatibility test extended to `public/`.
  **Deferred on the card:** installing to the home screen, background sync and push, saving the account
  service's answers. **Seen by the owner:** the laptop run and the phone's Safari, on the preview before
  the merge (pull request 79). What is still open is in the open questions below.

- **Pass 124 re-scoped, Pass 126 added, and the delete window points to Archive (2026-10-28).**
  Planning, with one built exception: the delete window's one line (`lib/recentlyDeleted.js`,
  `DeletePieceModal.jsx`, `test/recentlyDeleted.test.mjs`). Nothing else here is built. **The owner's
  answers, given while getting ready to run Pass 124:**
  1. **Turning the automatic switch on by default waits until Phase 3.** Pass 124 stays on the
     backlog, built only on her word. **Why:** she gave no reason herself; the framing put to her, which
     she accepted, was that hers is the only account, so a default only matters for a new device or a
     future invitee, and she would turn the switch on by hand anyway. Until then Phase 2 is built and the
     switch is off by default, as since Pass 120.
  2. **When the flip is built, each device remembers an explicit OFF (confirmed).** The card called it "a
     one-line change". It is not: the device record keeps `autoUpdate` only while it is ON
     (`autoUpdateOn` is `autoUpdate === true`; `changeAccount` deletes a `false`), so with a default of
     ON a device where the person switched it off would read as "never chose" and come back on after its
     next upload. A device that never chose reads ON; one that switched it off stays off. This touches
     `lib/accountSync.js` (`autoUpdateOn`, `withAutoUpdate`, `changeAccount`, the entry cleaning),
     `App.jsx`'s starting state, `SettingsTab`'s default and a test for every way the record is rebuilt
     (the Pass 120 carry-over rule). **Rollback caveat:** reverting the default does not switch off a
     device where the switch was turned on by hand; the per-device switch is the real way back.
  3. **The card's deletion scenario is rewritten for Pass 122.** Switch on: the other device removes a
     deletion from the last 30 days by itself (a quiet line; the red banner only for practice there the
     deleted copy lacks), and Restore brings it back. Switch off, or older than 30 days: it is listed,
     with "Keep it" and "Delete it here too".
  4. **"The most recent change wins, item by item" becomes its own card, Pass 126, placed ahead of 124.**
     The backlog's rule is that new work gets a new number and is never folded into an old card. Its
     first step, before any code, is the owner's choice of how "most recent" is measured (open item (ii) of
     the 2026-10-15 decision): the piece's `updatedAt`, a dated note per part (the way Pass 122b's reorder
     note works), or when the change reached the account; it also names what a wrong device clock can do
     (open item (iv)). Practice is combined, never chosen between. Size and schedule travelling together
     stays out of it. Not built. Running 126 before 124's flip is recommended and hers to confirm.
  5. **Deleting a piece removes its practice history from every chart, and she is fine with that.** That is
     a consequence of how history is held: nothing stores it apart from the pieces
     (`computePracticeHistory`, the all-pieces page's 14-day heatmap and week totals are all worked out
     from `piece.progress` of the pieces that exist), so a deleted piece vanishes from all of them. The
     technique library is separate and unaffected; exports saved earlier still contain the piece. **Asked:
     should deleting offer to keep the history?** A record kept per deleted piece is not small: it would
     have to be stored, synced, merged, exported, imported and restored by "Keep it", all inside the
     guarded account code. **Not built, no owner.** **Built instead:** one line under the delete
     window's warning, "Want to keep its practice history? Archive the piece instead, or pause it if its
     plan isn't finished yet." (`KEEP_HISTORY_HINT`). Pause is named because Archive is locked until the
     piece's plan is actually finished. An archived or paused piece stays in the all-pieces page's charts
     (the page is given every piece whatever its status).

- **Pass 126 step 1: how "most recent" is measured (2026-10-28).** The owner's answers to the
  card's first step: options put to her, four questions, **all four answered with the recommended
  option**. No code yet. **What "recent" can be measured from today** (what the options rest on):
  a session has an exact time (`loggedAt`; Pass 121 already combines sessions and takes the ladder
  state from the side with the later judged session); a piece has one `updatedAt`, set by
  `updatePiece` on every change, logging included; the technique library has one `updatedAt`, set by
  `updateTechnique` on every change, plus an exact time on each tempo check (`lastCheckedAt`); the
  account stamps every row with `updated_at` (a database trigger, one clock for all devices) and a
  revision, per row and never read by the app today; Pass 122b's reorder note is the one place "most
  recent" already exists for a part.
  1. **Measure: B, a dated note on each setting when it changes (open item (ii)).** Rejected:
     **A**, the piece's `updatedAt` stands in (nothing stored, but logging moves it too, so a device
     that did anything later wins the setting: the laptop edits the target tempo at 8:00 and logs at
     9:00, the phone edits it at 8:30 and logs at 8:45, and the laptop's older edit wins); **C**,
     whoever syncs last (no clocks, but a phone reconnecting at 11:00 with a 9:30 edit overwrites a
     10:00 edit made elsewhere, the picture the owner rejected on 2026-10-15; in effect today's "this
     device's value is kept" without the question). Where a setting has no note (a device on the
     previous version drops the notes, or the piece predates them) it falls back to A. The technique
     library gets the same per setting; its tempo checks keep their exact times, its practiced dates
     and done tasks stay combined, and its walk stays as it is. **Left to the build, and to be
     reported:** whether the notes count toward "changed" (if they do, every device uploads each
     piece once after the deploy: Pass 118 open item 9); stamps never earlier than any stamp the
     device has already seen (as `nextOrderStamp` does for reorders); a tie-break that is the same on
     both devices, so they end identical.
  2. **Collections and whole shapes are NOT settled by recency; they are still held and asked
     about.** The fields: per-chunk notes (`memoryAnchors`), `recordings`, `documents`, per-measure
     difficulty (`measureDifficulty`) and `sections`. **Why:** a part is a whole top-level field
     (`pieceParts`), so settling one by recency would let the later device's whole set win and the
     other device's added note or recording vanish silently, and they are the owner's own writing;
     Review's question is rare and loses nothing. Rejected: recency for them with a quiet line (can
     lose an added item), and combining the items (notes, recordings and documents have ids, so
     adding is natural, but it makes the pass bigger and changes how parts are cut: a follow-on if it
     ever bites; per-measure difficulty and sections are shapes that cannot be added together). **The
     build lists which top-level fields count as single values and which as collections or shapes, and
     shows the owner the list before using it.**
  3. **What is shown when recency settles a value: one quiet line in the Account panel** naming what
     was kept and from which device. Rejected: also keeping the replaced value for 30 days with a
     "Put it back" button (more to store and build). A wrong value is one setting that can be
     retyped; practice is never discarded.
  4. **No wrong-clock guard for now (open item (iv)).** A and B trust device clocks. A device set
     from the network is off by well under a second; a hand-set clock wins or loses every contested
     value for as long as it is wrong, and only where both devices changed the same single setting
     apart. Rejected for now: a notice when a device's clock differs from the account's `updated_at`
     by more than 5 minutes (a small addition: the app does not read that column today). Revisit if a
     wrong clock is ever seen.
  **Why all four are the recommended option:** the owner's 2026-10-15 picture is "the latest action
  is what was meant", and B is the only option that matches it in the ordinary case where both
  devices have since done other things to the piece; it extends what already exists (the reorder
  note, the tempo times). **Scope consequence for the card:** the build settles single-value settings
  (names, dates, targets, status and so on, and the technique library's octaves, hands, scales per
  day, minutes per scale and a task's method plan) and leaves the rest as it is. **Not built.** The
  backlog card says step 1 is answered, so a fresh chat does not ask again.

- **Pass 126: the list of settings "most recent" settles (2026-10-28).** The first thing the
  build did, shown to the owner before any engine code (the card's own gate). She approved it
  with **one change: the piece's free-text Notes moved to the settled group** (a later edit on one
  device replaces an earlier one from the other; her call, made knowing that). The fields:
  - **Settled by the more recent change (piece):** `name`, `composer`, `workName` (`workId` is
    derived from it and follows it, never settled on its own), `notes`, `status`,
    `markedLearnedElsewhere`, `targetBPM`, `homeKey`, `manualOverallConfidence`, `lastPlayedDate`,
    `startDate`, `scheduleMode`, `targetDate`, `minutesPerDay`, `practiceDaysPerWeek`,
    `troubleSpotsEnabled`, `troubleSpotDefaultMinutes`. In a days-mode schedule `daysToLearn`,
    `minutesPerDay` and `rescheduleMarker` still follow the target date (`DATE_LINKED_FIELDS`):
    they go with whichever date won. `daysToLearn` is never settled on its own (derived).
  - **Still asked in Review (collections and whole shapes):** `memoryAnchors` (per-chunk notes),
    `recordings`, `documents`, `measureDifficulty`, `sections`, the recurring-material group
    (`recurringMode`, `recurringMeasures`, `recurringPairs`: one unit), `bpmZones`, `ladderConfig`,
    `revival`, `rescheduleMarker`, and `otherKeys` (a small list; two devices can each add a
    different key, so recency would drop one; the owner kept it asked).
  - **Still asked, the owner's "size and schedule travel together" case:** the chunk grid
    (`totalMeasures`, `chunkMode`, `customChunkSize`, `chunkSplitPoints`). Recency would pick one half
    of it against the difficulty list and sections, so the whole-piece question stays.
  - **Never a question, as before:** practice (a chunk's progress entry both devices changed is
    combined, no question) and the piece order / date added (`SOFT_PARTS`, Pass 122b).
  - **Technique library:** a scale's `octaves` and `hands`, the two settings and a task's method
    plan become "most recent"; tempo checks keep their exact times, practiced dates and done tasks
    stay combined, the walk stays as it is.
  - **Left to the build and reported here as decided by it (not put to the owner):** (1) a tie
    (the same moment, different values) is NOT guessed: it stays a question, as the card says;
    (2) the dated notes are written only when a setting changes, and are NOT added to existing
    pieces, so no device uploads every piece once after the deploy (Pass 118 open item 9 does not
    apply); the piece's own `updatedAt` is the fallback where a setting has no note; (3) a note is
    never earlier than a note the piece already holds, so a device that has received the other's
    notes stamps after them.

- **Pass 126 build: the most recent change wins for single-value settings (2026-10-29).** Built on
  the owner's four step-1 answers and her approved list (the two entries above). Built, **not merged**:
  merge only on her word. The calls the build made that she did **not** decide (logged for her to
  overrule; the wording in 8 is partly proposed):
  1. **Tabs of one browser use the same rule.** The card said "say whether it becomes the same recency
     rule or stays". It became the same rule: the later change wins, a tie keeps this tab's value (as it
     always did). The old rule ("this tab's is always kept") could keep an older unsaved edit over a
     newer one another tab had already saved; the cases are rare (a save is milliseconds), so this is
     tidiness more than a fix.
  2. **A technique task's method plan has no dated note**, only the library's `updatedAt`. Its keys
     (`taskPlan:<date>:<scale>`) would grow with every day's list. Octaves, hands and the two settings
     have notes (`partTimes`).
  3. **The notes are not parts and are not added to existing pieces.** A conflict is decided by them, so
     they cannot be one (`NEVER_PARTS`). A piece without any carries no field, so no fingerprint moves and
     no device uploads every piece after the deploy (Pass 118 open item 9 does not apply). A device on the
     previous version writes none; its changes fall back to the piece's `updatedAt`.
  4. **Followers go with their leader.** The work id follows the work title; in a days-mode schedule days
     to learn, minutes per day and the reschedule marker follow the target date, **even a change only one
     side made** (a date edit regenerates them; Pass 121 did this when the person answered the date's
     question, now the clock answers it). A date that ties leaves them ordinary parts. **Minutes per day
     also goes with the ONE device that changed the date** when both devices changed it (added in the
     pre-commit review, item 10).
  5. **A tie is not guessed, and an answer already given beats the clock.** Both as the card says.
  6. **Practice: one implementation.** `unionProgressEntries` is the only combine (tabSync's fold is gone).
     Tabs pass the copy they last saved so an undo is not undone; the account path has no copy (the device
     record keeps fingerprints), so there a session one device undid can come back. A tie in "whose record
     is later" goes to the record with the smaller fingerprint, the same whichever copy is local, so two
     devices end identical (a simulation check found the earlier "this device's" rule did not).
  7. **A probe found a loop that already existed.** Two copies whose parts are identical but whose
     `updatedAt` differs left one piece "waiting" after an automatic update (the account's fingerprint was
     recorded for a copy that does not match it), so two such devices would trade the piece back and forth.
     Fixed the way Pass 120 fixed the technique library, because the dated notes could reach the same state.
  8. **Wording (proposed, to be confirmed):** the quiet line "Kept the more recent change on <piece>:
     <setting> (from your other device) and <setting> (from this device)." and, for the library, "Kept the
     more recent change in the technique library: <scale or setting> (from ...)." Several pieces are named,
     not itemised. The piece is named as it reads after the merge (found in the browser: the account's old
     name read as a piece that no longer exists). A technique notice now has kind `kept-more-recent` and a
     `side`; "kept-other-device" remains for the rules that still keep the account's value.
     **Missed in the first commit, found 2026-10-29 while writing the preview check's steps:** the sentence
     under the "Update automatically from other devices" checkbox in Settings (`SettingsTab.jsx`) still said
     that the same chunk practiced on both devices, or the same setting changed on both, is held and Review
     asks. That was true before this pass and false after it. Rewritten (also proposed wording): a setting
     changed on both keeps the more recent change and a line says so, a chunk practiced on both keeps both
     devices' sessions, and a piece is held only for what that cannot settle (a recording, document or
     section list changed on both, the measure count or chunk layout changed on one device while the other
     practiced, or two changes at the very same moment). Components are not tested, so no test could have
     caught it: **when a pass changes what the app does on a conflict, grep `src/components` for the
     sentences that describe the old behavior.**
  9. **The practice question and its first screen are now unreachable** and were kept (tested on the
     engine's old plan, `LEGACY`), not removed. Deleting tested code the owner has not asked to lose is a
     separate decision. **Decided 2026-10-31 (the owner: "if nothing is lost, go ahead and delete the old
     question screens"): deleted** (item 13).
  10. **Found in the pre-commit review (2026-10-29) and fixed:** with the date changed on one device only and
     both devices having re-saved (so both changed minutes per day, each worked out from its own date), the
     clock settled minutes per day on its own and could pair one device's date with the other's minutes: a
     plan that does not add up, with no question (a probe showed the date and days of the phone with the
     minutes of the laptop). Pass 121 had found the same thing for a contested date and the owner approved
     "the numbers go with the date that won". Fixed: they go with the device that changed the date; a test and
     a simulation check were added, and the simulation's days-mode schedule edit now re-derives minutes like the
     form does (it could not see this before). Also confirmed by comparing old-format pieces and a library on
     `main` and on this branch: the saved fields, every fingerprint and every part fingerprint are identical, so
     nothing re-uploads after the deploy. Smaller findings are logged under Left open in
     [Accounts-and-Backend.md](Accounts-and-Backend.md#the-most-recent-change-wins-pass-126), item 9.
  11. **Found in the owner's first phone check (2026-10-30) and fixed in this pull request (2026-10-31):
     a reconnecting phone held a piece that would have merged ("1 piece changed on another device", Review:
     "Nothing is left to decide").** Not this pass's rule but Pass 120's merge-before-upload, which this pass
     needs to keep "nothing is asked": the upload run's own look at the account was silently skipped (page
     hidden, or another look already running, as the browser's `online` event always makes it), and the run
     uploaded from an old picture and was refused. Reproduced in the two-address rig before touching the code
     (the upload went out 46 ms after the look started, at the old revision), fixed, and seen again after (both
     the `online` path and a hidden page; with the old `App.jsx` swapped back the hidden case held again). **The
     rule: with the switch on, no fresh look, no upload** (`uploadAfterLook`, `lib/accountSync.js`, tested): wait
     two seconds and look again, or the usual retry gap if the service did not answer. **Decision (the owner,
     2026-10-31, "build it, push it"): inside this pull request rather than its own pass number**, because it
     protects this pass's own promise and the pass is not merged; recorded here and in
     [Accounts-and-Backend.md](Accounts-and-Backend.md#the-most-recent-change-wins-pass-126) ("The reconnect
     hold"). Pass 120's Left-open item 10 (a hidden page skips the look) is closed by it; item 11 (two runs can
     overlap) is not. Lesson (also in memory): my own first browser run of this pass used the stand-in's down
     switch and timers, never the real `online` or hidden-page paths, so it missed the bug the owner's phone
     found within minutes: **run a sync scenario with the real triggers before handing it over.**
  12. **"Reschedule all" gap closed (the owner, 2026-10-31: "include the reschedule all gap").** Item 9 of the
     Accounts-and-Backend list, (a): the bulk reschedule wrote a moved target date for the pieces that are not
     open straight to storage with no dated note, so in a later clash an older note on that piece could beat
     the newer date. Now `pieceWithChange` (`lib/settingTimes.js`) does what `updatePiece` does for the open
     piece (the dated note, `updatedAt`), from one place, and `handleConfirmReschedule` calls it. Days to learn
     and the marker follow the date and get no note of their own; a minutes-mode piece (no date written) gets
     none. A regression test fails without it. The wiring in `App.jsx` itself is not tested, as before.
  13. **The old question screens deleted (the owner, 2026-10-31: "if nothing is lost, go ahead and delete the
     old question screens").** The check for "nothing is lost" was made before any code was removed: in
     `planPieceMerge` a practice record both sides changed can only end in `stillOpen` (and so in a question)
     when `combinePractice` is false, and nothing in the app passes false; a pre-Pass-126 hold that lists a
     practice record is planned afresh by the engine and lands on "Nothing is left to decide"; the
     `removalHint` counting belonged to the practice question only, while the red-box warning for the
     whole-piece answers is separate and stays. Removed: `progressQuestion`, `removalHint`,
     `describeProgressTarget`, `progressOrder` (`lib/accountSync.js`); the "bulk" stage, `BULK_MIN`,
     `bulkParts`, `hasBulkStep`, `questionsToAsk`, the grouping in `keptPhrases` (`lib/settleFlow.js`); the two
     "bulk" conditionals in `SettleConflictModal.jsx`; and the tests that only exercised them. Kept: the
     engine's `combinePractice` / `recency` options and its "both" answer (its own tests use them),
     `unionProgressEntries`, `removalWarnings` (the whole-piece answers). One safety net added:
     `buildSettleQuestions` throws on a plan that still holds a practice-record conflict, so `planSettle`
     sends the piece to the whole-piece picker and says it was not asked about, rather than asking fewer
     questions than there are conflicts; a test pins it. Seen in a browser (the two-address rig): a recordings
     question, a "ready" piece (an old-style practice hold) and the whole-piece warning each walked to the
     end, no console errors. The old code is in git before the commit.
  **Checks.** 1,668 tests; 18 deliberate breakages, all caught (the earlier change wins, a tie is guessed,
  a collection added to the list, a session dropped, an undo undone, a note stamped earlier, no note
  written, notes materialized on load, notes that depend on who merges, the work id or the date's numbers
  not following, the technique's earlier change winning or the account always winning, technique notes
  dropped, the identical-by-parts record, the quiet line forgetting the device); the piece simulation at
  seeds 1 to 3,000 / 1 to 1,000 (with the new checks: practice combined, a setting settled by the clock
  judged from the two copies' own times, followers, and "the same piece whichever device merges") and the
  technique simulation likewise. Seen in a real browser against a local stand-in service (two addresses as
  two devices): the same two settings renamed on both while offline, the later wins on both, nothing asked,
  no banner, B's Account panel says what was kept; the same chunk logged on both, both sessions on both;
  the account revision still afterwards. The card's "Yours" checks (her laptop and phone on the real preview) came after the build; the first of them found the reconnect hold, item 11. **After items 11 to 13:** 1,669 tests (the
  deleted screens took their own tests with them) and three more deliberate breakages, all caught (a
  missing or declined look sends; "Reschedule all" stops stamping; the question builder stops refusing a
  leftover practice conflict). Her three "Yours" checks passed on
  the preview: the online Composer clash, the practice combine (Full pass 2 to 4 on both devices) and
  the reconnect with the phone really offline ("Working offline" seen), after the fix. **Merged by the owner on
  2026-10-31** (PR #83, merge commit `0a9d1a7`); the Production deployment of it completed the same minute, so her
  real site runs it.

- **Phase 3 — the design was written down in Pass 127 (2026-10-31); nothing is built.** Phase 3 is
  what has to be true before anyone but the owner has an account (Passes 128 to 135). The design,
  the pass order and who owns each loose end are in
  [Accounts-and-Backend.md](Accounts-and-Backend.md#phase-3-other-peoples-accounts-designed-not-built).
  The next thirteen entries are the owner's four decisions and the nine design choices recommended while
  drafting; each says what it rules out. Where the brief did not name the alternative an item rules out,
  the entry says "named by Pass 127" so the owner can see which are Claude's wording.
- **Phase 3 Decided 1 — two stages: invitations first, open sign-up later (the owner, 2026-10-31).**
  The owner invites people by email and the invitations actually arrive (Pass 134); open sign-up comes
  later, as its own go-live, only after invitations have run for a while (Pass 135); each is tried with
  real people before the next. Alternatives ruled out: open sign-up straight away; invitations only, for
  good. This is what turns Decided 4 ("invitation only until Phase 3") into two dated steps.
- **Phase 3 Decided 2 — the owner buys a web address (a domain), and it becomes the app's one address
  and the address email is sent from (the owner, 2026-10-31).** Pass 128; the name and where to buy it are
  hers. Alternative ruled out: staying on vercel.app, because real email services send only from a domain
  you own, and the app keeps three addresses, each with its own browser copy of the pieces (found
  2026-10-08; see "Pass 114 — the account Site URL and redirect list name the address where the owner's
  pieces live", above).
- **Phase 3 Decided 3 — the app is for people 13 and over (the owner, 2026-10-31).** The privacy policy
  and terms say so (Pass 133) and open sign-up asks (Pass 135). Alternatives ruled out: 18 and over (rules
  out teenage students); under 13 with a parent (US law needs verified parental consent first, a large
  build).
- **Phase 3 Decided 4 — payments, sign in with Google and teacher and student accounts stay separate
  and later (the owner, 2026-10-31).** Alternative ruled out (named by Pass 127): folding any of them into
  Phase 3. They were already outside it: payments and teacher and student accounts are non-goals of the
  SOW (§8) and payments are parked in the backlog's "Eventually" list, and sign in with Google was ruled
  out for Phase 1 by Decided 2.
- **Phase 3 Design A — email goes through a real email service connected to Supabase as its mail server
  (recommended, Pass 129).** Supabase still writes and sends its own sign-in emails; only the delivery
  changes; no email code in the app. Alternatives ruled out (named by Pass 127): staying on the built-in
  sender, which reaches only the project's own team and only about 2 messages an hour (Known limits); and
  sending the emails from code of our own, which would be new server code and another secret to look
  after, beyond the one function Design D allows.
- **Phase 3 Design B — email is sent from the domain, with the service's records added to it so mail
  isn't treated as spam, and a contact address at the domain forwards to the owner's inbox (recommended,
  Pass 129).** That address is the reply-to on every email and the one the privacy policy names.
  Alternatives ruled out (named by Pass 127): sending from a free-mailbox address (Decided 2's reason:
  services send only from a domain you own), and printing the owner's own inbox address in the policy.
- **Phase 3 Design C — Supabase's email templates are rewritten in MeasureOne's own plain wording, with no
  em dashes, and kept in the repo as the record (recommended, Pass 129).** The dashboard isn't versioned,
  so `supabase/templates/` is the record and the doc says the dashboard is where the text actually lives.
  Alternatives ruled out (named by Pass 127): Supabase's default templates, which are developer-worded;
  and editing only in the dashboard, where nothing records what is live.
- **Phase 3 Design D — change email and delete my account move into the app (recommended, Pass 130).**
  Change email uses Supabase's existing "secure email change" (both addresses confirm; it is on in both
  projects). Delete uses a database function in a new migration (`0003_delete_my_account.sql`) that deletes
  only the caller's own account; the rows go with it; the password is asked for again first; no other
  server code. Alternatives ruled out: leaving both as dashboard jobs (the dashboard has no change-email
  button, so an email change is a never-rehearsed replacement of the account, and the 2026-09-29 decision
  says a delete in the app comes before open sign-up so that a person can leave without asking the owner);
  and a Supabase Edge Function for the delete (the earlier entry's alternative: it holds the secret key
  inside Supabase, with more moving parts and a separate deploy step). Costs accepted: a second small
  exception to "no server code of our own", and a migration the owner runs by hand in production's SQL
  Editor, since the app can't. See "No in-app 'delete my account' in Phase 1" above.
- **Phase 3 Design E — the privacy policy and terms are two plain pages at the domain, written from what
  the app actually does after every outside service is chosen (recommended, Pass 133).** Linked from the
  sign-in windows, the Account panel, the welcome screen and every email. The owner reviews them; a
  lawyer's look is recommended before the app is sold; Claude's draft isn't legal advice. Alternative ruled
  out (named by Pass 127): writing the policy early and amending it as services change. It has to name
  every outside service and every time limit that Passes 128 to 132 settle, so it is written last of the
  preparation passes on purpose.
- **Phase 3 Design F — other people's data: backups kept for a rolling window instead of forever, a
  restore rehearsed inside a real Supabase project, and the Free-or-paid plan question answered at each
  go-live (recommended, Pass 131; 30 days is the recommended window).** A deleted account then leaves the
  backups within a stated time. Alternatives ruled out (named by Pass 127): keeping every day forever,
  which is what the daily backup does today (so "how long does a deleted account stay in the backups?"
  has no true answer short of "forever"); rewriting the backups repository's history now and then to prune
  it (fragile, and GitHub's own guide says a rewrite is not a full erase); and deciding the plan once for
  good (the question comes back at open sign-up, when strangers make a pause and the size limits matter
  more).
- **Phase 3 Design G — alarms: an outside check that the site and the account service answer, Supabase's
  own usage emails, and a "Report a problem" link that opens an email (recommended, Pass 132).** No
  error-reporting service during invitations; revisit before open sign-up. Alternatives ruled out for now
  (named by Pass 127): an error-reporting service (it would see error messages, which can include piece
  names); a public status page; and relying on the backup job's two failure emails alone, as today, which
  would show a Free-plan pause only when someone could not sign in.
- **Phase 3 Design H — one address: the domain becomes Supabase's Site URL, and the old vercel.app
  addresses keep working with a quiet "moved" note (recommended, Pass 128).** Alternative ruled out: a
  forced redirect, because each address holds its own browser copy and a signed-out person's pieces exist
  only there, so a redirect would strand them. Nothing is removed from the old addresses.
- **Phase 3 Design I — open sign-up: a sign-up form with "13 or older" and "I agree to the Terms and
  Privacy Policy" boxes, the email confirmation Supabase already requires, a bot check, and Supabase's rate
  limits (recommended, Pass 135).** Switching sign-ups off in the dashboard is the instant way back, and
  the form hides itself when they are off. Alternatives ruled out (named by Pass 127): a form with no bot
  check (nothing stops automated sign-ups today except sign-ups being off); and a form that always shows
  (it would offer what the service refuses).
- **Phase 3 — what Pass 127 added when it wrote the design down (2026-10-31).** It gave every loose end
  earlier passes left for Phase 3 one owning pass, as "Owner: Pass N" lines in the Phase 3 section of
  Accounts-and-Backend.md, so a later pass finds its own by search. Besides the ten notes on its card it
  added twelve items (and one line inside the security-script item), each marked "added by Pass 127" so the
  owner can strike any: the address change (Vercel Domains and the Site URL), the built-in sender's limit,
  the one-hour email links, the Node.js 20 pins, the key prompt that doesn't trim, and six that come from
  the later cards' own rationales (the backups kept forever, the first backup commit that still holds
  sign-in tables, the restore never tried in a real project, the manual drill, the Free plan's pause, and
  the sign-up check in the security script that open sign-up must change); and two corrections to the
  cards, counted among the twelve:
  **(1) link types:** the cards say `parseAuthLink` "knows invitations and resets"; it returns the type of
  any link that carries one, and it is `App.jsx`'s handler that acts on `invite` and `recovery` only, so a
  change-email or sign-up confirmation link would arrive as an ordinary sign-in with no message (owner:
  Pass 130, then 135); **(2) fonts from Google:** the app's stylesheet imports its fonts from
  `fonts.googleapis.com`, so every visitor's browser contacts Google, and the card for Pass 133 lists the
  outside services without it (owner: Pass 133; the policy says so, or the fonts are served from the
  app's own address first, the owner's choice). The backlog cards themselves were not edited. No code,
  no dashboard setting and no purchase was touched.

- **Pass 128 — the owner's own address, and a quiet "moved" note on the old ones (2026-11-01).** The
  owner bought **`measureone.app`** through Vercel (the card's example name; Claude had wrongly called it
  taken, because a lookup read a redirect as "registered"), attached it to Production with `www` forwarding
  (308), and changed the production project's Site URL to it, keeping the old address on the redirect list.
  Checked: the page, the app file and `sw.js` byte-identical to the old address's; a password-reset email
  asked for at the new address opened on it, with the Choose a password window; Restore gave the same piece
  count as her export; the new address opened with no connection. **Merged the same day** (PR 86, `c4af6bf`).
  Code: `lib/address.js` lists the three old addresses EXACTLY and decides the note; `App.jsx` draws one
  dismissible banner. **Choices beyond the card, named by Pass 128 so the owner can strike any:** (1) a
  signed-out device with nothing on it is told "Open it there." instead of "Export a backup here" (nothing to
  export); (2) an "Open measureone.app" link, in a new tab, so nothing is lost; (3) dismissed for the tab's
  session in session storage, never the pieces' storage; (4) hidden until the pieces have loaded and the
  sign-in check has come back, so a signed-in person never sees the signed-out wording. **Alternatives ruled
  out:** a redirect from the old addresses (Phase 3 Design H: each address holds its own copy); a
  ".vercel.app" suffix match instead of the exact three (a preview address would show the note); an Export
  button for a signed-in device (its pieces come from the account). **Found in the review before the
  merge and fixed in the same pull request:** at phone width (375px) the first version squeezed the text
  into about 116px and pushed the dismiss X off the screen, and the page scrolled sideways; below 640px the
  buttons now sit on their own row (`874a5fc`). The desktop checks could not have shown it; it was found by
  measuring at phone width. **Still open, logged and not fixed:** (a) the signed-in wording assumes the
  device's changes are backed up; a device with unsent changes would miss them at the new address until it
  uploads from the old one (nothing is deleted); (b) a fifth live address, or one removed, silently gets no
  note until `OLD_ADDRESSES` is changed by hand (said in CLAUDE.md and DEPLOYMENT.md); (c) the wiring in
  `App.jsx` has no automated test (components can't be tested here), only `lib/address.js` has; (d) by
  reading the code, not trying it: someone signed in but offline, whose sign-in can't be checked, would see
  the signed-out wording (still safe advice); (e) how Vercel's Instant Rollback treats `measureone.app` is
  untested, like the branch address; (f) `docs/Architecture.md` (file tree), `docs/User-Flows.md` (a new
  banner) and `docs/README.md` were not updated, being outside the card's file list; (g) DEPLOYMENT.md's list
  of rollback points had left out Pass 126, now added, but the caveat that an older app drops the dated
  notes Pass 126 writes is not in its rollback caveats yet. See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#setup-production-project) and
  [DEPLOYMENT.md](../DEPLOYMENT.md#the-live-addresses-pass-114-and-pass-128).

- **Pass 129 — a real email service (2026-11-05 to 2026-11-06).** Supabase's sign-in emails now go
  out through **Resend** from `hello@measureone.app` on both projects, in MeasureOne's own wording (five
  templates, recorded in `supabase/templates/`), `hello@measureone.app` forwards to the owner's inbox
  (**ImprovMX**), and email links last 24 hours on production (86400 seconds). No app code. **Merged 2026-11-06** (PR 88, `87065bc`; the four live addresses kept
  serving the same app file, `index-IY8CdtWw.js`). Checked: on
  the test project a dashboard invitation to a second Gmail address arrived in the inbox with SPF, DKIM
  and DMARC all passing, in the new wording, and its link opened the Choose a password window; on
  production the owner's own reset email, asked for at `measureone.app`, arrived from
  `hello@measureone.app` and its link opened `measureone.app` at the same window, and the message's own headers show
  SPF, DKIM and DMARC all passing and name the production project, with an HTML body identical to
  `recovery.html` once the account email and link are filled in (compared with a script that was checked
  to fail on one changed word); the production SMTP page and the 86400 box were read from the owner's screenshots; `npm test` (1,681) and `npm run build` pass.
  **Choices beyond the card, named by Pass 129 so the owner can strike any:** (1) Resend, chosen by the
  owner from three (Brevo's pages could not be read here, so its data location and support were never
  confirmed; Postmark's free tier is 100 a month), and ImprovMX for forwarding (Vercel has none, Cloudflare's
  needs the DNS moved off Vercel, Forward Email's free targets are publicly searchable); (2) mail is sent
  from the root domain, not a subdomain (Resend recommends a subdomain; the root keeps one friendly
  address that replies reach, the volume is tiny and these are sign-in emails only); (3) DMARC is `p=none`
  with no report address (nothing is rejected, and no daily report mail); (4) the templates do not say
  how long a link lasts, so the setting can change without the files lying; (5) the security-notification
  emails (password changed and so on) were left alone and are off on both projects, by the owner's word
  (test project) and her screenshot (production, all seven toggles off); (6) Resend's records were added by hand, not with its "Auto
  configure" button, which edits the owner's DNS. **Alternatives ruled out:** staying on the built-in
  sender (Design A); a Reply-To address (Supabase has no field for one, so the sender is the address
  replies reach); more than 24 hours (Supabase advises against it, and only its management API goes higher).
  **Found on the way:** (a) the test project's Site URL pointed at the Pass 109 preview, which now answers
  410 Gone, so an invitation would have opened a dead page; changed to a live preview address; (b)
  Resend's records differed from the research (one TXT, two CNAMEs and an optional DMARC TXT, not two TXT
  and an MX), so the dashboard's own list was copied. **Still open, logged and not fixed:** (i)
  production's invitation, sign-up confirmation, change-email and confirmation-code templates have not
  been sent from production (an invitation would create an account, which waits for Pass 134), and the
  dashboard text of all five, pasted back by the owner on 2026-11-06, equals the files in
  `supabase/templates/` byte for byte (what is not shown is which dashboard slot each text sits in, except
  the reset one); (ii) a mail scanner can use up a
  one-time link (owner: Pass 134); (iii) the test project's Email OTP expiration is still 3600 (left as it is: its links last an hour, production's 24); (iv) a Resend key never changes by itself and nothing reminds anyone to
  rotate it; (v) Resend's free 100 a day and Supabase's 30 an hour are a ceiling for open sign-up
  (owner: Pass 135; read again 2026-11-12, the free plans kept: see "Pass 135" below); (vi) nothing checks that a dashboard template equals its file, and `test/` does not
  read `supabase/templates/`. See [Accounts-and-Backend.md](Accounts-and-Backend.md#email-service-pass-129)
  and [DEPLOYMENT.md](../DEPLOYMENT.md#sign-in-email-pass-129).

- **Pass 130 — change email and delete my account, in the app (2026-11-06).** Built as Phase 3 Design D
  describes: a **Change email** window (Supabase's "secure email change": a link to both addresses, the
  address changes when both are opened), a **Delete my account** window (the password is asked for again and
  checked by signing in with it, then a database function deletes the caller's own account and its rows, then
  this device signs out), the two buttons in Settings, Account and on the welcome screen, and the app's
  handling of the two links an email change sends. A new migration, `0003_delete_my_account.sql`, which the
  owner runs by hand on the test project and then production. **Merged 2026-11-06 (PR #90, `ab7916f`), live as
  `index-BQl7BE2O.js`; both buttons were tried on the test project's preview and `0003` plus the security script
  (43 of 43) were run on both projects first** (see [Accounts-and-Backend.md](Accounts-and-Backend.md#change-email-and-delete-my-account-pass-130)
  for what was and was not seen, and her steps). **The owner's three answers, 2026-11-06, asked before
  building:** (1) ask for the password again before deleting: yes; (2) after deleting, this device keeps its
  pieces and technique library and signs out: yes; (3) a new address that already has an account gets a plain
  "already has a MeasureOne account" answer, **against** the recommendation of the same answer as any
  address (she weighed the clearer wording over not revealing who has an account; accepted while accounts
  are by invitation, to be reconsidered before open sign-up: Owner, Pass 135; **changed in Pass 135, 2026-11-12: the screen no longer says so**). **Choices beyond the card,
  named so the owner can strike any:** (a) **the password is checked by the app, not the database.** The
  function can't see a password, so the re-sign-in guards an unlocked device and nothing more: a stolen
  sign-in could call the function directly. A server-side "recently signed in" check on `auth.sessions` was
  considered and left out (more server code than Design D allows, and untestable here); (b) no password for
  **Change email**, because the link that must also be opened at the old address already stops a stranger;
  (c) a failed delete is read back before anything is said (still there, gone, or "can't tell" with how to
  find out), the honesty `describeSignOutAll` already shows; (d) the device record's entry for a deleted
  account is left alone (inert: filed under an id that no longer exists); (e) the delete warning mentions the
  owner's separate daily backup in one sentence, `DELETE_BACKUP_NOTE`, to be made exact by Pass 131 and 133;
  (f) the security script gained a seventh group and **now deletes its own throwaway account A**, so it is the
  last group; (g) only the two new buttons are on the welcome screen (Change password and Sign out of all
  devices stay in Settings). **Alternatives ruled out:** an Edge Function for the delete (Design D); keeping
  the dashboard as the only way to change an email (the by-hand replacement of the account has never been
  rehearsed); clearing this device's pieces too when the account is deleted (the owner's answer 2). **Found on
  the way:** the stale line in the Account panel ("isn't available in the app yet") and its mentions in the
  docs; and that a hash-only change of the address does not re-read a link in the same page (a test-rig
  detail, not an app bug). **Seen working on the test project's preview, 2026-11-06 (the owner's Change email trial):** both banners, signing
  in with the new address, the old one refused. **Still open, logged and not fixed:** no
  server-side password check; no email telling the person their account was deleted; other devices' failing
  uploads until their sign-in ends; the hidden-prompt test of the script. **Added after a review the same
  day (the owner agreed):** (h) the security script refuses, before signing in, any account whose address
  doesn't start with `rls-check`, because "holds no data" cannot tell a newly invited person's empty account
  from a throwaway and the last group deletes account A. 1,736 tests; 8 deliberate breakages of the new logic,
  5 of that guard and 12 broken versions of the database in the script's tests, all caught.

- **Pass 131 — other people's data: backups that expire, a real restore, the plan question (2026-11-06).** Built as Phase 3
  Design F, in a new private repository, `Chopinbby/measureone-backups-v2`; no app code and nothing on the live site. Design
  and facts: [Accounts-and-Backend.md](Accounts-and-Backend.md#other-peoples-data-backups-that-expire-pass-131).
  **The owner's answers (2026-11-06):** keep copies **30 days** (she asked about 15; the reasons to keep 30 were modest: time to
  notice a quiet problem, matching the app's 30-day Recently deleted list and the email service's 30 days; she kept 30), stay on
  the **Free plan** through invitations, and add a **daily keep-awake request** (she said she would probably keep the project
  awake herself too). **Decisions inside that:** (a) the daily copy is an **expiring artifact**, not a git commit, so no personal
  data enters git history and the stated time needs no history rewriting; the repository's own artifact-and-log retention is
  capped at 30 days as a second lock; (b) a **fresh repository** rather than cleaning the old one, which retires the first commit
  (it holds Supabase's sign-in tables) and the secret is added again; the old one keeps running until the owner deletes it after
  about 3 green runs of the new one; (c) the backup job's old alarm, "any drop in the counts fails the run", is replaced by a rule
  (`check-counts.sh`) because **Delete my account (Pass 130) made a drop normal**: an account deleted is noted in
  `LAST_BACKUP.txt` and passes, rows vanishing with no account deleted still fails, as does every account gone, more than 3
  accounts in a day, or more libraries gone than accounts; the 3 is a guess and a known false alarm remains (a deletion and an
  invitation on the same day); (d) the note carries **counts only, never an email**; (e) the keep-awake request is anonymous, reads
  nothing private, and counts a 401 with `42501` as healthy, because production answers exactly that to an anonymous read
  (checked 2026-11-06); it has no secret and no permission; (f) a monthly **issue** assigned to the owner is the reminder (GitHub
  notifies on assignment), not a calendar entry or a scheduled app message; (g) the id swap is a tested tool that **refuses** rather
  than guesses; (h) `DELETE_BACKUP_NOTE` is **not** changed in this pass (it would reach the live site and would be untrue until the
  old repository is gone): Pass 133 makes it say "about 30 days". **Alternatives ruled out:** pruning the old repository's history
  on a timer (Design F, fragile; a rewrite is not a full erase), GitHub Releases with a clean-up job, a one-commit repository
  force-pushed daily (leaves one day), a 15 or 60 or 90 day window (30 chosen), Supabase Pro now ($25 a month: no pause and 7 days
  of backups; revisit at 135), an outside uptime service for the pause (Pass 132's), a calendar reminder only (nothing would check
  it was kept), leaving the counts alarm as it was (every leaver would have raised an emergency). **Honest limits:** Supabase does
  not say whether such a request counts as activity or whether automated pings are acceptable (its pages say a few database
  requests a day are usually enough and that API calls count); the SQL Editor's handling of a 200 KB paste was untried when built and
  **was then tried by the owner in the test project (2026-11-07) and worked, revisions kept**; the backup job's first run (2026-11-07) failed
  on a wrong password in the secret (nothing copied), then went green after she re-added it. **Found on the way:**
  Supabase's current pausing page says a paused project can be restored for up to **a year**, not 90 days; and that Pass 130 had left
  the backup alarm wrong. **Seen:** the id swap and the restore drill on the real latest backup in a scratch Postgres (all 25 pieces
  and the technique library identical; the old id sees none); the keep-awake job green on GitHub against production. The backups
  repository's 9 test groups pass, with 85 deliberately broken copies caught (25 + 13 + 16 + 5 + 17, and 9 for the one-time reminder) plus 8 broken restores. **Added while
  preparing her restore trial (2026-11-07), because an account id was to be copied from a screenshot:** the swapped file now begins with a
  safety check that stops, loading nothing, unless the project holds each new account (id and email); it caught the right-project,
  missing-account, mistyped-id, wrong-email and empty-project cases in a real Postgres engine, and it would have refused a paste into
  production. **Found on the way:** the test project already held an account under her production email, so matching by email alone
  would have restored into it; the trial used `--rename` to the spare `+restore` account. **Added at her request, 2026-11-07:** a one-time
  reminder issue on 2026-11-10 to delete the old backups repository, with the new repository's scheduled-backup count in it (chosen over a calendar
  event because she already receives GitHub's assignment emails, which the trial confirmed; the old repository stays until then so there is
  a second copy while the new one proves itself). **Done 2026-11-10:** the issue opened that day reading 3 succeeded, 0 failed, and the
  owner deleted the old repository the same day.

- **Pass 132 — alarms: an outside check, Supabase's usage emails, and a "Report a problem" link (2026-11-07).** Built as Phase 3
  Design G; one small app change (the link), the rest are the owner's dashboard steps. Design and facts:
  [Accounts-and-Backend.md](Accounts-and-Backend.md#alarms-pass-132). **The owner's answer:** go ahead on the plan as outlined (the
  three things, the link in Settings and on the welcome screen, a note with no piece data). **Decisions inside that:** (a) the link is a
  plain `mailto:` to hello@measureone.app, so the person's own email app sends it and nothing passes through a server of ours or an
  outside service; (b) the note carries **only the host and the browser's name text**, which is one thing more than the "address and
  version" proposed in chat (the app has no version to give, and a browser name is what separates a phone-only bug from a general one),
  both shown in the draft and deletable; the function reads only those two inputs, so a piece cannot leak in by a caller's mistake, and
  tests pin that, plus no way for a value to start a new line or a `cc=`/`bcc=` field; (c) the link is on the welcome screen and in
  Settings, shown signed in or out and with or without an account service, with the address as plain text beside it, because a mailto
  link does nothing on a device with no mail app; (d) **UptimeRobot** is the recommended outside check because it is the only one of
  three whose own terms plainly allow a for-profit project (Better Stack's free tier is "for personal projects"; StatusCake's terms say
  "personal use" and "business" in different clauses), and the app may be sold; (e) the account-service monitor puts the **publishable** key
  **in the address** (`/auth/v1/health?apikey=...`, tested to answer 200 with "GoTrue" in the body, and 401 without a key) because a free
  plan may not allow custom headers; the key is public by design and the secret key goes nowhere; (f) two **keyword** monitors (the word
  the page title holds, and `GoTrue`), so a 200 error page from either host does not pass. **Alternatives ruled out:** an in-app form
  (needs somewhere to send to and fails with the page); filling in the person's email, name or a piece name (Design G's point is reports
  without piece data); an error-reporting service (it would see error messages that can include piece names; revisit before Pass 135; **revisited 2026-11-12: still no**); a
  public status page; the backup job's daily emails alone (would show a pause after up to a day, and nothing about the site). **Honest
  limits:** the pricing pages read did not state that email alerts are on the free plan, that "back up" emails are sent, or the data
  region (confirmed in the dashboard at sign-up); a 5-minute interval; a paused project's answer to the health address was not tried;
  Supabase's usage emails cannot be triggered, so that is a read-back of a setting. **Found on the way:** this worktree's `node_modules`
  predated the account library (`@supabase/supabase-js` absent), so the dev server showed an import error until `npm ci`; the tests
  never noticed because no lib file imports it at the top. Not an app bug.
  **Status (2026-11-08):** merged as PR #94 (merge commit `a9835db`), live as `index-CYcwBRHX.js` on all four addresses. The owner's checks,
  all reported by her: the two monitors exist and their alert emails reach her inbox; Supabase's billing page names her own sign-in address
  as its "Email Recipient"; the link opened the mail app on her computer and her phone and the report she sent arrived; and she asked that
  the note end "Please don't include private information." (the first wording, "leave out anything private, such as piece names", read
  oddly; changed in the email and in Settings). **Not reported, so not recorded as seen:** that both monitors carry exactly the addresses and
  words above, whether an "it is back up" email arrived, and what the free plan allows. **A review at the end** found one false claim I had
  written (a code comment and the docs said the link works even if the page's script breaks; the app draws it, so a page that never loads
  shows none) and corrected it, and logged loose ends: see "Alarms (Pass 132)" under Open questions.

- **Pass 133 — a privacy policy and terms of use (2026-11-08, merged 2026-11-09).** Built as Phase 3 Design E: two plain static pages,
  short addresses through a new `vercel.json`, links everywhere a person signs in, one sentence in Choose a password. Design, the source of
  every sentence and the checks: [Accounts-and-Backend.md](Accounts-and-Backend.md#privacy-policy-and-terms-pass-133). **The owner's
  answers (2026-11-08):** (a) she is the only person behind MeasureOne and lives in Colorado, so the pages name "Naomi Fleishour, an
  individual in Colorado", are written in the first person, and choose Colorado law; **"MeasureOne, LLC" is not printed because no LLC
  exists** (she asked whether she must file a business to use that name; a company's name has to be a company's, and whether the product
  name itself needs a Colorado trade name filing is her adviser's question: the Secretary of State's FAQ lists a sole proprietor who uses a
  name other than their own legal name among those who file a Statement of Trade Name, and nothing more was settled); (b) yes to editing
  `DELETE_BACKUP_NOTE` (`lib/backend.js`, outside the card's file list), yes to holding the merge until the old backups repository was
  deleted, and yes to announcing changes that matter by email to account holders; (c) **age: option A.** Accounts stay 13 and older and no
  parental consent is built; younger students can use the app without an account, with an adult (without an account nothing entered is sent
  to the owner). Her first wording (younger students may make an account with adult supervision, with a promise to delete a child's
  account) was **not used**: it contradicted Phase 3 Decided 3 (13 and over; under 13 with a parent was ruled out because US children's
  privacy law, COPPA, needs verifiable parental consent first, which supervision is not, as far as is understood) and would have promised
  something nobody built; she then chose A; (d) at her request, three common-practice additions: "How I use your information" (ending "I do
  not use it for anything else"), a Do Not Track sentence and a security paragraph. **Alternatives ruled out:** "MeasureOne, LLC"; a cookie
  banner (nothing sets a cookie: read from the code and from the live headers); self-hosting the app's Google fonts (a code change outside
  the card; the policy says the app contacts Google instead); rights worded for the EU, UK or California (a lawyer's call, before the app
  is sold). **Decisions inside that:** the pages carry no script and make no outside request, so a visit tells nobody but their own host;
  the app links to `/privacy.html` and `/terms.html` (they also work on the dev server) and opens them in a new tab so a half-typed
  password survives, while the emails use the short addresses; "Report a problem" was added to the sign-in window (Pass 132's open
  question 4: taken as the default, she did not object); the Choose a password sentence shows in invitations and resets and never in
  Change password (Pass 135's checkboxes must replace it, not add a second ask). **Status (2026-11-09):** merged as PR #96 (merge commit
  `94e93c4`), live as `index-CJNfVn4Z.js`; the short addresses and the new sentences were read from outside and are there. **She merged
  before deleting the old backups repository**, so "about 30 days" is live ahead of the fact; only her own account exists, so no one else's
  data is held that way, but it must go before anyone is invited (**she deleted it on 2026-11-10; read from outside: 404**). Not done: the footer in the five templates in both projects. A check by
  Quincy Jones on 2026-11-09, before the merge, found nothing blocking (1,750 tests and the build pass, the em dash test fails when it
  should, the pages fit a 375 px phone in light and dark) and logged the loose ends under Open questions.
- **Pass 134 — inviting people, prepared (2026-11-11); nothing sent.** The first Phase 3 go-live: a checklist read from the real things, then one
  friendly person, then a quiet week, then small groups. No app code. The checklist, the readings, the SQL counts, the inviting routine and the
  step log are in [Accounts-and-Backend.md](Accounts-and-Backend.md#inviting-people-pass-134); the routine is also in
  [DEPLOYMENT.md](../DEPLOYMENT.md#inviting-people-pass-134). **The owner's answers (2026-11-11, "Go ahead" to five recommendations):**
  (1) **Pass 124 is not built: the automatic-update switch stays OFF by default for the first invitees**; a person turns it on by hand or presses
  Get changes; revisit before 135. **Why:** it matters only to someone with two devices, and building it is an app change (it touches
  `lib/accountSync.js`, `App.jsx` and the Settings default, with an explicit-OFF record) that reaches her real account at once. **Alternative
  ruled out:** building 124 first as its own pass, which delays inviting. (2) **The promise to email account holders about changes that matter
  (the 2026-11-09 open item) is kept by hand for the invitation stage:** the owner emails the invited people herself, from her own address,
  with Bcc, from a private list kept outside the public repository. **Alternatives ruled out:** building a way to email every account holder
  first (no broadcast in Supabase, nothing built; unnecessary for a handful of people); sending as `hello@measureone.app` (not clean on the Free
  plan, Pass 129). Reconsider before 135. (3) The note for invitees is given in chat and not stored in the repository (it is public and holds no
  drafts). (4) The date of each step is recorded in the docs, with no names and no addresses. (5) After a quiet week, groups of 3 to 5, a week
  apart. **Her approval of the privacy and terms pages**, which the checklist requires in her own words, was **given later the same day** ("the terms
  are approved"; "Go ahead" had not covered it). **Readings made from outside on 2026-11-11 (Claude):** all four addresses serve `index-CJNfVn4Z.js`; the domain
  answers 200 over HTTPS (Let's Encrypt, valid to 2027-01-30); the two pages answer 200, carry no script and read "Last updated: November 8,
  2026"; the five template files all end with the privacy footer; the account service's health address answers 200; the newest backup was 5 h 26 min
  old with 1 account, 25 pieces and 1 technique library, the artifacts expire after 30 days (retention cap 30), and the old backups repository
  answers 404. **Not read, the owner's:** the Site URL, the 24-hour link setting, the SMTP page, the dashboards' template text, the UptimeRobot
  dashboard, two-factor on Vercel and Supabase, the security script re-run and the SQL counts. **Found while preparing, logged, not fixed:** the
  24-hour link setting was set on 2026-11-06 and migration `0003` was run on production the same day with no recorded read-back, so it is read
  again; sending another invitation has never been tried; an account that has synced no piece has no importable file in the backup, so the
  "next day's backup includes its importable file" check needs the first person to add a piece; the SQL counts were written from the migration
  files and have not been run.
- **Pass 135 — open sign-up, built (2026-11-12); nothing switched on.** The second Phase 3 go-live (Design I), started on the owner's word that
  Pass 134 is done. A sign-up form in the sign-in window, a bot check, the confirmation link, the form hidden unless the account service
  accepts sign-ups, and the security script's check 36 changed. What was built, seen and not seen:
  [Accounts-and-Backend.md](Accounts-and-Backend.md#open-sign-up-pass-135); the order for switching it on:
  [DEPLOYMENT.md](../DEPLOYMENT.md#open-sign-up-pass-135). **The owner's answers (2026-11-12, "Go ahead" to eight recommendations and to the
  proposed wording), each with what it rules out:**
  (1) **The bot check is Cloudflare Turnstile, and it is on every window that makes a guarded call** (sign up, sign in, forgot password, and
  the password check before Delete my account). **Why:** Supabase's bot check is a setting of the whole project: once on, the service asks
  for the code on a password sign-in and a reset as well as a sign-up (read from its own server code and guide). A form with the check on
  sign-up alone would have locked every person, the owner included, out of signing in the moment it was switched on. **Ruled out:** the check
  on the sign-up form only (above); no bot check (Design I: nothing else stops automated sign-ups); hCaptcha, Supabase's other choice (not
  compared in detail; Turnstile was the card's recommendation, is free with no limit on checks, and usually shows nothing).
  (2) **The script on a project with the bot check on.** The test project uses Cloudflare's published test secret, which accepts its
  published dummy code, so the script runs there with `--dummy-token`. On production a real code can only be made in a browser, so the full
  run happens before the bot check is switched on, and a new `--bot-check` probe (no account, nothing written) proves afterwards that a
  sign-in and a sign-up without a code are refused. **Ruled out:** putting the test secret into production to run the script (real people's
  codes would be refused meanwhile); pasting a real code into the script (one use, five minutes, and the script signs in four times).
  (3) **Change email's "That address already has a MeasureOne account." is gone** (her 2026-11-06 choice for the invitation stage, logged then
  for this pass): a taken address gets the same screen as any other, reworded "If the new address can be used, ...". **Why:** with open
  sign-up anyone can be signed in, so anyone could ask. **Ruled out:** leaving it and logging it. **Limit, not hidden:** the service still
  answers a direct request plainly to a signed-in caller; only the screen changed.
  (4) **The form also hides when the confirmation email is not required.** **Why:** without it Supabase answers an existing address
  differently from a new one, so the one answer would be untrue, and anyone could make an account on someone else's address.
  (5) **Cloudflare's test keys on previews and the test project; a real widget only on production.** **Ruled out:** a real widget for
  previews (every preview address would need adding as a hostname). **Cost:** a preview proves the app's side of the check, not Cloudflare's.
  (6) **Free plans of Supabase and Resend at go-live; no error-reporting service** (132's open question, answered: it would see error
  messages that can hold piece names). Resend's 100 emails a day is the ceiling on sign-ups, resets and invitations together.
  (7) **Pass 124 stays unbuilt:** new accounts start with the automatic-update switch off.
  (8) **The promise to email account holders about changes that matter stays kept by hand** (134's answer, reconsidered as it asked). No
  head-count was set at which that changes. People who sign up themselves are in Supabase's Users page, not on her private list.
  **Choices made while building, each reversible, none asked first:**
  (a) **One answer, by allow-list.** The form says plainly only what is known not to depend on whether an address has an account (no
  connection, the bot check, sign-ups closed, an address or password the service won't take, too many requests from one network). Everything
  else, "too many emails" included, gets "Check your email to confirm your account." **Why:** a new address is refused under the hourly email
  limit and an address with an account is not, so a plain "too many emails" would let someone use up the limit and then read who has an
  account. **Ruled out:** saying every refusal plainly (leaks); a block-list of known leaks (a new kind of refusal would leak by default).
  **Cost, the same one Forgot password accepts:** a real person caught by a limit is told to check their email when none was sent.
  (b) **The settings request is made only by the welcome screen and the sign-in window, and never by a build with no site key**, so the merged
  app is exactly the old app until the site key is added in Vercel. **Ruled out:** asking at startup for every visitor.
  (c) **The two boxes are cleared when the form is left, and the button reports a missing box** instead of staying grey (on a phone the boxes
  can be scrolled out of sight).
  (d) **The widget picks its narrow shape under 300 pixels of room** (seen overrunning the window's edge at a 363-wide screen before this).
  (e) **"The bot check didn't pass. Reload the page and try again."** says reload on purpose: it is also the cure for a tab left open on a
  version from before the bot check, which sends no code.
  (f) **A bug from Pass 109 fixed:** the sign-in window opened by an expired link never listened for the sign-in, so the app looked signed
  out until a reload. Fixed here because expired links become common with confirmation emails. Inside `App.jsx`, one effect.
  (g) **The script's check count stays 43.** A check that "Confirm email" is on was considered and left out (logged below).
  (h) **Files beyond the card's list, each allowed by her "Go ahead":** `src/components/BotCheck.jsx` (new), `DeleteAccountModal.jsx`,
  `ChangeEmailModal.jsx`, `public/terms.html`. **A correction to the card:** it says the form reads "the same request 132's check uses";
  that monitor asks the health address, which says nothing about sign-ups. The form reads the settings address beside it.
  **Status (2026-11-12):** built, 1,795 tests passing, 31 of 31 deliberate breakages caught, every screen walked against a local stand-in
  with Cloudflare's test keys. Then (2026-11-13) pushed, previewed, and tried on the TEST project: the
  script 43 of 43 with `--dummy-token`, a real sign-up, email, link and welcome, and the footers pasted into both projects (see "Seen on real
  projects" in Accounts-and-Backend.md). **Merged 2026-11-13 (PR #100, merge commit `affeaec`); switched on in production 2026-11-14, and seen with the real Cloudflare widget then (see Accounts-and-Backend.md, Open sign-up).**

## Open questions

These are unresolved — don't treat the absence of a decision as an
oversight to silently fix; surface it instead.

- **Accounts groundwork — follow-ups found in the Passes 105–106 review
  (2026-09-28).** Logged, not fixed; none blocks building on either pass.
  Item 2 is resolved; 1 and 3–5 are still open.
  1. **Nothing enforces "never edit a piece in place."** Since Pass 106
     the save only writes a piece whose object changed (`diffPieceMaps`,
     `lib/storage.js`), so a piece edited in place would silently never be
     saved. The old save-everything effect used to mask that kind of bug
     by rewriting the piece on the next unrelated change. A search found no
     current case. Proposed: a CLAUDE.md "Rules that matter every session"
     bullet. See [Architecture.md](Architecture.md#state-management).
  2. ~~**Three docs still describe the old save-everything behavior.**~~
     **Resolved 2026-09-29, on request:** all three updated, plus
     Data-Model.md's two id examples, which still showed the pre-Pass 107
     format. What was stale: the SOW's §2 note from Pass 105
     ([SOW-Accounts-and-Sync.md](SOW-Accounts-and-Sync.md#2-current-state--whats-actually-in-the-codebase-today)),
     which counts six storage call sites (deleting a piece now goes
     through the save effect) and says the auto-save "rewrites every
     piece"; the AI-GUIDELINES lesson on
     [cleaning up test data](AI-GUIDELINES.md#cleaning-up-manually-injected-test-data-needs-a-reload-not-just-a-storage-write),
     which says the save effect writes every entry back; and the closed
     benchmark entry further down this list, which quotes the old effect's
     code. Doc-only.
  3. **An old piece's upgraded shape now reaches storage only when that
     piece next changes**, not right after loading (the old effect rewrote
     every piece once on load). Harmless locally: every load re-upgrades in
     memory, and the only two upgrades that produce a new value each time
     (a missing start date or save time) are still written back by
     `loadPiecesFromStorage` itself. **For Pass 110:** upload pieces as the
     app holds them after `validateAndMigratePiece`, not the raw stored
     text.
  4. **A failed removal of a deleted piece's storage key is still
     silent** (`removePieceFromStorage` swallows the error, as before Pass
     106), so the piece would reappear on reload with no banner.
     Pre-existing, not a regression.
  5. **An unverified claim in
     [Accounts-and-Backend.md](Accounts-and-Backend.md#open-questions)**:
     that the owner's own invitation and reset emails arrive only if the
     account uses the same email address as the owner's Supabase login.
     Inferred from Supabase's "project team members only" rule, not
     confirmed in its docs. Now that Phase 1's only account is the
     owner's own (decided 2026-09-29), Pass 109 settles this by sending
     that invitation and checking it arrives.
- **Accounts first backup (Pass 110) — follow-ups found in the review of the
  revision-counting rule and the backup module (2026-10-01).** Logged, not
  fixed; none blocks building on them. Found while the module existed but
  the button didn't yet, so items 2 to 4 were cheapest to fix then. The
  button is built now (same pass) and they are still open. Already checked,
  so these are what's left:
  the SQL in a real Postgres engine (18 of 18 checks), the database
  library's real requests, four real exported backups (including the August
  ones, in the older format) through the app's own loader and a real JSON
  column (all matched as data; compared as text, none would have), and the
  failure paths (a connection drop mid-upload, another device adding the
  same piece in the gap, 120 pieces, a deleted row, a full device storage,
  a 503).
  1. **A 5xx answer from the account service reads as "Something went
     wrong", not "couldn't reach the account service".** The library gives a
     failed request's error no HTTP status, so `isConnectionProblem`
     (`lib/backend.js`) only recognises a dropped connection, not a 503. The
     likely real case is a paused Free-plan project (idle for a week; the
     test project will pause between testing sessions). Nothing is lost and
     a message is still shown; it just doesn't say why. The library also
     retries a failed read three times first, so a down service takes
     several seconds to report. Pass 111's quiet status line is the natural
     place to tell "paused" apart.
  2. **"Ask first" (Design J) lives only in the button's code, not in
     `backUpDevice`** (`lib/accountSync.js`). A later caller (Pass 111) that
     forgot the question could upload a browser's pieces to an account by
     surprise. Proposed: make `backUpDevice` refuse unless the caller says
     the question was answered, or the device record already shows a checked
     backup to that account (`hasRecordedBackup`).
  3. **The result's detail line counts pieces only.** "0 added this time, 12
     already in your account" can appear on the press that just added the
     technique library. Wording only.
  4. **An unexpected crash loses the "some pieces may already be in your
     account" hint.** `backUpDevice` catches anything unexpected and reports
     the generic message, but `sentAny` lives inside the run, so it's gone.
     Rare: the library already turns a piece it can't send (a circular one,
     say) into an ordinary "couldn't be sent", checked.
  5. **A backup reads every piece's full data twice**, before uploading (to
     see what's there) and after (to check). Fine now (the 25 real pieces
     come to well under 1 MB, the biggest about 60 KB), too heavy for Pass
     111's automatic path, which should read only revisions and compare them
     with the device record's fingerprints.
  6. **A device-record entry whose revision isn't a finite number is dropped
     silently** (`cleanEntry`, `lib/accountSync.js`), so that piece would
     look never-recorded. The database sends revisions as numbers, so this
     is defensive only; coercing with `Number()` would remove the doubt.
  7. **After one backup, any later change on this device makes a second
     press report that piece as "already in your account and different,
     left as it is".** That's the card's rule (Pass 110 never overwrites),
     not a bug: the account copy is simply older than this device's. Pass
     111 keeps it current. **A constraint for Pass 111, from the same
     rule:** a piece that differs gets no entry in the device record on
     purpose (recording the revision it has now would let a later upload
     write over it), so Pass 111 must treat "a row exists but this device has
     no entry for it" as held, never as safe to upload over. The technique
     row follows the same rule.
     **Built in Pass 111:** a row with no device-record entry is held (see
     [Accounts-and-Backend.md](Accounts-and-Backend.md#keeping-the-backup-current-pass-111)).
  8. **The failure-path checks aren't committed as tests** (named in the
     review's "not verified" line, not one of its P2s). The committed tests
     cover insert-only, recording only what matched, a read-back mismatch
     and a dropped connection on the first read. A scratch script covered
     the rest: a drop mid-upload, another device adding the same piece in
     the gap (with different and with identical data), the technique row
     already there and different, 120 pieces (three pages per read), a
     deleted row, a full device storage and a 503. Worth turning into tests
     in `test/accountSync.test.mjs` when the pass is finished.
  9. **The app's other browser pop-ups have the same weakness.** Found when
     the first-backup question, which was a pop-up, did nothing on its first
     real try (reproduced by making the pop-up answer "No"; the real
     browser's behavior wasn't confirmed). Pass 110 moved that one question
     into the page, and left the rest. The app has 15 real
     `window.confirm`/`window.alert` calls (12 in `App.jsx`, one each in
     `ChecklistItem.jsx`, `SettingsTab.jsx`, `BpmZonesEditor.jsx`): End
     revival, Split a chunk, Mark as learned elsewhere, replace BPM zones,
     the splits-lost warning on a chunk-size edit, the two leave-before-
     logging guards, and the import and reschedule messages. In a browser
     that blocks or auto-dismisses pop-ups, a confirm answers "No" (the
     action silently doesn't happen, and a leave-before-logging guard would
     refuse to let the person leave) and an alert shows nothing. Worth
     deciding whether to replace them with one small shared in-page
     confirmation, or to find out which browsers actually matter.
  10. **A restore, or a second browser, will see every piece as "different",
      because importing a backup re-stamps `createdAt`.** Found on the first
      real run (2026-10-01). The account held 25 pieces uploaded from one
      browser. In a second browser, importing the same backup file gave every
      piece a new `createdAt` (`handleConfirmImport` sets `importedAt + index`
      on each new imported piece, a deliberate existing rule: imported pieces
      are "created now, in this browser"), so the first press there listed all
      25 as "already in your account and different" and added nothing. The
      only field that differed was `createdAt`; the technique library differed
      only in its daily list and `updatedAt`. Pass 110 did the right thing (it
      never overwrites), but a restore through the import flow (Pass 112)
      would make every restored piece differ from its account row the same way,
      and Pass 111's change detection would read each one as changed. Needs a
      decision before Pass 112: restore keeps the row's `createdAt` (an
      exception to the import rule), or the compare and fingerprint ignore
      `createdAt`. It isn't pure noise: `createdAt` orders movements inside a
      work.
      **Resolved in Pass 112 (confirmed 2026-10-03):** a piece from the account keeps
      the account's created date, and one that differs only by it counts as the
      same; importing from a file still re-stamps.
- ~~**The account copy has no backups of its own on the Free plan: revisit
  (raised by the owner, 2026-10-10; undecided).**~~ **Resolved 2026-10-12:
  option 2 (a free scheduled copy in the cloud) was chosen and built; see the
  decision above. Pro is deferred until the app earns.** The original note,
  kept for the record: The owner pointed out that
  this undercuts the point of accounts. Covered today: losing a device or a
  browser (every other device and the account hold a copy, and exported files
  are independent of all of them). Not covered: a bad change that gets copied
  everywhere (a bug, a wrong edit, an overwrite), or Supabase losing or
  deleting the project, because the account keeps only each row's latest
  version and the Free plan keeps no daily snapshots (checked on Supabase's
  backups page and pricing page, 2026-10-10: Free has no automatic backups and
  no dashboard backup; its advice is to export regularly with `supabase db
  dump` and keep copies off-site). Options, none chosen: (1) **Supabase Pro**,
  from $25 a month: daily backups kept 7 days, no pausing. (2) **Stay on Free
  and add a scheduled copy in the cloud** (researched 2026-10-11, a better
  version of the first idea of a dump on the owner's Mac): a free GitHub
  Actions job, run daily, saves a dated copy of the production data to a
  **private** GitHub repository (this repository is public, and Supabase's
  guide says never to back up to a public one). Two ways: Supabase's own
  `supabase db dump` recipe (needs the database password as a GitHub secret,
  and the *session pooler* connection string, since GitHub's runners can't
  reach Supabase's IPv6-only direct host; restoring means running SQL and
  re-pointing the rows at the new account's internal id), or a small script
  in `scripts/` that signs in as the owner and writes a file in the app's own
  backup format (needs the owner's login as a secret; restoring is the
  existing Import button). GitHub emails the owner when a scheduled run fails
  [corrected 2026-10-12: only once the owner has switched on Actions
  notifications, which she did that evening and confirmed with a deliberate failure;
  see the open entry on backups, item 6].
  Either would be its own small pass, with a restore rehearsed on the test
  project, and changes nothing in the app, Supabase or Vercel. Other free
  platforms checked (2026-10-11): none gives long free history together with
  sign-in and per-person security (Cloudflare D1 keeps 30 days of restore
  points free but is a bare database, Turso 24 hours, Neon about 6 hours,
  Firebase needs its paid plan), so switching would be a rebuild and is not
  recommended. (3) **Exported files
  only:** free and immediate, but they depend on the owner exporting (the
  export reminder nags after a day). Until one is chosen, (3) is the safety
  net.
- **Backups of the account copy (2026-10-12) — what is still open.** Logged, not
  fixed. **Pass 131 (2026-11-06) answers items 1, 2 (rehearsed in a scratch database, then tried by the owner in the test project, 2026-11-07), 4, 5 and the
  Node 20 part of 8 in a new repository; see "Pass 131" under Accounts and backend above.** (The list below is left as written.) (1) **The first backup commit** in the private repository (the only
  one; checked 2026-10-12: five sign-in tables, one INSERT each, none in any later
  copy), made before the fix, holds Supabase's sign-in tables: an email, a password
  scramble, the devices and network addresses of sign-ins, and the session keys. The
  owner signed out of all devices on 2026-10-12 (cancels the keys) and, on Claude's
  recommendation, **chose not to rewrite the history**: GitHub's guide says a rewrite
  alone is not a full erase (the old commit stays reachable by its address until
  GitHub Support cleans up, and Support helps with sensitive data only when changing
  the credential can't fix it), that once keys are cancelled a rewrite may not be
  warranted, and a rewrite renumbers every later backup. What is left is the
  scrambled password: **changing the account password retires it**, and the owner
  reports having done so the same evening (not verifiable from outside). The
  repository is private with no other collaborator, no forks and
  no pull requests. Revisit for a clean slate: it is days old, but a fresh repository
  means adding the secret again. (2) **A restore
  inside a real Supabase project has not been tried** (the SQL Editor's handling of a
  200 KB paste and of the `SET session_replication_role` line); the drill uses a
  scratch copy of the same engine. (3) **The secret is the database password**
  (full access): rotate it if it is ever exposed. (4) **Phase 3:** the privacy
  policy has to cover this copy, and an exact rebuild with many accounts means
  inviting each person again (their passwords are not saved). (5) **The drill is
  manual** (suggested monthly); nothing reminds anyone to run it. (6) **Failure
  emails were unconfirmed and appeared to be off (found 2026-10-12); now confirmed.**
  GitHub's own page shows the Actions notification setting as "Don't notify" until
  changed, and GitHub held no web notification for any of five failed test runs, so
  every statement that "GitHub emails the owner" was unverified. The backups README now
  says so and gives the steps. **Confirmed the same evening:** after the owner switched
  it on, a deliberate failure (the second check by hand with a limit of 0; a limit of 1
  passes right after a backup) raised a GitHub notification and an email, which landed in
  the Updates tab of the owner's Gmail. No longer open; repeat that test now and then. (7) **The timer is best effort, and a
  late or skipped day sends no email.** The first scheduled run started about 9 hours 40
  minutes after its slot; GitHub says some runs may be dropped when it is busy. Covered
  by the second check (over 36 hours old, or unreadable, fails), which uses the same timer
  and so can't see GitHub itself being down; an outside alarm service could, at the price
  of another company in the loop (not added). (8) **GitHub's notices (2026-10-12):** the
  `ubuntu-latest` label moves to Ubuntu 26 from 2026-10-19, and the pinned
  `actions/checkout` and `supabase/setup-cli` target Node.js 20, which GitHub is
  retiring (forced onto 24 for now). **Done the same evening, on the owner's yes:** both
  workflows pinned to `ubuntu-24.04` (the system the job had been passing on), tests
  added that fail on `ubuntu-latest`, both jobs run green by hand, and the "latest is
  moving" notice gone. **Still open:** updating the two pinned actions to versions that
  run on Node 24, on purpose, with the tests and a by-hand run after (nothing has broken;
  GitHub forces them onto 24 meanwhile).
- **Accounts at go-live (Pass 114, 2026-10-10) — what is still open.**
  Logged, not fixed; the owner is the only account, which keeps all of it
  low-risk. Each item's detail lives in
  [Accounts-and-Backend.md](Accounts-and-Backend.md) ("Found in the review
  before the merge" under Setup (production project), and "For later passes"
  under Passes 111, 112 and 113).
  1. **From the Pass 114 review:** the hidden key prompt no longer trims a
     stray space (a visible but confusing refusal; a one-line fix); the
     script's own tests (a stand-in database, 13 deliberately broken versions,
     a terminal test of the hidden prompts) ran from a scratch folder, are not
     committed, and the script is not in `npm test`; the script knows only the
     two tables, so a migration that adds one needs its checks added; and
     some things could not be verified before the merge (the two Vercel
     Production values, how Instant Rollback and Redeploy treat the branch
     address, that an invitation lands on the Site URL on production). All but
     the Instant Rollback and Redeploy question were checked after the merge
     (2026-10-10); how those two treat the branch address is still untested.
  2. ~~**From Pass 111:** a false hold is still possible, and the status line
     still shows one message at a time (both left on purpose, see above).~~
     **Resolved in Pass 115:** an upload attempt notes what it's about to send
     (`sent`), and a refused row equal to a recent send is adopted instead of
     held; the status line shows the held message and the normal line together.
     See [Accounts-and-Backend.md](Accounts-and-Backend.md#same-and-changed-you-can-trust-pass-115).
  3. **From Pass 112:** a combine the person declines is offered again on
     every Get changes (Pass 122b; **resolved**); ~~two devices that both use the app often hold
     each other's technique library (its per-device parts are in the shared
     row)~~ **the `updatedAt` part is resolved in Pass 115** (it no longer counts
     as a change; today's list and the walk position still do; Pass 118 decided how
     those merge, as an engine only, see its entry above); a name match with a blank composer can combine two
     different pieces (Pass 122b; **resolved**); ~~there is no "undelete" (Pass 122)~~ **resolved in Pass 122**
     ("Keep it", and "Recently deleted" for 30 days); a merge clears the
     piece's reschedule marker; and ~~`mergeSessionArrays` compares sessions as
     text, so key order matters~~ **resolved in Pass 115** (compares content;
     the workaround in `lib/accountSync.js` is deleted).
  4. **From Pass 113:** the email-change "replace the account" steps have never
     been rehearsed; "Sign out of all devices" can be reported wrongly if the
     service rejects this device's own sign-in (and other devices keep working
     until their access token's hour is up); the "sign in again first" prompt has
     only been seen against a stand-in; `lib/backend.js` has no tests; the
     leaked-password check is Pro-plan only.
  5. **From Pass 117** (the merge engine; nothing uses it yet): call 1 in the Pass 117
     entry above was changed at the user's request (2026-10-14, "fix the gap
     properly"); **calls 2 to 5 were put to her as direct questions and confirmed as
     built on 2026-10-15** (identical splits count as agreement, "last logged" is
     worked out from the merged sessions, days to learn is never a conflict, and a piece
     with no record asks once the old way), and six open issues are logged separately in
     [Merging by part: what is still open](#open-questions) (the next entry).
  6. **Not built:** Phases 2 and 3 (see [Roadmap.md](Roadmap.md)).
- **Merging by part (Pass 117): what is still open (logged 2026-10-13, nothing
  here is built).** The engine is `lib/pieceMerge.js`; the design is
  [Algorithms.md](Algorithms.md#merging-by-part-pass-117) and what was decided is the
  Pass 117 entry under "Accounts and backend". These came out of building and testing
  it. The scheduler gap the pass's required test found is **fixed** (see that entry), not
  open. Each item says what it is, how it was seen, what is proposed, and who owns it.
  1. **Resizing a piece against a difficulty or section edit leaves an inconsistent
     kept piece.** Settings' measure-count field rewrites `totalMeasures`,
     `measureDifficulty` and `sections` together (`BasicsFields.jsx`: `resizeDifficulty`,
     `resizeSections`); the engine treats them as three separate parts. **Seen** with a
     probe: one device resizes 32 to 36, the other changes one measure's difficulty; when
     the merge runs on the tweaking device the kept piece says 36 measures with a
     32-entry difficulty list (`weightedDifficultyFromArray` reads the missing measures
     as easy, silently). It is reported as a conflict on `measureDifficulty`, never
     hidden, but the piece kept until it is answered is inconsistent. **Proposed:** the
     piece's size travels as a unit. If either side changed `totalMeasures` and the other
     changed `measureDifficulty` or `sections`, the three are one conflict, this device's
     whole set kept (never a mix); with no resize involved they still merge separately.
     About 10 lines in `lib/pieceMerge.js` next to `STRUCTURE_FIELDS`, unit tests, and a
     "resize" edit in the simulation (it must mimic `handleSavePiece`: the two resize
     helpers, `splitPointsAfterStructureEdit`, `migrateOrphanedProgress`, the marker
     cleared; none of the simulation's edits resizes today). **Cost:** that rare
     combination becomes a question. **Alternative, not recommended yet:** merge the
     difficulty list measure by measure. **Owner:** none yet; cheapest before Pass 120
     wires the engine in.
  2. **`sortOrder` and `createdAt` are parts, so they can conflict.** Two devices that
     each reorder the piece list would conflict on a display-only field, and Pass 121
     would have to ask about it. **Proposed:** the engine never conflicts on them: keep
     this device's `sortOrder` (it is display arrangement, as Pass 32a's import choice
     already treats it), and for `createdAt` follow Pass 112's decision (the account's
     created date wins). Whether the sidebar order should sync between devices at all
     is the user's call. About 3 lines plus tests. **Owner:** Pass 121 is the natural
     home; it can be done earlier in the engine. **Resolved in Pass 122b:** the engine never
     conflicts on them (`SOFT_PARTS`); the owner decided the order follows her between devices
     (so the engine does not keep "this device's" order, as proposed here); when both devices
     reordered, the account's order won (`softWins`), and later the same day the owner chose
     "the most recent reorder wins" (see the Pass 122b entry above): a dated note decides, and
     `softWins` only settles what nothing can date.
  3. **Other snapshot-like parts may have the marker's problem; revival is untested.**
     A reschedule marker is a snapshot of progress taken at one moment (see the Pass 117
     entry). `revival.plan` is another (computed from progress and the reassessment
     ratings). Nothing in the simulation starts or finishes a revival, so a merge of "A
     starts a revival" against "B logs sessions" has never been run. **Proposed:** add
     "start revival" and "finish reassessment" edits to the simulation and read the
     merged piece the way Today's Practice does; then either nothing, a scheduler
     tolerance like the Pass 117 one, or a group rule. **Owner:** none yet; needs doing
     before Pass 120.
  4. **A piece with no recorded "before" snapshot asks, and Pass 120 must handle that.**
     The engine answers `status: "ask"`, `reason: "no-base"` for a piece recorded before
     Pass 117 that had changes waiting at upgrade time, and for one whose last sync was
     an adopted row that is only an earlier version of this device's own copy (those
     entries have `parts` only after the next confirmed upload). **Needed:** Pass 120
     routes "ask" to Phase 1's whole-piece flow (today's "Get changes"), not to an
     error or a silent keep. Not a bug; a requirement on 120.
  5. **A re-placed chunk that is already done still shows, unchecked, on its new day.**
     After Pass 117's scheduler fix the merged day no longer reads "behind" because of
     it, but `movedIdsForDay` still returns nothing for a day at or after the marker's
     day, so Day view, Timeline, Week view and Master Agenda list the chunk as a task.
     Logging it again would add a second session. Only reachable after merging two
     devices. **Proposed (low priority):** hide such ids on those days, and make a day
     whose only items were hidden read as "Nothing scheduled" rather than "Tasks
     rescheduled" (`classifyDayEmptyState`). **Owner:** none.
  6. **(Minor) The device record grew from 2.2 KB to 50 KB for the 25 real pieces.**
     36 to 86 parts a piece, about 2 KB a piece, written whole on every confirmed
     upload (reading it costs about 0.17 ms). **Option:** one 53-bit hash per part
     instead of two (31 per cent smaller on these pieces), declined for now because a
     false "unchanged" in a merge decision is the worse error. Revisit if the technique
     library (Pass 118, which added 14.5 KB for the owner's 48 scales) adds parts or the record
     starts to matter.
- **Merging the technique library (Pass 118): what is still open (logged 2026-10-13,
  nothing here is built).** The engine is `lib/techniqueMerge.js`; the design is
  [Algorithms.md](Algorithms.md#merging-the-technique-library-by-part-pass-118) and what
  was decided is the Pass 118 entry under "Accounts and backend" (its nine calls were
  answered by the user on 2026-10-15). Each item says what it is, how it was seen, what
  is proposed, and who owns it. Items 1 to 8 were logged 2026-10-13; item 9 is the first
  live sighting, 2026-10-15.
  1. **Two scales added apart for the same key stay two.** One device adds F major, the
     other adds F major before they sync: the library then has two (different ids). Seen
     in a unit test (documented, not a bug in the rule). **Proposed:** a "combine" step
     in the same family as Pass 112's combine for pieces, matching with the backup merge's
     own `sameTechniqueItem` (form, key as spelled, minor form, octaves, hands), choosing
     the id already on today's list or most practiced, and re-keying `methodLastUsed` and
     the tasks. **Cost:** the re-keying (about 30 lines and tests) and a question when
     both have history. **Owner:** none; it belongs with Pass 121's questions, or to the
     Library (a "same as" suggestion) if it turns out to happen in real use.
  2. **Two lists built apart on the same day add up to more than `scalesPerDay`.** Both
     devices open the app on a new day before they have synced and each builds a list
     (identical when they hold the same state, different when they don't). The merge
     keeps every task. **Proposed:** when neither side has done anything on the day, keep
     the account's list only; otherwise keep every task that is done or that the account
     has, and trim the rest to `scalesPerDay`. About 15 lines in the same-date branch and
     tests; the simulation already builds such lists. **Owner:** none yet; cheapest before
     Pass 120.
  3. **"Scales per day" is one setting for the whole account.** The card deferred a
     per-device setting. With it shared, a change on one device replaces the other's
     (the account's wins on a conflict, with a notice). **Owner:** the user's call
     whether it should be per device (and then it leaves the parts, a smaller engine).
  4. **The walk steps once for two days when two devices each did a task for a different
     day before syncing.** Left on purpose (see call 7). **Proposed if it matters:**
     count a step per distinct day by keeping each day's first step note, which means
     keeping the earlier day's list long enough to read them. **Owner:** none.
  5. **`"identical"` by parts is not "the same fingerprint" (a requirement on Pass 120).**
     A method switched on and off again leaves an entry that holds the defaults. The
     parts call two such libraries identical; `techniqueFingerprint` still tells them
     apart. Pass 120 must treat `"identical"` as in sync (record the account's revision,
     don't upload) rather than expect the fingerprints to match, or a harmless extra
     upload ping-pongs between devices. Pinned by a test. **Owner:** Pass 120.
     **Status 2026-10-19: met, but only after Pass 120's own review.** Pass 120 first
     shipped without it and, with the switch on, two such devices re-uploaded the library
     to each other (account revision 2 to 10 in eight rounds, nothing changing). Fixed in
     `applyAccountMerge` (an automatic apply records the fingerprint of the library it keeps
     when that equals the account's by parts); three tests, two of which fail without it.
  6. **`App.jsx` does not record technique parts at startup yet.** `withTechniquePartsRecorded`
     is built and tested; calling it is one line beside the startup step for pieces
     (`withPartsRecorded`), and `App.jsx` was outside this pass's list. Until it is
     called, a library recorded before this pass gets its parts at its next confirmed
     upload and the engine answers `"ask"` for it. **Owner:** Pass 120. **Status
     2026-10-19: done** (the startup step in `App.jsx` calls it).
  7. **The merge's notices have nowhere to show.** `notices` carries the sentence to
     show (and which scale or setting it is about); nothing displays it. **Owner:** Pass
     120 (where the merge is called) or 121 (where the question is asked). **Status
     2026-10-19: still open.** Pass 120 calls the merge and drops `notices`, so a value of
     this device's that the account's replaced (octaves, hands, a setting) is replaced with
     no message. Pass 121's "most recent wins" changes the rule they describe.
  8. **The device record grew again.** 260 parts, 14.5 KB, for the owner's 48 scales, on top
     of the pieces' 50 KB: about 65 KB written whole on every confirmed upload (the
     earlier "revisit if the record starts to matter" note, item 6 of the Pass 117 list
     above, still stands). The parts that grow with use are the practiced dates (at most
     14 a scale: the app keeps two weeks) and each method's last-used date on each scale
     (at most 13 a scale; 40 of the 260 today). A library that has used every method on
     every scale would be about 48 times 13 parts, roughly 40 KB. **Option if it
     matters:** one 53-bit hash per part instead of two, declined for the same reason as
     there.
  9. **First live sighting of a held technique library (2026-10-15): it cleared with
     nothing to merge, and the hold did not clear itself.** Minutes after the Pass 118
     deploy the owner's desktop showed "The technique library changed on another
     device. Everything else backed up 1 minute ago." (the status line, and the red
     banner with Review). **Cause, found by asking:** her phone had the live site open
     and she hadn't thought of it (she closed it afterwards). The deploy changed the
     whole-library fingerprint (Pass 118 stores `lastCheckedAt` on each scale), so both
     devices had a reason to upload the library once; one went first, the other's
     upload was refused, and the refusal was judged "differs" because today's list and
     the walk position are per device but sit in the shared row (the known two-device
     hold, [Accounts-and-Backend.md](Accounts-and-Backend.md#restore-get-changes-and-settle-pass-112),
     "For later passes", item 3). **How it cleared:** she pressed Review. No question
     was asked and the whole result was `Cleared "changed on another device" on 1 item.`
     with the status line `Backed up 6 minutes ago`: no "Technique library merged (...)"
     line and no "N changes waiting". Run on made-up data with the app's own functions,
     that is exactly what Review shows when the two copies already match at the moment
     it looks; when the account's copy holds anything new, the merged line and "1 change
     waiting to back up" follow. So the hold was real when it was set and spurious by
     the time it was settled, and nothing in the app notices the difference: it stays
     until a person presses Review. **Inferred, not seen:** that the phone uploaded
     first, and what differed at that moment (most likely today's list, which two
     devices that haven't synced build from different states). The device record keeps
     a fingerprint, not what differed, so neither can be read back; the technique row's
     revision count in the dashboard would show how many uploads landed. **The hand-off
     after the deploy named only the clean outcome** ("Backed up just now", maybe "1
     change waiting" first). A second device open at deploy time can instead produce
     this banner, and the next note should say so. **Proposed:** (a) **a hold
     re-judges itself.** While something is held, when the account's revision for it
     moves (Pass 116's light check already reads it), read that one row and give it the
     same judgement an upload's refusal gets (`judgeRefusal`); if it now matches, clear
     the hold quietly and record the revision. Keep holding only while the copies truly
     differ. One extra read, only while held. (b) **A change of fingerprint form
     shouldn't make every device upload.** Keep the previous form's fingerprint
     function and a form number in the record: if an entry equals the old-form
     fingerprint of the library as it is now, nothing changed since the last sync, so
     rewrite the entry in the new form and upload nothing. That removes the "everyone
     uploads at once after a deploy" collision for any pass that changes
     `canonicalTechnique`, `canonicalPiece` or `techniqueForComparison`. (c) **Record
     what differed in the hold** (the names of the parts, never their values), so the
     next sighting can be diagnosed from the device record. (d) The standing remedy
     still applies: leave the per-device parts out of the comparison, or let Pass 120's
     engine merge them so the technique library rarely needs a hold at all.
     **Owner:** Pass 120 for (a), (c) and (d); (b) whichever pass next changes a
     fingerprint's form (or Pass 120, if it is cheap there). **Until then:** a device
     that was open during a deploy that changes a fingerprint may show this banner;
     Review is the way out and loses nothing. **Later the same evening the owner decided
     that disagreements are settled automatically, the most recent change winning item by
     item** ([When two copies disagree](#open-questions), below): that **subsumes (a)**
     (a refused upload is merged and sent again instead of held, so there is nothing to
     re-judge), and leaves (b), (c) and (d) standing.
- **Several tabs of one browser (Pass 119): what is still open (logged 2026-10-18; the
  first two are not built, the rest are known limits).** Design:
  [Accounts-and-Backend.md](Accounts-and-Backend.md#several-tabs-of-one-browser-pass-119).
  1. **A chunk-grid change in one tab against progress in the other can't be put
     together.** The engine's "travel together" case (the same as open item (i) under
     "When two copies disagree"). For tabs this tab's copy is kept, so the other side's
     sessions, keyed by the old chunk ids, are dropped; it is reported in the console
     only. A few milliseconds of window, but not settled. **Owner:** the owner's call
     (re-home by measure position, or hold).
  2. **The session fold is not shared.** `foldConflictedProgress` (`tabSync.js`, not
     exported) keeps both sides' sessions when the same chunk is logged in two tabs. The
     account path does not use it (Pass 120 holds a conflicting part instead; Pass 121
     decides). If 121 chooses "most recent wins" for a chunk entry it must move the fold
     into `pieceMerge.js` or sessions are dropped. (**Done in Pass 126.**)
  3. **A piece in use has changes not on disk until it is idle** (decision 5 above).
  4. **No catch-up when a tab regains focus.** A frozen background tab catches up at its
     next write or when it takes the lease.
  5. **The guard still has the cross-process delay of `localStorage` itself** (a tab can
     read a copy a few milliseconds old).
  6. **A dead lease holder is waited out for 30 s;** only a page that fires `pagehide`
     hands it on at once (a page closed by a test harness does not fire it).
  7. **If storage is full, the lease heartbeat can't be written, so no tab uploads.** The
     status line still says "N changes waiting", so it is not fully silent.
  8. **The first technique save after opening a tab is still unconditional** (nothing to
     compare with yet), so two tabs opened at the same instant could clash. Both write
     almost the same data.
  9. **A tab on the old version (a phone left open) ignores the lease and the tab rules
     until it is reloaded.** The revision rule still catches a clash.
  10. **Not verified:** whether a browser slows a tab that is out of sight enough to pass
      the lease to the visible tab; typing into a practice card (reps, notes) at the
      moment another tab's change arrives; Safari on an iPhone.
  11. **Pass 117 open items 1 (a resize against a difficulty edit) and 3 (revival)** are
      now reachable through a tab merge, in a millisecond-wide collision. Still open.
- **Changes from other devices arrive by themselves (Pass 120): what is still open
  (logged 2026-10-19, from the pass's own review).** The pass is built and live behind a
  switch that is off by default; the full list, with how each was seen, is under "For later
  passes" in [Accounts-and-Backend.md](Accounts-and-Backend.md#changes-from-your-other-devices-arrive-by-themselves-pass-120).
  **One real bug was found and fixed in the review** (not left open): with the switch on,
  two devices whose technique libraries were the same by parts but not by fingerprint
  re-uploaded the library to each other without end (Pass 118 open item 5, which named
  Pass 120 as owner, had been dropped). Still open, none touching stored data:
  1. **A hidden page skips the fresh look before an upload**, so a refusal and a hold are
     still possible when both devices are busy on one piece within a minute.
  2. **Two upload runs can overlap** during the fresh look (a focus or online event in that
     gap); expected harmless, not run.
  3. **A piece waiting because it is in use is downloaded again every minute.** (Pass 122
     saw it every 5 seconds while an upload round kept repeating; see
     [Accounts-and-Backend.md](Accounts-and-Backend.md#a-piece-deleted-on-one-device-is-deleted-everywhere-with-a-way-back-pass-122),
     found item 1.)
  4. **A failed automatic update leaves only a console line** (the "Press Get changes" line
     stays).
  5. **A stale plan that ends in a conflict is held a moment late** (needs a log, a
     conflict and an upload start inside ~100 ms).
  6. **App.jsx's wiring has no automated test;** not seen on the real preview.
  7. **Pass 118 open items 2 (two lists add up to more than `scalesPerDay`), 7 (the
     technique merge's notices) and 9 (a hold that re-judges itself)** are untouched and
     reachable on a real account now that the engines are called.
- **What the person said no to, and the reorder note (Pass 122b): what is still open
  (logged 2026-10-26, from the pass's reviews and the owner's first run on the preview).**
  The pass was merged and went live on 2026-10-27 (pull request 75, merge commit `0b53445`);
  the full list of found items is under
  "Found" in [Accounts-and-Backend.md](Accounts-and-Backend.md#what-the-person-said-no-to-is-remembered-and-order-follows-them-pass-122b)
  (items 1 to 22). The ones that need a decision or more information:
  1. **An unexplained "N pieces changed on another device" banner (seen 2026-10-26, NOT
     reproduced, NOT fixed).** On the owner's first run of the preview (a normal window and a
     private window, one test account, the automatic switch off) she dragged a piece up the
     list in several short drags, and the window she dragged in showed "2 pieces changed on
     another device" part-way through and, she thinks, no "Backed up just now"; the other
     window then showed the final order correctly after Get changes. A held piece means an
     upload was refused because the account's row had moved on since this device last saw it,
     so something else changed those two rows. **What was tried, locally, against a stand-in for
     the account service:** a list like hers (eight pieces, leftover pieces above the test
     ones), four to six drags in a row one to seven seconds apart, 300 to 600 ms of service
     delay, drags timed to land just as an upload run started, and two tabs of the same window
     dragging in turn. Every run uploaded cleanly with nothing held, and an idle second device
     changed no row. **Candidates, none confirmed:** another window or device still signed in to
     the same test account (the account is shared with earlier passes' checks and holds leftover
     pieces); a leftover piece another window had combined or deleted; something specific to the
     real service. **What would decide it:** the names the banner lists, what Review shows for
     them, and whether other windows or devices were open on that account. Nothing is lost
     either way (a held piece is never overwritten, and the reorder note travels in any
     changed piece), but if it is not a real change from another device it is a false alarm
     to remove. **Owner of the next step: the owner, who has the two facts.**
  2. **The piece list could not be dragged past its visible rows** (seen in the same run): a
     limit since Pass 32a, not part of this pass. **Built separately as Pass 125**, in its own pull
     request (the list scrolls by itself while a piece is held near its top or bottom edge;
     pull request 76, merged 2026-10-27, and the owner saw it work in Safari).
  3. **Several short drags touch more pieces than one long one** (a drag re-ranks every piece it
     passes). With the switch off, any piece another device changed meanwhile is held when
     this device's upload is refused (found item 16); Review settles it with "Nothing is left
     to decide". Not new, and made easier to see by reordering. Pass 124 (the switch on by
     default) and the automatic merge-before-upload soften it.
  4. **Two reorders made apart are judged by the devices' clocks, and a device on the previous
     version writes a rank with no note** (found items 17 and 18); and the other found items
     6 to 9, 12, 13, 15 and 19 to 21 stand as logged.
- **Technique practice — known gaps found in the Passes 99–100 review.**
  Items 1 and 2 are still open; 3–5 are resolved:
  1. **A check-off just after midnight lands on yesterday's list.**
     `App.jsx` re-reads the date on focus, on visibility, and once a
     minute, so for up to a minute after midnight `handleTechniqueComplete`
     still completes against the old `dayList` and records that practice
     under yesterday's date. The rollover then drops it as done.
  2. **A scale with missing fields is dropped for good on the next save.**
     `validateAndMigrateTechnique` (`lib/storage.js`) silently skips an
     item it can't read (for example, no major/minor), and the next save
     writes the library without it. The app itself never writes such an
     item; only a hand-edited save could. The corrupt-JSON copy
     (`measureone-technique-corrupt`) only covers a whole unreadable
     entry, not a single bad item. A task still pointing at a dropped
     item's id stays on the list, so the screens must handle a missing
     item (they do: the panel skips it). **Since Pass 104, importing a
     backup reports how many of its scales couldn't be read** instead of
     dropping them silently — but loading this app's own saved data still
     drops them without a word.
  3. ~~**Technique data isn't in backups yet.**~~ **Resolved in Pass 104**
     (see the Pass 104 entry in [Technique practice](#technique-practice)).
     Original note: `downloadBackup`/import only carried pieces.
  4. ~~**A check-off can't be undone.**~~ **Resolved in Pass 101, on
     direct request: built** (`uncompleteTask`, see
     [Algorithms.md](Algorithms.md#completing-tempo-and-octaves)). Original
     note: `lib/technique.js` had no undo, and
     reversing a completion would mean restoring the walk position,
     `lastPracticedDate`/`practicedDates`, the tempo, and each method's
     last-used date, none of which is snapshotted today. The mockup's
     check circle toggles both ways, so the screen pass needs a decision:
     build an undo (with a snapshot, like a piece session's
     `ladderSnapshot`) or make check-off one-way.
  5. **Two engine constants weren't in Research.md** (the "not two days
     running" spacing and the week-alternation start date). Added in the
     same commit as this entry; listed here so the Pass 99 summary's flag
     is closed.

- **Master Agenda's Status wording has two pre-existing quirks** (seen
  while building Pass 102, not caused by it, not fixed): the count isn't
  pluralized ("Light — 1 pieces scheduled"), and a day whose pieces add up
  to 0 minutes still reads "Light — 2 pieces scheduled" next to "Total
  planned 0m". Both live in `agendaStatusLabel` / the agenda's minute
  totals; worth a decision on wording if touched.

- ~~**A piece that's already been rescheduled once via "cram it into what's
  left" while its own plan was already fully elapsed can permanently stop
  being recognized as behind schedule — and "Reschedule all" then silently
  drops it forever, even though nothing about it ever got fixed.**~~
  **Resolved — turns out already fixed by Pass 70, never cross-referenced
  back to close this entry until a docs-accuracy pass caught the drift.**
  Originally found (not caused) while verifying the Pass 39 follow-up
  bulk-extend fix, by testing against pieces that had genuinely been
  through the *old* "reschedule into current plan days" button while
  already past their own plan. Root cause as originally diagnosed: that
  button packs every remaining chunk onto what's effectively a single day
  (`asOfDay`, clamped to the plan's last day), after which
  `computeScheduleStatus`'s "is this missed" test —
  `timeline.introducedDay[id] < currentDay` — compared that same clamped
  day to itself forever, so `missedCount` read `0` permanently and
  `planRescheduleForPieces` (which requires `missedCount > 0`) silently
  stopped including the piece.
  - **At the time, the user chose only "stop the trap from being created
    going forward"** (the single-piece dialog no longer offers "reschedule
    into current plan days" once a target date has fully passed) and left
    "make Reschedule all itself resilient to a piece already stuck this
    way" unbuilt, with two candidate designs on the table: switch the
    eligibility check to the simpler `remainingChunkIds.length > 0` signal,
    or repair `missedCount` itself.
  - **What actually shipped, one session later and for an unrelated
    reason:** Pass 70 (see [Scheduling](#scheduling) above), reworking
    "N chunks behind" into "N days behind," introduced
    `eligiblePieceContext`'s `cutoffDay` — bumping the eligibility cutoff
    one day past the plan's last day specifically once the piece is
    genuinely past its own calendar (`elapsedDay(piece) >
    timeline.days.length`). That's the second candidate design: it repairs
    `missedCount` at the source rather than switching what
    `planRescheduleForPieces` checks, so `missedCount`'s other consumers
    (the furthest-behind-first sort, the per-piece display) keep working
    correctly too, not just the boolean inclusion check. Nothing about
    Pass 70's own stated scope named this open question, so it was never
    linked back here.
  - **Confirmed by direct reproduction, not just re-reading the code:**
    rebuilt the exact scenario (a piece holding an old-style cram marker,
    200 days past a 10-day plan, nothing logged since) — with `cutoffDay`
    reverted to the bare `asOfDay` clamp, `planRescheduleForPieces` excludes
    it (`plans.length: 0`, reproducing the original bug exactly); with the
    real code restored, it's included with a genuine nonzero `missedCount`.
    Pinned down as a permanent regression test
    (`test/scheduling.test.mjs`, "a piece already crammed onto its plan's
    last day…") that didn't exist before this pass, which is exactly why
    the fix landing in Pass 70 was never connected back to closing this
    entry — nothing forced the connection to be checked.
  - **Nothing to migrate:** `eligiblePieceContext` is recomputed fresh on
    every read, never cached — a real piece already sitting in this state
    from before Pass 70 shipped self-heals the next time it's evaluated,
    no data fix required.
  - See [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan)
    for `computeScheduleStatus`.
- ~~Should Revival's "performance tempo override" field move into Settings
  (reusing the piece's existing target tempo) instead of living at the top
  of the Revival tab, and should "tempo ladder starting point" move to
  revival setup time (Wizard/`RevivalEntryModal`) instead of only being
  editable from Revival settings after the fact?~~ **Resolved by Pass 35 —
  never cross-referenced back to close this entry until now.** Raised by
  the user during Pass 24's copy audit, deferred as out of scope for that
  pass. The first half is moot: `performanceTempo` was removed outright by
  Pass 35 (see the decision above), not relocated — there's no field left
  to move into Settings. The second half is exactly what Pass 35 did:
  `tempoLadderStartFraction` is collected at `RevivalEntryModal` (revival
  setup time) and stays editable afterward from a "Revival settings"
  panel — see the Pass 35 decision above for the mechanics, and
  [Algorithms.md](Algorithms.md#revival) for how the field is read.
  **Where that panel itself lives moved twice more since, both same-session
  follow-ups on direct request, after this entry was originally written:**
  `RevivalTab` (true when this entry was written) → `SettingsTab` alongside
  Pass 87 → removed from the app entirely for one pass (Pass 88's original
  cut) → back in `SettingsTab`, where it stays currently (see
  [Revival](#revival) above for the full blow-by-blow). `RevivalTab.jsx`
  no longer exists at all (deleted, Pass 88) — current reality is
  `SettingsTab`, not this entry's original wording.
- ~~**`RecordingsEditor` and `DocumentsEditor` generate each new row's id
  from `` `rec${Date.now()}` `` / `` `doc${Date.now()}` `` — millisecond
  resolution, so two rows added in the same millisecond would share an
  id.**~~ **Resolved.** Both now append a random suffix —
  `` `rec${Date.now()}_${Math.random().toString(36).slice(2, 8)}` `` /
  the `doc` equivalent — the same pattern already used elsewhere in this
  codebase for exactly this concern (`App.jsx`'s import-merge id,
  `lib/works.js`'s `workId`). No lib-level regression test: both editors
  are `components/`, which the test suite can't reach (CLAUDE.md), and the
  change itself is a one-line id-format swap with no branching logic to
  exercise. **Not fixed as part of this pass, left as a known related
  gap:** `SectionsEditor`'s `addSection` (`` `s${Date.now()}` ``) and
  `BpmZonesEditor`'s single-add `addZone` (`` `bz${Date.now()}` `` — its
  own bulk-add path already appends an index suffix, per that file's own
  comment) share the identical narrow collision risk and weren't in this
  open question's original scope, so weren't swept in with it.
- ~~**Should a piece in maintenance get a genuinely forward-looking week,
  and therefore the due-in-N-days query that was scoped out?**~~
  **Built, the user's explicit choice over the narrower count-only
  alternative, despite the massed-practice concern that originally ruled
  it out.** Surfaced by Pass 22's week view (see the two decisions in
  [UX](#ux) above). Inside a bounded plan the week was already fully
  populated, because `timeline.days[]` holds every future day; past the
  plan it structurally couldn't be, since `computeDueReviews` only ever
  answered "due as of this date."
  - **The stated concern this overrides:** showing "due Thursday" invites
    practising it Wednesday — precisely the massed-practice behaviour
    spacing exists to prevent — and the ladder's due dates move as
    sessions are logged, so a week-ahead forecast can go stale before it
    arrives. Raised directly, not silently overridden: the user chose the
    full week anyway. Nothing about how due dates are computed or moved
    changed to accommodate this — the risk named above is accepted as-is,
    not mitigated.
  - **What shipped:** `computeDueOnDate(piece, chunkSet, date)`
    (`lib/maintenance.js`) — the due-in-N-days query, deliberately an
    *exact* `nextDueDate === date` match rather than `computeDueReviews`'s
    accumulating `<= asOfDate` — so a real backlog surfaces once (folded
    into today's cell, via the existing `computeDueReviews`) rather than
    re-appearing in every future cell after it. `WeekView.jsx`'s
    maintenance-mode branch now calls it for each of the 3 days after
    today, showing the same exact measure-range chips the in-plan week
    view already shows for New/Review — the full week, not a count. Days
    *before* today are unchanged (still `"—"`) — not part of what was
    asked; a forward week doesn't imply a backward one.
  - **Verified:** 5 new regression tests
    (`test/maintenance.test.mjs`'s `computeDueOnDate` describe block),
    including one confirmed to fail against a naive `<=` version of the
    query (proving the exact-match distinction actually matters, not just
    asserted). Live in the browser: a piece with one overdue chunk, one
    due today, and three due on the next three calendar days showed
    exactly that spread across the week grid — today's cell merged the
    overdue-plus-due-today ranges into one "Due" group, and each of the
    next three days showed only its own newly-due range, with the three
    days before today still reading `"—"`.
  - See [Algorithms.md](Algorithms.md#whats-due--the-live-maintenance-query)
    for the mechanism.

- ~~**Nothing prunes orphaned `piece.progress` entries after a piece edit,
  and it's undecided whether anything should.**~~ **Resolved: migrate,
  the option the discard/keep framing below flagged as most work but
  never ruled out.** Surfaced in Pass 20 while fixing the history crash
  (see [UX](#ux) above) — editing `totalMeasures`/`chunkMode`/
  `customChunkSize` regenerates practice-chunk ids (`c${start}`,
  `generatePracticeChunks`), leaving progress entries that no longer match
  any current chunk. `migrateOrphanedProgress(oldPiece, newPiece)`
  (`lib/chunking.js`) now runs on every Settings save
  (`App.jsx`'s `handleSavePiece`, comparing the live piece against the
  about-to-be-saved draft), reattaching an orphaned entry to whichever
  current chunk best overlaps its old measure range — the exact same
  object, just under the new id, so ladder state/sessions/BPM all survive
  intact, not just a stat.
  - **A heuristic, not a guaranteed-correct remapping — deliberately
    conservative about it.** There often isn't one right answer (chunk
    boundaries genuinely moved, so "the same content" can legitimately now
    span two new chunks, or two old chunks can collapse into one new one).
    Three rules keep it from ever doing worse than the pre-existing status
    quo (an orphaned entry simply stays orphaned, exactly as before this
    existed): never overwrite a new chunk that already has real progress
    of its own; never let two orphaned entries both claim the same new
    chunk (the earlier one by measure order wins, the loser stays
    orphaned under its own old id — not discarded, not merged); match by
    greatest measure-range overlap, ties broken by the earliest-starting
    candidate.
  - **Scoped to base practice chunks only** — transitions and combos
    derive their ids from practice-chunk ids (`t_${a.id}_${b.id}` /
    `x_${c.id}`), so remapping those too would mean applying the same
    heuristic a second time over a dependent id space; not attempted.
    Deliberate, bounded scope over solving everything at once.
  - **Verified:** 5 new regression tests (`test/chunking.test.mjs`'s
    `migrateOrphanedProgress` describe block), two confirmed to fail
    against a stubbed-out no-op version of the function. Live in the
    browser: a piece with `customChunkSize: 5` (chunks `c1`, `c6`, `c11`)
    carrying real ladder progress on `c6` and `c11`, edited down to
    `customChunkSize: 4` (chunks `c1`, `c5`, `c9`, `c13`) through the real
    Settings "Edit piece" → "Save changes" flow — confirmed `c6`'s entry
    reattached to `c5` and `c11`'s to `c13`, each with its original
    `practiceBPM` and session history intact, exactly matching the
    by-hand overlap calculation.
  - See [Algorithms.md](Algorithms.md#chunking) for the mechanism.
- ~~**Gate revival entry behind a piece being in maintenance — the
  practical contradiction is resolved (Pass 83); the originally-envisioned
  mechanism is not, and gating on the substitute has its own new gap.**~~
  **The new gap is resolved too, directly on the user's request, with the
  originally-envisioned mechanism itself** — a manual Settings control
  (`piece.markedLearnedElsewhere`, "Mark as learned elsewhere") that
  `isPlanActuallyComplete` (`lib/scheduling.js`) treats as an unconditional
  override, checked first, ahead of both the calendar gate and the
  per-chunk/`isPieceLearned` check. Because every behavior this session was
  worried about — Archive, "Start revival," the schedule banner, bulk
  reschedule eligibility, the Overview "Continue learning" →
  "Continue maintenance" relabel — already reads `isPlanActuallyComplete`
  (not a separate `piece.stage` field that would need threading through
  each one individually), setting the flag makes all of them agree at
  once: **the user's own framing, confirmed directly** — "the default
  result of marking a piece learned manually should be that it
  automatically enters maintenance mode, with the start revival button
  unlocked" — falls out of that one check for free, no per-surface wiring
  needed. Freely reversible from the same Settings control ("Undo — treat
  as still in progress"), no confirmation dialog, matching Pause/Archive's
  own low-ceremony precedent. Verified with 4 new regression tests
  (`test/scheduling.test.mjs`'s `markedLearnedElsewhere` describe block,
  confirmed to fail without the fix; `test/storage.test.mjs`'s migration
  backfill) and live in the browser: setting the flag unlocked Archive and
  "Start revival" and relabeled "Continue learning" to "Continue
  maintenance"; Undo reverted all three. See
  [Data-Model.md](Data-Model.md) for the field and
  [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan)
  for `isPlanActuallyComplete`. The rest of the original entry, now
  historical context for why this took the shape it did:
  Agreed in
  principle with the user (Pass 19 follow-up): the "Start revival" entry
  point should not be offered while a piece is still being learned.
  Revival would become reachable only once a piece is in maintenance; a
  piece finished away from the app would be moved into maintenance
  manually in Settings, and *that* transition would prompt the revival
  sequence — which is also what would place it on the Master Agenda under
  Revival.
  - **Why it's wanted:** starting a revival mid-learning currently puts a
    piece in a half-state. Master Agenda drops its learning card (the
    piece moves to the Revival subtab, losing its day-by-day detail),
    while the piece's own Today tab keeps showing the full learning plan
    unchanged — the suppression copy there only exists in the past-plan
    branch. So two surfaces disagree about whether that piece has daily
    work. Confirmed by manual verification (see the `isInRevival` decision
    above).
  - **What blocked it, and what changed (Pass 39):** "learned" *is* now
    both defined and queried — `isPieceLearned(piece, chunkSet)`
    (`src/lib/ladder.js`) computes "is every chunk at Holding" for real, no
    longer just prose (see
    [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented)).
    That resolves the *technical* blocker named here. Left unresolved by
    Pass 39 itself: `isPieceLearned` is a live derivation, not a
    first-class *persisted* piece state — nothing writes a
    `piece.stage`/`piece.mode` field a Settings control could set
    manually, which the "a piece finished away from the app would be moved
    into maintenance manually in Settings" half of this design explicitly
    needs.
  - **What Pass 83 actually did, and why it counts as resolving the
    *contradiction* without building the *mechanism* above:** rather than
    wait on a persisted `piece.stage` field, both "Start revival" buttons
    and all three of `computeRevivalTriggers`' conditions were gated
    directly on the already-existing `isPlanActuallyComplete(piece,
    chunkSet, timeline)` live derivation (see the decision in
    [Revival](#revival) above). For a piece that completes its plan the
    normal way — every scheduled item logged at least once, or (minutes
    mode) every chunk at Holding — this achieves exactly the stated goal
    with zero new persisted state: revival becomes reachable automatically
    once the piece is actually done, no manual Settings step required.
    The "three existing behaviours to reconcile" below are resolved as a
    result, not worked around:
    1. The Wizard's direct-to-revival-at-creation path (pieces learned
       before the user ever had this app — see the decision on that in
       [Revival](#revival) above) sets `revival.active` immediately at
       creation, so it never reaches the gated button at all — `OverviewTab`
       only disables it while `!revivalActive`. Unaffected by construction,
       not by a special-cased exception.
    2. and 3. (auto-triggers 1-3 firing on a piece not actually
       finished) — this was the exact contradiction Pass 83 fixed, and the
       fix applies uniformly to all three conditions, not just the
       staleness one originally named here.
  - **The new gap this substitution created, not previously anticipated —
    resolved above:** `isPlanActuallyComplete`'s `"days"`-mode branch
    requires every item in `chunkSet.all` to have `doneDays.length > 0` —
    at least one *logged* session each. A piece "finished away from the
    app" in the sense this open question's own design paragraph describes
    — created as an ordinary (non-revival) piece, then genuinely
    learned/known by the player without every single chunk ever being
    logged in MeasureOne — could never satisfy that, so its "Start
    revival" button stayed **permanently** disabled with no escape hatch.
    This was a real regression risk, not a hypothetical: before Pass 83,
    such a piece's "Start revival" button was always clickable; after, it
    could never become so. Not caught before Pass 83 shipped because
    verification there focused on the original P2 contradiction (an
    *unfinished, actively behind* piece wrongly suggesting revival), not
    this *finished-but-under-logged* piece shape, the opposite failure
    direction. Of the options considered at the time — a manual Settings
    override (closest to the originally-envisioned mechanism), loosening
    `isPlanActuallyComplete`'s `"days"`-mode criterion itself (rejected:
    risks weakening what "the plan is actually finished" means everywhere
    else that function is read — see
    [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan)
    for every other load-bearing caller), or accepting the gap — the first
    is what shipped, as `markedLearnedElsewhere`.
  - **No longer queued — built:** the manual Settings control exists now
    (`markedLearnedElsewhere`, above), closing the "a piece finished away
    from the app would be moved into maintenance manually in Settings"
    half of the original design. **Still genuinely not built:** the other
    half — that transition automatically *prompting the revival sequence*
    (opening `RevivalEntryModal`) rather than just unlocking the button for
    the user to click themselves, and a dedicated Master Agenda placement
    beyond what the unlocked button already produces. Not asked for when
    this was built; the user's own framing ("the start revival button
    unlocked") was satisfied without either.

- ~~**`piece.revival` is restored all-or-nothing on load, unlike
  `ladderConfig` — the same shape-gap that caused a documented P1
  crash.**~~ **Resolved.** `mergeRevival` (`lib/storage.js`) now merges
  `DEFAULT_REVIVAL` into whatever a piece already has field by field, the
  same way `mergeLadderConfig` already did for ladder settings, so a piece
  carrying a *partial* revival object (a hand-edited backup, or one saved
  by a version predating a field like `tempoLadderStartFraction`) no
  longer keeps that incomplete shape forever. Worth noting for anyone
  reading the original report literally: unlike `ladderConfig`'s
  `bpmSteps`, nothing currently reads a revival field unconditionally
  (every call site already falls back — `?? 0.6`, `revival.plan &&`), so
  this was never a live crash risk the way the ladder-config gap was —
  it's a pre-emptive fix for the same class of gap, not a rescue from an
  active bug. Verified with three new regression tests
  (`test/storage.test.mjs`, "mergeRevival" describe block), including one
  confirmed to fail against the pre-fix `piece.revival || {…defaults}`
  code before the fix was applied.
- **Graduation's tempo-floor check uses `practiceBPM` from *before* the
  current session, even when that same session's demonstrated-tempo
  override (see [Algorithms.md](Algorithms.md#session-outcomes--the-maintenance-ladder))
  would clearly clear the floor.** Found in code review this session, via
  direct reproduction (`practiceBPM` jumping 50→100 against a Settling-stage
  70 floor: `practiceBPM` after the call is correctly 100, but
  `graduated: false` and the pass isn't counted — the floor check ran
  against the stale pre-jump 50). Not corrupting: the chunk just graduates
  one session later than it ideally should, and self-corrects next
  session. Deferred rather than fixed immediately — narrow trigger
  (requires Settling/Holding stage, where a floor exists at all, plus a
  same-session demonstrated-tempo jump), and fixing it means deciding
  whether `clearsStageFloor` should read the *post*-override `practiceBPM`
  within the same `computeLadderAdvance` call, which touches the ordering
  of an already-dense function (`lib/ladder.js`) — worth a deliberate pass,
  not a quick patch. **Re-reviewed in Pass 14 and deliberately left open,
  the user's explicit call:** the one-session delay self-corrects on the
  next logged session, and reordering that function preemptively carries
  more risk than the symptom warrants. Revisit if it actually shows up in
  real use.
  - **Re-reviewed a third time after Pass 59 (the tempo ratchet), same
    conclusion.** Pass 59's overlearning bonus (see
    [Spaced repetition & maintenance](#spaced-repetition--maintenance)
    above) can trigger this exact same symptom through a second path — a
    bonus-driven same-session jump that crosses a stage's tempo floor
    doesn't get graduation credit either, confirmed by direct
    reproduction (50→73 against Settling's 70 floor: `practiceBPM` is
    correctly 73, but `graduated: false`, the pass uncounted). Presented
    to the user directly as a choice (fix the ordering now vs. leave it)
    rather than assumed either way; **the user chose to leave it**, same
    reasoning as the first two reviews. Two trigger paths now
    (`computeDemonstratedTempoBaseline` and the overlearning bonus), one
    fix, still not applied.
- ~~**A full session undo doesn't revert `currentBPM`.**~~ **Resolved
  (Pass 14)** — see the dedicated decision in
  [Spaced repetition & maintenance](#spaced-repetition--maintenance) above.
  `currentBPM` is now captured in `ladderSnapshot` and restored on undo.
- **Should `computeConfidence` and `computeProgressTier` be unified?** They
  currently measure different things (weighted session history vs. the
  spaced-repetition ladder's `stage`, as of Pass 6 — see
  [Decisions.md](Decisions.md#spaced-repetition--maintenance)) and can
  still disagree. It's not decided whether that's intentional (Overview
  wants something coarser) or drift that should be resolved. **Raised
  directly with the user during a docs-open-questions pass; explicitly
  deferred, not decided either way** — skipped in favor of the other items
  in that same batch. See
  [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them).
- ~~**Exact placement of the Analytics panels once folded into Progress**~~
  — **Resolved (Pass 20)**: pinned down and built. See the dedicated
  decision in [UX](#ux) above for the exact panel order and why.
- ~~**Should Progress's velocity-based "projected finish" stat
  (`ProgressTab`, `projectedDay`) ever show a real calendar date instead
  of staying in day-number terms?**~~ **Resolved: yes, on direct
  request.** `ProgressTab` now converts `projectedDay` to a calendar date
  (`addDaysISO(piece.startDate, projectedDay - 1)`) and formats it the same
  way `ScheduleFields.jsx` already formats target/estimated-finish
  dates elsewhere in the app (`toLocaleDateString` with a short
  month/day) — plus an explicit year, a deliberate deviation from that
  precedent: unlike a Wizard target date (always near-term, within the
  setup flow), a slow-velocity projection can land many months or over a
  year out, where a bare "Sep 13" would be ambiguous about which year.
  Verified live in the browser: a test piece's projection read "At your
  recent pace, full coverage projects to around Sep 13, 2026." No
  lib-level test — pure display formatting inside `ProgressTab`
  (`components/`), no branching logic to exercise.
- **Is a single Tier 1 touch enough**, or does a chunk need a second short
  rung before Stabilizing's first real review reliably survives? Gated on
  fail-rate data once built, not decided preemptively. See
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#introduction-window-review-scheduling-tier-1--tier-2).
- ~~**How does maintenance surface in the UI** — folded into Master Agenda
  and the per-piece Today tab (most likely), a new tab, or something
  else?~~ **Stale entry, closed out: this was already built (Pass 8),
  just never cross-referenced back here.** Found during a docs-accuracy
  pass — the same class of staleness as the "Reschedule all" open
  question resolved earlier in this same file (Pass 70's `cutoffDay`).
  `Repertoire-Lifecycle.md`'s own "How maintenance surfaces in the UI
  (built)" section independently confirms the "most likely" guess this
  entry made is exactly what shipped: a "Maintenance due" subtab on Master
  Agenda (a per-piece summary card) and the per-piece Today tab relabeling
  to "Plan complete — maintenance, day N" with the day checklist replaced
  by the due list — both reading from one shared query,
  `computeDueReviews` (`lib/maintenance.js`), which is exactly the "live
  'what's due' query replacing `timeline.days[]` indexing" this entry
  named as undesigned. See
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#how-maintenance-surfaces-in-the-ui-built)
  and [Algorithms.md](Algorithms.md#whats-due--the-live-maintenance-query).
- **On an exact `updatedAt` tie during import merge, ladder state and
  status/BPM/confidence resolve in opposite directions.** Found in code
  review after Pass 13 shipped `diffImportedPiece` (see
  [Data model](#data-model) above). `preferByRecency` (governing
  `piece.status` and a chunk's `currentBPM`/`targetBPM`/`manualConfidence`)
  treats "import is strictly newer" and "exactly tied" the same way — both
  take the not-stale branch, so a tie silently prefers the import.
  `diffImportedPiece` (governing ladder state) treats a tie as genuinely
  ambiguous — it either surfaces the picker (if the two sides' ladder state
  actually differs) or defaults to keeping the existing side. So the same
  merge, on the same tied timestamp, can silently prefer the import for one
  field family and default to "keep what's here" (or ask) for another.
  Deliberately not fixed same-session: reachable only when both sides carry
  the literal same millisecond `updatedAt` — in practice this needs either
  hand-crafted data or two saves landing on the exact same instant, not
  something normal use is expected to hit — and reviewed live with the
  user, who judged it not worth chasing given how narrow the trigger is.
  Worth unifying if `preferByRecency` and `diffImportedPiece` are ever
  revisited together, rather than independently again.
- ~~**`hasClimbingTempo` (Pass 30) can silently miss a real climb if a
  session's `bpm` is `NaN`.**~~ **Resolved.** `hasClimbingTempo`
  (`lib/confidence.js`) now filters on `Number.isFinite(s.bpm)` instead of
  `typeof s.bpm === "number"`, which let `NaN` through (`typeof NaN` really
  is `"number"`). Verified with a new regression test
  (`test/confidence.test.mjs`) placing a `NaN` at the start of the trailing
  window specifically — that's the shape that actually suppressed a real
  climb (`recent[last].bpm - recent[0].bpm` becomes `NaN`, always failing
  the `>= MIN_RISE_BPM` check, even with genuine rising BPMs elsewhere in
  the window); confirmed to fail against the pre-fix `typeof` guard, pass
  with `Number.isFinite`. Still only reachable via hand-edited/corrupted
  data, never through the app's own UI (`NumberInput` never commits a
  non-numeric BPM) — low severity, but cheap and safe to close outright
  rather than leave flagged.
- **The tempo-climbing marker (Pass 30) doesn't know about a pending
  provisional session (Pass 29 follow-up) on the same chunk.** Found in the
  same review. `hasClimbingTempo` reads `loggedSessions`, which correctly
  excludes an unconfirmed provisional — but that means a chunk can show
  "tempo's climbing, try faster" while an unresolved rough attempt sits
  right there in its history, and if the learner later confirms that
  attempt, the "climbing" read could flip false immediately. Neither
  feature is wrong on its own; they just don't cross-reference each other.
  Not currently visible together on one screen — `PieceMapTab`'s
  chunk-detail modal (where the climbing suggestion shows) doesn't surface
  provisional confirm/discard UI at all, that's `ChecklistItem`-only — so
  the practical exposure is narrow today, but worth knowing about before
  either feature is extended. **Raised directly with the user in a later
  session; explicit call to leave it**, for exactly that reason — revisit
  if either feature is ever extended to show both at once.
- ~~**The broadened piece-save effect (Pass 29 follow-up — see the
  persistence-bug fix above) re-writes every piece to `localStorage` on any
  single piece's change, not just the one that changed.**~~ **Measured, on
  direct request: not actually a problem, even at extreme scale.** The
  effect (`App.jsx`, `Object.entries(pieces).forEach(savePieceToStorage)`
  on any `pieces` change) was timed live in a real browser against
  synthetic pieces sized to simulate a heavy, long-history use case (16
  chunks each, up to 100 logged sessions per chunk):

  | Pieces | Sessions/chunk | Data/piece | Total save time |
  |---|---|---|---|
  | 5 | 20 | ~46 KB | 1.1 ms |
  | 20 | 50 | ~107 KB | 5.7 ms |
  | 50 | 100 | ~207 KB | 27.3 ms |
  | 100 | 100 | ~207 KB | 48.1 ms |

  Even 100 pieces × 1,600 logged sessions each (~20 MB total — an extreme
  upper bound no realistic musician approaches) saves in 48ms, in a
  background effect, not blocking any click. At that kind of scale the
  actual limiting factor wouldn't be speed at all — it'd be `localStorage`'s
  browser-enforced quota (typically ~5–10MB per origin), reached well
  before performance would. That case is already handled, not a gap this
  surfaced: `savePieceToStorage` (`lib/storage.js`) catches a write failure
  and `App.jsx` surfaces a persistent banner until a save actually succeeds
  again, so a quota error is visible, not a silently lost session. No code
  change — this closes the question, not a fix. *Mechanics since superseded
  by Pass 106: the effect now writes only the pieces that changed
  (`savePieceChanges`, `lib/storage.js`), so the full re-save timed here no
  longer happens. See [Architecture.md](Architecture.md#state-management).*
- ~~**Settings' "Save changes" isn't gated on piece name or total measures
  being present/non-zero, the way the Wizard's "Next" already was before
  this session and still is.**~~ **Resolved.** `SettingsTab`'s "Save
  changes" button now disables on the same condition Wizard's step-0
  `canAdvance()` already used —
  `!(editDraft.name.trim().length > 0 && editDraft.totalMeasures > 0)` —
  alongside the pre-existing multi-movement work-title check, matching
  [UX-Principles.md](UX-Principles.md#editors-are-shared-so-the-ui-cant-drift-from-itself).
  Verified live in the browser: clearing the piece name disables Save
  changes; restoring it re-enables. The `totalMeasures` half of the
  condition mirrors the Wizard's but isn't independently reachable through
  either surface's UI — `NumberInput`'s own `commit()` (`components/
  NumberInput.jsx`) refuses to commit an empty/`NaN` value at all, snapping
  back to the last committed number instead — so it's a safety net for
  parity with the Wizard's condition, not a gap that was ever actually
  clickable. No lib-level regression test: this is JSX gating logic living
  directly in the component's `disabled` prop, the same place the Wizard's
  equivalent check already lives, and CLAUDE.md's testing rule
  ("logic that needs a regression test belongs in `src/lib/`") reserves the
  test suite for the lib layer since there's no rendering harness for
  `components/`.
- ~~**Should Archive have its own path for a piece the learner has
  genuinely abandoned mid-plan, distinct from "the plan is done"?**~~
  Raised directly by the user while gating Archive behind
  `isPlanActuallyComplete` (see [Lifecycle](#lifecycle)) — that gate has
  no way to distinguish "not done yet, still working on it" from "not
  done, and never going to be." Pause is the only thing available today
  for the second case, and its own copy ("set aside for now") doesn't
  match that intent. **Decided, on direct request: leave it as-is.** Of the two directions raised — give
  Archive its own "abandon this" path, or lean on Pause and fix its
  copy/semantics — neither is being built; Pause stays the answer for a
  genuinely abandoned piece, copy unchanged. Some of the practical sting
  this was raised over is already softened by a related, separately-built
  feature: `computeAbandonedPlanReminder` (Pass 83,
  `lib/scheduling.js`) surfaces an Overview banner after 14+ quiet days on
  a piece with real work still outstanding, offering Reschedule *or*
  Pause directly — see the Pass 83 entry in [Revival](#revival) above and
  [Algorithms.md](Algorithms.md#the-abandoned-plan-reminder-pass-83). That
  banner doesn't rename or redefine Pause, though — it just surfaces the
  existing action sooner. Revisit only if this comes up again.
- ~~**The "(behind N chunks)" note and graying on Overview's first-week
  list (Pass 45, `classifyDayCompletion`) aren't revival-aware.**~~
  **The note is resolved — suppressed during revival, on direct request.**
  `OverviewTab`'s "(behind N days)" text now also requires `!revivalActive`
  (it already had that variable in scope), so a piece mid-revival no
  longer shows schedule pressure judged against the *original*, pre-revival
  plan it's no longer actually following. Verified live: a 3-days-behind
  piece showed "(behind 3 days)" before starting revival, and showed
  nothing once `revival.active` was set — the day labels also correctly
  relabeled to "Revive"/"Reconsolidate" at the same time (pre-existing
  behavior, confirming the fixture was genuinely in revival mode). No
  lib-level test — a one-line JSX condition in `components/`, same
  precedent as the Settings Save-button gating fix earlier this session.
  **The "graying" half is not actually a distinct thing to suppress**, on
  closer look: Overview/Timeline gray *any* non-future day identically
  (`completion !== "future"`) regardless of whether it's `"behind"`,
  `"empty"`, or (unless struck-through/checked) simply not `"done"` — there
  is no behind-specific visual treatment separate from "not yet checked
  off," so there's nothing to selectively hide here beyond the text note
  already fixed. A revival-era day on the original plan will still read as
  visually un-checked (since revival logs against different progress, not
  that original day's own items) — the same pre-existing, already-accepted
  nuance `ScheduleBanner` has always had during revival, untouched by this
  fix and out of its scope.
- ~~**A consolidation day's logged run-through doesn't satisfy
  `classifyDayCompletion`'s (Pass 45) per-chunk check.**~~ **Resolved, the
  user's direct call:** logging a consolidation day's run-through now
  satisfies that day's schedule outright. `classifyDayCompletion`
  special-cases `day.type === "consolidation"` to check
  `piece.progress["__consolidation__"].doneDays` for that exact day number,
  instead of the per-chunk check every other day type still uses (the
  consolidation day's `reviewChunkIds` — every practice chunk, regardless
  of ladder state — is otherwise unrelated to what `handleLogRunThrough`
  actually writes). Applies for free everywhere `classifyDayCompletion` is
  read (Overview's first-week list, Timeline, Week view, Master Agenda) —
  one shared function, no per-surface change needed. Verified with 4 new
  regression tests (`test/scheduling.test.mjs`), one of which is confirmed
  to fail against the pre-fix code. **Not independently confirmed live in
  the browser**, on top of the lib-level tests: reproducing a genuinely
  "past" consolidation day requires either a piece already through at
  least one reschedule that extended `daysToLearn` past its original
  consolidation day (so that day is no longer the timeline's literal last
  day — the only way it can register as "past" the clamped `currentDay`
  at all, since a fresh, never-extended timeline's consolidation day is by
  construction always the last day, and `getCurrentDay` never clamps past
  `timeline.days.length`), which is a materially bigger setup than this fix
  warranted on its own. See
  [Algorithms.md](Algorithms.md#behind-schedule-detection) and
  [UX](#ux).
- ~~**Should section-pair run-throughs (`kind: "section-transition"`,
  "Sections combined") get the same repeating due/locked-preview gate
  single-section run-throughs got in Pass 49, once a pair first
  unlocks?**~~ **Resolved: yes, on direct request, choosing consistency
  over the case for leaving it alone.** Both readings were weighed
  directly rather than one being silently favored: the case for leaving it
  (a section-pair is already a late-stage, whole-piece-touched drill, so
  "repeat forever" might just be noise there) lost to the case for
  extending it (a learner who came to expect the repeating check-in rhythm
  from single sections should get the same rhythm from combined ones).
  `sectionPairRunThroughGate` (`lib/chunking.js`) applies the identical
  `sectionRunThroughGate` computation (both now share a private
  `runThroughGateFromChunks` helper) to the union of both sections'
  chunks, so the slowest chunk anywhere in the pair sets the pace. The
  pair's own separate **first-unlock** gate (every chunk in the whole
  piece practiced, both sections individually learned) is unchanged —
  only what happens *after* that first unlock changed, from "stays
  available forever" to the same repeating rhythm. Verified with 4 new
  regression tests (`test/chunking.test.mjs`), confirmed to fail against
  the pre-fix code. See
  [Algorithms.md](Algorithms.md#section-pair-run-throughs-a-one-time-unlock-then-the-same-repeating-gate).
- **`ChecklistItem`'s tab order still isn't literally reps → BPM → Log,
  even after Pass 53's fix.** Pass 53 fixed the severe symptom — a
  disabled Log button gets skipped entirely in the browser's tab
  computation, so tabbing from BPM could overshoot straight into the next
  card's controls — by gating the button on draft state instead of
  committed state, so it's enabled well before any tabbing happens.
  Confirmed live that this closes the "escapes to the next card" failure.
  What it doesn't close: the "+ Add a note" button and the "Needs more
  work" checkbox, both unconditionally enabled, still sit between the BPM
  field and Log in DOM order, so two extra tab stops remain — the actual
  order is BPM → note button → checkbox → Log, not BPM → Log directly.
  Three fixes were considered and rejected, each for a real cost: manual
  `tabIndex` values break globally across every other `ChecklistItem` on
  the page (positive tab indices are visited page-wide before any default
  one); reordering the DOM to put Log first would also move it visually,
  changing the card's layout, which wasn't asked for; giving those two
  controls `tabIndex={-1}` would fix the sequence but make them permanently
  unreachable by keyboard, an accessibility regression nothing asked for
  either. **Re-reviewed directly with the user in a later session
  (shown a screenshot of the exact card), the explicit call: leave it.**
  All three fixes still cost something real for what remains a cosmetic
  gap. Not started — revisit only if this comes up again.
- **What "a chunk in tempo maintenance mode stops counting toward the plan
  being not done yet" actually means is genuinely undefined (Pass 60).**
  The user has said explicitly they'll define this once they reach it —
  not guessed at here. `isInTempoMaintenance` (`lib/ladder.js`) is
  deliberately not wired into `isPieceLearned` or `isPlanActuallyComplete`
  regardless of what this turns out to mean. The most likely candidate
  when it is resolved, per the user: Pass 30's "tempo climbing" nudge
  (`hasClimbingTempo`, `lib/confidence.js`) — a chunk in maintenance mode
  has, by definition, already climbed as far as it currently needs to, so
  that nudge no longer applies to it. See
  [Spaced repetition & maintenance](#spaced-repetition--maintenance) (Pass
  60 decision).
- ~~**(Pass 61) Holding's retired tempo-floor config fields are still
  live, editable, and silently inert.**~~ **Resolved: removed, on direct
  request, once clarified that this doesn't touch the tempo-climbing
  behavior the user was actively testing.** The user's live testing
  concern turned out to be about a completely different, still-fully-active
  mechanism — the Tempo Ratchet (Pass 59, `ladderConfig.tempoRatchet`),
  which climbs `practiceBPM` toward target on every logged session and has
  no connection to these three fields at all. Once that was clarified,
  `tempoFloorStartFraction`/`tempoFloorStepFraction`/`tempoFloorCapFraction`
  were removed from `DEFAULT_LADDER_CONFIG` (`lib/storage.js`) and
  `defaultPiece()` (`Wizard.jsx`), and `LadderConfigEditor`'s three
  corresponding number fields were removed along with the "Holding" panel's
  intro paragraph, which had kept describing the retired escalating-floor
  behavior ("the tempo floor climbs a little with each pass") rather than
  what Holding actually does since Pass 61 (the periodic every-4th-review
  extra-rep check). A piece already saved with these fields keeps them as
  harmless dormant data — same precedent as `piece.revival.purpose` (Pass
  55) — no migration/stripping added. The retired mechanism's exact design
  (85% start, 5%-per-pass step, capped at 100%) stays fully documented
  here and in
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built),
  and its implementation is fully recoverable from the Pass 61 commit if
  ever worth rebuilding some version of it. Verified live in the browser:
  Settings' Holding panel now shows only "Starting interval (days)" /
  "Maximum interval (days)" and the corrected description. See
  [Spaced repetition & maintenance](#spaced-repetition--maintenance) (Pass
  61 decision).
- ~~`countBehindDays`'s "N days behind" figure doesn't know about Pass 48's
  "fully swept into a reschedule" collapse, so it can cite a stale count
  immediately after a reschedule.~~ **Resolved the same session, once
  asked for directly.** `isDayFullySwept` (`lib/scheduling.js`) now shares
  the identical rule `TodayTab`/`TimelineTab`/`DayChecklist` already
  applied locally, and `countBehindDays` excludes a fully-swept day from
  its count instead of citing it as still behind — a piece that's just
  been rescheduled now correctly shows no banner at all, rather than the
  same stale "N days behind" it read before the reschedule. **Follow-up in
  the same session, from a critical self-review before commit:** those
  three components' own local `isMovedId`/`isFullySwept` closures — until
  then left as independent, unrefactored duplicates of the exact rule
  `isDayFullySwept` was extracted from — were replaced with direct calls
  to the shared function, so the "is this day swept" rule now has exactly
  one implementation instead of four. Re-verified manually across all
  three rendering paths (Timeline's day cards, Today's single-Day view,
  Today's "All Tasks" view) both before and after a reschedule; `npm run
  build` and the full test suite stayed green throughout. See
  [Scheduling](#scheduling) (Pass 74 decision, same-session follow-up) and
  [Algorithms.md](Algorithms.md#rescheduling) (Pass 74 note) for the
  mechanics, and
  [Behind-schedule detection](Algorithms.md#behind-schedule-detection) for
  `classifyDayCompletion`'s own still-open, unrelated gap (a logged
  consolidation-day run-through) that this did not touch.
- ~~`isDayFullySwept` only checks the *current* (most recent)
  `rescheduleMarker`, never its `previous` chain — so a chunk relocated by
  an *earlier* reschedule and then genuinely completed before a *later*
  one leaves its original, pre-first-reschedule day un-collapsed.~~
  **Resolved the same session, once the user directly asked whether it
  could be.** Originally logged here as a design question rather than a
  mechanical fix, since the obvious fix (walk the whole `previous` chain,
  checking every past marker) is a real architectural choice, not
  something to make unilaterally. The user's follow-up question — is
  walking the whole history really the most efficient option, especially
  once a piece has been rescheduled many times? — led to a materially
  better fix instead of the originally-proposed one: rather than asking
  "was this id ever swept by *any* past reschedule," `isMovedId` now asks
  a simpler, marker-history-free question — has this id been done on some
  day *other* than the one being checked? That's a single `doneDays`
  lookup, O(1) regardless of reschedule count, and it's a strict
  improvement over chain-walking, not just a faster equivalent: it also
  catches a chunk logged ahead of schedule with **no** reschedule
  involved at all, which walking the marker chain never would have.
  Verified equivalent-or-better by direct reasoning (walking the chain can
  only ever find an id in some past marker's `remainingChunkOrder` when
  that id is *currently* done — `remainingChunkOrder` always includes
  every untouched chunk, so "in an old marker's list but not the new one"
  reduces exactly to "now done") — not just asserted; see
  [Algorithms.md](Algorithms.md#rescheduling) for the reduction spelled
  out in full.
  - **A second, real bug found while building this fix, not shipped:**
    naively applying "done elsewhere" to every id on a day — including
    `reviewChunkIds` — would have misread nearly every genuine, still-open
    Tier 2 review as stale. A chunk under review always has *some* prior
    `doneDays` (that's why it's due for review again), almost never
    including that specific review's own day until actually logged, so
    the same check that correctly catches a stale introduction would have
    incorrectly swallowed a live review into "Tasks rescheduled" too.
    Caught by deliberately writing a regression test to probe exactly
    this shape before considering the fix done — confirmed failing
    against the naive version, confirmed passing once the check was
    scoped to `newChunkIds`/`specialChunkIds` only. Reviews were never
    tracked by `remainingChunkOrder`/`remainingConnectorIds` to begin
    with (Tier 2 placement is a wholly separate mechanism), so excluding
    them here isn't a workaround — it's the check correctly staying
    within the boundary of what a reschedule marker was ever meant to
    describe.
  - **Verified:** two new regression tests confirmed to fail without the
    fix and pass with it (the original "done elsewhere" gap, and the
    two-reschedule scenario), plus two more guarding against
    over-collapse (a chunk done exactly on the day being checked; the
    review-scoping case above) — full suite green (585 tests). Manual,
    in-browser: rebuilt the exact two-reschedule scenario (reschedule once,
    log the relocated chunk on its new day via direct state — clicking
    through 15 remaining chunks isn't necessary to reach this state, only
    the one that matters — reschedule again by constructing the chained
    marker the same way `handleReschedule` would) and confirmed the
    chunk's original day now reads "Tasks rescheduled" consistently across
    Timeline, Today's Practice (both Day view and Week view), and Master
    Agenda — where, before this fix, it would have shown the chunk as a
    still-open task in all four.
  - See [Algorithms.md](Algorithms.md#rescheduling) for the full mechanism
    and the code-level comment explaining the review-scoping guard.
- ~~A review sitting on a past, unaddressed day reads as an open task
  there forever — and this turns out to have nothing to do with
  rescheduling.~~ **Resolved the same session, once the user directly
  asked to come back and build it.** Originally flagged (Pass 75) per its
  own instruction to confirm before writing any review-specific code;
  confirming it led to a real, investigated finding, not just a restated
  question, and was deliberately deferred as its own scoped effort rather
  than folded into Pass 75. Full history below, kept intact since the
  investigation is what made the eventual fix small and correct.
  - **What was asked, and what it actually turned out to be:** the pass
    offered two readings — (a) the original report was really about a
    transition/combo loosely called "review" (already covered, nothing to
    build), or (b) a genuine Tier 2 review's own scheduled placement
    should become reschedule-*relocatable*, the same way an un-started
    chunk now is. Neither was quite it. The user's own framing, once
    asked directly, was narrower and more accurate: a review that's
    overdue shouldn't just sit on its original day looking like a
    still-open task once it's *also* being tracked live elsewhere —
    "just stop showing it as stale," not "physically move it."
  - **Why even that turned out bigger than it looked:** tracing
    `computeTimeline`'s Tier 2 placement (`lib/scheduling.js`) shows this
    isn't reschedule-specific at all. A review's placement day comes from
    `daysBetweenInclusive(piece.startDate, entry.nextDueDate)` — a live
    calendar date converted to a plan-day number — computed fresh on
    every render, with or without any `rescheduleMarker`. If that date has
    already passed, the review sits on that (now past) day exactly as
    described, whether or not a reschedule ever happened; `computeTimeline`
    has no concept of "today" at all, so it has no way to know the
    placement is stale. Meanwhile `computeDueReviews`/`mergeLiveDueReviews`
    (Pass 66, `lib/maintenance.js`) already surfaces the exact same review
    as due, live, on today's screen — de-duplicated only against *today's*
    own bounded-timeline slot, never against the old day it originally
    sat on. So the same review can genuinely show twice: once, correctly,
    as live and actionable today; once, statically, as an apparently
    still-open task on whatever day it first became due, with nothing
    connecting the two. Rescheduling is just one way a learner would
    notice this, not the cause.
  - **Why building it touches more than two files, but not the "late
    review is fine" principle:** the fix had to reach every surface that
    renders a past day (Timeline, Day view, Week view, Master Agenda,
    Overview's first-week list), not just Pass 75's two files. It does
    *not* contradict "a review arriving late is schedule slack, never a
    failure" (`DueReviewPanel`'s own copy) — that principle is about the
    *ladder* never penalizing lateness, which this doesn't touch at all;
    what's fixed here is purely a display duplicate, and the review stays
    exactly as available, unpenalized, and logged from today's live list
    as it always was.
  - **The fix:** `withLiveReviewStatus(timeline, piece, realCurrentDay)`
    (`lib/scheduling.js`) is applied once, centrally, to whatever
    `getEffectiveTimeline` already produced — at its two real call sites
    (`App.jsx`, `MasterAgendaTab.jsx`) — rather than as a per-surface
    check. Every consumer of `timeline.days[]` gets the corrected
    `reviewChunkIds` for free: a review not logged on its own placement
    day, before real "today", is pulled out and reported separately as
    `day.staleReviewIds`, so the four rendering surfaces that already had
    an "explain what happened to this content" precedent
    (`isDayFullySwept`'s "Tasks rescheduled") could each add a small
    "Now due — see today" / "Already due — see Today's Practice" note
    instead of the item just vanishing unexplained. Overview's first-week
    list needed *no* code change at all — it already just reads
    `reviewMeasures` off `reviewChunkIds`, so it automatically stops
    counting a stale review without a special note (a smaller, and
    arguably better, resolution than adding a fifth copy of the same
    wording, discussed and left as a deliberate asymmetry rather than
    something to chase for consistency's own sake).
  - **A real bug found and fixed before shipping, not shipped as scoped:**
    the first version of the check only asked "has this id been done on
    some day other than this one" — which also caught, and wrongly pulled,
    every Tier 1 "first touch" review (placed for a chunk that's *never*
    been logged at all, per `computeTimeline` above). Reproduced live: a
    fresh 16-measure, 4-chunk piece showed every never-touched chunk's
    Tier 1 review vanish, mislabeled "Now due — see today" — but
    `computeDueReviews` requires `entry.nextDueDate` to surface anything
    live at all, and a Tier 1 chunk never has one, so nothing was actually
    there to point to. Fixed by requiring `entry.nextDueDate` truthy
    before considering an id stale — a Tier 2 review always has one by
    construction (`computeTimeline`'s own placement gate), a Tier 1 review
    never does, so this cleanly separates the two without needing to know
    which tier placed a given id.
  - **A second guard, carried over from the investigation rather than
    found fresh:** consolidation days blanket `reviewChunkIds` with every
    practice chunk regardless of ladder state — a different mechanism
    entirely (the synthetic `"__consolidation__"` progress key) that
    happens to reuse the same field name. Mirrors `mergeLiveDueReviews`'s
    own identical skip for the same reason.
  - **Verified:** 6 new regression tests (`withLiveReviewStatus` describe
    block, `test/scheduling.test.mjs`), including dedicated ones for both
    bugs above — each confirmed to fail without its guard and pass with
    it, not just written and trusted. Full suite green (592 tests), clean
    build. Manual, in-browser: built a real 16-measure/4-chunk piece,
    injected one chunk (`c1`) with a genuine Tier 2 ladder state
    (`nextDueDate` several days past, matching a real logged-then-overdue
    chunk) alongside three never-touched chunks (each carrying their own
    Tier 1 first-touch review) — confirmed only `c1`'s review was pulled
    (all three Tier 1 reviews rendered normally, real content, unaffected)
    across all four touched surfaces (Timeline, Today's Practice Day
    view + Week view + "All Tasks", Master Agenda's date-browsed card),
    and confirmed `c1`'s review still correctly appeared live on today's
    own screen with its real overdue count ("Next review was due 12 days
    ago").
  - See [Algorithms.md](Algorithms.md#rescheduling) for the mechanism and
    [Scheduling](#scheduling) (Pass 75 decision) for where this was first
    scoped out.
- ~~`DayChecklist.jsx` still says "Today's Practice" in two places, even
  though Pass 84 renamed the tab to Daily Practice everywhere else.~~
  **Resolved, same session.** Both lines ("…now tracked as due — see
  Today's Practice" and "Already due — see Today's Practice") now read
  "Daily Practice" — see the Pass 84 entry above.
- ~~`ProgressTab.jsx` has two more leftover "Today's Practice" mentions,
  found while fixing the `DayChecklist.jsx` pair above.~~ **Resolved, same
  session.** Both instances of the hint line ("Nothing logged yet — check
  items off in Today's Practice.") on the Outcome-breakdown and
  Recent-practice-history empty states now read "Daily Practice." Verified
  live in the browser — created a fresh piece with zero logged sessions
  (the exact empty state that renders this line) and confirmed both panels
  render the new wording, not just that the edit compiled cleanly.
  **Still not renamed, lower priority since none of these are
  user-visible:** a handful of code-comment-only "Today's Practice"
  mentions remain in `PieceCheckRow.jsx`, `ScheduleBanner.jsx`,
  `lib/chunking.js`, `lib/history.js`, and `lib/scheduling.js` — worth a
  sweep sometime, not urgent.
- **`TodayTab.jsx`'s `<h1>` now renders on no day at all when browsing
  away from real "today"** (Pass 84) — the page has zero top-level
  headings in that state. Nobody asked for a replacement and nothing
  visibly breaks, but this is a minor semantic/accessibility gap (a page
  should generally carry exactly one `<h1>`) worth a deliberate call
  later: leave it as-is permanently, or give a browsed day some lightweight
  heading of its own (e.g. "Day N" itself, or the piece name) instead of
  none. Not fixed — flagged only.
- **Master Agenda's Revival subtab "Open piece →" button lands on Piece
  Overview, not Daily Practice — a reasonable-when-written choice whose
  own stated reason no longer holds.** `switchToPiece(pieceId)` is called
  with no second argument (defaults to `"overview"`), untouched by Pass
  88 — confirmed deliberately unchanged at the time (see
  [Revival](#revival) above, the "Confirmed, not assumed" paragraph),
  since the button still worked (landed somewhere real, not a blank
  screen) and wasn't in that pass's stated scope. But the *reason* this
  was originally right — a revival-mode piece had its own separate tab,
  reachable only via Overview's "Continue revival" button, so Overview
  was the necessary first stop — is gone now that revival's actual
  content lives inside Daily Practice itself. Master Agenda's other two
  subtabs (Learning phase, Maintenance due) already land their
  equivalent buttons directly on Daily Practice, on the explicit
  Pass-39 reasoning "you clicked something that means go practice, land
  where you'd actually log it" (see
  [User-Flows.md](User-Flows.md#6-multi-piece-switching)) — the Revival
  subtab's button is now the only one of the three that doesn't match
  that pattern, and arrives at the actual revival content one extra
  click later (via Overview's "Continue revival") instead of directly.
  Not fixed here — changing it is a product call (does landing on
  Overview first still have value, e.g. surfacing revival progress stats
  before diving back in?), not an obvious bug to silently correct.

- **Backup import can still pair one device's split points with the other
  device's chunk size (Pass 97, reduced but not closed).**
  `mergeImportedPiece` (`lib/storage.js`) picks each field independently by
  recency, and `chunkSplitPoints` isn't in `MERGE_FIELDS_HANDLED_SEPARATELY`
  the way `totalMeasures`/`measureDifficulty` are (those must move together;
  these should too). The load-time self-heal (`validSplitPoints`) now clears
  any point the merged piece's grid could not have produced, so the worst
  outcomes (chunk shapes the app can't otherwise create) are gone. Still
  open: a mismatched point that happens to *look* like a valid midpoint of
  some chunk on the other side's grid is indistinguishable from a real one
  and is kept, silently reshaping that chunk into an ordinary midpoint pair.
  Harmless-looking, but nobody asked for it. Fix, if it ever matters: treat
  `chunkSplitPoints` as travelling with `chunkMode`/`customChunkSize`/
  `totalMeasures` in the merge. Not done: no test currently drives an
  import merge through split points at all.
- **`splitPracticeChunk` writes the second half's progress entry
  unconditionally (Pass 97).** If a stale, orphaned progress entry from some
  unrelated earlier edit happens to sit at exactly the new second half's id
  (`c${splitMeasure}`), splitting silently overwrites it. Requires an exact
  id coincidence with already-orphaned data, so very unlikely, and not
  covered by any test. `migrateOrphanedProgress`'s "never overwrite a chunk
  that already has its own progress" rule is the precedent for guarding it.
- **Splitting a chunk that's deep in the maintenance ladder was only checked
  by reading code and unit tests, not exercised in the browser (Pass 97).**
  Every per-chunk field except `sessions`/`troubleSpots` is copied wholesale
  to the second half (a spread, so a future ladder field is carried
  automatically — no hand-maintained list to forget, unlike the three session
  handlers), which means both halves start with identical Holding-stage state
  (`holdingReviewCount`, `holdingEntryBPM`, `nextDueDate`, ...) and diverge
  from there. That's what the spec asked for and looks right, but only
  Stabilizing-stage chunks were split live.
- **Two split halves have no way back (Pass 97, by design for now).** There is
  no undo and no merge; the confirm dialog is the only safety net. Wanted
  eventually — see [Roadmap.md](Roadmap.md) backlog item 6 for what a merge
  would still have to decide about the halves' history. Related loose end: a
  split lost to a later Settings edit leaves the second half's own progress
  entry orphaned (never merged into the first half) — consistent with
  `migrateOrphanedProgress`'s rules, but it means that half's practice history
  is stranded, not combined.
- **After a split, the Split panel can disappear immediately (Pass 97).** The
  panel offers chunks in "the viewed day's live schedule with that day in
  `doneDays`" (shared with `ReassessPanel`). On a piece whose schedule
  reshuffles on the recompute a split triggers, both new halves can turn into
  read-only historical cards and stop qualifying, so you can't split a half
  again straight away. Observed live on a twice-rescheduled piece; on a simple
  piece the halves stayed offered. Not changed — sharing `ReassessPanel`'s
  notion of "today's items" was deliberate — but worth revisiting if it
  confuses anyone.

- **The piece list's drag-scrolling (Pass 125): what is still open (logged 2026-10-27).**
  Built and checked in a real browser with a synthetic drag, then seen working in Safari by
  the owner (pull request 76, merged 2026-10-27); see "Decision (Pass 125 ...)"
  under the UX heading above. Still open (items 2 to 4; item 1 is resolved):
  1. **Resolved 2026-10-27: seen working in Safari.** The pane's driver has no "hold the
     button down" step and Safari is not available where it was built, so the owner's try on
     the preview was the first time a real drag in her browser met it, and it worked. Only if
     it ever stutters: the quiet allowance (`DRAG_SCROLL_STALE_MS`) and the zone are the
     numbers to look at ([Research.md](Research.md#interface-constants)).
  2. **It keeps scrolling for up to 0.7 seconds after the pointer leaves the list** while it was in
     the edge zone, because a `dragleave` (which fires between rows too, and which not every browser
     reports the position of) is deliberately not used. A drop or the end of the drag stops it at once.
  3. **Chrome may scroll such a list on its own as well**, so there the speed adds up and is a little
     faster than in Safari. Not detected, not compensated.
  4. **No keyboard or touch way to reorder the list** (there never was one); a person who cannot drag
     cannot reorder.

- **Opening the app with no connection (Pass 123): what is still open (logged 2026-10-28).** Shipped as
  pull request 79; see "Pass 123" under Accounts and backend above. Still open:
  1. **Opened offline after the sign-in's hour has run out, the Account section looks signed out** until
     the connection returns ("Checking your account..." for up to about a minute, then "Sign in"; no
     "Working offline" line). Nothing is lost: the stored session, the device record and the pieces are
     untouched, and it flipped back to signed in within seconds of reconnecting in the stand-in test.
     **The owner's call:** leave it, or show the stored account as signed in with the offline line while
     offline (display only, leaving `authSession`, which gates all syncing, alone).
  2. **A connected but dead network** (wifi with no internet) waits for the browser's own timeout before
     the saved copy is used. A short timeout fixes the wait but would sometimes show a one-visit-old page
     on a slow connection. Not decided.
  3. **A device signed in before Pass 123 may lack the saved account library file until its second
     visit**, and nothing asks for the library again when the connection returns (a reload does).
     Reasoned from `attachAuthListener` and `loadBackend`, not tried.
  4. **Fonts come from Google over the network**, so offline the app uses fallback fonts.
  5. **No automated test of the worker's routing is committed** (not on the card's file list); a small
     test with a fake `self`, `caches` and `fetch` was offered.
  6. **The "new version shows" check was done locally only**, not on a preview address.

- **Alarms (Pass 132): what is still open (logged 2026-11-08).** Merged as PR #94; see "Pass 132" under Accounts and backend above
  and [Accounts-and-Backend.md](Accounts-and-Backend.md#alarms-pass-132) ("Left open" there spells each out). Still open:
  1. **No link when the app itself does not load** (a blank page): the link is drawn by the app. A plain link in `index.html`, outside the
     app, would cover it. Found in the pass's own review; the first version of a code comment and the docs claimed the opposite (corrected).
     Not built.
  2. **`a.ghost-btn { text-decoration: none; }` (App.jsx's CSS) also reaches the "Open measureone.app" link in the "moved" note** (Pass 128).
     Expected to look better; not seen, because that note shows only on the three old addresses. Scoping the rule to the new link would
     leave the note alone.
  3. **Nothing watches the forwarding of `hello@measureone.app`** (ImprovMX). If it stopped, a report would reach nobody and the sender would
     see no error. It worked on 2026-11-08; the uptime monitors do not look at mail.
  4. Whether to add the link to the sign-in windows (the likeliest place a person gives up), decided with Pass 133, which edits them. **Resolved in Pass 133 (2026-11-08):** the sign-in window carries it (sign-in mode only), taken as the default; the owner did not object.
  5. A paused project's answer to the health address is unobserved.
  6. A second alert address, or a text message, so one provider failing does not hide an outage; the free plan's contacts are not stated
     and she did not report them.
  7. An error-reporting service is still not built; revisit before Pass 135 (Design G).
  8. The note is English only.
  9. The monitors' addresses and key live in her UptimeRobot account, not in this repository: a rebuilt production project (a new Supabase
     address) needs the second monitor edited.
  10. Supabase's pages do not say which address a usage or pause email goes to. The billing "Email Recipient" she saw is her sign-in address,
      so both candidates are one inbox, but no such email has been received (they cannot be triggered).

- **Privacy policy and terms (Pass 133): what is still open (logged 2026-11-09).** Merged as PR #96; see "Pass 133" under Accounts and
  backend above and [Accounts-and-Backend.md](Accounts-and-Backend.md#privacy-policy-and-terms-pass-133) ("Left open" there spells each
  out). Still open:
  1. ~~The old backups repository `Chopinbby/measureone-backups` still exists~~ (read 2026-11-09). **Resolved 2026-11-10:** the owner deleted
     it after the new repository's third green scheduled backup (her reminder issue read 3 succeeded, 0 failed; read from outside: GitHub
     answers 404). The policy's and the delete window's "about 30 days" is true as written.
  2. **The promise to email account holders about changes that matter has no mechanism.** Supabase has no broadcast, and sending AS
     `hello@measureone.app` is not clean on the Free plan (Pass 129). The owner decided on 2026-11-09 that the promise stays as written and
     that she settles how in Pass 134. **Settled 2026-11-11 for the invitation stage:** by hand, with Bcc, from a private list outside the
     repository (see "Pass 134" under Accounts and backend above); reconsidered before 135. **Reconsidered 2026-11-12 (Pass 135): still by
     hand; no head-count set at which that changes; people who sign up themselves are not on that list.**
  3. **The email footer is not in either Supabase project's dashboard yet**, so no email carries the links; a real email from each project
     is the only proof it is live. **Still true on 2026-11-11 (the last report was 2026-11-10); it is row 4 of Pass 134's checklist and must read
     as done before the first invitation.**
  4. **Whether "MeasureOne" needs a Colorado trade name filing, and when to form an LLC** (the owner's adviser). The pages say "an individual".
  5. **No lawyer has read the pages**, and rights worded for particular laws (EU or UK, California) were not added.
  6. **Some vendor figures may rest on third-party sources.** Resend's 30 days, ImprovMX's short hold of failed mail and UptimeRobot's
     free-plan terms: the pass's notes say earlier passes read the vendors' pages, and the 2026-11-09 check reported third-party sources
     instead. Not re-checked.
  7. Vercel's plan (so its log retention) and whether Supabase's logs hold IP addresses are not recorded, so the policy gives a range and
     claims neither. The pages cannot be opened offline, their colours are a hand copy of the app's, and `supabase/templates/` has no
     automated em dash check.
- **Open sign-up (Pass 135): what is still open (logged 2026-11-12).** Built, merged 2026-11-13 (PR #100, merge commit `affeaec`); see "Pass 135" under Accounts and backend above and
  [Accounts-and-Backend.md](Accounts-and-Backend.md#open-sign-up-pass-135).
  1. **Seen on the TEST project and its preview only (2026-11-12 to 13), nothing on production.** The script 43 of 43, a real sign-up, the
     confirmation email, its link and the welcome, the second email for an unconfirmed address (the "enter the same address again" hint is
     true), and the real refusal (`captcha_failed`, read from production by mistake) are seen. Not
     seen: the real Cloudflare widget, Safari 14, the
     script's `--bot-check` against a real project, and the other four email templates live.
     **1b. The test-project steps were first done on production by mistake (2026-11-12)** and put back (see Accounts-and-Backend.md); a test
     secret on production would let anyone use Cloudflare's public dummy code. DEPLOYMENT.md now says so.
     **1c. Quincy Jones's P2s (2026-11-12):** the "Check your email" screen has no "already have an account? sign in" hint; the privacy and
     terms edits go live on merge before the Production site key exists (so for a while the policy names Cloudflare before the app contacts
     it); Safari 14 with Turnstile is unknown.
  2. **The oldest Safari that Cloudflare's widget supports is not known** (its supported-browsers page could not be read); the app targets
     Safari 14. If the widget fails there, that person cannot sign in once the bot check is on. Try it on the oldest device to hand.
  3. **The two boxes are not recorded, and the service does not require them.** Someone calling the service directly makes an account without
     ticking anything. Recording the time of agreement on the account is a small change; whether she wants it is hers (and her adviser's).
  4. **Nothing outside the app checks that "Confirm email" is on.** The app hides the form if it is off, but the service would then accept a
     sign-up for anyone's address. A 44th script check would catch it; not built, to keep the pass inside its card.
  5. **Cloudflare is a new outside service,** so the policy's promise (P43) means an email to the people she invited, by hand, when this goes
     live. Whether the policy's "may set cookies" can be made exact needs a look at the real widget in a browser.
  6. **The app now depends on Cloudflare for every sign-in** once the bot check is on. Down or blocked, nobody can sign in, sign up or reset;
     signed-in devices carry on. The switch-off order is in DEPLOYMENT.md. No alarm watches Cloudflare.
  7. **The one answer has a cost:** a person caught by the hourly email limit, or by Resend's 100 a day, is told to check their email and gets
     none. The browser console holds the service's code for that case; nothing tells the owner.
  8. **A person who signs up with pieces already in the browser is not prompted to back them up,** and a signed-up person who resets their
     password sees the "By choosing a password you agree..." sentence again (`ChoosePasswordModal.jsx`, outside this pass's files).
  9. **The Change email screen hides a taken address; the service does not.** A signed-in person sending the request directly still gets
     "already registered". Closing that needs Supabase's own setting or server code, neither looked into.
  10. **The full security script cannot run on production while the bot check is on.** The routine (sign-ups off, bot check off, run, bot
      check on, `--bot-check`, sign-ups on) is written down and has never been tried.
  11. Self-hosting the fonts, the missing "Report a problem" link when the app fails to load, the mail-scanner page (134), and Pass 124 are
      as they were. `App.jsx`'s wiring and the windows have no automated test; the functions they call do.

- **Review model v2 (decided 2026-11-16, not built): four questions the decided rules leave open (Pass 136).** Nothing here blocks Pass
  137; each has an owner pass and the full wording is in [the decision's entry](#review-model-overhaul-decided-2026-11-16).
  1. **Credit on a join and on a combo.** The rule gives each chunk a join covers half a pass, including the chunk whose turn it is; the
     simulation gave that chunk a full pass and the neighbour half, and nothing says how a combo return counts. **Settled 2026-11-21 in Pass 141**
     ([Pass 141 build](#review-model-pass-141-build-2026-11-21)): half each and never the visiting chunk's own turn; a combo is the chunk's own turn plus half for each neighbour.
  2. **A light second half.** Introductions end at the midpoint, so the back of a plan is light (0.65 of the first half's load). Spreading
     introductions later is untested and undecided. Pass 143, only if she decides. **Measured 2026-11-22 (Pass 143) on the real code for plans set by minutes per
     day: not light, 1.05 to 1.20 times the first half; not built** ([Pass 143 build](#review-model-pass-143-build-2026-11-22)).
  3. **The Holding maximum is read as applying to the window** (Pass 140's wording), not to the gap (Pass 136's card). **Settled: built that way in Pass 140.**
  4. **The simulation did not model the protected third or the slip of up to 2 extra intervals,** and its fill target was today's average load.
     Pass 140's measurement on the real code is the check (done: [Pass 140 build](#review-model-pass-140-build-2026-11-19)); Pass 144 re-ran the 48-scenario grid ([Pass 144 build](Decisions.md#review-model-pass-144-build-2026-11-23)).
