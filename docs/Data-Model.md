# Data Model

> **Purpose:** The canonical, current schema for everything MeasureOne persists
> or generates. If code and this doc disagree, treat that as a bug in whichever
> one is stale — verify against `src/App.jsx` and fix the doc.
> **Audience:** Anyone reading or writing `piece` data — future Claude Code
> sessions especially, since this is the doc to check before adding a field.
> **Scope:** Shape of persisted data (`piece`, `ChunkProgress`) and generated
> data (chunks, timeline). Not the computations that produce derived values —
> see [Algorithms.md](Algorithms.md) for those. Not *why* chunks/sections/
> transitions/combos exist as separate concepts at a product level — see
> [Product-Principles.md](Product-Principles.md#maximize-long-term-repertoire-not-just-todays-session).
> **Related:** [Algorithms.md](Algorithms.md) · [Architecture.md](Architecture.md)
> **Update when:** A field is added, removed, or its meaning changes on
> `piece` or `ChunkProgress`. This doc drifting from `defaultPiece()` in
> `src/components/Wizard.jsx` is the single most likely way these docs go
> stale — check it first when auditing.

## The piece object

Everything hangs off a **piece**. The app can hold multiple pieces; each is
stored under its own `localStorage` key (`measureone-piece:<id>`), and
`measureone-active_piece_id` tracks which one is currently open. Two more
app-level (not per-piece) keys exist purely to drive the export-reminder
banner (**Pass 12** — `lib/storage.js`; see
[Decisions.md](Decisions.md#data-model)): `measureone-last_exported_at`
(epoch ms, written whenever a backup export actually completes) and
`measureone-first_use_at` (epoch ms, lazily seeded the first time anything
reads it — the fallback anchor for "never exported yet," so upgrading into
this feature doesn't make a long-time user look instantly overdue).

**Built (Passes 108 to 122b): an account copy.** For a signed-in person the
server keeps each piece exactly as it's stored locally (the whole object as one
JSON value, with the owner, revision and dates beside it, not inside it),
so this schema stays the one to check. The technique library is one more row
the same way. What the account service holds is not piece data and is not
described here: the **device record** (`measureone-account-sync`, a third kind of
app-level key beside the two above: for each account, the revision and a
fingerprint of what this device last synced, plus a fingerprint per part, a
"held" mark with the conflicting parts it was held for, the fingerprints of recent
upload attempts, the automatic-update switch, a deletion this session saw, and, since
Pass 122b, the pieces and pairs the person said no to) is in
[Accounts-and-Backend.md](Accounts-and-Backend.md#first-backup-behavior-pass-110)
(where it is introduced) and in the sections for Passes 111, 115, 117, 118, 120, 121, 122
and 122b.

```js
piece = {
  id,                    // string, e.g. "p_muli5877_a9y5yn6fwi": newId("p")
                         // (lib/utils.js), since Pass 107. Older pieces keep
                         // their original "p_1699999999999" form; existing ids
                         // are never rewritten.
  name,                  // string — what this plan is for. For a movement of a
                         // multi-movement work, this is the movement ("I. Allegro"),
                         // not the work title. See #works below.
  workId,                // string | null — groups sibling movements. Derived from
                         // workName, never entered directly. See #works below.
  workName,              // string — title of the whole work; "" for a standalone piece
  composer,              // string, optional
  notes,                 // string, optional — free text about the piece itself
                         // (not a per-session practice journal — see Roadmap.md item 1)
  status,                // 'active' | 'paused' | 'archived' — user-set, never inferred.
                         // Paused/archived pieces drop off the Master Agenda and stop
                         // triggering "behind schedule" (computeScheduleStatus short-
                         // circuits missedCount to 0 for either). Confidence is
                         // unaffected either way — computeAutoConfidence's existing
                         // recency decay already makes an untouched piece's confidence
                         // fade on its own; status doesn't add a second decay path.
                         // Setting the value itself is still always the user's own
                         // click, but as of the same session as Pass 43/45, the control
                         // for setting it to 'archived' specifically (not 'paused') is
                         // conditionally disabled — see Repertoire-Lifecycle.md and
                         // Decisions.md#lifecycle.
  markedLearnedElsewhere, // boolean, default false — manual override for a piece
                         // learned away from the app (Settings' "Mark as learned
                         // elsewhere"). isPlanActuallyComplete (lib/scheduling.js)
                         // treats this as unconditional, ahead of its normal
                         // calendar/per-chunk checks — setting it unlocks every
                         // behavior gated on that function at once (Archive, Start
                         // revival, the schedule banner, bulk reschedule
                         // eligibility), the same way genuinely finishing the plan
                         // would. Freely reversible from the same Settings control.
  reviewModel,           // null | 2 (Pass 138) — which review plan the piece uses: null/absent
                         // is today's ladder, 2 is Review model v2 (Algorithms.md#review-model-v2-planned).
                         // Never set by a load (validateAndMigratePiece adds no default, since one
                         // would change every piece's fingerprint), never part of the Settings form
                         // (mergeEditedPiece takes it from the live piece), changed only by Settings'
                         // "Update this piece's review plan" button and its way back. The Wizard's
                         // defaultPiece writes null. isReviewModelV2(piece) (lib/scheduling.js) is the
                         // one test. An ordinary part for the merge engines (not a most-recent-wins field).
                         // See Decisions.md#open-questions.
  totalMeasures,         // number
  measureDifficulty,     // number[totalMeasures], each 1|2|3 (easy/medium/hard)
  diffMode,              // 'grid' | 'simple' — legacy; 'simple' (the quick-count
                         // UI) was removed from DifficultyEditor, which now only
                         // renders the grid, but the field and its old value are
                         // left as-is on already-saved pieces. See Decisions.md#ux.
  sections,              // [{ id, name, start, end }] — user-defined musical form
                         // (Exposition/Development/etc). Purely descriptive;
                         // NOT the same thing as practice "chunks" below.
                         // start <= end is a guaranteed invariant, enforced by
                         // SectionsEditor.jsx normalizing on every edit (a
                         // min/max swap) — every consumer assumes it and
                         // doesn't re-check. Wasn't always true: reachable as
                         // a real, silently-saved bug before that fix.
  recurringMode,         // 'none' | 'basic' | 'advanced' — 'basic' (the quick-count
                         // UI) was similarly removed from RecurringEditor; only
                         // 'none'/'advanced' are reachable from the UI now, but
                         // generatePracticeChunks still honors 'basic' for
                         // already-saved pieces. See Decisions.md#ux.
  recurringMeasures,     // number, used when recurringMode === 'basic'
  recurringPairs,        // [{ repeatStart, repeatEnd, sourceStart, sourceEnd }]
                         // used when recurringMode === 'advanced'
  scheduleMode,          // 'days' | 'minutes' — which constraint the user fixed
  daysToLearn,           // number — total *calendar* days the plan spans (see
                         // practiceDaysPerWeek below; not every one of these is
                         // necessarily a practice day). In 'minutes' scheduleMode
                         // it is DERIVED on every load, never trusted as stored
                         // (reconcileMinutesPlan, lib/minutesPlan.js: today's rule,
                         // or for a piece on reviewModel 2 the plan played forward,
                         // capped at 183 days; see Algorithms.md#minutes-plans-on-review-model-2-pass-143)
  minutesPerDay,         // number
  startDate,             // string ("YYYY-MM-DD") — day 1 of the plan; the anchor
                         // getCurrentDay uses to compute "what day is it in the
                         // plan today." Editable on the Schedule tab; defaults to
                         // today at creation. Distinct from createdAt below — an
                         // imported piece keeps whatever startDate the backup had
                         // (so an in-progress plan doesn't jump back to day 1),
                         // but falls back to the import date if the backup didn't
                         // have one. Pieces saved before this field existed are
                         // backfilled to today on load (see storage.js) rather
                         // than inferred from createdAt, which was never a safe
                         // stand-in for it (see Decisions.md#scheduling).
  targetDate,            // string ("YYYY-MM-DD") | null — deadline the user picked
                         // in 'days' scheduleMode; daysToLearn is derived from
                         // this (startDate through targetDate, inclusive).
                         // NOT itself read by the scheduler (computeTimeline
                         // only ever reads daysToLearn) — it's a UI-facing
                         // input that ScheduleFields.jsx's own effect turns
                         // into daysToLearn, only in 'days' mode. A feature
                         // that writes targetDate expecting the schedule to
                         // change on its own, without also writing
                         // daysToLearn, will silently do nothing — found the
                         // hard way while building the reschedule "extend
                         // the plan" feature (Decisions.md#scheduling). In
                         // 'minutes' mode this field is carried along inert;
                         // nothing reads or derives from it.
  practiceDaysPerWeek,   // number, 3-7 — how many of the 7 days in a week are
                         // practice days; computeTimeline bakes (7 - this many)
                         // rest days evenly into the generated plan. Missing on
                         // pieces created before this field existed, treated as 7
                         // (no rest days) — see Algorithms.md#timeline--scheduler
  chunkMode,             // 'auto' | 'custom'
  customChunkSize,       // number, measures per chunk when chunkMode === 'custom'
  chunkSplitPoints,      // number[], default [] — Pass 97. Extra chunk-boundary
                         // measures layered on top of the uniform chunkMode/
                         // customChunkSize stepping (generatePracticeChunks,
                         // lib/chunking.js), one per chunk a learner has split in
                         // two from Daily Practice's "Split a chunk" panel. Each
                         // entry is the measure the SECOND half starts at — the
                         // first half always keeps the id the whole, unsplit
                         // chunk already had (`c${start}` doesn't change when the
                         // start measure doesn't move), so splitting never
                         // orphans the first half's own history the way an
                         // ordinary structure edit can. A totalMeasures/chunkMode/
                         // customChunkSize edit keeps every split that's still
                         // valid — all of them if only the total moved, or those
                         // the new chunk size already lands on if the size
                         // changed — and asks before dropping any
                         // (splitPointsAfterStructureEdit, lib/chunking.js); and
                         // every load/import drops any point the piece's own grid
                         // couldn't have produced (validSplitPoints). See
                         // Algorithms.md#splitting-a-chunk-pass-97 and
                         // Decisions.md#splitting-a-chunk-pass-97.
  targetBPM,             // number | null — whole-piece default tempo target
  typicalRunSeconds,     // number | null | absent — Pass 142, "Typical run time at target
                         // tempo": how long one whole-piece run-through takes at the target
                         // tempo, in whole seconds (BasicsFields takes minutes and seconds).
                         // Used only to PRICE a run-through on a piece on review model 2
                         // (lib/runThrough.js runThroughPrice); null or absent means "a
                         // guess of 8 min per 100 measures", and two or more timed
                         // run-throughs replace it with their median. A new piece starts
                         // with null (defaultPiece); a LOAD never adds it (an old piece has
                         // no such key, so no fingerprint moves). In EDIT_FORM_FIELDS and
                         // RECENCY_FIELDS (the most recent change settles it, like targetBPM).
  homeKey,               // { tonic, quality } | null — Pass 103, "Key of the piece".
                         // Same shape as a technique item's key (tonic spelled
                         // "F♯"/"G♭"/…, quality "major"|"minor"). Matched AS
                         // SPELLED: a G♭ major piece tags G♭ major scales, not
                         // F♯ major ("Gb" = "G♭" is the same spelling). The
                         // pickers show each enharmonic pair as ONE entry
                         // ("F♯/G♭ major"), saved as the first spelling.
                         // Backfilled to null, never a materialized default.
  otherKeys,             // [{ tonic, quality }] | null — Pass 103, "Other keys in
                         // this piece". Deduped by spelling, never repeats
                         // homeKey; empty is stored as null. Both fields: set in
                         // BasicsFields (Wizard + Settings), on EDIT_FORM_FIELDS,
                         // read only by repertoireKeysFromPieces (lib/technique.js)
                         // — active pieces only — to tag and pace Technique scales.
  bpmZones,              // [{ id, start, end, bpm }] — per-range tempo overrides
  recordings,            // [{ id, label, url }] — reference recordings (YouTube, Spotify, etc.),
                         // shown as links on the dashboard; purely referential, not embedded playback
  documents,             // [{ id, label, url }] — same shape and purpose as recordings, for reference
                         // documents (sheet music PDF, fingerings, program notes) hosted elsewhere —
                         // Drive, Dropbox, IMSLP. Pass 24. Purely a link out: the file itself is never
                         // fetched, stored, or rendered by the app — no upload, no in-app viewer, no
                         // annotation. That's a separate, much larger feature (real file storage —
                         // IndexedDB or a backend, not localStorage) deliberately deferred, not designed
                         // here — see Roadmap.md if adding it later.
  createdAt,             // epoch ms — when this piece record was created in this
                         // browser/instance. Sort-order bookkeeping only (piece
                         // switcher, work grouping) — NOT the scheduling anchor;
                         // see startDate above for that.
  sortOrder,             // number — persisted display order for the piece switcher
                         // and any other piece-listing surface (Pass 32a); these sort
                         // by this instead of createdAt. User-reorderable via
                         // up/down controls on each switcher row (App.jsx's
                         // moveGroup), which re-rank every piece to a fresh 0..n-1
                         // sequence on each move. A piece saved before this field
                         // existed defaults to its own createdAt (validateAndMigratePiece,
                         // lib/storage.js) so migration reproduces the existing
                         // createdAt order rather than shuffling on first load.
                         // Reordering only ever moves a *switcher row* — a
                         // standalone piece, or an entire multi-movement work as one
                         // block — not individual movements within a work: which
                         // movement shows first inside a work is still governed by
                         // createdAt via groupPiecesByWork/partsOfWork
                         // (src/lib/works.js), untouched by this field. That's
                         // deliberate, not an oversight — see the "Works" section
                         // below for why contiguity already falls out of workId
                         // grouping without sortOrder needing to know works exist.
                         // On import (ImportPiecesModal/mergeImportedPiece,
                         // lib/storage.js), sortOrder is deliberately NOT governed
                         // by the usual updatedAt-recency rule every other scalar
                         // field uses — display arrangement isn't "data" in that
                         // sense, so an unstale re-import (e.g. syncing a backup
                         // from a second device right after manually reordering
                         // here) must never silently reshuffle the switcher just
                         // because its timestamp happens to be newer. Instead it's
                         // a single explicit user choice per import ("Keep what's
                         // here" / "Use the imported order"), applied uniformly to
                         // every matched piece — same spirit as ladderChoice, but
                         // one choice for the whole import rather than per piece,
                         // since order is a whole-list arrangement, not independent
                         // per-piece data. Defaults to "existing" so an import
                         // never moves anything unless the user asks it to.
  switcherOrder,         // { at: epoch ms, ids: [piece ids, in order] } or absent (Pass 122b,
                         // "the most recent reorder wins"). Every drag in the switcher leaves
                         // the same small note in the pieces it changes: when it was made and
                         // the WHOLE arrangement. The switcher shows the arrangement of the
                         // LATEST note held by any piece (lib/pieceMerge.js,
                         // sortPiecesForSwitcher); a piece the note does not list (added after
                         // it) follows the listed ones by sortOrder; no note anywhere is exactly
                         // the sortOrder order. Merged copies keep the later note and never
                         // ask. Absent on a piece nobody has dragged since this existed. A
                         // backup file never brings one in (a chosen "Use the imported order"
                         // is stamped as a reorder of its own). sortOrder is still written on
                         // every drag: it is the fallback when no note is left, and what a
                         // device on the previous version shows.
  settingTimes,          // optional (Pass 126): { [setting]: epoch ms } — when each
                         // single-value setting (lib/settingTimes.js, RECENCY_FIELDS)
                         // last changed, written by updatePiece and by a merge, never by
                         // a load; a piece that has none carries no field. The later one
                         // wins when two devices changed the same setting differently;
                         // updatedAt stands in where a setting has no note. Not a part.
  updatedAt,             // epoch ms — bumped on every local mutation (App.jsx's
                         // updatePiece, the single funnel every piece change goes
                         // through per CLAUDE.md). Exists to let mergeImportedPiece
                         // (lib/storage.js) tell "this device has moved on since this
                         // backup was exported" apart from "this file really is the
                         // newer copy," when re-importing — see Decisions.md#data-model.
                         // Since Pass 13, also the sole input to diffImportedPiece's
                         // ladder-state divergence check (Algorithms.md#import-merge):
                         // strictly newer wins outright on either side; only an exact
                         // tie (or both missing) falls back to comparing actual
                         // per-chunk ladder content.
                         // Missing on pieces saved before this field existed;
                         // backfilled to "now" on the next load (validateAndMigratePiece,
                         // lib/storage.js), the same one-time-backfill treatment
                         // startDate gets. Unlike lastLoggedAt, this tracks *any* edit
                         // (settings changes, flags, pause/archive), not just logged
                         // practice sessions.
  progress,              // { [chunkId]: ChunkProgress } — see below. One key isn't
                         // a real chunk id: "__consolidation__" holds the
                         // whole-piece consolidation-day run-through's history —
                         // `doneDays` plus `sessions: [{ day, stopCount, loggedAt,
                         // loggedDate, durationSeconds? }]` (Pass 6, Repertoire-Lifecycle.md's
                         // "Post-run-through logging"; `durationSeconds` is the card's timer,
                         // Pass 137, present only when a time was logged, so older sessions are
                         // unchanged: Algorithms.md#time-on-a-practice-card-pass-137). DayChecklist.jsx and
                         // ProgressTab.jsx key off this literal string directly; as of
                         // Pass 7, computeRevivalTriggers (lib/revival.js) reads its
                         // `sessions[].stopCount` too (the > 5 auto-trigger condition), and
                         // storage.js's computeLastLoggedAt reads its `sessions[].loggedDate`
                         // like any other entry's — it used to skip this key specially, which
                         // was a bug (see the `lastLoggedAt` field below). A synthetic entry
                         // in the same map, not a documented exception until now.
  keptPlan,              // ABSENT until a setting changes on a practiced piece (Pass 151); then
                         // { throughDay, days, efforts, moved? } or null. The days up to throughDay
                         // as they were shown, efforts[day][chunkId], the price each of those
                         // days showed, and moved[day], the ids that already read as rescheduled. No default on load; not in EDIT_FORM_FIELDS. A file import
                         // or combining two copies drops it with the reschedule marker. A two-device
                         // merge keeps the one that reaches further, without asking, or, where the
                         // two hold different reschedules, the one beside the reschedule taken. See
                         // Algorithms.md#what-stays-put-when-a-setting-changes-pass-151
  reminderResetAt,       // ABSENT until the first reschedule or target-date change (Pass 151);
                         // "YYYY-MM-DD". The no-practice reminder counts its 14 days from the
                         // later of this and lastLoggedAt. Same merge rule: the later date wins.
  rescheduleMarker,      // null | { asOfDay, remainingChunkOrder, remainingConnectorIds,
                         // previous, keepsPast?, leftOnToday? } — keepsPast (Pass 151) marks one
                         // written by a setting change, not a reschedule: earlier days' work is not
                         // moved. leftOnToday (Pass 151) names what was left on today's list instead
                         // of being placed again; earlier days read it as moved.
                         // `remainingChunkOrder` is untouched practice-chunk ids,
                         // `remainingConnectorIds` untouched transition/combo ids (Pass 73);
                         // `previous` is the marker in effect right before this one (or null),
                         // chained so a piece rescheduled more than once still carries its whole
                         // history — see Algorithms.md#rescheduling. Splitting a chunk (Pass 97)
                         // keeps this rather than nulling it, and inserts the new second half after
                         // its parent in every marker in the chain that lists the parent — see
                         // Algorithms.md#the-reschedule-marker-chain
  lastPlayedDate,        // string ("YYYY-MM-DD") | null — collected at revival entry; purely
                         // informational (displayed on Piece Overview), not used by any automatic
                         // staleness detection — see Repertoire-Lifecycle.md and #revival below.
  lastLoggedAt,          // string ("YYYY-MM-DD") | null — most recent session.loggedDate across
                         // every progress entry (INCLUDING "__consolidation__"'s run-through
                         // sessions — excluding them was a real bug, fixed alongside Pass 7),
                         // recomputed on every load (not backfilled-and-locked-in like
                         // startDate) — see the "Bug found and fixed" note in
                         // Repertoire-Lifecycle.md#revival-auto-triggers if you're hand-writing
                         // a test/seed piece with this field: setting it directly has no effect
                         // once the piece loads unless progress also has a real session dated
                         // to match, since computeLastLoggedAt (lib/storage.js) always
                         // recomputes it from progress on load. Read by Revival's
                         // 60+-days-untouched auto-trigger condition (computeRevivalTriggers,
                         // lib/revival.js, Pass 7; since Pass 83 also gated on planComplete — a
                         // piece already learned, not one still mid-learning) — a piece whose
                         // only activity is run-throughs must not look falsely stale here.
                         // Also read by computeAbandonedPlanReminder (lib/scheduling.js, Pass
                         // 83) — the still-mid-learning sibling condition — and by
                         // AllPiecesTab's "days since last touched" column (Pass 42) — the
                         // always-fresh-on-load guarantee is exactly why that reads correctly
                         // for pieces saved long before this field existed. See
                         // Repertoire-Lifecycle.md#revival-auto-triggers,
                         // Algorithms.md#the-abandoned-plan-reminder-pass-83, and
                         // Decisions.md#spaced-repetition--maintenance.
  ladderConfig,          // { stabilizing, settling, holding, bpmSteps } — piece-level tunable
                         // config for the spaced-repetition maintenance ladder (stage lengths,
                         // graduation pass-counts, tempo floors, practiceBPM ratchet step sizes).
                         // Hardcoded defaults set at creation (Wizard.jsx) and backfilled on
                         // migration (storage.js); no editing UI yet. Read by the stage-math
                         // engine in lib/ladder.js (computeLadderAdvance), called on every
                         // logged session (handleLogSession, App.jsx) and, since Pass 5, also
                         // consulted indirectly via ChunkProgress.nextDueDate when
                         // computeTimeline places each chunk's next review — see "Ladder config"
                         // below and Algorithms.md#session-outcomes--the-maintenance-ladder.
  memoryAnchors,         // { [id]: string } — free-text cue ("descending sequence", "watch
                         // left-hand leap") keyed by *either* a practice-chunk/transition id or a
                         // piece.sections id. One flat map because chunk ids (`c…`/`t_…`) and
                         // section ids (`s…`) never collide. Editable from the Piece Map modal, and
                         // (since Pass 23) inline from ChecklistItem during ordinary learning-phase
                         // logging too — same field, same component (MemoryAnchorField), just a
                         // second entry point. Labeled "Notes" in the UI as of Pass 23 (was "Memory
                         // anchor"); the field/prop names on this object are unchanged. Read
                         // (read-only where no write handler is passed) in ChecklistItem across every
                         // caller — normal practice, maintenance due-review, and revival alike.
  manualOverallConfidence, // number (0-100) | null — piece-level manual override for the
                         // "Overall confidence" stat on Progress (Pass 58). Same
                         // undefined-and-null-both-mean-"auto" escape hatch each chunk's own
                         // progress[id].manualConfidence already uses, just one level up —
                         // see computeOverallConfidence/isManualOverallConfidence
                         // (lib/confidence.js) and
                         // #overall-piece-confidence-a-rollup-not-a-third-independent-score
                         // below for how this relates (or doesn't) to the two-scores warning.
                         // Backfilled to null on migration (storage.js) for pieces saved
                         // before this field existed; NOT seeded by Wizard.jsx's
                         // defaultPiece() — validateAndMigratePiece isn't in the piece-create
                         // path (see lastPlayedDate-adjacent precedent, App.jsx's
                         // handleComplete), so a just-created piece simply has the field
                         // absent until first migrated or first overridden, which every
                         // reader already treats identically to null.
  revival,               // see #revival below
  troubleSpotsEnabled,   // boolean, default false — Pass 91 (experimental v1), see #focus-spots-v1
                         // below. Set from the Wizard's yes/no step, changeable later from
                         // Settings. Scoped to UI only: it gates whether the "add a focus
                         // spot" affordances are offered, never whether an already-flagged
                         // spot keeps gating/pausing its chunk — scheduling reads
                         // focusSpotGate (lib/scheduling.js) directly off
                         // progress[id].troubleSpots, not off this flag.
  troubleSpotDefaultMinutes, // number, default 5 (was 10 — lowered same-session, before this
                         // ever shipped) — Pass 91 (experimental v1). Enforced, not just
                         // suggested: FocusSpotCard.jsx disables both "Not yet, log time" and
                         // "Yes, log BPM" until this many minutes are logged (timer or the
                         // manual field), min={1} enforced in both editors so it can never be
                         // 0 and trivially bypassed. Piece-level only; no per-spot override.
}

ChunkProgress = {
  doneDays: number[],       // plan-day numbers this chunk was marked done on at least once —
                            // a count of distinct DAYS touched, not of sessions logged (see
                            // sessions below; PieceMapTab's "Sessions logged" reads this field
                            // and is really showing days-touched, a pre-existing label that
                            // predates same-day multi-session support and hasn't been
                            // reworded — a known small inaccuracy, not a bug).
  sessions: [{              // one entry per LOGGED ATTEMPT (see skipped/provisional below for
                            // two exceptions to "judged attempt"), most recent last. Multiple
                            // entries can now share the same `day` (a Tier 1 touch, a due review, a
                            // re-attempt) — never overwritten by day alone; see loggedAt below.
    day, loggedAt, loggedDate, cleanReps, bpm, outcome, durationSeconds, ladderSnapshot,
    skipped, provisional,  // both optional booleans, Pass 29/29-follow-up, Interleaved mode only —
                            // see below and Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29.
                            // Never both true on the same record.
    interleaved,            // Pass 145: optional, `true` only on a logged Interleaved turn (written by
                            // handleLogSession from InterleavePanel's call; absent on every other
                            // session, so no existing fingerprint moves). Read by lib/pace.js to leave
                            // Interleaved time out of "your pace". Nothing else reads it.
    form, partnerIds,       // Pass 141, review model 2 only (a piece with `reviewModel: 2`); all three
    partnerCredits,         // are optional and ABSENT on every other session. `form` is "chunk", "join" or
                            // "combo": the form this RETURN took (Algorithms.md#review-model-v2-planned,
                            // rule 4). Only a session logged from a review card on or after its window's
                            // earliest day carries it; the learning session, the next-day touch and every
                            // Interleaved session do not, and a session without `form` is never read as a
                            // return. `partnerIds` (join, combo) lists the neighbour chunks the form covers;
                            // `partnerCredits` is `[{ id, credit }]`, what each neighbour was actually given
                            // (0.5, only to a neighbour in Stabilizing or Settling), so Undo can take it back.
                            // The credit itself is the neighbour's `consecutivePasses` (it can be x.5); the
                            // neighbour gets no session. Never written as null and never defaulted on load.
  }],                       // durationSeconds comes from the ChecklistItem timer, or from
                            // the manual minutes field when the user typed one instead. Since
                            // Pass 137 the card also shows it: "N min planned, M min spent", M the
                            // total over that day's attempts on the card.
                            // loggedAt (epoch ms) is what actually distinguishes same-day
                            // entries — a precise timestamp, set by handleLogSession
                            // (App.jsx) at log time. A placeholder keying scheme, not the
                            // semantic Tier-1/due-review/re-attempt distinction the design
                            // notes eventually want — Tier 1/Tier 2 review *scheduling* is
                            // now built (Pass 5), but tagging which kind a given logged
                            // session actually was is a separate, still-unbuilt piece; see
                            // Decisions.md#spaced-repetition--maintenance. loggedDate ("YYYY-MM-DD") is the calendar date
                            // derived from loggedAt for sessions logged going forward, or
                            // backfilled from `day` + piece.startDate for sessions that
                            // predate the field — see storage.js. Also what AllPiecesTab's
                            // weekly time-practiced sum and cross-piece consistency heatmap
                            // read directly (Pass 42 follow-up, lib/utils.js) — a calendar
                            // date, unlike `day`, is comparable across pieces with different
                            // startDates. outcome ('pass' | 'soft-miss'
                            // | 'fail') replaces the old free-standing `effectiveness` field —
                            // see Decisions.md#spaced-repetition--maintenance. Old sessions
                            // that only have `effectiveness` are read through
                            // lib/confidence.js's sessionOutcome(), not migrated in place.
                            // ladderSnapshot ({ stage, consecutivePasses,
                            // consecutiveStabilizingFails, practiceBPM, nextDueDate, tier1Done,
                            // needsRelearning, currentBPM, stabilizingEntryBPM, settlingEntryBPM,
                            // holdingEntryBPM } | undefined, Pass 10; needsRelearning added Pass 11,
                            // currentBPM added Pass 14, the three entry-BPM fields added Pass 26
                            // follow-up) — the eleven ladder fields below, captured as they
                            // stood immediately BEFORE this session was logged. Stored per-session
                            // (not on the chunk entry) so same-day multi-session logging keeps
                            // each session's own "before" picture distinct — same
                            // snapshot-and-restore shape `flagSnapshot` below already uses.
                            // handleUnlogSession (App.jsx) restores it when undoing this session,
                            // but ONLY when it's this chunk's most recent session overall — undoing
                            // an earlier session while a later one still stands would silently
                            // erase that later session's effects, so that case (and any session
                            // logged before this field existed, which carries no snapshot) falls
                            // back to removing the record only. The validity check that gates this
                            // restore still only requires the original six fields (not
                            // needsRelearning, currentBPM, or the three entry-BPM fields) — a
                            // snapshot missing needsRelearning entirely (any session logged before
                            // Pass 11) restores it as false rather than failing validation, since
                            // false was correct for every such snapshot anyway (the flag didn't
                            // exist yet to be true). currentBPM (Pass 14) and the three entry-BPM
                            // fields (Pass 26 follow-up) are optional for the same
                            // backward-compatibility reason but have NO correct constant to fall
                            // back to — an older snapshot simply never recorded them — so a
                            // snapshot missing any of them leaves that field untouched rather than
                            // inventing a value. See Decisions.md#spaced-repetition--maintenance.
                            //
                            // `skipped: true` (Pass 29, Interleaved mode's "skip, just save time")
                            // — no cleanReps/bpm/outcome/ladderSnapshot at all, just day/loggedAt/
                            // loggedDate/durationSeconds. Records that time was spent without
                            // judging it: does NOT add `day` to doneDays above, does NOT run
                            // computeLadderAdvance. `provisional: true` (Pass 29 follow-up) — the
                            // opposite trade: DOES carry a real cleanReps/bpm/outcome (an
                            // auto-classified soft-miss/fail from an interleaved attempt), but
                            // still doesn't touch doneDays or the ladder until
                            // handleConfirmProvisionalSession flips it to `provisional: false` and
                            // stamps a ladderSnapshot at that point (or
                            // handleDiscardProvisionalSession removes the record outright).
                            // Every reader that treats `sessions` as evidence of *judged* practice
                            // — confidence scoring, ladder-status display, the Progress tab's
                            // stats — reads through lib/utils.js's `loggedSessions(sessions)`
                            // (`!s.skipped && !s.provisional`) rather than this raw array.
                            // `sumPracticeSeconds` (total time practiced) deliberately does NOT
                            // filter — a skipped or still-provisional session's time still counts.
                            // See Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29
                            // and Decisions.md#spaced-repetition--maintenance.
  currentBPM,               // number | undefined — last logged tempo (what was actually played)
  targetBPM,                // number | undefined — explicit per-chunk override;
                             // falls back to piece.targetBPM / bpmZones if unset
  manualConfidence,         // number | null — user override, wins over the
                             // computed score entirely when set. No recorded
                             // set-date — see Algorithms.md's computeConfidenceAsOf
                             // known limitation.
  flag,                      // undefined | 'rough' | 'lost' — manual per-chunk flag, cycled on the
                              // Piece Map (untouched -> rough -> lost -> untouched) or from
                              // Revival's sequential reassessment modal (same control, same field).
                              // Replaces the old boolean `weakSpot` (Pass 6,
                              // Repertoire-Lifecycle.md's "Post-run-through logging" — merged, not
                              // kept alongside it, confirmed with the user before that pass
                              // started). Landing on 'rough' or 'lost' also demotes this chunk's
                              // ladder stage and pins nextDueDate to today, via
                              // lib/ladder.js's applyRunThroughFlag — see "Ladder config" below.
                              // Also caps computeConfidence's result (55 for rough, 20 for lost,
                              // applied after either the manual or auto branch) so a flagged
                              // chunk can't show stale-high confidence anywhere it's displayed —
                              // see Algorithms.md#confidence. `needsRelearning` below caps the same
                              // way (also 20) via a completely separate field — the two caps combine
                              // via Math.min rather than either overriding the other. Indirectly affects
                              // computeProgressTier too, via the `stage` demotion above rather
                              // than reading `flag` itself — a flagged chunk drops a Practice
                              // Progress tier on Piece Overview through the same mechanism, not a
                              // separate check. Persists independently of any
                              // revival cycle; computeRevivalPlan prioritizes any flagged chunk
                              // first (rough and lost treated alike for that ordering, not a
                              // three-tier sort). A 'lost' flag specifically (not 'rough') also
                              // feeds Revival's "large chunks lost" auto-trigger condition (Pass
                              // 7, computeRevivalTriggers, lib/revival.js) — a live read of
                              // whatever's flagged lost right now, not a per-event log. See
                              // #revival below. A pre-Pass-6 piece with the
                              // old `weakSpot: true` reads that forward as `flag: 'rough'` on
                              // migration (storage.js's backfillProgressLadderState) — `weakSpot`
                              // itself does not survive migration once converted, and never wins
                              // over an already-set `flag`.
  flagSnapshot,               // { stage, consecutivePasses, nextDueDate } | undefined — captured
                              // by App.jsx's handleSetFlag the moment `flag` is first set (the
                              // untouched->rough transition only; not re-captured on rough->lost,
                              // so it always holds the state from before *any* flag in the current
                              // cycle). Clearing the flag back to untouched restores these three
                              // fields from here and deletes it, undoing exactly the schedule
                              // change the flag caused. If a real session gets logged while
                              // flagged, handleLogSession deletes this instead — a genuinely
                              // earned ladder advance must never be discarded by a later "never
                              // mind" on the flag. Symmetrically, handleUnlogSession (Pass 10)
                              // clears both `flag` and `flagSnapshot` when it fully reverses a
                              // session — flagSnapshot still being present at undo time proves
                              // (via the same clear-on-log rule above) the flag was applied after
                              // that session with nothing logged since, so undoing the session
                              // undoes the flag with it rather than leaving it pointing at a
                              // ladder state that no longer exists. Backup-merge (storage.js's
                              // mergeProgress) always keeps the existing piece's value here,
                              // unconditionally — unlike the actual ladder fields below (since
                              // Pass 13, those follow diffImportedPiece/ladderChoice instead, see
                              // Algorithms.md#import-merge), this is undo-scratch data an imported
                              // file was never meant to set, so there's no "which side should win"
                              // question to resolve for it at all. handleSetFlag verifies all
                              // three fields are present before trusting a snapshot to restore
                              // from — on a malformed one it warns and skips the restore rather
                              // than writing undefined into stage/nextDueDate, since this is the
                              // only write site today but a future one could shape it differently.
  stage,                     // null | 'stabilizing' | 'settling' | 'holding' — this chunk's rung
                              // on the spaced-repetition maintenance ladder. null means "not on
                              // the ladder" — no entry/Tier-1 mechanic exists yet to move a chunk
                              // off null, so every chunk starts and stays here until logged.
                              // Advanced live by handleLogSession (App.jsx) calling
                              // lib/ladder.js's computeLadderAdvance on every logged session.
                              // See "Ladder config" below.
  consecutivePasses,          // number, default 0 — consecutive full passes at the current stage
                               // that cleared that stage's tempo floor. Live, via
                               // computeLadderAdvance on every logged session (see stage above).
                               // Pass 139: for a base chunk of a piece on reviewModel 2 it can be
                               // FRACTIONAL (a strong pass counts 2, a join will add 0.5) and can
                               // exceed what the stage needs while a promotion is held back (first
                               // session, or before the day its next review is due); readers must not assume a
                               // whole number or a value below the requirement.
  consecutiveStabilizingFails, // number, default 0 — fails logged back-to-back while
                                // stage === 'stabilizing'. Distinct from consecutivePasses, which
                                // only counts passes and can't tell a 1st fail from a 2nd (a fail
                                // always resets it to 0). Drives needsRelearning below: hitting 2
                                // sets it. Reset to 0 by any pass, and also by a manual
                                // needsRelearning clear (handleClearRelearning, App.jsx) — see that
                                // field for why the manual clear needed this too.
  needsRelearning,             // boolean, default false — the "this was never actually
                                // consolidated" re-learning signal (Pass 11), set the moment
                                // consecutiveStabilizingFails hits 2. Unlike stage/practiceBPM/etc,
                                // this is a STICKY flag: computeLadderAdvance reads it back in via
                                // chunkLadderState.needsRelearning on every call and carries it
                                // forward unchanged (fail or soft-miss) until either a graduating
                                // pass clears it automatically or a manual clear
                                // (handleClearRelearning, App.jsx — resets consecutiveStabilizingFails
                                // to 0 too, confirmed with the user, so a manual clear doesn't leave
                                // the chunk one fail away from instantly re-flagging) clears it by
                                // hand. While true: computeTimeline (lib/scheduling.js) and
                                // computeDueReviews (lib/maintenance.js) both skip this chunk
                                // outright, regardless of nextDueDate — see nextDueDate below;
                                // computeConfidence caps displayed confidence at 20, same value and
                                // mechanism as a 'lost' flag (see `flag` above), independently
                                // combined via Math.min if both happen to be set. Confirmed NOT
                                // wired to Revival — chunk-scoped, Revival's triggers are piece-wide.
                                // User-facing label: "Needs reinforcement" (Piece Map grid icon +
                                // chunk detail modal), deliberately never the word "lost," since the
                                // material may never have been consolidated in the first place. See
                                // Repertoire-Lifecycle.md#the-short-structured-re-learning-pass-built
                                // and Decisions.md#spaced-repetition--maintenance.
  practiceBPM,                // number | null — the tempo the ladder is currently asking for on
                               // this chunk, distinct from targetBPM (the eventual goal). Seeded
                               // from whatever the learner actually logs the first time they touch
                               // a chunk — the USER-SELECTED starting tempo, one of three distinct
                               // tempo concepts (suggested / user-selected / demonstrated) split
                               // apart in lib/confidence.js's getSuggestedStartingBPM block comment
                               // and Algorithms.md#starting-suggested-and-demonstrated-tempo. As of
                               // Pass 59, steps by a gap-proportional amount on a pass/soft-miss —
                               // see tempoRatchetK below — with ladderConfig.bpmSteps (+2 pass / -2
                               // soft-miss / -2 fail) now only the FALLBACK for a chunk with no
                               // targetBPM to be proportional against (a real fail always uses its
                               // own separate reset logic, below, regardless of targetBPM) — except
                               // a session with 3+ clean reps at a bpm above the current value jumps
                               // practiceBPM straight to that bpm instead
                               // (computeDemonstratedTempoBaseline, lib/ladder.js), the third
                               // ("demonstrated") tempo concept, which still takes priority over the
                               // ratchet step exactly as it did over the old flat one. A pass whose
                               // logged bpm clearly beats what was asked can also widen the step past
                               // the normal ratchet formula (the "overlearning bonus," Pass 59) — the
                               // only path allowed to push practiceBPM above targetBPM, capped at
                               // 1.15×.
                               // Two more exceptions on a real fail: (Pass 11) the exact fail that
                               // turns needsRelearning on resets practiceBPM to
                               // getSuggestedStartingBPM instead, when that suggestion is available;
                               // otherwise (Pass 26 follow-up) a real fail resets practiceBPM to
                               // stabilizingEntryBPM/settlingEntryBPM/holdingEntryBPM (below) for
                               // whichever stage it demotes INTO, falling back to the ordinary -2
                               // step only when nothing's recorded there yet. Rule priority:
                               // needsRelearning's reset wins outright over the entry-tempo one when
                               // both would apply.
  stabilizingEntryBPM,         // number | null, default null (Pass 26 follow-up) — the practiceBPM
  settlingEntryBPM,            // this chunk had the moment it most recently, freshly entered each
  holdingEntryBPM,             // named stage (via promotion, or the chunk's very first-ever session
                                // for stabilizingEntryBPM specifically — that call IS Stabilizing's
                                // first entry). A real fail resets practiceBPM to the value recorded
                                // here for the stage it demotes INTO — see practiceBPM above and
                                // lib/ladder.js's computeLadderAdvance. Three flat scalar fields, not
                                // one nested object: storage.js's ladderStateDiffers/mergeProgress
                                // compare every ladder field with `!==`, which is reference equality
                                // for an object (always "different" across a fresh JSON parse even
                                // with identical contents) — flat scalars compare correctly by value,
                                // same as every other ladder field already does. A piece migrated
                                // from before this field existed backfills each null except the one
                                // matching its current stage, seeded from its current practiceBPM —
                                // see storage.js's backfillProgressLadderState. See
                                // Decisions.md#spaced-repetition--maintenance.
  tempoRatchetK,                // number | null, default null (Pass 59) — this chunk's own current
                                 // gap-proportional tempo-ratchet rate (see practiceBPM above),
                                 // defaulting to ladderConfig.tempoRatchet.k (0.3) when null/absent —
                                 // resolved at read time by computeLadderAdvance, never backfilled
                                 // to the literal default number. A soft-miss halves it (still
                                 // stepping practiceBPM forward, just more slowly); two qualifying
                                 // passes in a row restore it to the default; a real fail resets it
                                 // to the default outright, same as every other practiceBPM-adjacent
                                 // reset on a fail. Once practiceBPM is close enough to targetBPM
                                 // (ladderConfig.tempoRatchet.tempoAchievedThreshold, Pass 60 —
                                 // "tempo maintenance mode"), the step-size calculation substitutes
                                 // a small pinned rate (maintenanceK) in place of this tracked value
                                 // at the point of use only — this field itself keeps
                                 // stepping/halving/recovering underneath, completely unaffected;
                                 // there's nothing to "restore" on exit since it was never
                                 // overwritten. Backfills to null (not the literal default), same
                                 // false-import-conflict reasoning as the entry-BPM fields — an
                                 // untouched chunk migrated once vs. a raw export predating this
                                 // field must compare as equal, not as a genuine disagreement.
  holdingReviewCount,           // number | null, default null (Pass 61) — count of logged Holding
                                 // reviews (pass, soft-miss, OR fail all count) since this chunk
                                 // most recently, freshly entered Holding; resets to 0 on that fresh
                                 // entry (via promotion from Settling — Holding has no ceiling to
                                 // promote out of and no floor to fail out of without also leaving
                                 // Holding, so a fresh 0 is only ever reachable that one way).
                                 // Drives resolveRequiredReps (lib/confidence.js): on the review
                                 // where this count-plus-one is a multiple of 4 (the 4th, 8th,
                                 // 12th... since that fresh entry), the required-clean-reps
                                 // threshold for that one session is baseline + 1, reverting to
                                 // baseline every other review — replaces Holding's old escalating
                                 // tempo floor (ladderConfig.holding.tempoFloor* — retired in Pass
                                 // 61, and the three now-dead fields themselves removed from the
                                 // schema and Settings entirely in a later session, see below)
                                 // outright; meeting the rep requirement is
                                 // now sufficient on its own for a Holding pass to count toward
                                 // interval growth, no tempo condition attached. Backfills to null
                                 // (not 0), same false-import-conflict reasoning as tempoRatchetK
                                 // just above — found and fixed the same session this field was
                                 // added, having reintroduced that exact bug class for a brand-new
                                 // field. See Decisions.md#spaced-repetition--maintenance.
  nextDueDate,                 // string ("YYYY-MM-DD") | null — this chunk's next scheduled ladder
                                // review, recomputed on every logged session. Load-bearing since
                                // Pass 5: computeTimeline reads this directly to place the chunk's
                                // Tier 2 review (Algorithms.md#timeline--scheduler rule 4). Also read
                                // *outside* the plan's bounded days[] since Pass 8, by
                                // computeDueReviews(piece, chunkSet, asOfDate) (lib/maintenance.js),
                                // which compares it against a real calendar date to drive the due
                                // lists in Master Agenda and the Today tab — the reason this field
                                // was specified as a date rather than a plan-day int in the first
                                // place. See Algorithms.md#whats-due--the-live-maintenance-query.
                                // Both readers check needsRelearning FIRST and skip the chunk if
                                // true, regardless of what this value holds — a flagged chunk's
                                // nextDueDate still gets pinned to today the moment the flag turns
                                // on (see needsRelearning above), but that value is never actually
                                // surfaced anywhere while the flag is set; it's what a manual clear
                                // resumes review against. For a base chunk of a piece on reviewModel 2
                                // (Pass 140) this is the EARLIEST day of the review's window: the day
                                // it becomes available, and the day a chunk may first move up a stage
                                // (Pass 139); dueByDate, next, is the latest.
  dueByDate,                   // string ("YYYY-MM-DD") | ABSENT — Pass 140, a base practice chunk of a piece
                                // on reviewModel 2 only: the LATEST day of the next review's window
                                // (rule 6 of Algorithms.md#review-model-v2-planned), written by
                                // computeLadderAdvance next to nextDueDate. The key is simply ABSENT
                                // when there is no window (a window of one day, a piece on today's
                                // plan, a transition or combo, a chunk saved before this field) and
                                // never stored as null (withDueByDate, lib/ladder.js, removes it), so
                                // none of those is changed by this pass and no piece uploads again.
                                // Read only through effectiveDueByDate: absent, equal to or earlier than
                                // nextDueDate all mean "the same day", so a stale value left by a writer
                                // that moved nextDueDate alone is ignored. Part of the ladder state: it is in the
                                // undo snapshot (`ladderSnapshot.dueByDate`, written only on model 2 or where the
                                // key exists), in `LADDER_STATE_FIELDS` (a missing key and a null read the same),
                                // taken from the same side as nextDueDate by the import merge and by the practice
                                // union, and cleared when a rough or lost flag pins the review to today.
  tier1Done,                   // boolean, default false — passed through unchanged by
                                // computeLadderAdvance. For a piece on today's plan (reviewModel null)
                                // nothing sets it true: Pass 5's Tier 1 first touch is a live,
                                // recomputed-every-time decision (stage:null and zero sessions) that
                                // doesn't write back. **Since Pass 138**, on a piece with reviewModel 2
                                // the session handlers set it true (tier1DoneAfterSession,
                                // lib/scheduling.js) when the first session on a LATER calendar day than
                                // the chunk's learning session is logged, i.e. its next-day touch (it is
                                // set for any chunk then, not only one that owed a touch; whether a touch
                                // is owed is nextDayTouchState's job). Restored by undo through the
                                // session's ladderSnapshot like the other ladder fields.
  troubleSpots,                 // TroubleSpot[] | null, default null (Pass 91, experimental v1) —
                                // see #focus-spots-v1 below for the full shape and mechanism.
                                // Backfills to null, not [], same false-import-conflict reasoning
                                // as every ladder-state field above — every reader treats
                                // `entry.troubleSpots || []` identically either way.
}
```

### Ladder config (`piece.ladderConfig`)

Piece-level tunable data for the spaced-repetition maintenance ladder — see
[Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built)
for the full design. Hand-picked defaults, but **editable since Pass 17** —
`LadderConfigEditor` (`src/components/fields/LadderConfigEditor.jsx`),
under Settings' "Maintenance ladder" panel — not the hardcoded-only state
this section originally described.

```js
ladderConfig = {
  stabilizing: { intervalDays, graduationPasses, tempoFloorFraction },
  // intervalDays: 4 — review cadence. graduationPasses: 4 — consecutive
  // full passes needed to graduate. tempoFloorFraction: null — Stabilizing
  // has no tempo floor.
  settling: { intervalDays, graduationPasses, tempoFloorFraction },
  // intervalDays: 7. graduationPasses: 4. tempoFloorFraction: 0.7 — a
  // hand-picked point within the doc's ~70–75%-of-target range.
  holding: { startIntervalDays, maxIntervalDays },
  // startIntervalDays: 14. maxIntervalDays: 70 (10 weeks) — hand-picked
  // point within the doc's ~8–12-week cap range. No growth-rate field here
  // — Holding's interval growth is computed entirely from the same
  // 0.6×/1×/1.4× effectiveness multiplier concept adaptiveReviewOffsets
  // introduced (scheduling.js) — lib/ladder.js keeps its own small
  // duplicated copy of the multiplier itself now, per the doc's "not a
  // second multiplier system" instruction — see
  // Decisions.md#spaced-repetition--maintenance.
  // Used to also carry tempoFloorStartFraction/tempoFloorStepFraction/
  // tempoFloorCapFraction (0.85/0.05/1) — Holding's escalating tempo floor,
  // **retired as of Pass 61**: clearsStageFloor's Holding branch
  // (lib/ladder.js) stopped reading them, replaced by
  // progress[id].holdingReviewCount's periodic rep-only harder check (see
  // above). The three fields sat in the schema and stayed directly
  // editable, doing nothing, as a deliberately flagged loose end through
  // several sessions — **removed outright from the schema and
  // LadderConfigEditor in a later session**, once confirmed this
  // wouldn't touch the still-fully-active Tempo Ratchet (below) the user
  // was actually testing. A piece already saved with these fields keeps
  // them as harmless dormant data — same precedent as
  // piece.revival.purpose (Pass 55) — no migration added. See
  // Decisions.md#open-questions.
  bpmSteps: { pass, softMiss, fail },
  // pass: 2, softMiss: -2, fail: -2 — how much practiceBPM moves per
  // outcome on a chunk with no targetBPM to be gap-proportional against
  // (see tempoRatchet below for the primary, in-use mechanism as of
  // Pass 59). fail's flat fallback matches the other two rather than the
  // doc's original ~8-10 pullback — a user decision, see Decisions.md —
  // though in practice a real fail almost always uses its own separate
  // entry-tempo reset instead (see progress[id].practiceBPM above), not
  // this flat step.
  overrides: { passesNeeded, holdingMaxDays },
  // Pass 139, for a piece on reviewModel 2 only. ABSENT on every piece until the owner changes
  // a number in Settings' ladder editor, and absent again after "Reset to automatic": never
  // written as a default or as `null` (mergeLadderConfig builds the config from a named key list
  // and carries `overrides` only when the piece already has it), because a default written on
  // every load would change every piece's fingerprint and upload every piece again.
  // passesNeeded: { stabilizing?: { easy?, medium?, hard? }, settling?: { ... } } holds only the
  // cells she changed (a whole number of at least 1), each beating the table in lib/ladder.js's
  // PASS_TABLE_ROWS; a number equal to the table's own is not stored. holdingMaxDays: a whole
  // number of days, 30 when absent (effectiveHoldingMaxDaysV2); read since Pass 140 as the longest a Holding review
  // window may reach.
  // The old graduationPasses above stay what transitions, combos and run-throughs read, and what
  // a piece on today's plan reads for everything.
  tempoRatchet: { k, kCapBpm, tempoAchievedThreshold, maintenanceK },
  // k: 0.3, kCapBpm: 8 (Pass 59) — the default gap-proportional rate a
  // pass/soft-miss steps practiceBPM by (clamp(round(k * gap), 1,
  // kCapBpm)), and its per-session BPM ceiling. Each chunk tracks its own
  // current rate (progress[id].tempoRatchetK, above), seeded from this
  // default. tempoAchievedThreshold: 0.85, maintenanceK: 0.05 (Pass 60) —
  // once a chunk's practiceBPM is at/above this fraction of targetBPM
  // ("tempo maintenance mode," isInTempoMaintenance in lib/ladder.js), the
  // step-size calculation substitutes this small pinned rate for the
  // chunk's own tracked k, at the point of use only — the tracked rate
  // itself is never overwritten. No editing UI yet for any of these four
  // fields specifically (LadderConfigEditor's own "Tempo ratchet" heading
  // still only exposes bpmSteps, not this object — a pre-existing,
  // unrelated labeling gap, not something this session's changes caused).
}
```

All values are hand-picked, not derived from any study — same spirit
as `EFFORT_TO_MIN`/`LIBERAL_FACTOR` (see [Research.md](Research.md)). The
stage-transition math and BPM ratcheting that read this config
(`computeLadderAdvance` in `lib/ladder.js`) are wired into logging:
`handleLogSession` (`App.jsx`) calls it on every session and persists the
result. `computeTimeline` (`lib/scheduling.js`) also now reads the
resulting `nextDueDate` directly to schedule each chunk's Tier 1/Tier 2
review (Pass 5 — see
[Algorithms.md#timeline--scheduler](Algorithms.md#timeline--scheduler)).
As of Pass 8 the resulting `nextDueDate` is read a second way, outside the
plan entirely: `computeDueReviews` (`lib/maintenance.js`) compares it
against a real calendar date to drive the due lists in Master Agenda and
the Today tab, so a review still reaches the learner once a piece runs past
its original `daysToLearn` — see
[Algorithms.md](Algorithms.md#whats-due--the-live-maintenance-query) and
[Decisions.md](Decisions.md#spaced-repetition--maintenance).

Stage lengths, graduation pass-counts, tempo floors, and `bpmSteps` are all
editable via `LadderConfigEditor` (Pass 17, see above). For a piece on the new review plan the
same editor also shows the pass table and writes `overrides` (Pass 139). The four
`tempoRatchet` fields are the one part of this config still without their
own editing UI — `LadderConfigEditor`'s "Tempo ratchet" heading currently
exposes `bpmSteps` instead, a pre-existing labeling gap unrelated to
`tempoRatchet` itself.

`defaultPiece()` in `src/components/Wizard.jsx` is the literal source of truth
for this shape and its defaults — read it directly if this table and the code
ever disagree.

## Works (multi-movement pieces)

A **work** is a grouping label over ordinary pieces, nothing more. Each
movement is a complete, self-contained piece: its own chunks, timeline,
schedule, `progress`, and `revival` state, in its own `localStorage` key.
Movements are linked only by a shared `workId`, so chunking, scheduling,
confidence, revival and storage need no awareness that works exist.

- `workName` is the only thing the user types. `workId` is derived from it by
  `ensureWorkId` in `src/lib/works.js`, called on piece creation and on save
  from `SettingsTab`. Typing a work title on a standalone piece promotes it
  into a (single-movement) work; clearing the title drops it back out.
- `piece.name` stays the movement name, so every screen that already renders
  `piece.name` keeps working unchanged. Overview shows `workName` in the
  eyebrow above it; the sidebar switcher groups movements under it.
- There is deliberately **no** rolled-up "work progress" number. Movements
  differ enormously in length and difficulty, so a single combined percentage
  would be misleading; `PartSwitcher` shows each movement's own
  measures-touched figure side by side instead. See
  [Decisions.md](Decisions.md#multi-movement-works).

Helpers live in `src/lib/works.js`: `ensureWorkId`, `partsOfWork` (siblings in
creation order), `groupPiecesByWork` (ordered groups for the switcher).

`groupPiecesByWork` groups a work's movements together the moment it meets
the first one in the (now `sortOrder`-sorted, Pass 32a) piece list — a group's
position follows wherever its earliest-appearing movement sits, and every
movement joins that same group regardless of its own `sortOrder`. So a work's
movements stay visually contiguous in the switcher "for free," without
`sortOrder` or its reorder UI needing any work-specific logic — see
`sortOrder` above.

## Practice chunks vs. sections vs. transitions vs. combos vs. run-throughs

This distinction matters and is easy to get backwards:

- **`piece.sections`** — musical form, defined by the user, purely
  descriptive. Shown as a count on the dashboard. Never scheduled directly.
- **Practice chunks** (`kind: "section"`) — generated automatically by
  `generatePracticeChunks()` from `measureDifficulty` +
  `chunkMode`/`customChunkSize`. These are the actual units that get
  scheduled, logged, and scored. The `kind: "section"` name is a collision
  with `piece.sections` left over from an earlier iteration — a naming
  accident, not a relationship. Worth renaming to `"chunk"` if you touch
  this code; see [Architecture.md](Architecture.md#module-layout-the-old-suggested-refactor--now-done).
- **Transitions** (`kind: "transition"`) — auto-generated blocks spanning
  the seam between two adjacent practice chunks. Shown to the user as
  **"Review"**, not "Transition" — the label is softened, but the internal
  `kind` and scheduling logic still treat it as its own category.
- **Combos** (`kind: "combo"`, shown as **"Focus block"**) — larger blocks
  anchored on hard chunks, spanning from the midpoint of the previous chunk
  to the midpoint of the next. Reserved for the back half of the plan.
- **Section run-throughs** (`kind: "section-runthrough"`, shown as
  **"Section run-through"**) — a play-through of one full user-defined
  section. **Since Pass 49, not a one-time unlock** — it repeatedly comes
  due (1, then 3, then 5, ... logged sessions on the section's
  slowest-progressing chunk, a flat "+2" step forever), with a distinct
  locked/grayed preview state the day before the next threshold is
  crossed (`locked: true` on the object `computeSectionRunThroughs()`
  returns). Not scheduled by `computeTimeline`; computed live by
  `computeSectionRunThroughs()`. Interactable (loggable) only in
  `SectionRunThroughPanel`; **since Pass 51**, also read (display-only, not
  a second place to log) by Progress's estimated-vs-actual practice-time
  panel. See [Algorithms.md](Algorithms.md#section-run-throughs). **Unlike
  practice chunks/transitions/combos, a section run-through object carries
  no `effort` field** — there was never a scheduling budget to weigh it
  against, since it's never part of `computeTimeline`'s placement. A
  consumer that needs an effort-equivalent (Progress's time-estimate panel
  is the first) has to derive one itself from `measureCount *
  avgDifficulty`, the same math transitions/combos use for theirs.
- **Section transitions** (`kind: "section-transition"`, shown as
  **"Sections combined"**) — a play-through spanning two adjacent sections
  back to back. Unlocks only once *every* chunk in the whole piece has been
  practiced at least once — a deliberately late-stage drill.

`generateAllChunks(piece)` returns
`{ practiceChunks, transitions, combos, all }` — `all` is what most UI and
scheduling code iterates over; `practiceChunks` alone is what
dashboard/timeline-coverage stats use. Section run-throughs and section
transitions are **not** part of this return value — they're computed
separately by `computeSectionRunThroughs()`, since they aren't scheduled to
a specific day.

### `piece.progress` keys are not guaranteed to exist in the chunk set

This is the trap that caused a real crash (Pass 20), and it follows directly
from the split above. **`piece.progress` is persisted; the chunk set is
re-derived from `piece` on every render.** So a key in `piece.progress` may
have no matching entry in `generateAllChunks(...).all`, for three distinct
reasons:

- **`__consolidation__`** — a synthetic key for whole-piece run-throughs
  (`handleLogRunThrough`), never a chunk at all. Long-established; most code
  that walks `piece.progress` already special-cases it explicitly. Its
  `sessions[]` hold `{ day, stopCount, loggedAt, loggedDate }` plus, only when
  they exist, `durationSeconds` (Pass 137) and **`feel`** and **`early`** (Pass 142; `early: true` only on a run-through logged on an
  early run-through day, which revival's stop-count trigger skips) (`feel` is: the "how did
  that feel?" number, a whole number 1 to 10, saved only when one was picked;
  **nothing may read it to decide anything**, see
  [Algorithms.md](Algorithms.md#review-model-v2-planned) rule 5). An early
  run-through (Pass 142) logs under the plan day it sits on, in the same list; a
  run-through is not a review, so it writes nothing to any chunk's entry.
- **`__cold_start__`** — a synthetic key for the Cold-Start check (Pass 56,
  `handleLogColdStart`/`applyColdStartLog`, `lib/coldStart.js`): a
  whole-piece cold play-through logged after every section has been
  covered, offered again at a widening gap since the piece was last
  touched. Deliberately **not** folded into `"__consolidation__"` even
  though both are whole-piece play-throughs logged outside the normal
  per-chunk flow — see
  [Algorithms.md](Algorithms.md#logging-a-separate-synthetic-key-not-__consolidation__)
  for why keeping them structurally separate matters (mainly:
  `computeRevivalTriggers` reads every `"__consolidation__"` session's
  `stopCount` indiscriminately, and a Cold-Start session carries no
  `stopCount` at all). Sessions are shaped
  `{ day, avgBpm, notes, gapDays, loggedAt, loggedDate }` — no `stopCount`,
  no `doneDays` array on the entry (unlike `"__consolidation__"`, this
  isn't tied to a specific scheduled plan day the way a consolidation day
  is; `day` on each session is just `elapsedDay(piece)` at the time it was
  logged, for record-keeping). `lib/storage.js`'s
  `backfillProgressLadderState` and `ladderStateDiffers` skip
  `"__cold_start__"` the same way they skip `"__consolidation__"` (neither
  is a real chunk), via a shared `NON_CHUNK_PROGRESS_KEYS` list — initially
  missed for `"__cold_start__"` specifically (added only to one of the two
  functions), found on a same-session follow-up review and fixed by
  introducing that shared list so a third such key later only needs
  adding in one place.
- **`sr_<sectionId>`** — a section run-through. Logging one writes a normal
  progress entry under this id, but per the paragraph above it is *never* in
  `all`, on any piece. **This is not an edge case** — it happens the first
  time any user ticks off a section run-through.
- **Genuinely stale ids** — editing `totalMeasures`/`chunkMode`/
  `customChunkSize` regenerates chunk ids (sections/difficulty edits alone
  don't — chunk ids depend on those three fields plus `chunkSplitPoints`, which
  only splitting a chunk changes), orphaning progress
  entries logged before the edit. `migrateOrphanedProgress`
  (`lib/chunking.js`, resolved from an open question — see
  [Decisions.md](Decisions.md#open-questions)) now runs on every Settings
  save and reattaches an orphaned entry to whichever current chunk best
  overlaps its old measure range — but it's a best-effort heuristic, not
  guaranteed to find a confident match (two old chunks collapsing into one
  new one, or content genuinely removed), so a miss here is still
  possible and this guard is still required. Nothing discards an
  unmigrated entry either way: it's still the only record that the
  practice happened. See
  [Algorithms.md](Algorithms.md#migrating-orphaned-progress-after-a-chunk-id-shifting-edit)
  for the mechanism.

**Any code that iterates `piece.progress` keys and looks them up against the
chunk set must handle a miss.** Code that iterates `timeline.days[]` ids
instead is safe by construction, since the timeline is derived from the same
chunk set — that's why `TimelineTab`, `OverviewTab` and `DayChecklist` need
no guard while `ProgressTab`'s history did. `computePracticeHistory`
(`lib/history.js`) is the worked example of handling all three; see
[Algorithms.md](Algorithms.md#practice-history-labels).

## The two "how good is this chunk" scores — don't conflate them

There are two independent scores, computed differently, used in different
places, and they can disagree:

| | `computeConfidence` | `computeProgressTier` |
|---|---|---|
| Shape | continuous 0–100 | one of `untouched / learned / comfortable / mastered` |
| Inputs | full session history: reps, tempo vs. target, recency decay, self-reported effectiveness, difficulty/recurring adjustments, a rough/lost flag cap | the chunk's spaced-repetition ladder `stage` (as of Pass 6 — see below) |
| Overridable | yes, via `manualConfidence` | no |
| Used by | Piece Map, Focus Panel, Progress ("most improved" and the confidence-by-difficulty bars) | Overview's "Practice progress" bar, `PartSwitcher`'s untouched-measure count |

This is a real open question, not a documented design decision — see
[Decisions.md](Decisions.md#open-questions). If you're adding a new
"how confident is the learner in this chunk" surface, check both before
assuming which one is canonical.

Worth knowing why they disagree at all: they were never designed
together. `computeConfidence` has existed since the app's very first
commit. `computeProgressTier` was added much later (commit `45414ea`,
*"Replace difficulty balance with practice progress bar on dashboard"*)
to replace an unrelated, purely static Overview panel — the piece's fixed
easy/medium/hard measure split — with a practice-progress bar, and was
originally written for that one widget using the simplest available
signal at the time (most-recent clean-rep count), not to complement or
check against confidence. The disagreement isn't drift from a shared
design; there never was one — and Pass 6 didn't unify the two, it just
gave `computeProgressTier` a better single input to work from (see
below). They can still disagree in every other way they always could
(e.g. a `manualConfidence` override with no corresponding ladder
movement) — this remains the same real, open, unresolved question.

A spaced-repetition ladder (per-chunk `stage`/`practiceBPM` state — see
[Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built))
was flagged here as a related, third signal once its schema landed. The
stage-math is built (`computeLadderAdvance`, `lib/ladder.js`) and live —
every logged session advances it (`handleLogSession`, `App.jsx`).
**Confirmed inert with respect to *confidence*, deliberately**:
`computeAutoConfidence` still does not read `stage`/`consecutivePasses` at
all — a decision made explicitly while wiring the ladder in, not an
oversight, and unchanged by Pass 6. See
[Decisions.md](Decisions.md#spaced-repetition--maintenance). **It is,
however, no longer inert with respect to `computeProgressTier`**: Pass 6
rewired that function to bucket directly off `stage` instead of raw
rep-count, specifically so a chunk demoted by a rough/lost flag drops a
tier in the Overview bar the same way its confidence number drops
elsewhere — see [Algorithms.md](Algorithms.md#confidence) and
[Decisions.md](Decisions.md#spaced-repetition--maintenance) for the
reasoning. Whether the ladder eventually replaces one of the two scores
above outright, becomes a new canonical third one, or stays split exactly
like this (feeding one, not the other) long-term is still not decided —
revisit once Stage 3 ("learned") is actually defined against real data,
per that same decision.

### Overall piece confidence: a rollup, not a third independent score

**Pass 58's `piece.manualOverallConfidence` / `computeOverallConfidence`
(`lib/confidence.js`) is deliberately not a third entrant in the table
above.** It's an effort-weighted average built directly *from*
`computeConfidence` across every practice chunk — not an independently
computed signal the way `computeProgressTier` or the ladder `stage` are.
Concretely: it inherits whatever `computeConfidence` already says for each
chunk (including that chunk's own `manualConfidence` override and any
rough/lost/`needsRelearning` cap), so it can never itself introduce a
*new* disagreement with `computeConfidence` the way `computeProgressTier`
can — it's the same information, just rolled up to one piece-level number.
It has its own, separate manual-override escape hatch
(`manualOverallConfidence`, distinct from any chunk's `manualConfidence`),
so a learner can disagree with the *rollup* specifically without touching
any individual chunk's own override — that's the one place this stat has
independent state of its own, not a computed disagreement with the table
above.

**Also distinct from `isPieceLearned`** (`lib/ladder.js`, Pass 39's Stage 3
rollup) — that's a strict boolean (every chunk's ladder `stage` at
Holding) answering "is the learning plan itself done," continuous
`computeOverallConfidence` answers a different, always-moving question
("how confident does this piece read right now") that can sit anywhere
from 0–100 well before or after `isPieceLearned` flips true. Deliberately
not wired to each other — see
[Decisions.md](Decisions.md#overall-piece-confidence) and
[Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented).

## Revival

Revival (recovering a piece that was learned once but has gone stale — see
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md)) is additive: it reuses
`progress`, `manualConfidence`, and the existing chunk/transition data
model rather than introducing a parallel one. Its own state lives entirely
under `piece.revival`:

```js
revival = {
  active,                    // boolean — an entry/reassessment/plan cycle is in progress.
                              // NEVER read this field directly to ask "is this piece in
                              // revival" — call isInRevival(piece) (lib/revival.js), the
                              // single source of truth every gate in the app routes
                              // through. See Algorithms.md#isinrevival--one-definition-of-in-revival
  startedAt,                 // epoch ms | null — a TIMESTAMP, not a second in-revival flag.
                              // Set and cleared in lockstep with `active`, but its actual
                              // job is being the cutoff computeComboEscalations uses to
                              // decide which logged sessions belong to the current run.
                              // That is the only thing that should read it
  purpose,                   // 'performance' | 'lesson' | 'enjoyment' | 'checking' | null —
                              // dormant since Pass 55: RevivalEntryModal's "What's this
                              // revival for?" field (and REVIVAL_PURPOSE_OPTIONS) was
                              // removed, so nothing collects this anymore and it's always
                              // null going forward. Left defined on the schema rather
                              // than stripped (storage.js's fallback and Wizard.jsx's
                              // defaultPiece() both still default it to null) —
                              // non-destructive, matching this codebase's usual migration
                              // philosophy for a field nothing reads. A piece saved before
                              // Pass 55 may still carry a real value from an earlier
                              // revival; already unread before this pass (Pass 38 dropped
                              // its last display surface — see Decisions.md#revival), so
                              // this doesn't change what happens to old data.
  tempoLadderStartFraction,  // number, default 0.6 — starting point for computeTempoLadder,
                              // as a fraction of target BPM. Collected at revival entry
                              // (RevivalEntryModal) and editable afterward from SettingsTab's
                              // "Revival settings" panel (shown only while isInRevival(piece);
                              // RevivalTab's own panel of the same name before Pass 88, which
                              // deleted RevivalTab.jsx) — see Algorithms.md#revival
  reassessmentComplete,      // boolean — gates whether TodayTab's revival branch (Pass 88;
                              // RevivalTab before it) shows the reassessment pass or the
                              // generated plan
  plan,                      // null | { days: [{ dayNumber, itemIds, minutes }], totalItems,
                              //          generatedAt } — see computeRevivalPlan, Algorithms.md#revival
}
```

A piece saved before Pass 35 may still carry a `revival.performanceTempo` field from
when a piece-wide tempo override existed — left stored-but-unread rather than
migrated away (non-destructive; nothing reads it). New and freshly-defaulted
`revival` objects (`defaultPiece()` in Wizard.jsx, and storage.js's
fallback for a piece with no `revival` object at all) no longer include it.

`handleEndRevival` resets this object back to its `active: false` defaults
(clearing `startedAt` in the same write); it does **not** clear
`progress[id].flag`, `progress[id].manualConfidence`, or
`piece.memoryAnchors` — those are treated as durable chunk metadata, not
scoped to a single revival cycle.

**`active` and `startedAt` always move together** — `handleStartRevival`
sets both, `handleEndRevival` clears both — so no code should ever need to
check both, and none does. `isInRevival(piece)` is the one function that
answers "is this piece in revival"; `startedAt` is read only as a
timestamp, by `computeComboEscalations`. One caveat worth knowing before
touching migration: `validateAndMigratePiece` restores this object
**all-or-nothing** (`piece.revival || {…defaults}`), unlike `ladderConfig`,
which gets a field-by-field `mergeLadderConfig`. A *partial* `revival`
object therefore keeps its holes. Not reachable through normal use, but
logged as an open issue — see
[Decisions.md](Decisions.md#open-questions).

There is deliberately no separate "reassessment confidence" field: the
revival reassessment pass **is** `progress[id].manualConfidence`, exposed
through a faster 5-preset UI (`CONFIDENCE_PRESETS`, `src/lib/constants.js`
— labels relabeled Lost/Rough/OK/Comfortable/Solid in Pass 54, same five
0/25/50/75/100 values) rather than a new 0-100 (or 0-4) field. See
[Decisions.md](Decisions.md#revival) for why.

## Focus spots (v1)

**Experimental, Pass 91.** A focus spot is a specific passage within a
practice chunk that needs slow, deliberate, minutes-based drilling before
it's ready for the chunk's normal reps/BPM tracking — an awkward stretch, a
tricky rhythm, a spot that keeps getting forgotten; deliberately not framed
as purely technical (see [Decisions.md](Decisions.md#focus-spots-v1) for
the naming history). Built additively on top of the existing data model,
same spirit as Revival above: no separate top-level collection, just a new
array nested under the chunk's own `progress[id]`.

```js
TroubleSpot = {
  id,           // string, e.g. "fs_muli8uvo_nuc42u4wyf": newId("fs"), since
                //   Pass 107 (older spots keep "fs_<timestamp>_<random>")
  name,         // string — what the learner called it
  position,     // string, required (not optional as of the same-session
                // follow-up below) — a measure label like "47", "47a", or
                // "47-49", validated by parseMeasurePosition (lib/utils.js)
                // against the piece's own totalMeasures at both creation
                // points (Wizard's FocusSpotsStep, ChecklistItem's inline
                // add-spot form). Still just the display string — the
                // parsed numbers below are what anything actually reads.
  startMeasure, // number | null — parsed from position at creation time
  endMeasure,   // (or edit time, for the Wizard's own edit path). null on
                // a spot saved before this validation existed and never
                // recoverable from its old position text either (see
                // backfillSpotMeasures, lib/storage.js) — no ground truth
                // to check, so it's left exactly as it is rather than
                // guessed at. This is what reassociateTroubleSpots
                // (lib/chunking.js) matches against a chunk's own
                // start/end range to find this spot's real current home,
                // instead of trusting whichever chunk id it happens to be
                // nested under — see Algorithms.md#focus-spots-v1.
  length,       // reserved, always null in v1 — no UI reads or writes it.
                // Kept in the schema now specifically so a future pass
                // (merging resolved spots upward into larger units) has
                // somewhere to put it without a schema change — deliberately
                // deferred, not built, this pass.
  fromSetup,    // boolean — true only for a spot created via the Wizard's
                // "Focus spots" step; false for one added later from a
                // chunk's own Daily Practice card ("+ Add a focus spot",
                // ChecklistItem.jsx). This is the one field the whole
                // scheduling mechanism turns on — see focusSpotGate,
                // lib/scheduling.js, and Algorithms.md#focus-spots-v1 for
                // why the distinction has to be captured at creation time
                // rather than derived later.
  resolved,     // boolean, default false
  resolvedBpm,  // number | null — the clean BPM entered when "Achieved /
                // Doable" was confirmed. Also what seeds the parent chunk's
                // own progress[id].practiceBPM once every spot on it
                // resolves (App.jsx's handleResolveFocusSpot) — see
                // Algorithms.md#focus-spots-v1.
  resolvedAt,   // epoch ms | null
  sessions: [{ loggedAt, loggedDate, durationSeconds }],
                // One entry per logged attempt against this ONE spot —
                // structurally separate from the parent chunk's own
                // `sessions` array above, and deliberately never merged
                // into it: a trouble-spot session is not evidence of
                // whole-chunk practice, so nothing that reads
                // progress[id].sessions for confidence/outcome computation
                // ever sees these. No `day` (plan-day int) field, unlike a
                // normal chunk session — a gated chunk has no plan day at
                // all to attach one to, so this only ever carries a real
                // calendar date (loggedDate), the same field week-boundary
                // math and cross-piece totals already key off elsewhere in
                // this codebase.
}
```

**Two entry points**, both writing into the same array, distinguished only
by `fromSetup`:

1. The Wizard's own "Focus spots" step, right after the difficulty
   heat-map — a piece-level yes/no (`piece.troubleSpotsEnabled`), and
   answering yes opens a paginated (15 chunks/page) chunk-by-chunk spot
   editor inline, writing `fromSetup: true`.
2. A chunk's own Daily Practice card, "+ Add a focus spot"
   (`ChecklistItem.jsx`, shown only while `piece.troubleSpotsEnabled` and
   the chunk isn't already paused) — for a spot discovered mid-practice,
   writing `fromSetup: false`.

`piece.troubleSpotsEnabled` (see the piece object above) is UI-only — it
gates whether the "add a spot" affordances are offered, never whether an
already-flagged spot keeps gating or pausing its chunk.
`piece.troubleSpotDefaultMinutes` is **not** UI-only in that same sense as
of a same-session follow-up — see the field's own comment above and
[Algorithms.md](Algorithms.md#focus-spots-v1) for the enforced minimum it
now drives on `FocusSpotCard.jsx`. Neither field ever affects
`focusSpotGate` (`lib/scheduling.js`) or the introduction-gating mechanism
itself — that reads `progress[id].troubleSpots` directly, regardless of
either piece-level setting. See
[Decisions.md](Decisions.md#focus-spots-v1) for the judgment calls behind
`fromSetup`, the BPM-seeding rule, and what this pass deliberately left
out (Settings-side spot management, wiring focus-spot minutes into any
cross-piece "time practiced" total).

## Technique practice data (app-level)

**Stored since Pass 100; on screen since Pass 101.** Technique practice data is
**app-level, not part of any piece**: one `localStorage` key of its own,
`measureone-technique`, with its own update path (`updateTechnique`,
`App.jsx`). It never goes through `setPieces` or `updatePiece`. **In backups
since Pass 104:** the backup file gets a top-level `technique` block (this
whole object, with its own `schemaVersion`) beside `pieces`; everything
else in the file is unchanged, and a backup without the block imports as
before. Importing merges it into what's here (`mergeImportedTechnique`,
`lib/storage.js`), never replacing it — see
[Algorithms.md](Algorithms.md#import-merge). The only
piece-level addition is two optional fields, built in Pass 103:
`homeKey` and `otherKeys` (see [The piece object](#the-piece-object)). Pieces
link to scales **by key, never by specific scale**. The keys of every active
piece (paused and archived don't count; mid-revival does) feed the engine's
repertoire pace and the "Repertoire in this key" tag, via
`repertoireKeysFromPieces` (`lib/technique.js`).

The schema is `validateAndMigrateTechnique` / `defaultTechnique`
(`lib/storage.js`); the engine that reads it is `lib/technique.js`.

```js
{
  schemaVersion: 1,             // a save with none is read as version 1
  items: [{
    id, form: "scale" | "arpeggio",
    tonic: "F#",                // any spelling; enharmonics compare equal
    quality: "major" | "minor",
    minorForm: "natural" | "harmonic" | "melodic" | null,
    octaves: 1-4, hands: "together" | "thirds" | "sixths",
    evenTempo: number | null,   // last verified even tempo
    checkOctaves: 1-4,          // octaves for the even-rhythm check
    lastCheckedDate: ISO | null,   // last time a tempo was logged
    lastCheckedAt: number | null,  // the exact time (ms since 1970) it was logged (Pass 118);
                                   // null for a tempo logged before this existed. Lets the later of
                                   // two devices' tempos for the same day win when they are merged.
    lastPracticedDate: ISO | null, // last check-off of any kind
    practicedDates: [ISO],      // last 14 days of practice; the weekly pace reads it
    starred, inRotation,
  }],
  methodState: { [methodId]: { starred, enabled } }, // built-ins live in code
  customMethods: [{ id, name, technique, description, appliesTo, custom: true }],
  methodLastUsed: { [itemId]: { [methodId]: ISO } }, // written only on completion
  walkPosition: 0-23,           // circle-of-fifths position; moves on completion
  dayList: { date: ISO, tasks: [{ itemId, methodIds, done, tier, tempo,
    seconds?, undo? }] } | null, // undo: only on a done task (Pass 101) — what
                                // the check-off changed, for uncompleteTask,
                                // plus the check octaves at the time.
                                // seconds: only on a done task (Pass 137) — whole
                                // seconds the card's timer ran, saved with the
                                // completion; no key when there was no time;
                                // cleared by an undo; kept for that day only
                                // (the list is replaced daily). A part of the
                                // task's done state for the merge.
  settings: { scalesPerDay: 3, minutesPerScale: 5 }, // defaults only, no UI in v1
  partTimes?: { [part key]: epoch ms }, // Pass 126 — when a scale's octaves (`octaves:<id>`),
                                // hands (`hands:<id>`) or one of the two settings
                                // (`setting:<name>`) last changed; absent until one has.
                                // The later change wins a contest; updatedAt stands in
  updatedAt: epoch ms | null,
}
```

- **`practicedDates` isn't in the design brief.** The engine's weekly pace
  (starred about 3 days a week, repertoire about 4) needs to count the days
  practiced this week, which `lastPracticedDate` alone can't give.
- **Loading never throws.** A missing key gives defaults, and each
  wrong-typed field falls back on its own rather than failing the whole
  load. Unreadable JSON is copied to `measureone-technique-corrupt` before
  defaults replace it, so the next save can't silently destroy it.

## Known simplifications worth knowing about

- The effort→minutes conversion (`EFFORT_TO_MIN = 2.5`), the schedule-estimate
  padding (`LIBERAL_FACTOR = 1.2`), and the assumed on-task efficiency ratio
  (`0.65`, used as a literal magic number in three places — `ScheduleFields`
  and `handleReschedule` — rather than a single named constant) are
  hand-picked, not derived from any real practice-time study. See
  [Research.md](Research.md).
- The 0.6×/1.4× multiplier values (originally `adaptiveReviewOffsets`'s;
  `adaptiveReviewOffsets` itself is no longer called by `computeTimeline`
  as of Pass 5, superseded by Tier 1/Tier 2 review placement — see
  [Algorithms.md#adaptive-review](Algorithms.md#adaptive-review)) and the
  confidence formula's weights are similarly hand-picked, not learned from
  outcomes. Both now key off `session.outcome` (pass/soft-miss/fail) rather
  than the old free-standing `effectiveness` self-report — see
  [Decisions.md](Decisions.md#spaced-repetition--maintenance).
- BPM zones and per-chunk difficulty reassessment both write directly into
  `piece.measureDifficulty` / `piece.bpmZones` — there's no undo history,
  and none is planned; this is an accepted simplification, not a defect.
  **A logged session's ladder effects are a different story — resolved,
  not a simplification.** Undoing a session (`handleUnlogSession`,
  `App.jsx`) now fully reverses `stage`/`practiceBPM`/`nextDueDate`/every
  other ladder field it advanced, via the `ladderSnapshot` each session
  carries (Pass 10, built) — see
  [Algorithms.md](Algorithms.md#session-outcomes--the-maintenance-ladder)
  for the exact mechanics, including which fields are required for a full
  reversal versus optional/backward-compatible.
- `manualConfidence` has no recorded set-date, which is why
  `computeConfidenceAsOf` (used for "most improved this week") can't
  correctly exclude a manual override that was set *after* the historical
  cutoff being reconstructed — see [Algorithms.md](Algorithms.md#confidence).
- **Resolved as of Pass 39, not a simplification anymore in the sense this
  list means:** "is every chunk at Holding" is now a real, queried rollup —
  `isPieceLearned(piece, chunkSet)` (`src/lib/ladder.js`), computed fresh
  off `chunkSet.practiceChunks`/`progress[id].stage`. The remaining gap is
  narrower than before: this is a *live derivation*, not a first-class
  *persisted* piece-level "learned" state — nothing writes a `piece.stage`
  or similar field, so a feature that needs to gate on "learned" as stored
  data (e.g. the still-unbuilt "gate revival entry behind maintenance" item)
  still has nothing to read for that specific purpose. See
  [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan),
  [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented),
  and [Decisions.md](Decisions.md#open-questions).
- `piece.progress[id].doneDays.length` (surfaced in PieceMapTab as
  "Sessions logged") counts distinct days touched, not sessions logged —
  pre-existing behavior that was a distinction without a difference before
  same-day multi-session logging existed, but is now a mildly misleading
  label PieceMapTab.jsx hasn't been updated to reflect.
- `diffMode: 'simple'` and `recurringMode: 'basic'` are reachable only on
  pieces saved before their quick-count UI was removed — see
  [Decisions.md](Decisions.md#ux).
