# Algorithms

> **Purpose:** The canonical description of every non-trivial computation in
> MeasureOne — what it does, why it's shaped that way, and what regression to
> watch for if you touch it. This is the doc to read before changing any
> function listed here.
> **Audience:** Anyone modifying scheduling, confidence, or chunking logic —
> future Claude Code sessions especially. Several sections below exist
> specifically because a past regression needs a name so it doesn't quietly
> reappear.
> **Scope:** The computations themselves. Data shapes live in
> [Data-Model.md](Data-Model.md); which UI surfaces call these functions
> lives in [User-Flows.md](User-Flows.md) and [Architecture.md](Architecture.md);
> which constants are hand-tuned vs. evidence-based lives in
> [Research.md](Research.md).
> **Related:** [Data-Model.md](Data-Model.md) · [Research.md](Research.md) ·
> [Decisions.md](Decisions.md)
> **Update when:** Any function named here changes behavior — this doc should
> describe the *current* algorithm, not the original one. If you're fixing a
> bug that this doc already warns about, that's a signal the doc did its job;
> update it to describe the fix, don't just delete the warning.

All of the functions below live in `src/lib/*.js` (chunking.js,
scheduling.js, confidence.js, revival.js, ladder.js, storage.js) as pure
functions of `piece` (and, for chunk-level functions, a specific chunk) —
see [Architecture.md](Architecture.md#file-structure-current) for the
current file layout. `App.jsx` calls these from its state handlers; it
doesn't define them.

## Chunking

`generatePracticeChunks(piece)` / `generateTransitionChunks()` /
`generateComboChunks()` / `generateAllChunks(piece)` — pure functions,
`piece` → chunk arrays.

- Chunk size comes from `autoChunkSize()` (flat 4 measures, regardless of
  piece length — previously tiered 2/4/8/12 by piece length, simplified per
  [Decisions.md](Decisions.md#scheduling)) or `piece.customChunkSize`, via
  `chunkGridSize()` — the one place that formula lives.
- **Chunk boundaries are that uniform grid plus `piece.chunkSplitPoints`**
  (Pass 97): extra boundaries a learner adds by splitting a chunk in two.
  `generatePracticeChunks` merges the two into one sorted, deduped boundary
  list, so a split is just another boundary and everything downstream is
  unchanged — see [Splitting a chunk](#splitting-a-chunk-pass-97). Unsplit
  pieces (`chunkSplitPoints: []`) behave exactly as before.
- Each chunk's difficulty is the average of its measures' difficulty
  ratings (`weightedDifficultyFromArray`), bucketed into easy/medium/hard.
- Recurring material reduces a chunk's `effort` (the unit the scheduler
  budgets against) via `effortMultiplier` — already-familiar passages don't
  consume schedule budget meant for genuinely new material.

See [Data-Model.md](Data-Model.md#practice-chunks-vs-sections-vs-transitions-vs-combos-vs-run-throughs)
for what each generated `kind` means.

### Migrating orphaned progress after a chunk-id-shifting edit

A practice chunk's id is `c${start}` — purely a function of where it
starts, which is itself a function of `totalMeasures`/`chunkMode`/
`customChunkSize` (chunking always restarts counting at measure 1) and, since
Pass 97, `chunkSplitPoints`. Edit any of the first three fields and every
chunk from the first boundary shift onward gets a **different id**, even though the underlying measures are
the same piece — `piece.progress[oldId]` (sessions, ladder stage,
`practiceBPM`, everything) no longer matches anything in the freshly
generated chunk set. **The very first chunk (`start === 1`) always keeps
id `"c1"` regardless of size changes** — only later chunks can actually
become orphaned, and only when the new step size doesn't realign with the
old start positions (e.g. an old size that evenly divides the new size
orphans nothing at all).

`migrateOrphanedProgress(oldPiece, newPiece)` (resolved from an open
question — see [Decisions.md](Decisions.md#open-questions)) reattaches an
orphaned entry
to whichever *current* chunk overlaps its old measure range the most,
instead of leaving it permanently stranded under a dead id. Called once,
from `App.jsx`'s `handleSavePiece`, comparing the live (pre-edit) `piece`
against the about-to-be-saved draft — a no-op (same object reference back)
when the edit didn't touch any of the three id-affecting fields. A split
point a structure edit *loses* (see
[Interaction with a later Settings structure edit](#interaction-with-a-later-settings-structure-edit))
leaves that split's second-half progress entry orphaned rather than merged
back into the first half — rule 1 below (never overwrite a chunk that already
has its own progress) is what keeps it from being attached anywhere; there is
no merge of two halves' history yet (deferred, see
[Decisions.md](Decisions.md#splitting-a-chunk-pass-97)).

It's a heuristic, not a guaranteed-correct remapping — there's often no
single right answer once boundaries genuinely move. Three rules keep it
from ever doing worse than simply leaving an entry orphaned (the
pre-existing status quo):

1. **Never overwrites a chunk that already has its own real progress** —
   only ever attaches to a new id with no entry of its own yet.
2. **Never lets two orphaned entries claim the same target** — if chunk
   size grows enough that two old chunks collapse into one new one, the
   earlier old chunk (by measure order) wins; the other stays orphaned
   under its own old id, not discarded, not merged into the winner.
3. **Matched by greatest measure-range overlap, ties broken by the
   earliest-starting candidate** — a plain, explainable "most of this old
   chunk's content is now in this new chunk" reading.

Scoped to base practice chunks (`kind: "section"`) only. Transitions and
combos derive their ids from practice-chunk ids
(`` `t_${a.id}_${b.id}` ``/`` `x_${c.id}` ``) — remapping those too would
mean running the same heuristic a second time over a dependent, derived id
space, not attempted here; a connector's progress orphaned by the same
edit stays orphaned exactly as it always has.

## Section run-throughs

`computeSectionRunThroughs(piece, practiceChunks)` — computed live (not
persisted, not part of `generateAllChunks`'s output), used only by
`SectionRunThroughPanel`. A single-section run-through and a section-pair
run-through differ in how they first become eligible (Pass 49) but now
share the same repeating due/locked-preview gate once eligible — see the
two subsections below.

### Single-section run-throughs: a repeating gate, not a one-time unlock

**As of Pass 49, a single-section run-through (`kind: "section-runthrough"`)
does not just unlock once and stay available.** It goes due → not due → due
again as the section's slowest-progressing chunk picks up more sessions,
computed fresh on every call from live session counts — no persisted state,
same pattern as everything else scheduling-related in this codebase.

`sectionRunThroughGate(section, piece, bySectionId)` (`lib/chunking.js`) is
the gate itself, returning `{ minCount, due, lockedPreview }`:

- **The gating metric** is each assigned chunk's count of *confirmed,
  logged* sessions — `loggedSessions(sessions).length` (`lib/utils.js`),
  not raw `sessions.length`. A skipped Interleaved attempt or an
  unconfirmed provisional one is stored in the same array
  (`handleLogSession`, `App.jsx`) but isn't a completed rep, so it must not
  advance a chunk toward unlocking or re-unlocking a run-through — fixed
  after initial review caught that the first cut of this gate used raw
  `sessions.length`, the same way `isSectionLearned` still does, and so
  counted skips/provisionals too. This is a **deliberate divergence** from
  `isSectionLearned` (unchanged, still raw `sessions.length`, out of scope
  for this fix): a chunk touched only via a skip or an unconfirmed
  provisional can read as "learned" (Overview's stat) while contributing 0
  toward this gate — "has this chunk been touched at all" and "how many
  real reps does this chunk have" are different questions, so the two
  functions are allowed to disagree. The section's own count, `minCount`,
  is the **minimum across its chunks** — the run-through is a play-through
  of the *whole* section, so it's only meaningful once every included chunk
  has actually reached that count; the slowest chunk sets the pace for the
  whole section, not an average or the fastest chunk.
- **Threshold sequence: 1, 3, 5, 7, ...** — first unlock at 1 (matches the
  pre-Pass-49 condition exactly, so nothing changed about *when a section
  first becomes eligible*), then a flat "+2" step forever. This is exactly
  the odd positive integers, so `due` reduces to a parity check —
  `minCount % 2 === 1` — rather than needing an explicit threshold list or
  any memory of which thresholds were already consumed. One consequence
  worth internalizing: logging the run-through itself does **not** advance
  `minCount` (it writes to the synthetic `sr_<sectionId>` progress key, not
  to any practice chunk's `sessions`), so a section can sit due
  indefinitely if its chunks aren't practiced again — there is no
  "complete it to dismiss it" interaction, only "the underlying chunks
  advance past it."
- **`lockedPreview`** covers the day before a new threshold is crossed:
  every chunk except a single slowest one has already reached the upcoming
  threshold, so that one chunk's next logged session is what crosses the
  whole section into being newly due. This requires the minimum to be held
  **uniquely** by one chunk — if two or more chunks tie for slowest, a
  session on just one of them can't cross the section yet (the other still
  holds it back), so there is no single "next session" to preview.
  `lockedPreview` and `due` are mutually exclusive by construction (the
  parity check only runs on the `!due` branch).

`computeSectionRunThroughs` includes a single-section entry whenever
`gate.due || gate.lockedPreview`, carrying a `locked: gate.lockedPreview`
field `SectionRunThroughPanel` reads to pick one of two render branches: a
normal, loggable `ChecklistItem` when due, or a grayed/disabled preview row
(a small component local to that file, not `ChecklistItem` itself) when
locked — styled off the same `disabled`-state CSS classes `ChecklistItem`
already uses for its own checkbox and "Log practice" button before required
input is filled in, so a locked task reads as a preview of the same kind of
row rather than a visually distinct one. When neither `due` nor
`lockedPreview` holds, the section contributes nothing to the list at all —
this is what makes the panel now read as a real, appearing/disappearing day
task instead of a permanently-available option sitting in the background
once unlocked, which was the pre-Pass-49 behavior this replaced.

**Since Pass 68**, `SectionRunThroughPanel` also gates its own render on
`isRealToday` (passed down from `TodayTab`), skipping the
`computeSectionRunThroughs` call entirely when it's false. Neither
`sectionRunThroughGate` nor `computeSectionRunThroughs` takes a day
parameter — both answer "is this due right now" off live totals, which is
correct for what they're asked, but meant the panel used to show that same
live answer on a browsed past (or future) day, mislabeled as that day's
own status; logging one from such a day would also have attributed the
session to `currentDay`, silently backdating it. Gating the panel itself,
not the two `lib/chunking.js` functions, fixes both: the display mislabel
directly, and the backdating risk for free (`currentDay` at render time is
now always the real current day by construction). See
[Decisions.md](Decisions.md#ux) for the fix and why the early return can't
be written literally before the component's `useMemo` call without
breaking React's rules of hooks.

### Section-pair run-throughs: a one-time unlock, then the same repeating gate

A combined section-pair run-through (`kind: "section-transition"`) between
two adjacent, already-learned sections still unlocks only once **every
practice chunk in the entire piece** has at least one logged session —
deliberately a later-stage drill, not an early one, per the code comment
at the top of the function — via the original, unchanged first-unlock
gate: `allChunksPracticed` (every chunk in the whole piece) plus
`isSectionLearned` on both neighboring sections (the plain ">= 1 session
per chunk" check, unaffected by `sectionRunThroughGate`).

**Once a pair clears that first unlock, it now gets the same repeating
due/locked-preview rhythm single sections get** — resolved, on direct
request, the open question Pass 49 deliberately left unanswered (the
stated case for the alternative — a section-pair is already a late-stage,
whole-piece-touched drill, so "repeat forever" might just be noise there —
was considered and the repeating treatment chosen anyway, for consistency
with the check-in rhythm a learner already expects from single sections).
`sectionPairRunThroughGate(sectionA, sectionB, piece, bySectionId)`
(`lib/chunking.js`) is the mechanism: the identical `{ minCount, due,
lockedPreview }` computation `sectionRunThroughGate` uses (both now call a
shared private helper, `runThroughGateFromChunks`, added specifically so
the two didn't duplicate the same four lines), applied to the **union of
both sections' assigned chunks** rather than one section's — the slowest
chunk anywhere in the pair sets the pace, the pair-level equivalent of a
single section's own "minimum across its chunks" rule.
`computeSectionRunThroughs` includes a section-transition entry only when
`gate.due || gate.lockedPreview` (previously: unconditionally, once first
unlocked), and now carries the same `locked: gate.lockedPreview` field
single-section entries already carry — `SectionRunThroughPanel` needed no
change at all, since it already renders `item.locked` generically for
whatever `computeSectionRunThroughs` returns, regardless of `kind`.

## Cold-Start check

`coldStartGateMet(piece)`, `coldStartDueThreshold(piece, today)`,
`applyColdStartLog(piece, day, avgBpm, notes, today)`,
`applyColdStartUnlog(piece)` — all in `src/lib/coldStart.js` (Pass 56). A
whole-piece cold play-through, offered once every section has genuinely
been covered, then re-offered at a widening gap since the piece was last
touched at all. Distinct from both the section run-throughs above (which
gate on *practice-chunk* coverage per section) and from
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented)'s
`isPieceLearned` (which requires every chunk at ladder Holding — a much
stricter bar for a different purpose, whether the *learning plan* is
done). A piece can clear this gate well before `isPieceLearned` is true;
the two are deliberately never combined into one check.

### The gate: every section's own run-through, at least once

`coldStartGateMet(piece)` is exactly
`piece.sections.every(s => ((piece.progress["sr_" + s.id] || {}).sessions
|| []).length > 0)` — raw `sessions.length`, matching `isSectionLearned`'s
convention (`lib/chunking.js`), **not** `loggedSessions()`-filtered the way
`sectionRunThroughGate` is. `sectionRunThroughGate` and `isSectionLearned`
already deliberately diverge on that exact question for their own reasons
(see [Section run-throughs](#section-run-throughs) above); this gate sides
with `isSectionLearned`'s simpler reading, per the pass's own reasoning: a
section's single-section run-through can only ever become due once
`isSectionLearned` holds for it (every assigned chunk touched at least
once), so requiring one logged `sr_<sectionId>` session per section
already implies the whole piece has been covered — no separate "every
chunk in the piece has a session" check is needed alongside it. Section-**pair**
run-throughs (`kind: "section-transition"`) are not part of this gate —
single-section coverage only.

`piece.sections` is never actually empty in normal use (`SectionsEditor`
floors at 1 section, `defaultPiece()` seeds one) — but `Array.every()` on
an empty array is vacuously `true`, so the function guards that case
explicitly and returns `false`, the same way `countLearnedSections`
already guards the identical edge case elsewhere in `chunking.js`. A
hand-edited or malformed import with zero sections can't misread as
"gate met" with nothing behind it.

### The repeating, escalating prompt

`coldStartDueThreshold(piece, today)` returns the threshold that should be
surfaced right now — one of **3, 7, 14, then doubling forever (28, 56,
112, ...)** — or `null` if the gate isn't met or nothing new is due. The
first three rungs are fixed by the pass; doubling past 14 is this pass's
own reasonable-default choice for the otherwise-unspecified tail (matching
the spirit of the maintenance ladder's own Holding-stage interval growth —
see [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-ladder-three-stages) —
not derived from any study, same hand-picked status as this app's other
scheduling constants, [Research.md](Research.md)).

**Deliberately a pure, uncached recomputation — including "was this
already shown" — rather than a persisted shown/dismissed flag on `piece`.**
The mechanism: compute the highest threshold `daysSinceLogged` (`=
daysBetweenInclusive(piece.lastLoggedAt, today) - 1`, same formula
`computeRevivalTriggers` already uses for its own staleness check) has
crossed, then compute the same thing one day earlier
(`daysSinceLogged - 1`) — "yesterday's" value. The threshold is due only
when the two disagree, i.e. only on the exact day a new threshold is
crossed; every day after that, until the next threshold, both
computations agree and the function reads `null`. This satisfies the
pass's "doesn't re-fire daily once crossed" requirement with no stored
state to go stale across gap cycles, and — just as important — no risk of
a write-driven effect hiding the panel the instant it renders. A more
literal reading of the pass's "track a `lastPromptedThreshold` value,
reset it on a new session" framing was tried first and rejected here: an
automatic "mark as shown" write, applied the way Pass 39's
`computeMinutesModeAutoExtend` effect applies its patch, would trigger a
re-render whose *very next* computation reads its own just-written state
and immediately un-shows the panel it had only just decided to show —
functionally invisible to a real user despite technically having rendered
for one frame. Because this is a live derivation off `piece.lastLoggedAt`
alone, "reset whenever any new session gets logged" (the pass's framing)
falls out for free: a new session moves `lastLoggedAt` forward (every
existing logging handler already does this, unchanged by this feature),
collapsing `daysSinceLogged` back near zero with nothing to explicitly
reset. Same "computed fresh every call, never a persisted unlocked flag"
spirit as `sectionRunThroughGate` above and this codebase's other
schedule-derived state (`chunkSet`/`timeline`, `isPlanActuallyComplete`).

`today` defaults to the real `todayISODate()` but is injectable, mirroring
`isExportReminderDue`'s `now` parameter (`lib/storage.js`) — lets tests
simulate the passage of days by varying `piece.lastLoggedAt` against a
fixed "today," the same style `revival.test.mjs` already uses for
`computeRevivalTriggers`'s staleness trigger, without needing to mock the
system clock.

### Logging: a separate synthetic key, not `"__consolidation__"`

`applyColdStartLog`/`applyColdStartUnlog` write to a new synthetic
`piece.progress["__cold_start__"]` entry — sessions shaped
`{ day, avgBpm, notes, gapDays, loggedAt, loggedDate }` — deliberately
**not** appended to `"__consolidation__"`'s existing sessions array, even
though the two are superficially similar (both a whole-piece play-through
logged outside the normal per-chunk flow). Two reasons: (1)
`computeRevivalTriggers` already reads every `"__consolidation__"`
session's `stopCount` indiscriminately for its ">5 stops" trigger — a
Cold-Start session carries no `stopCount` at all, so blending the two
would silently corrupt that trigger's meaning; (2) Progress's recent
practice-history list would otherwise blend a deliberately-cold gap test
in with routine scheduled consolidation days, losing a distinction worth
keeping. `gapDays` is captured from the piece's *pre-log* `lastLoggedAt`
(the gap that actually motivated this test), since the same call is about
to overwrite `lastLoggedAt` with today's date — the live gap value would
otherwise be lost the moment the session lands. `avgBpm` itself is
log-and-display only: stored and shown (the panel's own "last logged"
line) but nothing computes off it — no comparison against
`targetBPM`/`practiceBPM`, no effect on `computeRevivalTriggers` or
confidence math. **The manual-confidence connection this section
originally deferred is now built** — see
[Overall piece confidence](#overall-piece-confidence-pass-58) below and
[Decisions.md](Decisions.md#overall-piece-confidence).

**Surfaced on Progress's "Recent practice history" list.** Originally
found missing while documenting this feature (`computePracticeHistory`,
`lib/history.js`, indexed every progress entry purely by walking its
`doneDays` array, and `"__cold_start__"` entries deliberately carry no
`doneDays` at all — a Cold-Start check isn't tied to a specific scheduled
plan day the way a consolidation day is, so they were structurally
invisible to that indexing pass). Fixed the same session it was found:
`computePracticeHistory` now also indexes `"__cold_start__"` sessions
directly off each session's own `day` field, deduped per day the same way
`doneDays` itself would be.

`ColdStartPanel` (`src/components/tabs/today/ColdStartPanel.jsx`) is the
only surface that reads `coldStartDueThreshold` and renders the offer —
gated on the piece prop alone, no new App.jsx state or effect needed given
the live-derivation design above; `App.jsx`'s `handleLogColdStart`/
`handleUnlogColdStart` are thin wrappers around the two `apply*` functions,
mirroring `handleLogRunThrough`/`handleUnlogRunThrough`'s shape.

## Timeline / scheduler

> **Planned change (decided 2026-11-16, not built):** for a piece on
> [Review model v2](#review-model-v2-planned), rule 4's review placement (a review on its
> `nextDueDate`, flexing forward under pressure), the Tier 1 first touch, the treatment of
> transitions and combos as their own placed items, and the plan's one final-day
> "consolidation" run-through (which gains earlier ones) all change. Introduction placement (rule 1 and Pass 90's smoothing)
> does not. Everything below describes the model a piece is on today. **Pass 138 has built the Tier 1
> part** for a piece on `reviewModel` 2 (rule 3 of [Review model v2](#review-model-v2-planned)); a piece
> on today's plan places its first touch as described in rule 4 below. **Pass 141 has built the treatment of
> transitions and combos** (rule 4 of Review model v2): on a piece on `reviewModel` 2 `computeTimeline` places
> neither (no introduction day, so no first touch and no review either), and a return is priced at its form's own
> measures; every description below of a transition or combo being placed, spread, smoothed or reviewed is the
> model a piece is on today.

`computeTimeline(piece, chunkSet)` is the scheduler. It runs on every
`piece` change (see [Architecture.md](Architecture.md#state-management)),
so it always reflects the latest logged sessions. `piece.daysToLearn` is a
count of *calendar* days, not practice days — the first thing
`computeTimeline` does is compute which of those calendar days are rest
days (`computeRestDayFlags`, based on `piece.practiceDaysPerWeek`) and build
`learningDaysCalendar`, the ordered list of calendar day numbers that are
actually available for practice. Every placement step below walks that
filtered list — via `snapCapped`/`snapOrDrop`, which snap a raw calendar-day
offset forward to the next real practice day — instead of the raw
`1..daysToLearn` range, so new-chunk introduction, transitions, combos, and
spaced review never land content on a rest day. `days[i].type` is `"rest"`
for those days (0 minutes, nothing scheduled) alongside the existing
`"learning"`/`"consolidation"` types. See
[Decisions.md](Decisions.md#scheduling) for why this lives inside
`computeTimeline` rather than in `getCurrentDay`.

**Introduction order is difficulty-first, not raw measure order** (Pass 89
— `sortPracticeChunksForIntroduction`, run once, immediately before rule 1
below's effort-spreading loop even sees `practiceChunks`). The loop itself
(the boundary math rule 1 describes) is completely untouched — this only
changes what order chunks are *fed into* it. `practiceChunks` is sorted
into 4 priority tiers; ties within a tier keep the array's own (measure)
order as a stable secondary key (JS's `Array.prototype.sort` is stable, so
this falls out of sorting a copy of the array by tier alone):

- **Tier 0** — a chunk whose trouble spots just resolved. No data source
  for this exists yet (the Trouble-spot pass hasn't shipped), so this tier
  is a real slot in the ordering that currently produces no reordering on
  its own — always empty. Built now so that pass only needs to populate
  the set it's keyed off of, not touch this sort again.
- **Tier 1** — hard chunks (`difficultyLabel === "hard"`).
- **Tier 2** — a hard chunk's direct one-degree measure-neighbors: the
  chunk immediately before or after it, matched by measure boundary
  (`prevChunk.end + 1 === c.start` / `c.end + 1 === nextChunk.start`), the
  same adjacency `generateComboChunks` (Pass 5, `lib/chunking.js`) already
  uses to build a combo around a hard chunk — confirmed to match before
  building this, not a new adjacency rule invented for this pass.
  **Boundary matching, not raw array-index adjacency
  (`practiceChunks[i-1]`/`practiceChunks[i+1]`) — the two agree on the
  pristine, gapless list `generateAllChunks` produces (this is how the
  first-cut version of this tier was actually built and shipped), but
  disagree the moment `practiceChunks` is a *filtered* subsequence, which
  is exactly what a rescheduled remainder is** (`getEffectiveTimeline`
  calls this same sort on `subChunkSet.practiceChunks`, built from
  whatever's left unpracticed — see [Rescheduling](#rescheduling)). Found
  as a real, reproduced bug, not a hypothetical one: once an already-
  practiced chunk between a hard chunk and some other chunk drops out of
  the remainder, array-index adjacency calls them neighbors purely because
  nothing sits between them *in the filtered list* — wrongly promoting a
  chunk that was never actually next to the hard one in the piece. Measure-
  boundary matching doesn't have this failure mode: a missing chunk in
  between means the boundaries genuinely don't touch, in either context, so
  no false neighbor is ever created — one fix, no reschedule-specific
  branch needed.
- **Tier 3** — everything else.

Transitions' and combos' own placement (rules 2 and 3 below) are
unaffected by this reorder, since both are driven purely by `introducedDay`
lookups on their linked chunk(s) — never by chunk-array position — so a
combo anchored to a hard chunk that's now introduced on day one still lands
correctly in the back half, never earlier than `sectionsEndDay`.

**Accepted, not chased:** a hard chunk's neighbor's own neighbor (one
degree further out) stays at tier 3 — see
[Decisions.md](Decisions.md#scheduling).

**Deliberate UX consequence:** a piece with a hard passage well into its
raw measure order will now show that passage (and its immediate neighbors)
on day one, ahead of easier material that comes earlier in the piece — day
one no longer means "the piece's literal beginning."

The resolved tier for each chunk is threaded out on
`timeline.introductionTierById` (a plain `{chunkId: 0|1|2|3}` map), read by
Pass 90's smoothing pass (see rule 5 below) — `computeTimeline` doesn't
otherwise persist any per-chunk metadata beyond `introducedDay`, so this
was new. `getEffectiveTimeline` (a rescheduled piece's timeline) merges
this field the same way it already merges `introducedDay`, so it's
available there too, not just on a never-rescheduled piece's timeline —
originally dropped by that wrapper's own explicit return shape, fixed
alongside the neighbor-adjacency bug above once something (Pass 90) gave
the field an actual reader. Regression tests: `test/scheduling.test.mjs`,
describe blocks "[Pass 89] difficulty-first introduction order" and
"[Pass 90 follow-up] sortPracticeChunksForIntroduction's neighbor detection
must survive a rescheduled remainder's gaps."

Key scheduling rules, deliberately encoded as constraints rather than "just
spread everything evenly" (all of them now operate in terms of practice-day
positions within `learningDaysCalendar`, not raw calendar offsets — and, as
of Pass 89, `practiceChunks` itself has already been reordered by the
difficulty-first sort above before rule 1 ever sees it):

1. **The entire piece is introduced within the first half of the learning
   days** (`halfPoint`). New-chunk introduction is spread **evenly by total
   effort** across that first-half window, not greedily packed to
   `minutesPerDay` and moved on. Greedy packing tends to finish early and
   cram most of the piece into just the first few days, which then piles up
   all of *those* chunks' transitions and spaced reviews onto the same
   handful of later days too — spreading the introduction itself is what
   actually prevents that pile-up, while still guaranteeing full coverage
   by `halfPoint`.
   - **Cumulative-boundary assignment, not a per-day-reset accumulator.**
     Each front day owns an equal proportional slice of the piece's total
     new-chunk effort (`totalNewEffort * (dayIndex + 1) / numFrontDays`),
     and a chunk is assigned to whichever slice it falls into by where it
     *starts* — its running total *before* being added, walked forward with
     a running total that's never reset per day. The chunk's start (not its
     midpoint) is what's compared against each boundary: the running total
     is 0 before the very first chunk, which is always less than a positive
     boundary, so day one always gets at least the first chunk regardless
     of how large a single chunk's effort is relative to the per-day slice.
   - **Past bug, fixed:** an earlier version reset an accumulator to 0 at
     each day advance and capped `dayIdx` at the last front day once it got
     there. That gave it no way to correct for its own drift — any chunk
     that didn't evenly divide into a day's target just kept accumulating,
     and once the last front day was reached it couldn't advance further,
     so *all* remaining drift piled onto that one day alone (observed
     concretely: 10 equal-effort chunks across 8 front days landed 7 days
     with 1 chunk each and the 8th with 3). Anchoring each day's boundary to
     the whole remaining total, rather than to however much the previous
     day happened to absorb, is what actually prevents that pile-up. A
     midpoint-based first draft of this fix traded that bug for a different
     one — a single large chunk's midpoint could exceed day one's boundary
     and leave day one with nothing introduced at all — which is why the
     comparison uses each chunk's start, not its midpoint. **If overflow
     starts piling onto the last front day again, or day one goes empty
     despite there being material and days available, one of these two
     regressions is back.** Regression tests for both:
     `test/scheduling.test.mjs`, describe block "new-chunk introduction
     spreads overflow evenly, not onto the last front day". See
     [Decisions.md](Decisions.md#scheduling).
2. **Transitions are scheduled as soon as both flanking chunks have been
   introduced** — not batched into the back half. This was a bug fixed
   during development: an early version delayed transitions unnecessarily
   via an index-based spread. **If you see an `i % backSpan`-style offset
   reappear on the transitions loop (as opposed to the combos loop, where
   it belongs), that regression is back.** This is only a transition's
   *initial* placement — as of Pass 90, rule 5's smoothing pass below can
   still nudge it later if its day is overloaded (see that rule for why
   this is safe: nothing is anchored to a transition's own day).
3. **Combos are reserved for the back half**, spread across it round-robin
   over the pool of remaining back-half practice days (`i % candidates.length`
   — this is where an index-based offset legitimately belongs). Same
   caveat as rule 2: this is initial placement only, and rule 5's smoothing
   pass can still nudge a combo later within the back half if needed.
4. **Spaced review is driven by the maintenance ladder, not a fixed
   offset.** `computeTimeline` places at most one upcoming review per chunk
   per recompute, in one of two tiers (Pass 5 of the maintenance-ladder
   build; full design and decision record:
   [Repertoire-Lifecycle.md#introduction-window-review-scheduling-tier-1--tier-2](Repertoire-Lifecycle.md#introduction-window-review-scheduling-tier-1--tier-2),
   [Decisions.md](Decisions.md#spaced-repetition--maintenance)):
   - **Tier 1** — a chunk that's never been logged (`ChunkProgress.stage`
     still `null` **and** no session history at all — see the note below)
     gets a near-mandatory first-touch review placed at `introducedDay + 1`,
     snapped forward off a rest day. Guaranteed a slot (clamped into the
     plan, never dropped) and never moved once placed — schedule pressure
     doesn't get absorbed here, only in Tier 2 below.
   - **Tier 2** — a chunk already on the ladder gets its review placed from
     its real `ChunkProgress.nextDueDate` (a calendar date set by
     `computeLadderAdvance`/`handleLogSession` — see
     [Session outcomes & the maintenance ladder](#session-outcomes--the-maintenance-ladder)
     below), converted to a day number via `piece.startDate`. A due date
     that falls beyond this plan's own `daysToLearn` simply isn't placed in
     this bounded view at all — surfacing it is the job of
     [`computeDueReviews`](#whats-due--the-live-maintenance-query) (Pass 8),
     a separate query that reads `nextDueDate` against a real calendar date
     rather than indexing `days[]`.
   - The old fixed `REVIEW_OFFSETS = [1, 3, 7, 14]`-days-after-introduction
     mechanism this rule used to describe is **no longer called by
     `computeTimeline`** — `adaptiveReviewOffsets` (below) still exists as a
     function but is now dead code with respect to scheduling.
   - **Legacy-data correction (found via Codex review of the Pass 5 diff):**
     `stage === null` alone doesn't mean "never touched" — migration
     (`backfillProgressLadderState`, `lib/storage.js`) sets `stage: null` on
     *every* progress entry that predates the ladder, including one with a
     long real session history logged before this feature existed. Tier 1
     additionally checks for zero logged sessions, so an already-practiced
     legacy chunk isn't wrongly told to do a "first touch" review — it
     simply gets no review placed until it's next logged, at which point it
     picks up real ladder state and starts taking the Tier 2 path.
5. **Daily-workload smoothing (Pass 90)**: `smoothOverloadedDays`
   (`lib/scheduling.js`) — a bounded pass (up to 3 iterations, same cap as
   the mechanism it replaces) that relieves any day sitting outside an
   acceptable load band by relocating one of that day's own items to a
   nearby lighter day. Runs **twice**, at two different points in
   `computeTimeline`, over two different pools — not once over everything
   at once (see the sequencing note below for why):
   - **Phase A.5**, immediately after chunks are placed (before rule 2/3
     compute anything from `introducedDay`): pool = practice chunks only,
     scoped to `frontDays`, measured against the introduction-only average
     over just those days (nothing else has been placed on any day yet at
     this point, so the plan's general `minutesFor` already reads as
     introduction-only here for free).
   - **The final pass**, after rule 4's Tier 1/Tier 2 reviews are placed:
     pool = transitions + combos + Tier 2 reviews together, over every
     learning day, measured against the whole plan's average load. This
     replaces what used to be a narrower version of this same idea that
     only ever moved Tier 2 reviews — see the "confirmed before building"
     decision record below for why the two weren't kept running side by
     side. **Tier 1 items are excluded from this pool entirely** (see rule
     4) — schedule pressure never gets absorbed there, in either phase.
   - **The band**: scheduleMode-aware (`scheduleBand`, `lib/scheduling.js`)
     — ceiling 125%/floor 80% of the relevant average for `scheduleMode:
     "days"`; ceiling 110%/floor 90% of `piece.minutesPerDay` for
     `scheduleMode: "minutes"` (a fixed target, not a derived average, matching
     that mode's whole premise). A day at or above the floor is left alone —
     the pass settles once every day is in-band, not once load is perfectly
     even.
   - **Which item moves**: on an over-ceiling day, the lowest-priority item
     (Pass 89's tier — an item with no assigned tier, i.e. a transition,
     combo, or a review of one, defaults to tier 3) moves first; same-tier
     ties break by smallest size. Priority always wins outright over size.
   - **Where it can move**: only forward, only 1 or 2 days out (mirrors the
     mechanism this replaces — a Tier 2 review has a real due date, so
     nudging it earlier isn't "smoothing," it's reviewing before it's due;
     kept uniform across all three item kinds in the final pool rather than
     special-casing just reviews), never onto a day that already carries
     that same item, never past the plan's own days.
   - **Whether a candidate move is worth taking**: only if it strictly
     reduces the *combined* `bandOvershoot` of the source (after removal)
     and the candidate destination (after addition) versus leaving the
     source as it is — a move that would just relocate the same overshoot
     elsewhere (or make the total worse) is declined. When more than one
     forward candidate would improve things, the one with the smaller
     resulting combined overshoot wins — the tie-break for "moving either
     candidate would push a day over its own band."
   - **Sequencing, confirmed before building, not guessed at:** running one
     single pass over introduction + transitions/combos + reviews together
     (as originally proposed) can't work as-is, because rules 2-4 below
     compute transitions'/combos'/reviews' placement *directly from*
     `introducedDay` — if introduction could still move after those
     existed, whatever was anchored to a moved chunk's old day would go
     stale. The two options on the table were: settle introduction first
     (Phase A.5, above), or let anything move and then reflow whatever was
     anchored to it. This codebase has no existing mechanism for that kind
     of reflow, and building one would be a meaningfully bigger, riskier
     piece of new logic than sequencing this one phase earlier — settling
     introduction first was chosen for that reason. One direct consequence:
     once Phase A.5 finishes, a practice chunk's `introducedDay` never
     moves again — only transitions/combos/reviews are eligible for the
     final pass, since by then nothing is anchored to *those* three.
   - Regression tests: `test/scheduling.test.mjs`, describe blocks
     `[Pass 90] smoothOverloadedDays` and `[Pass 90] sequencing`.
6. **Only the final day** (if the plan is ≥5 days) is a pure "no new
   material, full run-through" consolidation day. Earlier iterations
   reserved a much bigger tail for this; that was deliberately walked back
   because it wasted the back half on run-throughs instead of targeted
   work.

**Since Pass 75 (same-session follow-up, once asked for directly):** Tier 2
placement (`entry.nextDueDate` → a day number, via `daysBetweenInclusive`)
is a pure function of the piece and its progress — it has no notion of
"today," so on its own it has no way to tell that a placement day has
already passed. Once a review's due date slips into the past, its
placement used to just sit there, unaddressed, indistinguishable from a
still-open task — while `mergeLiveDueReviews` (`lib/maintenance.js`, Pass
66) separately, correctly surfaces the same review as due on today's
actual screen. The two could show the same review twice with nothing
connecting them, and this was entirely independent of rescheduling — a
`rescheduleMarker` isn't involved anywhere in this mechanism.

`withLiveReviewStatus(timeline, piece, realCurrentDay)` (`lib/scheduling.js`)
fixes this by post-processing whatever `getEffectiveTimeline` already
produced, applied once at its two real call sites (`App.jsx`,
`MasterAgendaTab.jsx`) rather than as a per-surface check. For any day
before `realCurrentDay`, a review chunk id not logged on that exact day is
pulled out of `reviewChunkIds` and reported separately as
`day.staleReviewIds`, *but only if `entry.nextDueDate` is actually set* —
that's what distinguishes a genuine Tier 2 review (always has one, by
`computeTimeline`'s own placement gate above) from a Tier 1 "first touch"
review (never does, since it's for a chunk that's never been logged at
all). Skipping that check was a real bug caught before shipping: a Tier 1
review has no `nextDueDate`, so `computeDueReviews` never surfaces it live
either — stripping it the same way a stale Tier 2 review gets stripped
would make it vanish with nothing live to point to instead. Consolidation
days are skipped entirely too, mirroring `mergeLiveDueReviews`'s own
identical guard — their `reviewChunkIds` blankets every practice chunk
regardless of ladder state (a different mechanism, the synthetic
`"__consolidation__"` progress key), not a pile of Tier 2 reviews to judge
the same way.

Every consumer of `timeline.days[]` gets the corrected `reviewChunkIds` for
free from this one change: `classifyDayCompletion`/`countBehindDays` stop
reading a stale review as still-incomplete work, and the item stops
silently vanishing from the four rendering surfaces without explanation.
**Since Pass 92**, the explanation is no longer a dedicated note — a day
emptied purely by this collapses into `classifyDayEmptyState`'s ordinary
`"empty"` result, the same "Nothing scheduled." every other genuinely
empty day reads as; the two notes this originally shipped with ("Now due
— see today" on Timeline/Week view/Master Agenda, "Already due — see
Daily Practice" on Day view) are gone outright, per direct request, since
a day emptied by staleness doesn't need a different explanation from any
other empty day. See
[Decisions.md](Decisions.md#scheduling) for that decision. Overview's
first-week list needed no change at all, then or now — it already just
sums `reviewChunkIds` into a measure count, so it automatically stops
counting a stale review, just without an explicit note
pointing at where it went (a deliberate, accepted asymmetry, not an
oversight). See [Decisions.md](Decisions.md#open-questions) for the full
investigation history, including why the original two-reading framing
missed what was actually being asked.

## Deriving daysToLearn from minutesPerDay (scheduleMode: "minutes")

> **Changed in Pass 143 (built 2026-11-22) for a piece on [Review model v2](#review-model-v2-planned):** the
> derivation below is replaced by playing the plan forward ([Minutes plans on review model
> 2](#minutes-plans-on-review-model-2-pass-143)), on the "over 90 days" row of the pass table and the 90-day windows, with a
> six-month limit. The card assumed this derivation overestimates; measured, it does not. It is described below as it still
> works for a piece on today's plan, which is unchanged, and the reschedule-marker floor is shared.

`computeTimeline` treats `piece.daysToLearn` purely as an input — it never
asks "is this actually enough days for this piece's effort at this pace,"
it just lays the plan out across however many days it's given. For
`scheduleMode: "days"` that's correct (the user fixed a deadline;
`daysToLearn` *is* the fixed quantity, and `minutesPerDay` is what's
derived from it). For `scheduleMode: "minutes"` it's backwards:
`minutesPerDay` is the fixed quantity the user actually set, and
`daysToLearn` is supposed to be *derived* from it — expand the plan until
the piece's effort fits inside that daily budget.

`computeDaysNeededForMinutesPerDay(chunkSet, minutesPerDay, practiceDaysPerWeek)`
does that derivation: a greedy pass over `chunkSet.all` (practice chunks,
transitions, combos) accumulating effort until adding the next item would
exceed the effort-equivalent of one day's budget, at which point a new day
starts. Each item's accumulated cost includes not just its own introduction
effort but a rough estimate of the review load it will generate later (2
touches, each priced the same as introducing the chunk fresh —
`c.effort * REVIEW_TOUCHES_PER_ITEM`, `REVIEW_TOUCHES_PER_ITEM = 2`; this rule serves a piece on today's plan, and is left alone on
review model 2, where a review costs 0.7 of learning) —
omitting that would under-count what a day actually costs once
`computeTimeline`'s spaced review lands on top of introduction, and the day
count would come out "technically sufficient" for introduction alone while
still running well over budget in practice. **Each touch was priced at a
flat 3 minutes, regardless of the chunk's own difficulty, before a
same-session follow-up to Pass 66** — found while wiring that pass's live
due-review merge into a plan day's own minutes total and discovered to
disagree with `computeDueReviews`, which already priced a review at
`chunk.effort * EFFORT_TO_MIN`; underestimating a hard chunk's review cost
here specifically risked a `scheduleMode: "minutes"` plan under-provisioning
days for exactly the material most likely to need real review time. See
[Decisions.md](Decisions.md#spaced-repetition--maintenance) for the full
before/after. **The "2 touches" figure was 4
(`REVIEW_OFFSETS.length`) before Pass 5 of the maintenance-ladder build** —
that fixed four-touch assumption matched the old `REVIEW_OFFSETS`-based
placement, but `computeTimeline` no longer guarantees any fixed number of
reviews per item (each recompute shows at most one upcoming review per
chunk, driven by its live ladder due-date — see
[Timeline / scheduler](#timeline--scheduler) rule 4). Left at a deliberately
rough, conservative 2 rather than dropped to 1, so this estimate doesn't
under-provision and reintroduce the "technically sufficient but still runs
over budget" failure it exists to prevent — not a precise count, since the
real number depends on how the plan actually gets used, which this function
can't see (found stale by Codex review of the Pass 5 diff). The resulting
day-bucket count is padded the same way the "days" mode's own estimate is
(`LIBERAL_FACTOR`, an assumed 0.88 practice-day-to-calendar-day ratio, then
`practiceDaysPerWeek`) to get a calendar-day count.

**This is not a hard per-day cap.** `computeTimeline`'s own placement design
(new-chunk introduction spread only across the *first half* of learning
days — see rule 1 above) means early introduction-heavy days can still run
somewhat over `minutesPerDay`, especially for a piece whose chunk size is
large relative to a very tight budget (a single chunk's raw introduction
cost can itself exceed a small `minutesPerDay`, in which case no amount of
extra days fixes that single day — only a smaller chunk size would). What
this derivation guarantees is that the *plan length itself* actually
tracks the stated budget instead of ignoring it, which is what was broken
before this existed.

`reconcileMinutesPerDaySchedule(piece)` wraps that derivation into a
piece-level fixup: for a `scheduleMode: "minutes"` piece, replace
`daysToLearn` with what `computeDaysNeededForMinutesPerDay` says is needed
(no-op for `scheduleMode: "days"`, and a no-op if the value already
matches — see the floor exception below). `ScheduleFields` already
performed this same derivation live, as
a `useEffect` reacting to `draft.minutesPerDay`/`draft.daysToLearn` — but
that only ever ran while a human had the Schedule panel mounted (Wizard or
Settings edit mode). A piece arriving any other way — loaded from
`localStorage`, or merged in from an imported backup — skipped it entirely,
so `daysToLearn` stayed at whatever value the stored/imported data
happened to carry, with computeTimeline packing the piece's full effort
into that count regardless of whether it fit the stated `minutesPerDay`.
`reconcileMinutesPerDaySchedule` is now called from
`validateAndMigratePiece` (`lib/storage.js`, so it runs on every load — not
just once, since editing difficulty/measures/recurring material
legitimately changes how many days the same budget needs) and from the
import merge in `App.jsx`'s `handleConfirmImport` (so a same-session import
doesn't have to wait for a reload to get corrected). See
[Decisions.md](Decisions.md#scheduling) for why this couldn't just stay a
UI-only concern.

**Floor exception (added for the reschedule "extend the plan" feature —
see [Rescheduling](#rescheduling) below):** the recomputed value is never
allowed to shrink `daysToLearn` below whatever it already is *while
`piece.rescheduleMarker` is set*. Without this, a reschedule that
deliberately extends `daysToLearn` past what a from-scratch recompute
would give (to make up for days that already elapsed without practice,
which the from-scratch formula has no way to know about) would get
silently reverted the very next time the piece loads — this was a real
bug, not a hypothetical, found on critical review: the extension worked
immediately in-session and vanished on reload. The floor is a genuine
no-op whenever there's no active marker, or the marker's present but
`daysToLearn` was never actually pushed past the recomputed value (the
ordinary, non-extending reschedule path) — it only ever matters for a
piece mid-extension. **Since Pass 151** a Settings save no longer simply
clears the marker: see [What stays put when a setting
changes](#what-stays-put-when-a-setting-changes-pass-151). A save that writes a
new marker keeps the floor in force; one that applies at once (nothing logged
yet, or a change of measures, chunking or start date) clears it as before.

### Minutes plans on review model 2 (Pass 143)

**Built 2026-11-22** (decided 2026-11-16; her go-ahead and her six-month limit, 2026-11-22). For a piece on
[Review model v2](#review-model-v2-planned) planned by minutes per day, `daysToLearn` is **no longer** what the
derivation above says. `reconcileMinutesPlan` (`lib/minutesPlan.js`) is the one function every load path calls
(`validateAndMigratePiece` and `planPieceMerge`): a piece on today's plan, or planned by days, goes straight to
`reconcileMinutesPerDaySchedule` untouched (recorded before the pass: 44, 75 and 152 days for 60, 100 and 200 measures at
30 minutes a day, 7 days a week), and a piece on model 2 gets a plan-forward day count handed to that same function as its
second argument, so **the reschedule-marker floor stays in one place** and applies to either. The marker's floor is not held to
the six-month limit: a reschedule may push a plan past it on purpose.

- **Why the earlier rule was replaced, measured (it was NOT "too long", as the card assumed).** Played forward with the real code, it
  gave the SAME length at 30 and at 60 minutes a day (44 days for 60 measures: it counts every join and focus block as an item,
  each costing more than the budget, so the budget never mattered), and a plan far heavier than its budget (100 measures, 30
  minutes a day: 75 days, and a simulated learner averaged 52 minutes a day on the new plan, 125 on today's).
- **The count is the plan, played forward.** `playMinutesPlan` runs a simulated learner through the REAL timeline, ladder,
  windows, forms and due list (`getEffectiveTimeline`, `withLiveReviewStatus`, `computeDueReviews`, `mergeLiveDueReviews`,
  `computeLadderAdvance`, `prepareReturn`): each practice day the learner does every task the app lists and logs each as a Full
  pass, until every base chunk is in Holding (`isPieceLearned`). The due-list merge cannot be left out (a quarter of the days
  differed without it). A plan with nothing logged shows no reviews at all, so it cannot be used. **The learner is simplified on
  purpose:** every attempt a Full pass at a constant tempo, and no target tempo, so no strong passes. A real learner is slower, so
  this is the SHORTEST the plan could be; when a real plan runs out before the piece is learned, the 14-day auto-extension
  (unchanged) carries on.
- **What "fits" means** (`fitsAt`): the piece is in Holding inside the plan, and the AVERAGE practice day (day 1 to the day the last
  chunk reached Holding; rest days and the final run-through day are not practice days) is no more than the minutes per day plus
  10% (`MINUTES_PLAN_LEEWAY`, the bullet on the leeway below). The day's minutes are each task at `effort * EFFORT_TO_MIN` (a return at
  its form's own measures) plus the early run-through's minutes (`day.runThroughMinutes`, Pass 142). Pass 143 built it strict (no more
  than the minutes per day; the three seeded pieces that did not fit were 2% to 44% over); the owner chose the 10% on 2026-12-01.
  Maintenance after the piece is learned is shown as due reviews and does not set the length. **It is NOT a per-day cap:** one
  Difficult chunk's first session is 30 minutes, so single days run over (2% to 72% of days over 110% of the budget in the seeded
  pieces; the busiest day 75 to 287 minutes), exactly as the derivation above says for today's plan.
- **The search** (`searchMinutesPlan`): a bisection between a week and six months, after trying the last few days of the range (so one
  unlucky day cannot read as "does not fit"). **Whether a plan fits is jittery in its length** near the shortest the ladder can
  finish (a 60-measure piece fit at 96 days and not at 99, 100, 101, 104, 105 ...: the last chunk reaches Holding a day after the
  plan's end, then a day before), so the answer is "a length that fits and the day before does not", not "the shortest that ever
  fits", and a few lengths above it may not fit. A weekly walk down from six months was tried and was no steadier as the budget
  changed (22 budgets), so it was not kept.
- **The average day may run 10% over the minutes per day (the owner's word, 2026-12-01): `MINUTES_PLAN_LEEWAY`, 0.1, in `fitsAt`.** The Pass 143 test was strict (average no more than
  the budget); it is now "no more than the budget times 1.1". The band is the same one the scheduler's own minutes plans use, the simulated learner is perfect, and a real day swings around
  its average anyway. Only the test of "fits" has it: `minutesPerDay` stays the number the person typed, everywhere it is shown. Measured on the real code (balanced unless noted, 7 days a
  week): 100 measures at 45 minutes a day 107 days strict, 89 now (the same as at 60 or 90); 100 easy at 30 minutes 121 strict, 104 now; 100 hard at 60 minutes 111 strict, 100 now; 100
  hard at 45 minutes did not fit strictly and is 164 now; 200 at 60 minutes did not fit strictly and is 179 now; 200 at 90 minutes 102 strict, 94 now; **100 balanced at 30 minutes, which
  did not fit in six months, fits at 182 days (just inside the limit)**. A piece whose length is set by the shortest the ladder can finish (60 balanced measures: 126 days at every budget
  from 30 to 90) is unchanged, and so is any budget that is loose. The jitter note above still applies. Tests: `test/minutes-plan.test.mjs`, "[Pass 144] the average day may run 10% over".
- **A change of length re-flows a piece already in progress (found in Pass 144's review, 2026-12-04; logged open, not fixed).** `daysToLearn` is re-derived
  at every load and `computeTimeline` lays the whole plan out again from day 1, so when the length moves (this leeway shortened it; Pass 143's merge lengthened
  it; any later change to the simulated learner or the price will move it again) a piece that was practised exactly as planned can show days as "behind": the
  tasks those past days now hold are not the ones that were done on them. Measured with the simulated perfect learner on the real code: shortened by the
  leeway (100 balanced at 45 minutes, 107 to 89 days; 100 easy at 30, 121 to 104; 200 balanced at 90, 102 to 94), 2 or 3 days behind after 10 days of
  practice, 5 to 9 after 20, 17 to 28 after 40; lengthened (89 to 107 or 94, 94 to 102), 0 after 10 days, 1 to 3 after 20, 11 to 19 after 40. A reschedule
  clears it: a marker at today (`planRescheduleForPieces`'s, the same shape as `handleReschedule`'s) brought every case back to 0 with the length
  unchanged. Nothing is lost. The reschedule-marker floor does not help (it only keeps a length from shrinking below a reschedule's, and only once a marker
  exists). Only a piece on review model 2 planned by minutes per day is affected, and only when a change of the app moves its length (the same piece
  reloaded with the same app keeps its length). The length must stay a pure function of the structure (Pass 143's rule), so a fix cannot simply keep the
  stored length; one possibility is an automatic reschedule at today when a load changes the length of a piece that has practice. Owner: the join pass
  (Decisions.md, "The join rule and the min/day figure, decided"), which will move every such length again.
- **Six months is the limit (the owner's, 2026-11-22): `MAX_MINUTES_PLAN_DAYS`, 183.** A budget that cannot be met inside it gets 183
  days and `fits: false`, and Settings (`ScheduleFields.jsx`) shows "This plan will not fit in 6 months at this pace" with the
  length it set. For a piece on model 2 the earlier "over 3 months" note is replaced by this one (its plans normally run past three
  months); a piece on today's plan keeps the three-month note exactly.
- **It is a pure function of the piece's structure** (`planStructureOf`: measures, difficulty, chunking, recurring material and
  splits, sections, practice days a week, the minutes per day, the typical run time, the ladder settings). It never reads the clock,
  the start date, the progress or the reschedule marker (`daysToLearn` is re-derived on every load, so a value that depended on
  today's date would move every time the app opened; tests stub the date and swap each of those). Remembered per structure (64
  entries), because a search is about nine simulated plans: 0.1 to 1.3 seconds for 60 to 400 measures the first time, free after.
  It never throws into a page load: any failure falls back to the earlier rule with a console warning.
- **The length follows the schedule's price, nothing else.** The simulation prices a task as the timeline does, so a change to
  `EFFORT_TO_MIN`, or to how a return or a run-through is priced, moves every length at the next load. **Pass 145 (learned time) is
  display only and changes no plan, and Pass 148 lets a person's own pace into a plan only when they create or reschedule one, opt-in**:
  neither lowers these lengths by itself. How much the price matters (measured before run-throughs were counted): with a return
  at half or a third of today's price, 100 measures at 30 minutes a day go from about 220 days to about 90, and 200 measures at
  45 minutes from "does not fit" to about 140 and 100. For 60 measures at any budget from 30 to 90 the length stays at 126: that is how
  fast the ladder can bring every chunk to Holding, not the budget.
- **The seeded report** (the card's check; balanced and mostly-easy pieces, 7 practice days a week unless noted; "earlier rule" is the
  rule above; the second half is the later half of the practice days up to the day learned):

  | Piece | Budget | Earlier rule | Now | Average day | Second half / first half |
  |---|---|---|---|---|---|
  | 60 measures | 30 | 44 | 126 | 23 | 1.07 |
  | 60 measures | 60 | 44 | 126 | 23 | 1.07 |
  | 100 measures | 60 | 75 | 89 | 49 | 1.20 |
  | 100 mostly easy | 30 | 70 | 121 | 30 | 1.08 |
  | 100 measures | 30 | 75 | 183, does not fit | 33 | 1.08 |
  | 100 measures, 5 days a week | 45 | 105 | 183, does not fit | 46 | 1.05 |
  | 200 mostly easy | 90 | 144 | 126 | 67 | 1.20 |
  | 200 measures | 45 | 152 | 183, does not fit | 65 | 1.16 |
  | 400 mostly easy | 120 | 202 | 153 | 120 | 1.20 |

  **The second half of a minutes plan is NOT light** (1.05 to 1.20 times the first half), unlike the design simulation's 0.65, which
  priced a return at a third. That is the evidence for the "light second half" question below; it was measured with the simulation
  above (a perfect learner at the app's price).
- **Left out, on purpose.** The wizard's draft is on today's plan (Pass 144 left new pieces there, on the owner's word), so the new count reaches only
  a piece switched in Settings. `handleSetReviewModel` (`App.jsx`) goes through `pieceWithReviewModel` (`lib/minutesPlan.js`), which writes
  `reviewModel` and, for a piece planned by minutes, re-derives its length for the plan it is now on (both ways; a piece planned by days gets the
  switch and nothing else). It was a bare write until the pass's own review found a minutes piece kept its old length until the next load or
  Settings save; a test pins that the length after a switch is the length a reload gives. The days-mode figure ("At least N/day on average") is this
  section's simulation too since Pass 150, played to the plan's date ([below](#what-a-plan-set-by-a-date-asks-a-day-pass-150)). A bigger typical run time SHORTENS a plan (60 measures at 60 minutes: 126 days with none, 105 with
  a 10-minute run, 80 with a 30-minute run): the placement fills toward the plan's average load, so heavier days bring reviews
  earlier; it is the real placement's behavior, not a fault of the count.

### What a plan set by a date asks a day (Pass 150)

A piece planned by a target date ("Learn by fixed date") shows one figure under the date: what the plan asks for a practice day.
Until Pass 150 it read "At least N/day needed at this pace" and priced only the FIRST time each chunk is learned: every item's
effort at `EFFORT_TO_MIN`, divided by 0.65, padded by `LIBERAL_FACTOR`, over the plan's learning days, rounded up to 5 minutes,
never under 10. It held no returns to a chunk already learned, so Pass 144 measured it at 0.67 of the updated plan's real load and
0.31 of today's plan's on the 48-plan grid ([Decisions.md](Decisions.md#review-model-pass-144-build-2026-11-23)).

- **The figure now plays the plan forward** (`averagePracticeDay`, `lib/minutesPlan.js`): the same simulated learner as the minutes
  plans above (every task the day lists, each a Full pass, at a constant tempo), through the real timeline, ladder, windows, forms and
  due list, on the piece's OWN review plan (today's plan as well as the updated one; on today's plan a review is the plain chunk at its
  own price), at the plan's own length, and to its LAST day (a plan set by a date runs to its date; it does not stop when every chunk
  is learned). The figure is the average of its practice days (rest days and the final run-through day are not practice days; an early
  run-through's minutes are in its day), rounded UP to the next 5 minutes (`DAY_FIGURE_STEP`). It reads the schedule's own price and
  nothing else, so it moves by itself with that price, the ladder, the placement or the join rule. A test checks it against
  `test/review-sim-helper.mjs` day by day on both plans.
- **The wording is "At least N/day on average"** (the owner's pick, 2026-12-03). "At least" because the learner is perfect, so a real
  learner should expect this or more; "on average" because days vary (the busiest tenth of days ran 1.4 to 1.9 times the average on the
  pieces measured). The over-2-hours note (`MAX_RECOMMENDED_MINUTES_PER_DAY`) reads the same figure and says "at least N/day on average",
  and the Settings summary's "Schedule" line shows it too ("45 days, at least 1h 10m/day on average").
- **Display only.** The piece's SAVED `minutesPerDay` still comes from the earlier rule, moved unchanged to `minutesPerDayForDaysPlan`
  (`lib/scheduling.js`; a test pins it value for value), because three things read the saved value as an input: `estimateRescheduleFit`
  ("at your current pace (N/day)"), `computeRevivalPlan` (its daily packing) and `computeTimeline`'s final run-through day on today's
  plan. Writing the new figure there would change those schedules; a test fails if ScheduleFields writes it.
- **Short plans:** the earlier figure padded every price by 1 / 0.65 and `LIBERAL_FACTOR`; this one, like the timeline and the cards, does not.
  On plans of about three weeks or less, which hold few returns, the new figure can therefore be lower than the old one (every 7-day plan
  measured, most 10 and 14-day ones); from 30 days on it was always higher. **Kept on purpose (her word, 2026-12-04, "Keep it honest"):**
  no cushion is added for short plans, so the line asks what the plan's own days ask, as the cards do.
- **No figure, so the saved one as before:** a plan set by minutes per day (its line is the day count, above), a revival (its plan is
  packed from the saved figure itself), nothing to practice, or a simulation that fails (a console warning, never an error in the page).
- **A pure function of the structure, the length and the review plan** (`daysPlanStructureOf`: the minutes plans' list without the
  saved minutes per day, which ScheduleFields rewrites). Never the clock, the start date, the progress or a reschedule marker: like the
  earlier figure, it is the whole plan from its first day, not what is left of it. Remembered per structure, length and plan (64
  entries); one simulation took 8 to 250 ms on a Mac for 60 to 400 measures (today's plan about twice the updated plan's).
- **Measured** (7 practice days a week; the earlier figure is what the screen showed before):

  | Piece | Days | Earlier figure | Today's plan | Updated plan |
  |---|---|---|---|---|
  | 60 measures, balanced | 30 | 40 | 100 | 55 |
  | 60 measures, mostly hard | 45 | 45 | 135 | 55 |
  | 100 measures, mostly easy | 75 | 20 | 85 | 40 |
  | 100 measures, balanced | 45 | 50 | 155 | 70 |
  | 200 measures, balanced | 75 | 60 | 250 | 105 |
  | 200 measures, mostly hard | 120 | 55 | 275 | 120 |
  | 400 measures, balanced | 120 | 75 | 375 | 170 |

### A review's price on the updated plan (the review price pass)

**Built 2026-12-17** (the owner's decision, 2026-12-05; her "Go ahead", 2026-12-06 and 2026-12-17). On [Review model v2](#review-model-v2-planned) a
review is PLANNED at **0.7 of what learning the same chunk costs**. `reviewPriceShare(piece)` (`lib/scheduling.js`, over `REVIEW_PRICE_SHARE` in
`lib/constants.js`) is 0.7 for a piece on review model 2 and exactly 1 for every other piece, so **a piece on today's plan prices a review as it always has**,
at `chunk.effort * EFFORT_TO_MIN` (Pass 66). Until this pass every plan priced a review at the full learning price, although the owner's 2026-11-16
design simulations had assumed a third less. 0.7 is hand-picked (her number; her words were "1/2-1/3 less"): [Research.md](Research.md).

- **What counts as a review here.** A return in its form (a chunk, a join or a combo: priced at that form's own measures, then times 0.7, so a join
  is still priced over the two chunks' measures it plays) and the next-day touch (a Tier 1 review before the first return). A first learning
  session, a connector placed as a task on today's plan, a whole-piece run-through and a revival card are not.
- **Five readers, which must agree** (`test/review-price.test.mjs` fails when one drifts): `computeTimeline`'s `reviewEffortOf` (the day's
  minutes, the smoothing pass and the placement of windowed reviews, so a review is sized by what it really takes), `computeDueReviews` and
  `computeDueOnDate` (`lib/maintenance.js`: an item's `minutes`), the minutes plan's simulated learner (`playPlan`, `lib/minutesPlan.js`: a return and the
  touch), `test/review-sim-helper.mjs` (its default `price` is restated, not read from the function, so a drift between the two fails) and the card
  (`plannedMinutesFor(chunk, share)` and `timerAlertMinutes(chunk, share)`, the share handed in by the two LIVE review callers, `DayChecklist` and
  `TodayTab`'s due list, as the `priceShare` prop). **A card never infers the share from its role:** a revival card is also role "review" and the
  revival plan packs it at the full price. The timer reminder follows the planned time and keeps its 5-minute floor AFTER the share.
- **Left at the full price on purpose:** `computeDaysNeededForMinutesPerDay` (today's plan, and the fallback if a play-forward fails),
  `minutesPerDayForDaysPlan` (the SAVED minutes per day of a date plan), `estimateRescheduleFit` (counts learning only), revival (packs
  its own days), Progress's estimated-vs-actual panel (prices learning) and the whole-piece run-through (not a review: Pass 142). A past, read-only
  card is not told the share, so a past review still reads the full price there (logged open).
- **What it does to a plan** (measured on the real code; the tables are in [Decisions.md](Decisions.md#review-model-review-price-pass-build-2026-12-17)).
  Days get lighter: the average practice day of the updated plan is 0.75 of what it was and the busiest day 0.70. Learning is not hurt: the share of
  chunks in Holding at the end is 0.945 against 0.943 (75-day plans 0.843 against 0.833). A plan set by minutes per day mostly gets SHORTER (100 balanced
  measures at 30 minutes a day: 182 days to 111; 200 at 60: 179 to 126; 200 at 45 now fits, in 172), and a few move a day or two the other way (100 mostly
  easy at 30: 104 to 106), because whether a length fits is jittery near the shortest the ladder can finish. A plan set by a date asks less a day ("At
  least N/day on average", Pass 150: 100 measures in 45 days, 70 to 55). The early run-throughs become a slightly larger share of a lighter total
  (2.5% to 3.3% of real time on average, 4.5% to 6.0% at most).
- **Pass 145's pace is a different thing and is never stacked on this.** Its review share (`REVIEW_SHARE_START`, also 0.7) is a share of the person's OWN
  logged learning time, shown as "your pace" beside this price; `lib/pace.js` does not read `reviewPriceShare` (a test fails if it does).
- **A change to this price re-flows pieces in progress.** A piece set by minutes per day on the updated plan gets a different `daysToLearn` at its next
  load, so days it practised exactly as planned can read "behind" until it is rescheduled (200 balanced at 90 minutes: 94 to 87 days, 1, 8 and 28 days
  "behind" after 10, 20 and 40 days of perfect practice). A plan set by a date does not move (0 behind in every case tried). Logged open, owner: the join pass
  (the owner has no such piece; strangers' are not known).


## Import merge

`mergeImportedPiece(existing, imported, ladderChoice = "existing")`
(`lib/storage.js`) merges a freshly-imported piece into the existing piece
`findMatchingPiece` matched it to. Most fields follow
`preferPresent`/`preferByRecency` (below); a few are handled separately and
documented at their own field in
[Data-Model.md](Data-Model.md#the-piece-object) — `progress` (per-chunk,
per-session merge, see below), `sections`/`recordings`/`bpmZones`
(additive by id, `mergeById`), `revival` (an active revival always wins over
whatever the import has), and `id`/`createdAt` (never touched by a merge —
the piece already exists).

`preferByRecency(importedVal, existingVal, importIsStale)` governs
`piece.status`, and — inside `mergeProgress` — a chunk's
`currentBPM`/`targetBPM`/`manualConfidence`. `importIsStale` is computed once
per merge in `mergeImportedPiece`, from each side's `updatedAt`
(`typeof x.updatedAt === "number" ? x.updatedAt : 0` — a missing timestamp,
i.e. a backup exported before this field existed, reads as 0 and is always
stale against a piece that has a real one). When the import is stale, the
preference direction flips: the existing value wins if both sides have one,
the import only fills a gap the existing piece doesn't have — the same
`preferPresent` logic as before, just with the two sides swapped. `merged.updatedAt`
is set to `Math.max(importedUpdatedAt, existingUpdatedAt)`, so a stale
import's own (older) timestamp can never make the merged piece look older
than it actually is on a later comparison. Note `preferByRecency` treats
"import is strictly newer" the same as "tied" — both take the *not-stale*
branch, so on an exact `updatedAt` tie these three fields silently prefer the
import. That's a different tie-breaking rule than ladder state uses (below),
carried over unchanged from before Pass 13 — see
[Decisions.md](Decisions.md#data-model) for why this inconsistency was
found and deliberately left alone rather than fixed as a drive-by.

**A chunk's *ladder* state — `stage`, `consecutivePasses`,
`consecutiveStabilizingFails`, `practiceBPM`, `nextDueDate`, `tier1Done` — is
resolved separately, wholesale per piece, via `diffImportedPiece(existing,
imported)` (Pass 13; previously this always kept the existing piece's value
unconditionally — see [Decisions.md](Decisions.md#data-model) for that
history).** `diffImportedPiece` compares `updatedAt` first — exactly the
same `existingUpdatedAt`/`importedUpdatedAt` values `mergeImportedPiece`
itself computes, but strict on both sides rather than folding a tie into
"not stale": whichever side is *strictly* newer wins outright
(`{ hasDivergence: false, resolution: "existing" | "imported" }`), no
further input needed. Only when the two are exactly tied (including both
missing `updatedAt` entirely) does it check whether the two sides'
ladder-state fields actually disagree on any chunk **both** have progress on
(`__consolidation__` excluded, `null`/`undefined` on a field treated as
equivalent). If they do, it reports real divergence
(`{ hasDivergence: true, resolution: null }`) instead of guessing.
`ImportPiecesModal` surfaces a per-piece "keep what's here" / "use the
imported version" picker exactly when `hasDivergence` is true (defaulting to
"existing" until the user picks); `App.jsx`'s `handleConfirmImport`
re-derives the diff at confirm time — same "re-check against current state,
don't trust the modal's opening snapshot" pattern `findMatchingPiece` already
uses — and passes the resolved side into `mergeImportedPiece`'s
`ladderChoice` parameter. Inside `mergeProgress`, that parameter picks one
side's ladder-state fields *wholesale* for every overlapping chunk in the
piece (not a per-field or per-chunk merge — see
[Decisions.md](Decisions.md#data-model) for why per-chunk granularity was
deliberately not built) — `doneDays`/`sessions` still merge additively
underneath regardless of which side "wins" the ladder fields, so practice
history itself is never at risk either way. (A session both sides hold counts
once: `mergeSessionArrays` compares sessions **by content, key order ignored**,
since Pass 115. Before that it compared their JSON text, so a database that
reordered keys made every session count twice in an account merge.)

What this fixes, concretely: a plain older backup (the common case —
re-importing your own earlier export, or accidentally re-importing an old
file) can no longer silently revert `status` (e.g. un-pausing/un-archiving a
piece), a recently-logged `currentBPM`/`manualConfidence`, or ladder state,
with no warning in any direction — and restoring a *genuinely more-advanced*
backup (e.g. from a second device) no longer silently loses that advanced
ladder state to the "existing always wins" rule the way it used to.

### Technique library (Pass 104)

A backup's `technique` block is read by `readBackupTechnique` (returns
`{ technique, unreadable, skippedItems }`, so an unreadable block or
unreadable scales are reported, not skipped silently) and merged by
`mergeImportedTechnique(existing, imported)` — both `lib/storage.js`.
Nothing here is ever removed:
- **Same item** = same form, key as spelled (`sameSpelledKey`) with minor
  form, octaves and hands. The more recently *checked* tempo wins, moving
  `evenTempo`, `lastCheckedDate`, `lastCheckedAt` and `checkOctaves` together; a tie keeps
  what's here, and an empty imported tempo never replaces a real one.
  `lastPracticedDate` takes the later date, `practicedDates` the union,
  and the imported method last-used dates fold in (later date per method)
  under the local item's id. Star, rotation, octaves and hands stay local.
- **New items** are added (fresh id if theirs is taken here); custom
  methods are added unless one here has the same id or name; a method's
  star/on-off state is added only where there's none here.
- Today's list and settings stay local; the walk position comes from the
  backup only if the library here was empty. `App.jsx` then tops up
  today's list (`topUpDayList`).

## Merging by part (Pass 117)

**Where it is used.** It lives in `lib/pieceMerge.js`: pure functions, no clock, no
network, no React. It is called by three things: the tabs of one browser (Pass 119,
`lib/tabSync.js`), the automatic update from other devices (Pass 120, behind a switch
that is off by default) and Review's one-question-at-a-time flow for a held piece (Pass
121, with the person's answers passed in as `choices`). "Get changes" (the button) still
merges a piece changed on both sides through the whole-piece import merge above, which
asks.

**The question it answers.** Two copies of one piece, `local` (this device's)
and `remote` (the account's), plus `base`: what both agreed on when this device
last synced. What changed on each side, and can the changes be put together
without asking anyone? The import merge above answers with one rule per field
(`preferPresent`, `preferByRecency`) and one comparison of timestamps for the
whole piece; this answers per **part**, from what each side actually changed.

### Parts

A piece is split into parts: **every top-level field except `progress`**, and
**each entry of `progress` on its own**: a chunk id, a transition or combo id,
and the synthetic keys `__consolidation__`, `__cold_start__` and
`sr_<sectionId>`. A part's key is its field name, or `progress:` plus the entry's
id. `progress` itself, `updatedAt` and `lastLoggedAt` are never parts.

Each part has a fingerprint (the same hash as `fingerprint()`, over the part as
loading would give it: `canonicalPiece`, so a piece compared after a reload
reads the same). The device record keeps those fingerprints as of the last sync
(`entry.parts`, [Accounts-and-Backend.md](Accounts-and-Backend.md#merging-by-part-pass-117));
**no copy of the piece is kept**. Comparing a side's fingerprints with the
recorded ones says which parts that side changed since the base.

### The rule for each part

| changed on this device | changed on the remote | result |
|---|---|---|
| no | no | nothing to do |
| yes | no | this device's value stays |
| no | yes | the remote's value is taken (a removed part is removed) |
| yes, to value V | yes, to the same V | **agreement**, not a conflict |
| yes | yes, to a different value | **a conflict for that part only** |

A conflict is **never resolved here by a rule**: the merged piece keeps this device's
value for it, and the result lists the part with both values (`conflicts[]`, each
`{ part, kind, local, remote, ... }`). What happens next belongs to the caller: a tab keeps
its own value and logs the conflict (Pass 119); the automatic update **holds** the piece and
records its conflicts in the device record (Pass 120); Review **asks the person**, one plain
question per conflicting part, and passes the answers back in as `choices` (Pass 121, below).
**Since Pass 126** two kinds of conflict are answered by the engine itself, see
[The most recent change wins](#the-most-recent-change-wins-pass-126) below: a single-value setting
goes to the more recent change, and a chunk's practice record both sides changed is combined. What is
left (a collection, a whole shape, the chunk grid, a tie) is a conflict as described here. The piece's
place in the list is the older exception
([below](#display-parts-that-never-conflict-and-the-most-recent-reorder-pass-122b)).

**The kept days and the reminder's restart date (Pass 151)** are never a question:
the kept copy that reaches further wins and the later restart date wins. Where the two
copies hold **different reschedules**, `keptPlan` follows whichever reschedule the merge
takes, because one worked out beside the other reschedule can hide measures.

`updatedAt` is the later of the two. `lastLoggedAt` is **recomputed from the merged
piece's sessions** (the rule `validateAndMigratePiece` applies on every load), not
"the later of the two": the app's undo leaves `lastLoggedAt` alone until a reload
re-derives it, and a conflict keeps this device's chunk entry, so the later of the
two can name a session the merged piece doesn't hold, and the merged piece would
change on its next load. (Break test: taking the later of the two fails the
simulation's invariant 4.)

In `scheduleMode: "minutes"`, `daysToLearn` is **derived, never a conflict**: it
is taken from whichever side changed it, the larger when both did, and the whole
schedule is reconciled once more at the end (`reconcileMinutesPerDaySchedule`,
which keeps a reschedule's extension as a floor). Both sides can honestly derive
different day counts from different edits; only the merged inputs know the right
one.

### Parts that must travel together

**The chunk grid against progress (the whole piece is one conflict).** If the sides
disagree about any of `totalMeasures`, `chunkMode`, `customChunkSize` or
`chunkSplitPoints`, and the side that did NOT change it changed a progress entry or
the reschedule marker, the other side's entries are keyed by ids from a grid that no
longer exists. Status `"whole-piece-conflict"`, `merged` is `local` untouched, and
`wholePiece` carries both copies (Phase 1's question). *Refinement of the card's
wording:* it fires only where the two sides' values **differ**. Two devices that made
the identical split agree about the grid, so their progress entries mean the same
chunks and merge normally.

**The reschedule marker is NOT a rule, and was nearly one.** A marker is a snapshot of
which chunks were still untouched when it was made. The pass's required test ("device
A reschedules, device B logs a session on a chunk A's marker still lists") showed that
merging the marker with B's session part by part leaves a chunk both listed in the
marker and done, and the scheduler read the day that chunk is re-placed on as
**behind** for good (it was done on the wrong day number: `classifyDayCompletion`
judges a day by exact day, and excused "done elsewhere" only for days before the
marker's). First answer: the marker and progress entries as one group, asked about.
Final answer, once it was found that **one device cannot reach that state** (it logs a
chunk only on its own card, and a marker lists only untouched chunks): the scheduler
now reads a chunk done **earlier** than the remainder day it is placed on as not owed
on that day ([below](#a-chunk-done-earlier-than-the-remainder-day-its-placed-on-pass-117)), and
the merge asks nothing. The merged piece lists the chunk on its new day, unchecked,
without counting the learner as behind; the next "Reschedule" drops it from the
marker, as it drops anything done. Not done, deliberately: rewriting the marker at
merge time to drop the chunk. A marker's contents decide where **every other**
remainder chunk is placed, so removing one re-flows the plan under logs already made
against the old placement.

**Not grouped, and open:** `sections`, `measureDifficulty` and `totalMeasures` are
rewritten together by a resize in Settings but are ordinary parts here, so a resize on
one device against a difficulty or section edit on the other leaves an inconsistent
kept piece (reported as a conflict, never silent). Logged with a proposed fix in
[Decisions.md](Decisions.md#open-questions) (Merging by part: what is still open,
item 1); so are the other open items (revival, pieces with no recorded snapshot; the
sidebar order and the created date were settled by Pass 122b, below).

### Answers, and the numbers that follow a date (Pass 121)

`choices` (optional) is the person's answers, `{ [part]: "local" | "remote" | "both" }`,
keyed by a conflict's `part`. A conflict with a valid answer is settled that way; one without
stays a conflict and keeps this device's value, exactly as when no `choices` are given, so the
status is `"merged"` only when **every** conflict was answered. `"both"` exists only for a
chunk's practice record: `unionProgressEntries` adds the two sides' sessions, days practiced
and focus spots' own sessions together (by content, order of keys ignored), and takes the rest
of the chunk's record (the ladder state, tempo, a rating or flag) from the side whose latest
**judged** session is later (a skipped or unconfirmed attempt does not count; a tie goes to this
device). It does not replay sessions to rebuild the ladder, and a session one side had undone
comes back if the other still holds it. The whole-piece conflict has two answers only: this
device's whole piece or the other's. An answer for a part that is not (or no longer) in conflict
is reported in `unusedChoices` and changes nothing.

In a days-mode schedule a target-date edit regenerates `daysToLearn`, `minutesPerDay` and the
reschedule marker (`DATE_LINKED_FIELDS`), so when the **date** is in conflict those three go with
the date the person keeps and are not asked about (`linkedToDate` lists them; the date's question
says so). With no answer, or no conflict over the date, they are ordinary parts. The question flow
itself, and what an answer removes, are in
[Accounts-and-Backend.md](Accounts-and-Backend.md#settling-a-held-piece-one-question-at-a-time-pass-121).

### Display parts that never conflict, and the most recent reorder (Pass 122b)

Three top-level fields are display arrangement rather than data a person should be asked
about: where the piece sits in the switcher (`sortOrder`), the note a reorder leaves
(`switcherOrder`) and the date the piece was added (`createdAt`). They are `SOFT_PARTS`: changed
on one side only they travel like any part; changed to different values on **both**, the engine
settles them itself and says so in `softSettled` (`[{ part, side }]`), never in `conflicts`.

**Which side wins.** The rank and the note go to the side holding the **more recent reorder**
(the later `switcherOrder.at`; a real note beats a missing or malformed one; the same moment with
a different arrangement is settled by the arrangement's text, so every device reaches the same
answer). Where the notes cannot tell (none on either side, or the same one), and always for
`createdAt`, they go to the side the caller names with `softWins`: `"remote"`, the account's copy,
by default, or `"local"` for a tab of one browser, where the person is working in this tab. It is
always one fixed side, so two devices that have exchanged copies end with the same order.

**The note.** Pieces are saved one row each, so nothing holds "the order of the list". Every drag
in the switcher therefore leaves the same small note, `{ at, ids }` (the moment of the drag and the
whole arrangement: every piece's id, in order), in the pieces it changes (`planSwitcherMove`). The
switcher shows `sortPiecesForSwitcher(pieces)`: the arrangement of the **latest note held by any
piece**; a piece it does not list (added after it) follows the listed ones by the old rule,
`compareSwitcherOrder` (rank, then date added, then id); with no note anywhere it is exactly the old
order. So it does not matter which rows of a drag reach a device first, or that a drag left some
pieces' rows untouched: one changed row carries the whole list. A backup file never brings a note
in, and "Use the imported order" writes a fresh one.

**The moment.** A new reorder is stamped by `nextOrderStamp`: the later of now and one past the
latest note this device holds (its own, or one that came from another device), so a device whose
clock runs behind still wins when it reorders after receiving the other's. Only two reorders made
apart, neither device having seen the other's, are judged by the clocks.

*Considered and not built:* stamping every piece on a drag (every piece would upload on every drag,
and every piece the other device had changed meanwhile would be held), and a time per piece with the
later winning piece by piece (two drags made apart would blend into a list neither device showed;
the whole-list simulation in `test/pieceMerge.test.mjs` fails on that blend). Why, and the
checks: [Accounts-and-Backend.md](Accounts-and-Backend.md#what-the-person-said-no-to-is-remembered-and-order-follows-them-pass-122b).

### What it returns

`planPieceMerge({ local, remote, base, choices, softWins })` returns `{ status, merged,
conflicts, wholePiece, fromRemote, fromLocal, agreed, derived, settled, unusedChoices,
linkedToDate, softSettled, reason }`:

- `"identical"`: both sides hold the same parts. `merged` is `local`.
- `"local-only"`: the remote is what the base was (nothing of theirs to bring in).
  `merged` **is `local`, the same object, untouched**, whatever the remote's
  `updatedAt` says.
- `"merged"`: the remote's changes were folded in; no conflict.
- `"conflicts"`: folded in except the listed parts.
- `"whole-piece-conflict"`: rule 1. `merged` is `local`.
- `"ask"`: nothing says who changed what: **no recorded `parts`** (a piece with
  changes waiting that was recorded before this pass), or two different ids.
  `merged` is `local`; the caller falls back to Phase 1's behavior. A piece with no
  parts but identical sides is still `"identical"`.

`settled` lists the conflicts the caller's `choices` settled (`[]` without any),
`unusedChoices` the answers that were not (or no longer) for a conflict, `linkedToDate` the
numbers that follow a conflicting target date, and `softSettled` the display parts the engine
settled itself (all described above).

Inputs are read in the form loading would give them, never modified, and nothing
in the result aliases them; the merged piece is in that same loaded form, so
`validateAndMigratePiece` leaves it unchanged. The same inputs always give the same
result (key lists are sorted).

### The simulation

`test/pieceMerge.test.mjs` runs a seeded, deterministic simulation: two devices
start from one piece (random size, sections, difficulty, days or minutes mode),
each applies random edit sequences shaped like the app's own handlers (log or undo
a session on a random chunk, edit a schedule or difficulty field, change status,
rename, split a chunk, reschedule, add a focus spot, log time on one), then they
sync in random orders with offline gaps (rounds of edits, then syncs in a random
order, a device sometimes skipping a round or syncing twice). After **every** merge
it checks, judging "changed" from the real pieces and not from the engine's
fingerprints: (1) no session either device logged since the base is missing: it is
in the merged piece or in a reported conflict's values; (2) a part changed on one
side only ends with that side's value; (3) a part changed on both to different
values is reported as a conflict, never silently chosen, and this device's value is
kept; (4) the merged piece is unchanged by `validateAndMigratePiece`; (5) merging
the same inputs again (cloned, so no cache can mask a difference) gives the same
result; (6) merging when the remote equals the base returns this device's piece
untouched; and, added in Pass 122b, (7) piece order, its note and the date added are never a
conflict: changed on both sides to different values, the side with the more recent reorder note
wins the order (the other copy's value where the notes cannot tell, and for the date) and the
result says so. It also checks the chunk-grid rule independently of the engine.
Seeds 1 to 300 with every kind of edit given a real share, and seeds 1 to 100 with an
everyday mix (mostly sessions); the counts are in the Pass 117 entry of
[Decisions.md](Decisions.md#accounts-and-backend) and the test prints them. **Pass 122b added
two more simulations:** two devices reordering at random end, after a full exchange, with the
same order and date added; and, the whole-list one, two or three devices drag pieces about while
apart (some drags before a device has seen the others', some after, their clocks a little off),
log practice so real merges happen, and sync in random orders: after a full exchange every device
shows the **same** list, and it is exactly the arrangement of the latest note, never a blend of
two drags. Run wider than the committed counts (seeds to 3,000) before trusting a change to any of
them.

## Merging the technique library by part (Pass 118)

**Where it is used.** Only by the automatic update from other devices (Pass 120, behind a switch
that is off by default), and only where the device record holds a base for the library
(`mergeTechniqueFromAccount`). Everywhere else, backups, "Restore", "Get changes" and Review,
and a device with no recorded base, the library is merged the Pass 104 way
(`mergeImportedTechnique`, see [Technique library (Pass 104)](#technique-library-pass-104)).
It lives in `lib/techniqueMerge.js`: pure functions, no clock, no network, no
React. It is [Pass 117's engine](#merging-by-part-pass-117) for the one other thing
that syncs, and it shares its primitives (`fingerprint`, `toJsonValue`).

**Why it is not the same engine.** Two copies of a piece can disagree about what a
chunk id means, so a piece sometimes has to ask. The library has no chunk grid:
every part of it can be put together without asking, so this engine **never returns
a conflict list and never asks**. Where both devices changed the same thing to
different values, **one value is kept and a notice says so**. Since Pass 126 that is the **more recent
change** for a scale's octaves and hands, the two settings and a task's method plan ("Your other device's
change to D major was kept (it was made later).", or "This device's ..." when this device's was later;
the account's value on a tie); the account's value still decides the rest ("Your other device's change
to D major was kept.").
`mergeImportedTechnique` (needs no recorded
"before", never removes anything) stays for backups and for a device with no
recorded "before".

### Parts

Each part has a fingerprint (the same hash as everywhere, over the part as loading
would give it: `canonicalTechnique`, which `lib/accountSync.js` re-exports). The
device record keeps them as of the last sync (`entry.parts` on the technique entry,
[Accounts-and-Backend.md](Accounts-and-Backend.md#the-technique-library-by-part-pass-118));
**no copy of the library is kept**. A part holding its **default** is left out, so
"no part" and "the default" are the same thing.

| part key | what it is | left out when |
|---|---|---|
| `scale:<id>` | form, tonic, quality, minor form | never |
| `starred:<id>`, `rotation:<id>` | starred; switched off | not starred; switched on |
| `octaves:<id>`, `hands:<id>` | the two settings the Library edits | never |
| `check:<id>` | tempo, check date, **the exact time it was logged** (`lastCheckedAt`) and check octaves, **together** (a tempo only means something over the octaves it was measured over) | never |
| `lastPracticed:<id>` | last practiced date | never practiced |
| `practicedOn:<id>:<date>` | **one practiced date** | not practiced that day |
| `usedOn:<id>:<method>` | **the date one method was last used on one scale** | never used on it |
| `methodStarred:<m>`, `methodOn:<m>` | a method's star and switch | the defaults (the app keeps an entry after toggling back; it reads the same as none) |
| `customMethod:<id>` | a custom method's definition | |
| `setting:scalesPerDay`, `setting:minutesPerScale` | the two settings | |
| `walk` | the walk position | |
| `taskDone:<date>:<id>` | a task is done: its tempo and undo note | the task isn't done |
| `taskPlan:<date>:<id>` | a task's methods and tier | |

A scale is its own set of parts (not one fingerprint per scale), so a star on one
device and a tempo on the other, **on the same scale**, are two changes that don't
touch. A date is a part of its own, and so is each method's last-used date on each scale,
so that "added on one side" and "undone on the other" can both be told from "left
alone" (an earlier version kept one list per scale and folded the two sides' lists
together when both changed it: two devices that each undid a *different* use of one
scale folded back into exactly the base, and merging the result again flipped it, which
the wide simulation found at seed 2446).

### The rule for each part

Same table as a piece's: unchanged both, nothing; changed on one side only, that
side's value (**an undo on one side travels the same way**, because it changes the
same parts the check-off did); changed on both to the same value, agreement;
changed on both to different values, one rule per kind:

| part | both changed, differently |
|---|---|
| a scale's octaves or hands; each setting | **the account's value**, with a notice (the most recent from Pass 120, decided 2026-10-15) |
| starred, switched off, a method's star or switch | cannot happen: changed on both sides means changed to the same other value |
| the tempo check | the newer check date wins, with its check octaves; **an empty tempo never replaces a real one** (a "start fresh" keeps its date); the same date: a real tempo beats an empty one, otherwise **the one logged later, by its exact time** (a tempo with a time beats one saved before times existed; with no time on either, the account's). A notice only on the device whose different tempo (or check octaves) was dropped |
| practiced dates | each date is three-way: added on either side is kept, undone on one side only is gone |
| last practiced date | the later of the two |
| the date a method was last used on a scale | the later date (each is its own part, so a use undone on one side only is gone, and a use added on either side is kept) |
| a task's done state | done on both: done, with the details of the side that logged a tempo (of two tempos, the side the scale's own tempo came from). One side undid it and the other did it again: **whichever device's library changed most recently decides** (`updatedAt`; a tie keeps the completion), and if the undo wins, the tempo that completion logged goes back with it. (An undo the other side left alone simply travels.) |
| a task's methods and tier | the account's, no notice |
| the walk | the account's, then the check below |

**Scales and custom methods are never removed** by a merge: one on one side only is
kept, whichever side (the app has no way to delete one; switching a scale off is the
`rotation` part). **Two scales added apart are two scales**, even for the same key:
ids are what identify them (`mergeImportedTechnique` matches by content for
backups; this does not). Order is the account's (the remote's), then what only this
device has, so two devices end up with the same list.

### Today's list

- **Same date:** task by task. A task on one list only is **kept if the base never
  had it** (it was added there, e.g. a scale added mid-day topped the list up) **or
  changed there**; one the other side took off (the app does that when its scale is
  switched off) that this side left alone is **taken off here too**. So a removal
  travels like any change, and a task done on one side survives the other side's
  removal.
- **Different dates:** the later date's list wins whole. What was done on the earlier
  day is already in the scales' own parts (dates, tempo, last used), so nothing is
  lost.
- **Two lists built apart on the same day** (both devices open the app before they
  have synced) are put together, so the merged list **can have more tasks than
  `scalesPerDay`**. Trimming is not done here (logged in
  [Decisions.md](Decisions.md#open-questions)).
- **An unfinished task of a switched-off scale is left alone.** The app itself leaves
  one when a done task of such a scale is undone; the merge adds no rule of its own
  (an earlier version dropped them, and the simulation showed that made "this device
  changed nothing, so the merge is exactly the account's library" false).
- **An undo against a redo is decided by which device changed its library last**
  (`updatedAt`, the stamp the app writes on every change; a tie keeps the completion).
  It is an approximation, and says so: the app doesn't record when an undo was made, so a
  device that undid something and then changed something else counts as having changed
  later. The loser gets the one-line notice. When the undo wins, the scale takes the
  undone side's tempo check whole (the tempo that completion logged, with its time, goes
  back); its dates, methods and walk step already go back with the ordinary one-sided
  rules.
- **A done task means its scale was practiced that day.** The scale's dates, last
  practiced date and last-used methods are separate parts, so a completion that
  stands on one side (undone and done again) can meet an undo of the same completion
  on the other, and those parts would say it wasn't practiced. After the merge they
  are put back to agree with the done task (`derived: ["practiced:<id>"]`). It only
  ever adds.

### The walk

The walk steps **once** when a task in the key of the day is completed
(`completeTask`). That step is now one function, `nextWalkPosition(items,
walkPosition)` in `lib/technique.js` (the key of the day is the first walk position at
or after the stored one that has a scale in rotation, and the step is the one after
it), which `completeTask` uses and the merge uses. **Nothing was copied**: a test runs
200 random libraries through both and checks they agree, and that a task not in the key
of the day moves nothing.

The walk is merged like any part. Then, because a done task keeps a note of the step it
took (`undo.walkPosition` to `undo.advancedTo`), it is checked against the done tasks:
**if the walk was taken from one side while a completion that stepped it came from the
other, and the walk still stands where that step began, the step is taken now**, once
per such task and chained (each starting where the last ended), with `nextWalkPosition`.
`derived: ["walk"]` says it happened.

- **Two devices that did the day's task agree on one step.** Each walked
  `p -> p + 1`; same value on both sides is agreement, nothing is stepped
  (`walkBothAdvanced` in the simulation).
- **A side's own walk already holds its own steps**, so a step is only looked at when
  it came from the *other* side. This is also why a library with so few keys that a
  day's steps go round in a circle (two keys, three tasks) is safe: nothing of one
  side's own history is ever "repaired".
- **Where it fires** (reachable by a merge, not by one device): one device undoes a
  completion (its walk goes back) while the other undoes it and does it again (its
  walk is back where the base had it, so it looks unchanged); the merged task is done,
  the taken walk is the first device's stepped-back one, and the step is taken. And the
  two-walks case: one device stepped twice, the other once, the account's (shorter)
  walk is taken and the other step is added.
- **Not what the card said, and why:** "if a task in the key of the day is done on
  either side and the merged position hasn't advanced for that day, advance once".
  That condition fires on a perfectly ordinary state: a scale in the *next* key done
  out of turn earlier in the day, then the walk steps onto its key. Using each done
  task's own step note (and only the other side's) fires on merge-made gaps only.
- **Left as it is, deliberately:** two devices that each did a task for a *different*
  day before syncing both step `p -> p + 1`, which is agreement, so the walk steps once
  for two days (it under-steps by one; it revisits a key rather than skipping one).

### What it returns

`planTechniqueMerge({ local, remote, base })` returns `{ status, merged, notices,
resolved, fromRemote, fromLocal, agreed, derived, list, reason }`:

- `"identical"`: both sides hold the same parts. `merged` is `local`.
- `"local-only"`: the remote is what the base was. `merged` **is `local`, the same
  object, untouched**.
- `"merged"`: the remote's changes were folded in. `notices` lists, in plain words,
  where this device's different change was dropped for the account's (`part:
  "scale" | "setting" | "tempo"`, with the scale's title and the `text` to show);
  `resolved` is every part both sides changed differently and whose value came out.
- `"ask"`: `reason: "no-base"` (no recorded `parts`) or `"not-libraries"`.
  `merged` is `local`; **the caller falls back to `mergeImportedTechnique`**, which
  needs no base.

`base` is the entry's `parts`. Inputs are read in the form loading would give them,
never modified, and nothing in the result aliases them; the merged library is already
in that form, so `validateAndMigrateTechnique` leaves it unchanged, and `updatedAt` is
the later of the two. The same inputs always give the same result.

### The simulation

`test/techniqueMerge.test.mjs` runs a seeded, deterministic simulation: two devices
start from one library (4 to 11 scales in random keys, forms and octaves, some with
tempos and practiced dates, a random walk position, a day's list built by the real
`buildDayList`), each applies random edit sequences shaped like the app's own handlers
(check off, log a tempo, undo, star, switch off or on, change octaves or hands, change
the check octaves keeping or starting fresh, add a scale, star or switch off a method,
add a custom method, change a setting), the clock moves on by a day between some
rounds, and they sync in random orders with offline gaps (a device sometimes skipping a
round or syncing twice, sometimes syncing before it has opened on the new day). After
**every** merge it checks, judging from the real libraries and the base the device
remembers, never from the engine's fingerprints: no scale is lost; each setting follows
the three-way rule; **no tempo is lost** (an empty one never replaces a real one, the
newer check wins, and of two tempos on the same day the one logged later by its exact
time); **no practiced date is lost** except one undone on one side only;
**a completion survives unless it was undone on one side only, or the undo was the more
recent change** (a one-sided undo travels, done on both is done, an undone-and-redone
completion goes to whichever device's library changed last, and a winning undo takes
the tempo it logged back with it); the **walk is a side's own value unless a step was repaired, is agreed
when both sides agree, and is always a position reached by taking each done task's
step note at most once** (two devices that did the same day's task hold a step from the
same place, and only one of them can be used; a step of one device and the next step of
the other chain, so the walk can legitimately stand past both devices' own); methods,
custom methods and settings follow their rules; today's list is the later day's, or the
task-by-task merge; a done task shows its practice; the merged library is unchanged by
`validateAndMigrateTechnique`; the same inputs (cloned) give the same result; **merging
the result with the same remote again changes nothing**; **merging when the remote
equals the base returns this device's library untouched** (same object); **when this
device changed nothing, the merge is exactly the remote's library**; and at the end
**both devices and the account hold one library**. Seeds 1 to 300 with every kind of
edit, and 1 to 100 with an everyday mix (mostly check-offs and tempos); the counts are
in the Pass 118 entry of [Decisions.md](Decisions.md#accounts-and-backend) and the test
prints them.

## The most recent change wins (Pass 126)

How the two merge engines settle a contest without asking, for the settings the owner approved
(Decisions.md "Pass 126 step 1" and "the list of settings"). The design and what a person sees are in
[Accounts-and-Backend.md](Accounts-and-Backend.md#the-most-recent-change-wins-pass-126).

**Measuring "more recent".** `piece.settingTimes[field]` is the moment a listed setting last changed (written
by `updatePiece`, `stampChangedSettings`); with no note the piece's `updatedAt` stands in. For two copies,
`compareRecency` is 1, -1 or 0 (a tie, also when neither has any time). The technique library keeps
`partTimes` for `octaves:<id>`, `hands:<id>` and the two `setting:` keys, falls back to its `updatedAt`
(always for `taskPlan:`), and on a tie keeps the account's value.

**The piece engine, in order** (`planPieceMerge`): per part, changed on one side only is taken, the same on both
is agreement, different on both is a conflict. Then the soft parts (Pass 122b). Then, if `recency` is on,
for each listed field in conflict (`scheduleMode` and `targetDate` first, so the schedule is read in the mode
that won): an answer the person already gave is left alone; the numbers worked out from the target date are
skipped while the date is in play (they follow it); otherwise a non-tie goes to the later copy and is
listed in `recencySettled`, a tie stays a conflict. The work id follows the work title. Then the numbers
that follow the date follow the date's winner. Then each remaining progress conflict is `combinedPractice`
(unless `combinePractice` is off or the person answered it). What is still in `conflicts` is asked.

**The merged notes** are computed so that either copy as "local" gives the same result: values that agree take
the later note; a value taken from one side takes that side's note (none if it had none); a contest takes the
winner's note, or its `updatedAt` if it had none, which is the moment that decided it.

**Practice** (`unionProgressEntries`): sessions, days practiced and focus-spot sessions by content; with a base
entry (`baseProgress`) anything in the base that is missing from exactly one side stays removed. Whose
non-session fields (ladder state, tempo) win is decided by the later judged session; a tie by the smaller
fingerprint, so both directions agree.

**Convergence.** Two devices that merge each other's copy from the same base end with the same piece except for
the display arrangement (Pass 122b, one fixed side) and the order focus spots are listed in; the simulation
checks it after every merge that asked nothing (`(11)` in `test/pieceMerge.test.mjs`). Run it wider before
trusting a change: `SIM_RUNS=3000 npm test`.

## Adaptive review

**Superseded as of Pass 5 of the maintenance-ladder build — kept in this
doc for the 0.6×/1×/1.4× multiplier it still lends to Holding, below.**
`adaptiveReviewOffsets(chunk, progress)` (`lib/scheduling.js`) is **no
longer called by `computeTimeline`** — Tier 1/Tier 2 placement (see
[Timeline / scheduler](#timeline--scheduler) rule 4) reads each chunk's
real ladder due-date instead of this function's fixed-offset-with-a-bend
output. It's still defined and exported (nothing currently deletes it), so
it remains accurate to describe, just no longer part of the live scheduling
path:

The fixed `[1,3,7,14]` offsets it computes are multiplied by 0.6 if the
chunk's most recent logged session's outcome (see
[Session outcomes & the maintenance ladder](#session-outcomes--the-maintenance-ladder)
below) was a real fail, or 1.4 if it was a full pass. Was keyed off a
free-standing self-reported `effectiveness` field ("how did it feel");
that field was folded into the pass/soft-miss/fail judgment, and this reads
the classified outcome instead (`sessionOutcome()`, `lib/confidence.js`).

**The 0.6×/1×/1.4× multiplier *values* are still very much live**, just not
via this function: `lib/ladder.js` keeps its own duplicated copy
(`effectivenessMultiplier`, a deliberate, commented duplication rather than
an import — see that file) for the ladder engine's Holding-stage interval
expansion — see
[Session outcomes & the maintenance ladder](#session-outcomes--the-maintenance-ladder)
below.

## Confidence

`computeAutoConfidence(chunk, piece, currentDay)` is intentionally **not**
"did you touch it" — it's reps-quality-weighted, and (Pass 29) it's also
not "every record in `sessions`": it reads through `lib/utils.js`'s
`loggedSessions(sessions)` (`!s.skipped`) rather than the raw array, so a
skipped session — Interleaved mode's "skip, just save time" action,
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29)
— contributes nothing here: no rep-quality term, and critically it can't
become the "most recent session" the last-outcome multiplier below reads,
which would otherwise mute that multiplier (a skip has no
`outcome`/`effectiveness`, so `sessionOutcome` returns `null` for it) even
though nothing about the chunk's actual mastery changed. The same helper
gates `computeProgressTier`, `formatLadderStatus`'s history check, and the
Progress tab's consistency/tempo-trend/outcome-breakdown stats — anywhere
`sessions` is read as evidence of judged practice, not just here.

- Each logged session contributes `repRatio * (0.5 + 0.5 * bpmRatio)` where
  `repRatio = cleanReps / requiredReps` (`REQUIRED_REPS = { easy: 3,
  medium: 4, hard: 5 }`) and `bpmRatio = bpm / targetBPM` (or a neutral 0.6
  if no target BPM exists anywhere for that chunk). **Fewer clean reps at a
  lower tempo must genuinely score lower — this was a specific bug fix; do
  not let this regress into "any session = full credit."**
- Recency decays the score if it's been several days since last practiced.
- The most recent session's classified outcome (pass/soft-miss/fail — see
  [Session outcomes & the maintenance ladder](#session-outcomes--the-maintenance-ladder)
  below) applies a final multiplier: 0.8× on a real fail, 1.15× on a full
  pass, unchanged on a soft-miss. Was keyed off a free-standing
  self-reported `effectiveness` field; folded into the outcome judgment,
  same change as Adaptive review above.
- Hard chunks get a small penalty (need more to feel "solid"); recurring
  chunks get a small boost (already-familiar material).

`computeConfidence()` wraps this and short-circuits entirely if
`progress[chunkId].manualConfidence` is set. After that (manual or auto), two
independent caps can pull the result down further, combined via `Math.min`
of whichever apply (a chunk could in principle carry both at once):
a rough/lost `progress[chunkId].flag` — set from the Piece Map's post-run-through
flag cycle, [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging)
— caps at `Math.min(score, 55)` for rough, `Math.min(score, 20)` for lost;
and `progress[chunkId].needsRelearning` (Pass 11) caps at `Math.min(score, 20)`,
the same value as `lost` since it's the same underlying ladder state
(forced to Stabilizing) reached a different way — see
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-short-structured-re-learning-pass-built).
Both caps apply even on top of a manual override, so a stale "I know
better than the algorithm" value from before the flag landed can't hide
it. Every caller of `computeConfidence` (Overview, Progress — including
its confidence-by-difficulty bars, folded in from the former Analytics tab
in Pass 20 — Piece Map, the Today checklist, `FocusPanel`) gets this for
free, since none of them compute confidence independently — this is deliberately a cap
inside the shared function, not a per-tab display adjustment. Does not
read `stage` — see [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented)
on why ladder stage still doesn't feed into confidence.

`computeConfidenceAsOf(chunk, piece, asOfDay)` reconstructs what
`computeConfidence` would have returned on a past plan-day: it filters
`doneDays`/`sessions` to `<= asOfDay` and runs recency decay relative to
`asOfDay` instead of today. Used by the Progress tab's "most improved this
week" stat. **Known limitation** (documented in the code): `manualConfidence`
has no recorded set-date, so if one is present it applies regardless of
`asOfDay` rather than being correctly excluded for cutoffs before it was
actually set.

`getDefaultTargetBPM(piece, chunk)` resolves the effective tempo target for
a chunk with no explicit per-chunk target: checks `piece.bpmZones` for a
measure-range match first, then falls back to `piece.targetBPM`.

### Overall piece confidence (Pass 58)

`computeAutoOverallConfidence(piece, practiceChunks, currentDay)`
(`lib/confidence.js`) rolls every practice chunk's `computeConfidence` up
into one piece-level number — **effort-weighted**, not a plain mean:
`sum(computeConfidence(chunk) * chunk.effort) / sum(chunk.effort)`. Chosen
over an unweighted average (the pass's other candidate formula, confirmed
with the user before building) for consistency with how this codebase
already weights everything else time/effort-related — `chunk.effort` is
the same unit `EFFORT_TO_MIN`-based scheduling, revival, and maintenance
math already uses throughout (see [Timeline / scheduler](#timeline--scheduler)
above). Practical effect: a long or difficult passage moves this number
more than a short easy one — two chunks with equal `effort` reduce to a
plain average, but a lopsided split (e.g. a 9:1 effort ratio) pulls the
result sharply toward whichever chunk carries the larger share, even if
the other chunk's confidence is high.

Scoped to `practiceChunks` only — transitions and combos are excluded,
matching both candidate formulas the pass proposed. Reads each chunk
through `computeConfidence` (the manual-override-and-caps-resolved
function), not `computeAutoConfidence` directly — a per-chunk
`manualConfidence` override or a rough/lost/`needsRelearning` cap is
already reflected in what feeds this rollup, not bypassed by it. An empty
`practiceChunks` list (or zero total effort) returns `0` rather than
`NaN`.

`computeOverallConfidence(piece, practiceChunks, currentDay)` adds the
piece-level manual-override precedence, mirroring `computeConfidence`'s
own `progress[chunkId].manualConfidence` check exactly, just one level up:
`piece.manualOverallConfidence` (`undefined`/`null` both mean "no
override, use auto"; any other number — including `0` — wins outright,
clamped to 0–100 and rounded). `isManualOverallConfidence(piece)` is the
matching boolean, mirroring `isManualConfidence(chunk, progress)`. Unlike
per-chunk confidence, there is no rough/lost/`needsRelearning`-style cap
at this level — those are per-chunk demotions with no piece-wide
equivalent, and applying them again here (on top of numbers where they're
already baked into each chunk's own `computeConfidence`) would double-count
them.

Displayed on `ProgressTab` with an inline set/clear control mirroring
`PieceMapTab`'s existing (non-`sequentialMode`) confidence-override
`.field` block exactly — same `NumberInput` + "Reset to automatic" /
"Set manually" `.manual-conf-row` shape, per the pass's own instruction to
reuse that pattern rather than invent a new one. The write path
(`handleSetManualOverallConfidence`, `App.jsx`) is a one-line
`updatePiece` twin of `handleSetManualConfidence`, direct field write, no
snapshot to restore — same shape, piece-level instead of per-chunk. See
[Decisions.md](Decisions.md#overall-piece-confidence) for why this touched
`App.jsx` even though it wasn't in this pass's originally-listed
touched-file set.

**Deliberately not wired to `isPieceLearned`** (`lib/ladder.js`, Pass 39)
or the ladder-stage rollup in either direction — see
[Data-Model.md](Data-Model.md#overall-piece-confidence-a-rollup-not-a-third-independent-score)
for the full reasoning.

**Wired to Pass 56's Cold-Start check, as a same-session follow-up**:
`ColdStartPanel` (`src/components/tabs/today/ColdStartPanel.jsx`) shows a
short, optional "How would you rate the piece overall right now?" prompt
immediately after a successful Cold-Start log — five quick-tap presets
(`CONFIDENCE_PRESETS`, `lib/constants.js`, the same ones `PieceMapTab`'s
revival "Quick rate" control already uses) that call
`onSetOverallConfidence` (App.jsx's `handleSetManualOverallConfidence`)
immediately on tap, plus a "Skip" button that dismisses with no write at
all. Genuinely optional, not just softly worded as such: nothing is
required to make the prompt go away, and nothing persists if it's
skipped or simply navigated away from. Threaded down through
`TodayTab.jsx` → `ColdStartPanel.jsx`, the same prop-passing shape every
other cross-tab handler in this app already uses. Held back from the
original build (see [Decisions.md](Decisions.md#overall-piece-confidence)
for why) and added once explicitly requested in the same session.

One implementation subtlety worth knowing: logging a Cold-Start session
immediately moves `piece.lastLoggedAt` to today, which makes
`coldStartDueThreshold` read `null` again on the very next render (see
[The repeating, escalating prompt](#the-repeating-escalating-prompt)
above) — without a small `justLogged` flag held in `ColdStartPanel`'s own
local state, the whole panel would vanish the instant you log, before the
follow-up prompt could ever render. That flag is intentionally
unpersisted (component state only, lost on navigating away) — the prompt
is meant to be a one-shot, low-stakes nudge, not something the app tracks
or nags about later.

### Tempo-climbing nudge (Pass 30)

`hasClimbingTempo(entry)` (`lib/confidence.js`) is a pure, stateless
predicate — true when a chunk's most recent *judged* sessions
(`loggedSessions(entry.sessions)`, same helper `computeAutoConfidence`
above uses to exclude a skipped or still-open provisional session — Pass
29/29-follow-up) show a monotonic-ish rising BPM trend. It takes `entry`
directly (`piece.progress[chunk.id]`), the same shape `formatLadderStatus`
takes, rather than `(chunk, piece, currentDay)` — nothing here needs the
chunk's own fields or a target to compare against, only session history.

Three tunable constants sit above it in the file (`CLIMBING_TEMPO_WINDOW =
4`, `CLIMBING_TEMPO_MIN_SESSIONS = 3`, `CLIMBING_TEMPO_MIN_RISE_BPM = 4`),
hand-picked the same way every other constant of this kind in this file is
(see `docs/Research.md`'s inventory — this one isn't added there yet; not
in this pass's Touches list, see the pass summary rather than treating the
omission as settled). The check itself, over the trailing `WINDOW`
sessions with a numeric `bpm`:

1. Fewer than `MIN_SESSIONS` such sessions → false. Two points can't show
   a trend the way three-plus in a row can.
2. Any consecutive pair where BPM *drops* → false outright. This is where
   "monotonic-ish" stops short of "strictly monotonic": a same-BPM repeat
   in the middle of an otherwise-rising run doesn't break it (real
   practice rarely climbs on every single session), but an actual dip
   does.
3. The window's last BPM minus its first must be `>= MIN_RISE_BPM` → a
   flat run (non-decreasing, but not rising) correctly reads as *not*
   climbing; a monotonic-but-negligible rise (e.g. +1 BPM twice) does too.

**Notification model, decided before writing any code (per the pass's own
instruction to resolve this first):** a live-derived marker, not a
dismissible toast — same pattern `progress[id].flag` and
`progress[id].needsRelearning` already use for the Piece Map's tile icons.
No new persisted field: the marker (`PieceMapTab`'s tile grid, an inline
`TrendingUp` icon next to the confidence percentage — same slot the
"manual override" pencil mark already occupies) and the chunk-detail
modal's suggestion line both call `hasClimbingTempo` fresh on every
render, so they appear exactly while the trend holds and disappear the
moment it doesn't. Chosen over a one-time toast because the underlying
condition is inherently transient — a dismissed toast could go stale
(trend ends, dismissal lingers meaninglessly) or never resurface (trend
restarts after being dismissed once), and a persisted "seen" flag adds
real schema surface for a case the existing marker pattern already
handles cleanly with none.

**Placement note:** the Piece Map tile already uses all four corner slots
(`map-cell-diff-icon` top-right, `map-cell-recurring` bottom-right,
`map-cell-flag` bottom-left, `map-cell-relearning` top-left) — there was no
fifth open corner to give this marker the same `position: absolute`
treatment those four use. It's inline instead, in the same flow position
the existing manual-override pencil mark already occupies (right after the
confidence percentage) — same small-icon-plus-title visual language, just
not literally a corner badge. Worth a look if a future pass wants the tile
markers rationalized into one consistent placement system rather than
"whichever slot was free when each one was added."

The marker is two icons, not one (follow-up, same pass): a `Metronome`
icon sits beside the `TrendingUp` arrow, in both the tile marker and the
modal line, disambiguating what's climbing (tempo specifically, not
confidence or anything else the arrow alone could imply). Briefly stood in
as `Gauge` (a speedometer dial — the closest available metaphor at the
time) because `lucide-react` didn't yet expose a real `Metronome` icon at
the version this project had installed (`^0.383.0`); lucide added one in
`0.575.0`, so the dependency was bumped to `^0.577.0` (the latest 0.x
release — deliberately not the 1.x line, to pick up the new icon without
also taking on an unrelated major-version bump) and the placeholder
swapped for the real icon. Verified via `npx vite build` that every other
`lucide-react` import already used across the app (32 distinct icons)
still resolved after the bump, not just this one.

The modal's suggestion (`selectedClimbing` in `PieceMapTab`) shows a
target range of `currentBPM + 15` to `currentBPM + 30`, reading
`entry.currentBPM` directly — the same field the "Current BPM" input right
above it edits, not a separate computation. A second, fixed line of
caution sits underneath it — "Only try it at this speed a couple times.
Extensive practice at BPM higher than you can play accurately will hurt
your progress." — reworded (follow-up, same pass) from an earlier draft
that repeated "once or twice" verbatim from the suggestion line right
above it; not conditioned on anything beyond the marker itself. This is a
**suggestion overlay only**: nothing here reads into or writes
`practiceBPM`, `computeLadderAdvance`, or any other ladder field — a chunk
with a climbing trend is scored and advanced exactly as it would be
without this function existing at all.

## Session outcomes & the maintenance ladder

> **Planned change (decided 2026-11-16, partly built):** for a piece on
> [Review model v2](#review-model-v2-planned), the ladder's stage lengths, its "4 consecutive full
> passes" and its fixed gaps below are replaced by a pass table by difficulty and plan length, strong
> passes, half credit from joins, and review windows. The pass table and strong passes are built for
> base chunks (Pass 139); the gaps and windows are not. How a single session is judged
> (`classifySessionOutcome`) does not change. This section describes the model every piece is on
> until it is switched.

Data shapes: [Data-Model.md](Data-Model.md#the-piece-object) (`ChunkProgress.stage`
etc., `piece.ladderConfig`). Design: [Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built).
Replaces the old flat pass/fail and free-standing "how did it feel"
self-report with an objective three-tier judgment, and advances a
per-chunk spaced-repetition ladder on every logged session — with one
exception (Pass 29 follow-up): a soft-miss/fail classified during
Interleaved mode is deferred, not applied on the spot. `classifySessionOutcome`
itself is unchanged and still runs immediately (InterleavePanel needs the
resulting outcome to decide whether to defer at all); what's deferred is
only the write to `piece.progress[id]`'s ladder fields —
`handleLogSession`'s `provisional: true` branch saves the classified
outcome without calling `computeLadderAdvance`, and
`handleConfirmProvisionalSession` calls it later, on demand. See
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29)
for the full mechanism and why.

`classifySessionOutcome({ cleanReps, bpm, requiredReps, practiceBPM,
manualFail, previousOutcome, previousCleanReps })` (`lib/confidence.js`) —
called from `ChecklistItem` before logging, not from `handleLogSession`
itself (it needs the full chunk's `difficultyLabel` and the piece's
`bpmZones` to resolve `requiredReps`/the effective target, neither of
which the handler has from just a chunk id):

`requiredReps` itself is resolved by `resolveRequiredReps(chunk, stage,
holdingReviewCount)` (`lib/confidence.js`, Pass 27; `stage`/
`holdingReviewCount` added Pass 61, both optional — see
[Holding's periodic harder check](#holdings-periodic-harder-check-pass-61)
below) — normally `REQUIRED_REPS[chunk.difficultyLabel]`
(3/4/5), but a flat **2** for `chunk.kind === "section-runthrough"` or
`"section-transition"` (a whole section, or two combined sections, played
straight through), regardless of difficulty label. A run-through's
`difficultyLabel` is a *weighted average* across its whole span
(`computeSectionRunThroughs`, `lib/chunking.js`), so gating it through the
normal table would ask for *more* reps the longer/harder-averaging the
run-through gets — backwards for a drill whose difficulty is already the
span's length, not its rep count. Reps only; the tempo side
(`practiceBPM`/`clearsTempo`) is untouched for these chunks. The
whole-piece `"__consolidation__"` run-through (the plan's final "Full
run-through" day) never reaches `resolveRequiredReps` or
`classifySessionOutcome` at all — `handleLogRunThrough` (`App.jsx`) logs a
`stopCount` against a synthetic progress key, not `cleanReps`, and isn't a
real chunk object either.
- `manualFail` (the UI's "needs more work" checkbox — the folded-in
  replacement for the old effectiveness input) always wins as `"fail"`.
- Zero clean reps is always `"fail"`.
- Required reps hit **and** at/above `practiceBPM` is `"pass"`.
- A repeat `"soft-miss"` escalates to `"fail"` **only when both the
  current and the previous shortfall were reps-driven** (`cleanReps` below
  `requiredReps` in both sessions, checked via the new `previousCleanReps`
  param) — a tempo-only shortfall (required reps hit, just under
  `practiceBPM`) can never be the fail trigger, in either session of the
  pair, no matter how many times it repeats. Fixed a false-fail case in
  Pass 14: the original rule escalated off `previousOutcome`'s label alone,
  which couldn't distinguish a genuine reps shortfall from a learner who
  kept meeting required reps but logged a little under an already-adjusting
  `practiceBPM`. See [Decisions.md](Decisions.md#spaced-repetition--maintenance).
- Anything else with at least one clean rep is `"soft-miss"`.

`sessionOutcome(session)` (`lib/confidence.js`) reads `session.outcome` if
present, or maps an old session's `effectiveness` value if not (`"low"` →
`"fail"`, `"high"` → `"pass"`, `"good"` → `"soft-miss"`) — the shared
read path `computeAutoConfidence`, `adaptiveReviewOffsets`, and
`computeComboEscalations` (see [Revival](#revival) below) all go through,
so history logged before this model shipped still contributes real
signal instead of reading as neutral.

`computeLadderAdvance(chunkLadderState, outcome, ladderConfig)`
(`lib/ladder.js`) — a pure function, called from `handleLogSession`
(`App.jsx`) on every logged session, implementing the Stabilizing →
Settling → Holding stages:
- **Full pass:** `practiceBPM` steps up by the gap-proportional tempo
  ratchet ([Tempo ratchet](#tempo-ratchet-pass-59) below; falls back to the
  flat `ladderConfig.bpmSteps.pass`, default +2, only when there's no
  `targetBPM` to be proportional against) — *unless* this session also
  clears the demonstrated-tempo override below, in which case `practiceBPM`
  jumps straight to the achieved bpm instead. Counts toward graduation only
  once `practiceBPM` clears the current stage's tempo floor (Stabilizing
  has none; Settling gates on a flat fraction of `targetBPM`; **Holding's
  own floor is retired as of Pass 61** — a Holding pass counts
  unconditionally, meeting the rep requirement already being enough on its
  own — see [Holding's periodic harder check](#holdings-periodic-harder-check-pass-61)
  below) — the floor gates progress, not the pass/fail judgment itself, and
  for Stabilizing/Settling is evaluated against `practiceBPM` *before* this
  session's step/override.
  Graduating resets the pass counter and moves to the next stage (Holding
  has no ceiling — it just keeps accruing passes, which drives its interval
  growth, below; **not** a tempo floor any more, as of Pass 61).
  **Known gap, re-reviewed in Pass 14 and deliberately left open (the
  user's explicit call):** because the floor check runs against the
  *pre-session* `practiceBPM`, a session whose demonstrated-tempo jump
  would clearly clear the floor doesn't get credit toward graduation in
  that same call — e.g. `practiceBPM` jumping 50→100 against a 70 floor
  still evaluates the floor at 50 and fails it. Confirmed by direct
  reproduction, not just inferred. Not corrupting — the chunk graduates
  one session later than it should, self-correcting on the next logged
  session — but a real inconsistency between "demonstrated tempo replaces
  the baseline outright" and "that same session should also count toward
  graduation." Reordering `computeLadderAdvance` to fix it was judged not
  worth the risk relative to the symptom; revisit if it actually shows up
  in real use. See [Decisions.md](Decisions.md#spaced-repetition--maintenance).
- **Soft miss:** as of Pass 59, `practiceBPM` steps **forward** (never
  backward, unlike the old flat `ladderConfig.bpmSteps.softMiss` default of
  −2, which only remains reachable with no `targetBPM` to ratchet against)
  at half the chunk's current tempo-ratchet rate ([Tempo
  ratchet](#tempo-ratchet-pass-59) below) — the pass counter still resets,
  and stage still does not change — unless this session also clears the
  demonstrated-tempo override below, in which case `practiceBPM` jumps up
  to the achieved bpm despite the overall miss (see rationale below).
- **Real fail:** `practiceBPM` resets to the recorded entry tempo for the
  stage this fail demotes INTO —
  `stabilizingEntryBPM`/`settlingEntryBPM`/`holdingEntryBPM`, whichever the
  new stage is (Pass 26 follow-up, reopening an earlier decision at the
  user's request; see [Decisions.md](Decisions.md#spaced-repetition--maintenance)
  for the three options presented and why this one needed new persisted
  state). Falls back to the flat −2 step (deliberately the same magnitude
  as a soft-miss, not the steeper pullback an earlier design sketch had)
  only when nothing's recorded for that stage yet — a chunk migrated in
  without this history, for instance. This covers the ordinary
  already-in-Stabilizing fail too, not just a fail that actually crosses
  stages: `demote("stabilizing")` returns `"stabilizing"` (no stage
  change), so the reset target is Stabilizing's own recorded entry tempo.
  A chunk's very first-ever session seeds `stabilizingEntryBPM` from
  whatever tempo the learner just chose — that session IS Stabilizing's
  first entry, nothing earlier to record. A graduating pass records the
  new stage's entry tempo the same way, so a later fail back down has a
  real value to reset to. This fail also demotes exactly one stage (never
  below Stabilizing), and — specifically for a *second consecutive* fail while
  still in Stabilizing — turns on `needsRelearning`. As of Pass 11 this is
  a **persisted, sticky boolean**, not just a per-call informational
  return value: `computeLadderAdvance` reads it back in via
  `chunkLadderState.needsRelearning` on every call, so once set it stays
  set across subsequent sessions until either the stage's pass count (4 by default;
  the pass table's number for a base chunk of a piece on the new review plan, Pass 139) graduates
  the chunk out of Stabilizing (the pass branch clears it
  automatically) or a manual override does (`handleClearRelearning`,
  `App.jsx`). The exact fail that turns it on also does two more things in
  the same call, only on that one transition — not reapplied on later
  fails while already flagged: `nextDueDate` pins to `outcome.asOfDate`
  (reusing `applyRunThroughFlag`'s `lost` pin-to-today semantics inline,
  since that function itself deliberately never touches
  `practiceBPM`/`consecutiveStabilizingFails`), and `practiceBPM` resets
  to the caller-supplied `chunkLadderState.suggestedStartingBPM`
  (`getSuggestedStartingBPM(piece, chunk)`, concept 1 below) instead of
  the entry-tempo reset described above, when that suggestion is
  available — this rule wins outright over the entry-tempo one, a
  stale/broken chunk getting flagged being a bigger, more deliberate reset
  than "go back to where this stage last was." A piece with no target BPM
  configured has nothing to suggest, so `computeLadderAdvance` falls back
  to the entry-tempo reset (or its own −2 fallback) in that case rather
  than resetting to nothing. As of Pass 59, a real fail also resets the
  chunk's `tempoRatchetK` back to `ladderConfig.tempoRatchet.k`, regardless
  of which of the three `practiceBPM`-reset paths above actually fired —
  see [Tempo ratchet](#tempo-ratchet-pass-59) below. While flagged,
  `computeTimeline` and `computeDueReviews` both
  skip the chunk outright — see
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-short-structured-re-learning-pass-built)
  for the full four-rule design and
  [Decisions.md](Decisions.md#spaced-repetition--maintenance) for why each
  rule landed where it did.
- **Holding's review interval** starts at `startIntervalDays` (default
  14) and grows by the same 0.6×/1×/1.4× effectiveness multiplier
  [Adaptive review](#adaptive-review) uses, raised to the power of the
  accrued pass count — reused deliberately, not a second multiplier
  system. A "low" effectiveness pass can make the *next* interval
  shorter than the last one, on purpose: a technically-passing but shaky
  review is exactly when the next check-in should come sooner.
  `effectiveness` here is derived in `App.jsx` from the classified
  outcome (fail→low, pass→high, soft-miss→good), not collected as its
  own input.

`nextDueDate` is now load-bearing, not just computed and ignored: Pass 5 of
the maintenance-ladder build reads it directly to place each chunk's Tier 2
review in `computeTimeline` (see
[Timeline / scheduler](#timeline--scheduler) rule 4). `stage` and
`consecutivePasses` themselves are still not surfaced anywhere in the UI as
visible numbers — only their downstream effects are: `practiceBPM` (shown
as "Practice tempo" in `ChecklistItem`) and, indirectly, which day a review
lands on. A live "what's due" query that works *outside* the current plan's
bounded `daysToLearn` window is built as of Pass 8 — see
[What's due — the live maintenance query](#whats-due--the-live-maintenance-query)
below.

### Holding's periodic harder check (Pass 61)

Replaces Holding's old escalating tempo floor (`clearsStageFloor`'s Holding
branch now always returns `true` — Stabilizing/Settling below are
unchanged) with a rep-only mechanism: every 4th logged Holding review since
the chunk's most recent fresh entry into Holding needs one more clean rep
than the baseline requirement, reverting to baseline on every other review.

- **`progress[id].holdingReviewCount`** (`lib/ladder.js`) is the new
  persisted counter this reads. `nextHoldingReviewCount(stage, newStage,
  holdingReviewCount)` is the one rule all three `computeLadderAdvance`
  outcome branches (fail/soft-miss/pass) route through: resets to `0` the
  moment `newStage === "holding"` while the incoming `stage` wasn't (a
  fresh promotion — only reachable from Settling, since Holding has no
  ceiling to promote out of and no floor to fail out of without also
  leaving Holding); increments by 1 whenever the incoming `stage` already
  was `"holding"`, **regardless of outcome** — a fail counts too, even
  though it demotes the chunk out of Holding in the same call (the review
  that just happened was still logged while in Holding; the field simply
  stops being read once `stage` isn't `"holding"` and resets again on the
  next re-promotion, so this has no practical consequence either way);
  otherwise carried through unchanged (a chunk never touching Holding this
  call). Note this `0` is `computeLadderAdvance`'s own *point-of-use*
  resolution once a chunk is actually active in Holding — the *persisted*
  default for a chunk that's never touched Holding at all is `null`, not
  `0` (`storage.js`'s migration backfill, and both of `App.jsx`'s
  `ladderSnapshot` capture sites); a real fix, found and applied the same
  session — see [Decisions.md](Decisions.md#spaced-repetition--maintenance)
  for the false-import-conflict bug this avoids, the exact same class
  `tempoRatchetK` already had once.
- **`resolveRequiredReps(chunk, stage, holdingReviewCount)`**
  (`lib/confidence.js`) is where the count actually turns into a harder
  requirement for one specific session. Both new parameters are optional
  and default to "no bump" when omitted (`stage !== "holding"` short-circuits
  to the plain baseline) — this matters for backward compatibility:
  `computeAutoConfidence`'s own call site (below) is deliberately
  **unchanged**, still calling `resolveRequiredReps(chunk)` with no stage
  awareness at all, since that function scores *every past session*
  retrospectively and applying today's `holdingReviewCount` backward onto
  sessions logged before the chunk was ever in Holding would be wrong, not
  requested by this pass. `ChecklistItem`'s call site
  (`resolveRequiredReps(chunk, entry.stage, entry.holdingReviewCount)`)
  needed no new prop threaded in — `entry` (`piece.progress[chunk.id]`) was
  already in scope there, with both fields already on it.
- **The math:** `holdingReviewCount` as stored is the count of *prior*
  Holding reviews (0 before the chunk has ever had one), so the review
  about to be logged — the one `resolveRequiredReps` is being asked about,
  before it's actually logged — is `holdingReviewCount + 1`. When that
  number is a multiple of 4 (4, 8, 12, ...), the resolved requirement is
  `baseline + 1`; every other review resolves to plain `baseline`. Applies
  on top of whatever `resolveRequiredReps` already resolves as the
  baseline, including the flat 2-rep run-through override (Pass 27) — a
  run-through chunk's 4th Holding review needs 3, not 2.
- **Deliberately rep-only, not tempo-related at all.**
  `classifySessionOutcome`'s separate `clearsTempo` check (`bpm >=
  practiceBPM`, deciding whether a session counts as a pass in the first
  place) is completely untouched by this pass — the two mechanisms answer
  different questions (whether a session clears the tempo bar at all, vs.
  whether an already-classified pass counts toward Holding's interval
  growth), and only the latter changed here.
- **The old `ladderConfig.holding.tempoFloorStartFraction`/
  `tempoFloorStepFraction`/`tempoFloorCapFraction` fields** —
  `clearsStageFloor` stopped reading them for Holding at the time this pass
  shipped, but the fields themselves were left in the schema and still
  directly editable for several sessions afterward, flagged as a known,
  silently-inert loose end rather than cleaned up immediately. **Removed
  outright, in a later session, on direct request**: gone from
  `DEFAULT_LADDER_CONFIG` (`lib/storage.js`), `defaultPiece()`
  (`Wizard.jsx`), and `LadderConfigEditor`'s "Holding" panel, whose intro
  copy was also corrected — it had kept describing the retired
  escalating-floor behavior rather than the periodic extra-rep check that
  replaced it. A piece already saved with these fields keeps them as
  harmless dormant data; no migration was needed. See
  [Decisions.md](Decisions.md#spaced-repetition--maintenance) for the
  original discovery and [Decisions.md](Decisions.md#open-questions) for
  the removal.

### Tempo ratchet (Pass 59)

Before this pass, a full pass or soft-miss stepped `practiceBPM` by a flat
`ladderConfig.bpmSteps` delta (+2 / −2) regardless of how far `practiceBPM`
actually was from `targetBPM` — a chunk 40 BPM below target crept up at the
same 2-BPM-per-session pace as one already 2 BPM away. `tempoRatchetStepSize`
(`lib/ladder.js`, not exported — internal to `computeLadderAdvance`) replaces
that flat delta on the **pass** and **soft-miss** branches only; the **fail**
branch's flat `bpmSteps.fail` step is untouched (see below for why).

```
gap  = targetBPM - practiceBPM
step = clamp(round(k * gap), 1, ladderConfig.tempoRatchet.kCapBpm)
```

- `k` is `progress[id].tempoRatchetK` — a new persisted per-chunk flat
  scalar field, alongside (not nested inside) `stage`/`practiceBPM`/the
  three `...EntryBPM` fields, so `storage.js`'s ladder-state diffing/merge
  (`ladderStateDiffers`/`mergeProgress`'s `LADDER_STATE_FIELDS`) compares it
  by `!==` the same way as every other flat ladder field. Defaults to
  `ladderConfig.tempoRatchet.k` (0.3) when absent — `computeLadderAdvance`
  itself resolves that at read time (`chunkLadderState.tempoRatchetK ??
  ladderConfig.tempoRatchet.k`), and `storage.js`'s
  `backfillProgressLadderState` backfills a chunk with none recorded to
  `null`, same as the entry-BPM fields, **not** to the literal default
  number. **Corrected after review, same session:** the first version of
  this backfill wrote the literal `0.3` instead, reasoning "there's no
  sane non-null default the way entry-BPM has" — true numerically, but it
  meant an untouched, migrated chunk carried a real `0.3` while a backup
  exported before this field existed had no `tempoRatchetK` key at all;
  `ladderStateDiffers`' `!==` comparison read that as a genuine
  disagreement and forced the import-conflict picker on an otherwise
  byte-identical re-import (reproduced directly, not theoretical — see
  [Decisions.md](Decisions.md#spaced-repetition--maintenance)). `null` on
  both sides avoids the false conflict the same way it already does for
  the entry-BPM fields.
- The 1-BPM floor (`max(..., 1)`) keeps a pass/soft-miss always moving
  `practiceBPM` forward by at least 1, even when `gap` is at or below zero
  (a chunk already at or past `targetBPM`) — it never *stalls* a session's
  worth of progress to zero, though `stepBPM`'s own existing
  cap-at-`targetBPM` can still flatten the net *result* back down to
  `targetBPM` regardless (see the overlearning bonus below for the one path
  that's allowed to exceed that cap).
- `ladderConfig.tempoRatchet.kCapBpm` (default 8) is the ceiling — without
  it, a chunk very far from target (e.g. `targetBPM` set well above a
  freshly-lowered `practiceBPM`) could take an implausibly large single-session
  jump.
- **No `targetBPM`** (a piece with nothing to be proportional against)
  falls back to the pre-existing flat `bpmSteps.pass`/`bpmSteps.softMiss`
  step exactly as before this pass — `tempoRatchetStepSize` returns `null`
  in that case rather than inventing a gap-based number from nothing, and
  the caller branches on that.

**Soft-miss now moves `practiceBPM` forward, not backward** — a genuine
behavior change from the flat `bpmSteps.softMiss` (default −2) it replaces.
Confirmed with the user: a soft-miss still isn't a full pass and shouldn't
progress the chunk at the normal rate, but penalizing tempo on a
soft-miss (as the old flat step did) fought against the ratchet's own logic
once the step became gap-proportional, so a soft-miss instead **halves
`tempoRatchetK`** before computing the step, applying the step at that
newly-halved rate — forward, just slower. The halved value is what
persists to `progress[id].tempoRatchetK`, so a *second* consecutive
soft-miss halves again (0.3 → 0.15 → 0.075 → …), asymptotically approaching
(but never reaching) the 1-BPM floor rather than ever reversing direction.

**k-recovery** reuses `consecutivePasses` rather than introducing a new
counter — `computeLadderAdvance` already resets that counter to 0 on every
soft-miss and demote, so two qualifying passes in a row (the same
floor-clearing count graduation itself uses, read as `passesIfCounted`
before graduation potentially zeroes it) is already directly observable as
that counter reaching 2 within the same stage. When it does,
`tempoRatchetK` is restored to `ladderConfig.tempoRatchet.k` outright — a
no-op if it was already at the default, a real recovery if a recent
soft-miss had halved it.

**A real fail resets `tempoRatchetK` to the default**, unconditionally,
alongside whichever of the three existing `practiceBPM`-reset paths fired
(the per-stage entry-tempo reset, rule 4's `suggestedStartingBPM` reset, or
the flat `bpmSteps.fail` fallback) — the fail branch's `practiceBPM` logic
itself is untouched by this pass; only `tempoRatchetK` is new state added
alongside it. There was no adaptive-rate state for a fail to touch before
this pass existed.

#### Overlearning bonus

When a full pass's logged `bpm` clearly beats what was actually asked for
that session (`outcome.bpm > practiceBPM` — not just meets it), the step
widens: `max(normalStep, round(0.5 * (outcome.bpm - practiceBPM)))`. The
**result** (`practiceBPM` after applying that widened step), not the bonus
amount itself, is capped at `1.15 * targetBPM` — computed and capped
separately from `stepBPM`'s own `Math.min(stepped, targetBPM)`, since this
bonus is deliberately the one path allowed to push `practiceBPM` *above*
`targetBPM` (rounded to a clean integer — `1.15 * targetBPM` is not always
a whole number, and raw JS float arithmetic can land a hair under the
intended cap, e.g. `1.15 * 100 === 114.99999999999999`). This bonus only
applies when there's a `targetBPM` to cap against, and only in the branch
where `computeDemonstratedTempoBaseline` (below) does **not** already
apply — that mechanism keeps taking priority exactly as it did before this
pass, including its own cap-at-`targetBPM` (never `1.15×`), so a
demonstrated-tempo override can never itself read as "overlearning."

`ChecklistItem` (`src/components/tabs/today/ChecklistItem.jsx`) surfaces an
"Overlearning" note whenever the chunk's current `practiceBPM` sits above
`targetBPM` — reading the persisted values directly rather than a flag
returned by `computeLadderAdvance`, since the bonus is the *only* path that
can produce that state (every other path — the flat step, the ratchet step,
and `computeDemonstratedTempoBaseline` — caps at `targetBPM`, never above
it), so the condition alone is an exact proxy for "the bonus fired and is
still in effect." It stops showing again the moment an ordinary
(non-overlearning) pass steps `practiceBPM` back down to `targetBPM` — see
the note in [Decisions.md](Decisions.md#spaced-repetition--maintenance) about that being an
accepted, deliberate consequence of the formula rather than something this
pass tries to prevent.

`ladderConfig.tempoRatchet = { k, kCapBpm }` joins `DEFAULT_LADDER_CONFIG`
and is merged field-by-field in `mergeLadderConfig` (`storage.js`), the
same way `bpmSteps` already is — so a piece with an existing `ladderConfig`
saved before this field existed doesn't crash on the next logged session.
No editing UI yet (same as `bpmSteps` before Pass 17's `LadderConfigEditor`
existed) — see [Decisions.md](Decisions.md#spaced-repetition--maintenance).

### Tempo convergence simulation (Pass 62)

`simulateTempoConvergence(chunkLadderState, ladderConfig, startDate)`
(`lib/ladder.js`) answers a question nothing before this pass could: "at
the current pace, roughly how far away is this chunk's tempo goal?" It
forward-projects a chunk's own current ladder card by calling
`computeLadderAdvance` — the real function, not a re-derivation of its
math — repeatedly, feeding it a synthetic `{ result: "pass", effectiveness:
"good" }` outcome each time (a neutral, best-case assumption: "always
passes," but not the extra-optimistic "high" effectiveness on top of that),
summing the calendar days each simulated `nextDueDate` consumes, until
either the chunk's practiceBPM crosses its tempo goal or a fixed iteration
cap is hit.

**The tempo goal is `tempoAchievedThreshold` × `targetBPM`** (Pass 60's
"tempo maintenance mode" bar — see above), not `targetBPM` outright.
Crossing that threshold is what already flips a chunk's own step size down
to the tiny, pinned `maintenanceK` rate (`isInTempoMaintenance`), so
demanding a literal 100%-of-target finish line here would mean simulating
past the point this module's own math already treats the chunk as "there."

**`MAX_SIMULATION_STEPS` (500) guarantees termination.** Under the current
tempo-ratchet math a pass's step size floors at 1 BPM whenever there's a
real gap left to close (`tempoRatchetStepSize`'s own `Math.max(1, ...)`),
so in practice this loop already terminates well under the cap for
realistic BPM ranges. But the cap isn't decorative: `ladderConfig.
tempoRatchet.kCapBpm` is per-piece stored config (`LadderConfigEditor` has
never exposed it, but a hand-edited backup import could set it), and a
`kCapBpm` of exactly `0` collapses that floor's outer
`Math.min` to `0` — every simulated step then moves `practiceBPM` by
exactly zero, forever, with nothing left in the formula to break the tie.
A chunk in that state genuinely cannot converge; the cap is what stops the
loop from hanging rather than reporting that honestly. Hitting the cap
without converging (`converged: false`) is treated as automatically
exceeding the warning bar — strictly worse than any finite projection, not
a separate case the caller has to reason about.

**The warning bar itself is a fixed 90 days (`TEMPO_CONVERGENCE_WARNING_
DAYS`)** — three calendar months, hand-picked the same way every other
tunable constant in this file is (see `docs/Research.md`). Deliberately
**not** compared against `piece.targetDate`, `daysToLearn`, or
`scheduleMode` at all — `simulateTempoConvergence` doesn't take a `piece`
argument and never reads any piece-level scheduling field, so the same
chunk ladder state produces byte-identical output whether the surrounding
piece is `scheduleMode: "days"` or `"minutes"` (verified directly in
`test/ladder.test.mjs`). This is a statement about the chunk's own pace in
isolation, not about whether it fits inside any particular plan.

**Live-derived, not persisted** — same pattern `hasClimbingTempo`
(Pass 30) and `isPieceLearned` (Pass 39) already use: no "warned" flag is
ever written to `progress[id]`. `PieceMapTab`'s chunk-detail modal
(`tempoWarning`) recomputes it fresh on every render from whatever's
currently in `piece.progress[id]`/`piece.ladderConfig`, using
`todayISODate()` as the simulation's start date — so logging a real
session that meaningfully changes the chunk's trajectory updates or clears
the warning on the very next render, no reload needed (confirmed live:
a chunk starting at practiceBPM 20/target 200 in Holding read "266+ days
away"; logging one more real full-pass session dropped it to "252+ days
away" immediately, with no page reload in between).

`tempoConvergenceExceedsWarning(simulation)` is the small helper the
caller actually branches display on — `false` when `!simulation.
applicable` (no `targetBPM` to aim for, or no `practiceBPM` yet because the
chunk has never been practiced — nothing to project forward from either
way), `true` unconditionally when the cap was hit without converging, and
otherwise `simulation.days > TEMPO_CONVERGENCE_WARNING_DAYS`.

Surfaced in `PieceMapTab`'s chunk-detail modal, alongside Stage/Next review
(the same `detail-stats` block Pass 15 introduced) — a "Tempo goal" row
that only renders at all when the warning condition is true, styled with
the same `--brick` warning color `needsRelearning`'s hint already uses.

### Starting, suggested, and demonstrated tempo

There are three distinct tempo concepts feeding `practiceBPM`, not one —
an earlier version of this section conflated them into a single
system-computed "starting tempo" that got written straight into
`practiceBPM`, which is exactly the mistake this section now documents how
to avoid:

1. **Suggested starting tempo** — `getSuggestedStartingBPM(piece, chunk)`
   (`lib/confidence.js`). A pure system recommendation from the chunk's
   effective target BPM (`getDefaultTargetBPM`/`entry.targetBPM`) and
   `difficultyLabel` alone. **Guidance only** — surfaced to the learner
   (see below) but never written into `piece.progress` by anything.
   - Formula: `suggested = base_d * (target / 100) ^ k_d`, a per-difficulty
     diminishing-returns curve — `{ easy: {base: 75, k: 0.27}, medium:
     {base: 60, k: 0.18}, hard: {base: 45, k: 0.12} }`. Replaces an
     earlier flat-fraction formula (75%/65%/55% of target, at *every*
     target) that scaled linearly and got unreasonable at high targets —
     a 240 BPM "easy" chunk doesn't belong starting near 180. The
     power-law shape keeps the suggestion growing far slower than target
     as target increases (sub-linear, `k < 1`), while still landing on a
     round, sensible number right at a 100 BPM target where `k` has no
     effect (`base` itself). Hand-fit against four product-supplied
     calibration points, not derived from a study — same status as every
     other tunable constant in this codebase (see
     [Research.md](Research.md)):
     | target BPM | easy | medium | hard |
     |---|---|---|---|
     | 100 | 75 | 60 | 45 |
     | 140 | ~80–85 | ~60–70 | ~45–50 |
     | 180 | ~85–90 | ~65–70 | ~45–50 |
     | 240 | ~90–100 | ~65–75 | ~45–55 |

     This calibration only covers targets >= 100 BPM. Below a
     difficulty-dependent threshold (~70 BPM for easy, ~50 for medium —
     hard never crosses in practice since its `base` of 45 is already
     low), the curve's fixed `base` dominates `k`'s sub-linear falloff and
     the raw formula can equal or exceed target itself — found as a real
     bug (a 65 BPM easy-chunk target suggesting 67, i.e. "start faster
     than your goal tempo") once a piece with a target under 100 BPM was
     actually tried. `MIN_STARTING_TEMPO_BUFFER` (15) clamps the return
     value to `min(raw, target - 15)`, guaranteeing the suggestion always
     lands meaningfully under target regardless of how low target is. It
     only ever lowers the raw curve's output, never raises it, so the
     >=100 BPM calibration table above is unaffected (every value there
     already clears a 15 BPM gap on its own).
   - Modeled on, but distinct from, Revival's `tempoLadderStartFraction`
     idea (`computeTempoLadder`, `lib/revival.js`): that fraction paces a
     *return* to an already-learned piece; this one paces *first-time*
     ladder entry.
   - Surfaced in `ChecklistItem` as the "BPM achieved" field's placeholder
     only, gated on **first encounter** (no session ever logged for the
     chunk, i.e. `practiceBPM == null` and `entry.sessions` is empty) —
     every later session falls through to `practiceBPM` as the placeholder
     instead. A dedicated one-line note ("Suggested starting tempo: N
     BPM…") and the piece's own "Target tempo: N BPM" line used to sit
     next to the reps requirement on first encounter too, but both were
     removed: stated as prose right beside "Need N clean reps," they read
     as a tempo requirement on the very first attempt, when the actual
     requirement (`requirementText`, same first-encounter check) is
     explicitly reps-only — `classifySessionOutcome` treats a null
     `practiceBPM` as already-cleared, so no tempo is enforced yet either.
     The placeholder alone (ghost text in an empty input, not an assertion
     in prose) still nudges toward a sane starting point without reading
     as a rule.
   - As of Pass 11, `ChecklistItem` also resolves this value **unconditionally**
     (every render, not just first encounter) and threads it through
     `sessionInput.suggestedStartingBPM` on every `onLogSession` call — a
     second consumer beyond the first-encounter UI note above.
     `needsRelearning`'s rule 4 (below, and
     [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-short-structured-re-learning-pass-built))
     needs this value the moment a chunk gets flagged, which can happen
     long after its first encounter — `lib/ladder.js` has no `piece`/`chunk`
     access to compute it itself, so the caller resolves it unconditionally
     and passes it down, same pattern `targetBPM` already uses.
2. **User-selected starting tempo** — whatever the learner actually logs
   the first time they touch a chunk, whether or not it matches the
   suggestion. `handleLogSession` (`App.jsx`) seeds `practiceBPM` from
   this — `prevEntry.practiceBPM != null ? prevEntry.practiceBPM : bpm` —
   never from `getSuggestedStartingBPM` directly. This is the real
   baseline every later floor/step/goal calculation reads, until superseded
   by (3). `practiceBPM` values seeded before this three-concept split
   existed, under the earlier conflated behavior, are left as-is — not
   backfilled — for the same reason given below (rewriting lived practice
   history is worse than leaving an old placeholder value in place).
3. **Demonstrated tempo** — `computeDemonstratedTempoBaseline` (`lib/ladder.js`),
   wired into `computeLadderAdvance`'s `pass` and `soft-miss` branches. A
   session with **3 or more clean reps at a bpm above the chunk's current
   `practiceBPM`** replaces the baseline outright with the achieved bpm
   (capped at `targetBPM`, same cap the normal step uses), instead of the
   usual gap-proportional tempo-ratchet step ([Tempo
   ratchet](#tempo-ratchet-pass-59) above; the old flat `+2` before Pass 59).
   Applies on
   both `pass` and `soft-miss` outcomes (both log a real `cleanReps` count
   — a `soft-miss` can still genuinely demonstrate a higher tempo, e.g. a
   hard chunk needing 5 reps for a full pass but already showing 3 clean
   reps well above baseline) — never on `fail` (including a manual "needs
   more work" self-report or a repeat-soft-miss auto-fail), mirroring
   `classifySessionOutcome`'s own "manualFail always wins" precedent. The
   "3 perfect reps" threshold (`DEMONSTRATED_TEMPO_MIN_CLEAN_REPS`) is a
   fixed product-spec number, deliberately independent of
   `REQUIRED_REPS`'s per-difficulty pass threshold (3/4/5). **Confirmed with
   the user: "perfect rep" means "clean rep"** (`session.cleanReps`) — not a
   stricter, separate concept this codebase would need to introduce. See
   [Decisions.md](Decisions.md#spaced-repetition--maintenance).

All future goal calculations — the tempo floor a stage gates on
(`clearsStageFloor`), the next ratchet step, what `ChecklistItem` shows as
"Practice tempo" — read `practiceBPM` (concept 2, later superseded by
concept 3) and never concept 1. A suggestion the learner ignores has zero
effect on anything.

The first-4-passes tempo-gating exemption (Stabilizing has no tempo floor —
`ladderConfig.stabilizing.tempoFloorFraction: null`, `graduationPasses: 4`
— see the "Full pass" bullet above) predates this section and needed no
change here; it already means a chunk's first 4 graduating passes never
need to clear a tempo floor at all, regardless of which of the three tempo
concepts above set `practiceBPM`.

`handleLogSession` also appends sessions keyed by a precise `loggedAt`
timestamp rather than overwriting by plan-day — so logging the same chunk
twice in one day (e.g. an early touch, then a later re-attempt) produces
two distinct records instead of one silently replacing the other.

**Session undo (`handleUnlogSession`, `App.jsx`) fully reverses the ladder
— Pass 10, built.** Every session `handleLogSession` writes now also
carries a `session.ladderSnapshot`: the ladder fields
(`stage`/`consecutivePasses`/`consecutiveStabilizingFails`/`practiceBPM`/
`nextDueDate`/`tier1Done`, plus `needsRelearning` since Pass 11,
`currentBPM` since Pass 14, and `stabilizingEntryBPM`/`settlingEntryBPM`/
`holdingEntryBPM` since the Pass 26 follow-up — all four optional, so
older snapshots still restore rather than failing validation) exactly as
they stood *immediately before* that session — the same
snapshot-and-restore shape `flagSnapshot` already used for rough/lost
flags (below), just never extended to session logging until now.
`handleUnlogSession` restores that snapshot when undoing a session,
**but only when the session being undone is the chunk's most recent
session overall** (`lastIdx === sessions.length - 1` against the *entire*
`sessions` array, not just the sessions on the `day` being undone —
working ahead and then going back to undo an earlier day's session is
correctly treated as non-latest). Restoring a snapshot rewinds to a moment
in time, so undoing a non-latest session would silently erase every later
session's effects too — out of scope by design (see
[Decisions.md](Decisions.md#spaced-repetition--maintenance)); it falls
back to removing the record only, same as a session logged before this
field existed (no snapshot to restore from) or a snapshot missing one of
the original six required fields (defensive, warns rather than partially
restoring — the four optional fields above are deliberately not part of
that requirement).
`ChecklistItem`'s undo control recomputes this same
latest-session-plus-valid-snapshot check client-side and shows distinct
copy/tooltips *before* the click ("Undo most recent log" vs. "Remove most
recent log") — the control never claims to reverse more than it actually
will.

A full reversal also clears a rough/lost `flag`/`flagSnapshot` if one was
applied on top of the undone session, so a flag doesn't outlive the ladder
state it was based on — `flagSnapshot` itself is documented in
[Data-Model.md](Data-Model.md#the-piece-object) and
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging);
see [Decisions.md](Decisions.md#spaced-repetition--maintenance) for how
this is proven safe (reusing the existing "a real session log always
clears `flagSnapshot`" invariant, not a new check).

**Resolved:** a full undo now also reverts `currentBPM` (the "what was
last actually played" display field, distinct from the ladder's
`practiceBPM`) — found as a gap in review, then fixed the same session by
adding it to `ladderSnapshot` (see the optional fields listed above).
Before the fix, undoing a chunk's only session could leave
`computeAutoConfidence` reading a stale, nonzero `currentBPM` and
producing a nonzero confidence score for a chunk that otherwise looked
fully untouched (`stage: null`, no sessions). See
[Decisions.md](Decisions.md#spaced-repetition--maintenance).

`computeProgressTier(chunk, piece)` is a **separate, simpler** score from
confidence — see [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them)
for why the two shouldn't be conflated. **As of Pass 6**, it buckets a
chunk into `untouched / learned / comfortable / mastered` off the
chunk's spaced-repetition ladder `stage`
([Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-ladder-three-stages)):
`holding` → mastered, `settling` → comfortable, anything else with at
least one logged session (`stabilizing`, or `null` from real pre-ladder
history) → learned, no sessions at all → untouched. Superseded the
original most-recently-logged-session clean-rep-count bucketing
(≥10 → mastered, ≥5 → comfortable) — see
[Decisions.md](Decisions.md#spaced-repetition--maintenance) for why: a
chunk demoted by a rough/lost flag ([Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging))
now drops a tier here too, through the same `stage` write every other
consumer reads, rather than needing its own separate check. It drives
the Piece Overview tab's "Practice progress" bar and `PartSwitcher`'s
untouched-measure count for multi-movement works. **Defensive, not
silent**: a `stage` value outside the known set (`null`, `'stabilizing'`,
`'settling'`, `'holding'`) still falls through to "learned" rather than
crashing, but logs a `console.warn` first — found in self-review as a
silent-failure risk (a corrupted or future stage value would otherwise
misclassify with no trace).

## Time on a practice card (Pass 137)

Display only. Nothing here changes how days are planned or priced, and nothing reads a card's
logged time back into a schedule (the learned estimate is Pass 145's: [Your own pace](#your-own-pace-pass-145); using it in a plan is Pass 148's to settle).

**The price.** `plannedMinutesFor(chunk)` (`lib/plannedMinutes.js`) is the chunk's `effort` times
`EFFORT_TO_MIN`, rounded to a whole minute. It is the same conversion the schedule and the due-reviews
list already use: `computeTimeline`'s `minutesFor` sums `effort * EFFORT_TO_MIN` for a day and rounds the
SUM, and `maintenance.js` prices a due review on today's plan as `Math.round((effort || 1) * EFFORT_TO_MIN)`.
`test/plannedMinutes.test.mjs` pins all three together over a chunk, a transition and a combo, so a change to
one fails there until the others follow. A due review is the same chunk, so on today's plan it shows the same price.
On the updated plan (review model 2) a review is planned at 0.7 of that price, on the due list and on the review card
alike (`plannedMinutesFor(chunk, share)`; [A review's price](#a-reviews-price-on-the-updated-plan-the-review-price-pass)).

**Cards can differ from the day's header.** The card rounds one task, the header rounds a sum: three
2.5-minute tasks read "3 min" on their cards (9) and "8" on the header (7.5 rounded). Whole minutes were
chosen over decimals, knowingly.

**No price, no estimate.** A section run-through (`sr_<id>`) and a section-pair run-through (`st_<id>`)
are built by `computeSectionRunThroughs` with no `effort`, and `computeTimeline` never places them, so they
have no price today. `plannedMinutesFor` returns `null` for them and their cards show no estimate (they keep
their old "in m:ss" on the logged line). The whole-piece run-through card (the consolidation day) shows none
on a piece on today's plan: the schedule bills that day at the whole daily budget, a placeholder, not a price.
**Pass 142 prices it on the new review plan** ([rule 5](#review-model-v2-planned)); a piece on today's plan is unchanged.
Interleaved mode's, a focus spot's and the revival reassessment's cards have their own timers and are unchanged.

**The words.** Beside a practice card's timer: "planned about N min". After logging, one line: "N min planned,
M min spent", where M is the rounded total of the logged times of every attempt that day on that card ("under
1 min spent" below a minute; just "N min planned" when no time was logged). No colour and no word that judges
a longer or a shorter time; `test/plannedMinutes.test.mjs` fails on one.

**Timers.** All of them follow Pass 72: a running stretch remembers the wall-clock moment it began and the
seconds it already held, and every reading is recomputed from the clock (`elapsedSeconds`), rounded for the
display and floored for the value saved at a click, so a backgrounded tab that skips ticks is right when it
returns. Pass 137 added two: the whole-piece run-through (`ConsolidationPanel`, `DayChecklist.jsx`) and a
technique task (`TechniqueTaskCard.jsx`). A timer lives in its card, so leaving the card before the task is
finished loses it, as the practice cards' always have.

**Where the time is saved.**
- A whole-piece run-through: `progress["__consolidation__"].sessions[].durationSeconds`, beside `stopCount`, built
  by `buildRunThroughSession` and present only when a time exists (a session without one has exactly the shape it
  had before, nothing materialized). Totals (`sumPracticeSeconds`, `sumPracticeSecondsSince`) add every entry's
  `durationSeconds`, so a run-through's time joins "time practiced" and the week's total from now on; earlier
  run-throughs have none, so nothing already shown changes. Revival's stop-count trigger and the Cold-Start
  check read `stopCount` and are unaffected.
- A technique task: `seconds` (whole seconds) on today's task, written by `completeTask` only for a real time.
  It is part of the task's `taskDone:<date>:<itemId>` merge part (`{ tempo, seconds?, undo? }`), so it travels with
  the completion that wins; `uncompleteTask` clears it with the tempo. `normalizeDayList` keeps it only on a done
  task and never materializes a null, so no existing library changes fingerprint. Today's list is replaced each
  day, so the seconds are kept for that day only. Technique stays out of every schedule path: nothing reads them.

## Your own pace (Pass 145)

**Display only.** A time estimate learned from the person's own timed sessions, shown on a practice card ("your pace: about 36 min" beside "planned
about 30 min") and in a "Your pace" panel on Progress. **Nothing that plans, schedules or judges reads it:** no schedule, behind-schedule count,
reschedule, minutes plan, ladder, confidence or revival (`test/pace.test.mjs` fails if `scheduling.js`, `maintenance.js`, `minutesPlan.js`, `ladder.js`,
`reviewForms.js`, `confidence.js`, `revival.js`, `storage.js`, `pieceMerge.js`, `accountSync.js` or `technique.js` imports `lib/pace.js`). Using it inside a
plan is Pass 148's question, opt-in, at create or Reschedule only. It is **derived** from the logged sessions on every change and never stored, so there
is nothing to sync, merge or back up; a deleted piece takes its share of the history with it. Everything is in `lib/pace.js`.

**What it measures**, for each base practice chunk (never a transition, a combo, a join or a section run-through, which have no pace):
- **Learning time:** the timed minutes up to and including its first Full pass.
- **Review time:** the timed minutes of each later practice day (review 1, 2, 3 ...; the sixth stands for every later one).
- **Size** is the chunk's `effort` (measures x average difficulty x repeat discount), the same number the schedule prices at `effort x EFFORT_TO_MIN` (2.5).

**Two logs of one chunk on one day (the owner's rule, 2026-12-05).** Attempts are added up until each Full pass: a Partial pass of 10 minutes then a Full
pass of 6 is ONE pass that took 16. A day with two or more Full passes takes the AVERAGE of them (Full 6 then Full 4 reads 5; Partial 10, Full 6, Full 4
reads (16 + 4) / 2 = 10). Attempts after the day's last Full pass are left out (Full 6 then Partial 4 reads 6: **a reading the owner has not ruled on**).
A day with no Full pass adds everything. Days before the first Full pass are added to the learning time. "Pass" means a Full pass (`outcome: "pass"`).

**Left out:** a skipped or unconfirmed (provisional) attempt; **anything from Interleaved practice** (a turn there is set by the rotation clock, not by how
long the chunk took): recognised by `provisional: false` (a confirmed one), or by `interleaved: true`, which `InterleavePanel` now sends and
`handleLogSession` writes on a logged turn only (an Interleaved Full pass logged BEFORE Pass 145 cannot be told from an ordinary one and counts); a join or a
combo (`form` other than "chunk": played over other measures); and any stretch where an attempt that counts has no timer time (a total with a hole in it
would read short, so the chunk's learning time is not used at all). One attempt is capped at 3 times the typical attempt of its difficulty, once there are
5 timed attempts of that difficulty to take a typical one from, so a forgotten timer cannot skew a figure.

**How much it is trusted.** By difficulty label (Workable, Challenging, Difficult), n = the chunks timed to a Full pass; **trust = n / (n + 10)** (0 chunks
0, 5 a third, 10 a half, 50 83%). Then:
- **rate used** (minutes per size point) = trust x (the median of learning minutes / size) + (1 - trust) x 2.5
- **share used** for review k = trust_k x (the median of review k minutes / learning minutes) + (1 - trust_k) x **0.7**, where trust_k counts the chunks
  that have reached review k. 0.7 is the owner's starting guess for how long a review takes against learning (2026-12-05; her first words were "1/2 to 1/3
  less"). Each review number learns its own share. **The schedule's own price for a review on the updated plan is a separate number, 0.7 of
  learning too (`REVIEW_PRICE_SHARE`, [A review's price](#a-reviews-price-on-the-updated-plan-the-review-price-pass)); this share is never applied to
  it and `lib/pace.js` does not read it.**

**The card.** Shown only before anything is logged on it today, only for a base practice chunk's own turn (not a join or a combo, not a historical card):
- a chunk that has **not passed yet:** `effort x rate used`, once 3 chunks of its difficulty have been timed (`PACE_MIN_CHUNKS`). A chunk started on an
  earlier day shows that same whole figure: there is deliberately **no "time left"** (the owner, 2026-12-07, because it is still an estimate that could change
  drastically);
- a chunk that **has passed:** its OWN learning time x the share used for the review it is on ("your pace: about 25 min"). One Full pass of its own is enough, so a
  wrongly rated chunk corrects itself the moment it has been learned once.
Whole minutes, never below 1. No colour and no wording that judges. A section run-through has no price and gets neither a planned time nor a pace line.

**Progress.** "Your pace" says, for each difficulty with timed chunks, how many were timed, learning against the plan's own time (`rate used / 2.5`, "about 1.05
times the planned time") and the first review's share. It rests on every piece's history, and says so.

**The timer reminder switch.** Settings' "Practice cards" panel has a per-device switch (`lib/cardPrefs.js`) for the Pass 138 timer note; off, `ChecklistItem`
passes no alert minutes. A section run-through never has one either way. Details of the panel: [User-Flows.md](User-Flows.md#23-your-own-pace-and-the-practice-cards-switches-pass-145).

## Review model v2 (planned)

> **Status: decided 2026-11-16. Built so far: Pass 138** (the switch `piece.reviewModel`, rule 3's
> real next-day touch, rule 9's timer alert and the "in a row" wording), **Pass 139** (rules 1 and 2:
> the pass table, strong passes, the half-credit function and the per-piece override), **Pass 140**
> (rules 6 to 8: review windows, placement on the lightest day, the protected third, the slip and worst-first
> order), **Pass 141** (rule 4: transitions and combos as review forms), **Pass 142** (rule 5: early
> whole-piece run-throughs, **without the credit this rule first described**: see rule 5) **and Pass 143** (the day count of a
> plan set by minutes per day: [Minutes plans on review model 2](#minutes-plans-on-review-model-2-pass-143)). This is
> the one place the rules are written out. The reasons, what was rejected and the simulation
> that checked them are in
> [Decisions.md](Decisions.md#review-model-overhaul-decided-2026-11-16); the hand-picked
> numbers are tracked in [Research.md](Research.md#review-model-v2-constants-planned). A
> build pass reads this section first, then re-checks the rule it builds against the real code.

The ladder above gives every chunk, transition and combo the same fixed gaps and the same
four passes in each stage, whatever the chunk's difficulty or the plan's length. Review model
v2 replaces that for a piece whose `piece.reviewModel` is `2` (a field Pass 138 adds;
`null` means today's model). **A piece already in progress keeps today's model until the
owner presses "Update this piece's review plan" in its Settings, and a new piece gets the new
model only when the owner says so (Pass 144 left it so: [Decisions.md](Decisions.md#review-model-pass-144-build-2026-11-23)).** Three things apply to every piece whichever
model it is on, because they only change what a card shows or says: the time estimate and timers
on cards (Pass 137), "Need N clean reps in a row", and the timer alert (rule 9).

Names used below are the screen's own: a **Full pass**, **Partial pass** and **Needs rework**
are the outcomes the code calls `pass`, `soft-miss` and `fail` (`SESSION_OUTCOME_META`,
`lib/constants.js`); **Workable, Challenging and Difficult** are the labels for `easy`,
`medium` and `hard`.

1. **Passes needed to leave Stabilizing and Settling.** The count is the same for each of the
   two stages, and depends on the chunk's difficulty and the plan's length (`daysToLearn`):

   | Plan length | Workable | Challenging | Difficult |
   |---|---|---|---|
   | up to 30 days | 1 | 2 | 3 |
   | over 30 up to 60 days | 2 | 3 | 3 |
   | over 60 up to 90 days | 3 | 4 | 4 |
   | over 90 days | 3 | 4 | 5 |

   The boundaries read as 30, 60 and 90 calendar days, each upper bound included (confirmed by
   the owner 2026-11-16). A plan set by minutes per day uses the last row. A chunk keeps the
   passes it has already earned if a reschedule changes the plan's length, and reads the new row
   from its next pass. Each piece can override the table: automatic by default, labelled with
   the plan length it follows, "set by you" on a changed number, and a "Reset to automatic".
2. **What counts as a pass.** A Full pass counts; a chunk's first learning session counts as
   its first pass; the clean reps must be in a row; a Full pass at 85% or more of the chunk's
   target tempo counts double (a "strong pass"); a Partial pass starts the count over; Needs
   rework steps the chunk back one stage. **A chunk never moves up on its first session, even
   where the table says 1, and only moves up on its own turn** (not on credit from a neighbour
   or from the next-day touch).

   **Built in Pass 139, for base practice chunks of a piece on `reviewModel` 2 (rules 1 and 2).**
   `PASS_TABLE_ROWS` (`lib/ladder.js`) is the table, `passTableRowIndex` picks the row (30, 60 and
   90 days with each upper bound included; a plan set by minutes per day, or a length that cannot
   be read, uses the last row) and `resolvePassesNeeded` gives the number for a stage: the owner's
   override for that cell, else the table, `null` for Holding. The same count applies to
   Stabilizing and to Settling. `computeLadderAdvance` takes a **fourth argument**, a context
   `{ passesNeeded, canPromote, maxCredit }` built by `ladderContextFor` (`lib/scheduling.js`) and
   passed by `App.jsx`'s `handleLogSession` and `handleConfirmProvisionalSession`; `null` (a piece on
   today's plan, a transition, a combo, a section run-through) leaves the function exactly as it was, which
   a recorded set of 160 cases from before the pass checks (`test/ladder-table.test.mjs`).
   - **A strong pass** (a Full pass whose logged tempo is at least `STRONG_PASS_FRACTION`, 0.85, of
     the chunk's target tempo; no target tempo, no strong pass) counts as two, in Stabilizing and
     Settling only. In Holding the count drives how far the next gap grows (rule 6, Pass 140), so doubling it
     there would stretch the gaps. A pass below the stage's tempo floor still
     counts for nothing. The count is no longer always whole: `consecutivePasses` can read
     `2.5` (after half credit), and `formatLadderStatus` shows it as "2.5/4 to Building" and never
     above what is needed.
   - **Own turn: a chunk moves up only on or after the day its next review is due** (the owner's
     rule, 2026-11-17; see [Decisions.md](Decisions.md#review-model-pass-139-build-2026-11-17)).
     `canPromote` is false for the chunk's **first logged session** (a skipped or still-provisional
     attempt is not one) and for **any session logged before the date in `nextDueDate`**: a repeat
     on the learning day, the next-day touch, a second attempt on the touch's day, or an early
     look the day after learning, even for a chunk that owes no touch. A session on or after that
     date can promote, however late (a late review is slack, never a failure), and a chunk with no
     `nextDueDate` (older data) is not held back. Passes are counted either way: a chunk that has
     enough passes but was held back keeps them and moves up at its first session on or after the
     due day, and its card reads "3/3". Because every logged pass sets the next review four (or
     seven) days from that session, an early extra session also moves the due day out, as it
     always has.
   - **The next-day touch** (rule 3: the first session on a later day of a chunk that owes one,
     logged before its return date) is capped at one pass (`maxCredit`), strong or not, so it
     "counts as one pass and cannot promote" as rule 3 says; the due-day rule is what stops it
     promoting. A skipped touch is dropped: the session on the return date is the chunk's own turn.
   - **A Partial pass** starts the count over (fractions too) and **Needs rework** steps back one
     stage, both unchanged.
   - **Half credit** is `addHalfPass` (`lib/ladder.js`): adds `HALF_PASS_CREDIT` (0.5) to a
     Stabilizing or Settling chunk's count and changes nothing else, never the stage. Pass 141's
     joins and combos call it (rule 4).
   - **A reschedule that changes the plan's length** rewrites nothing: the chunk keeps its count and
     reads the new row from its next pass.
   - **The owner's override** is `ladderConfig.overrides` (see
     [Data-Model.md](Data-Model.md#ladder-config-pieceladderconfig)): cell by cell
     (`passesNeeded[stage][difficulty]`) plus `holdingMaxDays`, absent until she changes something
     and absent again after "Reset to automatic". Settings' ladder editor shows the table, the plan
     length it follows and "set by you" on a changed cell; the two "Passes to graduate" boxes stay
     for the Review and Focus block cards (transitions and combos) of a piece on today's plan, which keep
     `graduationPasses`; on this model they are no longer tasks (rule 4, Pass 141). `holdingMaxDays` (`effectiveHoldingMaxDaysV2`, 30 by default) is the longest a Holding
     window may reach (rule 6, Pass 140).
   - **Shown on:** Piece Map's chunk detail, Daily Practice cards, Interleaved cards and the revival
     reassessment (`passesNeededForChunk`), and the tempo projection
     (`simulateTempoConvergence`'s optional fourth argument, `passesNeededByStageFor`).
3. **A next-day touch** for every Difficult chunk, and for any chunk whose learning session was
   not a Full pass. It counts as one pass and cannot move the chunk up by itself. (Today the
   design notes already promise a touch the day after introduction, but `computeTimeline`
   places it only for a chunk never logged, so it vanishes once the introduction is logged:
   [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#introduction-window-review-scheduling-tier-1--tier-2).)

   **Built in Pass 138, for a piece on `reviewModel` 2 and base practice chunks only.**
   `nextDayTouchState` (`lib/scheduling.js`) says whether a chunk owes a touch (a Difficult chunk, or
   one whose learning session, its first logged one, was a Partial pass or Needs rework; a session
   with no recorded outcome is not read as "not a Full pass"; a chunk flagged for re-learning owes
   none) and whether it has had one: `tier1Done`, or a logged session on a **later calendar day**
   than the learning session (a same-day re-attempt is not a touch). `tier1DoneAfterSession` sets
   `tier1Done` in the session handlers when the first session on a later day is logged (a skipped
   or still-provisional attempt does not). `computeTimeline` places the touch on **the day after
   the date the chunk was actually learned** (the planned day while it has never been logged, and
   only for a Difficult chunk then, the one case known before the first session), snapped forward
   off a rest day. Once done it stays on its own day, so its card and its Undo stay where the
   learner logged it. **A touch the learner skips is dropped quietly:** by then the chunk has a
   `nextDueDate`, so `withLiveReviewStatus` treats a past-day touch as a stale review, never as
   work owed, and the ordinary return takes over (a late review is slack). Where the ordinary return
   lands on the same day, one card covers both. Transitions and combos had today's Tier 1 rule
   until Pass 141; on a piece on this model they now have no task at all (rule 4). **Two limits to know:** the touch is an ordinary logged session as far as
   today's ladder goes (it advances `consecutivePasses` like any pass and cannot move a chunk up
   alone only because a stage needs more than two passes; **closed in Pass 139**: the touch is capped
   at one pass and cannot promote, see rule 2), and a touch that falls after a reschedule's `asOfDay` is
   not placed for a chunk already done (the chunk set the reschedule recomputes from leaves done
   chunks out).
4. **Transitions and combos stop being tasks of their own.** They have no ladder, no
   introduction day and no progress key. A chunk's review takes a **form** in rotation: the
   chunk itself, a join (a transition) with a neighbour, with the sides alternating, and, for
   Difficult chunks only, a combo. The order is chunk, join, combo for a Difficult chunk and
   chunk, join, chunk for the others. A join's first appearance is priced as a review, not as
   new material, and its neighbour must already be introduced. A Full pass on a join counts as
   **half a pass for each chunk it covers**; a Partial pass or a failed join gives no credit
   and demotes nothing, because one session cannot tell which chunk it was. Half credit never
   moves a chunk up (rule 2).

   **Built in Pass 141, for a piece on `reviewModel` 2 and base practice chunks only** (the owner's answers of
   2026-11-21 settled the two open credit questions below). `lib/reviewForms.js` is the one home:
   - **No task of their own.** `computeTimeline` gives a transition or combo no introduction day, so neither review
     loop places one; `computeRemainingConnectorIds` returns `[]`; `computeDueReviews` and `computeDueOnDate` list
     base chunks only; `isPlanActuallyComplete` reads base chunks only; Interleaved offers base chunks only; Piece
     Map's "Related chunks" lists base chunks only. **Progress a transition or combo already holds is kept as history**
     (nothing is deleted, and the Progress tab still lists it). A piece on today's plan is unchanged: the 14 recorded
     timelines of `test/review-windows.test.mjs` still match.
   - **The form is derived, never stored.** `nextReviewForm(chunk, chunkSet, progress)` replays the chunk's logged
     RETURNS (judged sessions carrying a `form`) through `rotationState`: the rotation is chunk, join, combo for a
     Difficult chunk and chunk, join, chunk for the others, and moves only with a Full pass. **A return that was not a
     Full pass is repeated as the plain chunk, and that repeat is a make-up, not a step** (a failed join still leaves the
     join to come). The sides of a join alternate, starting with the next chunk; a side with no neighbour, or whose
     neighbour has not been learned (anything logged, or a ladder stage), gives way to the other, and with neither the
     return is the chunk. A combo needs every neighbour it covers learned and the combo to exist. Neighbours are found by
     measure boundary, never by array position (Pass 89's lesson).
   - **A return is on or after the window's earliest day** (`isReturnDue`); the next-day touch sits before it and is
     always the plain chunk, with no form. The session a return logs carries `form` ("chunk", "join" or "combo"), and for
     a join or combo `partnerIds` and `partnerCredits` (what each neighbour was given). A session without a `form`
     (every session before this pass, learning sessions, touches, Interleaved) is never read as a return.
   - **Credit (`formCreditPlan`, answers of 2026-11-21: credit follows how much of a chunk was played).**
     *Join, Full pass:* the visiting chunk and its neighbour get half a pass each; the visiting chunk's clock restarts like
     any return, but a join is **never a chunk's own turn** (`canPromote` false, credit capped at 0.5), so nobody moves
     up; the neighbour's dates are untouched and it gets no session. *Join, Partial pass or Needs rework:* no ladder runs
     at all (nothing credited, nothing demoted, no date moved); the session is recorded. *Combo:* the whole chunk is
     played, so for the visiting chunk it is an ordinary session (it can move up, a Partial pass starts its count over,
     Needs rework steps it back); each neighbour, half played, gets half a pass on a Full pass and nothing otherwise.
     Half credit goes through `addHalfPass` and only reaches a neighbour in Stabilizing or Settling.
   - **Price.** A return is priced at its form's own measures (`nextReturnEffort`): the timeline's day totals and the
     placement's load, `computeDueReviews`' minutes, and the card's "planned about N min" and timer alert. A join's first
     appearance is a review, not new material (decided 2026-11-16).
   - **Undo** (`handleUnlogSession`) takes back what a join or combo gave its neighbours in the same action
     (`reversePartnerCredits`), and only for a neighbour that has logged nothing since: its count may since have been
     spent on a move up or reset, and rewinding it would undo work that is not this session's. **In the app a logged
     review's card turns into a read-only historical card once its next date moves on (Pass 90, unchanged), so the Undo
     box is not on it**; the function-level behavior is tested, the click is not reachable for any review today.
   - **Screens.** `ChecklistItem` takes a `returnForm` prop (from `DayChecklist`, or from the due list's items) and shows
     one line: "Today's review is a join: play mm. 23–26 ..." or "Today's review is a Focus block: ..."; Piece Map's chunk
     detail says "Next review: a join, mm. 23–26", "a Focus block" or "this chunk". Wording proposed, to be confirmed.
   - **Not done, on purpose.** Revival keeps its own plan (`computeRevivalPlan` still lists transitions for practice;
     it has no ladder); the days-mode figure in `ScheduleFields` used to count transitions and combos as items and is played forward since Pass 150
     ([What a plan set by a date asks a day](#what-a-plan-set-by-a-date-asks-a-day-pass-150)); the minutes-mode day count was Pass 143's and is built: [Minutes plans on review model 2](#minutes-plans-on-review-model-2-pass-143)); the Progress "Estimated vs. actual" panel
     still lists a join's old history, and a join's time is logged under the visiting chunk against that chunk's estimate
     (Pass 145 learns time by form).
5. **Whole-piece run-throughs start as soon as the last chunk is introduced** and repeat every
   3 practice days, with the plan's final-day run-through kept. **A run-through is NOT a review for
   any chunk** (the owner's decision, 2026-11-22, which overturns what this rule first said: "a clean
   one counts as one pass for every chunk past Stabilizing whose last visit was at least that stage's
   earliest gap ago, and restarts that chunk's window"). It gives no pass, restarts no window and
   changes no chunk's ladder, clean or not, and the rough and lost flags on the Piece Map work exactly
   as they always have. It is practice time on the schedule, a stop count, a time, and a number for how
   it felt.

   **Built in Pass 142, for a piece on `reviewModel` 2 only** (a piece on today's plan is checked
   byte-for-byte unchanged: the 14 recorded timelines of `test/review-windows.test.mjs`, and no day of
   it carries any new key). `lib/runThrough.js` is the one home:
   - **Which days.** `runThroughPlanDays`: the practice day AFTER the last chunk is introduced (the day
     after the last day any chunk is introduced, counting only practice days), then every
     `RUN_THROUGH_EVERY_PRACTICE_DAYS` (3) practice days; rest days do not count; one that would fall on
     the last practice day is dropped, because the final day's run-through comes right after it. Needs the
     plan to have a final day (five or more practice days, the existing rule). **It is not a new day type.**
     `computeTimeline` puts `runThroughMinutes` on an ordinary `learning` day, after every introduction and
     every other task and BEFORE the smoothing and the placement of windowed reviews, so both see its minutes
     as load. The run-through sits on top of that day's other reviews and does not replace them, and every
     reader that tells a learning day from a rest day or the final day keeps working; the final day is still
     the only `consolidation` day and still replaces the whole day.
   - **Not owed, never behind.** A run-through is not a task a chunk waits for: `classifyDayCompletion`,
     `classifyDayEmptyState` and the behind count read only `newChunkIds`, `specialChunkIds` and
     `reviewChunkIds`, so a day holding nothing but a run-through is "empty" and a skipped run-through is
     never behind (no punishment mechanics, ever).
   - **Price (`runThroughPrice`)**, in this order: two or more logged run-throughs with a time
     (`durationSeconds`, Pass 137): their **median**, as it is (each time was already played at its day's
     tempo; `medianLoggedRunSeconds`); else the piece's **"Typical run time at target tempo"**
     (`piece.typicalRunSeconds`, whole seconds) times target tempo over the tempo played now
     (`currentTempoFor`: the chunks' tempos, last logged tempo else the ladder's, weighted by measures, chunks
     with none left out; never faster than the target, so never less than the run time itself; with no
     target tempo or no chunk tempo yet, the run time as it is); else a **guess**,
     `RUN_THROUGH_GUESS_MIN_PER_100_MEASURES` (8) per 100 measures. The plan uses a whole number of minutes, at
     least 1, so a figure that moved by seconds with every logged session cannot move the day's other work.
     The card says "Planned: about N min at your current tempo", "about N min (a guess: set a typical run time
     in Settings)" or "about N min (the middle of your logged run-throughs)" (`runThroughPriceText`).
   - **The final day is priced the same way** (it used to bill the whole daily budget, `minutesPerDay`, a
     placeholder): its `minutes` is the run-through's price, on a piece on this model only.
   - **The field.** `piece.typicalRunSeconds` (number or `null`): minutes and seconds in `BasicsFields`
     beside the target tempo (so the wizard and Settings both have it), saved as one number of seconds, `null`
     when both boxes are 0. It is in `defaultPiece` (`null`) and `EDIT_FORM_FIELDS`, **never added by a load**
     (an old piece has no such key, so no fingerprint moves and nothing uploads again), and it is on the
     most-recent-change-wins list (`RECENCY_FIELDS`, the owner's pick, 2026-11-22: it is a single number, like
     the target tempo), with a label for Review's wording in `accountSync.js`.
   - **"How did that feel?"** A number from 1 to 10 (`isValidFeel`, whole numbers only), optional, on the
     run-through card of a piece on the new plan, picked before pressing Log and saved on the logged session
     as `feel` only when one was picked (`buildRunThroughSession`; a session without one has exactly the shape
     it always had). The card shows the number from the **previous run-through that has one**
     (`previousFeel`: the latest earlier plan day, the latest attempt on it; an unrated run-through is skipped).
     **It is inconsequential and must stay so: nothing may read `feel` to decide anything** (the schedule,
     confidence, the ladder, reviews, revival, a price). `test/run-through.test.mjs` fails if it does. Undo
     removes it with the run-through, and there is nothing else to undo (no chunk was touched).
   - **Not done, on purpose.** A run time per section and any tempo scaling beyond the simple ratio; pricing a
     section run-through (`sr_<id>`; left to Pass 145's learned estimates); the minutes-per-day day count
     (built in Pass 143, which counts a run-through's minutes: [Minutes plans on review model 2](#minutes-plans-on-review-model-2-pass-143)); the "how did that feel?"
     number is not shown in Progress's history. **Every day list names the run-through** (a "Run-through, whole
     piece" chip on Daily Practice's card, Master Agenda, Week view and Timeline; "whole-piece run-through" in
     Overview's week list), and a day with only a run-through is never described as "Nothing scheduled".
   - **Revival's stop-count trigger skips early run-throughs.** An early run-through's session carries
     `early: true` (only when it is one, set by the card, `buildRunThroughSession`); `computeRevivalTriggers` ignores
     it. Many stops are normal for a piece that is not learned yet, and a run-through mid-plan says nothing about
     needing revival. The final day's run-through and any logged after the plan count as before, and a session saved
     before this has no mark and counts as before.
6. **Review timing is a window**: an earliest day and a latest day, each a percentage of the
   plan's length held between day limits (rounded to whole days). Plans set by minutes per day
   use the 90-day figures.

   | Stage | Earliest | Latest |
   |---|---|---|
   | Stabilizing | 4.5% of the plan, held to 2 to 3 days | 16%, held to 3 to 7 days |
   | Settling | 8%, held to 3 to 4 days | 28%, held to 6 to 12 days |
   | Holding | the window's lower end: the gap less 40%, where the first gap is 16% of the plan, held to 7 to 10 days | the window's upper end: the gap plus 40%, where each later gap is 30% longer than the one before |

   **Holding never goes past 30 days, for every plan length**, and the window never extends
   past that maximum: Holding is also what keeps a piece in shape after the plan ends, so it is
   not shortened for a short plan. What the rule gives, for reference (Holding as the first gap):

   | Plan | Stabilizing | Settling | Holding, first gap |
   |---|---|---|---|
   | 30 days | 2 to 5 | 3 to 8 | about 7 |
   | 45 days | 2 to 7 | 4 to 12 | about 7 |
   | 60 or 75 days | 3 to 7 | 4 to 12 | about 10 |
   | 90 days or more, and minutes plans | 3 to 7 | 4 to 12 | about 10 |

   **Built in Pass 140, for base practice chunks of a piece on `reviewModel` 2.** `reviewWindowDays`
   (`lib/ladder.js`; the shares are `WINDOW_SHARES`, `HOLDING_FIRST_GAP_*`, `HOLDING_GAP_GROWTH` 1.3 and
   `HOLDING_WINDOW_SPREAD` 0.4) gives the window in whole days for the stage a chunk ENDS a session in; the
   plan length is `reviewPlanDays` (`daysToLearn`, or 90 for a plan set by minutes per day or one whose length
   cannot be read). `computeLadderAdvance` writes it through a new field of the context
   `ladderContextFor` builds, `reviewWindow: { planDays, holdingMaxDays }`: **`nextDueDate` is the window's earliest
   day and the new per-chunk field `dueByDate` its latest** (`null` on the function's result for a window of one day).
   - **`dueByDate` is stored only when there is a window**: the key is absent otherwise (`withDueByDate`
     removes it, never writes `null`), so a piece on today's plan, a chunk saved before this pass and a chunk
     whose window is one day are byte-for-byte what they were. Read through `effectiveDueByDate`: absent, equal
     to or earlier than `nextDueDate` all mean "the same day", so a writer that moves `nextDueDate` and forgets
     the latest day (as `handleSetFlag` would have) cannot leave a stale window behind.
   - **The Holding gap grows with the passes in a row**, `consecutivePasses` after the session: 0 on the pass that
     promotes the chunk into Holding (the first gap), one more for each Full pass after it; a Partial pass
     starts the count over and so returns the gap to its first window, and Needs rework steps the chunk back a
     stage and uses that stage's window. The gap is capped at the Holding maximum and so is the window's upper
     end (`effectiveHoldingMaxDaysV2`, 30 unless the owner changed it).
   - **`effectiveness` ("low", "good", "high") no longer stretches or shrinks a gap** for these chunks (the
     old Holding interval multiplied it in). Transitions, combos and section run-throughs get no window and keep
     the old single date, the old interval and the old effectiveness multiplier (a transition or combo on this
     model has no schedule at all since Pass 141; a section run-through keeps the old rules).
   - **The flag for re-learning** (a second Needs rework in a row in Stabilizing) pins `nextDueDate` to the same
     day with no window, as before; a rough or lost flag set from Piece Map also clears `dueByDate`.
7. **Placement.** Each day takes the day's fixed work first (new material, next-day touches,
   run-throughs), then the reviews that have reached the end of their window, then pulls
   reviews forward from inside their window, most overdue first, until the day reaches the
   plan's average load. **At least a third of each day is protected** for new material and for
   chunks that have not yet had their third review; time not needed there goes back to
   reviews. A review the day's budget keeps deferring may slip past its latest day by up to 2
   extra intervals (twice the stage's normal gap). **A late review is slack, never a failure:**
   only the logged outcome touches the ladder
   ([Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#introduction-window-review-scheduling-tier-1--tier-2)).

   **Built in Pass 140, as a placement worked out in one pass over what is already known, not day by day.**
   The app places a chunk's NEXT review ahead of time (the ladder only ever knows the next one, and
   `computeTimeline` is rerun after every change), where the design simulation worked a day at a time. So
   `computeTimeline(piece, chunkSet, { asOfDay })` places each windowed review with `placeWindowedReviews`
   (`lib/scheduling.js`) after everything else is placed (introductions, touches, transitions, combos and the
   reviews that have no window), so each review sees the real load of the days in its window:
   - **It needs today.** A review inside its window goes on the lightest day from today on, so the
     timeline of a piece on model 2 takes `options.asOfDay` (today's plan day) and, left out, reads the clock
     (`elapsedDay`); a piece on today's plan never looks at it (a test pins that). `getEffectiveTimeline` passes it
     through and re-numbers it for a rescheduled remainder. `App.jsx` reruns the plan when the date changes.
   - **Order and choice.** A window whose latest day has passed ("closed") is placed on today first; then the
     nearest latest day first, ties worst first (rule 8). Each goes on the lightest day in its window (the load
     already placed there), never before its earliest day, **and a near tie goes to the earlier day**: the
     earliest day whose load is no more than `PLACEMENT_NEAR_TIE_SHARE` (2) average days' worth of minutes above
     the lightest day's. That is a widening of the card's "ties to the earlier day", made on the measurement
     (see below and [Decisions.md](Decisions.md#review-model-pass-140-build-2026-11-19)): 0 restores the rule
     exactly as worded. Rest days hold nothing; a
     window with no practice day inside it goes to the first one after it; a review with no day left in the
     plan is not placed (the live due list covers it, as for any review past the plan's end).
   - **The target** is the plan's average daily minutes over the practice days still ahead, counting these
     reviews at their earliest day (the app's own reading of "the plan's average load": the same average the
     introduction smoothing uses). It is not the average of the full run, which the design simulation used,
     because a plan only knows each chunk's next review.
   - **The protected third.** A chunk with at least four logged sessions (its learning session and three
     reviews: `ESTABLISHED_AFTER_SESSIONS`) is "established". On a day where protected work is still waiting
     (new material, a touch, a join, or a chunk that has not had its third review, on or after that day), an
     established review may use only what the target leaves after the larger of a third of the target and the
     protected work already there; past the last such day it may use what the target leaves after the work
     already there (the held-back third goes back to reviews). A review that is not established is never held
     back. A day with no room is skipped; one with no room anywhere in the window is forced onto its latest day.
   - **The slip.** An established review that finds no room in its window may go past its latest day, by up to
     two of its stage's windows (`REVIEW_SLIP_INTERVALS`, in days: twice the window's latest gap), to the
     lightest day there with room; with none it is forced onto its latest day. A window already past is never
     slipped further: it goes on today.
   - **What it measured**, on the real code, 48 plans (4 piece lengths of 60 to 400 measures, 3 difficulty mixes, plan
     lengths of 30, 45, 75 and 120 days; 7 practice days a week; every task done and every pass a Full pass; reviews
     at the app's own price), against the same plans on today's rules: the variation of the daily load (the spread
     of the days' minutes over their mean) **0.41 against 0.47**; chunks in Holding at the plan's end **98% against
     51%**; the busiest week 1.51 times the average against 1.58; total time 1% more. By plan length, variation
     0.36, 0.38, 0.43, 0.47 against 0.43, 0.43, 0.48, 0.53 (30, 45, 75, 120 days), Holding 100%, 99%, 91%, 100%
     against 0%, 12%, 92%, 100%. `test/review-windows.test.mjs` runs it and holds the figures to the owner's bar
     (an average variation of 0.45 at most). The design simulation's figures (0.41 against 0.61) are NOT comparable:
     it left out the transitions and combos that still ride their own fixed gaps here, and the run-throughs and joins
     of Passes 141 and 142.
   - **Reviews of chunks learned before a reschedule** are not in the remainder's chunk set, so they reach the
     plan only through the live due list as before (and only from their latest day, "due"); see
     [Decisions.md](Decisions.md#review-model-pass-140-build-2026-11-19).
8. **Worst first.** Reviews on a day are ordered by last outcome (Needs rework, then Partial
   pass), then how far below target tempo, then earlier stage, then most overdue. Pass 149
   adds "ran long last time". A review that runs past its timer alert still counts toward
   moving up, for now.

   **Built in Pass 140** as `reviewPriorityParts` and `compareReviewPriority` (`lib/scheduling.js`): the last JUDGED
   session's outcome (a skipped or unconfirmed attempt is not read), then how far practice tempo is below the
   target (a share of it; nothing when either is unknown), then the earlier stage, then days past the earliest
   day, then measure order. They order the day's reviews in `computeTimeline` and the due list
   (`computeDueReviews`, for a piece on model 2; today's plan keeps "most overdue first").

   **The due list and the card.** `computeDueReviews` gives each windowed review `status`: **"available"** from its
   earliest day and **"due"** from its latest (`latestDate`; `daysOverdue` counts from the latest day). It lists
   both, because the maintenance view after the plan shows both, and `mergeLiveDueReviews` forces only the "due"
   ones onto today (an "available" one is left to the plan's placement, which may have put it on a later day in its
   window). On a card the line reads **"Ready to review"** inside the window, with "Due by Nov 24" only in a
   tooltip, and from the latest day reads as due ("due today", "was due 2 days ago"), counted from that day:
   never "overdue" or "late" in words (`ladderStatusFor`, `formatLadderStatus`'s `reviewWindow` argument).
   Daily Practice's past-plan list and Master Agenda say "ready to review" when nothing in them is due yet.
9. **The timer alert** on a card: it fires when the running timer reaches **the minutes the card
   was planned for, never sooner than 5 minutes** (the owner changed this on 2026-11-16, after
   Pass 138 was first built with fixed limits of 20 minutes on a chunk's first session, 15 on the
   next two and 10 from the fourth, which is what the design as first decided on 2026-11-16 had;
   she then added the 5 minute floor). Text only, shown once per session, with
   an "Add a focus spot" button. There is no lower-tempo button: the learner records a lower tempo
   on the card, as today.

   **Built in Pass 138, for every piece (either model).** The planned time is Pass 137's
   `plannedMinutesFor(chunk)` (`lib/plannedMinutes.js`, see
   [Time on a practice card](#time-on-a-practice-card-pass-137): the chunk's effort times
   `EFFORT_TO_MIN`, rounded, the number the card shows as "planned about N min"; on the updated
   plan a live review card is 0.7 of that, as the plan and the due list price it,
   [A review's price](#a-reviews-price-on-the-updated-plan-the-review-price-pass)). Pass 138 added `timerAlertMinutes`
   (`lib/scheduling.js`: that planned time held to at least `TIMER_ALERT_FLOOR_MINUTES`, 5; the
   floor is on the alert only, so the card keeps showing the plan's own price) and
   `timerAlertMessage` (`lib/ladder.js`), used by `ChecklistItem.jsx`: a
   Difficult 4-measure chunk plans 30 minutes and a Workable one 10, so the alert comes at those
   times. On today's plan a review card alerts at the same time as the new chunk; on the updated
   plan it alerts at 0.7 of it (21 and 7 minutes for those two), and a chunk planned at 3 minutes
   alerts at 5. A card the plan puts no price on (a
   section run-through carries no `effort`, and `plannedMinutesFor` returns `null` for it) never
   alerts. **Pass 142 priced the whole-piece run-through** (rule 5) and left a section run-through's price to
   Pass 145's learned estimates.
   The alert shows when the running timer reaches that time, stays until dismissed or the
   session is logged, and does not return within that session. Typing minutes by hand does not
   trigger it, only the running timer. It is on Daily Practice cards only, not in Interleaved mode (one timer for the
   whole rotation). The "mark the exact spot" half and the "Add a focus spot" button show only
   where a focus spot can be added (focus spots on for the piece, and a base chunk); otherwise the
   alert ends at "try a slower tempo." The words are "You've been on this
   chunk for N minutes. If clean reps aren't coming, try a slower tempo, or mark the exact spot that's going wrong."
10. **The switch.** As above: `piece.reviewModel`, never set by a load, never part of the
    Settings form (so a Settings save cannot overwrite it), changed only by the Settings
    button and its way back ("Switch back to the earlier review plan"). Practice already
    logged is kept either way.

    **Built in Pass 138.** `isReviewModelV2(piece)` (`lib/scheduling.js`) is the one test
    (`reviewModel === 2`). The Wizard's `defaultPiece` writes `reviewModel: null`;
    `validateAndMigratePiece` adds nothing (a default written on every load would change every
    piece's fingerprint, so every piece would upload again); `mergeEditedPiece` takes it from the
    live piece (it is not in `EDIT_FORM_FIELDS`); Settings' "Review plan" panel on the landing page
    writes it through `updatePiece` (`handleSetReviewModel`, `App.jsx`) and asks in the page first.
    For the account merge it is an ordinary part, not on the most-recent-wins list, so two devices
    that disagree reach Review as one question, worded from the raw field name ("Review model",
    "2" and "not set") until a later pass gives it a label in `accountSync.js`'s field list.

**Not changed by these rules, as far as the decided design says:** how a single session is
judged (`classifySessionOutcome`: the card's wording changes, the classification does not,
Pass 138), the tempo ratchet, and Needs rework stepping a chunk back a stage. The design
says nothing about the other ladder mechanics (Holding's periodic harder check, the
Cold-Start rules), so each keeps working as documented above until a build pass says
otherwise. **One consequence:** transitions and combos lose their own progress (rule 4), so
every reader of them had to be checked and changed for a piece on model 2. **Pass 141 made these decisions**
(each reader of `chunkSet.all`, `transitions`, `combos`, `kind` and the connector ids was grepped):
`isPlanActuallyComplete` reads base chunks only; `computeRemainingConnectorIds` returns `[]`, so `estimateRescheduleFit`
and the reschedule marker's connector lists are empty for a model 2 piece (the connector list passed to
`estimateRescheduleFit` is unused with no remaining ids); `classifyDayCompletion`, `isDayFullySwept`,
`countBehindDays`, Master Agenda, Week view and the Timeline need no change (a day simply has no special tasks);
Piece Map's "Related chunks" drops joins and its chunk detail says what the next return will be; the Progress
"Estimated vs. actual" panel is left as it is (history is kept; a join's time counts under the visiting chunk);
Interleaved eligibility is base chunks only (`TodayTab`); the revival reassessment walk was already base chunks only
and revival's own plan is untouched; `history.js` keeps joins' old sessions as history; `maintenance.js` lists base
chunks only and prices by form; `ScheduleFields`' minutes-mode day count is Pass 143's (built), and its days-mode figure is played forward since Pass 150 (display only).

**What builds each rule** (the backlog's pass numbers; each pass applies only to a piece on
`reviewModel` 2 unless it says so): 137 shows a time estimate and a timer on every card
(display only); 138 (built) adds the switch, the real next-day touch, "in a row" wording and the
alert (rules 3 and 9, and rule 10's switch); 139 (built) the pass table, strong pass, half credit and
per-piece override (rules 1 and 2); 140 (built) the windows, placement, protected third, slip and worst-first
order (rules 6 to 8); 141 (built) joins as forms (rule 4); 142 early run-throughs (rule 5), with a
"typical run time at target tempo" piece field; 143 (built) the minutes-mode day count, played forward
([Minutes plans on review model 2](#minutes-plans-on-review-model-2-pass-143));
144 checks the whole model and decides, with the owner, the default for new pieces.

**Questions the decided rules leave open** (a build pass must settle each with the owner, and
the simulation in Decisions.md is then re-run with the answer):
- *Who gets credit on a join?* **Settled 2026-11-21 (the owner, "go with your picks"):** half a pass each, as the rule
  is written, and a join is never the visiting chunk's own turn. Re-measured in Pass 141 (Decisions.md, "Review model,
  Pass 141 build"): this costs Holding share (0.90 against 0.98 before the pass, 0.72 in the worst of the 48 plans); the
  alternative the simulation used (the visiting chunk gets a full pass) gives 0.965 and 0.80, and is one line in
  `formCreditPlan` if she changes her mind.
- *How is a combo return credited?* **Settled 2026-11-21:** an ordinary session for the visiting chunk (it can move up),
  half a pass for each neighbour on a Full pass.
- *The Holding maximum:* this section applies it to the window (never past 30 days), the
  stricter reading, matching Pass 140's wording. Pass 136's own text applied it to the gap. **Settled in Pass 140**
  (built that way).
- *Whether the protected third and the 2-extra-intervals slip hold up* in the real
  placement: **measured in Pass 140** on the real code (Decisions.md, "Review model, Pass 140 build"): the
  protected third costs about 0.03 of evenness (0.407 with it, 0.380 without) and the slip rarely acts. **Re-run in Pass 144** on the 48
  plans with joins as returns and run-throughs in: the third costs 0.011 (0.372 with it, 0.361 without) and 0.006 of Holding; evenness 0.374 against today's 0.466, Holding 0.908
  against 0.511 (worst plan 0.733); the join rule is why Holding is not higher ([Decisions.md](Decisions.md#review-model-pass-144-build-2026-11-23)).
- *A light second half.* All introductions finish by the plan's midpoint, so the back of a plan
  is light in the design simulation (0.65 of the first half, with a return priced at a third). **Measured in Pass 143 on the real
  code at the app's own price, for plans set by minutes per day: not light** (the second half is 1.05 to 1.20 times the first, nine
  seeded pieces). Spreading introductions later was not built and the evidence for it is gone for those plans; whether it matters for
  a plan set by days: **measured in Pass 144 on the 48 plans, not light there either** (the second half averages 1.25 times the first, 1.08 to 1.44), so spreading introductions later has no evidence behind it on either kind of plan.

## What's due — the live maintenance query

> **Changed in Pass 140 (built):** for a piece on
> [Review model v2](#review-model-v2-planned) a review has a window, not one due date: available
> from its earliest day, due by its latest, ordered worst first rather than most-overdue-first.
> The items carry `status` ("available" or "due") and `latestDate`, and `mergeLiveDueReviews` forces only
> the due ones onto today (rule 8 above). The query below is described as it works for a piece on today's
> plan, which is unchanged.

`computeDueReviews(piece, chunkSet, asOfDate)` (`lib/maintenance.js`,
Pass 8) is the query that finally *reads* the `nextDueDate` the ladder has
been writing since Pass 1. It walks `chunkSet.all`, keeps every chunk whose
`progress[id].nextDueDate` is on or before `asOfDate`, and returns them
sorted most-overdue-first (ties broken by measure order, so the list reads
front-to-back through the piece). Each item carries `chunkId`, `chunk`,
`dueDate`, `stage`, `daysOverdue` (0 on the day it comes due) and
`minutes` (the chunk's effort through `EFFORT_TO_MIN`, the same conversion
every other time estimate uses; `totalDueMinutes(items)` sums it).

**It is deliberately independent of `computeTimeline` and
`timeline.days[]`.** That's the whole point: `nextDueDate` is a real
calendar date, so this answers correctly for a piece whose plan ran out
weeks ago, which the bounded `days[]` array structurally cannot
([Timeline / scheduler](#timeline--scheduler) rule 4).

**Strictly "due as of `asOfDate`"** — a chunk due tomorrow does not appear
in *this* function's result, and Master Agenda's date picker does not turn
into an upcoming-due view (it only computes due items for the real
today). A genuine forward-looking window exists as a separate, narrower
sibling function — see below.

**`computeDueOnDate(piece, chunkSet, date)` (`lib/maintenance.js`)** answers
a different question: not "everything due as of `date`" (accumulating,
like the function above), but "what becomes newly due *on* `date`" — an
exact `progress[id].nextDueDate === date` match. Same shape per item minus
`daysOverdue` (meaningless for a day that hasn't arrived yet), same
suppression rules (paused/archived, revival, `needsRelearning`). Built for
`WeekView.jsx`'s maintenance-mode week (below) to show each of the next
few days' own contribution without re-showing the accumulated backlog
`computeDueReviews` already puts on today's cell — using `<=` instead of
`===` here would make a single overdue chunk appear in every future cell
forever, not just the day it's actually newly due. See
[Decisions.md](Decisions.md#open-questions) for why this was scoped out
originally (the massed-practice concern — showing "due Thursday" invites
practising it Wednesday) and the direct request that overrode it.

**`WeekView.jsx`'s maintenance-mode branch (`viewMode: "week"`, once
`isPlanActuallyComplete`)** renders a real 7-day window instead of the
single-day-only view it used to: today's cell reads the `dueItems` prop
(`computeDueReviews`, passed down from `TodayTab`, the real backlog +
anything due today), each of the 3 days after today calls
`computeDueOnDate` directly for that exact date, and the 3 days before
today stay `"—"` — a forward week doesn't imply a backward one, and
what was due then either got logged or is already folded into today's own
backlog.

**Suppression** — returns `[]`, never null, for:

- a **paused or archived** piece, consistent with pause/archive already
  meaning "off my daily plate" for schedule pressure generally; and
- a piece with an **active revival** — tested via `isInRevival(piece)`
  ([below](#isinrevival--one-definition-of-in-revival)), not by reading a
  `piece.revival` field directly — since revival is already "something's
  wrong, working through it" mode and routine maintenance shown alongside
  it would compete for attention with no clear priority.

Both call sites (`MasterAgendaTab`, `TodayTab`) use this one function
rather than each running its own query — Master Agenda just renders less of
the same result. See
[Decisions.md](Decisions.md#spaced-repetition--maintenance).

**Since Pass 66, both call sites run this query unconditionally — not just
once a piece has run out its whole bounded plan.** Before this, a review
whose `nextDueDate` had already passed while the piece was still
comfortably inside its active plan had no live surface at all: its
placement day (`computeTimeline`'s own once-per-piece scheduling — see
[Timeline / scheduler](#timeline--scheduler)) had already gone by, and the
query itself only ever ran once `dayNumber > timeline.days.length`
(`TodayTab`'s `pastPlan`, `MasterAgendaTab`'s equivalent check). Paging
day-nav back to that exact past day was the only way to see it, and there
was no way to log it from "today" at all.

`mergeLiveDueReviews(day, dueItems)` (`lib/maintenance.js`) is the merge
this now runs through: it folds `computeDueReviews`'s result into a plan
day's own `reviewChunkIds`, filtering out any chunk id already present —
a review due *exactly* today is already placed there by `computeTimeline`
itself, so without the filter it would render (and count) twice. Both
`TodayTab`'s day-view checklist and `MasterAgendaTab`'s per-piece review
chip row call it the same way, scoped to real "today" only (day-nav
browsing a past or future day, or Master Agenda's date picker on a
non-today date, shows that day's own plan as scheduled — live "as of
today" due-ness has no meaning for a day that isn't today). Also folds
each merged item's `minutes` into `day.minutes`/`totalTime` — safe because
`computeTimeline`'s `minutesFor` and `computeDueReviews` now price a
review identically (`chunk.effort * EFFORT_TO_MIN`, the same rate
introducing the chunk fresh uses). **This wasn't always true**: at first
`minutesFor` priced a review at a flat 3 minutes regardless of difficulty,
which disagreed with `computeDueReviews`'s difficulty-based estimate —
`mergeLiveDueReviews` originally left `minutes` deliberately unmerged for
exactly that reason, until a same-session follow-up brought the two rates
into agreement (see [Decisions.md](Decisions.md#spaced-repetition--maintenance)
and the `computeDaysNeededForMinutesPerDay` note above, which had the same
flat-rate assumption baked into its day-count math).

**`mergeLiveDueReviews` skips consolidation ("full run-through") days
entirely** (`if (day.type === "consolidation") return day;`), found in a
self-review after the merge above shipped: neither `TodayTab`'s
`ConsolidationPanel` nor `MasterAgendaTab`'s card renders `reviewChunkIds`
or `minutes` for that day type at all, so merging a transition/combo's
overdue live-due review in would have silently inflated `day.minutes` (and
Master Agenda's total-planned figure) with no line item anywhere
accounting for it — reproduced live, not theoretical. The item still
surfaces normally on any other day, or via the unrelated past-plan path.
See [Decisions.md](Decisions.md#spaced-repetition--maintenance).

The review's *original* placement day is untouched by this and keeps
reading "behind" via [`classifyDayCompletion`](#detecting-that-a-piece-has-run-past-its-plan)
exactly as before — that's accurate history (the review really did come
due on that day and wasn't logged), not the bug. Only "is there a live,
current way to see and act on this today" was missing, and that's what
Pass 66 closes.

### `isInterleaveEligible` — Interleaved mode's eligibility rule (Pass 29)

`isInterleaveEligible(entry)` (`lib/ladder.js`) is the one-line predicate
behind the Today tab's Interleaved mode
([Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29)):
`entry.stage === "settling" || entry.stage === "holding"`. It's a plain
per-chunk lookup against the same `ChunkProgress.stage` the ladder already
maintains, not new derived or persisted state.

**Since Pass 69, `TodayTab`'s `interleaveItems` applies this filter
piece-wide** — over `chunks` (`chunkSet.all`: every practice chunk,
transition, and combo in the piece) — rather than over whichever "today"
item list happened to be in scope (the old newChunkIds/specialChunkIds/
reviewChunkIds triple mid-plan, or `computeDueReviews`'s `dueItems` past
the plan). A chunk that graduated past Stabilizing on an earlier day is
immediately eligible to rotate against, whether or not anything about it
is scheduled for whichever day is currently being viewed. The mode also
now needs *two* qualifying chunks to unlock, not one
(`interleaveItems.length < 2`, not `=== 0`) — a single chunk can't
actually rotate against anything — and its rotation duration is graded by
the current chunk's own `difficultyLabel`
(`ROTATION_SECONDS_BY_DIFFICULTY` in `InterleavePanel.jsx`: 2/3/4 minutes
for easy/medium/hard, replacing the old flat 4 minutes for every chunk).
See [Decisions.md](Decisions.md#spaced-repetition--maintenance) for the
reasoning, the piece-wide scoping's likely (not separately confirmed)
side effect on an older flagged gap, and a real dependency-array bug
caught before shipping.

### `isInRevival` — one definition of "in revival"

`isInRevival(piece)` (`lib/revival.js`) is the **single source of truth**
for whether a piece is currently in revival, and returns a real boolean
(never a truthy object) for any input, including `null`.

`piece.revival` records an in-progress run two ways — the `active` boolean
and the `startedAt` timestamp — always set and cleared together by
`handleStartRevival` / `handleEndRevival` (`App.jsx`). Because both were
live, call sites had drifted into checking different ones: most of the UI
read `active`, while `computeDueReviews` and `TodayTab` read `startedAt`.
They could not disagree through any path the app itself takes, so this was
never a live bug — but the same rule was written down twice, in two
shapes, with nothing keeping them in step.

**Standardized on `active`**, because answering this yes/no question is
that field's entire job. `startedAt` has a real second one: it is the
cutoff `computeComboEscalations` uses to decide which logged sessions
belong to the current run, and that function still reads it directly — as
a timestamp, not as a flag. Each field now does only what it is for.

Every boolean revival gate routes through this function: `App.jsx`'s
`handleOpenRevival` (redirects to Daily Practice if a piece is already in
revival — there's no more nav item or `activeTab === "revival"` branch to
gate either one, both retired by Pass 88), `OverviewTab`, `TodayTab`
(both its own ordinary-view suppression and the revival branch it
suppresses in favor of, since Pass 88), `MasterAgendaTab` (excluding
revival pieces from its other two subtabs, and including them in its
own), `SettingsTab` (gating the "Revival settings" panel), `computeDueReviews`
(`lib/maintenance.js`), `withLiveReviewStatus`/`eligiblePieceContext`/
`computeAbandonedPlanReminder` (`lib/scheduling.js`), `getRevivalTargetBPM`,
and `storage.js`'s `mergeImportedPiece`. Behaviour is unchanged at every one.
See [Decisions.md](Decisions.md#revival).

**Since Pass 78, `TodayTab` reads this function at the top level of its own
render, not just inside `DueReviewPanel`.** Before this pass, `TodayTab`'s
only `isInRevival` check was the suppression copy inside `DueReviewPanel`
(the past-the-plan due-reviews view) — every other view mode (Day, Week,
Interleaved, All Tasks) kept showing the piece's regular bounded plan even
while a revival, with its own separate plan, was actively running. The new
check sits after every Hook call in the component (same placement rule
[Single-section run-throughs](#single-section-run-throughs-a-repeating-gate-not-a-one-time-unlock)'s
Pass 68 `isRealToday` gate already follows, well above this section — a
literal early return before a Hook call would violate React's rules of
hooks) but before the `return` that branches on `viewMode`, so it
replaces the entire rest of the render with one redirect panel regardless
of which mode was last selected. See
[Decisions.md](Decisions.md#revival) for the redirect-vs-remove-from-nav
choice.

> **Known gap, not fixed:** `validateAndMigratePiece` restores
> `piece.revival` all-or-nothing (`piece.revival || {…defaults}`), so a
> *partial* revival object never has its missing sub-fields filled in —
> the same shape-gap `mergeLadderConfig` exists to fix for ladder settings.
> Unreachable through normal use (both fields always move together), but a
> hand-edited backup carrying only one of them would now resolve
> differently than before. Logged in
> [Decisions.md](Decisions.md#open-questions).

### Detecting that a piece has run past its plan

Both surfaces need to know "is this piece past its plan?" before they can
switch to the due list, and **`getCurrentDay` cannot answer it** — it
`clamp`s to `[1, totalDays]`, so a 10-day plan that started three months
ago still reports day 10.

`elapsedDay(piece)` (`lib/utils.js`) is the unclamped form: the same
day-1-is-`startDate` arithmetic, floored at 1 (so a future `startDate`
reads as "day 1, not started" rather than a negative day) but with no
upper bound. **`getCurrentDay` is now derived from it**
(`clamp(elapsedDay(piece), 1, totalDays)`) rather than repeating the date
arithmetic, so the clamped and unclamped forms cannot drift apart.

This clamp is also why Master Agenda's pre-Pass-8 `dayNumber >
timeline.days.length` guard **never fired for today**: a piece past its
plan silently re-rendered its last scheduled day, every day, indefinitely.
Fixing the detection fixed that too.

**`elapsedDay(piece) > timeline.days.length` alone is no longer "the plan
is over" (Pass 39).** Through Pass 38, both surfaces compared `elapsedDay`
against `timeline.days.length` directly and switched straight to the due
list the moment it tipped over — purely a calendar question, with no
regard for whether the plan's actual content had been touched. That
conflated two different things: a piece whose target date passed with real
work still outstanding isn't *done*, it's *behind* — and the old check
couldn't tell the two apart. See
[Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented)
for the definition this now implements, and
[Decisions.md](Decisions.md#scheduling) for the days-vs-minutes asymmetry
below.

`isPlanActuallyComplete(piece, chunkSet, timeline)` (`lib/scheduling.js`)
is the replacement — the one function both `TodayTab`'s `pastPlan` and
`MasterAgendaTab`'s per-piece day-lookup now call, so the definition can't
drift between the two surfaces the way two independent inline checks
eventually would have. Gated on `elapsedDay(piece) > timeline.days.length`
first (still necessary — the calendar has to have actually elapsed before
"is it finished" is even a meaningful question), then splits by
`scheduleMode`:

- **`"days"`** — the deadline was a deliberate choice, so running past it
  doesn't excuse unfinished work. Every item `computeTimeline` actually
  scheduled — `chunkSet.all`: practice chunks, transitions, and combos —
  must have at least one logged session (`doneDays.length > 0`). Section
  run-throughs and the synthetic `"__consolidation__"` entry are **not**
  included — `generateAllChunks` never puts either one in `all` to begin
  with (see [Chunking](#chunking) and
  [Section run-throughs](#section-run-throughs) above), so this reads as
  "not part of what a plan-completeness check evaluates" by the same
  structural fact that already excludes them from Tier 1/Tier 2 review
  placement. **Flagged, not fully resolved:** whether a piece should also
  require the final "Full run-through" consolidation day to be logged
  before counting as complete was left an open product question rather
  than guessed at — see [Decisions.md](Decisions.md#scheduling).
- **`"minutes"`** — there was never a deadline to run past in the first
  place, so "finished" is Stage 3's real definition instead:
  `isPieceLearned(piece, chunkSet)` (`lib/ladder.js`) — every practice
  chunk's ladder card at Holding. `isPieceLearned` reads only
  `chunkSet.practiceChunks`, matching Stage 3's definition as stated in
  Repertoire-Lifecycle.md (transitions/combos ride the same ladder
  mechanics but were never part of what "learned" means).

**`computeMinutesModeAutoExtend(piece, chunkSet, timeline)`
(`lib/scheduling.js`)** is what keeps a `"minutes"`-mode piece from ever
needing the days-mode reschedule prompt in the first place: once
`elapsedDay(piece) > timeline.days.length` and `isPieceLearned` is still
false, it returns a `{ daysToLearn, rescheduleMarker }` patch that grows
the plan by `elapsedDay(piece) + 14` days (14 is arbitrary runway, matching
Holding's own default `startIntervalDays` rather than being a bare
number — sized off `elapsedDay`, not the old `daysToLearn`, so a piece left
unopened far longer than one step still catches up in a single extension).
`App.jsx` applies this from a `useEffect` scoped to the active piece,
mirroring `handleReschedule`'s own minutes-mode branch but self-triggered
instead of button-triggered — see [Decisions.md](Decisions.md#scheduling).

This reuses `reconcileMinutesPerDaySchedule`'s existing
`rescheduleMarker`-gated floor (above) to make the extension stick across
reload, with one deliberate difference from how `handleReschedule` itself
builds a marker: **the marker's `asOfDay` is pinned to the *new* final day,
not the current one.** By the time this auto-extend fires at all,
`computeTimeline`'s own halfPoint rule has normally long since finished
introducing every chunk, so `remainingChunkIds` (chunks with zero sessions)
is typically empty — and `getEffectiveTimeline` gives a chunk no presence
at all in a re-packed sub-plan unless it's named in `remainingChunkOrder`.
Anchoring `asOfDay` at the *old* final day with an empty
`remainingChunkOrder` would blank Tier 1/2 review placement for the entire
newly-extended region; anchoring it at the *new* final day instead means
only that single trailing day goes unplaced, and everything else keeps the
full, real placement `computeTimeline` produces against the larger
`daysToLearn`. Verified live in the browser, not just reasoned about: a
seeded minutes-mode piece with every chunk touched but still in
Settling/Stabilizing correctly kept showing real, due Tier 2 reviews deep
into the auto-extended region rather than an empty day.

**All day counting goes through `daysBetweenInclusive`** — `elapsedDay`
calls it rather than doing its own arithmetic. This is load-bearing, not
tidiness. It previously floored the millisecond gap between two *local*
midnights, which undercounts by a day across a DST boundary (a
spring-forward day is 23 hours, so `n × 24 − 1` floors to `n − 1`) and
stayed wrong for the whole ~8 months between transitions.

That mattered because `computeTimeline` converts `nextDueDate` to a plan
day with `daysBetweenInclusive` (`Math.round`) — so the app ran **two
different day-numbering conventions at once**, disagreeing by one for any
piece started before the spring transition. Because both numbers advance
together each day, a review genuinely due today was placed permanently one
day ahead and never arrived: the app showed "Day 191 of 250 — Nothing
scheduled" while the review due that day sat on day 192. One shared
counting function is what keeps "what day is it" and "what day is this
date" in agreement.

> **Stored day numbers were not migrated.** `doneDays` and `sessions[].day`
> were recorded under the old counting and now sit one behind for affected
> pieces. `computeScheduleStatus` tests `doneDays.length > 0` rather than
> day equality, so behind-schedule detection is unaffected;
> `computeAutoConfidence`'s recency term reads one day staler (negligible).
> The one visible artifact is a session logged *today, before the fix
> landed* losing its checkmark. See
> [Decisions.md](Decisions.md#spaced-repetition--maintenance).

## Practice history labels

`computePracticeHistory(piece, chunks, limit = 10)` (`lib/history.js`,
**Pass 20**) builds ProgressTab's "Recent practice history": it groups every
`doneDays` entry across `piece.progress` by day, sorts newest-first, keeps
the most recent `limit` days, and returns
`[{ day, label, unresolvedCount }]`.

This lives in `lib/` rather than in the component because it absorbs a real
mismatch, not just formatting. **`piece.progress` is persisted and keyed by
chunk id; the chunk set is re-derived on every render. The two can
disagree**, and a logged id can fail to resolve for two quite different
reasons. Each id is resolved in this order:

1. **`__consolidation__`** — the synthetic whole-piece run-through key
   (`handleLogRunThrough`, `App.jsx`), never a real chunk. Labelled "Full
   run-through", with "(stopped Nx)" when that day's most recent session
   carries a `stopCount`. A `stopCount` of **0** is shown, not treated as
   absent — a clean run-through is the best outcome and must not read the
   same as one that was never counted.
2. **A live chunk id** — labelled with its measure range via `formatRange`.
3. **A section run-through (`sr_<sectionId>`)** — resolved off
   `piece.sections`, *not* the chunk set. These are valid, current items,
   but `computeSectionRunThroughs` derives them fresh from live progress and
   they are deliberately **not** part of `generateAllChunks`'s `all` array
   (see [Section run-throughs](#section-run-throughs)), so they are *never*
   in `chunks` on any piece. Labelled `Play through: <section> (mm. a–b)`,
   using the same `start`-sorted ordering `computeSectionRunThroughs` uses,
   so positional names ("Section 2") match what Daily Practice showed when
   the session was logged.
4. **Anything else** — genuinely stale. Editing a piece's measures,
   sections, or difficulty regenerates chunk ids, so sessions logged before
   that edit point at divisions that no longer exist. A deleted section
   lands here too, via its now-unresolvable `sr_` id.

Stale entries **keep their day** — the practice really happened — but are
never given an invented measure range. They are counted and collapsed into
one trailing note ("N passages from an earlier version of this plan")
rather than repeated per id, which would swamp the row on a heavily-edited
piece. `unresolvedCount` is returned alongside the label so callers and
tests can reason about how many entries couldn't be named without parsing
the copy back out. Deliberately **no `console.warn`** for either
unresolvable case: unlike the malformed ladder snapshots in `App.jsx`, both
are expected states, not a sign anything went wrong.

> **This is the corrected behavior, not the original.** Before Pass 20 the
> logic was inline in `ProgressTab` and did `chunkById[id].start` with no
> guard — which threw on the undefined and crashed the **entire Progress
> tab**, every panel, not just the history row. Case 3 above is not an edge
> case: any piece with a logged section run-through hit it. See
> [Decisions.md](Decisions.md#ux).

### Actual vs. planned progress

`computeIntroductionProgress(piece, practiceChunks, timeline, currentDay)`
(`lib/history.js`) feeds Progress's "Actual vs. planned progress" chart.
For each plan day it returns `{ dayNumber, planned, actual }`, both
cumulative counts of practice chunks:

- **planned** — how many distinct chunks the timeline has put in
  `newChunkIds` by that day. **Each chunk counts once, on the first day it
  appears.** After a reschedule, `getEffectiveTimeline` keeps the days
  before the marker from the old plan and places every still-untouched
  chunk again on a later day, so the same chunk can sit in `newChunkIds`
  twice. A plain running sum of `newChunkIds.length` (the original inline
  version) counted it twice, which let "planned" exceed the piece's chunk
  count. Counting first appearance means a reschedule never erases how far
  behind the original plan the learner fell.
- **actual** — how many chunks have their first `doneDays` entry on or
  before that day. `null` after `currentDay`, so the chart doesn't draw
  "actual" bars on days that haven't happened.

`scaleMax` is the larger of the plan's final planned count and the number
of chunks ever started, so a full-height bar means "every chunk". The chart
shows days 1 through `max(currentDay + 3, 14)`, one column per day; its
columns shrink to fit the card (`.progress-chart.by-day`), and every column
reserves the same label height so all bars share one baseline.

### Historical cards on Daily Practice

Added on direct request: a day's own `newChunkIds`/`specialChunkIds`/
`reviewChunkIds` are `computeTimeline`'s *live* projection, recomputed fresh
on every render — not a permanent record of what that day originally
showed. A transition or combo Pass 90's daily-workload smoothing relocates,
or a review whose `nextDueDate` has since advanced past this specific
occurrence, simply stops appearing on the day it actually happened, on the
very next render — even though `piece.progress[id].doneDays`/`sessions[]`
never lost the record. Browsing back to that day in Daily Practice (single
day or "All Tasks") used to show nothing there at all.

`findHistoricalItemsForDay(piece, chunks, timeline, day)` (`lib/history.js`)
closes this gap for `DayChecklist.jsx`: for the day being viewed, it finds
every id with `doneDays` including that day which ISN'T already part of
that day's own live arrays, resolves it against the current chunk set, and
returns it with `findNextOccurrenceDay(timeline, id, day)` — the next day
(skipping the consolidation day, which lists every practice chunk
unconditionally and would otherwise trivially "match" everything) that id
appears anywhere in the live schedule, or `null` if it doesn't appear again
within this plan's own bounded view. Scoped to real chunk-set items only
(kind `"section"`/`"transition"`/`"combo"`) — the synthetic progress keys
(`__consolidation__`, `__cold_start__`, `sr_<sectionId>`) each already have
their own dedicated panel that doesn't fit a chunk-shaped card, and
`computePracticeHistory` above already covers them for its own text-summary
case.

`DayChecklist.jsx` renders each result as an ordinary `ChecklistItem`, with
a new `historical` prop that switches it to a read-only mode: the timer,
reps/BPM inputs, "Needs more work" checkbox, log/undo buttons, and note
editing are all hidden (acting on a day that isn't this item's current live
slot could produce confusing data — a fresh log entry dated to a day the
ladder no longer treats as due). **Same-session follow-up, on direct
request:** the requirement line ("Need N reps...") and the Spaced
Repetition status line are hidden too — both describe what's still needed
*going forward*, which isn't this card's question once the "Logged: ..."
line already states what actually happened — and the separate `Completed
here` tag was dropped outright, since a card's presence on a specific day
already implies that; the dashed card border alone now carries the
"historical" signal. What's left (measure range, difficulty, confidence,
the "Logged: ..." line — which correctly reports *that specific day's*
session, since `day` passed in is the historical day itself, not the
chunk's latest) is exactly the record of what happened, nothing about
what's next. A `Go to next scheduled practice (Day N) →` link (wired
through `TodayTab.jsx`'s `handleGoToDay`, the same drop-into-day-view
pattern `handleSelectWeekDay` already uses for Week view) answers that
separately, jumping straight to wherever the item actually lives now, or a
plain "not currently scheduled again" note when `findNextOccurrenceDay`
finds nothing.

**Scoped to Daily Practice only, for now, on direct request** — Timeline,
Week view, and Master Agenda don't render individual per-item cards today
(they show rolled-up measure-range badges per bucket instead), so giving
them the same treatment is a distinct, larger change, deliberately not
built here. `findHistoricalItemsForDay`/`findNextOccurrenceDay` are kept as
plain, general-purpose `lib/` functions (not reaching into `DayChecklist`'s
own state) specifically so a future pass extending this to those screens
doesn't need to redo the underlying lookup.

## Behind-schedule detection

`computeScheduleStatus(piece, practiceChunks, timeline, currentDay)`: a
chunk only counts as **missed** if its scheduled introduction day
(`timeline.introducedDay[chunkId]`) has already passed (`< currentDay`) and
it still has zero logged sessions. **This was a deliberate fix — an earlier
version compared cumulative planned-vs-actual counts, which incorrectly
flagged "behind schedule" on the very day something was completed, before
the day was even over. Do not reintroduce same-day cumulative comparison as
the trigger for the reschedule banner.**

If `piece.status` is anything other than `"active"` (i.e. `"paused"` or
`"archived"`), `missedCount` is forced to 0 regardless of how many
introduction days have passed — a paused/archived piece never shows the
"N days behind schedule" banner (a day-count since Pass 70, not the
earlier chunk-count) or the Master Agenda "N behind" badge.
`remainingChunkIds` is still computed either way, since `handleReschedule`
needs it once the piece goes active again. See
[Decisions.md](Decisions.md#lifecycle) and
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#pause--archive-built).

**`classifyDayCompletion(day, piece, currentDay)` (Pass 45)** is a sibling
function, not a replacement — a *per-day* completion status rather than a
piece-wide missed count. Returns `"future"` for `day.dayNumber >=
currentDay`; otherwise `"empty"` if the day's `newChunkIds` +
`specialChunkIds` + `reviewChunkIds` are all empty (nothing was ever
scheduled there — a rest day, or any other empty day); otherwise, for a
consolidation day specifically (`day.type === "consolidation"`), `"done"`
if `piece.progress["__consolidation__"].doneDays` includes
`day.dayNumber`, else `"behind"` — a consolidation day's `reviewChunkIds`
blankets every practice chunk regardless of ladder state (see
`computeTimeline` above), which is unrelated to what logging its
run-through (`handleLogRunThrough`, App.jsx) actually writes, so it's
judged by its own synthetic progress key instead of the per-chunk check
every other day type gets; for every other day type, `"done"` if every one
of those ids has `day.dayNumber` in its own `doneDays`, else `"behind"`.
Written standalone, off the same `timeline.days[]` shape
`computeScheduleStatus` reads, specifically so it wouldn't need
duplicating elsewhere — and it hasn't been: **since Pass 46**, the
Timeline tab's day-card grid reuses the exact same call for its own
gray/check treatment (a small muted check mark next to the day number
instead of Overview's strikethrough — a card grid reads differently than a
text list, even though the classification underneath is identical); **since
Pass 47**, Daily Practice's catch-up-button day search scans
`timeline.days` with this same function to find the earliest genuinely
`"behind"` day. Overview's "first week" list (grays a past day regardless
of `"done"` / `"behind"` / `"empty"`, strikes it through only when
`"done"`) was the original, and only, consumer through Pass 45.

**Later fix — a day is judged only on what's still *owed* on it.**
`classifyDayCompletion` now takes an optional fourth `chunkById` argument
and first drops every id `movedIdsForDay` says a reschedule already moved
(or that was done on a different day); a day whose ids were all moved
reads `"empty"`. Every "every one of those ids" above describes a piece
that was never rescheduled, where nothing is ever dropped. See
[Rescheduling](#half-done-half-moved-days-a-day-is-judged-only-on-whats-still-owed)
below.

**Since Pass 70**, `countBehindDays(piece, timeline, currentDay)` is a thin
pure sibling in the same file: it filters `timeline.days` down to entries
where `classifyDayCompletion(d, piece, currentDay) === "behind"` and
returns the count, reusing that function's per-day logic rather than
reimplementing it. This gives three display surfaces — `ScheduleBanner`,
`MasterAgendaTab`'s per-piece badge/footer text, and `OverviewTab`'s
first-week today-row note — a "N days behind" figure to show instead of
`computeScheduleStatus`'s `missedCount` ("N chunks behind"), since several
missed chunks can land on the same day and a day can also be incomplete
because of a transition/combo/review rather than any missed chunk
introduction at all. `countBehindDays` is a separate, independent
computation from `missedCount`, not derived from it — the two can and do
disagree (see the two same-session follow-ups below).

**Same-session follow-up, found in code review before commit:** the
Master Agenda card's footer text and its footer *color* briefly
disagreed — the text had switched to `behindDaysCount` above, but the
`var(--brick)`/`var(--ink-soft)` color conditional still checked the old
`missedCount`, so a piece could show "N days behind schedule" in plain,
non-alarming ink. Fixed by switching that color check to `behindDaysCount`
too — `MasterAgendaTab`'s `renderPieceCard` (badge, footer text, footer
color) is now driven by `behindDaysCount` alone; `missedCount` is no
longer read anywhere inside that function.

**Second same-session follow-up:** `shouldShowScheduleBanner` (below)
also switched from `missedCount` to `countBehindDays` — see that
function's own doc comment for why. The single-piece reschedule button
this banner renders already had a graceful, pre-existing answer for
"nothing to reschedule but real work is still open" (`handleReschedule`,
`App.jsx` — an explanatory `window.alert` instead of a silent no-op), so
this widening doesn't reach an unhandled state on that path.

**Third same-session follow-up, on direct request:** the bulk "Reschedule
all" mechanism was widened too, once the risk it was initially deferred
over got a real fix rather than staying unaddressed. `MasterAgendaTab`'s
`behindItems` filter (which pieces the "N pieces are behind schedule"
panel counts, and whether it renders at all) now also reads
`behindDaysCount` instead of `missedCount`. On its own that would have
reopened the exact dead end `shouldShowScheduleBanner`'s widening had to
route around: `planRescheduleForPieces` can only ever include a piece with
real untouched practice-chunk material (`remainingChunkIds.length > 0`) —
it has no way to "reschedule" a stuck transition/combo/review, since
those aren't manually-placed items a marker can relocate. Counting such a
piece in the panel without a matching fix at click-time would mean: the
panel says "1 piece is behind schedule," the only button offered is
"Reschedule all," and clicking it finds nothing reschedulable and quietly
does nothing at all — worse than the piece just not appearing, since now
it actively invites a click that goes nowhere.

The fix: a new `findStuckBehindPieces(pieces)` (`lib/scheduling.js`,
alongside `planRescheduleForPieces`) finds exactly the pieces
`planRescheduleForPieces` will never include — same eligibility gate
(active, not mid-revival, real timeline, plan not actually complete;
factored into a shared internal `eligiblePieceContext` helper so the two
functions can't drift apart on *that* question) — but where
`remainingChunkIds.length === 0` and `countBehindDays(...) > 0`. App.jsx's
`handleRescheduleAll` calls both: if `planRescheduleForPieces` finds
nothing at all but `findStuckBehindPieces` does, it shows an explanatory
`window.alert` naming those pieces and pointing at "View all" on Today's
Practice — mirroring `handleReschedule`'s existing single-piece message
for the identical situation. If `planRescheduleForPieces` finds some
pieces but not all of the ones the panel counted, the confirmation
dialog's message gets an extra paragraph naming the excluded pieces and
why, so the dialog's count never silently diverges from what the panel
promised. Either way, nothing that shows up in the panel can vanish from
the click-time flow without an explanation.
See [Decisions.md](Decisions.md#scheduling).

The `"exact day"` check is deliberately stricter than `computeScheduleStatus`'s
own "ever touched" test (`doneDays.length > 0`) — a chunk logged on some
*other* day still leaves the day being classified incomplete. `"empty"` is
its own state rather than folding into `"done"` (a day with nothing
scheduled trivially satisfies "every item is done" over zero items) —
kept separate specifically so a caller can gray an empty day out without
implying real work was completed there; see
[Decisions.md](Decisions.md#ux) for why this wasn't the original shape.

**Known gap, not fixed:** a consolidation day's `reviewChunkIds` lists
every practice chunk (so it can never land on the `"empty"` branch), but
logging that day's run-through (`handleLogRunThrough`, `App.jsx`) only
ever writes the synthetic `"__consolidation__"` progress entry, never each
individual chunk's own `doneDays`. A logged consolidation day therefore
still classifies as `"behind"` here unless those same chunks separately
happen to have a same-day regular practice session — on every surface that
calls this function, now including Timeline (Pass 46). See
[Decisions.md](Decisions.md#open-questions).

### The abandoned-plan reminder (Pass 83)

`computeAbandonedPlanReminder(piece, chunkSet, timeline)`
(`lib/scheduling.js`) is the still-mid-learning sibling to
[Revival auto-triggers](#revival-auto-triggers-pass-7-gated-on-plan-completion-since-pass-83)'
now-gated staleness reason: a piece with real practice history that's gone
quiet is either "finished and stale" (revival's question, requires
`planComplete`) or "unfinished and stale" (this function's question,
requires `!planComplete`) — never both, by construction.

Fires for a piece that is `active` (paused/archived pieces are excluded,
the same convention every schedule-related banner in the app already
follows), not currently `isInRevival`, has a real `piece.lastLoggedAt`
(deliberately no `piece.createdAt` fallback for a piece never touched at
all — that's a different situation than one that went quiet after real
practice, and `createdAt` is a raw timestamp number rather than the ISO
date string `daysBetweenInclusive` expects, so mixing the two in would
silently break the day math), and whose plan isn't actually complete
(`!isPlanActuallyComplete(piece, chunkSet, timeline)`, above). Once all of
that holds, it requires at least 14 days since `lastLoggedAt`, returning
`null` otherwise. **Since Pass 151** the 14 days are counted from the later of
`lastLoggedAt` and `piece.reminderResetAt` (the day of the last reschedule or
target-date change), so either of those clears the reminder until another 14
quiet days pass. `daysSinceLogged` and `milestoneDays` still count from the
last logged session.

Returns `{ daysSinceLogged, milestoneDays, targetDatePassed }`:

- `milestoneDays` is `Math.floor(daysSinceLogged / 7) * 7` — a flat weekly
  step (14, 21, 28, ...) off the real day count, not `daysSinceLogged`
  itself. Displaying the raw number would mean the reminder's copy changes
  every single day it's shown; the intent is a nudge that escalates
  weekly, holding steady in between.
- `targetDatePassed` is the same `elapsedDay(piece) > timeline.days.length`
  test `isPlanActuallyComplete` itself starts with, surfaced separately so
  a caller can tell "still has calendar time left but gone quiet" from
  "the calendar's run out too" without re-deriving it.

Surfaced as a new `OverviewTab.jsx` banner ("No practice logged for
'\<piece\>' in N days. Would you like to reschedule remaining practice
items, or pause this plan?") with Reschedule and Pause actions — Reschedule
reuses the existing `onReschedule` prop/dialog unchanged, Pause is a new
`onPausePiece` prop wired to the existing `handleSetPieceStatus("paused")`
handler in `App.jsx`. For the `targetDatePassed` case specifically,
`MasterAgendaTab.jsx` also gets an aggregate banner — built on that file's
own pre-existing `needsReschedule` per-piece flag (already computed inside
`agendaData`'s loop for "this piece's plan has fully elapsed with real
work left"), not a second independent derivation of the same fact. See
[Decisions.md](Decisions.md#scheduling) for why that banner is gated
independently of the pre-existing "N days behind schedule" banner instead
of merged into it (that is Master Agenda's aggregate banner).

**Since Pass 151, one piece never shows both on Overview.** When the behind
banner (`shouldShowScheduleBanner` with at least one behind day) is showing,
this reminder is not rendered; the behind banner itself says "Last practice
logged N days ago." (`daysSinceLastLogged`) and offers Reschedule and Pause
this plan, on Overview, Timeline and Daily Practice.

## What stays put when a setting changes (Pass 151)

The plan is never stored: it is worked out from the piece's current settings. So
before this pass, a new difficulty rating (or any Settings save) could rewrite
today's tasks and the days already past. The rule now: **today and earlier days
keep what they showed; a change applies from tomorrow.**

`applyPlanChange(before, after)` (`lib/scheduling.js`) is the one function every
change of a plan setting goes through: the Settings save, Daily Practice's
difficulty reassessment and the review-plan switch. It returns
`{ kind, piece }`:

| Kind | When | What happens |
| --- | --- | --- |
| `same` | the plan comes out identical (a rename) | nothing is written |
| `now` | nothing has been logged yet, or measures, chunk mode, chunk size or start date changed, or a change of pace gives a schedule that ends before tomorrow | the change applies at once and any kept days are dropped |
| `tomorrow` | otherwise | the days up to today are saved on the piece and everything after is planned again. With no day after today in the plan (the last day, or a date plan past its date), every day shown stays and nothing is re-planned |

For `tomorrow`:

- `piece.keptPlan = { throughDay, days, efforts, moved? }` holds the days as they were
  shown (`moved[day]` is what already read "Tasks rescheduled" on it, so later
  practice cannot turn that day back into one that reads behind), and `getEffectiveTimeline` lays them over whatever it computes.
  `efforts[day][chunkId]` keeps the old price **day by day**, so one day's figure
  never stands in for another's: a past day holds the prices of what it lists, and
  today holds every chunk's, because the live due list can put any of them on
  today's screen (read through `keptEffortFor`). A later change keeps the figures
  each day already had.
- **A kept day never lists a task the piece no longer has.** A focus block goes
  when its chunk stops being Difficult, and no screen can draw it, so it is left
  out of the shown day together with its minutes. It stays in `keptPlan`, so
  rating the chunk Difficult again brings it back. This is the one thing that does
  not stay, and the warning line says so.
- **The kept days never hide work.** If laying them over the plan would leave a
  chunk not yet practiced on no day at all, the two no longer belong together (the
  reschedule made beside them is gone), and the plan as worked out is shown.
- A minutes plan whose new rating would end it before tomorrow keeps the length it
  had.
- `piece.rescheduleMarker` is written at tomorrow. A change of pacing (target
  date, length, practice days, minutes per day, schedule mode; in a minutes plan
  only the person's own numbers count, since a new rating also moves the derived
  length) places missed work again, as a Settings save always did. Any other
  change sets `keepsPast: true`: missed work stays on its day and keeps reading
  behind, and later reviews are carried over from the full plan for everything
  that is not placed again (practiced chunks, joins, and whatever stays on today
  or a past day).
- **A settings change keeps the plan's shape.** For a `keepsPast` marker the
  remainder is laid on the week's rest days as the plan already had them
  (`restFlags`), not on a week restarted at tomorrow, and keeps the final
  run-through day however few practice days are left (`keepFinalDay`, as long as
  one learning day comes before it). Restarting the week moved rest days, dropped
  the carried-over reviews that landed on them, and with fewer than five practice
  days left removed the run-through. What can still leave the plan is a review of a
  chunk skipped before today, when the new rating moves all its reviews to days
  already gone; working the plan out afresh does the same. A change of pace and a
  reschedule lay the week out from their own first day, as they did before.
- `leftOnToday` on a marker names what the new schedule would have placed again
  but left on today's list. A day before today reads it as moved, the same as
  anything in the remainder.
- "On today's list" means what the screen shows (`movedIdsForDay` taken out). A
  task already moved to a later day is not on it, and counting it would take it
  off the plan: past the date, a new date followed by a second reschedule or a
  change of pace the same day did exactly that.
- A marker with `keepsPast` is not a reschedule: nothing reads "Tasks
  rescheduled" because of it.
- **Nothing is taken off today's saved list** (`movedIdsForDay`). A reschedule made
  on a practiced day saves today in `keptPlan` and starts tomorrow, so today shows
  every task it showed, including a review or a join the new schedule also places
  later. A day is today's saved list only when `keptPlan` reaches it: a reschedule
  made after the plan had ended saves no list for today, and what it places later
  is not also shown there. Once the day is past, the ordinary rules judge it. Work
  logged on a day is never read as moved off that day, a review included.

**A reschedule the person asks for** goes through `withReschedule`. If something
was logged today, today's list stays as it is and the new plan starts tomorrow;
otherwise it starts today, as before. On the last day of a plan there is no
tomorrow, so what is left goes onto today, as it did before this pass. Past days (and a practiced today) are kept
when the new plan would otherwise redraw them: when it extends the plan, when days
were already kept, or when it starts tomorrow. It also sets `reminderResetAt`.

**Splitting a chunk** goes through `splitPlan`: a kept day shows both halves and
the join to the next chunk under its new name, and the marker is re-taken from
today only when it is a real reschedule and today is not being kept.

**A plan brought in from somewhere else is drawn fresh.** A file import, and
combining two copies of a piece from the account, go through `withPlanRedrawn`
(`lib/storage.js`), which drops the reschedule marker and the kept days together:
both were worked out from one copy's settings and practice, and the combined piece
has neither. Decided 2026-12-30.

`planChangeNote` words the line shown beside these controls (`PlanChangeNote.jsx`).
It describes the rules above, so change both together.

A plan that was already changed before this pass cannot be restored: the old
tasks were never saved anywhere.

## Rescheduling

`getEffectiveTimeline(piece, chunkSet)`: when the user confirms "Reschedule
remaining days" (see [User-Flows.md](User-Flows.md#4-falling-behind-and-rescheduling)),
`piece.rescheduleMarker = { asOfDay, remainingChunkOrder, remainingConnectorIds, previous }` is set
(`remainingChunkOrder` is the ordered list of practice-chunk ids with zero
sessions logged as of *that* reschedule; `previous` is whatever
`rescheduleMarker` was in effect immediately before this one, or `null` for
a piece's first-ever reschedule — see the chaining note below).
`getEffectiveTimeline` keeps every day before `asOfDay` as it stood the
last time the schedule was actually recomputed, and re-runs `computeTimeline`
on just the remaining chunks packed into whatever days are left, splicing
the two together.

**Invariant: everything coming back from that nested call is numbered from
1 and must be re-based to `asOfDay` before it's merged.** The sub-plan is a
complete plan in its own right — its day 1 *is* `asOfDay` — so both
`days[].dayNumber` and `introducedDay` need the same `asOfDay - 1` offset.
Chunks that aren't in the remainder (already practiced) keep their original
introduction day untouched.

This was a real bug, not a hypothetical: `introducedDay` was merged
un-shifted while `days[]` was re-based correctly, so every rescheduled
chunk reported an introduction day of 1, 2, 3… against a `currentDay` of
`asOfDay` or later. `computeScheduleStatus` counts a chunk as behind when
`introducedDay[id] < currentDay`, so **every rescheduled chunk stayed
"behind schedule" forever and the banner never cleared** — making the
Reschedule button appear to do nothing, even though the marker saved
correctly and the plan really had been rebalanced. `computeScheduleStatus`
is the only external reader of `introducedDay`, which is why the symptom
was confined to that banner.

**A second, later bug in the same function, also real and also found by
actually rescheduling a piece more than once: "keeps every day before
`asOfDay` as it stood the last time the schedule was actually recomputed"
above did not always hold.** Before Pass 48's follow-up fix,
`getEffectiveTimeline`'s internal `original` — the source for every day
before the *current* marker's `asOfDay` — was always
`computeTimeline(piece, chunkSet)` directly: the plan as if the piece had
*never* been rescheduled, no matter how many times it actually had been.
A second reschedule therefore discarded whatever the *first* one had
genuinely placed for the days in between, including a session someone had
actually logged there — that day would revert to a completely different,
never-touched chunk, with no way to tell from the display that anything
was wrong (the underlying `piece.progress[id].doneDays` was never
corrupted, only what got displayed). Fixed by making `getEffectiveTimeline`
an outer wrapper around an internal `computeEffectiveTimeline(piece,
chunkSet, marker)` that takes the marker to compute from explicitly,
rather than always reading `piece.rescheduleMarker` itself: `original` is
now `computeEffectiveTimeline(piece, chunkSet, marker.previous || null)` —
recursing through the whole chain — rather than a direct `computeTimeline`
call. A once-rescheduled piece (`marker.previous` is `null`) hits exactly
the same base case as before, so this changes nothing for the overwhelming
common case; only a piece rescheduled more than once is affected, and only
for the better. **A piece whose second reschedule already happened before
this fix landed can't be repaired retroactively** — its marker was saved
without a `previous` link, and the intermediate placement it would need
has no other record anywhere; it keeps showing the reverted content until
rescheduled again, at which point the new marker is built (and chained)
under the fixed code. See [Decisions.md](Decisions.md#scheduling) for the
full write-up and the regression test that guards this.

**Connectors (transitions/combos) in the rescheduled remainder — Pass 65's
mitigation, and Pass 73's actual fix for the gap Pass 65's own bug report
already named.** `marker.remainingChunkOrder` only ever lists
*practice*-chunk ids — a transition or combo id is never itself placed
there. Pass 65 reported, precisely and directly against the code, that
`computeScheduleStatus` (the function every reschedule path uses to decide
what's "remaining") was called with `chunkSet.practiceChunks` only at
every call site — a connector's own logged status never factored into
"what's remaining" anywhere. What Pass 65 actually shipped was a
*mitigation*, not a fix for that: `computeEffectiveTimeline` infers a
connector's status indirectly, from whether one of its flanking/linked
practice chunks is still untouched:
```js
const remainingIds = new Set(remainingChunks.map((c) => c.id)); // remainingChunkOrder, filtered to valid chunk ids
const remainingTransitions = transitions.filter((t) => t.linkedIds.some((id) => remainingIds.has(id)));
const remainingCombos = combos.filter((c) => remainingIds.has(c.linkedIds[0]));
```
Pass 65's own report named the exact consequence: once both a
transition's flanking chunks (or a combo's one anchor chunk) had been
practiced, the connector dropped out of this filter *permanently* — even
with zero `doneDays` of its own — stranded on whatever day the original
`computeTimeline` call gave it, unmovable by any future reschedule no
matter how many times the piece was rescheduled again. A partial,
deliberate mitigation already existed in `handleReschedule` (an
explanatory alert when literally every practice chunk was touched), but
it only covered that one narrow case — when other practice chunks were
still genuinely remaining elsewhere in the piece, a reschedule proceeded
normally and stranded the connector with no warning at all.

**Pass 73's fix: check a connector's own logged status directly, instead
of inferring it from its neighbors.** `computeRemainingConnectorIds(piece,
chunkSet)` (`lib/scheduling.js`) is `computeScheduleStatus`'s "ever
touched" check, applied straight to `chunkSet.transitions`/`chunkSet.combos`:
```js
export function computeRemainingConnectorIds(piece, chunkSet) {
  const untouched = (x) => ((piece.progress[x.id] || {}).doneDays || []).length === 0;
  return [...chunkSet.transitions, ...chunkSet.combos].filter(untouched).map((x) => x.id);
}
```
Every reschedule-marker constructor (`handleReschedule` in `App.jsx`,
`planRescheduleForPieces` in `lib/scheduling.js`) now computes this
alongside `remainingChunkOrder` and carries it as a new
`marker.remainingConnectorIds` field. `computeEffectiveTimeline` checks it
**alongside, not instead of**, the neighbor-inference filter above — a
connector whose neighbor genuinely *is* still remaining still rides along
with it exactly as before; the new field only matters for the case the
old filter structurally couldn't ever catch, since an empty
`remainingChunkOrder` can never satisfy a neighbor-membership test no
matter which connector or how "remaining" gets defined:
```js
const remainingConnectorIds = new Set(marker.remainingConnectorIds || []); // || [] handles a marker saved before this field existed
const remainingTransitions = transitions.filter(
  (t) => remainingConnectorIds.has(t.id) || t.linkedIds.some((id) => remainingIds.has(id))
);
const remainingCombos = combos.filter((c) => remainingConnectorIds.has(c.id) || remainingIds.has(c.linkedIds[0]));
```

**Why this is safe even though a connector's flanking chunks might not
themselves be in the rescheduled remainder's own `subChunkSet`:**
`computeTimeline`'s transition/combo placement (`readyDay =
introducedDay[t.linkedIds[0]] || sectionsEndDay`, similarly for combos)
already falls back to `sectionsEndDay` (the sub-plan's own halfway point)
whenever a linked chunk isn't present in *that specific* `computeTimeline`
call's own chunk set — which is exactly the case here, since an
already-touched neighbor is correctly excluded from the rescheduled
remainder's practice chunks. Verified directly, not just reasoned about,
against a real piece: a transition whose two flanking chunks were both
already practiced (and therefore absent from the remainder) still landed
on a sane new day once its own id was carried via
`remainingConnectorIds`, with no crash, `NaN`, or nonsensical placement.

The one alternative considered and rejected: forcing an already-touched
neighbor's id into `remainingChunkOrder` anyway, purely to give the old
neighbor-inference filter something to match. Rejected because
`computeTimeline` treats every id in `remainingChunkOrder` as
not-yet-introduced — that neighbor would be re-scheduled as if newly
unlearned, in the exact area of the app CLAUDE.md flags most heavily for
regressions.

The three places that decide whether a *past* day's stale content has
actually been swept into a reschedule — `DayChecklist.jsx`'s `isMovedId`,
`TodayTab.jsx`'s (identically named, identically implemented) `isMovedId`,
and `TimelineTab.jsx`'s inline equivalent — already correctly mirrored the
neighbor-inference half of this (confirmed by direct comparison before
any of this pass's changes); each now also checks
`marker.remainingConnectorIds.includes(id)` first, alongside that
existing neighbor check, so a connector caught only by the new direct
check still correctly collapses its old day to "Tasks rescheduled" instead
of showing as live, loggable content in two places at once.

`handleReschedule`'s guard and `planRescheduleForPieces`' eligibility
check both now treat a "qualifying connector" — one that's both untouched
(`computeRemainingConnectorIds`) and actually overdue
(`timeline.introducedDay[id] < currentDay`, the same gate `missedCount`
applies to practice chunks) — as a second, independent reason to proceed
instead of alerting/excluding, alongside an untouched practice chunk. A
connector-only reschedule's confirmation message now names what's actually
moving ("N transition(s)/focus block(s)") instead of the old, literal
"This will rebalance the 0 chunk(s)..." `findStuckBehindPieces` (Pass 70's
own follow-up function) was updated in lockstep — a piece
`planRescheduleForPieces` now handles via a qualifying connector must not
also appear there, or the two would disagree in the same confirmation
flow about whether a piece is reschedulable at all.

**Same-session follow-up, once flagged and then requested:**
`computeMinutesModeAutoExtend`'s own marker construction
(`lib/scheduling.js`) also builds a `rescheduleMarker` — initially left
without `remainingConnectorIds` as out of this pass's original scope, then
fixed on request once flagged. This call site is actually the most likely
place for a stuck connector to matter in practice: by the point this
auto-extend fires, `computeTimeline`'s own halfPoint rule guarantees every
practice chunk was introduced (and typically touched) well within the
*original* plan, so `remainingChunkIds` is normally empty here already —
exactly the state where only a connector's own logged status, not its
neighbors', can tell `computeEffectiveTimeline` it still needs a
placement. Same fix, same shape: `computeRemainingConnectorIds(piece,
chunkSet)` computed alongside the existing `remainingChunkIds` and carried
as `rescheduleMarker.remainingConnectorIds`. `estimateRescheduleFit`'s
effort estimate stays practice-chunk-only — a connector-only reschedule's
"does this fit" check doesn't factor in the connector's own time cost, a
known, small, unfixed gap (in practice it doesn't cause a wrong "doesn't
fit" warning, since zero remaining practice-chunk effort trivially always
"fits").

**Same-session follow-up, found in critical review before commit:** three
things needed fixing once the above actually shipped. `handleRescheduleAll`
(`App.jsx`, the bulk confirmation's message builder) had the identical "0
chunk(s)" wording bug the single-piece dialog was fixed for — missed the
first time since that message wasn't touched during the original fix, and
unreachable before it (a connector-only piece could never have been in
`planRescheduleForPieces`' output at all). Now sums
`remainingConnectorIds` across every included plan the same way it already
summed `remainingChunkOrder`. `planRescheduleForPieces`' own eligibility
guard had a second, provably-redundant OR'd condition from an earlier
draft — removed, since it could never independently change the outcome.
Its "furthest behind first" sort keyed on `missedCount` alone, which is
always 0 for a connector-only piece by construction, so such a piece
always sorted last regardless of how long it had actually been stuck — now
sorts on `missedCount + remainingConnectorIds.length` instead. See
[Decisions.md](Decisions.md#scheduling) for the full before/after trace
and verification.

The feasibility check shown in the reschedule confirmation dialog —
`estimateRescheduleFit(piece, practiceChunks, timeline, asOfDay,
remainingChunkIds)` (`lib/scheduling.js`, not part of `getEffectiveTimeline`
itself) — estimates required vs. available days using `EFFORT_TO_MIN` and
the 0.65 efficiency constant — see
[Data-Model.md](Data-Model.md#known-simplifications-worth-knowing-about).
**Since Pass 21** this is a standalone function rather than inline logic in
`App.jsx`'s `handleReschedule`, specifically so the multi-piece bulk
reschedule below can reuse the exact same formula instead of a second copy
drifting out of sync with it.

**When `estimateRescheduleFit` says it doesn't fit, `handleReschedule`
offers a concrete way past it, branching on `piece.scheduleMode` and, as of
Pass 39, on whether the piece's own plan has already fully elapsed:**

- **`"days"` mode, still inside its own plan (just tight):** two buttons,
  unchanged since Pass 36. "Reschedule into the current plan days" packs
  the remaining chunks into whatever's left. "Change target date" extends
  the plan via `computeReschedulePastPlanExtension` (below) and writes both
  `daysToLearn`/`targetDate` plus `rescheduleMarker` in one `updatePiece`
  call, so `getEffectiveTimeline`'s recompute already has the room the
  marker's `remainingChunkOrder` needs.
- **`"days"` mode, but the piece's target date has *already fully
  passed*
  (`elapsedDay(piece) > timeline.days.length`; Pass 39 follow-up):** only
  one button — "Change target date", **whether or not the work fits**
  (`rescheduleExtensionFor`; see [A marker past the plan's end](#a-marker-past-the-plans-end)).
  "Reschedule into the current plan
  days" is not offered here: `estimateRescheduleFit`'s `availableDays`
  floors at 1 in this state, so that option would pack every remaining
  chunk onto what's effectively a single already-past day. Confirmed as a
  real, not hypothetical, consequence during manual verification: doing
  exactly that once is what lets a piece stop being recognized as behind
  schedule *at all*, ever again (see
  [Decisions.md](Decisions.md#scheduling) for the mechanism and why it's
  logged as an open issue rather than also fixed this session). Signaled to
  the modal via `suggestion.singleChoice = true`, alongside the same
  `daysToLearn`/`targetDate` the two-button case computes.
- **`"minutes"` mode:** unchanged since Pass 36 — a single button
  regardless of how far past the plan the piece is, since this mode never
  had a target date or a "protect the tight deadline" alternative to begin
  with. Writes the same computed `daysToLearn` (`targetDate` left alone)
  plus `rescheduleMarker`. This write only actually sticks because of the
  `reconcileMinutesPerDaySchedule` floor described above — without it, the
  very next load would silently recompute `daysToLearn` back down, since
  that function has no way to know an extension was ever deliberate. See
  [Decisions.md](Decisions.md#scheduling) for the bug this was found to
  cause before the floor existed.

`computeReschedulePastPlanExtension(piece, anchorDay, requiredDays)` (Pass
39, `lib/scheduling.js`) is the shared formula behind every "push the
deadline out" button above and the bulk case below: `daysToLearn = anchorDay
- 1 + requiredDays`, `targetDate = addDaysISO(piece.startDate, daysToLearn -
1)` for anything other than `"minutes"` mode. Callers pass
`elapsedDay(piece)` as `anchorDay`, never the clamped `currentDay`/`asOfDay`
— sizing off the clamped value could leave the freshly-extended plan still
short of *today* for a piece genuinely far past its plan, needing several
more reschedule actions to actually converge (confirmed in manual testing:
a piece 10 days past a 5-day plan took three successive clicks to converge
before this fix). Extracted into one function specifically so the
single-piece and bulk paths can't drift apart the way `currentDay` vs.
`elapsedDay` already had before this fix existed.

**`planRescheduleForPieces(pieces)`** (Pass 21, `lib/scheduling.js`) is the
multi-piece form of the flow above — Master Agenda's "Reschedule all". For
every piece it builds the same `{ asOfDay, remainingChunkOrder, remainingConnectorIds, previous }`
marker `handleReschedule` would, anchored to *that piece's own* current day (not a
single shared day number, since pieces in a bulk reschedule usually started
on different dates), and calls `estimateRescheduleFit` per piece so the
confirmation can name which ones probably won't fit. A piece is included
only if it's active, not mid-revival, its plan isn't *actually* finished yet
(`isPlanActuallyComplete` — see
[Detecting that a piece has run past its plan](#detecting-that-a-piece-has-run-past-its-plan);
**was the raw `elapsedDay(piece) <= timeline.days.length` check through
Pass 38**, the same calendar-only bug fixed everywhere else this pass), and
actually has both a miss and remaining chunks; results are ordered
furthest-behind first. One malformed piece is skipped (logged, not thrown)
rather than failing the whole bulk action.

**Since Pass 39**, each plan entry also carries an `extend` field —
`computeReschedulePastPlanExtension(piece, elapsedDay(piece),
fit.requiredDays)` when the piece is a `"days"`-mode piece whose own plan
has *already fully elapsed* (`elapsedDay(piece) > timeline.days.length`),
`null` otherwise. Deliberately excludes `"minutes"`-mode pieces even when
they'd otherwise qualify — such a piece already has its own separate,
automatic fix (`computeMinutesModeAutoExtend`, applied the moment it's next
opened, no button involved), and computing a *second*, differently-sized
extension for it here would just reintroduce two formulas answering the
same question. `App.jsx`'s `handleRescheduleAll` uses the presence of
`extend` to build the confirmation message — pieces getting their target
date pushed out are named separately from pieces that are merely tight
(the pre-existing "probably won't fit" warning, now only shown for the
latter group) — and `handleConfirmReschedule` applies `extend`'s
`daysToLearn`/`targetDate` alongside the marker, the same way the
single-piece "Change target date" button always has. `App.jsx`'s
`handleConfirmReschedule` applies the resulting markers (and, since Pass
39, extensions) by writing the active piece through the normal
`updatePiece` path and every other piece directly to `localStorage` (the
save effect only ever persists the active piece) — see
[Decisions.md](Decisions.md#scheduling) for why that ordering (save first,
apply only what saved) matters and what it protects against.

**Since Pass 74, every reschedule-eligibility computation anchors to
`realCurrentDay`, never the browsed `currentDay`.** `App.jsx` has always
computed both: `realCurrentDay` from `getCurrentDay(piece, ...)`
(real elapsed time, clamped into the plan) and `currentDay =
dayOverride || realCurrentDay` (whatever day Timeline/day-nav happens to
be browsing). `handleReschedule`'s `computeScheduleStatus` call, its
overdue-connector filter, `estimateRescheduleFit`, and — most
consequentially — the new marker's own `asOfDay` were all reading the
*browsed* `currentDay` before this pass, so clicking Reschedule while
paged to a past day anchored the marker to that past day instead of today
(reported precisely: a marker anchored at day 19 while real-today was day
29). `ScheduleBanner` inherited the same bug indirectly, since its
`countBehindDays` call also took whatever `currentDay` its caller passed —
it now takes a `realCurrentDay` prop instead and no longer accepts
`currentDay` at all (nothing else in the component read it).
`TodayTab`'s `findEarliestBehindDay` (the Pass 47 catch-up-button scan) got
the same fix, for the same reason: its `d.dayNumber >= currentDay` scan
boundary and `classifyDayCompletion` call both now use `realCurrentDay`,
so the button's target doesn't shift depending on what's currently on
screen. `OverviewTab`, `TodayTab`, and `TimelineTab` all gained a new
`realCurrentDay` prop threaded straight from `App.jsx`'s existing variable
purely to reach `ScheduleBanner`/the scan — every *other* `currentDay` use
in those three components (day-list display, week-index selection,
per-day completion checks for the day actually being browsed) is
deliberately untouched, since those are correctly about the browsed day,
not about schedule-eligibility.

On successful confirm (`handleConfirmReschedule` and
`handleConfirmRescheduleWithExtension`), `App.jsx` also now resets
`dayOverride` to `null` — the same reset `onJumpToday` already used — so
the user lands back on real "today" automatically rather than staying
parked on whatever past day they clicked Reschedule from. Once a
reschedule anchors correctly to `realCurrentDay`, there's nothing
incomplete left before today for a browsed past day to keep showing, so
today is the natural place to land regardless.

**Same-session follow-up, found during this pass's manual verification and
fixed on request:** `countBehindDays` (Pass 70, above) used to drive
`ScheduleBanner`'s "N days behind" figure straight off
`classifyDayCompletion`, which has no notion of Pass 48's "fully swept
into a reschedule" collapse — unlike `TodayTab`/`TimelineTab`'s own day
lists, which apply an `isFullySwept` check before calling
`classifyDayCompletion`. Confirmed live: immediately after a reschedule, a
piece whose every pre-reschedule day was fully swept still read e.g. "18
days behind schedule" on the banner, even though every one of those days
correctly showed "Tasks rescheduled" and the earliest-behind-day scan
(which *does* apply the same `isFullySwept` skip) correctly found nothing —
the "Go to Day N" button disappeared while the day-count next to it kept
citing the old, swept-away figure. Not something Pass 74's
`realCurrentDay` anchoring caused — `countBehindDays` was already anchored
to the right day both before and after that fix; it simply never learned
about the sweep.

**The fix:** `isDayFullySwept(day, piece, chunkById = {})` extracts the
identical rule `TodayTab`/`TimelineTab`/`DayChecklist` already duplicated
locally three times (a day before the marker's `asOfDay` whose every
scheduled id — `newChunkIds` + `specialChunkIds` + `reviewChunkIds` — is
either directly listed in `marker.remainingChunkOrder`/
`remainingConnectorIds`, or a connector that rode along via a linked
practice chunk in `remainingChunkOrder`) into `lib/scheduling.js` as one
shared function. `countBehindDays(piece, timeline, currentDay, chunkById =
{})` gained a fourth, optional parameter and now excludes a fully-swept
day from its "behind" count rather than counting it. `chunkById` is
optional and defaults to `{}` — a caller that doesn't supply it still gets
correct results for the common case (a swept id listed directly on the
marker), just not the connector-linkedIds fallback (which mainly matters
for a `rescheduleMarker` saved before Pass 73 added direct connector
tracking), so omitting it can only *undercount* a sweep, never overcount
one. Every call site was updated to actually supply it: `ScheduleBanner`
builds it from its `chunkSet` prop; `OverviewTab` (which already built one
further down for its own chunk lookups) hoisted that construction above
its own `countBehindDays` call; `MasterAgendaTab`'s two call sites reuse
the `chunkById` it already builds per piece; and `findStuckBehindPieces`'s
internal call (`lib/scheduling.js`) builds one from the `chunkSet` its own
`eligiblePieceContext` already returns.

**Second same-session follow-up, from a critical self-review before
commit:** `TodayTab`/`TimelineTab`/`DayChecklist`'s own local
`isFullySwept`/`isMovedId` closures — initially left alone, since they
already worked correctly and weren't the reported bug — were replaced with
direct calls to `isDayFullySwept` once flagged as a real, if minor,
duplication cost (the exact same rule now living in four places instead of
one). `TimelineTab`'s version had additionally recomputed `isMovedId`
fresh inside its `week.map()` per-day callback; the shared call replaces
that with one direct `isDayFullySwept(d, piece, chunkById)` per day,
dropping the redundant per-render closure allocation along the way.
`DayChecklist`'s `items` array (its own `{id, role}`-labeled view of
`newChunkIds`/`specialChunkIds`/`reviewChunkIds`) maps 1:1 off the same
three fields `isDayFullySwept` reads directly off `day`, so passing `day`
itself checks the identical id set — no behavior change, confirmed by
re-running the exact manual verification from the first follow-up
(Timeline's day-card grid, Today's single-Day view, and Today's "All
Tasks" view all still collapsed correctly, pre- and post-reschedule) plus
a clean `npm run build` and the full test suite green throughout.

**A narrower, pre-existing gap surfaced while verifying the above — since
fixed, same session, once the user asked whether it could be:**
`isDayFullySwept` (and the three closures it was extracted from, all the
way back to Pass 48) only checked the *current* `rescheduleMarker` —
never the `previous` chain `getEffectiveTimeline` itself already walks
(see [Rescheduling](#rescheduling) below). Confirmed by direct script
repro, not just reasoning: a chunk relocated by a *first* reschedule and
then genuinely completed before a *second* one drops out of the second
marker's `remainingChunkOrder` (correctly — it's done), which means it no
longer satisfied `isMovedId` either, so its original, pre-*first*-
reschedule day never collapsed to "Tasks rescheduled" and still counted
as "behind," even though the work was genuinely done under a different
day number.

**The fix does *not* walk the marker chain.** Walking every past
`rescheduleMarker.previous` to ask "was this id ever swept by *any*
reschedule" was the first fix proposed — asked directly whether that was
actually the most efficient option, and it isn't: the underlying fact
that question is trying to reach is always simpler and doesn't reference
markers at all — has this id been done on some day *other* than the one
being checked? If so, its presence here is stale regardless of *why* (an
earlier reschedule's relocation, or simply logged ahead of schedule) —
one `doneDays` lookup, O(1) regardless of how many times the piece has
been rescheduled, versus walking a chain of unbounded length. `isMovedId`
now checks this first, guarded to `!doneDays.includes(day.dayNumber)` so
a day genuinely, fully done *on that exact day* still renders its real
content rather than being swallowed into "Tasks rescheduled" too.

**This "done elsewhere" check only applies to `newChunkIds`/
`specialChunkIds` — never `reviewChunkIds`.** Caught by a regression test
built specifically to probe it, before shipping: a `rescheduleMarker`
only ever tracks introduction/connector placement, never review
placement (Tier 2 review scheduling is a wholly separate mechanism — the
"Timeline — scheduler" section above). A chunk under review always has
*some* prior `doneDays` (that's why it's due for review again) which
almost never include *that specific review's* own day until it's actually
logged. Applying the same "done elsewhere" test uniformly to
`reviewChunkIds` would have misread nearly every genuine, still-open
review as stale and silently collapsed it into "Tasks rescheduled" —
caught in testing, not shipped. See [Decisions.md](Decisions.md#scheduling)
for the full back-and-forth this took to arrive at, including the
initially-proposed (and rejected) chain-walking approach.

**Since Pass 75**, `isDayFullySwept` has two more callers:
`WeekView.jsx` and `MasterAgendaTab.jsx`. Both had never had *any*
reschedule-sweep awareness — not even the original, pre-Pass-73
neighbor-only version — so a rescheduled day showed real, clickable-
looking tasks on these two surfaces specifically, while Day view (via
`DayChecklist`) and Timeline already knew to collapse the identical day to
"Tasks rescheduled." `WeekView` computes `isFullySwept` per day inline,
right alongside its existing `specialIsCombo` line, and branches on it the
same way Timeline's day cards do (`consolidation` → `rest` → `isFullySwept`
→ normal). `MasterAgendaTab` computes it once per piece inside its
`agendaData` `useMemo` (where `chunkById` is already built) and threads it
through as a new field on the pushed item, the same way `behindDaysCount`
already is — `renderPieceCard` (the single render function shared by both
the Learning-phase and Maintenance-due card lists) branches on it right
after its existing `consolidation` check. Neither surface needed a new
prop from `App.jsx`: `WeekView` already receives `piece` from `TodayTab`,
and `MasterAgendaTab` already builds `chunkSet`/`chunkById` per piece
internally.

**Since Pass 92**, the four day-list surfaces' own separate
`items.length`/`isDayFullySwept`/`staleReviewIds` checks are consolidated
into one shared classification: `classifyDayEmptyState(day, piece,
chunkById = {})` (`lib/scheduling.js`) reuses `isDayFullySwept` internally
(untouched by this pass, along with `withLiveReviewStatus` — only how
their outputs get turned into display copy changes) and returns one of
three values. `null` means real content remains after both filters — the
caller renders the day normally, with no note. `"rescheduled"` means
`isDayFullySwept` is true — every item this day originally scheduled ended
up moved by a reschedule; unchanged, still "Tasks rescheduled." `"empty"`
means nothing remains and `isDayFullySwept` is false — collapsing two
previously-distinct cases into one display string: a day that genuinely
never had anything scheduled (Timeline previously rendered nothing at all
in this case — this pass is what actually adds "Nothing scheduled." there
for the first time), and a day whose only content was a review
`withLiveReviewStatus` has since pulled out for staleness (`day.
staleReviewIds`), with no `rescheduleMarker` sweep involved either way.
The two separate strings that used to distinguish the staleness case
specifically — Day view's "Already due — see Daily Practice" and
Timeline/Week view/Master Agenda's "Now due — see today" — are deleted
outright, per the request, with no replacement copy of their own: a day
emptied purely by staleness now just reads "Nothing scheduled.", the same
as any other empty day. `DayChecklist.jsx`, `TimelineTab.jsx`,
`WeekView.jsx`, and `MasterAgendaTab.jsx` each replaced their own local
check with one `classifyDayEmptyState` call and now render exactly two
possible non-null strings, matching `DayChecklist`'s pre-existing exact
wording ("Tasks rescheduled" / "Nothing scheduled.", period included) —
Week view's own "Nothing scheduled" (no period) and Master Agenda's own
"No tasks scheduled" both changed to match. Master Agenda's two other,
unrelated "nothing scheduled"-adjacent strings (the whole-agenda summary
label and the Learning sub-tab's whole-list empty state) answer a
different question — every piece for the whole day, not one piece's one
day — and are untouched.

**Same-session follow-up, per direct request:** Timeline and Week view no
longer special-case `d.type === "rest"` with its own "Rest day" copy — a
rest day now falls through to the same `classifyDayEmptyState` check as
any other day with nothing scheduled and reads "Nothing scheduled.",
matching what Day view and Master Agenda already showed for a rest day
(neither of those two ever had a "Rest day" branch to begin with). The
reasoning: Interleaved practice and section run-throughs remain accessible
from Daily Practice regardless of whether the current day has any
scheduled chunks, so labeling a rest day differently from any other empty
day implied a harder stop than actually exists. `d.type`'s own value is
untouched and still drives the day-card's CSS class (`` `day-card
clickable ${d.type}` ``) for whatever visual styling exists — only the
text branch was removed.

### Half-done, half-moved days: a day is judged only on what's still owed

**Reported:** after "Reschedule remaining days" → "Change target date,"
the banner still said "2 days behind," and clicking Reschedule again
changed nothing — the banner never went away.

**Cause:** a past day where some tasks were done on time and the rest were
moved off by the reschedule fell between the two checks that decide
"behind." It wasn't *fully swept* (`isDayFullySwept` needs every id moved,
and the on-time one isn't), and it wasn't *done* (`classifyDayCompletion`
needed every id — moved ones included — logged on that exact day). So
`countBehindDays` counted it, and because each further reschedule just
re-moved the same already-moved tasks, nothing could ever clear it.
Reproduced against the real scheduler functions with a learner who does
the first task of every other day: 14 days behind → 5 after rescheduling →
5 after rescheduling again → 5 after a third. The "Change target date"
path applies the same marker (plus the longer plan), so it hits this too,
as does a plain reschedule.

**Fix:** `classifyDayCompletion(day, piece, currentDay, chunkById = {})`
drops the ids `movedIdsForDay` reports *before* judging the day — nothing
left is `"empty"` (nothing owed, same as a rest day), what's left all
done that day is `"done"`, otherwise `"behind"`. Consolidation days are
unaffected (they're judged by `"__consolidation__"`, and are never before a
marker's `asOfDay`). `countBehindDays` lost its separate
`!isDayFullySwept` clause — a fully-swept day is now `"empty"`, never
`"behind"` — and Daily Practice's catch-up scan (`findEarliestBehindDay`)
lost its own swept-day skip for the same reason, so the banner, the "N days
behind" figure, Master Agenda's badge, and the "Go to Day N" button all
answer one question one way. A piece that was never rescheduled is
unaffected: `movedIdsForDay` returns an empty set with no marker.

**Visible consequences (deliberate):** on Timeline and Overview, a half-
done, half-moved day now gets the same ✓/strikethrough as any completed
day. Overview's week list also stopped counting moved work in each day's
description ("Learn 4 new measures" instead of "Learn 4 new measures,
review 16 measures" for a day whose review work moved) and reads "Tasks
rescheduled" for a fully-moved day, matching the other four day lists
(Day view, Timeline, Week view, Master Agenda). A day's `minutes` figure is
still the original, stale one — same "don't re-cost a moved day"
precedent `isDayFullySwept` already set.

**Alternative considered and rejected:** fix only the banner's count and
the catch-up scan, leaving `classifyDayCompletion` alone. That would have
left two definitions of "behind" that can disagree (Timeline's ✓ vs. the
banner), the exact duplication Pass 45/74 worked to remove.

### A chunk done earlier than the remainder day it's placed on (Pass 117)

**Found by:** the merge engine's required test (a reschedule on one device, a
session on another;
[Merging by part](#merging-by-part-pass-117)). Not reachable on one device.

**The state:** a reschedule marker lists chunk c9 (it was untouched when the marker was
made), the remainder places c9 on day 13, and c9 is done on a day **before** 13 (the
other device logged it on its own, earlier, schedule). `classifyDayCompletion` judged a
day by the exact day number, and `movedIdsForDay` returns nothing for a day at or after the
marker's `asOfDay`, so day 13 read **"behind"** once it passed, whatever else was done,
and could never clear. (One device can't get here: it logs a chunk only on its own day's
card, and a marker lists only untouched chunks. Reproduced with a hand-built piece.)

**Fix:** `classifyDayCompletion` skips an introduction/connector id on a day at or after
the marker's day when that id has a done-day **earlier than the day itself**, before it
judges the day. A day with nothing left reads `"empty"`, like a swept day. Deliberately
narrow:
- **Earlier only.** A chunk done on a *later* day than its placement was late, and the
  day stays behind, exactly as before (the strict "exact day" rule is the Pass 45 design).
- **Not reviews** (`reviewChunkIds`): a chunk under review always has earlier done-days;
  the same mistake Pass 75's follow-up caught for `movedIdsForDay`.
- **Only with a marker, only at or after its day.** Days before the marker's day are
  `movedIdsForDay`'s (it already excuses a chunk done on any other day there); a piece
  that was never rescheduled is unchanged.

The display is untouched: the day still lists c9 (unchecked); it just doesn't count the
learner as behind. Hiding it would need `movedIdsForDay`'s "Tasks rescheduled" label
rethought for days that were placed by the reschedule itself. Not done.

**Alternatives rejected:** asking about it in the merge (the marker-and-progress group:
built first, removed); dropping the chunk from the marker at merge time (a marker's
contents decide where every other remainder chunk goes, so removing one moves chunks the
learner has already logged against their old days). Tests: `[regression, Pass 117]` in
`test/scheduling.test.mjs`, each boundary above broken on purpose and caught.

### A marker past the plan's end

A marker's `asOfDay` is the real elapsed day, so on a plan that has run out it is
later than the last day. The remainder is placed on the last day (clamped), and
everything that asks whether a day is before or after the reschedule clamps the same
way (`markerDay`). Compared unclamped, the last day read its own work as moved and it
showed on no screen. Three things follow from the same state:

- a copy of past days (`keptPlan`) never covers that last day;
- a run-through day before the plan's last day is never owed: it is a kept copy of an
  older plan's last day;
- "Reschedule all" and the single button both give a date plan past its date a new
  date, so only a Settings save, a minutes-a-day plan or older saved data leaves a
  marker past the end.

Tests: `test/reschedule-past-date.test.mjs`.

## Revival

Data shapes: [Data-Model.md](Data-Model.md#revival). Recovering a piece that
was learned once but has gone stale — see
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md).

`getRevivalTargetBPM(piece, chunk)` resolves the effective tempo target
during an active revival: `entry.targetBPM || getDefaultTargetBPM(piece,
chunk)` — exactly the same target-resolution rule as normal (non-revival)
practice, with no revival-specific override. (Through Pass 34,
`piece.revival.performanceTempo` — a piece-wide tempo collected at revival
entry — won over even a chunk's own explicit `targetBPM`; reverted in Pass
35, see [Decisions.md](Decisions.md#revival). A piece saved before Pass 35
may still carry that field, but nothing reads it.)

`computeTempoLadder(targetBPM, startFraction, steps)` returns a small
(default 5-step) array of BPM values from `targetBPM * startFraction`
(default 0.6, adjustable via `piece.revival.tempoLadderStartFraction`) up to
`targetBPM` itself, inclusive. Rounding can collapse steps together when
`startFraction` is close to 1; the result is deduplicated rather than
showing a misleading run of repeated values. `tempoLadderStartFraction` is
collected once at revival entry (`RevivalEntryModal`) and, as of Pass 88,
has no on-page control to change it afterward at all — an editable
"Revival settings" panel existed briefly (first in `RevivalTab`, then
relocated to Settings for one session) and was removed outright, not
relocated a third time. The stored value and its `?? 0.6` fallback are
otherwise completely unchanged — see [Decisions.md](Decisions.md#revival).

`computeRevivalPlan(piece, chunkSet, currentDay)` builds the ordered
day-by-day revival plan: practice chunks and transitions (**not** combos —
a combo relearns through its underlying content, which is already in this
list as ordinary practice chunks), sorted flagged-first (rough or lost —
`progress[id].flag`, as of Pass 6; was `weakSpot` before) then
lowest-confidence-first. This sort itself is untouched by Pass 54, which
only changed *where* `flag` can be set from — the flag toggle never
rendered on the reassessment card (`ReassessSequencePanel` as of Pass 87,
`PieceMapTab`'s `sequentialMode` branch before it — ordinary Piece Map
only, both before and after), so a chunk reaches this sort's flagged branch only if it was flagged outside
revival; a "Lost" quick-rate during reassessment reaches the front of the
plan through the confidence tiebreaker instead, unassisted. Greedily
packed into days against
`piece.minutesPerDay` using each item's existing `effort` and
`EFFORT_TO_MIN`. This stays a fixed list, generated once and never mutated
afterward — turned out not to need dynamic/outcome-dependent restructuring
after all, contrary to what an earlier draft of this design expected. What
combos DO get is handled by a separate function sitting alongside this
one, not inside it:

`computeComboEscalations(piece, chunkSet)` and its helper
`findComboUnderlyingChunks(combo, practiceChunks)` (also `lib/revival.js`)
compute, live, which combos should currently show up as their own
explicit task — a combo whose anchor chunk or an overlapping neighbor
(found via `rangesOverlap` against the combo's `start`/`end`, since
`combo.linkedIds` only stores the anchor) has logged a real fail since
`piece.revival.startedAt`. This is a pure derivation off `piece.progress`,
recomputed on every render (same pattern as `chunkSet`/`timeline`) rather
than a task written into and later cleared from `revival.plan` — which is
exactly what let `computeRevivalPlan` above stay static. `TodayTab.jsx`
(Pass 88 — this content used to live in the now-retired `RevivalTab.jsx`)
renders any escalated combos as a separate "Needs another look" panel, not
folded into the day-by-day list. See
[Decisions.md](Decisions.md#spaced-repetition--maintenance) and
[Repertoire-Lifecycle.md#revival-auto-triggers](Repertoire-Lifecycle.md#revival-auto-triggers)
for the design and decision record.

**`computeRevivalPlan` is deliberately a distinct, simpler function, not
an adaptation of `computeTimeline`.** `computeTimeline`'s defining
behaviors —
spreading new-chunk introduction across the first half, deferring combos to
the back half, adaptive review offsets keyed off introduction day — all
exist to manage *first-time introduction* of material, which has no
equivalent in revival (everything was already learned once). What's reused
instead are the same underlying primitives `computeTimeline` itself is built
on (`generateAllChunks`'s effort-scored chunks/transitions, `EFFORT_TO_MIN`,
`piece.minutesPerDay`) and the same greedy day-packing pattern
`ScheduleFields` already uses elsewhere in this file — not `computeTimeline`
or `getEffectiveTimeline` directly.

A revival plan's `dayNumber` is a **suggested pacing bucket only** — it does
not map onto the main timeline's day numbers, and logging a revival item
does not require "being on" its suggested day. `TodayTab.jsx`'s revival
branch passes the piece's real `currentDay` (the same value its ordinary,
non-revival rendering uses) to every `ChecklistItem` it renders, regardless
of which plan day that item sits under, so session recency math
(`computeAutoConfidence`'s day-since-last-practice decay) stays correct.
There is intentionally no revival-specific
session-day numbering — see
[Data-Model.md](Data-Model.md#known-simplifications-worth-knowing-about) generally for why this
codebase avoids parallel data model concepts.

#### The reassessment panel (Pass 87, folded into Today's Practice by Pass 88)

`ReassessSequencePanel` (`components/tabs/revival/`) is the whole UI for
"rate your confidence on each chunk" — `TodayTab.jsx`'s revival branch
renders it (`RevivalTab.jsx` rendered it through Pass 87; that component no
longer exists), passing `chunks={revivalBaseChunks}` — practice chunks
only, **not** the broader `revivalItems` (practice chunks + transitions)
`computeRevivalPlan` above still reads. A transition still gets scheduled
for practice in the generated plan; it's just not individually walked and
Quick-rated during reassessment — a same-session follow-up, once it came up
that a transition (labelled "Review" elsewhere in this same UI) was showing
up as something to rate, which wasn't the intent. See
[Decisions.md](Decisions.md#revival) for the full reasoning, including a
related-but-separate bug this surfaced and fixed along the way (a
`relatedChunkPool` prop feeding a "Related chunks" field) before that field
was itself removed outright, same session, on direct follow-up — this
panel has no "Related chunks" field at all as of that follow-up; ordinary
(non-revival) Piece Map's own field of the same name is a separate render
path, untouched either way. It owns its own selection state (`selected`, initialized to the
first not-yet-rated chunk via the same `isManualConfidence` check
`TodayTab` uses for `ratedCount`, itself also now computed off
`revivalBaseChunks`) and shows exactly one chunk's detail at a time — no
grid of cells, no modal-over-grid. Before Pass 87 this same one-chunk-at-a-time UI was a mode
flag (`sequentialMode`) threaded through `PieceMapTab`, the ordinary Piece
Map component, sharing (and conditionally hiding) most of its markup; that
sharing is gone. `PieceMapTab` no longer accepts `sequentialMode`,
`initialSelectedId`, `onFinishSequential`, or `hideHeader` at all.
`onFinishReassessment` (`App.jsx`) computes and stores the revival plan in
the same call as of Pass 88 — see [Decisions.md](Decisions.md#revival)
for the mechanics; nothing about this panel's own props or
behavior changed to make that true, it's purely a change to what its
`onFinishReassessment` callback does.

Two small pieces of UI exist only here, not in `PieceMapTab`:

- A **segmented progress bar** — one small block per chunk in `chunks`,
  rendered directly (not derived through any new helper function): filled
  when `isManualConfidence(c, piece.progress)`, unfilled otherwise. This is
  the same boolean `ratedCount`/`firstUnratedId` already check, just
  applied per-chunk instead of summed — deliberately a real per-chunk
  grid, not a percentage-width bar, so "which specific chunks are left" is
  legible from the bar itself, not just the count next to it.
- A **"Progress" modal** — a second, independent `.modal-overlay`/`.modal`
  (not layered over any grid), opened by a small grid-icon button next to
  the bar. One square per chunk, background `DIFFICULTY_META[c.
  difficultyLabel].color` (the same per-difficulty color used by
  `Manuscript.jsx`'s strip and the Wizard/Settings difficulty grid — see
  [`CLAUDE.md`](../CLAUDE.md)'s Pass 52 entry for why that's a color, not
  the neutral-gray Pass 86 icon), full opacity plus a black checkmark once
  rated, the same color at reduced opacity with no checkmark when not.
  Deliberately no in-cell measure-range numbers at any chunk count — the
  range is available on hover (`title={formatRange(...)}`) instead, one
  rule regardless of piece size rather than a size-dependent threshold.
  Clicking a square calls the same `changeSelected` used by Previous/Next/
  Related-chunk links, so the assessment-timer leaving-guard (next
  paragraph) fires before the jump, and closes the modal only if the guard
  actually allows the jump to happen.

The assessment timer (Pass 76), its cross-tab risk reporting
(`onAssessmentTimerRiskChange`) and the leaving-guard it feeds
(`onConfirmLeaveAssessmentTimer`, owned by `App.jsx`) are unchanged in
mechanism — they just live in `ReassessSequencePanel` now instead of
`PieceMapTab`'s `sequentialMode` branch. See
[Decisions.md](Decisions.md#revival) for the full design writeup on this
pass, including a pre-existing gap (an unwired "Clear, resume review"
button) that was found and deliberately reproduced rather than fixed.

#### Surfacing revival on Master Agenda (highest-priority items)

Master Agenda's Revival subtab shows chunk-level detail, matching the
granularity of its other two subtabs — but it **cannot show "today's
work,"** and this is the load-bearing consequence of the paragraph above.
The learning and maintenance subtabs can, because a learning plan is dated
(day 1, day 2, day 3) and due-ness is a calendar comparison. A revival
plan is neither: its day numbers are pacing buckets, and everything in it
is loggable any day in any order. There is no "today's revival measures"
to compute.

It therefore surfaces the **highest-priority items**, labelled *Start
here* rather than with a date-implying tag. The first plan day already
*is* the top-priority block, since `computeRevivalPlan` sorts flagged
first, then weakest confidence, then packs greedily to the daily budget —
so this is `planDays[0].itemIds`, run through the same `mergeRanges` the
other subtabs use to collapse adjacent chunks into contiguous measure
ranges.

Which plan it reads depends on whether one exists yet:

- **Plan generated** → the **stored** `piece.revival.plan.days`, so Master
  Agenda agrees with what Today's Practice's revival branch displays
  (`RevivalTab.jsx` through Pass 87; folded into `TodayTab.jsx` by Pass 88)
  rather than silently diverging if progress has moved on since the plan
  was generated.
- **Mid-reassessment** (no plan yet) → a live `computeRevivalPlan(piece,
  chunkSet, currentDay)` call. This works because that function is a pure
  function of `progress` + `chunkSet` and never reads `revival.plan`, so
  it yields the same priority order off partially-reassessed data. The
  card says "Reassessment in progress" above the items.

Revival cards deliberately carry **no time estimate**, and revival minutes
stay out of the "Total planned" banner: that number means committed daily
work, and revival items are explicitly not scheduled to a day. Showing a
time would imply a commitment the plan does not make.

Reassessment itself does not have a dedicated compute function — it *is*
`progress[id].manualConfidence`, set through `ReassessSequencePanel`'s
"Quick rate" row (`CONFIDENCE_PRESETS`, a 5-button fast path over the same
0-100 field) while stepping chunk-by-chunk via Previous/Next/Finish, scoped
to base practice chunks only as of the same-session follow-up described
above. See [Decisions.md](Decisions.md#revival) for why this reuses
`manualConfidence` rather than introducing a separate scale.

### Revival auto-triggers (Pass 7, gated on plan completion since Pass 83)

`computeRevivalTriggers(piece, chunkSet, planComplete)` (`lib/revival.js`)
is what `OverviewTab` calls to decide whether to surface the "This piece
might be due for a revival" banner. It checks three independent
conditions — see
[Repertoire-Lifecycle.md#revival-auto-triggers](Repertoire-Lifecycle.md#revival-auto-triggers)
for the full design and [Decisions.md](Decisions.md#spaced-repetition--maintenance)
for why they're three separately-checked conditions rather than one
formula — and returns `{ triggered, reasons }`, where `reasons` is every
condition that independently fired (not just the first), each as
`{ key, label }` for direct display.

**Since Pass 83, all three conditions additionally require `planComplete`
to be true** — a third argument the caller passes in (`OverviewTab`
computes `isPlanActuallyComplete(piece, chunkSet, timeline)` before
calling this). Implemented as a single early return
(`if (!planComplete) return { triggered: false, reasons: [] };`) ahead of
all three checks, not three separate gates, since the requirement is now
uniform: revival is "a piece you've already learned that's gone stale,
gone rough, or lost a chunk," not a signal for a piece still mid-learning.
Before this, a piece still mid-learning could trigger this banner via any
of the three conditions — confirmed live, not just reasoned about: a test
piece with 2 chunks flagged `'lost'` and no completed plan still showed
"this piece might be due for a revival" right next to a "Start revival"
button the same pass had already disabled (`OverviewTab`'s own
`planComplete` gate on the button itself). A still-unfinished, quiet piece
gets [`computeAbandonedPlanReminder`](#the-abandoned-plan-reminder-pass-83)'s
message instead, offering reschedule/pause rather than a workflow built
for relearning something already once learned. See
[Decisions.md](Decisions.md#revival) and
[Decisions.md](Decisions.md#open-questions) for what this does and doesn't
resolve of the longer-standing "gate revival entry behind maintenance"
question.

The three conditions themselves, unchanged by the above:

1. **Stop count > 5 on a single logged run-through** — reads
   `progress["__consolidation__"].sessions`, the synthetic run-through log
   Pass 6 added (`handleLogRunThrough`, `App.jsx`).
2. **A combo, or 2+ regular practice chunks, currently flagged `'lost'`** —
   reads the live `progress[id].flag` state across `chunkSet.combos` and
   `chunkSet.practiceChunks` (Pass 6's rough/lost flag). This is a
   current-state check, not a per-run-through log, so it reflects whatever
   is flagged lost right now, however that flag got set. A transition
   flagged lost does not count toward either half of this condition — only
   practice chunks and combos are "regular"/"large" chunks by this
   condition's definition.
3. **60+ days since anything was logged on the piece at all** — reads
   `piece.lastLoggedAt`, a real calendar date (`daysBetweenInclusive`
   against `todayISODate()`), not a plan-day number, since a stale piece
   may be well past its plan's bounded day range. If `lastLoggedAt` is
   `null` (nothing has ever been logged), this condition does not fire —
   it's a fallback for a piece with real but aging activity, not a
   catch-all for a piece with zero data.

`piece.lastLoggedAt` itself is not stamped by this function — it comes
from `computeLastLoggedAt` (`lib/storage.js`), recomputed on every piece
load as the max `loggedDate` across every progress entry's `sessions`,
**including** `"__consolidation__"`'s run-through sessions. Excluding them
was a real bug fixed alongside this pass: before the fix, a piece
practiced only via full run-throughs (no individual chunk sessions) would
have `lastLoggedAt` silently stuck at `null` (or a stale pre-run-through
date) on every reload, since the pre-fix version explicitly skipped that
key when scanning for the most recent session — making condition 3 above
either never fire or fire on stale information for exactly the pieces most
likely to be revival candidates via condition 1. See
[Decisions.md](Decisions.md#spaced-repetition--maintenance) for the fuller
account.

The banner itself is suppressed whenever `piece.revival.active` is
already true — `OverviewTab` already shows "Continue revival" in that
state, so there's nothing to additionally suggest.

## Focus spots (v1)

**Experimental, Pass 91.** See
[Data-Model.md](Data-Model.md#focus-spots-v1) for the `TroubleSpot` shape
and the two entry points that create one. This section is the mechanism:
how an unresolved spot changes what `computeTimeline` does.

### `focusSpotGate` — the one predicate everything else reads

`focusSpotGate(entry)` (`lib/scheduling.js`) is a pure read off a chunk's
own `progress` entry:

```js
{
  unresolved,          // TroubleSpot[] — every spot on this chunk that
                        // isn't resolved yet
  allResolved,         // boolean — true only when troubleSpots.length > 0
                        // AND every one of them is resolved. The length
                        // check is load-bearing: [].every(...) is
                        // vacuously true in JS, so without it, an ordinary
                        // chunk that has never had a trouble spot at all
                        // would read as "just resolved" too.
  gatesIntroduction,    // boolean — true when `unresolved` contains at
                        // least one spot with fromSetup: true.
}
```

Every other piece of this mechanism — `computeTimeline`'s introduction
skip, the Daily Practice "paused" display, the Focus Spots panel's own
contents — calls this one function rather than re-deriving the same check.

### Why `fromSetup`, not "was this chunk already introduced"

The pass's own requirement is two-sided: a spot flagged **before**
introduction must hold the chunk back entirely (no day, no
`introducedDay`); a spot discovered **after** introduction must never
retroactively pull an already-scheduled chunk back off the plan. The
obvious-looking implementation — check whether the chunk currently has an
`introducedDay` before deciding whether to gate it — doesn't work:
`chunkSet`/`timeline` are pure derivations, recomputed from scratch on
every render (CLAUDE.md), so `computeTimeline` has no memory of what it
computed last time to compare against. A chunk introduced on day 5 that
picks up a spot on day 9 would, under a purely-current-state rule, simply
vanish from `introducedDay` on the very next recompute — exactly the
retroactive removal the pass says must not happen.

The two entry points resolve this for free, once the distinction is
captured at creation time instead of re-derived later: a spot can only
ever be created via the Wizard (before the piece has any practice history
at all) or via a chunk's own Daily Practice card (which, by construction,
only exists once that chunk is already on the schedule). `fromSetup` just
records which one happened. `computeTimeline` never has to ask "was this
chunk already introduced" — it only ever asks "was this specific spot
flagged at setup," which is a fact fixed forever at creation, not
something that has to be reconstructed from a stateless recompute.

### The introduction-skip itself

Inside `computeTimeline`, before any placement math runs:

```js
troubleSpotGatedIds = { chunk ids where focusSpotGate(...).gatesIntroduction }
troubleSpotResolvedIds = { chunk ids where focusSpotGate(...).allResolved }
introducibleChunks = practiceChunks.filter(not in troubleSpotGatedIds)
```

`introducibleChunks` — not raw `practiceChunks` — is what the front-half
effort-spreading boundary math (rule 1,
[#timeline--scheduler](#timeline--scheduler)) is computed against, and
what's fed into `sortPracticeChunksForIntroduction`. A gated chunk's
effort never eats into the budget every other chunk is being spread
across, and it simply never appears in `introOrder`, so it never receives
a day or an `introducedDay` — "no day, no introducedDay" falls out of the
filter, not a separate skip branch inside the placement loop itself.

`troubleSpotResolvedIds` is passed straight into
`sortPracticeChunksForIntroduction` as the tier-0 set Pass 89 built a slot
for but left permanently empty (["Introduction order is
difficulty-first"](#timeline--scheduler)) — a chunk whose spots have all
just resolved sorts ahead of even the hard-chunk tier on its very next
recompute. Nothing about the sort itself changed; only what populates
that one input.

### Transitions and combos: gated by `troubleSpotGatedIds`, not by a missing `introducedDay`

A transition or combo touching a gated chunk must not be placed either —
otherwise a "Review" tile would show up on the schedule connecting to
content that isn't anywhere else in the plan. The natural-looking guard
("skip if either linked chunk lacks an `introducedDay`") is wrong, and
was caught by the existing test suite while building this: a rescheduled
remainder's `linkedIds` can already point at a chunk that's been fully
completed and filtered out of `practiceChunks` entirely, for a reason
that has nothing to do with trouble spots — and the `|| sectionsEndDay`
fallback on the very next line exists specifically so that "stuck"
transition still gets placed instead of stranded (three pre-existing
tests in `test/scheduling.test.mjs` cover exactly this and failed
immediately under the missing-`introducedDay` version of this guard). The
fix checks `troubleSpotGatedIds.has(...)` directly instead — targeted at
the one real cause, leaving the pre-existing "stuck connector" fallback
completely untouched. See that test file's own
`[Pass 91, experimental v1]` describe block, including a test that pins
the stuck-connector fallback directly, not just via the three tests that
happened to already cover it.

The whole-piece consolidation day (rule 6) is filtered the same way —
`introducibleChunks`, not `practiceChunks` — since a chunk that's never
been introduced has nothing to "play through" yet.

### Resolution: minutes logged, then one gate

A focus spot's own practice card (`FocusSpotCard.jsx`, rendered by
`FocusSpotsPanel` in `TodayTab.jsx` — one card per unresolved spot, not
one per chunk, so a chunk with two open spots shows two cards) is
minutes-based, not reps/BPM-based: a timer, and a single prompt, "Can you
play this cleanly at a low tempo yet?" "Not yet, log time" (originally
labeled "Log time" — renamed same-session, before this ever shipped, per
direct request) calls `handleLogFocusSpotTime` (`App.jsx`), which just
appends a session to that spot's own `sessions` array — never touches the
parent chunk's `sessions`, `stage`, or anything else `computeConfidence`/
the ladder reads. "Yes, log BPM" (originally "Achieved / Doable") prompts
for the clean BPM and, on confirm (`handleResolveFocusSpot`), sets
`resolved`/`resolvedBpm`/`resolvedAt` on that one spot.

**Same-session follow-up: neither action is reachable until a minimum
practice time is met.** `piece.troubleSpotDefaultMinutes` (Settings/Wizard,
default 5 for a piece created after this follow-up, `min={1}` enforced in
both editors so it can never be 0) sets a floor both buttons check —
`currentSeconds() >= requiredMinutes * 60` — checked against whichever is
larger, the running timer's live elapsed time or a manually-typed "minutes
practiced" value (both already fed through the same `currentSeconds()`
this component already used). Below the floor, both buttons are disabled
with an explanatory tooltip and a "Practice for at least N minutes before
logging" line. The timer display itself counts *down* toward the target
while below it, then flips to counting *up* past it once met, so it's
always showing something meaningful — time still needed, or total time
actually spent. Raised directly by the user, who pointed out that without
this, "Yes, log BPM" could resolve a spot — and permanently seed the
parent chunk's `practiceBPM` from it (see below) — off zero seconds of
actual drilling; closing that gap was the entire point of the gate.

**Also same-session follow-up: the checkbox on the card's own head row
(shows once `loggedToday` — any session logged today — is true) is a real
undo control, not decoration.** Clicking it (`handleUnlogFocusSpotTime`,
`App.jsx`) clears *every* session logged today for that spot, not just the
most recent one — found and fixed after the first cut (removing only the
latest entry) left the checkbox looking stuck checked whenever a second
time-log had already happened the same day, since `loggedToday` only cares
whether *any* session exists for today, not which one. One click now
always fully unchecks it, regardless of how many times time was logged
that day.

If that was the chunk's last unresolved spot, the same handler additionally
seeds the chunk's own `progress[id].practiceBPM` — the "hands the spot to
the existing tempo-ladder machinery" the pass calls for — as the **minimum**
`resolvedBpm` across every spot on the chunk (conservative: the chunk as a
whole can only go as fast as its slowest cleared spot), and only when
`practiceBPM` isn't already set. This is a direct seed, the same rule
`handleLogSession` already uses for a chunk's first-ever real session
(`practiceBPM` is seeded from whatever the learner actually logs the first
time they touch a chunk) — not a `computeLadderAdvance` call, since no
rep/pass-fail outcome is being judged here, only a tempo. `stage` stays
`null`; the chunk's very next *real* logged session is what actually puts
it on the ladder for the first time, same as any other never-logged
chunk, just starting from a non-null `practiceBPM` instead of guessing.

### Display: gated vs. paused

`FocusSpotsPanel` renders a card for every unresolved spot on every
practice chunk, keyed off `piece.progress` directly — not off
`timeline.days[]` — which is what makes a gated chunk's drill reachable
even though the chunk itself is nowhere in any day's checklist. Each
card's `gated` prop (`timeline.introducedDay[chunk.id] == null`) is
display-only: it only changes the bottom note's wording ("will be
introduced" vs. "will resume") — the actual scheduling consequence
already happened inside `computeTimeline` by the time this renders.

On the chunk's own Daily Practice card (`ChecklistItem.jsx`), an
unresolved spot — regardless of `fromSetup` — suppresses the card's
regular practice UI (requirement line, timer, log inputs, the log button,
**and the leading checkmark "mark done" button** — see the same-session
follow-up below; the first four are simple conditional rendering, but the
checkmark button sits outside all of it and needed `isPaused` folded
directly into `canLog` to actually block it) in favor of a `.paused-note`,
the same suppression-without-removal treatment `needsRelearning` already
gets on an in-progress chunk's review, plus the card itself carrying a
`.paused` class (dashed border, tinted background). "+ Add a focus spot"
itself only shows on a chunk that ISN'T already paused, has
`chunk.kind === "section"` (never on a transition/combo card), and only
while `piece.troubleSpotsEnabled`.

### Same-session follow-up: position-based reassociation

**A spot's chunk association is no longer purely an id it happens to be
nested under.** `position` is now required and validated —
`parseMeasurePosition(text, totalMeasures)` (`lib/utils.js`) parses "24",
"24a" (a trailing letter is accepted but not itself meaningful — only the
numeric measure(s) matter), or "24-25" into `{start, end}`, rejecting
anything that doesn't parse or falls outside the piece's own measures. The
parsed numbers are stored on the spot as `startMeasure`/`endMeasure` at
creation time (both entry points — Wizard's `FocusSpotsStep`,
`ChecklistItem`'s inline form — call the same function, so they can't
drift into accepting different formats) and re-derived on edit (the
Wizard's own edit path is the only one that currently supports editing an
existing spot).

`reassociateTroubleSpots(progress, practiceChunks)` (`lib/chunking.js`)
uses that measure as ground truth: for every spot nested anywhere in
`progress`, it finds whichever CURRENT chunk's `[start, end]` range
actually contains `spot.startMeasure`, and moves the spot there if that's
not where it already is — falling back to leaving it under its current id
untouched if no chunk contains it at all (the piece itself got shorter) or
the spot has no `startMeasure` to check (data from before this validation
existed, unrecoverable from its own position text either). Returns the
same `progress` reference when nothing needs to move, so a caller can tell
cheaply whether anything changed.

This is a deliberately narrower, more precise tool than
`migrateOrphanedProgress` (`lib/chunking.js`, existing): that function
reattaches a *whole* progress entry (sessions, `doneDays`, `practiceBPM`,
and any nested `troubleSpots` along with it) by whichever new chunk has
the greatest *measure-range overlap* with the old one, and only even
considers an id that's disappeared from the new chunk set outright. It
can't catch — and was never meant to catch — an id that's still present
but now covers different measures: chunk ids are `c${start}`, so
`customChunkSize` 8 → 4 produces a "c9" under both chunkings, at measures
9–16 then 9–12. An existence check alone reads that as continuity;
`reassociateTroubleSpots` checks each spot's own measure instead, so a
spot at measure 14 correctly moves off a "c9" that still exists but no
longer contains it. `reassociateTroubleSpots` only ever touches the
`troubleSpots` array itself, never the rest of an entry's fields — at the
two call sites that matter (below), `migrateOrphanedProgress` (or nothing,
in the Wizard, where there's no "old piece" to diff against yet) already
ran first and settled where the bulk of an entry belongs; this is a
second, spot-precise correction on top, not a replacement.

Three call sites:

1. **`Wizard.jsx`**, reactively — a `useEffect` keyed on
   `chunkSet.practiceChunks` re-associates `draft.progress` on every
   change, so the Focus Spots step is always showing what's actually
   there even if the learner backtracks and changes `totalMeasures` or
   chunk size after already adding spots — not just fixed invisibly once
   the wizard finishes.
2. **`App.jsx`'s `handleSavePiece`** (a Settings edit) — chained right
   after `migrateOrphanedProgress`, against the *edited* piece's real,
   post-save chunk set.
3. **`validateAndMigratePiece`** (`lib/storage.js`), unconditionally on
   every load — a defensive third pass that self-heals a piece already
   left mismatched from before this fix existed, or a hand-edited import,
   with no user action required. Guarded on
   `Array.isArray(migrated.measureDifficulty)` specifically: unlike every
   other field this migration backfills, `measureDifficulty` itself was
   never defaulted here (nothing needed it before), and calling
   `generatePracticeChunks` without it throws — caught by the existing
   test suite (four unrelated, pre-existing tests failed) before this was
   ever treated as working.

A spot saved before this validation existed gets a best-effort recovery of
`startMeasure`/`endMeasure` on migration — `backfillSpotMeasures`
(`lib/storage.js`) re-parses the spot's own already-stored `position` text
the same way a new spot's position is validated at creation. A spot whose
old text was genuine free text (or empty) simply keeps no `startMeasure` —
nothing to recover, not an error, and `reassociateTroubleSpots` already
treats that case as "leave it exactly where it is."

### Piece Map: focus spots linked to Today's Practice (Pass 96)

The chunk-detail modal's "Related chunks" field moved up to sit directly
under the card details (`detailStats`) — it used to share that spot with
a "Run-through flag" field, which moved down to sit directly above the
Current BPM/Target BPM row instead, keeping the button itself (its own
text already says what it does at every state — `FLAG_LABEL`) but
dropping the redundant "Run-through flag" span above it. Related chunks
and a new Focus spots field now sit side by side in a `.related-focus-row`
(App.jsx CSS) — each a normal `.field`, `flex: 1 1 180px`, wrapping to a
stacked layout only once the modal is too narrow to fit both floors side
by side. Either field is simply omitted (not rendered as an empty column)
when it has nothing to show, so the other one fills the row alone —
`(relatedChunks.length > 0 || focusSpots.length > 0)` gates the row
itself, and each `.field` inside it is gated independently. `focusSpots`
is `selectedEntry.troubleSpots || []`, gated on `selectedChunk.kind ===
"section"` first — a transition or combo can never carry spots (Pass 91),
so this is a `kind` check, not just an emptiness check, even though the
two happen to coincide today.

Each spot row shows its name, its position tag (`m. {spot.position}`,
mono — the same format `FocusSpotCard`/`ChecklistItem`'s own inline
add-spot form use), and Open/Resolved. It's a link to that spot's task on
Daily Practice, using the same App.jsx state (`scrollToOnArrival`) and
effect `focusTargetDateOnSettings` already established the pattern for:
set a flag, navigate, then scroll-and-briefly-highlight (`.arrival-
highlight`, a `box-shadow` pulse — not `background`/`border-color`, both
of which are already meaningful state on these cards) once the target tab
has actually re-rendered, since Today's Practice mounts fresh on every
navigation into it and the target DOM node doesn't exist until then.
`onSelectDay` (`handleSelectDay`, App.jsx) gained an optional second
argument, `scrollTargetId`, defaulted to `null` and always set (not only
when truthy) so every *other* caller of the same prop (Timeline, Master
Agenda, Overview, Week view) reliably clears a stale target left over from
an earlier focus-spot click instead of only doing so when it happens to
pass one of its own.

- **Open spot:** always `onSelectDay(null, "focus-spot-{spot.id}")` — real
  today, no other day is meaningful for `FocusSpotsPanel` (it isn't scoped
  to a single day). `FocusSpotCard` carries that id on its own root
  element.
- **Resolved spot:** `findNextScheduledDay(piece, timeline, chunkId,
  realCurrentDay)` (`lib/history.js`) — a thin wrapper around
  `findNextOccurrenceDay`, kept as its own function specifically so this
  distinction can carry a regression test: that function searches strictly
  *after* its `afterDay` argument, so returning "today, if the chunk is
  scheduled today and not yet logged" needs `realCurrentDay - 1`, while
  "today's occurrence is already logged, so skip to the next one" needs
  `realCurrentDay` itself (checked via `doneDays.includes(realCurrentDay)`).
  A `null` result (searched the live, bounded `timeline.days`, found
  nothing) renders the spot as plain text plus the same muted line
  `ChecklistItem`'s own historical card already uses verbatim ("Not
  currently scheduled again within this plan.") — deliberately no
  live-due-review fallback in v1. Otherwise, `onSelectDay(day ===
  realCurrentDay ? null : day, "checklist-item-{chunkId}")` —
  `ChecklistItem`'s root element carries that id (a known, accepted
  imperfection: "All Tasks" view renders one `DayChecklist` per plan day
  and can legitimately show the same chunk more than once, which would
  repeat the id there; the link always lands on the default Day view,
  where it's unique).
- **Mid-revival** (`isInRevival(piece)`): every spot renders as plain text,
  no link — Today's Practice shows neither a day view nor the Focus spots
  panel while a revival is active (`TodayTab.jsx`'s own `isInRevival`
  short-circuit), so there is nowhere for either target to land.

Scope stays display plus navigation: `PieceMapTab` gained exactly three
new props (`timeline`, `realCurrentDay`, `onSelectDay`) and no handler for
adding, resolving, or deleting a spot — that still only happens from a
chunk's own Daily Practice card or the Wizard's Focus spots step, matching
CLAUDE.md's existing "Piece Map is display-only for this feature" scope.
Leaving the Piece Map tab entirely closes the chunk modal on its own
(`selected` is this component's own local state, and the whole component
unmounts on tab switch — no explicit close call needed, same as Today's
Practice's `viewMode` resetting on every fresh mount elsewhere in this
same pass).

## Splitting a chunk (Pass 97)

A learner can split any base practice chunk (`kind: "section"`) of 2 or
more measures into two independent chunks from Daily Practice's "Split a
chunk" panel — at the chunk's own midpoint, no undo. See
[Data-Model.md](Data-Model.md#the-piece-object) for `piece.chunkSplitPoints`
itself; this section is the mechanism.

### The boundary model: split points are just extra chunk boundaries

`generatePracticeChunks` (`lib/chunking.js`) used to step a uniform
`chunkMode`/`customChunkSize` grid from measure 1. As of this pass, it
merges that uniform grid with `piece.chunkSplitPoints` into one sorted,
deduped boundary set before building chunks — a split point that happens
to already coincide with the uniform grid (see `survivingSplitPoints`
below) is then just a harmless no-op, not a special case the placement
loop has to know about. Everything downstream (transitions, combos,
`computeTimeline`, `getEffectiveTimeline`) reads `generatePracticeChunks`'
output exactly as before; none of it knows a chunk was ever split.

### The midpoint, and why the first half never changes id

`computeSplitMeasure(chunk)` returns `chunk.start + Math.floor(chunk.measureCount
/ 2)` — the **floor**, not the ceiling, so the extra measure on an odd
count lands on the **second** half (5 measures → 2+3, matching CLAUDE.md's
worked example exactly: mm. 9-12, a 4-measure chunk, splits at measure 11
into 9-10/11-12). This was caught and fixed during this pass's own
test-writing: an initial `Math.ceil` implementation silently produced 3+2
instead of 2+3 for every odd-length chunk, only surfacing once a test
encoded the pass's own explicit example.

Because a chunk's id is always `c${start}` (`generatePracticeChunks`), and
the first half's start measure never moves, **the first half keeps the
parent's own id — only the second half is ever a new one.** This is the
single fact the rest of the mechanism leans on: the first half's entire
`piece.progress` entry, session log included, simply continues to exist
under the same key it always had, with zero migration needed. Only the
second half needs a freshly-created entry at all.

### `splitPracticeChunk` — the carry-over

`splitPracticeChunk(piece, chunkId)` (`lib/chunking.js`) is the pure
function App.jsx's `handleSplitChunk` calls inside `updatePiece`. Returns
`null` if `chunkId` isn't a currently-splittable base chunk (`canSplitChunk`
— `kind: "section"` and `measureCount >= 2`; a 1-measure chunk is the
smallest this app allows and is never offered). Otherwise:

- **The second half's progress entry** is built by spreading the parent's
  existing entry and overriding two fields: `sessions: []` (stays
  exclusive to the first half, so practice-time totals and session counts
  are never double-counted) and `troubleSpots` (omitted — handled
  separately below). Everything else — `doneDays`, ladder state
  (`stage`/`consecutivePasses`/`practiceBPM`/`nextDueDate`/etc.), BPMs,
  `manualConfidence`, the rough/lost `flag` — is copied as-is. `doneDays`
  being copied (not reset) is deliberate: it's what makes the second half
  correctly read as "already touched" everywhere `computeScheduleStatus`
  checks `doneDays.length > 0`, regardless of where the freshly-recomputed
  timeline decides to place its own `introducedDay` — see the reschedule-
  marker section below for why that matters.
- **Focus spots** are re-homed by the existing `reassociateTroubleSpots`
  (`lib/chunking.js`, Pass 91) — not duplicated onto both halves. The
  parent's own entry (still under the first half's unchanged id) keeps its
  original `troubleSpots` array untouched going in; `reassociateTroubleSpots`
  is what moves each spot to whichever of the two new chunks actually
  contains its `startMeasure`, the same mechanism that already handles a
  chunking-scheme edit reshaping which chunk a spot belongs to.
- **A combo anchored to the parent's own id starts fresh.** The first half
  keeps that id, but its neighbor context has changed — its immediate
  "next" chunk in `practiceChunks`' own array order is now the second
  half, not whatever used to follow the whole original chunk — so a combo
  `generateComboChunks` recomputes at that same id post-split describes a
  structurally different block than whatever history, if any, was logged
  against it before. `splitPracticeChunk` deletes `progress["x_" +
  firstHalfId]` unconditionally (a no-op if nothing was there) so a
  recomputed combo at that id never silently inherits stale history purely
  from the id happening to collide.
- **The one cheap connector exception**: the seam between the second half
  and whatever follows it (`t_{secondHalfId}_{nextId}`) covers the exact
  same measures the parent's own seam-to-next
  (`t_{firstHalfId}_{nextId}`) did whenever the second half is 2+
  measures — `generateTransitionChunks`' span-2 formula anchors to
  `max(a.start, a.end - 1)`, which is unchanged by the split as long as
  the second half's own `end` matches the parent's (always true) and its
  `measureCount >= 2`. Checked by literally computing both transitions
  (old, off the pre-split chunk set; new, off the post-split one) and
  comparing `start`/`end` directly, rather than asserting the condition
  algebraically — a 1-measure second half's seam genuinely shifts by one
  measure and must NOT inherit the old session. When the ranges match, the
  old transition's progress is *moved* (copied to the new id, deleted from
  the old) the same way `migrateOrphanedProgress` already moves reattached
  practice-chunk progress. Every other connector — the new seam between
  the two halves, a combo anchored to the second half — simply has no
  progress entry at all post-split, which is what "starts fresh" means in
  practice: there's nothing to delete or avoid inheriting, since nothing
  ever pointed at that id before.

### The reschedule-marker chain

Splitting a chunk is structurally identical to any other chunk-id-
regenerating edit (it changes what `generatePracticeChunks` produces), which
is exactly the case `App.jsx`'s `handleSavePiece` normally responds to by
nulling `rescheduleMarker` outright. A split does **not** do that — nulling
would discard real reschedule history for no reason a split actually
requires. Instead, `handleSplitChunk` re-snapshots the marker fresh from the
pre-split state, the same way a pacing-only Settings edit already does
(`computeRescheduleRemainder(piece, chunkSet, timeline)`, chained via
`previous: piece.rescheduleMarker || null`).

That alone isn't sufficient, though. A `rescheduleMarker.remainingChunkOrder`
is a frozen historical snapshot — a list of ids that were untouched *as of
that reschedule*, looked up against the **current** chunk set every time
`computeEffectiveTimeline` (`lib/scheduling.js`) walks the `previous` chain.
Once a chunk is split, the parent's id still resolves to a real chunk (the
first half, just smaller) at every layer of that chain — so an ancestor
marker that still lists the parent will keep scheduling the first half
alone, with no way to know the second half exists at all, unless something
tells it. `insertSplitHalfIntoMarkerChain(marker, firstHalfId, secondHalfId)`
(`lib/scheduling.js`) is that something: it walks the whole `previous`
chain and, in every marker whose `remainingChunkOrder` lists the parent,
splices the second half's id in immediately after it. A layer where the
parent was already touched as of that snapshot (not listed at all) is left
completely untouched — there's nothing to insert after, and nothing needs
fixing there, since a touched chunk was never going to be re-placed by that
layer's own `computeTimeline` call anyway.

Confirmed live, not just by unit test: on a piece rescheduled twice (two
markers in the chain, both still listing an untouched chunk `c5`), logging
and then splitting `c5` produced exactly `["c5", "c7", "c9", "c13"]` in
*both* ancestor markers' `remainingChunkOrder` — `c7` (the second half)
spliced in right after `c5` in each, with `asOfDay` and
`remainingConnectorIds` in both markers otherwise untouched. The freshly
re-snapshotted top marker itself didn't list `c5` at all (it had just been
touched today), so no insertion happened there — correct, since a touched
chunk was never going to be scheduled by that layer regardless.

**For a piece with no `rescheduleMarker` at all, none is created.**
`handleSplitChunk` only computes and patches a marker when
`piece.rescheduleMarker` is already truthy; otherwise the split leaves it
untouched (i.e. still absent). A never-rescheduled piece's timeline is
just `computeTimeline(piece, chunkSet)` — a pure, always-fresh derivation —
so both halves get placed by the same effort-spreading/difficulty-tiering
algorithm as any other chunk-set change (the same thing that already
happens on an ordinary `customChunkSize` edit). The second half's copied
`doneDays` is what keeps this safe even though its own freshly-computed
`introducedDay` can legitimately land anywhere in the plan: `computeScheduleStatus`
only ever counts an **untouched** chunk as missed, and the second half
isn't one. Confirmed directly: `computeScheduleStatus`'s `missedCount` is
identical before and after splitting an already-practiced chunk on a
never-rescheduled piece — see `test/scheduling.test.mjs`'s `"never
rescheduled"` test.

### Interaction with a later Settings structure edit

`splitPointsAfterStructureEdit(oldPiece, newPiece)` (`lib/chunking.js`)
decides which existing split points a Settings edit to `totalMeasures` /
`chunkMode` / `customChunkSize` keeps and which it loses; `App.jsx`'s
`handleSavePiece` acts on the result, and only shows a `window.confirm`
(naming the specific splits) when at least one is actually lost. It first
narrows to points that meant something *before* the edit (a stale or
already-on-the-grid point was a no-op and is never reported lost), then:

- **Chunk step unchanged** (only `totalMeasures` moved, or `auto` → `custom`
  4): the uniform grid didn't move, so every existing chunk and split stays
  exactly where it is and the added measures just extend the grid — 16 → 23
  with step 4 adds one full chunk (17–20) and a 3-measure remainder
  (21–23), touching nothing else. Only a split that's no longer a legitimate
  midpoint on the new grid is lost (`validSplitPoints`): one past a
  shortened end, or one inside a short last chunk that the new measures then
  lengthen (14 measures, split 13/14 → growing to 20 makes that chunk
  13–16, whose midpoint is 15). Note this is the existing grid behavior, not
  something splits add: growing a piece whose last chunk was short extends
  that chunk (same id) rather than leaving it and starting a new one.
- **Chunk step changed**: the old grid is gone, so a split survives only if
  the new grid already lands on that exact measure (`survivingSplitPoints`) —
  the common 4 → 2 resize keeps every midpoint split (a midpoint of a
  4-measure chunk is on a 2-measure grid), silently; 4 → 3 can't reproduce
  them, so they're dropped with the warning. Deliberately never remapped or
  guessed at, matching `migrateOrphanedProgress`'s precedent.

Unchanged and separate from splits: a `totalMeasures`/`chunkMode`/
`customChunkSize` edit still clears `rescheduleMarker` (`CHUNK_STRUCTURE_FIELDS`,
`handleSavePiece`), as it did before this pass.

### Load-time self-heal: `validSplitPoints` (not `survivingSplitPoints`)

The save-time check (`splitPointsAfterStructureEdit`) only runs when a Settings
edit changes `totalMeasures`/`chunkMode`/`customChunkSize`, but a piece can also
arrive with stale split points another way: a backup import
(`mergeImportedPiece` picks each field independently by recency, so one
device's split points can land next to the other device's chunk size), or a
hand-edited file. So `validateAndMigratePiece` (`lib/storage.js`) also
re-checks `chunkSplitPoints` on **every load** — and immediately after a backup import, since both import paths in `App.jsx` (merge into an existing piece, and add as a new piece) call it too — via `validSplitPoints`
(`lib/chunking.js`), running *before* the focus-spot reassociation and the
minutes-mode day count — both derive things from the chunk shape, so they
must see the healed one.

**The two predicates answer different questions and must not be swapped.**
`survivingSplitPoints` asks "does a *new* grid reproduce this measure on its
own" — right for a resize, where the old grid is gone. A real split is by
definition *not* on the uniform grid (it's an extra boundary), so using that
rule at load time would clear every legitimate split on every reload.
`validSplitPoints` asks "could the app itself have produced this set on the
piece's *current* grid": splits are only ever made at a chunk's midpoint
(`computeSplitMeasure`) and a half can only be split after its parent, so a
legitimate set is a downward-closed tree of midpoints inside each
uniform-grid chunk. It walks each grid chunk, keeps the midpoint only if
stored, and recurses into both halves; anything the walk never reaches (a
point from a different grid, a deep point missing its parent, a point
already on the grid, one past the last measure) is dropped. A stale point
that happens to *look* like a valid midpoint of some current chunk can't be
told apart from a real one and is kept — harmless, it yields an ordinary
midpoint-shaped pair. Silent, no dialog: there's no single user action to
confirm, and leaving an impossible chunk shape in place is the alternative.
A property test asserts every point `splitPracticeChunk` itself produces,
split all the way down, is accepted — the two can't drift apart.

### The panel: which chunks are offered

`TodayTab.jsx` builds `splitEligibleChunks` from the same "today's practiced
items" set `ReassessPanel` already uses (`todaysIds` filtered to those with
today in `doneDays`), narrowed to `kind: "section"` with `measureCount >= 2`
(`canSplitChunk`, `lib/chunking.js`). `SplitChunkPanel`
(`components/tabs/today/`) renders **nothing at all** when that list is empty —
no empty-state message (a shown-but-empty panel was judged more confusing than
none, on review of the mockup). It sits below `ReassessPanel` in the regular
view only: revival is an early return above it, and it's explicitly excluded
from Interleaved mode (`viewMode !== "interleave"`), unlike `ReassessPanel`.
Two consequences worth knowing, both inherited from sharing `todaysIds`
rather than added by this pass: "today" here is the day being *viewed*
(`todaysDayNumber` — the browsed day, or the real elapsed day once past the
plan), so paging to a past day offers the chunks done on that day, same as
`ReassessPanel`; and a chunk practiced that day but no longer in that day's
*live* schedule (it shows only as a Pass 90 historical card) isn't offered at
all — seen live right after splitting: the two new halves became historical
cards and the panel disappeared.

### Piece Map: showing which chunks came from one split

`computeSplitDisplayGroups(gridChunks, chunkSplitPoints)` (`lib/chunking.js`)
lays the grid out as render slots: a lone chunk, or a `{ first, second }` pair
for two chunks whose shared boundary is one of the piece's split points.
`PieceMapTab` draws a pair inside one dashed `.map-cell-group` box spanning two
grid columns (hover title "Split from one original chunk"); every cell inside
is the ordinary cell, so click-to-open-the-detail-modal and all per-cell marks
are unchanged. **Derived live, not persisted** — it reads the same
`chunkSplitPoints` list `generatePracticeChunks` already consumes, so the
halves themselves still carry no "I was once one chunk" data. A chunk can be
shown paired with only one neighbor: a chunk that was re-split sits at two
split boundaries at once, and the *smaller* (earlier) split point's pairing
wins while the other neighbor is left standalone — a cosmetic simplification
of a two-box visual that can't show a three-way grouping, not a data issue.
An unsplit piece renders byte-for-byte as before. This is display only:
there's still no way to *un*-split from Piece Map (or anywhere).

## Technique practice engine (Pass 99)

Built in Pass 99; saved and wired up in Pass 100, on screen since 101.
`src/lib/technique.js`, pure functions with no clock: every function that
needs a date takes `today` (an ISO date string) and never reads the current
date itself. Design: [Technique-Practice.md](Technique-Practice.md).
Constants: `TECHNIQUE_*` in `src/lib/constants.js`, inventoried in
[Research.md](Research.md#technique-practice-constants).
Tests: `test/technique.test.mjs`.

### Keys and the walk

- `pitchClass(tonic)` maps a spelling ("F#", "G♭", "B#") to 0–11, so
  enharmonic keys compare equal. `normalizeKey`/`sameKey` accept either
  `{ tonic, quality }` or a string like "G minor". This sound-based match
  is for the walk only (it has one F♯/G♭ day).
- **Linking pieces to scales uses `sameSpelledKey` instead (Pass 103
  follow-up):** the key as written, so "Gb" = "G♭", but G♭ major ≠ F♯
  major. `isRepertoireItem` and the dedupe in `normalizeOtherKeys` use it,
  and so does the Add form's duplicate check. A piece in G♭ major
  tags and paces G♭ major scales only.
- `WALK_KEYS` is the 24-position lap: each major around the circle of
  fifths (C G D A E B F♯ D♭ A♭ E♭ B♭ F), each followed by its relative
  minor (major + 9 semitones).
- `effectiveWalkPosition(walkPosition, items)` is the first position at or
  after the saved one whose key has an in-rotation item (wrapping).
  `walkKeyOfDay(items, walkPosition)` returns that key and the next one
  with items, for the Technique page's walk hint.
- **The walk advances on completion, never by date.** Only `completeTask`
  moves `walkPosition`, and only when the completed item is in the key of
  the day (to the position after it). Advancing by calendar date is a
  deliberate non-behavior; the test "advances on completion, not by date"
  fails if it comes back.

### Pace: days-a-week targets (tier 1)

`repertoireKeys` is every key of every **active** piece (its `homeKey`
plus `otherKeys`; paused/archived pieces don't count, mid-revival does),
built by `repertoireKeysFromPieces` and matched as spelled (see above).

`paceDaysPerWeek(item, repertoireKeys, today)`: 4 for a repertoire-key item,
3 for a starred one, and for an item that is both, 4 on even calendar weeks
and 3 on odd ones (Monday–Sunday weeks counted from
`TECHNIQUE_WEEK_PARITY_EPOCH`); 0 otherwise. `paceStatus` counts the item's
distinct practice days so far this week from `item.practicedDates`. It is
due while days remain in its target, as long as it wasn't practiced
yesterday (`TECHNIQUE_PACE_MIN_GAP_DAYS` = 2) — unless the rest of the week
has no more days than it still needs, in which case it's due anyway. That
spreads 3–4 days across the week instead of front-loading them. Urgency =
remaining days ÷ days left in the week; tier 1 sorts on it ("most overdue
first"). A missed target just resets on Monday — never "behind".

This replaces the brief's original x3/x2/x5 multiplier model (see
[Decisions.md](Decisions.md#technique-practice)). The simulation test (238
days, 36-item library, everything completed) lands exactly on 4.0 / 3.0 /
3.5 days a week for repertoire / starred / both, with the "both" item at
4.0 on its 4-day weeks and 3.0 on its 3-day weeks. Ordinary items come up
about 0.2 days a week, via the walk.

### Slow scales (tier 2)

`slowItems(items, today)`: the slowest third of in-rotation items **by
count** (`Math.ceil(n / 3)`), ordered by even tempo ascending, no tempo
first; then the ones practiced in the last 7 days are dropped. By count, not
by where a tempo sits in the user's min–max range: a range cut would make
every item "slow" in a new library with no tempos saved yet (or with all
tempos equal), and tier 2 would crowd out the walk for weeks.

### Building the day's list

`buildDayList(state, today)` returns `{ date, tasks: [{ itemId, methodIds,
done, tier }] }`, at most `TECHNIQUE_TASKS_PER_DAY` tasks, no item twice:

0. **carried** — the previous list's unfinished tasks, same methods, only if
   the item still exists and is in rotation; capped at the daily limit;
1. **pace** — due tier-1 items, most urgent first;
2. **slow** — `slowItems`;
3. **walk** — up to 2 not-yet-listed items in the key of the day, the
   longest since practiced first.

If `previousList.date === today`, the previous list is returned unchanged,
so the saved list is stable across screens. The walk takes only the key of
the day; if slots are still free after it, the list is simply shorter. `tier`
is internal (the cards show no tier labels).

### Methods

`pickMethods(item, methods, lastUsedForItem, today)`: methods that fit the
item (`appliesTo`: "scale", "arpeggio", or "together" = `hands ===
"together"` only; a third or sixth apart doesn't count) and are enabled.
Ranked by days since used on this item (never used first), starred counting
double, and at most 2 per technique. The last session's methods (those with
the item's latest last-used date) are skipped, unless skipping would leave
fewer than 3, in which case they fill in at the end. It picks 4 whenever 4
fit (13 built-ins means 4 almost always), so 3 only happens with a narrow
library of methods. Methods are recorded as used only by `completeTask`.

### Completing, tempo, and octaves

- `completeTask(state, itemId, today, tempo?, now?)` returns new state (inputs
  untouched). It marks the task done, sets `lastPracticedDate` and appends
  to `practicedDates` (trimmed to 14 days), records the task's methods as
  used, and may advance the walk. With a tempo it also sets `evenTempo`,
  `lastCheckedDate` and (Pass 118) `lastCheckedAt`, the exact time it was
  logged, which the caller passes as `now` because this file has no clock (no
  `now`: stored as unknown, never guessed); a bare check-off leaves all three
  alone.
- `startingTempo(item)` = `round(evenTempo × 0.85)`, or `null` with no
  tempo.
- `changeCheckOctaves(item, n, choice?)` returns `"unchanged"`, `"applied"`
  (no saved tempo, or with `choice` "keep" / "fresh"; "fresh" clears
  `evenTempo`), or `"needs-prompt"` (a saved tempo and no choice yet; the
  item is returned unchanged).

- **Undo (Pass 101):** `completeTask` stores an `undo` snapshot on the
  task: the walk position before and the position it advanced to, the
  item's `lastPracticedDate`/`practicedDates`/`evenTempo`/`lastCheckedDate`/
  `lastCheckedAt`, and each of the task's methods' previous last-used date. `uncompleteTask`
  puts them back and marks the task not done. The walk is only stepped
  back if it still sits where this completion left it, so undoing an
  earlier task never rewinds a later one's step. Star, rotation and octave
  changes made in between are left alone. **The tempo isn't restored if
  the check octaves changed since the check-off** (the snapshot records
  them as `undo.checkOctaves`). Otherwise un-checking after a Library
  "start fresh" would bring back a tempo measured over a different number
  of octaves and silently undo that choice. A snapshot saved before this
  field existed reads it as `null` (unknown) and restores the tempo as it
  always did. A done task with no snapshot at all (saved before undo
  existed) can't be un-checked; the card disables its check and says why. The snapshot is saved with the
  list (`lib/storage.js` keeps it), so undo works after a reload too.

### Topping up today's list (Pass 101)

`topUpDayList(state, dayList, today)` fills a short list's free slots
(pace, slow, walk, no carry-over) without touching what's already on it,
done or not. `App.jsx` calls it only when a scale is added, put back in
rotation or switched out of it (below), or after a backup import (Pass 104),
so someone's first scales show up the same day instead of tomorrow. It isn't run after a check-off, so finishing the key of the day
never pulls the next key's scales in early. `buildDayList` and
`topUpDayList` share one private fill routine.

**Switching a scale out of rotation mid-day** (Pass 101 review fix) also
takes its unfinished task off today's list (`removeUnfinishedTask`; a done
task stays as a record), then tops up the freed slot.

**The walk hint** ("Circle of fifths: D major today, B minor next.") comes
from `walkHint(items, walkPosition, dayList)`:
- Once a walk-advancing task is checked off, "today" stays the key that
  task finished (read from its `undo` snapshot) and "next" is where the
  walk now sits. So the hint doesn't vanish or jump ahead the moment the
  key of the day is done. If two keys were finished today, the first one
  is "today".
- Otherwise it shows only if a task on today's list is in the key of the
  day. On a day when starred, repertoire or slow scales fill every slot,
  the walk doesn't run, and the hint would otherwise name a key nobody is
  practicing.

### Today's list on other screens (Pass 102)

`techniqueTodaySummary(technique, today)` decides whether Master Agenda and
Daily Practice show the shared panel — only when the saved list is
today's and has at least one task whose scale still exists — and how many
minutes it adds to Total planned (`minutesPerScale` per task, done or
not). `agendaStatusLabel(totalMinutes, pieceCount, techniqueMinutes)`
words Master Agenda's Status: the tier (Busy day > 60, Moderate > 30,
else Light) uses the total including technique; "N pieces scheduled"
never counts technique; a scales-only day reads "<tier>: technique
only". Nothing schedule-related (behind-schedule, reschedule, the
schedule banner) reads technique data.
