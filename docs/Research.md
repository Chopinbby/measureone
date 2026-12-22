# Research

> **Purpose:** Track which of the app's numeric behavior is backed by real
> practice-science evidence vs. hand-picked by feel, and hold open research
> questions that would improve the algorithms if answered.
> **Audience:** Anyone tuning a constant in [Algorithms.md](Algorithms.md), or
> deciding whether a proposed change needs evidence or just a product judgment
> call.
> **Scope:** Evidence backing (or lack of it) for MeasureOne's scheduling and
> confidence heuristics, plus (as pure inventory, no practice science behind
> them) its technique-practice constants and its account-sync timings. Not the
> algorithms themselves — see
> [Algorithms.md](Algorithms.md). Not future features — see
> [Roadmap.md](Roadmap.md).
> **Related:** [Algorithms.md](Algorithms.md) · [Data-Model.md](Data-Model.md) ·
> [Roadmap.md](Roadmap.md)
> **Update when:** A constant below gets real backing (cite it and remove it
> from the "hand-picked" list), or a new hand-picked constant is introduced
> anywhere in the codebase (add it here so it doesn't go untracked).

**Status: this document is a placeholder with real content, not a finished
literature review.** No formal practice-science research has been conducted
for this project yet — the entries below are the honest inventory of what's
hand-tuned, so that inventory doesn't silently live only in scattered code
comments.

## Hand-picked constants (not derived from any study)

| Constant | Value | Where | What it should eventually be backed by |
|---|---|---|---|
| `EFFORT_TO_MIN` | 2.5 | scheduler | Actual minutes-per-repetition data, likely varying by instrument and skill level |
| `REVIEW_PRICE_SHARE` | 0.7: on review model 2 a review is planned at 0.7 of the learning price (a piece on today's plan prices it in full) | the review price pass (built 2026-12-17), `lib/constants.js`, read only through `reviewPriceShare(piece)` in `lib/scheduling.js`: the timeline, the due list, the minutes plan's simulated learner, the cards' "planned about N min" and the timer reminder (the owner's number, 2026-12-05; her words were "1/2-1/3 less") | How long a review really takes against learning the same chunk, by review number. Pass 145 learns this from her own timed sessions and shows it beside the planned price; Pass 146 scores it |
| `LIBERAL_FACTOR` | 1.2 | schedule-estimate padding | Real variance in practice efficiency across users |
| efficiency ratio | 0.65 | reschedule feasibility, the minutes-mode day count on today's plan, and the SAVED minutes per day of a plan set by a date (`minutesPerDayForDaysPlan`; no longer the figure shown since Pass 150) | Same as above — currently a magic number repeated in three places (all in `lib/scheduling.js` since Pass 150), not even centralized as a named constant |
| `REVIEW_OFFSETS` | [1, 3, 7, 14] | spaced review | Spacing-effect / forgetting-curve literature (Ebbinghaus-derived intervals are a reasonable starting guess, but untested here) |
| adaptive review multipliers | 0.6× / 1.4× | `adaptiveReviewOffsets` | Outcome data correlating self-reported effectiveness with actual retention |
| effectiveness multipliers | 0.8× / 1× / 1.15× | confidence formula | Same |
| `REQUIRED_REPS` | easy: 3, medium: 4, hard: 5 | confidence formula | Motor-learning research on repetitions-to-consolidation, likely instrument- and passage-dependent |
| rough/lost confidence caps | 55 / 20 | `computeConfidence` (Pass 6) | Real data on how much a single rough/lost run-through should actually discount confidence, vs. these hand-picked values chosen to land the display in the Piece Map's existing "Developing"/"Needs work" tiers |
| tempo-climbing trend window | last 4 judged sessions, min 3 to evaluate, min +4 BPM net rise to count as "climbing" | `hasClimbingTempo` (Pass 30, `lib/confidence.js`) | Real data on what window size and rise threshold actually separates a genuine tempo trend from ordinary session-to-session noise — picked as a plausible default, explicitly flagged in code as "a small tuning detail, not worth pre-deciding" at the time |
| minutes-mode auto-extend step | 14 days | `computeMinutesModeAutoExtend` (Pass 39, `lib/scheduling.js`) — how far a `scheduleMode: "minutes"` piece's plan grows each time it auto-extends past its own day count while not yet learned | Not derived from anything; picked to roughly match Holding's own default `startIntervalDays` so the number isn't arbitrary-looking, but there's no actual coupling between the two. Real backing would mean data on how often re-extending this often actually keeps pace with how long a piece typically takes to reach Holding once introduction is done |
| section run-through repeating threshold | 1, 3, 5, 7, ... (a flat "+2" step forever) | `sectionRunThroughGate` (Pass 49, `lib/chunking.js`) — how many more confirmed sessions on a section's slowest chunk it takes before that section's run-through comes due again | Specified directly by the feature request, not derived from anything. Real backing would mean data on whether a flat +2 step is the right cadence for a whole-section check-in regardless of section length/difficulty, or whether it should scale with either |
| Cold-Start check escalation sequence | 3, 7, 14 days (fixed by the feature request), then doubling forever (28, 56, 112, ...) | `highestColdStartThreshold` (Pass 56, `lib/coldStart.js`) — how long since anything was logged on a piece before it's offered a cold-play-through check-in, and how the nudge re-escalates if ignored | The first three rungs came from the feature request directly; doubling past 14 is this pass's own reasonable-default choice for the unspecified tail, chosen to match the spirit of the maintenance ladder's own Holding-stage interval growth above, not derived from anything. Real backing would mean data on what gap actually predicts a piece has gone stale enough to be worth a cold self-test, and whether escalating at all changes whether the nudge gets acted on |
| effort-weighted overall-confidence rollup | `sum(confidence × effort) / sum(effort)` | `computeAutoOverallConfidence` (Pass 58, `lib/confidence.js`) | Not a single hand-picked number so much as a hand-picked *formula* — confirmed with the user (effort-weighted over a plain average) for consistency with how `EFFORT_TO_MIN`-based math already weights everything else, not because either formula is known to better predict how confident a piece actually feels to play |
| tempo-ratchet default rate / cap | `k`: 0.3, `kCapBpm`: 8 BPM/session | `ladderConfig.tempoRatchet` (Pass 59, `lib/ladder.js`) — the gap-proportional rate a pass/soft-miss steps `practiceBPM` by (`step = clamp(round(k * gap), 1, kCapBpm)`), replacing the flat `bpmSteps` delta as the primary mechanism (that flat delta is now only a fallback for a chunk with no `targetBPM`) | Real data on what adaptive rate actually tracks how quickly a learner can close a tempo gap without overshooting into sloppy playing |
| tempo-maintenance threshold / rate | `tempoAchievedThreshold`: 0.85, `maintenanceK`: 0.05 | `ladderConfig.tempoRatchet` (Pass 60, `lib/ladder.js`) — once `practiceBPM` is at/above this fraction of `targetBPM`, step size switches to the small pinned `maintenanceK` instead of the chunk's own tracked rate | Real data on where "close enough to target" actually starts, and how small a step is enough to keep nudging forward without risking an oversized jump near the top |
| Holding periodic harder-check cadence / bonus | every 4th review, +1 clean rep | `HOLDING_HARDER_CHECK_INTERVAL`/`HOLDING_HARDER_CHECK_BONUS` (Pass 61, `lib/confidence.js`) — replaces Holding's old escalating tempo floor (see the now-corrected "Tempo floors" row below) with a periodic rep-only check instead | Real data on what cadence and bonus size actually catches genuine skill decay in a long-term-retention stage, vs. this pass's flat, unvalidated pick |
| daily-workload smoothing band | ceiling 125% / floor 80% of average (`scheduleMode: "days"`); ceiling 110% / floor 90% of `minutesPerDay` (`scheduleMode: "minutes"`) | `scheduleBand` (Pass 90, `lib/scheduling.js`) — replaces the older, narrower reviews-only smoothing pass's flat 110%-of-average trigger with a scheduleMode-aware band covering introduction/transitions/combos/reviews together | Real data on how far above a day's typical load actually starts to feel like "too much crammed in" to a learner, and whether that threshold should really be a fixed percentage rather than, say, an absolute minutes figure |
| focus-spot minimum practice time | 5 minutes (was 10 at first cut, lowered same-session before shipping) | `troubleSpotDefaultMinutes` (Pass 91, experimental v1, `lib/storage.js`/`Wizard.jsx` default) — the floor `FocusSpotCard.jsx` enforces before either action button enables | Real data on how long a genuinely awkward passage needs slow, deliberate drilling before it's worth re-attempting at speed, likely varying enormously by passage difficulty and instrument — picked as a plausible round number, not derived from anything |

`computeProgressTier`'s old ≥5/≥10 clean-rep thresholds (a hand-picked
constant in this same spirit) no longer exist — Pass 6 replaced them with
bucketing straight off the spaced-repetition ladder's `stage`, so the
open "is rep-count alone the right signal" question this row used to
flag is resolved in one direction: it isn't, and it's no longer used.
Whether *stage* is the right signal is a live, un-decided question in
its own right (see [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them))
— but it isn't an unvalidated hand-picked *number* the way the old
thresholds were, so it isn't inventoried as one here; the ladder's own
stage-length/graduation constants below are the relevant inventory entry
for it.

## Spaced-repetition ladder (stage math built; UI surfacing not yet implemented)

Design: [Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built).
Decision records: [Decisions.md#spaced-repetition--maintenance](Decisions.md#spaced-repetition--maintenance).
The stage-transition math (`computeLadderAdvance`, `lib/ladder.js`) is
built and wired into logging; Tier 1/Tier 2 review scheduling and a live
"what's due" query are not. Not required reading to implement what's
left, but preserved here since it's the actual justification for several
specific choices rather than pure intuition:

- **Why the Tier 1 first-touch review exists at all**: a single
  unreinforced exposure has a short shelf life — general forgetting-curve
  findings suggest something learned once may only be reliably remembered
  for about a day without reinforcement. Waiting until Stabilizing's
  normal day-4 review risks losing freshly-introduced material before the
  ladder ever gets a chance to reinforce it.
- **Why "a single Tier 1 touch is probably sufficient" is a reasonable
  working assumption, not a guarantee**: a documented real-world
  graduated-interval implementation schedules its first review one day
  after initial learning and its second review four days after *that* —
  landing around day 5 overall, close to what Tier 1 (day ~1) followed by
  Stabilizing's existing day-4 cadence already produces. Precedent, not
  proof for this specific case — see
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#introduction-window-review-scheduling-tier-1--tier-2)
  for the monitoring plan this justifies instead of building a second rung
  preemptively.
- **Why Tier 2 is allowed to flex (roll later) instead of failing when
  delayed under introduction-window budget pressure**: research on spacing
  found that as the gap between study and review increases past the
  optimal point, performance costs rise slowly and gradually — but
  reviewing *too early* costs very little. That asymmetry is why it's safe
  to let Tier 2 reviews absorb schedule pressure by rolling later, while
  Tier 1 (protecting against the steep, fast early-decay window) is
  treated as far less flexible.
- **Independent validation for transitions/combos**
  ([Data-Model.md#practice-chunks-vs-sections-vs-transitions-vs-combos-vs-run-throughs](Data-Model.md#practice-chunks-vs-sections-vs-transitions-vs-combos-vs-run-throughs)):
  a well-documented study of an expert concert pianist's practice found she
  relied heavily on retrieval practice — repeatedly testing recall from
  memory rather than passively repeating — organized around the piece's
  formal structure, to make retrieval automatic from memory rather than
  rote. A genuine, independent research basis for why transitions (seam
  drills) and combos (odd-entry-point blocks,
  [Product-Principles.md#maximize-long-term-repertoire-not-just-todays-session](Product-Principles.md#maximize-long-term-repertoire-not-just-todays-session))
  matter, beyond the intuition they were originally designed from.

This design's own hand-picked constants, since built and live (**stage
math since Pass 1–5; the tempo-ratchet/maintenance-mode/Holding-harder-check
refinements since Passes 59–61** — the table above now carries those
directly, since they're in code, not "will need tracking once
implemented"). Two rows below are corrected from the original
pre-implementation sketch, not just re-stated, since what actually shipped
diverged from the original guess:

| Constant | Value | What it should eventually be backed by |
|---|---|---|
| Ladder stage intervals | Stabilizing 4d / Settling 7d / Holding starts 14d, expands ~1.5–2×, caps ~8–12wk | Same forgetting-curve-shape question already open below, specifically for a *practiced-then-consolidated* passage rather than a freshly-introduced one |
| Graduation pass-count | 4 consecutive full passes (Stabilizing and Settling) | Motor-learning research on repetitions-to-consolidation, same open question as `REQUIRED_REPS` above |
| Tempo floor (Settling only) | ~70–75% of target | Real data on what tempo fraction predicts durable retention vs. just current fluency. **Corrected (Pass 61): Holding no longer has a tempo floor at all** — the original sketch's "starts ~85% +5/pass, caps 100%" was built and later retired outright, replaced by the periodic rep-only harder check in the table above; a Holding pass now counts toward interval growth as soon as it meets the rep requirement, full stop |
| `practiceBPM` step sizes | Gap-proportional by default (see tempo-ratchet row above); the flat `bpmSteps` delta (+2 pass / −2 soft-miss / −2 fail) is the fallback only, for a chunk with no `targetBPM` to be proportional against | Real variance in how learners actually respond to incremental tempo pressure. **Corrected (Pass 26/59): fail no longer uses a steeper pullback** — it resets to the chunk's own recorded entry tempo for the stage it demotes into (falling back to the same flat step as pass/soft-miss only when nothing's recorded), not the originally-sketched ~−8 to −10 |
| Revival auto-trigger thresholds | stop count > 5; 2+ chunks (or 1 combo) lost in a run-through; 60+ days untouched | Product judgment calls, not research-backed — flagged here so that's explicit |
| Abandoned-plan reminder thresholds (Pass 83) | First fires at 14 days since last logged session; re-fires every 7 days after (21, 28, ...) | Product judgment calls, same category as the revival thresholds above — not research-backed, and not derived from the 60-day revival threshold either (a different question: this fires for a piece *not yet* finished, not one already learned) |

## Review model v2 constants (planned)

Decided 2026-11-16. **Passes 137 to 143 have built the rows marked (built); the rest are not built, and nothing in `src/` uses them yet. Pass 144 re-measured the whole model on the real code and changed no number here ([Decisions.md](Decisions.md#review-model-pass-144-build-2026-11-23)).** The rules are in
[Algorithms.md](Algorithms.md#review-model-v2-planned) and the reasons in
[Decisions.md](Decisions.md#review-model-overhaul-decided-2026-11-16). Every number below was
chosen by the owner or by a simulation's reading of her intent, not derived from any study; the
simulation itself only checks how even the daily load comes out and whether every chunk reaches
Holding, never whether a person retains the music. For a piece on the new model, the table's "Ladder
stage intervals" and "Graduation pass-count" rows above are replaced by the rows here. A build pass
that changes a number updates its row.

| Constant | Value | Where it will live | What it should eventually be backed by |
|---|---|---|---|
| Passes to leave Stabilizing and Settling | Workable, Challenging, Difficult: 1, 2, 3 up to 30 days; 2, 3, 3 to 60; 3, 4, 4 to 90; 3, 4, 5 beyond (the owner's table, 2026-11-16) | Pass 139 (built), `PASS_TABLE_ROWS` in `lib/ladder.js` | Motor-learning data on passes to consolidation by difficulty, and whether it really falls with a longer plan |
| Plan-length boundaries | 30, 60 and 90 calendar days, upper bound included (confirmed 2026-11-16) | Pass 139 (built), `passTableRowIndex` | Whether the number of passes a chunk needs changes in steps at these lengths or smoothly |
| Row for a plan set by minutes per day | the longest row ("over 90 days") and the 90-day windows | Pass 139 (built, the row), 140 (built, the windows: `reviewPlanDays`), 143 | Typical real lengths of minutes plans |
| Strong pass | a Full pass at 85% or more of target tempo counts as two | Pass 139 (built), `STRONG_PASS_FRACTION` in `lib/ladder.js` | Where "close to target" starts to predict durable retention (the existing tempo-maintenance threshold, 0.85, is a different row above and happens to be the same number) |
| Half credit for a join | 0.5 of a pass for each chunk a Full join covers (the visiting chunk too), never enough to move a chunk up, and a join is never the visiting chunk's own turn | Pass 141 (built 2026-11-21; `formCreditPlan` and `addHalfPass`) | Whether practising a seam helps each of its two chunks, and by how much; it costs Holding share on the real code (0.90, against 0.965 if the visiting chunk got a full pass; re-measured in Pass 144 with run-throughs in: 0.908 against 0.979, which is the whole shortfall on 45 and 75 day plans). `HALF_PASS_CREDIT` in `lib/ladder.js` |
| Credit for a combo | the visiting chunk's own session (it can move up); half a pass for each neighbour on a Full pass, none otherwise (credit follows how much of a chunk was played) | Pass 141 (built 2026-11-21; `formCreditPlan`) | Whether a combo that covers half of each neighbour deserves half a pass for them |
| Return rotation | chunk, join, combo for a Difficult chunk; chunk, join, chunk for the others; it moves only with Full passes and a failed return is repeated as the plain chunk | Pass 141 (built 2026-11-21; `reviewFormRotation`, `rotationState`) | Whether one return in three as a join (or one in three as a combo for a Difficult chunk) is the right mix |
| Next-day touch | for Difficult chunks and any chunk whose learning session was not a Full pass; counts as one pass; cannot promote | Pass 138 (built) | Whether a touch the next day, for these chunks only, is the right rung (the existing Tier 1 first touch is the same idea; see the first rows of the ladder section above) |
| Whole-piece run-through cadence | the practice day after the last chunk is introduced, then every 3 practice days, never the last practice day, final day kept | Pass 142 (built), `RUN_THROUGH_EVERY_PRACTICE_DAYS` in `lib/runThrough.js` | Whether a run-through every 3 days helps more than every 2 or 5. Measured cost: about 2.5 minutes per practice day on average; 6% to 23% of the plan as first drawn but **1.6% to 3.3% of the time a learner really spends** (Pass 144's correction), 2.1% to 4.8% at every 2 days and 0.6% to 1.5% at every 7. Pass 144 asked whether 3 is still right with no credit to give back: evenness and Holding barely move with the rhythm, so 3 was kept ([Decisions.md](Decisions.md#review-model-pass-144-build-2026-11-23)) |
| Run-through credit | **none: removed by the owner, 2026-11-22.** A run-through is not a review for any chunk (it had been one pass for each chunk past Stabilizing whose last visit was at least that stage's earliest gap ago) | Pass 142 (not built, by decision) | Whether one clean full run should count for the chunks inside it, if a later pass ever reopens it |
| Stabilizing window | earliest 4.5% of the plan (2 to 3 days), latest 16% (3 to 7) | Pass 140 (built), `WINDOW_SHARES` in `lib/ladder.js` | Forgetting-curve data for a just-learned passage, and what spacing an early review window actually needs |
| Settling window | earliest 8% (3 to 4 days), latest 28% (6 to 12) | Pass 140 (built), `WINDOW_SHARES` | Same, for a passage already stabilized |
| Holding first gap, window and growth | first gap 16% of the plan (7 to 10 days), plus or minus 40%, each later gap 30% longer | Pass 140 (built), `HOLDING_*` constants in `lib/ladder.js` | How retention of a consolidated passage decays, which sets how fast the gap can safely grow |
| Holding maximum | 30 days for every plan length (the owner changed it from 35% of the plan, 2026-11-16), applied to the window as well as the gap | Pass 140 (built), `HOLDING_MAX_DAYS_V2` | How long a learned piece can go unreviewed before it needs a refresher; it also governs a piece long after its plan |
| Protected share of each day | a third, for new material and for chunks not yet at their third review ("established" is four logged sessions, `ESTABLISHED_AFTER_SESSIONS`, a reading of "third review") | Pass 140 (built), `placeWindowedReviews`; measured to cost about 0.03 of evenness in Pass 140, 0.011 in Pass 144 (joins as returns, run-throughs in) | How much of a day new and newly learned material needs to keep pace |
| Slip allowance | a review the day's budget keeps deferring may pass its latest day by up to 2 extra intervals (twice its window's latest gap, in days) | Pass 140 (built), `REVIEW_SLIP_INTERVALS` | How late a review can be before the passage is lost, by stage |
| Timer alert | fires at the card's planned time (`plannedMinutesFor`: effort times `EFFORT_TO_MIN`, and on review model 2 a review card 0.7 of that, so it inherits those rows' guesses), never sooner than 5 minutes (`TIMER_ALERT_FLOOR_MINUTES`, a guess); the owner changed it on 2026-11-16 from fixed 20, 15, 15, then 10 minute limits by session number | Pass 138 (built) | Real data on how long a session on one chunk stays productive, whether the plan's own estimate is a good moment to speak up, and where a floor should sit (Pass 145 makes the planned time learn from logged sessions, and the alert follows it) |
| Review share, until your own times say otherwise | a review takes 0.7 of the chunk's own learning time | Pass 145 (built), `REVIEW_SHARE_START` in `lib/pace.js` (the owner's number, 2026-12-05; a different number from `REVIEW_PRICE_SHARE` above: this one is a share of her OWN logged learning time, shown beside the planned price and never applied to it) | Where "your pace" starts for a review card | Real reviews from several people, by review number |
| How much your own times are trusted | n / (n + 10), n = chunks timed to a Full pass, by difficulty (0 chunks 0, 5 a third, 10 a half, 50 83%) | Pass 145 (built), `PACE_TRUST_K` | How fast a few chunks outweigh the app's 2.5 and 0.7 | Scoring past predictions against real history (Pass 146) |
| Chunks needed before a not-yet-passed chunk gets an estimate | 3 timed chunks of its difficulty | Pass 145 (built), `PACE_MIN_CHUNKS` | When the first "your pace" shows on a new chunk | The same scoring |
| Cap on one attempt in the pace figures | 3 times the typical timed attempt of its difficulty, once there are 5 timed attempts | Pass 145 (built), `SESSION_CAP_FACTOR`, `SESSION_CAP_MIN_ATTEMPTS` | How far a forgotten timer can move a figure | How long real attempts run |
| Review numbers tracked apart | 1 to 6; a later review reads the sixth | Pass 145 (built), `MAX_REVIEW_BUCKET` | How finely the falling cost of reviews is learned | The same |
| Run-through time, until a piece has its own | 8 minutes per 100 measures, a guess; replaced by the "typical run time" field (times target tempo over current tempo, never less than the run time), then by the median of two or more logged run-throughs | Pass 142 (built), `RUN_THROUGH_GUESS_MIN_PER_100_MEASURES`, `runThroughPrice` in `lib/runThrough.js` | Real timing of whole-piece run-throughs, and whether the tempo ratio (a run takes target over current times as long) matches how people really play |
| Longest minutes plan, and the alert | 183 days (six months); a budget that cannot be met inside it gets this length and an alert | Pass 143 (built), `MAX_MINUTES_PLAN_DAYS` (the owner's limit, 2026-11-22) | Real data on how long people will follow one plan; what is done with a piece that does not fit (a bigger daily budget, smaller chunks, or a different piece) |
| What "fits" means for a minutes plan | the average practice day, from day 1 to the day every chunk is in Holding, is no more than the minutes per day plus 10% (`MINUTES_PLAN_LEEWAY`, her word 2026-12-01; it was strict before); a simulated learner who does every task and gets every Full pass at a constant tempo | Pass 143 (built), `fitsAt` and `playMinutesPlan` in `lib/minutesPlan.js` | Whether 10% is the right band (measured 2026-12-01: it shortens a plan only where the budget binds, by up to about a sixth, and 100 balanced measures at 30 minutes a day went from not fitting to fitting at 182 days); a real learner's pace and tempo (Pass 146 scores estimates against her history) |
| The days-mode "at least N/day on average" figure | the average practice day of a simulated learner who does every task and gets every Full pass, played to the plan's date on the piece's own review plan, rounded UP to the next 5 minutes (`DAY_FIGURE_STEP`); display only | Pass 150 (built), `averagePracticeDay` in `lib/minutesPlan.js` | Real practice data (Pass 146 scores the price it rests on): a real learner logs Partial passes and misses days, so the figure is a floor on the average, and the busiest tenth of days ran 1.4 to 1.9 times it on the pieces measured |
| Search bounds of a minutes plan | a week to six months, bisection after trying the last three days of the range | Pass 143 (built), `MIN_MINUTES_PLAN_DAYS`, `TOP_DAYS_TRIED` | Fitting is jittery near the shortest (see Algorithms.md), so a different search could give a shorter plan |
| "How did that feel?" | a whole number 1 to 10, optional, one per run-through, read by nothing (display only: the previous run-through's number) | Pass 142 (built), `isValidFeel` in `lib/runThrough.js` | Nothing yet: it feeds no rule. If it ever should (a trend, a prompt), that is its own decision |
| Near-tie allowance in placement | a day within 2 average days' worth of minutes of the lightest day in a window counts as tied with it, and the earliest such day wins (`PLACEMENT_NEAR_TIE_SHARE`); 0 is the strictly-lightest rule | Pass 140 (built), `lib/scheduling.js` | Measured only: on 48 plans 0 gave 91% of chunks in Holding at 0.407 variation, 2 gave 98% at 0.410, always the earliest day 100% at 0.441 and 12% more time (Decisions.md, "Review model, Pass 140 build") |
| Plan average used as the placement target | the average daily minutes over the practice days still ahead, counting each chunk's next review at its earliest day (a plan only knows each chunk's next review) | Pass 140 (built), `computeTimeline` | Whether the target should instead estimate the whole run's average load, as the design simulation did |
| Simulation assumptions | reviews at one third of the app's price, and at full price; every pass a Full pass; every run-through clean | the scratch simulation (not committed); Pass 140's real-code measurement (`test/review-windows.test.mjs`, at the app's own price); Pass 144's 18-plan recorded subset (`test/review-model-whole.test.mjs`). The grid's learner is perfect: no Partial passes, no missed days | Real review durations and real outcome rates, from logged sessions (Tier 13) |

## Technique practice constants

Canonical inventory for Technique practice (built in Passes 99–104; the
`TECHNIQUE_*` exports in `src/lib/constants.js`). Design: [Technique-Practice.md](Technique-Practice.md).
Decisions: [Decisions.md](Decisions.md#technique-practice). All are
starting values picked by feel, not derived from any study; the slow-tier
numbers in particular are explicitly marked "tune after real use".

| Constant | Value | What it controls | What it should eventually be backed by |
|---|---|---|---|
| Circle-of-fifths lap | 24 days | One key of the day per day, major then relative minor, around the circle | Fixed by the 24 major/minor keys, not tuned — listed because the walk's pace follows from it |
| Starred pace | about 3 days a week | Target return interval for a starred scale (7 ÷ 3 ≈ 2.3 days) | Real data on how often a scale needs revisiting to keep improving vs. just staying put |
| Repertoire-key pace | about 4 days a week | Target return interval for a scale in a key an active piece uses (7 ÷ 4 = 1.75 days) | Same as above |
| Both (repertoire and starred) | 3–4 days a week, alternating weeks | Target return interval for a scale that is both. **Replaces the brief's original multipliers** (repertoire x3, starred x2, multiplied and capped at x5 on the 24-day lap — about every 8, 12, and 5 days), superseded in Pass 98 | Same as above |
| Recommended starting tempo | 85% of the last verified even tempo | The "start here" tempo shown on an expanded task card | Real data on what fraction of a clean tempo makes a useful warm-up start |
| Minutes per scale | 5 | Time each technique task adds to Master Agenda's Total planned | Real timing data from logged technique practice |
| Tasks per day | 3 (max) | Size of each day's technique list, including carried-over tasks | Same as above, and how much technique time users actually keep up with |
| Methods per scale | 3–4 | How many practice methods each task suggests | Whether more or fewer methods changes how much of the task gets done |
| Slow tier cut-off | slowest third of the in-rotation items, by count (`TECHNIQUE_SLOW_FRACTION`) | Which items count as "slow" for tier 2. By count, not by tempo range, so a new library with no tempos yet doesn't make every item "slow" (Pass 99) | Tune after real use (Decided 2) |
| Slow tier cooldown | 7 days | A slow item isn't offered again by tier 2 within 7 days of being practiced | Tune after real use (Decided 2) |
| Pace spacing | at least 2 days apart (`TECHNIQUE_PACE_MIN_GAP_DAYS`) | A starred or repertoire scale isn't offered two days running unless the rest of the week can't hold its remaining days otherwise, so 3–4 days spread across the week | Not from the brief; an engine choice in Pass 99. Real data on whether spacing or back-to-back days helps more |
| Tempo range | 30–300 (`TECHNIQUE_MIN_TEMPO` / `TECHNIQUE_MAX_TEMPO`) | Accepted even-rhythm check tempo and Add-form starting tempo. 30 is the mockup's floor; 300 is a sanity ceiling added in the Pass 101 review so a typo can't become the baseline | Real data on the fastest tempos people log; raise the ceiling if anyone legitimately exceeds it |
| Library "rotation priority" sort weights | slowness 70%, days since last checked 30% (capped at 21 days) | Display order of the Library's default sort only — never the engine's tiers. Taken from the approved mockup; local constants in `TechniqueLibrary.jsx` | Whether this order actually matches what users want to see first |
| Week-alternation start date | 2024-01-01, a Monday (`TECHNIQUE_WEEK_PARITY_EPOCH`) | Which calendar weeks count as "even" (4 days) vs. "odd" (3 days) for a scale that is both starred and repertoire | Arbitrary anchor, not a tuning value; changing it only swaps which weeks are 3 vs. 4 |

## Interface constants

Plumbing for how the interface feels, not practice science. Picked by feel in Pass 125 and not
measured; tracked here so they don't go untracked. All in `lib/dragScroll.js` (the piece list's
drag-scrolling; see [Decisions.md](Decisions.md#ux)).

| Constant | Value | What it controls | What it should eventually be backed by |
|---|---|---|---|
| Drag-scroll zone | 36 px (`DRAG_SCROLL_EDGE`) | How close to the piece list's top or bottom edge a dragged piece must be before the list starts to scroll (a list too short for two zones gets two half-height ones) | Real use with a mouse and a trackpad: too small and the edge is hard to hit, too large and the list moves when it should not |
| Drag-scroll top speed | 8 px per 16 ms tick, about 500 px a second (`DRAG_SCROLL_MAX_STEP`) | How fast the list scrolls with the piece at (or past) the edge; slower further in, and 0 on the zone's inner border | Same. A browser that already scrolls such a list natively (Chrome may) adds its own on top, so there it feels faster |
| Drag-scroll tick | 16 milliseconds (`DRAG_SCROLL_TICK_MS`) | How often the scrolling step is applied | Not tuned: about one screen frame |
| Drag-scroll quiet allowance | 700 milliseconds (`DRAG_SCROLL_STALE_MS`) | How long the list may hear nothing from a drag before it stops scrolling by itself (what the pointer leaving the list looks like). A browser sends "dragover" every 50 to 350 ms while a drag is held over the list, so this has to be longer than that | How often the owner's browsers (Safari) really send it. Too short makes the scrolling stutter; too long keeps it going a moment after the pointer left |

## Account sync timings

Plumbing, not practice science: none of these touches scheduling, confidence or
what a person practices. They were picked by feel in Passes 111, 115, 116 and 119 to 122b
and were **not tracked here until the 2026-10-15 wrap-up** (Passes 119 to 122b until the
2026-10-26 one), against this file's own rule that a hand-picked constant must not go
untracked. Design:
[Accounts-and-Backend.md](Accounts-and-Backend.md#keeping-the-backup-current-pass-111)
and [the Pass 116 section](Accounts-and-Backend.md#noticing-that-another-device-changed-something-pass-116).
All live in `lib/accountSync.js` unless noted. None has been measured: the owner
is the only account so far, so "real use" below means hers.

| Constant | Value | What it controls | What it should eventually be backed by |
|---|---|---|---|
| Startup delay before the first upload look | 2 seconds (`SYNC_STARTUP_DELAY_MS`, `App.jsx`) | How long after startup or sign-in the first run looks at what's waiting | Real data on how soon after load changes are waiting |
| Quiet period | 5 seconds (`SYNC_QUIET_MS`) | Wait after the last change, so several logged in a row become one upload | How often real practice logging comes in bursts |
| Longest wait | 60 seconds (`SYNC_MAX_WAIT_MS`) | A change is never kept waiting longer than this just because more keep arriving | Same |
| Wait for a fresh look before an upload | 2 seconds (`BEFORE_UPLOAD_RETRY_MS`, Pass 126 follow-up) | With the automatic switch on, an upload run that could not take its own look (declined because the "online" look was running, not believed, or busy) waits this long and looks again instead of uploading blind | How long a look takes in real use (about 20 ms against the stand-in; a few hundred on a phone). Only needs to be longer than that and shorter than the first retry gap |
| Retry gaps | 30 seconds, 2 minutes, then every 10 minutes (`RETRY_GAPS_MS`) | Time before the next attempt after a failure. Any success restarts the count, and the browser's online event retries at once | How long real outages and paused projects last |
| "Isn't answering" threshold | 2 failures in a row (`NOT_ANSWERING_AFTER`) | When the status stops saying "waiting" and says the account service isn't answering (a paused project looks like no connection) | How often a single failure is transient in real use |
| Sends remembered per item (Pass 115) | 5 (`MAX_SENT`) | How many recent upload attempts' fingerprints are kept, so a lost confirmation reads as this device's own earlier upload instead of a conflict. Past 5 unconfirmed attempts the oldest is forgotten | How many attempts really pile up before a confirmation lands (a long offline stretch with many edits and retries could pass 5) |
| Startup delay before the first check of other devices (Pass 116) | 4 seconds (`CHECK_STARTUP_DELAY_MS`, `App.jsx`) | A little after the upload look, so a waiting upload goes first | Same as the upload delay |
| Check on focus or when the page becomes visible | at most once a minute (`CHECK_FOCUS_GAP_MS`) | How often returning to the window can start a check | How often people switch windows, against how current the "Changes from another device" line has to be |
| Check on the clock | every minute while the page is visible (`CHECK_EVERY_MS`, 60 seconds; it was 5 minutes until Pass 120) | How stale that line may get, and how soon an automatic update (switch on) can arrive. Each check is about 3 KB of ids, revisions and deleted dates | Same |
| Clock look | every 15 seconds (`CHECK_TICK_MS`; 60 seconds until Pass 120) | How often the page asks whether a check is due (a look at the clock, no request). Short enough that drift cannot space checks a minute or two apart | Not tuned: it only bounds how late a due check can start |
| Tab lease heartbeat (Pass 119) | 10 seconds (`LEASE_HEARTBEAT_MS`, `lib/tabSync.js`) | How often the one tab of a browser that does the account work says it is alive | How long a real background tab is frozen for, in the browsers people use |
| Tab lease takeover (Pass 119) | 30 seconds (`LEASE_STALE_MS`) | How long a lease may go unrenewed before another tab takes it over. A takeover is never later than 32 seconds; with a 5-second look it measured at 35 | Same |
| Tab look (Pass 119) | every 2 seconds (`LEASE_CHECK_MS`) | How often every tab looks at the lease (the holder renews, the others watch) | Same |
| Lease claim confirmation (Pass 119) | 250 milliseconds (`LEASE_CONFIRM_MS`) | After claiming the lease a tab waits this long and looks again before believing it, so two tabs claiming at once settle on one | The real delay between two processes sharing `localStorage` (a few milliseconds; not measured) |
| First screen in Review (Pass 121) | **Removed 2026-10-31** (`BULK_MIN` was 3) | It opened Review with one screen for three or more practice-record questions. Since Pass 126 the engine combines practice, so no such question is ever asked and the screen was deleted | Nothing: there is no longer a constant to back |
| Conflicts kept per held piece (Pass 120) | 200 (`MAX_CONFLICTS`, `lib/accountSync.js`) | How many conflicting parts a held piece's device-record entry remembers, so the record cannot grow without end | How many conflicts a real held piece has (not measured) |
| Saved app files kept by the offline worker (Pass 123) | 60 (`MAX_ASSETS`, `public/sw.js`) | How many `/assets/` copies the worker keeps before dropping the oldest (about one per app version). Nothing depends on the number; it only stops the store growing without end | How much a device should keep, from real use |
| Answers remembered (Pass 122b) | 500 of each kind (`MAX_DECLINED`) | How many declined pieces, and how many declined pairs, a device remembers per account (the newest are kept). Nothing depends on the number; it only stops the record growing without end | How many a real person ever declines |
| Recently deleted window (Pass 122) | 30 days (`RECENTLY_DELETED_DAYS`, `lib/recentlyDeleted.js`) | Two things at once: how long "Recently deleted" lists a deleted piece, and how long a deletion made on another device arrives by itself (automatic switch on). An older deletion is only listed, with "Delete it here too" and "Keep it". **Nothing is erased when the window ends**: a deleted piece only ever has `deleted_at` set in the account, so the window bounds what the app offers, not what exists. The owner said yes to "30 days" (2026-10-23); it is her number, not a measured one | How long people really take to notice a piece was deleted by mistake. Keep it at or below however long the account is ever allowed to keep deleted rows |

## Open research questions

- **Does the spacing-effect literature (typically studied on verbal/declarative
  recall) actually transfer to motor/procedural skill learning at the
  fidelity this app assumes?** The `[1,3,7,14]` offsets are borrowed from
  general spaced-repetition practice, not validated for instrumental
  practice specifically.
- **Is clean-rep count at a given tempo actually a good proxy for
  durable learning**, or does it reward fluent-but-shallow repetition over
  slower, more effortful practice known to produce better retention
  ("desirable difficulties")?
- **What forgetting-curve shape actually fits a practiced-but-unreviewed
  musical passage?** This directly determines what the recency-decay term
  in `computeAutoConfidence` should look like, and it's currently a guess.
- **What does "maintenance" cadence look like for a piece already learned**
  (relevant to [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md) Stage 4)
  — a candidate answer is now designed (the Holding stage: 14 days
  expanding to an 8–12 week cap, see the spaced-repetition ladder section
  above), but it's a hand-picked starting guess, not validated against any
  real retention data yet.

## Why this matters now

[Roadmap.md](Roadmap.md) item 4 — a genuinely *learned* (not hand-tuned)
confidence/interval model — is explicitly gated on having enough session
history to tune against. This document is where that tuning should start:
before building a learned model, get an honest answer to "which of today's
hand-picked constants would a learned model even need to replace," which is
exactly the table above.
