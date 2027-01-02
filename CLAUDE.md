# MeasureOne — Project Context

## Read this first

The full product vision, design philosophy, data model, algorithms, and
decision history live in [`docs/`](docs/README.md) — start there for
anything beyond "how do I run this thing." In particular, read
[`docs/AI-GUIDELINES.md`](docs/AI-GUIDELINES.md) before proposing a product
change or adding a feature; it tells you which document in `docs/` answers
which kind of question, and what to do (record a decision, update a doc)
alongside a code change.

This file (`CLAUDE.md`) is the fast, auto-loaded orientation layer: tech
stack, how to run it, where things live in the code, and the handful of
operational rules that matter every session. It intentionally does **not**
duplicate the deep reference material in `docs/` — if something here and
something in `docs/` ever disagree, `docs/` is canonical for product/design
reasoning, and the actual source code under `src/` is canonical for
implementation fact. **It is rules and orientation, not a changelog:** what each
pass added is one line each in "What each pass added" at the end, and the full
story is in `docs/` and `git log`. (It was compacted on 2026-10-16 from a
2,500-line pass-by-pass log. If a rule or a detail you expected is missing, the old
text is `git show 209d77a:CLAUDE.md`; check there and in `docs/` before assuming it
never existed.)

## What this app is

MeasureOne is a practice-planning tool for musicians learning a new piece:
it turns "I have to learn 120 measures in 3 weeks" into a concrete,
day-by-day plan, and reacts to how practice is actually going rather than to
a fixed calendar. It is **not** a metronome, notation app, or recording
tool. See [`docs/Vision.md`](docs/Vision.md) for the full mission and
[`docs/Product-Principles.md`](docs/Product-Principles.md) for the design
philosophy — most importantly, **confidence is earned, not assumed**, and
**there are no streaks or punishment mechanics, permanently**.

## Tech stack

- React 18 (function components + hooks only, no class components)
- `lucide-react` for icons
- No CSS framework — a single hand-written CSS string (`const CSS = \`...\``)
  injected via a `<style>` tag inside the root component, using CSS custom
  properties defined on `.measureone-app`. No Tailwind, no CSS modules.
- No backend of our own. The working copy is always client-side `localStorage`.
  An optional account sign-in (Supabase), by invitation and, since open sign-up went
  live on 2026-11-14 (Pass 135), by a person creating their own (the form shows only
  while the service accepts sign-ups, requires the confirmation email and the build has
  the bot check's site key), exists on sites
  connected to an account service (the live site too, since Pass 114): signed in,
  this browser's pieces and technique library are copied to the account and kept
  current, can be restored or brought back with "Get changes", and the app notices
  when another device changed something. **Changes from other devices arrive by
  themselves only if the person turns on a switch that is OFF by default (Pass 120);**
  otherwise they are noticed and "Get changes" is the way in. See "Accounts, sync
  and deploys" below.
- No React Router — navigation is a simple `activeTab` string in state.

## Running it locally

```
npm install
npm run dev
```

Vite dev server, default port 5173. `npm run build` produces a static
`dist/` — no server-side requirements, deployable to any static host.

## Where things live

```
MeasureOne.jsx/
├── CLAUDE.md
├── docs/              # canonical product/design/architecture reference
├── index.html
├── package.json
├── vite.config.js
├── DEPLOYMENT.md      # Vercel setup, the live site's settings, rolling back
├── public/sw.js       # Pass 123: the offline worker, copied into the build untouched
│                      # (so plain ES5); see "Opening the app with no connection" below
├── public/privacy.html, terms.html   # Pass 133: the privacy policy and terms, plain
│                      # static pages (see "The privacy policy and terms" below)
├── vercel.json        # Pass 133: the two short-address rewrites (/privacy, /terms), the
│                      # repository's only Vercel config (see DEPLOYMENT.md)
├── scripts/           # check-rls.mjs: the account security check (Pass 114);
│                      # not part of the app or of `npm test`
├── supabase/migrations/   # the account database's three SQL files (0003 = Pass 130's
│                          # delete-my-account function); applied by hand in the
│                          # Supabase SQL Editor, never by the app
├── supabase/templates/    # Pass 129: the five sign-in email texts, the RECORD of
│                          # what each Supabase project's dashboard holds live
├── test/              # `npm test`: node:test over lib/ only
└── src/
    ├── main.jsx        # ReactDOM entry point, just mounts <App />
    ├── App.jsx         # state + layout only — owns updatePiece and every
    │                   # handler, renders the sidebar + active tab
    ├── lib/            # pure functions: chunking, scheduling, confidence,
    │                   # revival, storage, technique, shared constants/utils,
    │                   # and the account code (backend.js, accountSync.js,
    │                   # pieceMerge.js, techniqueMerge.js, tabSync.js, settleFlow.js,
    │                   # recentlyDeleted.js) — no JSX
    └── components/     # everything with JSX: NumberInput, Wizard, field
                         # editors (fields/), and every tab (tabs/)
```

`App.jsx` used to be a single ~3,900-line file holding every component, all
business logic, and all styles — a holdover from the app's origin as a
single-file Claude.ai artifact. It's since been split along the lines
[`docs/Architecture.md`](docs/Architecture.md) describes; that doc has the
full file tree and the reasoning behind where things landed.

For the full component map and state-management conventions, see
[`docs/Architecture.md`](docs/Architecture.md). For the complete `piece` /
`ChunkProgress` schema, see [`docs/Data-Model.md`](docs/Data-Model.md) — the
literal source of truth for the schema is `defaultPiece()` in
`src/components/Wizard.jsx` (the only place it's consumed). For how
chunking, scheduling, and confidence are actually computed, see
[`docs/Algorithms.md`](docs/Algorithms.md).

## Rules that matter every session

- **Use `updatePiece(updaterFnOrValue)` for any change to the active
  piece — never `setPieces` directly.** Every mutation goes through it.
- **Use `NumberInput` for every numeric field, never a raw
  `<input type="number">`.** It decouples displayed text from the committed
  value (commits on blur/Enter) to avoid a controlled-input bug where
  clearing a field to retype gets fought by React re-rendering the old value
  mid-keystroke. Its optional `onDraftChange` and `acceptPlaceholderOnTab`
  props are described in [`docs/Architecture.md`](docs/Architecture.md#main-ui-components).
- **Setup and editing share the same field-editor components**
  (`BasicsFields`, `SectionsEditor`, `DifficultyEditor`, `RecurringEditor`,
  `ScheduleFields`, `BpmZonesEditor`, `RecordingsEditor`, `DocumentsEditor`)
  between `Wizard` and `SettingsTab`. Add new piece-level fields to one of
  these, not to a parallel implementation in each flow.
- **Specific regressions to watch for** if you touch scheduling —
  full context in [`docs/Algorithms.md`](docs/Algorithms.md#timeline--scheduler)
  and [`docs/Decisions.md`](docs/Decisions.md#scheduling):
  - Transitions must be scheduled as soon as both flanking chunks are
    introduced. If an index-based spread (`i % backSpan`-style) reappears on
    the *transitions* loop, that's a past bug coming back (it belongs only
    on the combos loop).
  - "Behind schedule" must trigger only when a chunk's scheduled day has
    already passed with zero sessions logged — never a same-day cumulative
    planned-vs-actual comparison.
  - For a `scheduleMode: "minutes"` piece, `reconcileMinutesPerDaySchedule`
    (`lib/scheduling.js`) recomputes `daysToLearn` from scratch on every
    load. A reschedule that deliberately extends `daysToLearn` past that
    (App.jsx's `handleReschedule`, "doesn't fit" branch, minutes-mode path)
    relies on that function's `rescheduleMarker`-gated floor to not get
    silently reverted on the next reload — found as a real bug (extension
    worked in-session, vanished on reload) before the floor existed. If you
    touch this function, keep the floor or the reschedule-extend feature
    silently breaks again. **Since Pass 143 no load path calls it directly:**
    `validateAndMigratePiece` and `planPieceMerge` call `reconcileMinutesPlan`
    (`lib/minutesPlan.js`), which hands a piece on today's plan (or planned by days) to
    this function untouched and, for a piece on review model 2, hands it a plan-forward
    day count as its second argument, so the floor still exists once. A new caller uses
    `reconcileMinutesPlan`; a test fails if `storage.js` or `pieceMerge.js` calls this directly. Switching a piece's review plan in
    Settings goes through `pieceWithReviewModel` (same file), which re-derives a minutes piece's length at once.
  - **"The calendar ran out" is not the same question as "the plan is
    actually finished" (Pass 39).** Every surface that decides whether a
    piece has run past its plan — `TodayTab`'s `pastPlan`, `MasterAgendaTab`'s
    per-piece day lookup, `ScheduleBanner`'s suppression, `planRescheduleForPieces`'
    eligibility, `SettingsTab`'s Archive-button gate, and `OverviewTab`'s
    "Continue learning"/"Continue maintenance" relabel — must go through
    `isPlanActuallyComplete(piece, chunkSet, timeline)` (`lib/scheduling.js`),
    never a raw `elapsedDay(piece) > timeline.days.length` comparison. A
    `scheduleMode: "days"` piece whose target date passed with real work still
    outstanding is *behind*, not *done*; a new call site that reaches for the raw
    comparison brings this regression back. See
    [`docs/Algorithms.md`](docs/Algorithms.md#detecting-that-a-piece-has-run-past-its-plan).
  - **Rescheduling a piece more than once must chain through its whole
    reschedule history (Pass 48 follow-up).** `getEffectiveTimeline`
    (`lib/scheduling.js`) recurses through each `rescheduleMarker`'s `previous`
    link to compute what came before the *current* marker's `asOfDay`, rather than
    always calling `computeTimeline` fresh; without that, a second reschedule
    silently discards what the first placed for the days in between, including a
    session genuinely logged there. Every place that constructs a new marker
    (`App.jsx`'s `handleReschedule`; `planRescheduleForPieces` and
    `computeMinutesModeAutoExtend`, both `lib/scheduling.js`) must set
    `previous: piece.rescheduleMarker || null`, or this regression comes back for
    that path. A piece rescheduled twice before this fix has no `previous` link to
    recover; it corrects itself on its next reschedule. See
    [`docs/Algorithms.md`](docs/Algorithms.md#rescheduling) and
    [`docs/Decisions.md`](docs/Decisions.md#scheduling).
  - **Introduction placement must be fully settled (including Pass 90's
    load-smoothing) before transitions/combos/reviews compute anything from
    `introducedDay` (Pass 90).** `computeTimeline`'s Phase A.5 (introduction-only
    smoothing, scoped to `frontDays`) runs immediately after chunks are placed and
    *before* the `transitions.forEach`/`combos.forEach` loops, never after: if a
    chunk's introduction day could still change once those loops have read it, a
    transition/combo ends up anchored to a day its dependency has since moved away
    from. See [`docs/Algorithms.md`](docs/Algorithms.md#timeline--scheduler) rule 1
    and [`docs/Decisions.md`](docs/Decisions.md#scheduling).
  - **The daily-workload smoothing pass (`smoothOverloadedDays`, rule 5) must
    never move a Tier 1 item, in either of its two call sites (Pass 90).** Tier 1
    is where schedule pressure deliberately never gets absorbed; a movable-items
    pool that includes Tier 1 by accident would silently reintroduce what that
    design rejected. See [`docs/Algorithms.md`](docs/Algorithms.md#timeline--scheduler).
  - **`sortPracticeChunksForIntroduction`'s hard-chunk-neighbor check matches by
    measure boundary (`prev.end + 1 === c.start`), never by raw array index
    (Pass 89).** Array-index adjacency is only right for the pristine, gapless list
    `generateAllChunks` produces; a rescheduled remainder
    (`getEffectiveTimeline`'s `subChunkSet.practiceChunks`) is a *filtered*
    subsequence with gaps, and index adjacency there calls two chunks neighbors
    because whatever sat between them is gone. A real, reproduced bug. Keep the
    boundary-based match. See
    [`docs/AI-GUIDELINES.md`](docs/AI-GUIDELINES.md#position-based-logic-is-only-correct-for-the-caller-whose-list-it-was-written-against)
    for the general lesson and [`docs/Decisions.md`](docs/Decisions.md#scheduling).
  - **`reassociateTroubleSpots` (`lib/chunking.js`) matches a focus spot to its
    chunk by measure position (`startMeasure`), never by trusting the chunk id it's
    nested under (Pass 91).** The same lesson as the bullet above: chunk ids are
    `c${start}`, so a chunking-scheme edit (`customChunkSize` 8 → 4) can produce an
    id that still exists but now covers different measures (a "c9" meaning 9–16,
    then 9–12), and an id-existence check reads that as continuity.
    `migrateOrphanedProgress` reattaches whole entries by best overlap; this function
    catches what that one can't. Keep the measure-position check — simplifying it to
    "does this id still exist" silently reintroduces the spot-orphaning bug it was
    built to fix. See [`docs/Algorithms.md`](docs/Algorithms.md#focus-spots-v1).
- **`Wizard` is create-only.** Editing an existing piece always goes through
  `SettingsTab`, never the wizard.
- **Piece Map chunk detail is a modal, not inline** — this was a deliberate
  UX fix (inline rendering was invisible below the fold); don't revert it.
- **Piece Map's grid shows only base practice chunks — this is deliberate,
  not a bug to "fix" by restoring transitions/combos to it (Pass 50).** Reach
  those through the chunk-detail modal's "Related chunks" field instead.
  `PieceMapTab` is ordinary (non-revival) Piece Map only: Revival's reassessment
  has its own `ReassessSequencePanel`, so the grid filter is unconditional. A chunk
  split in two is drawn beside its other half inside one dashed box, derived live
  from `piece.chunkSplitPoints` (display only).
- **Section run-throughs must stay a computed-fresh-every-render gate, not
  a persisted "unlocked" flag.** `sectionRunThroughGate` (`lib/chunking.js`)
  recomputes due/locked state from live session counts on every call (Pass 49);
  reintroducing any persisted "has this been unlocked" state would silently bring
  back the exact bug that pass fixed (a run-through that, once available, sat
  available forever, whether or not it still made sense). The count is of
  *confirmed* sessions, i.e. `loggedSessions()`-filtered: a skipped Interleaved
  attempt or an unconfirmed provisional one must not advance the gate
  (`isSectionLearned` still counts raw `sessions.length`, deliberately; the two now
  answer different questions). Neither `sectionRunThroughGate` nor
  `computeSectionRunThroughs` takes a day parameter — both answer "is this due right
  now," not "was this due on day N." The day-scoping lives one layer up (Pass 68):
  `SectionRunThroughPanel` only renders when `isRealToday`, so a browsed past/future
  day never shows (or lets you log against) today's live due-state. Don't try to fix
  a future "wrong day" symptom by adding a day parameter to the two functions — the
  fix belongs at the display layer. See
  [`docs/Algorithms.md`](docs/Algorithms.md#section-run-throughs).
- **`piece.sections` must always have `start <= end` — if you add a second
  way to create or edit sections, normalize it the same way
  `SectionsEditor.jsx` does** (a min/max swap on every commit, mirroring
  `resizeSections` in `lib/utils.js`). Every consumer of section start/end
  (`weightedDifficultyFromArray`, `chunksBySectionId`, section run-through
  gating, Piece Map, Progress's estimated-vs-actual panel) assumes this and
  doesn't re-check it — a backwards section was previously silently
  save-able through the Settings/Wizard editor with zero validation error,
  and produced a real `NaN` in the UI before this was fixed.
- **`chunkSet` and `timeline` are pure derivations** (`useMemo`'d off
  `piece`), never persisted. If something schedule-related needs to persist
  (like the reschedule marker), it goes on `piece` as input data, and the
  derivation recomputes from it.
- **`countBehindDays`/`isDayFullySwept`/`classifyDayCompletion` (`lib/scheduling.js`)
  take an optional fourth `chunkById` argument — pass it.** It defaults to `{}` so a
  caller that omits it degrades gracefully instead of crashing, but degrading means
  *silently under-detecting* a reschedule sweep (a connector that rode along via a
  linked practice chunk, rather than being listed directly on the marker, won't be
  recognized as moved) — the same symptom class Pass 74's follow-up fix exists to
  prevent, just reintroduced quietly at whichever call site forgets the argument. Every
  current call site (`ScheduleBanner`, `OverviewTab`, `TimelineTab`, `TodayTab`'s
  catch-up scan, `MasterAgendaTab`'s two sites, `findStuckBehindPieces`) builds
  `chunkById` from whatever chunk set it already has in scope — a new call site should
  do the same rather than relying on the default.
- **A chunk done EARLIER than the rescheduled-remainder day it is placed on isn't
  owed on that day (Pass 117, `classifyDayCompletion`).** Only introductions and
  connectors (never reviews), only on a day at or after the marker's `asOfDay`, only
  for an EARLIER done-day (a later one was late and stays behind, as before), and
  never without a marker. It exists for merged pieces (one device can't reach that
  state); narrowing or widening it fails a `[regression, Pass 117]` test in
  `test/scheduling.test.mjs`. See
  [`docs/Algorithms.md`](docs/Algorithms.md#a-chunk-done-earlier-than-the-remainder-day-its-placed-on-pass-117).
- **A past day is judged only on what's still *owed* on it — tasks a
  reschedule already moved away never count against it.**
  `classifyDayCompletion` drops every id `movedIdsForDay` reports before
  deciding `"done"`/`"behind"` (nothing left → `"empty"`), and
  `countBehindDays` is just "how many days classify as `"behind"`." The bug this
  prevents: a day where some tasks were done on time and the rest were moved by a
  reschedule was neither "fully swept" nor "done," so it read "behind" forever —
  the "N days behind" banner survived every reschedule, and "Reschedule" changed
  nothing. If you add another "is this day behind/done" check, route it through
  `classifyDayCompletion` rather than reading `doneDays` against a day's raw id
  lists, or the same symptom comes back for that surface. See
  [`docs/Algorithms.md`](docs/Algorithms.md#rescheduling) and
  [`docs/Decisions.md`](docs/Decisions.md#scheduling).
- **A key in `piece.progress` may not exist in the chunk set — always
  handle the miss.** `piece.progress` is persisted; the chunk set is
  re-derived. Four kinds of key won't resolve: `__consolidation__`,
  `__cold_start__`, `sr_<sectionId>` section run-throughs (deliberately never in
  `generateAllChunks(...).all`, so this is *routine*, not an edge case),
  and ids orphaned when a piece edit regenerated chunk ids. An unguarded
  `chunkById[id].start` on one of these crashed the whole Progress tab
  (Pass 20). Iterating `timeline.days[]` ids instead is safe by
  construction. The two synthetic keys are listed in `NON_CHUNK_PROGRESS_KEYS`
  (`lib/storage.js`, Pass 56): the ladder-state backfill/diff functions read that one
  list (the first cut checked `__consolidation__` by name in two places and missed
  the other key), and `computePracticeHistory` (`lib/history.js`) indexes
  `__cold_start__` sessions off their own `day` field, because that key deliberately
  carries no `doneDays`. See
  [`docs/Data-Model.md`](docs/Data-Model.md#pieceprogress-keys-are-not-guaranteed-to-exist-in-the-chunk-set).
- **The Cold-Start check logs to `piece.progress["__cold_start__"]`, deliberately not
  into `"__consolidation__"`'s sessions (Pass 56):** `computeRevivalTriggers` reads
  every `"__consolidation__"` session's `stopCount`, and a Cold-Start session has none.
  It unlocks once `coldStartGateMet` (`lib/coldStart.js`) says every section's own
  run-through has been logged. Its prompt (`coldStartDueThreshold`, escalating at 3, 7,
  14, 28, ... days since anything was logged) is a live derivation with no persisted
  "already shown" flag, the same spirit as `sectionRunThroughGate`. See
  [`docs/Algorithms.md`](docs/Algorithms.md#cold-start-check).
- **No regex lookbehind (`(?<=…)`, `(?<!…)`) anywhere in `src/`.** The
  build targets Safari 14, which can't parse it and esbuild can't rewrite
  it — one instance blanks the whole app there, not just one screen.
  `test/browser-compat.test.mjs` fails if it appears (Pass 101).
- **No em dashes (—) in anything the app displays.** Rework the sentence
  with a period, comma, colon, or parentheses instead — see
  [`docs/AI-GUIDELINES.md`](docs/AI-GUIDELINES.md#no-em-dashes-in-user-facing-copy).
  Comments and docs are exempt (and full of them, which is why new copy
  keeps picking them up). `test/copy-style.test.mjs` fails if one appears
  in copy (Pass 80, redone after Pass 104).
- **Technique data is app-level — never `setPieces`/`updatePiece`.** It
  lives in `App.jsx`'s `technique` state and its own localStorage key
  (`measureone-technique`), and every change goes through `updateTechnique` (Pass 100).
- **Logic that needs a regression test belongs in `src/lib/`.** The test
  suite (`npm test`, `node:test`) is lib-level only — there is no harness
  for rendering components, so nothing in `components/` can be tested.
  Move the logic rather than leaving it untested (`lib/history.js` exists
  for exactly this reason). When you add a regression test, verify it can
  actually *fail* by re-introducing the bug — see
  [`docs/Decisions.md`](docs/Decisions.md#ux).
- **A new field on `chunkLadderState`/`computeLadderAdvance`'s return
  shape is not done once `lib/ladder.js` is correct.** It also needs
  threading through all three of `App.jsx`'s session handlers (hand-
  maintained field lists, not a spread) and a `null` — not a materialized
  value — backfill default in `storage.js`, or the feature silently never
  persists / a clean re-import falsely reads as a conflict. Confirmed to
  bite twice, independently, in the same broader session
  (`tempoRatchetK`, then `holdingReviewCount`) — see
  [`docs/AI-GUIDELINES.md`](docs/AI-GUIDELINES.md) for the checklist.
- **`realCurrentDay` and `currentDay` are not interchangeable — reschedule
  eligibility, fit estimation, and a new marker's `asOfDay` must always
  anchor to `realCurrentDay` (Pass 74).** `currentDay = dayOverride ||
  realCurrentDay` is whichever day Timeline/day-nav happens to be
  browsing; `realCurrentDay` is the real, unclamped elapsed day. Before
  this fix, `handleReschedule` (`App.jsx`) and `ScheduleBanner`'s own
  `countBehindDays` call both read `currentDay`, so clicking Reschedule
  while paged to a past day anchored the new marker to that past day
  instead of today (reported precisely: a marker anchored at day 19 while
  real-today was day 29). The two values are only interchangeable while
  nobody is browsing away from today, which is exactly the condition that
  let this bug hide — if you add a new reschedule-eligibility or
  schedule-status computation, anchor it to `realCurrentDay`, not
  whichever `currentDay` the surrounding component happens to be showing.
  See [`docs/Decisions.md`](docs/Decisions.md#scheduling).
- **Saving the "Edit piece settings" form must never write the whole
  draft back over the live piece (Pass 93).** The edit page works on a
  draft — a copy of the piece taken when editing started, kept in
  `App.jsx` so switching tabs mid-edit doesn't lose it. By the time Save
  is clicked, the live piece may have moved on: practice logged, a rating
  changed, a Pause/Archive done from the same page, a revival ended
  elsewhere. `mergeEditedPiece` (`lib/pieceEdit.js`) builds the saved
  piece by taking *only* the fields the form actually owns
  (`EDIT_FORM_FIELDS`, an allow-list) from the draft, and everything else
  — `progress`, `memoryAnchors`, `status`, the rest of `revival`, etc. —
  from the live piece. **This is deliberately an allow-list, not a
  block-list:** forgetting to add a new form field to it fails loud (the
  edit just doesn't save, caught immediately); the opposite mistake —
  forgetting to protect a new non-form field on a block-list — fails
  silent, and would reintroduce the exact data-loss bug this exists to
  fix. If you add a new field to the edit form (`SettingsTab.jsx` or any
  of the shared field-editor components), add it to `EDIT_FORM_FIELDS`
  too. See [`docs/Decisions.md`](docs/Decisions.md#ux).
- **Chunk splitting (Pass 97): three traps.** (1) **Two different
  split-point checks exist and must never be swapped.** `survivingSplitPoints`
  answers the *resize* question ("does the NEW grid already land on this
  measure?") and lives on the Settings-save path via
  `splitPointsAfterStructureEdit`; `validSplitPoints` answers the *load*
  question ("could the app itself have made this on the CURRENT grid?") and
  runs in `validateAndMigratePiece`. A real split is never on the uniform
  grid, so using the resize rule at load time wipes every legitimate split on
  every reload — this exact mistake was made and only a test caught it. (2)
  **The first half keeps the parent's id** (`c${start}` — its start measure
  doesn't move), so only the second half gets a new progress entry, built as a
  spread of the parent's minus `sessions` (stays first-half-only, so time
  isn't double-counted) and `troubleSpots` (re-homed by measure position via
  `reassociateTroubleSpots`). Because it's a spread, a new per-chunk field is
  carried to the second half automatically — no hand-maintained list, unlike
  the three App.jsx session handlers. (3) **`chunkSplitPoints` is not in
  `CHUNK_STRUCTURE_FIELDS`** on purpose (the Settings form never edits it);
  a split keeps `rescheduleMarker` instead of nulling it, patched by
  `insertSplitHalfIntoMarkerChain` — don't "fix" that back to
  `handleSavePiece`'s null-the-marker behavior. The "midpoint" gives the extra
  measure to the SECOND half (5 → 2+3, `Math.floor`); test the odd count.
  See [`docs/Algorithms.md`](docs/Algorithms.md#splitting-a-chunk-pass-97).
- **A review arriving late is schedule slack, never a failure.** Only the logged
  outcome (pass / soft-miss / fail) may ever affect the maintenance ladder, never
  timing. Before touching scheduling, confidence or the practice-logging UI, read
  [`docs/Repertoire-Lifecycle.md`](docs/Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built):
  the ladder is live, not a future replacement to design around.
- **Leaving Interleaved mode with an unconfirmed provisional session must go
  through `confirmAndDiscardProvisional` / `guardLeavingInterleaved` (`App.jsx`)**,
  at every place `activeTab` or `activePieceId` can change (two sidebar controls
  were missed on the first pass). A new way to navigate away must route through the
  same function, never an unguarded `setActiveTab`/`setActivePieceId`.
- **Master Agenda's minutes-mode auto-extension is display-only.**
  `computeMinutesModeAutoExtend` is also computed in `MasterAgendaTab` so a
  background piece shows real, current content; nothing is written to storage from
  that. The real write happens only in the `App.jsx` effect, once that piece is
  opened (Pass 39).
- **`AllPiecesTab` confidence uses `elapsedDay` (real, unclamped days), not
  `getCurrentDay`, on purpose (Pass 42):** a neglected piece keeps reading staler
  instead of freezing once it falls off its own plan. See
  [`docs/Decisions.md`](docs/Decisions.md#cross-piece-views) before changing it.
- **`DIFFICULTY_META`'s labels (Workable / Challenging / Difficult) are display
  only (Pass 52).** The `difficultyLabel` enum values (`'easy' | 'medium' | 'hard'`)
  still drive scheduling, confidence and the ladder (`REQUIRED_REPS`, tempo-floor
  lookups): don't rename them to match.
- **`handleStartRevival` (`App.jsx`) hardcodes `purpose: null`** rather than reading
  it from the modal payload (Pass 55): the modal stopped sending that key, and
  reading it would write revival objects with no `purpose` key at all (`undefined`
  doesn't survive `JSON.stringify`). `piece.revival.purpose` stays
  defined-but-always-`null` on the schema, dormant, not removed.
- **`resolveRequiredReps` has two callers, `ChecklistItem` and `InterleavePanel`
  (Pass 61).** Change both, or a chunk's 4th/8th/12th Holding review is judged by a
  different requirement depending on which screen logged it.
- **Review cost is priced the same way everywhere a review is priced, and the readers must keep
  agreeing (Pass 66; five of them since the review price pass, 2026-12-17):** `computeTimeline`'s
  `minutesFor` (through `reviewEffortOf`, which also sizes the smoothing and the placement),
  `computeDueReviews` / `computeDueOnDate` (`lib/maintenance.js`), the minutes plan's simulated learner
  (`lib/minutesPlan.js`: a return at its form's measures, the next-day touch, plus the early
  run-through's minutes), `test/review-sim-helper.mjs` (the hand-kept mirror; a drift test compares it
  day by day) and the practice card (`plannedMinutesFor`, `timerAlertMinutes`). **On today's plan a review costs what learning
  the chunk costs (`chunk.effort * EFFORT_TO_MIN`, as since Pass 66); on review model 2 it costs 0.7 of that**
  (`REVIEW_PRICE_SHARE`, hand-picked, the owner's number, 2026-12-05), for a return in its form AND for the
  next-day touch. **The share is read only through `reviewPriceShare(piece)` (`lib/scheduling.js`), which is
  exactly 1 off model 2** so a piece on today's plan stays byte-identical. **A card gets it as an explicit
  `priceShare` prop from its LIVE review callers (`DayChecklist`, `TodayTab`'s due list), never inferred from
  `role`:** a revival card is also role `"review"` and the revival plan packs it at the full price.
  `test/review-price.test.mjs` fails if a reader stops agreeing, if a piece on today's plan changes, or if
  anything else reads the share (it lists the files that may). **Left alone on purpose:**
  `computeDaysNeededForMinutesPerDay` (today's plan, and the model 2 fallback if the play-forward fails),
  `estimateRescheduleFit` (learning only), revival, Progress's estimated-vs-actual panel and the whole-piece
  run-through's price. **Pass 145's review share (`REVIEW_SHARE_START`, also 0.7) is a different number:** a
  review's share of the person's OWN logged learning time, shown beside this price and never applied to it
  (`lib/pace.js` must not read `reviewPriceShare`). A historical (read-only) card is not told the share, so a
  past review still reads the full price there (logged open). **A change to this price moves every model 2
  minutes plan's length and re-flows every such piece already in progress** (see Pass 143 below): say so in
  the hand-off. Underestimating a hard chunk's review risks a `scheduleMode: "minutes"` plan not fitting its
  own daily budget.
- **`mergeLiveDueReviews` (`lib/maintenance.js`) skips consolidation ("full
  run-through") days itself** (`if (day.type === "consolidation") return day;`):
  neither `ConsolidationPanel` nor Master Agenda's card renders `reviewChunkIds` or
  `minutes` for that day type, so merging a review in there would inflate
  `day.minutes` with no line item to explain it. Keep the guard in the function, not
  at the two call sites that rely on it.
- **The "done on another day" check in `isDayFullySwept` must never apply to
  `reviewChunkIds` unless `progress[id].nextDueDate` is set (Pass 75).** A genuine
  Tier 2 review always has one; a Tier 1 "first touch" review (a chunk never logged)
  never does, and checking `doneDays` alone strips every never-touched chunk's
  review. A review whose due date has passed is handled centrally by
  `withLiveReviewStatus` (`lib/scheduling.js`), applied wherever the timeline is
  built, so every screen gets it.
- **Show key names through `KeyText.jsx`** (♯/♭ in a tighter font inside one span, so
  a flex `gap` can't split "E♭" into "E ♭"), and wrap it together with its
  surrounding words when the parent is a flex row with a gap (buttons are) (Pass 101).
- **The "Report a problem" note carries only the host and the browser's name text (Pass 132).**
  `lib/reportProblem.js` reads exactly `hostname` and `userAgent`; do not widen it with "helpful" app state
  (a piece name, the account's email, a piece count, a build of the data): Design G chose a plain email link
  over an error-reporting service precisely so a report cannot carry piece names, and a component has no
  test to catch a leak. `test/reportProblem.test.mjs` pins the function; keep any new field out of it.
- **Technique stays out of every schedule path (Pass 102):** no behind-schedule
  count, `ScheduleBanner`, reschedule dialog or piece-progress code may read it. It
  isn't part of any piece.
- **`piece.reviewModel` gets no default on load and is never edited by the Settings form
  (Pass 138).** Absent or `null` is today's review plan, `2` is the overhaul (Review model v2,
  [`Algorithms.md`](docs/Algorithms.md#review-model-v2-planned)); `isReviewModelV2(piece)`
  (`lib/scheduling.js`) is the only test. `validateAndMigratePiece` must add nothing for it (a
  default written on every load changes every piece's fingerprint, so every piece uploads again),
  and it stays out of `EDIT_FORM_FIELDS`, so a Settings save takes it from the live piece. Every rule
  of the overhaul gates on `isReviewModelV2`, and a piece on today's plan must stay byte-identical:
  Pass 138 compared `computeTimeline` with the pre-pass code on 400 generated pieces (0 differences),
  and a rule that forgets the gate fails `test/review-model-v2.test.mjs`. On the new plan `tier1Done`
  means "the first session on a later day than the learning session is logged"
  (`tier1DoneAfterSession`); a new session handler must pass it through, as the three in `App.jsx` do.
- **A change to anything the plan is worked out from goes through `applyPlanChange`, and a reschedule the person asks for through `withReschedule`
  (both `lib/scheduling.js`, Pass 151).** Calling `updatePiece` with a new rating or setting directly rewrites today and past days. A `keepsPast`
  marker is not a reschedule (`movedIdsForDay` skips it). `keptPlan` and `reminderResetAt` get no default on load. **`keptPlan` travels with the
  reschedule it was worked out beside** (a file import and a combine drop both, `withPlanRedrawn`; an engine merge takes both from one side), and a kept
  day never lists a task the piece no longer has (a screen looks every listed id up and would break). A settings change
  (`keepsPast`) keeps the week's rest days and the final run-through day, and `movedIdsForDay` takes nothing off today's saved list. See
  [`docs/Algorithms.md`](docs/Algorithms.md#what-stays-put-when-a-setting-changes-pass-151).
- **A marker's `asOfDay` can be later than the plan's last day (a plan that has run out), so never compare a day number with it directly:
  use `markerDay` (`lib/scheduling.js`).** The remainder is placed on the last day, and a reader that compares unclamped reads that day's own
  work as moved, so it shows on no screen. The single Reschedule button moves a passed target date however little is left
  (`rescheduleExtensionFor`). `test/reschedule-past-date.test.mjs`; [`docs/Algorithms.md`](docs/Algorithms.md#a-marker-past-the-plans-end).
- **The new review plan reaches the ladder only through `computeLadderAdvance`'s fourth argument, and `ladderConfig.overrides` is never
  given a default (Pass 139).** `ladderContextFor` (`lib/scheduling.js`) builds the context (`{ passesNeeded, canPromote, maxCredit, reviewWindow }`, the last added in Pass 140) and
  returns `null` for a piece on today's plan and for anything but a base practice chunk; `null` leaves the function exactly as it was
  (160 recorded cases in `test/fixtures/ladder-before-pass-139.json` prove it). **A new code path that logs a session must build and pass
  the context**, as `handleLogSession` and `handleConfirmProvisionalSession` do, or a piece on the new plan silently reads the old counts
  (nothing errors). `consecutivePasses` can now be fractional and above what the stage needs: do not assume a whole number or a
  value below the requirement. `mergeLadderConfig` builds its result from a named key list, so `overrides` is carried only when the piece
  already has it; writing `overrides: null` as a default would change every piece's fingerprint and upload every piece again. A new
  field under `ladderConfig` needs the same two checks (named in `mergeLadderConfig`, and no materialized default).
- **On the new review plan a transition or combo is not a task, and a chunk's return takes its form (Pass 141).** The form is DERIVED
  (`nextReviewForm`, `lib/reviewForms.js`), never stored: it is read from the chunk's logged returns, which are the sessions carrying
  a `form` ("chunk", "join" or "combo"). **A review card on a model 2 piece must pass `returnForm` to `ChecklistItem` and the log must
  send `form` and `partnerIds`, or the session is untagged and the rotation never advances** (nothing errors; the chunk just stays on
  "chunk" forever). `DayChecklist` and `TodayTab`'s due list pass it; a new place that logs a review must too. **Some callers hand
  `computeDueReviews`/`computeDueOnDate` only `{ all }`** (Daily Practice, Week view): `completeChunkSet` cuts the other lists out, and a new function that reads
  `practiceChunks`, `transitions` or `combos` from a chunk set it was given must do the same (the first version of Pass 141 listed no review due on Daily Practice). A join credits half a pass
  to each of its two chunks and is **never the visiting chunk's own turn**; a combo is the visiting chunk's own turn and credits each
  neighbour half; a join that was not a Full pass runs no ladder at all (`formCreditPlan`, `prepareReturn`: the app and
  `test/review-sim-helper.mjs` share it, so a change goes in one place). **Every reader of `chunkSet.all`, `transitions` or `combos`
  must skip them for `isReviewModelV2(piece)`** (timeline, due lists, `isPlanActuallyComplete`, `computeRemainingConnectorIds`,
  Interleaved, Piece Map's related chunks are done; a new reader is a new decision), and what a transition or combo already holds is
  kept as history, never deleted. Neighbours are found by measure boundary, not array position. Undo takes a neighbour's half pass back only if
  that neighbour has logged nothing since (`reversePartnerCredits`). A piece on today's plan must stay byte-identical (recorded timelines in
  `test/review-windows.test.mjs`).
- **A review on the new plan has a window: `nextDueDate` is its earliest day and `dueByDate` its latest, and `dueByDate` is ABSENT, never
  `null`, when there is none (Pass 140).** Write it only through `withDueByDate` (`lib/ladder.js`) and read it only through
  `effectiveDueByDate`: a stored `null` on every entry would change every piece's fingerprint and upload every piece again, and a writer that
  moves `nextDueDate` and forgets it leaves a window that is wrong. **Every writer of a chunk's `nextDueDate` must carry it**: the three
  session handlers, their undo snapshot (`dueBySnapshot` / `restoreDueByFromSnapshot`) and `handleSetFlag` (a flag pins the review to today
  and clears it). The import merge and the practice union take it from the same side as `nextDueDate`; the two-device simulation in
  `test/pieceMerge.test.mjs` checks it (a re-break that drops it fails two runs).
- **A piece on the new plan reads today's date when its plan is worked out (Pass 140).** `computeTimeline(piece, chunkSet, { asOfDay })` places
  a windowed review on the lightest day from today on (`placeWindowedReviews`, `lib/scheduling.js`); left out, `asOfDay` is `elapsedDay`, but
  only for a piece on model 2: **a piece on today's plan must never read the clock there** (a timeline that depends on the date breaks every
  memo and test that compares two). `getEffectiveTimeline` passes it through; `App.jsx`'s timeline memo has the date as an input. A review
  whose window is open is "available" in `computeDueReviews` and is NOT forced onto today by `mergeLiveDueReviews`; only a "due" one is.
  Card wording comes from `ladderStatusFor` ("Ready to review", the latest day only in a tooltip, never "overdue" or "late").
  `PLACEMENT_NEAR_TIE_SHARE` (2) is a measured tuning number: 0 restores strictly-the-lightest-day.
  `test/review-sim-helper.mjs` mirrors `handleLogSession` for the whole-plan tests; change both together.
- **A whole-piece run-through is not a review for any chunk, and its "how did that feel?" number is read by nothing (Pass 142, the owner's
  word, 2026-11-22).** `handleLogRunThrough` writes only to `progress["__consolidation__"]` (the day, the stops, the clock times, `durationSeconds`,
  `feel`): never a chunk's ladder, window or sessions, and Undo has nothing else to reverse. Do not add credit back, and do not read `feel` in any
  schedule, price, ladder, confidence or revival path (`test/run-through.test.mjs` fails if the plan changes with it). `feel` is saved only when picked
  (`buildRunThroughSession`), so a run-through logged without one has the shape it always had. **An early run-through is `runThroughMinutes` on an
  ordinary `learning` day, not a new day type** (`computeTimeline`, review model 2 only): it sits on top of the day's other work, is never owed
  (so never "behind"), and a day's load must keep going through `minutesFor`. `piece.typicalRunSeconds` is never added by a load (an old piece has no
  such key; adding a default would upload every piece again) and is on `RECENCY_FIELDS` and `EDIT_FORM_FIELDS`. The price is `runThroughPrice`
  (`lib/runThrough.js`): median of two or more timed run-throughs, else the typical run time scaled by target over current tempo, else 8 minutes per 100 measures.

- **A minutes plan on review model 2 is PLAYED FORWARD, never a formula, and the count never reads the clock or the piece's progress (Pass 143).**
  `lib/minutesPlan.js` runs a simulated learner (every task done, every attempt a Full pass, constant tempo) through the real timeline, ladder
  and due list and searches for the shortest plan whose average practice day, until every chunk is in Holding, is within the minutes per day plus 10% (`MINUTES_PLAN_LEEWAY`, her word 2026-12-01);
  the length is capped at 183 days (the owner's six months) and Settings alerts when it cannot fit. **It is a pure function of the piece's
  structure** (`planStructureOf`: a whitelist, so a field not on it cannot move a length): `daysToLearn` is re-derived on every load, so a value
  that read today's date, the start date, the logged practice or a reschedule marker would move every time the app opened (a test stubs the
  date and swaps each). **A change to `handleLogSession`'s ladder steps is made in three places** (`App.jsx`, `test/review-sim-helper.mjs`
  and `logFullPass` in this file); the drift test compares the last two. **The lengths follow the schedule's price** (`effort * EFFORT_TO_MIN`,
  `runThroughPrice`, and a review at `reviewPriceShare(piece)` of learning since 2026-12-17), nothing else: Pass 145 is display only and does not lower them, but the review price pass did (see "Review cost is priced the same way" above). Fitting is jittery in the plan's length near the shortest, so
  never promise "every longer plan fits" or "the shortest ever" (a test pins what is promised). Never throw into a load: it falls back to the
  earlier rule. **A change that moves these lengths re-flows every such piece already in progress from day 1** (days practised as planned can
  read "behind" until a Reschedule; found 2026-12-04, logged open, owner the join pass): say so in the hand-off of any pass that moves them.
  Seeded report and measurements: [`Algorithms.md`](docs/Algorithms.md#minutes-plans-on-review-model-2-pass-143).
- **"Your pace" (Pass 145) is display only and derived, and its two "Practice cards" switches belong to the device (Pass 145).**
  `lib/pace.js` reads the timed sessions of every piece and shows "your pace: about N min" beside a card's "planned about N min" (and a
  "Your pace" panel on Progress); nothing it computes is stored, uploaded or merged, and **no schedule, ladder, confidence, revival, storage,
  merge or technique file may import it** (a test fails if one does). It is a base chunk's own turn only: no join, combo, transition,
  section run-through or historical card gets one. **Never show a "time left" figure** (her word, 2026-12-07: the estimate can change drastically);
  a started chunk reads the same whole figure as an untouched one. **Left out of the history it learns from:** skipped and provisional attempts, every
  Interleaved attempt (`handleLogSession` writes `interleaved: true` on a session InterleavePanel logs; an older Interleaved Full pass has
  no such mark and counts), and a join or combo. **Two logs of one chunk on one day** (her rule, 2026-12-05): attempts add up until each Full
  pass, the day's figure is the average of those stretches, a day with no Full pass adds everything, and attempts after the last Full pass are
  left out (my reading of "pass" = Full pass, not yet ruled on). The review share starts at 0.7 and learns from her own times; **the PLANNED
  review price is lowered by the review price pass, a different number that is never stacked on this one** (see "Review cost is priced the same way"). The two switches ("Timer
  reminder", "Show technique on Daily Practice", both on by default, all pieces) live in `lib/cardPrefs.js` under their own key
  `measureone-card-prefs`: **never a piece field** (a piece field would change fingerprints and upload every piece), and the technique switch
  hides the panel on Daily Practice only (Master Agenda and the Technique page unchanged; technique stays out of every schedule path).
  `PracticeCardsContext` carries the switches and the model to `ChecklistItem`, so a new place that renders a card needs no extra props.
  [`Algorithms.md`](docs/Algorithms.md#your-own-pace-pass-145), [`Decisions.md`](docs/Decisions.md#your-own-pace-pass-145-build-2026-12-06).

## Revival

MeasureOne includes a Revival workflow — recovering a piece that was
learned once and has gone stale. **As of Pass 88, Revival has no tab of
its own** — entry point is Piece Overview's "Start/Continue revival"
button, and while `isInRevival(piece)` is true, `TodayTab.jsx` (Daily
Practice) renders the whole thing itself: the reassessment phase
(`ReassessSequencePanel`, `components/tabs/revival/` — **since a
same-session follow-up, walks base practice chunks only, not
transitions**) while `!revival.reassessmentComplete`, then the generated
plan (Random start, Flagged chunks, the "Needs another look"
combo-escalation panel, the day-by-day plan list — transitions are still
scheduled here for practice, just not individually reassessed above) once
it's true. The ordinary calendar-driven view (Day/Week/Interleaved/All
Tasks, `ScheduleBanner`, the past-target-date nudge) doesn't render at all
during a revival — none of it applies without a calendar. `RevivalTab.jsx`
is gone; there is no `activeTab === "revival"` value and no sidebar nav
item for it, matching how Interleaved mode has never had its own nav item
either.

It's built additively on top of the existing data model, not a parallel
one: reassessment **is** `progress[id].manualConfidence` (exposed through a
fast preset UI), weak-spot flagging **is** `progress[id].flag`
(`undefined | 'rough' | 'lost'` — a tri-state, not the boolean `weakSpot`
this paragraph used to name; that field was replaced back in Pass 6 and is
now migration-only, read forward from old saves in `storage.js` but never
written), and `computeRevivalPlan` is a distinct function from
`computeTimeline` (revival has no "introduction" concept, so it doesn't
reuse that scheduler — see [`docs/Decisions.md`](docs/Decisions.md#revival)
for why). New `piece` fields: `lastPlayedDate`, `memoryAnchors`, `revival`.
Full detail: [`docs/Data-Model.md#revival`](docs/Data-Model.md#revival),
[`docs/Algorithms.md#revival`](docs/Algorithms.md#revival).

## Known simplifications

Several constants driving scheduling and confidence (`EFFORT_TO_MIN`,
`LIBERAL_FACTOR`, the review-offset multipliers, required-reps thresholds)
are hand-picked, not derived from any study — see
[`docs/Research.md`](docs/Research.md) for the full inventory and what
would need to be true to replace them. There's also no undo history for BPM
zones or difficulty reassessment. The three `ladderConfig.holding.tempoFloor*` fields
(retired in Pass 61) are still in the schema and editable in Settings, and do nothing:
a deliberately flagged loose end.

**"This piece is learned" is a live derivation, not a stored state.**
`isPieceLearned(piece, chunkSet)` (`src/lib/ladder.js`, Pass 39) is true when every
practice chunk's ladder `stage` is Holding; nothing is persisted on `piece`. What the
app gates on instead is `isPlanActuallyComplete`: both "Start revival" buttons and all
three of `computeRevivalTriggers`' conditions (`lib/revival.js`) read it (Pass 83), and
`piece.markedLearnedElsewhere` (Settings' "Mark as learned elsewhere") is an
unconditional override it checks first, so setting it unlocks Archive, "Start revival"
and every other `isPlanActuallyComplete`-gated behavior at once, with no per-surface
wiring. See [`docs/Decisions.md`](docs/Decisions.md#revival),
[`docs/Decisions.md`](docs/Decisions.md#open-questions) and
[`docs/Repertoire-Lifecycle.md`](docs/Repertoire-Lifecycle.md#stage-3--learned-defined-not-yet-implemented).

**Don't confuse `isPieceLearned` with Pass 58's `computeOverallConfidence`**
(`lib/confidence.js`, with its own manual override `piece.manualOverallConfidence`):
that is a continuous, always-moving 0–100 stat built from `computeConfidence`,
deliberately not the same question as `isPieceLearned`'s strict "every chunk at
Holding" boolean, and the two are never read from each other.

## Accounts, sync and deploys: rules for working on them

**What exists.** An optional account (Supabase), by invitation and, since 2026-11-14, open to anyone who signs up (Pass 135). Signed in, this
browser's pieces and technique library are copied to the account (the first backup,
Pass 110), every later change goes up by itself (Pass 111), restore / "Get changes" /
Review bring things back (Pass 112), the person can change their password and sign out
of all devices (Pass 113), and since Pass 116 the app notices, quietly, that another
device changed something ("Changes from another device: 3 pieces. Press Get changes.";
it applies nothing). Live on the real site since Pass 114 (2026-10-10), and open to
anyone who signs up since 2026-11-14 (Pass 135). **Phase 2:** the two merge-by-part engines (Passes 117 and
118) are called between tabs of one browser (Pass 119) and, since Pass 120, by an
automatic update from other devices that is **off by default**. **Decided 2026-10-15, built
in Pass 126 for single-value settings:** the most recent change winning item by item, with
practice sessions and scales always kept (Pass 126: a single-value setting both devices changed
differently goes to the later change and a chunk's practice is combined, so Review is left with
collections, whole shapes, the chunk grid and ties; Pass 122 settled one case by the owner's
2026-10-23 rule: a deleted piece is deleted everywhere, practice and all, with a 30-day way back;
Pass 122b stopped the app asking twice: what is left unticked is remembered, piece order follows
the person with no question (the most recent reorder wins), and a refused-upload piece gets Review's
plain questions)
([`docs/Decisions.md`](docs/Decisions.md#open-questions), "When two copies disagree").
Design: [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md); what a person
sees: [`docs/User-Flows.md`](docs/User-Flows.md#10-signing-in-optional-pass-109) (flows
10 to 18).

### The account code (Passes 109 to 116)

- **The app must keep working with the backend unconfigured, and nothing
  account-related may render then.** `isBackendConfigured()` (`lib/backend.js`) is
  false when `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` are missing (a fresh
  checkout, `npm test`). `authEnabled` in `App.jsx` gates every account surface: the
  Account panel, the welcome-screen link, both windows. A new account surface must
  check it.
- **Auth state lives in `App.jsx`** (`authSession`, only `{ email, userId }`; the
  library holds the real session), kept current by one `onAuthStateChange` listener
  (`attachAuthListener`). Never store or log the password (the windows keep it in
  component state only while open). Sign out is this device only (`scope: "local"`)
  and leaves local data alone. "Forgot password?" always answers the same sentence,
  and a wrong email and a wrong password get one message, so the forms can't reveal
  who has an account.
- **`lib/backend.js` is the only file that may touch the library, and never through
  a top-level import** (Design K): the library is a separate ~59 KB download fetched
  by `loadBackend()` only when needed, so a signed-out visitor downloads what they
  always did. `lib/accountSync.js` imports only `lib/backend.js`'s helpers. An
  invitation link is announced by the library only as an ordinary sign-in, so its
  `type` is read from the address (`authLink`, captured at file load).
- **The first backup only ever ADDS (Pass 110).** `backUpDevice`
  (`lib/accountSync.js`) inserts the rows the account lacks and nothing else; an
  existing row (a piece that differs, a piece the account marks deleted, the technique
  row) is compared and reported, never overwritten. It writes nothing to pieces or
  technique data; the only thing it writes on this device is the device record
  (`measureone-account-sync`, filed under the account's user id). **A piece that
  differs gets no device-record entry, on purpose:** a row that exists with no entry for
  it is HELD (never uploaded over), and the technique row follows the same rule. The
  first backup to an account asks first, in the Account panel (`backupAsking`), unless
  `hasRecordedBackup` says this device already holds a checked backup for that account.
  The asking lives in the handler (`handleBackUpDevice`), not in `backUpDevice`, so a
  new caller must ask for itself.
- **Never make a required step depend on a browser pop-up** (`window.confirm`/`alert`):
  the first version of the first-backup question used one and did nothing on its first
  real try, because a blocked pop-up reads as "No". Ask in the page and show results
  in the page ([`docs/UX-Principles.md`](docs/UX-Principles.md)).
- **Uploads (Pass 111).** The upload hook is one `useEffect` on `[pieces, technique,
  loaded]` declared AFTER both save effects (the pieces one via `savePieceChanges`),
  in the block headed "Keeping the backup current (Pass 111)" in `App.jsx`, so what it
  looks at is already saved on this device. It only schedules: it works out what's
  waiting (`syncSnapshot`, no network), notes a deleted piece (`noteLocalDeletions`)
  and restarts a quiet-period timer (5 seconds, never more than a minute after the
  first unsent change). Timers and listeners read refs such as `syncLatestRef`, never
  state captured when they were set up; nothing in it goes through
  `setPieces`/`updatePiece`; `lib/accountSync.js` decides everything else. Signing out
  stops a run (`syncGenRef`) and leaves the record alone, so signing back in finds
  what's waiting by comparing.
- **An account row changes only through "save only if still at revision N"**
  (`changePieceRow`, `changeTechniqueRow`, `deletePieceRow`), never an overwrite and
  never a revision of the app's own (the database counts revisions,
  `supabase/migrations/0002_revision_counter.sql`). **A refusal is not a failure and is
  never retried:** the row is read again and judged (`judgeRefusal`). The same as this
  device's copy, or any fingerprint in `sent` (below), adopts the row's revision; gone
  is put back; different (or marked deleted) HOLDS the item, marked in the device
  record, never uploaded again, this device's copy untouched, the others keep going.
  Don't "fix" a held piece by retrying: that is the overwrite the design exists to
  prevent. **The one exception (Pass 122) is a DELETION:** refused because the row is live
  but has moved on, it is tried once more at the revision just read (only `deleted_at` is
  set, nothing is erased), and refused again it stays waiting, never held. Don't extend
  that to a change.
- **A deletion counts only if this session SAW the piece leave `pieces`**
  (`reconcileLocalDeletions`, flag `deletedHere`), never merely "in the record but not
  in `pieces`": a failed load would otherwise mark the account's copy of everything
  deleted. A deleted piece is sent as `deleted_at` set and stays (Design D).
- **"The same" means the same after a reload.** Never fingerprint or compare a piece or
  technique raw in `lib/accountSync.js`: use `canonicalPiece` / `canonicalTechnique`
  through `pieceFingerprint`/`techniqueFingerprint`/`samePiece`/`sameTechnique` (the
  load's own `validateAndMigrate*` after a JSON round trip), and compare as data, never
  as text (`sameData`; the database reorders keys, and `test/accountSync.test.mjs` fails
  if it is switched to text). Why: the app builds a chunk's first practice record
  without `tier1Done`/`troubleSpots`, and a technique task without `tempo`, and loading
  adds them, so compared as-is a reloaded piece looked changed and went up again. What's
  sent is still the app's own copy. `mergeSessionArrays` (`lib/storage.js`) compares
  sessions by content, key order ignored (Pass 115); anything else that merges data that
  has been through the database has the same trap. **The technique library's `updatedAt`
  is left out of `sameTechnique` and `techniqueFingerprint` only**
  (`techniqueForComparison`); `dayList` and `walkPosition` stay in. Don't compare
  technique through `canonicalTechnique` directly.
- **Nothing here may run, and the library may not be loaded, unless the device is
  signed in AND its first backup is checked** (`computeWaiting` returns nothing
  before then). A new caller of the upload keeps that gate. Retry timing and status
  wording live in `lib/accountSync.js` (`RETRY_GAPS_MS`, `describeSyncStatus`; the
  constants are tracked in [`docs/Research.md`](docs/Research.md#account-sync-timings)).
  The Account status line shows the held message and the normal line together; "not
  answering" replaces both. The held banner reuses `.storage-error-banner` and shows on
  every screen while anything is held.
- **`sent` and the device record (Pass 115).** An upload attempt first writes the
  fingerprint of what it's about to send into that item's device-record entry (`sent`,
  the last 5; `withSentRecorded`), cleared when the account confirms a revision (the
  `with...Uploaded` functions replace the whole entry). `cleanEntry` drops fields it
  doesn't know, so a new entry field must be added there too.
- **Restore, Get changes and Review (Pass 112)** are one flow decided in
  `lib/accountSync.js` and run by `App.jsx` (`fetchAccountCopy`,
  `accountRowsToCandidates`, `planAccountMerge`, `applyAccountMerge`, with the import
  path's own `findMatchingPiece` / `mergeImportedPiece` / `mergeImportedTechnique`;
  `openAccountFlow` / `applyAccountFlow` / `handleConfirmAccountImport`, shown in the
  same `ImportPiecesModal` with `source="account"`): a decision rule belongs in the
  library with a test, never in the component. **The no-ask rule is
  `canTakeAccountCopyWithoutAsking`:** nothing waiting here AND the account changed it
  since this device last synced it, by the account's revision, never by a clock
  (confirmed 2026-10-03). Weakening it would replace work that was never uploaded, and
  eight tests fail if you do. **Superseded in direction on 2026-10-15:** the owner chose
  "most recent wins, item by item" and automatic updates. Pass 120 built the automatic
  updates and KEPT this rule (a clean newer copy still applies under it), adding Pass
  117's engine beside it for a piece changed on both sides; Pass 126 built "most recent wins"
  in that engine (the automatic update, Review and tabs; Get changes and Review's file-import
  path still use the import merge). **This rule still stands for the clean-newer-copy case; don't
  weaken or remove it.**
- **`applyAccountFlow` saves the device record BEFORE any state changes**
  (`withAccountCopyRecorded`); reverse it and the upload hook sees merged pieces with
  no record, takes them for new, and holds each one. Combining marks the account's
  other row deleted (`markOtherCopiesDeleted` -> `markPieceRowCombined`: `deleted_at` plus,
  since Pass 122, a `mergedInto` note added to the row's data as read; only if still at the
  revision read), never erases it, and only once this device has made its first
  backup. A piece the account marks deleted is never a combine target
  (`walkAccountCandidates` leaves it out of the matching). "Delete it here too"
  (`handleDeleteHereToo`) is the only way Get changes and Review remove anything (since
  Pass 122 the automatic update removes a deletion from the last 30 days: see "Deletions"
  below): the device forgets the piece first (`withPieceDropped`), so no second "deleted"
  is sent, and
  deleting the open piece goes through `guardLeavingActiveWork`. Results are shown in
  the page (`accountNotice`), and `accountFlowBusyRef` makes the automatic upload and a
  manual backup wait while the flow runs. Restoring onto an EMPTY device is that
  device's first, checked backup (`becomesChecked`).
- **Account settings (Pass 113).** Change password is `ChoosePasswordModal` in
  `mode="change"`, opened by `openChangePassword`. "Require current password when
  updating" must stay OFF in the Supabase Email provider (it is, on both projects): the
  app sends no current password, so with it on Change password fails with the generic
  "Couldn't save your password". "Secure password change" is off too; if it's ever on, a
  sign-in older than 24 hours gets "For your security, sign in again". "Sign out of all
  devices" (`handleSignOutAll`) asks in the panel (never a pop-up) and reports honestly
  (`describeSignOutAll`); other devices keep working until their access token's hour is
  up. Change email and delete my account are in the app since Pass 130 (below); the by-hand
  dashboard steps are the fallback.
- **Noticing other devices (Pass 116).** The check only notices; it applies nothing
  by itself unless the person turned on Pass 120's switch (below); otherwise "Get changes"
  is the way a change arrives. It reads only
  `id, revision, deleted_at` from `pieces` (paged like `countLiveAccountPieces`) and
  only `revision` from `technique`, never the `data` column (`checkAccountChanges`); a
  test asserts the recorded selects, and the check repeats every minute (Pass 120; it
  was five). When it
  runs is decided in the library (`createAccountChecker`/`checkIsDue`); `App.jsx`'s
  `requestCheck` only adds the gates that need app state, and a new trigger goes through
  `requestCheck`, never straight to `checkAccountChanges`. `classifyAccountChanges` is
  revision-only, and "own upload is never newer" rests on the record taking the revision
  when the account confirms an upload, so a result is not believed if an upload, backup
  or "Get changes" ran while it was reading (`checkRowsUsable`). Held pieces go in
  `held` only, never also `newer`/`deleted`, and a piece this device deleted is never
  `added`. Keep the light rows (`checkRowsRef`; `refreshSyncInfo` re-sorts them against
  the device record every time), not the sentence; a failed check shares the uploads'
  failure count and shows no error of its own.

### The merge engines (Passes 117 and 118; called by tabs of one browser and by Pass 120's automatic update)

- **What they are.** `lib/pieceMerge.js` and `lib/techniqueMerge.js` merge two copies
  **by part**. The device record's entries carry `parts` (a fingerprint per part, never
  a copy of the data), the base the engines compare against. **A new place that records
  a piece or the technique library must record its parts**, or that item will "ask". A
  quiet startup step (`withPartsRecorded`, `App.jsx`) records pieces' parts (an adopted
  row that is only an earlier version of this device's own piece records none, on
  purpose); `withTechniquePartsRecorded` is built and tested but `App.jsx` does not call
  it yet (Pass 120).
- **What a part is.** Piece: every top-level field except `progress`, `updatedAt` and
  `lastLoggedAt`, and each `progress` entry on its own (`progress:<id>`). A NEW
  top-level field is a part automatically; a new field that is derived on load (like
  `lastLoggedAt`) must be re-derived by the engine or the simulation's invariant 4
  fails. Technique (`techniquePartKey`): per scale its settings (`starred`, `rotation`,
  `octaves`, `hands`), its tempo check (tempo, check date, exact time and check octaves,
  together), practiced dates (each on its own) and last-used date per method; per method
  its star and switch; custom methods; the settings; the walk; per task its done state
  and plan. **A new field on a scale, method, setting or task must be given a part
  (`partsOfCanonical`)**, or a change to it is invisible to a merge and the simulation's
  per-field checks must learn it. A part holding its default is left out.
- **`fingerprint` and `canonicalPiece` live in `pieceMerge.js`, `canonicalTechnique` in
  `techniqueMerge.js`** (re-exported by `accountSync.js`): the engines never import the
  account code. `canonicalPiece` caches per object and returns a SHARED result: treat
  it as read-only.
- **Per part:** changed on one side only, take that side; same value on both,
  agreement; different values: a piece part is a conflict for that part only (this
  device's value kept, both listed; `status: "local-only"` returns `local` itself,
  untouched), a technique part follows a rule per kind. **Two kinds of conflict are no longer
  conflicts since Pass 126** (see "The most recent change wins" below): a single-value setting
  goes to the later change, and a chunk's practice record is combined. Everything else is still
  held and asked about (Pass 121). **One exception since Pass 122b:**
  `sortOrder`, `switcherOrder` and `createdAt` (`SOFT_PARTS`) are never a conflict: changed on both
  sides to different values the engine settles them itself and lists it in `softSettled`: the
  rank and the reorder note go to the side holding the MORE RECENT reorder, and where the notes
  cannot tell (and always for `createdAt`) to the side `softWins` names (default the other copy,
  i.e. the account's; tabs pass `"local"`). See "What the person said no to" below. Scales and
  custom methods are never removed by a merge, and an empty tempo never replaces a real one.
- **Piece engine.** The "travel together" rule: the sides disagree about
  `totalMeasures`/`chunkMode`/`customChunkSize`/`chunkSplitPoints` and the other side
  changed progress or the marker: one whole-piece conflict. **The reschedule marker is
  not a merge rule** (the scheduler reads a chunk done earlier than its remainder day
  as not owed instead; see the Pass 117 rule above); don't rewrite the marker at merge
  time, it re-flows every other chunk the marker places. `lastLoggedAt` is recomputed
  from the merged sessions, and in minutes mode `daysToLearn` is the larger of the two
  and then reconciled (both forced by invariant 4).
- **Technique engine.** `lastCheckedAt` (the exact time a tempo was logged) is a stored
  scale field (in `normalizeTechniqueItem` and the undo snapshot, `lib/storage.js`), set
  by `completeTask(state, itemId, today, tempo, now)` (`lib/technique.js` has no clock;
  `App.jsx`'s `handleTechniqueComplete` passes `Date.now()`) and moved with the tempo in
  `mergeImportedTechnique`. **Any new place that logs a tempo must pass the time**, or
  that tempo can't win a same-day tie; null means "saved before this existed", never
  guess it. The walk's advance step is one function, `nextWalkPosition` / `walkStepPast`
  (`lib/technique.js`), used by `completeTask` and the merge: don't inline it again. The
  merge steps the walk once (`settleWalk`), only for a step whose completion came from
  the OTHER side than the walk's value and which still stands where it began: two
  devices that did the day's task agree on one step, and "advance once per side" breaks
  that. Don't add a rule that drops an unfinished task of a switched-off scale. A done
  task puts its scale's day, last practiced date and last-used methods back if the merge
  left them out. `status: "identical"` means identical BY PARTS, not by fingerprint,
  and is treated as in sync (`applyAccountMerge` records the fingerprint of the library
  it keeps when that equals the account's by parts, so nothing reads as waiting). Pass
  120 first shipped without this and, with the switch on, two devices re-uploaded the
  library to each other indefinitely; found in its own review, pinned by a test. No
  recorded `parts` answers `"ask"` and the caller falls back to
  `mergeImportedTechnique`.
- **The simulations are the safety net** (`test/pieceMerge.test.mjs`,
  `test/techniqueMerge.test.mjs`: seeded two-device runs, invariants checked after every
  merge). Any change to an engine must keep them green on seeds 1 to 300 (every kind of
  edit) and 1 to 100 (everyday mix), and a re-break that doesn't fail them means a hole
  in the simulation. **Run it wider before trusting a change** (copy the test and raise
  `RUNS`): the technique engine's last bug only showed past seed 2400. Design:
  [`docs/Algorithms.md`](docs/Algorithms.md#merging-by-part-pass-117) and
  [`docs/Algorithms.md`](docs/Algorithms.md#merging-the-technique-library-by-part-pass-118).
  Read [`docs/Decisions.md`](docs/Decisions.md#open-questions) ("When two copies
  disagree" and Pass 118 open items 7 and 9) before changing how a conflict is settled.

### Several tabs of one browser (Pass 119)

Every tab shares one `localStorage` but keeps its own `pieces`. Until Pass 119 the tab
that saved last silently replaced the other's work and a deleted piece came back
(reproduced with the real load/save functions). All the deciding is in `lib/tabSync.js`
(pure, `test/tabSync.test.mjs`); `App.jsx` only schedules it. Rules:

- **`reconcileFromStorage` decides per piece:** nothing; **reload** (through
  `validateAndMigratePiece`) when nothing is unsaved here; **remove** when another tab
  deleted it (never written back, even with an unsaved change here); **add**; **merge** by
  part (Pass 117's engine, base = the copy this tab last saved, this tab winning a
  same-part conflict); **keep** when it can't be put together. "Unsaved" means different
  CONTENT, never a different object. A tab's own pending delete beats another tab's
  change. Storage that can't be read, or an unusable entry, is never a deletion. The
  technique library follows the same cases with `planTechniqueMerge`'s roles swapped.
- **The same chunk logged in two tabs is combined by the engine** (Pass 126: `tabSync.js`'s
  own fold is gone; `planPieceMerge` combines a chunk's record both tabs changed with
  `unionProgressEntries`, given the copy this tab last saved as `baseProgress`, so a session
  one tab undid stays undone). A setting both tabs changed goes to the later change, a tie
  keeps this tab's value. A grid change in one tab against progress in the other is still a
  whole-piece conflict (this tab's copy kept, the other side's sessions dropped, console warning
  only; Decisions.md open item (i)).
- **The write guard (`guardPieceWrites`, `guardTechniqueWrite`) holds a save when storage
  moved under it** and the tab reconciles instead (`runTabSync`, via `requestTabSync`). It
  checks byte-identical text first (0.22 ms on a 180 KB piece; the full comparison is
  4.5 ms). **Any new place that writes a piece key must pass the guard:** import and
  "Reschedule all" use `writePieceDirect`. `lastSavedPiecesRef` moves only through the
  save effect, `settleBaselines` or `writePieceDirect`, **never by assignment from a
  reconcile**: a reconcile registers a promise (`baselinesFor`) that settles only when the
  committed state really holds the new copy, and a result is applied only to a copy that
  is still the one it was worked out from (`applyPiecesResult`). Don't "fix" a held write
  by writing anyway; it is the overwrite this pass exists to stop.
- **`isPieceBusy` is the one "in use" test, shared with Pass 120:** an unconfirmed
  Interleaved attempt, a running reassessment timer, an open settings draft for that
  piece. Nothing is applied to a busy piece; the change is remembered
  (`deferredTabSyncRef`) and applied when idle, and its own writes are held while storage
  has moved (so its in-flight changes aren't on disk until it is idle).
- **The lease (`createTabLease`):** one tab at a time uploads and looks at the account
  (`runSync`, `requestCheck`; both re-check `holdsLease()` when they run). Record
  `measureone-tab-lease` `{ tabId, at }`: heartbeat every 10 s, takeover after 30 s without
  one (never later than 32 s: every tab looks every 2 s), released on `pagehide`; a tab
  claims, waits 250 ms and looks again, and **a look during the wait does not cut it
  short**. Only while signed in to an account service (otherwise no lease key, nothing
  changes). A tab without it still follows storage. Taking it first does a full catch-up.
  **Pass 120's automatic apply must run only where `holdsLease()` is true and skip busy
  pieces.** Not gated, on purpose: the buttons a person presses (Back up, Get changes,
  Review) and two small device-record writes (`noteLocalDeletions`, startup
  `withPartsRecorded`).
- **To check "only one tab uploads" by hand, put two tabs in separate windows side by
  side** (both visible), and show the Network panel's Method column. Not verified: a
  browser may slow a tab that is out of sight, which could pass the lease to the visible
  tab; if requests ever show in both tabs of ONE window, that is the first thing to rule
  out. The preview check in Safari (2026-10-18) used two windows and passed.
- **Left open:** no catch-up when a tab regains focus; a few milliseconds of cross-process
  `localStorage` delay in the guard; a dead holder waits out 30 s; a tab on the old version
  (a phone left open) ignores all of this until reloaded. Design, checks and the Safari
  preview results:
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#several-tabs-of-one-browser-pass-119).

### Changes from other devices arrive by themselves (Pass 120)

A switch in the Account panel, **"Update automatically from other devices", OFF by
default** (Pass 124 may change that; on 2026-10-28 the owner chose to wait with the flip until
Phase 3, and a flip must also store an explicit OFF: today only an ON is stored, see
[`docs/Decisions.md`](docs/Decisions.md#accounts-and-backend), "Pass 124 re-scoped"). **With it off the app behaves exactly as after Pass
116** (it notices; Get changes is the way in). Rules:

- **The switch is in the device record, per account** (`accounts[userId].autoUpdate`, kept
  only while on), never in the account. **Every function that rebuilds an account's entry
  (`changeAccount`, `withBackupRecorded`) must carry it over**, or the next upload switches
  the person's choice off; a test pins it.
- **One apply step.** `runAutoUpdate` (App.jsx) fetches ONLY the changed rows
  (`fetchChangedAccountRows`) and calls `applyAccountFlow({ automatic: true })`, **the same
  function Get changes uses; do not write a second.** The record is saved before any piece
  changes (Pass 112). `automatic` changes WHAT is done (`applyAccountMerge`), never how.
  Get changes and Review **do not use the engines**; only `automatic` does.
- **By itself:** new pieces, "same", a clean newer copy (the Pass 112 no-ask rule), a piece
  changed on both sides whose every part merges cleanly (Pass 117's engine, base = the
  entry's recorded `parts`), the technique library (`mergeTechniqueFromAccount`), and (Pass
  122) a piece the account marked deleted within the last 30 days. **Never by
  itself:** a piece with a conflicting part (it is HELD, its conflicts kept in the record
  entry; Review asks about it one question at a time, Pass 121), the engine unable to tell
  ("ask"), a piece matched by
  name under another id ("combine"), an already held piece, a deletion older than 30 days or
  a combine's duplicate (both listed, Pass 122).
- **Merge before upload.** With the switch on `runSync` takes one fresh light look first (the
  latest check can be a minute old, and two devices logging seconds apart would then be
  refused and held), stops if it brought anything in (the merged result goes up next
  round), and leaves a piece that still can't be merged out of the run
  (`needsMergeBeforeUpload`, `skipPieceIds`) rather than sending it to be refused. A refusal
  is still judged and held as the last safety net. **Don't send a piece whose merge was
  deferred: it will be refused.** **No fresh look, no upload (Pass 126 follow-up):** `runSync`
  asks `requestCheck("startup", { beforeUpload: true })` and `uploadAfterLook`
  (`lib/accountSync.js`) decides; a look that was declined (the `online`/`focus` look is
  already running), not believed or busy waits 2 s and looks again, a failed look waits the
  usual retry gap, and the look ignores the hidden-page gate. Letting an undefined look fall
  through to the upload brings back the reconnect hold (seen in the rig, 46 ms from look to
  blind upload; a test pins it).
- **A piece in use waits** (`isPieceBusy`, Pass 119): the change is not applied and **not
  recorded**, so the next run finds it again; an effect applies it when idle. **Never record
  an account copy for a piece you didn't apply it to:** the record would say "synced" while
  this device holds an older copy, and the next upload would overwrite the account's newer
  one. Running practice timers and half-typed reps/BPM on a card survive the piece being
  replaced (cards are keyed by chunk and role), so they are NOT in the busy test.
- **Notes are quiet:** the Account panel's "Updated from another device: ..." line (never the
  page-wide banner Get changes uses), one line at the top only if the OPEN piece changed, and
  the "will be applied when you're done" line (proposed, to be confirmed).
- **The check runs every minute** (`CHECK_EVERY_MS` 60 s, `CHECK_TICK_MS` 15 s so drift can't
  space checks 1 to 2 minutes apart), with the switch on or off. Each check is about 3 KB of
  ids, revisions and deleted dates; the Free plan has unlimited API requests.
- **Re-broken on purpose, each caught:** applying while a piece is in use (1 test fails),
  uploading before merging (2), the switch ignored (1). Seen in a browser against a local
  stand-in service (two addresses as two devices): arrives by itself in 62 and 79 s, only
  the changed row fetched, different chunks merge quietly with identical stored data, the
  same chunk is held with nothing lost, a deletion is only listed, a piece with a settings
  draft open waits and then arrives within seconds, switch off only notices.
  **Not seen on the real preview, and not tried with an unconfirmed Interleaved attempt.**
- **Found and fixed in the pass's own review (2026-10-19):** with the switch on, two devices
  whose technique libraries were the same by parts but not by fingerprint re-uploaded the
  library to each other without end (the "identical" note under the merge engines). A
  test that only used the SAME library on both sides could not have seen it; a device
  simulation (eight rounds) did.
- **Left open** (details in
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#changes-from-your-other-devices-arrive-by-themselves-pass-120)):
  the "applied when you're done" line is rarely visible; a piece held by a REFUSAL is not
  settled automatically (Review asks about one since Pass 122b); two upload
  runs can overlap during the fresh look (a hidden page skipping it is fixed, Pass 126 follow-up); a piece waiting because it is in use is downloaded again every
  minute; a failed automatic update leaves only a console line; `App.jsx`'s wiring has no
  automated test.

### Settling a held piece, one question at a time (Pass 121)

Review used to hand every held piece to the whole-piece picker (`ImportPiecesModal`). A
piece held WITH a recorded list of conflicting parts (Pass 120 records it) now gets one plain
question per conflicting part instead; everything else is unchanged. Rules:

- **Which pieces:** `heldIdsWithConflicts` (held, with `conflicts` in the device record). A
  piece held without a list (a refused upload, an import), a file import and the technique
  library keep the picker, exactly as before. `planSettle` also hands back `fallbackIds` it
  can't ask about (no readable account row, no recorded base) and they go to the picker too.
  When both kinds are held the questions run first, then `finishSettleFlow` opens the picker
  for the rest (`restrictCandidatesToHeld(..., exclude)` leaves out the pieces that had their
  turn, "Decide later" ones included) and keeps what was settled at the top of the result
  (`leadLines`).
- **The questions are made again when Review opens**, from the account's copy as it is now
  (`planSettle` re-runs the engine with the recorded base; pure). The recorded list only
  decides WHICH pieces go this way. **Every conflict is one question** (`buildSettleQuestions`),
  except the numbers that follow a conflicting target date (below).
- **One apply step, again.** An answer goes through `applyAccountFlow({ mode: "settle", settle:
  { [id]: answers } })` -> `applyAccountMerge({ settle })` -> `planPieceMerge({ choices })`. The
  record is saved first and the held mark and its list go with it (the account's copy is
  recorded in their place); what the device holds beyond it uploads as an ordinary change.
  **Only when the answers settle EVERY conflict is anything applied;** otherwise (an answer
  missing, or a new conflict appeared since the questions were asked) the piece and the record
  are exactly as they were (`unsettled`, each with a `reason`: "changed", "gone" or "error", and
  the page says which). Don't write a second apply step.
- **Settling acts only on what it was asked about.** In settle mode `applyAccountMerge` skips
  any piece whose walk kind isn't "settle", "same" or "take" (`SETTLE_KINDS`): it never adds a
  piece this device no longer has (a piece deleted in another tab used to be brought back and
  reported as settled), never combines by name and so never marks an account row deleted. A
  requested piece it didn't reach is `unsettled` with reason "gone", not dropped.
- **Opening Review, choosing an option, Next, Back, Decide later and Close change nothing**
  (unit-tested; seen in the browser as byte-identical storage). Only the summary's button (or
  "Bring it up to date") applies a piece, and `settleNext(...).applies` is true from nowhere else.
- **The walk through a piece's screens is plain data in `lib/settleFlow.js`** (tested in
  `test/settleFlow.test.mjs`): `startSettle`, `settleChoose`, `settleNext`, `settleBack`,
  `settleView`. `App.jsx` calls them and `SettleConflictModal` draws `settleView`'s result; put
  any new "what comes next" rule there, not in the component. Screens: the questions, one at a
  time, then the **summary** (what is kept; in a red box what the chosen answers **remove**, from
  the options flagged `removes`, which today is the whole-piece question only), then the apply.
  Nothing is chosen for the person. (A first screen for three or more practice records answered
  at once, and the practice-record question itself, were **deleted 2026-10-31** on her word: since
  Pass 126 the engine combines practice, so nothing reached them. `buildSettleQuestions` THROWS on
  a plan that still holds a practice-record conflict, so `planSettle` sends that piece to the
  whole-piece picker and says it was not asked about, never silently asking fewer questions than
  there are conflicts; a test pins it. Old behavior is in git before that commit.)
- **The account is read again at the summary's button** (`rereadSettleItem`,
  `fetchChangedAccountRows` for that one id), because the questions were made when Review opened
  and a stale row made the settled piece's upload be refused and the piece held again with no
  list. Planned afresh from the row and this device's copy as they are NOW: the same questions
  (`sameSettleQuestions`, down to the numbers in the hints) apply the answers to the NEW row (the
  record takes the new revision); different questions start the walk over with a note and apply
  nothing; a row that is gone is "gone". **If the account can't be read, nothing is applied** and
  the summary stays with a message (applying to a copy that may be old is what this exists to
  stop). Don't make "same questions" looser: a changed value in a question's wording (or a
  changed warning) is a different question.
- **What an answer removes is said plainly** and repeated on the summary: the whole-piece answers
  are flagged `removes` (keeping this device's piece removes the other device's practice and
  changes from the account too; keeping the other's removes this device's, which the account never
  had). The per-session counting (`removalHint`, "The 2 sessions logged on ... will be removed")
  belonged to the deleted practice-record question and is gone with it.
- **"Both devices' sessions"** (no longer an answer anyone is asked, since Pass 126 the engine
  does it for every chunk both devices changed) is `unionProgressEntries` (`lib/pieceMerge.js`): the sessions,
  the days practiced and focus spots' own sessions are unioned by content (Pass 115's
  comparison); everything else in the chunk's record (the ladder state, tempo, but also a
  rating or flag) comes from the side whose latest JUDGED session is later (a skipped or
  unconfirmed attempt doesn't move the ladder, so it doesn't count), a tie to this device.
  It does not replay sessions to rebuild the ladder, and a session one side had undone comes
  back if the other still holds it. A **whole-piece conflict** has two answers only: this
  device's whole piece or the other's.
- **Numbers worked out from the target date follow it** (`DATE_LINKED_FIELDS`: days to learn,
  minutes per day, the reschedule marker). In a days-mode schedule a date edit regenerates
  them, so when the DATE is in conflict they go with the date the person keeps and are not
  asked about (the date's question says so). Found in the browser: taking one device's date
  with the other's days gave a piece that didn't add up. With no answer, or no conflict over
  the date, they are ordinary parts (`linkedToDate` in `planPieceMerge`'s result).
- **The wording is partly proposed:** the two sentences are the pass card's; the hints under each
  option, the "Recommended" tag and the whole-piece sentence are additions. **Confirmed
  2026-10-21:** "removed" for what an answer throws away (the first screen, also confirmed then, was
  deleted 2026-10-31).
- **`planSettle` never throws** (a piece it fails on is in `errored` and goes to the picker, and
  the page says so); it takes `build` so a test can make one fail.
- **Left open:** a piece held by a REFUSAL with no recorded base still goes to the picker (one
  that knows what it last synced gets questions since Pass 122b); **size and schedule travel
  together is not done** (a resize on one device against a difficulty edit on the other still
  gives a piece whose measure count and difficulty list disagree; practice days per week and
  minutes per day could too, not run), proposed as its own pass; no remembered answers
  ("always keep both": deferred, no owner); deletions are Pass 122; `App.jsx`'s `handleSettleNext` (the re-read and the result lines) has no
  automated test: it was checked in a browser against a stand-in service (every outcome except a
  failed question build and the "error" message).
  Design and checks:
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#settling-a-held-piece-one-question-at-a-time-pass-121).

### Deletions: a piece deleted on one device is deleted everywhere (Pass 122)

**Since Pass 122** the owner's rule (2026-10-23) is in force: *a piece deleted on one device is
deleted on every device, and the practice goes with it*, with a 30-day way back. It qualifies two
older rules ("practice sessions are always kept" and "nothing is removed by itself"); both are
edited above. Design D (a deletion only MARKS the row, nothing is erased) is unchanged, and it is
what makes this safe. Rules:

- **Five cases for a piece this device holds that the account marks deleted.** Switch ON,
  deleted within 30 days, and this device synced the piece before: removed by itself, even with
  practice never backed up. Switch OFF, or older than 30 days, or a combine's duplicate, or a piece
  this device never synced: listed (Account panel + one quiet banner), with **Delete it here too**
  and **Keep it**; the duplicate gets only the first in Get changes. The
  window is `RECENTLY_DELETED_DAYS` and **one function, `isRecentlyDeleted`
  (`lib/recentlyDeleted.js`), decides it for the automatic removal AND for the Recently deleted
  list** (`deletedCutoffIso`): change one without the other and something is removed that the
  list will not show, which is the hole in the safety net.
- **A piece this device never synced is never removed by itself (2026-10-25, the owner's call:
  "imports can't be removed").** `wasSyncedHere(entry)` (a recorded revision in the device record)
  is the one test, used by `deletionsElsewhere` (such a piece goes in `unsynced`, not `recent`, so it
  is not fetched to be removed) AND by `applyAccountMerge` (checked again before removing). A file
  import keeps a piece's id, so a piece you deleted and imported again matches the account's deleted
  row; after the deletion the record keeps nothing for it and the refused re-upload leaves only a
  bare `{ held: true }`. A held piece that WAS synced keeps its revision and is still removed. An
  import merged into a piece already synced stays an ordinary change (no "imported" mark exists:
  that would change the stored format). Don't weaken either check.
- **Removal is the automatic path only** (`applyAccountMerge`, behind `automatic`); Get changes and
  Review never remove anything this way, and there is no second apply step. The record's entry is
  dropped first (`withPieceDropped`) so no second "deleted" goes up; a piece in use waits and is
  **not recorded** (as in Pass 120); the open piece moves the app to another one. A piece held as
  "changed on another device" because the deletion refused its upload is removed too.
- **Keep it and Restore are one thing:** `bringBackDeletedPiece` (reads the row, refuses `moved`
  / `combined` / `gone`, clears `deleted_at` ONLY if still at the revision read) and then the
  ordinary apply step (`bringBackThroughApply` -> `applyAccountFlow`), so a differing local copy
  is merged, never replaced. **Never write the mark and insert the piece locally yourself.**
  `bringBackThroughApply` first corrects the last light look's row for that piece, or the banner
  and the "Changes from another device" line keep showing a deletion that is no longer true.
- **A combine's duplicate carries `mergedInto`** (`markPieceRowCombined`: the row's data exactly as
  read plus that one key). Anything that reads a deleted row's data must treat it as "nobody
  deleted this": the automatic path leaves it, Recently deleted omits it, Keep it refuses it. **A
  new place that marks a row deleted because of a combine must write the note.** Combines made
  before Pass 122 have none and look like deletions.
- **A deletion is not held up by practice elsewhere:** see the changed refusal rule above
  (`syncWaitingChanges`; a deleted piece can no longer be held).
- **Notices:** red page banner only if `sessionsOnlyHere(...)` > 0 (the sessions this device has
  that the deleted row's own data lacks, by content) or the open piece was removed (one plain
  line); otherwise only the Account panel's quiet line (`describeAutoUpdate`, `describeAutoRemoved`).
- **The words come from tested functions** (`deleteWindowCopy`, `describeDeletedBanner`,
  `describeBringBack`, `describeAutoRemoved`); the delete window says "Delete everywhere" only when
  signed in with a checked first backup (`syncsToAccount`), otherwise it is the old permanent wording.
  Both carry one more line (`KEEP_HISTORY_HINT`, 2026-10-28): archive the piece instead (or pause it,
  since Archive is locked until its plan is finished) to keep its practice history. **History is not
  stored apart from the pieces** (`computePracticeHistory`, the all-pieces heatmap and week totals read
  `piece.progress`), so a deleted piece vanishes from every chart; a kept-after-delete record was
  considered and is not built, no owner.
- **Recently deleted** asks the account only for rows deleted in the last 30 days
  (`fetchDeletedPieces`, `gte`), changes nothing by being opened, and restores only through the
  step above.
- **Checks.** 1476 tests; 51 deliberate breakages, all caught; seen in a browser against a local
  stand-in service (two to four addresses as devices): removal, the quiet line, the red banner,
  the open piece, a piece in use, the retried deletion, Keep it (also on a copy with unsent
  changes), Recently deleted and Restore, the 31-day case, a combine's duplicate, a deleted piece
  imported again through the real Import window (left alone), signed out and no account service.
  **Not seen on the real preview with the real test project** (the card's "Yours" checks).
- **Left open** (details and owners in
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#a-piece-deleted-on-one-device-is-deleted-everywhere-with-a-way-back-pass-122)):
  a piece in use is downloaded again every 5 seconds while an upload round repeats (Pass 120's
  item, not fixed); the banner and the panel offer "Keep it" on a duplicate (the light look has no
  data); pre-Pass-122 combines look like deletions (the owner has made none in the last 30 days,
  so nothing in her account is affected); a card being typed
  into or timed is not "in use", so a removal takes it; the 30 days use this device's clock;
  Restore next to a same-named piece combines; a deletion held before Pass 122 stays held. (122b,
  the other half of the card, is built: next section.)

### What the person said no to is remembered, and order follows them (Pass 122b)

The app must not ask the same question twice. Rules:

- **The answers are a device-record field, `accounts[userId].declined = { pieces, pairs }`**
  (`cleanDeclined`, `lib/accountSync.js`): per account, this device only (never in the account),
  kept only when something is in it, 500 of each at most (the newest kept), pairs sorted so either
  way round is one. **It sits beside `autoUpdate`: every function that rebuilds an account's entry
  (`changeAccount`, `withBackupRecorded`, `readDeviceRecord`) must carry it over**, or the next
  upload takes the person's "no" back; a test goes through every kind of update. A new place that
  rebuilds an entry must be added to that test.
- **One place honors them: `walkAccountCandidates`.** A piece they left off that is not here is
  skipped (`skippedDeclined`); a declined pair is never matched by name (`matchPoolFor`), so the
  other copy is an ordinary new piece. Get changes, Restore, Review and the automatic update all go
  through it. `classifyAccountChanges` keeps a declined piece out of `added` (so the "Changes from
  another device" line and the automatic fetch leave it alone). **A new way of listing or
  applying account pieces must go through the walk, or it will offer what was refused.** A piece
  that IS here is never hidden by a stale answer.
- **What unticking means is `planDeclines`** (pure, tested): an unticked NEW row is "not on this
  device" (`pieces`); an unticked "same piece, other copy" row is "different pieces" (the pair, and
  in Get changes also the copy: `pieces`, so no window opens for it again); in a RESTORE that copy
  arrives as its own piece when the copy it would have been combined with is coming too
  (`arrivingIds`). "Newer in your account" and "changed in both places" rows remember nothing.
  `handleConfirmAccountImport` records the answers BEFORE the apply; Cancel records nothing. The
  window says what unticking means, and its button works with nothing ticked ("Leave these off").
  A "maybe the same piece" row (`uncertain`: a name match where either side has no composer) starts
  unticked; **file import and `findMatchingPiece` are unchanged.**
- **"Ask me again" is `withDeclinedCleared`** (no request; the last light look is sorted against the
  record again by `refreshSyncInfo`). **Asking for a piece by name beats an old no:**
  `bringBackThroughApply` calls `withDeclinedRemoved` first, so Keep it and Restore always bring the
  piece here. A new way to bring a piece back by name must do the same. **Opening a RESTORE forgets
  earlier answers** (the welcome screen has no Settings, so there would be no "Ask me again").
- **Piece order follows the person; no account flow asks.** `SOFT_PARTS` (`sortOrder`,
  `switcherOrder`, `createdAt`) are never an engine conflict. The account's flows pass
  `orderChoice: "follow"` (`orderChoiceFor`, for a piece merged through the import merge, which
  has no base: the more recent reorder note, when either side has one; else same order, nothing
  to choose; only this device reordered since the recorded base, this device's; otherwise the
  account's; two combined copies keep the place of the one that is here, and its note). The
  window has no piece-order question for the account (the file import keeps its own).
- **The most recent reorder wins, as a whole list (the owner's answer, 2026-10-25).** Every drag
  leaves a small dated note, `piece.switcherOrder = { at, ids }` (the moment, and EVERY piece's id
  in the new order), in the pieces it changes: `planSwitcherMove` (`lib/pieceMerge.js`) decides what
  is written, `App.jsx`'s `moveGroupTo` writes it, and the ranks are written as before. **The
  switcher shows `sortPiecesForSwitcher(pieces)`, never `Object.values(pieces).sort(...)`:** the
  arrangement of the LATEST note held by any piece, pieces it does not list after it by
  `compareSwitcherOrder` (ties by date added, then id), no note anywhere exactly the old order.
  A merge keeps the later of two notes (`compareOrderNotes`; same moment: the arrangement's text,
  one answer everywhere) and the rank with it; `mergeInto` and `orderChoiceFor` apply the same
  rule, and a combine keeps the note of the piece that is here. **A new reorder is stamped by
  `nextOrderStamp`** (after every note this device has seen, so a slow clock still wins after
  receiving the other's reorder; only two reorders made apart are judged by the clocks). **A backup
  file never brings a note in** (`handleConfirmImport` drops it); "Use the imported order" writes a
  fresh note. Don't stamp every piece on a drag (it uploads and holds every piece) and don't make
  it a time per piece (two drags made apart blend into a list neither device showed): both were
  considered and rejected, and a simulation (`test/pieceMerge.test.mjs`, "devices that reorder apart
  end with the most recent reorder, as a whole") fails on the blend.
- **A piece held by a refused upload that still knows what it last synced gets Review's plain
  questions** (`heldIdsToSettle`, used by `planSettle`: held with a recorded list, or held with
  recorded `parts`). One with no recorded base goes to the picker as before; the automatic update
  still never settles it.
- **Checks.** 1,554 tests; 54 deliberate breakages, all caught; the merge simulations at seeds 1
  to 3,000 / 1 to 1,000, a convergence run of 3,000 and the whole-list reorder simulation at 3,000
  runs. **Running them wider found a check that was too strict on `main` too** (minutes-mode
  `daysToLearn`, seed 311): the engine re-works it so a reload gives the same piece; the check was
  relaxed for that one part and says why. Seen in a real browser against a local stand-in for the
  account service (two devices dragging apart, switch off and on, a file import, a work dragged as a
  block, signed out); **not seen on the real preview** (the card's "Yours" checks: the owner
  reported only the first, on 2026-10-26, and merged the pass on 2026-10-27).
- **Left open** (details and owners in
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#what-the-person-said-no-to-is-remembered-and-order-follows-them-pass-122b)):
  "Select none" leaves everything off and remembers it; the answers belong to this device and a
  tab or phone on the previous version drops them when it saves the record (and writes a rank with
  no note, which a noted reorder beats); they are not pruned; two reorders made apart are judged
  by the devices' clocks; and **an unexplained "pieces changed on another device" banner seen on
  the owner's first preview run (2026-10-26), not reproduced and not fixed** (the first item of
  the Pass 122b entry in [`docs/Decisions.md`](docs/Decisions.md#open-questions)'s open
  questions; the two facts that would decide it are the piece names it listed and whether
  other windows were open on that account).

### Opening the app with no connection (Pass 123)

A small hand-written service worker, `public/sw.js`, lets a device that has opened the app once
with a connection open it again without one (the owner chose it over a plugin or nothing,
2026-10-28). Rules:

- **It handles the page (a navigation to `/`) and `/assets/` files, and nothing else: never an
  account-service request, never a non-GET, never another origin.** What it does not handle is
  left to the browser. Every upload rests on the real answer to "save only if still at revision
  N"; a saved answer would hide it. A new kind of request for the worker is a decision, not a tweak.
- **The page is network first, the files cache first.** Network first is what stops the app being
  stuck on an old page while there is a connection: don't "improve" it to cache first.
- **Change `VERSION` in the file whenever the file changes**, and try the change on a preview
  address first: a merge to `main` puts it on every device that has the worker, at its next
  online visit.
- **Plain ES5.** Vite copies `public/` untouched, so nothing rewrites newer syntax for Safari 14;
  `test/browser-compat.test.mjs` checks `public/` for the lookbehind and `randomUUID` rules.
- **The way back is a documented, tried file swap** (`DEPLOYMENT.md`, "The offline worker, and
  turning it off"): replace `public/sw.js` with the self-removing worker there, and each device
  drops the worker at its next online visit. Remove the registration in `src/main.jsx` only later.
- **The status wording:** `describeSyncStatus`'s `offline` is the browser's own flag
  (`App.jsx`'s `browserOffline`); one failed attempt while it says offline reads "Working
  offline", otherwise "isn't answering" still needs two.
- **Left open** (details and numbers in
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#opening-the-app-with-no-connection-pass-123)):
  opened offline after the sign-in's hour has run out, the Account section looks signed out until the
  connection returns (nothing is lost); a connected but dead network waits for the browser's own
  timeout; fonts come from Google over the network so offline text uses fallback fonts; no
  automated test of the worker's routing is committed.

### The most recent change wins (Pass 126)

The owner's 2026-10-15 decision, built for **single-value settings** (her approved list,
2026-10-28: Decisions.md "Pass 126 step 1" and "the list of settings"). Rules:

- **The list is `RECENCY_FIELDS` (`lib/settingTimes.js`) and it is hers.** `name`, `composer`,
  `workName` (`workId` follows it), `notes`, `status`, `markedLearnedElsewhere`, `targetBPM`,
  `homeKey`, `manualOverallConfidence`, `lastPlayedDate`, `startDate`, `scheduleMode`, `targetDate`,
  `minutesPerDay`, `practiceDaysPerWeek`, `troubleSpotsEnabled`, `troubleSpotDefaultMinutes`. **A new
  top-level piece field is an ordinary part (asked) until she says otherwise; never add a collection
  or a whole shape** (a part is a whole top-level field: the later device's whole set would replace the
  other's and an added note or recording would vanish silently). The chunk grid, `otherKeys`, the
  recurring group, `ladderConfig`, `revival` and `rescheduleMarker` stay asked.
- **The dated note.** `piece.settingTimes[field]` is written ONLY by `updatePiece` (App.jsx, through
  `stampChangedSettings`) when a listed setting changes, and by the engine's own merge; never by a
  load, a reload from another tab, an import or `setPieces`. A setting with no note falls back to
  the piece's `updatedAt`. **It is not a part** (`NEVER_PARTS`), and **loading never adds it** (a piece
  without any carries no field; materializing it would move every fingerprint and re-upload every
  piece). A new place that changes a listed setting outside `updatePiece` must stamp it or the setting
  falls back to `updatedAt`: a piece written straight to storage goes through `pieceWithChange`
  (`lib/settingTimes.js`; "Reschedule all" does since 2026-10-31, it used to write the new target date
  with no note). A note is never earlier than a note the piece already holds
  (`nextSettingStamp`). The technique library has the same in `partTimes` (octaves, hands and the two
  settings; `stampChangedTechnique`); **`updateTechnique(..., { stamp: false })` for a library that
  arrives from somewhere else**. A task's method plan has no note (its keys would grow every day): it
  falls back to the library's `updatedAt`.
- **The engine.** `planPieceMerge` settles a listed setting both sides changed differently by
  `compareRecency` (later note, else `updatedAt`) and lists it in `recencySettled`. **A tie is never
  guessed** (it stays a conflict, this device's value kept); an answer the person already gave beats
  the clock. `scheduleMode` and `targetDate` are settled first. **Followers go with their leader and
  are not settled alone:** `workId` with `workName`; in a days-mode schedule `daysToLearn`,
  `minutesPerDay` and `rescheduleMarker` with `targetDate` (even a change only one side made: a date
  edit regenerates them). A date that ties leaves them ordinary parts. **`minutesPerDay` also goes with
  the ONE device that changed the date** when both devices changed it (found in review before the
  first commit: the clock used to pick it alone and could pair one device's date with the other's
  minutes; the simulation could not see it until its days-mode schedule edit re-derived minutes too). The merged piece's notes are
  worked out the same whichever copy is local (a test fails on it). Options `recency` and
  `combinePractice` (both true) exist for the tests of the older mechanism; **nothing in the app
  passes false.**
- **Practice is combined, never chosen between.** A chunk's record both sides changed is
  `unionProgressEntries` (sessions, days practiced, focus-spot sessions, by content; the ladder state
  from the side whose latest judged session is later). A tie goes to the record with the smaller
  fingerprint, so both directions agree. `baseProgress` (tabs pass the copy they last saved; the
  account's device record keeps only fingerprints, so the account path cannot) stops an undo being
  undone. `tabSync`'s own fold is gone: one implementation.
- **Where it applies.** The automatic update, Review's questions (`planSettle` re-runs the engine, so a
  held piece's old list shrinks) and tabs of one browser. **Get changes and the file import still use the
  import merge** (they do not use the engines). The quiet line is `describeRecencySettled`, shown in the
  Account panel with "Updated from another device" (`applyAccountMerge`'s `recency`, the technique's
  `notices`); the piece is named as it reads AFTER the merge. No "put it back".
- **"Identical by parts" must not record the account's fingerprint** (`engineVerdict`'s `identical`,
  `applyAccountMerge` "same"): two copies with the same values and different `updatedAt` or notes would
  each read as changed and trade the piece. Found with a probe while building (it existed for `updatedAt`
  before this pass); fixed the way Pass 120 fixed the technique library.
- **Removed 2026-10-31 (her word: "if nothing is lost, delete the old question screens"):** Review's
  practice-record question, its first screen (`BULK_MIN`, "Both devices' sessions for all N") and the
  per-session `removalHint` warnings. Nothing a person could reach was lost: the engine combines
  practice, a pre-Pass-126 hold that lists a practice record now lands on "Nothing is left to decide",
  and the whole-piece question keeps its own red-box warning. Kept on purpose: the engine's
  `combinePractice: false` and `recency: false` options and its "both" answer (engine API, used by
  `test/pieceMerge.test.mjs`), and `unionProgressEntries`. Seen in a browser: a collection question,
  a "ready" piece and the whole-piece warning all still walk to the end.
- **The reconnect hold (found by her first phone check, fixed in this pass, 2026-10-31).** A phone coming
  back online held a piece that would have merged, because the upload run's own look was declined or
  skipped and the run uploaded blind (details under Merge before upload above, and "The reconnect hold" in
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#the-most-recent-change-wins-pass-126)). My
  first browser run of this pass missed it because it used the stand-in's down switch and timers, never the
  real `online` event or a hidden page: **run a sync scenario with the real triggers (dispatch `online`,
  force `visibilityState` to hidden, dispatch `focus`) before handing it over.**
- **Checks.** 1,669 tests; 21 deliberate breakages, all caught; the piece simulation at seeds 1 to 3,000
  and 1 to 1,000 and the technique simulation likewise (`SIM_RUNS=3000 npm test`); seen in a real browser
  against a local stand-in service (two addresses as two devices): the same two settings renamed on both
  while offline, the later wins on both with nothing asked and the quiet line says so; the same chunk
  logged on both, both sessions on both; and the account revision stays still afterwards; the reconnect
  and hidden-page paths held a piece before the fix and merge cleanly after it. **Her three checks on
  the preview all passed (2026-10-31):** the online Composer clash, the practice combine (Full pass 2 to
  4 on both devices) and the reconnect with the phone really offline ("Working offline" seen, then the
  phone merged, kept its more recent Composer and the laptop took it, nothing red).
- **Left open** (details in [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#the-most-recent-change-wins-pass-126)):
  a device on the previous version writes no notes (its changes fall back to `updatedAt`); device
  clocks are trusted (no guard, the owner's call); a refused upload merged late by `reapplyOnto` leaves no
  quiet line; an undo of a session is brought back by the account path (no base copy); the quiet line
  for a collection both changed does not exist (it is asked); every Settings save re-derives
  `minutesPerDay` and can stamp it; the import merge (Get changes, a file) picks `settingTimes` as one lump; a piece
  already held before the deploy stays held until Review (the automatic update never retries a held
  piece); `App.jsx`'s wiring has no automated test. The rest is item 9 of the Accounts-and-Backend list.

### Change email and delete my account (Pass 130)

Two windows (`ChangeEmailModal.jsx`, `DeleteAccountModal.jsx`), opened from the Account panel (Change email)
and the Settings **Danger zone** panel (Delete my account, beside Delete this piece; it moved there from the
Edit piece settings page at the owner's request, 2026-11-06, with a `SkullCrossbones.jsx` icon), and from
the welcome screen; everything that decides what happens is in `lib/backend.js` (tested in
`test/backend.test.mjs`). Built 2026-11-06 and **merged 2026-11-06 (PR #90, merge commit `ab7916f`), live as `index-BQl7BE2O.js` on all four addresses**.
`0003_delete_my_account.sql` was run by hand on both projects BEFORE the merge (needed: without it the live site
shows a Delete button that fails) and `scripts/check-rls.mjs` passed 43 of 43 on both; both buttons were tried on
the test project's preview. Rules:

- **A wrong password must never reach the database function.** `deleteMyAccount` signs in with the typed
  password first and stops on a refusal; the function itself (`delete_my_account()`, security definer, no
  arguments, deletes only `auth.uid()`'s account) **cannot see a password**, so the check is the app's guard
  against an unlocked device, not a database rule, and the docs say so. Don't describe it as enforced.
- **Deleting the account never touches this device** (the owner's answer, 2026-11-06): pieces, technique
  library and the device record stay; the device only signs out (`scope: "local"`). A failed delete is read
  back (`getUser`) before anything is said: still there, gone, or "can't tell" (`describeDeleteAccount`).
- **A new table holding a person's data must reference `auth.users` with `on delete cascade`**, or the
  function fails for everyone with a foreign-key error (nothing half-deleted).
- **Change email calls `updateUser({ email })` and relies on Supabase's "secure email change"** (both
  addresses confirm; on in both projects as last read). No password is asked. "Require current password when
  updating" must stay OFF or it fails like Change password does. A taken address gets the SAME "links sent"
  screen as any other since Pass 135 (`changeEmailOutcome`; it was a plain answer during invitations). That
  hides it on the screen only: the service still answers a direct request plainly.
- **Links.** `parseAuthLink(hash, search)` also recognises the FIRST of the two confirmations (a message with
  no sign-in, `SINGLE_CONFIRMATION_LINK`, matched loosely); the library is not loaded for it
  (`needsBackendAtStartup`), the address is cleaned, and `emailLinkNotice` shows one dismissible banner. The
  second link (`type=email_change`) is handled in the auth listener beside invite and recovery. **Seen working on the test
  project's preview (2026-11-06): the first link's banner, then the second link's, then sign-in with the new
  address (the old one refused). Where Supabase puts the first message in the address is still unknown; the
  parser accepts both places.**
- **`scripts/check-rls.mjs` now deletes throwaway account A** (its last group), so `runChecks` refuses,
  before signing in, any account A or B whose address doesn't start with `rls-check`: "holds no data" can't
  tell a newly invited person's empty account from a throwaway. Keep that guard inside `runChecks` (no flag
  may skip it). Its tests (`test/check-rls.test.mjs`) use a stand-in database that follows the rules and 12
  broken versions; add a check there for any new table or function.

### The privacy policy and terms (Pass 133)

Two static pages, `public/privacy.html` and `public/terms.html` (short addresses `/privacy` and `/terms` through `vercel.json`'s two
rewrites; the app links to the `.html` names). **Built 2026-11-08, merged 2026-11-09 (PR #96, merge commit `94e93c4`), live as `index-CJNfVn4Z.js`** (read from outside that day:
`/privacy`, `/terms` and the `.html` names answer on `measureone.app`, `/privacy` on the three older addresses). **Still the owner's:**
pasting the footer into the five email templates in both Supabase projects, and a real email from each (the old backups repository
was deleted on 2026-11-10: see the second rule). Rules:

- **Every sentence traces to a fact:** the table in [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#privacy-policy-and-terms-pass-133)
  ("Where each sentence comes from") is the record. When a service, a time limit, a setting or a screen label changes, change the
  page, its date at the top and its change history at the bottom, and that row, together. A page that promises an email for changes
  that matter means the owner must send one.
- **The pages are plain on purpose:** no scripts, no outside requests (not even fonts), so they contact only their own host. Their
  colours are a hand copy of the app's, with a dark set the app does not have. They are written in the first person for one named
  individual, and say "an individual", **not "LLC"** (none exists). `test/copy-style.test.mjs` reads both whole and fails on an em
  dash in any written form.
- **`DELETE_BACKUP_NOTE` (`lib/backend.js`) and the policy's "Deleting" section say the same thing** (about 30 days). It is only true
  once the OLD backups repository (every day, forever) is deleted. **It was not deleted when this merged** (she merged first; it still
  existed on 2026-11-09), so for a day the wording ran ahead of the fact (only her own account existed, so no one else's data sat
  there). **She deleted it on 2026-11-10**, after the new repository's third green scheduled backup (her reminder issue read 3
  succeeded, 0 failed; read from outside afterwards: GitHub answers 404), so the wording is true as written.
- **The email templates' footer is a record only:** the live text is pasted by hand into both Supabase projects, after the pages are
  live (they have been since 2026-11-09). **Pasted into all five templates in both projects on 2026-11-13**, and a real reset email from each shows it (the other four templates are saved, not yet seen).
- **The Choose a password sentence shows in invitation and reset windows, never in Change password.** A person who creates their own
  account (Pass 135) agrees by two boxes in the form and never sees that window: the confirmation link signs them in with no password to
  choose. Don't route a new sign-up through Choose a password.

### Open sign-up and the bot check (Pass 135)

A "Create an account" form in the sign-in window, a bot check (Cloudflare Turnstile, `BotCheck.jsx`), and the confirmation link. **Built
2026-11-12; trial on the TEST project and its preview 2026-11-13 (script 43 of 43 with `--dummy-token`, a real sign-up and email); merged 2026-11-13 (PR #100, merge commit `affeaec`), live as `index-CPjfjkAv.js`; **switched on in production 2026-11-14** (see the update at the end of this file's status block).** Everything that decides something is in `lib/backend.js`
(tested); design and checks: [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#open-sign-up-pass-135); the order for switching it on:
[`DEPLOYMENT.md`](DEPLOYMENT.md#open-sign-up-pass-135). Rules:

- **Supabase's bot check is for the whole project, not for sign-up.** Once "Enable CAPTCHA protection" is on, the service asks for the code
  on sign up, on every PASSWORD sign-in, on forgot password and on resend (a session refresh is exempt). **Any new call to
  `signInWithPassword`, `signUp`, `resetPasswordForEmail` or `resend` must carry the code** (`captchaOptions` / `passwordResetOptions`, with a
  `BotCheck` in that window), or it works today and fails for everyone the day the bot check is switched on. `deleteMyAccount`'s password
  check is one of them. A code works once: take a new one after every attempt (`resetCount`).
- **A refused bot check is a 400, like a wrong password.** Test `isCaptchaFailure` BEFORE any "400 means wrong password" rule
  (`signInErrorMessage`, `deleteMyAccount`), or it is reported as a wrong password; a reset refused that way must not be answered "a link is on
  its way".
- **The sign-up answer is an allow-list (`describeSignUpResult`).** Only what is known not to depend on whether an address has an account is
  said plainly; everything else, "too many emails" included, gets "Check your email to confirm your account." Don't add a plain message for a
  new error without asking whether an address with an account would get a different one. Never read `data.user.identities` to decide.
- **`canOfferSignUp` needs all three:** the service accepts sign-ups, it requires the confirmation email, and the build has
  `VITE_TURNSTILE_SITE_KEY`. An answer that can't be read means no. The form must never be offered without the bot check.
- **Design K still holds.** The settings request (`getSignupSettings`) is made only by the welcome screen's link and the sign-in window, and
  Cloudflare's script (`loadTurnstile`) only when a window with a `BotCheck` opens; neither at startup, and neither at all in a build with
  no site key (the app is then exactly the app before this pass). A new place that asks either changes what the privacy page says (P47, P48).
- **The site key is public; the secret is not.** The secret is typed only into Supabase's dashboard: never Vercel, `.env.local`, the repo or
  a chat. Previews and the test project use Cloudflare's published TEST keys (in `DEPLOYMENT.md`); production uses the owner's real widget.
- **The sign-in window must be listened to however it opens** (`App.jsx`, the effect on `signInOpen`). The window an expired link opens used
  to miss it, so a sign-in there looked signed out until a reload (a Pass 109 bug, found and fixed here). A new way to open the window is
  covered by that effect; don't remove it.
- **The script.** Check 36 is "a sign-up without a valid bot-check token is refused" and passes for the bot check OR for sign-ups being off;
  the last line of a run says which ("Bot check: ON" / "NOT ON"). `--dummy-token` is for the test project; **the full run works on production
  only while the bot check is off**, and `--bot-check` (no account, nothing written) is the check to run there once it is on. A "must be
  refused" check must not be passed by a bot-check refusal (see "A can no longer sign in").
- **Never put Cloudflare's TEST secret on production.** It is public and accepts Cloudflare's public dummy code, so anyone could pass the bot
  check. On 2026-11-12 the test-project dashboard steps were done on production by mistake (and the undo switched off the Email provider): read
  the project name in the header before any dashboard change, and read the result back from outside (`<project>/auth/v1/settings`: `disable_signup`,
  `external.email`, `mailer_autoconfirm`).
- **The two boxes ("I'm 13 or older", "I agree to the Terms and the Privacy Policy") are checked by `checkSignUpForm` only.** They are not
  recorded and the service does not enforce them (logged open, the owner's call).

### Deploying and operating (Pass 114 on)

- **A merge to `main` now ships to real accounts.** Anything touching
  `lib/accountSync.js`, `lib/backend.js` or the database must be tried on a
  preview (the test project) first, and a new migration file goes to the test
  project, then to production by hand in its SQL Editor (the app can't run
  it). **Never tick Preview on a production setting, and never put the secret
  key anywhere** (Vercel, `.env.local`, the repo). Deleting the two Production
  settings and redeploying takes accounts off the live site again. Production has the
  production project's two settings (`measureone-prod`); Preview and local development
  keep the test project's. Accounts appear on a site only while
  `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` were present when it was built. How many
  accounts exist is read in Supabase (Authentication, Users) and never listed in this repository;
  the daily backup held 3 at the 2026-11-14 go-live.
- **Two things learned shipping Passes 115 to 118 (2026-10-15).** (1) **"Merged" on
  GitHub means merged into that pull request's own base.** A pass built on another
  unmerged pass's branch and merged "separately" lands in that branch, not `main`
  (116 and 117 sat off `main` for two days). After the owner says she merged, check
  `git merge-base --is-ancestor <sha> origin/main`, the pull request's base, and that
  a file from the pass exists on `origin/main`. (2) **A change to what
  `canonicalPiece`, `canonicalTechnique` or `techniqueForComparison` return changes
  every fingerprint, so every device uploads once after the deploy.** A second device
  left open (her phone) can then collide with the first and show "The technique
  library changed on another device" even though nothing is lost; Review clears it
  (Pass 118 open item 9, which also proposes avoiding the forced upload). Say so in
  the hand-off, and ask about phones and old tabs by name.
- **One build, four addresses, separate pieces.** **`measureone.app`** (the owner's own
  address, bought 2026-11-01, Pass 128; the production project's Site URL) and the three older
  ones, `measureone.vercel.app`, `measureone-git-main-measure-one.vercel.app` and
  `measureone-measure-one.vercel.app`, serve the same deployment, but the browser keeps pieces
  per address and per browser. **The owner's real pieces were at
  `measureone-git-main-measure-one.vercel.app`** (still there, and still a redirect entry in the
  production project) and are brought to `measureone.app` by signing in there and pressing
  Restore; a new address opens empty. A verification must not write to, or clear, storage at
  either of those addresses in the owner's browser, and "the live site looks empty" usually means
  another address or another browser. **The old three are not redirected and carry a quiet "moved"
  note** (`lib/address.js`): `OLD_ADDRESSES` lists them EXACTLY, never as a ".vercel.app" match (a
  preview address would then show it); change that list if a live address is added or removed.
- **`scripts/check-rls.mjs` is the security check** (43 checks since Pass 130; check 36 changed in Pass 135 and a project with the bot
  check on needs `--dummy-token` (test) or the bot check off (production), see "Open sign-up and the bot check" above; two throwaway
  accounts created and deleted in the dashboard, with addresses that start `rls-check`; it refuses a secret key,
  an address that doesn't start that way, or an
  account that already holds data, and takes the key and passwords hidden; its last group
  deletes account A, so only B is left to delete). Run it against the test project and then
  production after any migration or sign-in setting change, and delete what is left afterwards
  (production should read 0 accounts, 0 pieces, 0 technique rows until real accounts
  exist). The script is not part of the app, but its tests (`test/check-rls.test.mjs`) run in `npm test`.
- **Inviting people (Pass 134) is a routine, not code, and only on the owner's word.** Production only, Authentication, Users, **Add user,
  Send invitation** (never "Create new user" for a real person); the checklist, who read each row, the SQL counts and the dated step log are in
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#inviting-people-pass-134), the steps in
  [`DEPLOYMENT.md`](DEPLOYMENT.md#inviting-people-pass-134). **Never write an invited person's name or address into this repository (it is
  public)**; the list the owner emails about changes that matter is hers, kept outside it. Never delete a Users row that shows an accepted date or a sign-in. Read
  the 24-hour link setting again at every go-live (it can revert after a migration).
- **Invitation and reset links last 24 hours** (production's Email OTP expiration is 86400
  seconds since Pass 129; Supabase advises against more). **Read it back after any migration
  or project change:** a Supabase GitHub issue reports it going back to 3600 after a production
  migration. An email scanner can also use up a one-time link before the person opens it (owner:
  Pass 134), so an invitation is still best sent when its person can open it soon.
- **Sign-in emails go out through Resend, from `hello@measureone.app` (Pass 129).** Custom SMTP
  is switched on in BOTH Supabase projects (host `smtp.resend.com`, port 465, username
  `resend`, password = a Resend API key: one key per project, pasted only into Supabase's
  dashboard, never the repo, Vercel, `.env.local` or a chat). **`supabase/templates/` is the
  RECORD of the five email texts; the live text is in each project's dashboard,** so a change is
  made in the file and pasted into both projects. Keep Supabase's placeholders exact (a typo
  silently breaks the link), keep Resend's open and click tracking off (it rewrites links), and
  no em dashes. The built-in sender (team only, about 2 an hour) is the way back: switch
  "Enable custom SMTP" off. With custom SMTP the limit is 30 emails an hour. `hello@measureone.app`
  forwards to the owner's inbox through ImprovMX; the domain has ONE root SPF record, which must
  stay one. Details: [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#email-service-pass-129).
- **The way back is in `DEPLOYMENT.md` ("Rolling back")**, with the go-live rollback
  point and the rollback points since. A change to a Vercel setting only takes effect
  with a new deployment.
- **The Free plan applies to both projects:** an idle project pauses after a week
  (practice is unaffected; restore it in the dashboard) and Supabase keeps no backups
  of it, **so since 2026-10-12 a free GitHub job copies the production database every
  day into a separate PRIVATE repository** (this repository is public: never put data
  here). **Since Pass 131 (2026-11-06) that is `Chopinbby/measureone-backups-v2`: each
  day's copy is an Actions artifact that GitHub deletes after 30 days ("about 30 days"
  is the stated time), the repository holds only counts and `LAST_BACKUP.txt`, and the
  older `Chopinbby/measureone-backups` (every day forever, first commit holds Supabase's
  sign-in tables) was deleted by the owner on 2026-11-10** (it held every day since
  2026-10-12). Check it by opening `LAST_BACKUP.txt` there (today or
  yesterday counts as expected; a third line "Note:" says an account was deleted) and the
  Actions tab. Five jobs: the backup, "Check the backup is recent" (over 36 hours old
  fails), "Keep the account service awake" (one anonymous harmless request a day, fails if
  the project is paused; whether Supabase counts it as activity is not documented), a
  monthly reminder issue, and a one-time reminder issue on 2026-11-10 to delete the old repository (opened that day, done; it is hers to close, and after 2026 the workflow does nothing). **The backup's alarm is `check-counts.sh`: rows vanishing with no
  account deleted fails the run, but an account deleted with Delete my account is only
  noted** (the old rule "any drop fails" would have raised an emergency for every leaver).
  **GitHub emails the owner about failed runs only once the owner has switched on Settings,
  Notifications, Actions** (done 2026-10-12). GitHub's timer is best effort: a job can
  start hours late, and a skipped day sends no email by itself. It saves only the app's two
  tables, never Supabase's sign-in tables. Re-run its restore fire drill monthly
  (`tests/restore-drill.mjs <unzipped copy>` there; `tools/swap-ids.mjs` is the id swap a
  rebuild needs). Manual export and the export reminder stay. See
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#other-peoples-data-backups-that-expire-pass-131),
  [`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#setup-production-project)
  and [`DEPLOYMENT.md`](DEPLOYMENT.md#rolling-back).

## Open threads and what's next

See [`docs/Roadmap.md`](docs/Roadmap.md) — no single item is currently singled out as
"next"; pick from the priority-ordered backlog there. **The accounts work is the one
thread in motion:** Phase 2 is built and live apart from one parked pass. Passes 115 to 123 (noticing other
devices, the merge engines, tabs of one browser, automatic updates behind a switch that is off by
default, plain questions in Review, a deletion wins everywhere with a 30-day way back, what the
person said no to is remembered, opening with no connection) were live by 2026-10-28, and **126 (the
most recent change wins, item by item, for single-value settings; practice combined) was merged on
2026-10-31 as PR #83**, with the reconnect-hold fix, the "Reschedule all" stamp and the deletion of
Review's old practice screens in it (see "The most recent change wins" below and Decisions.md "Pass 126
build"). The one pass left in Phase 2 is 124 (turning the switch on by default; **on 2026-10-28 the
owner chose to wait with the flip until Phase 3**, and it is only ever built on her word). The owner's 2026-10-15 "most recent wins" decision is built for single-value
settings, a deletion and the piece list's order; collections and whole shapes, the chunk grid and a
tie are still held and asked about. Read [`docs/Decisions.md`](docs/Decisions.md#open-questions) ("When two
copies disagree" and Pass 118 open item 9) first. **Phase 3 (other people's accounts)
is designed (Pass 127, 2026-10-31); only Passes 128 (the owner's own address, `measureone.app`, 2026-11-01),
129 (a real email service, 2026-11-06), 130 (change email and delete my account, 2026-11-06, merged as PR #90),
131 (other people's data: backups that expire, a real restore, the plan question, 2026-11-06, new backups repository, no app code, merged 2026-11-07 as PR 92) 132 (alarms, built 2026-11-07, merged 2026-11-08 as PR #94) and
133 (the privacy policy and terms, built 2026-11-08, merged 2026-11-09 as PR #96) are built:
Passes 128 to 135, in
[`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#phase-3-other-peoples-accounts-designed-not-built).**
Search the docs for `Owner: Pass N` before building one; 134 (inviting people), 135 (open
sign-up) and 124 (the switch's default) happen only on the owner's word.
**Update (2026-11-14): OPEN SIGN-UP IS LIVE ON PRODUCTION.** The owner's word, step by step, in the DEPLOYMENT.md order: the real Cloudflare widget (Managed, the four addresses) and its site key as a Production-only Vercel setting of type Config (`measureone.app` and the three older addresses then served `index-CByyiAEb.js` holding the key and no test key); a private-window sign-in with the real widget worked; the full security script on production while the bot check was off, 43 of 43 with "Bot check: NOT ON"; the link lifetime read 86400 and the email limit 30 an hour (sign-ups and sign-ins 30 per 5 minutes); the bot check switched on with the REAL secret (the first save did not stick, the switch read off, and was turned on and saved a second time: read it back after every save); `--bot-check` passed both lines (run from outside with no account) and Cloudflare's public dummy token was refused (`captcha_failed`), which is how a test secret left on production would show; sign-in and Forgot password worked in a private window; then "Allow new users to sign up" switched on (read from outside: `disable_signup` false, confirmation still required, email provider on). **The owner's phone sign-up with a spare address worked:** no Cloudflare box shown, the confirmation email arrived promptly, she reported the app did not sign her in right away (read as the confirmation step, by design; not asked again), and the test included deleting the account in the app (her report was "the phone test worked"; the delete was not separately confirmed). The newest backup was about 6 hours old at the switch (25 pieces, 3 accounts). Plan decision: stay on the Free plan (her word, 2026-11-14). **Not seen:** a stranger's sign-up (none was looked for), Safari 14 and older phones, the Cloudflare box when it does appear, and what the first week's sign-ups look like (watch Authentication, Users and the email limit). The paragraphs below are the history up to the merge and say "nothing is switched on"; that stopped being true on 2026-11-14. **Update (2026-11-13, after the merge): Pass 135 is MERGED (PR #100, merge commit `affeaec`) and live as `index-CPjfjkAv.js` on `measureone.app` and `measureone.vercel.app`.** Read from outside that day: the bundle holds the Pass 135 code and no Turnstile site key (so the form cannot show), production `disable_signup` is true, confirmation is required and the email provider is on, and `/privacy` and `/terms` (dated November 12, 2026, naming Cloudflare Turnstile) are live. The "not merged" sentences below were true when written. **Still all hers:** the real Cloudflare widget and its site key in Vercel's Production settings, the production dashboard steps and the go-live order in DEPLOYMENT.md; nothing is switched on. **Update (2026-11-13, before the merge): Pass 135 was tried on the TEST project and its preview** (script 43 of 43 with `--dummy-token`, a real sign-up, email, link and welcome, email footers pasted into both projects; signing up again with an address still waiting to be confirmed sent a second email at once and its link signed her in; production was touched once by mistake and put back). **Update (2026-11-12): Pass 135 (open sign-up) is built and not merged.** The owner said Pass 134 is done (this repository holds no dates for its go-live; the step log in Accounts-and-Backend.md is hers to fill in) and answered "Go ahead" to eight recommendations. Built: the sign-up form, the bot check on every window that signs in, the confirmation link's welcome, the form hidden unless the service accepts sign-ups, check 36's new meaning with `--dummy-token` and `--bot-check`, the privacy and terms pages updated (dated November 12, 2026), and a Pass 109 bug fixed (see "Open sign-up and the bot check" above). `npm test` 1,795 passing, 31 of 31 deliberate breakages caught, every screen walked against a local stand-in with Cloudflare's test keys. **As built on 2026-11-12 nothing was pushed or seen on a real project; since 2026-11-13 the branch is pushed, previewed and tried on the TEST project (see the update above). Still true: not merged, sign-ups are off on both projects (read from outside), no bot check is configured on production, and the real Cloudflare widget has never been used.** Every remaining step is the owner's (Cloudflare, Vercel's Production key, the production dashboard steps and the go-live order in DEPLOYMENT.md; the test-project trial is done). Pass 124 stays unbuilt (her answer again that day). After this, Phase 3 has no pass left to build.
**Where it stands (2026-11-10):** Passes 129 (PR #88, `87065bc`), 130 (PR #90, `ab7916f`), 131 (PR #92, `77ce143`), 132 (PR #94, `a9835db`) and **133 (PR #96, merge commit `94e93c4`)** are merged. **Pass 133 is live: `measureone.app` serves `index-CJNfVn4Z.js`** (read from outside 2026-11-09; the three older addresses serve the same build and answer `/privacy`; Pass 132's file was `index-CYcwBRHX.js`, which holds the "Report a problem" link). The link (welcome screen and Settings; `lib/reportProblem.js`, tested) opened the mail app on the owner's computer and phone and her report arrived; her two UptimeRobot keyword monitors send their alert emails to her inbox; and Supabase's billing "Email Recipient" is her own sign-in address (all reported by her, 2026-11-08). Pass 131 was verified with the owner on 2026-11-07 and closed on 2026-11-10: she deleted the old `Chopinbby/measureone-backups` after the new repository's third green scheduled backup (her reminder issue read 3 succeeded, 0 failed; read from outside: 404). **Open from Pass 132's own review, not fixed** ([`docs/Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#alarms-pass-132), Left open vii to ix; [`docs/Decisions.md`](docs/Decisions.md#open-questions)): no link when the app itself fails to load, the new `a.ghost-btn` CSS rule also reaching the "moved" note's link, and nothing watching `hello@measureone.app`'s forwarding. **Pass 133 (the privacy policy and terms) is merged and live** (see "The privacy policy and terms" above), and its "about 30 days" has been true since the old backups repository was deleted on 2026-11-10. **Still the owner's:** pasting the new footer into the five email templates in both Supabase projects with a real email from each, and how the pages' promise to email account holders about changes that matter is kept (no way to email every account holder exists yet; she settled it on 2026-11-11, see the update below). The passes after it are 134 and 135, each only on her word (124 is decided: not built); start any new pass in a new chat **branched from `main`** (never from an older pass's branch: a pass built on another unmerged pass's branch lands in that branch, not `main`). Her real account on measureone.app shows Delete my account in the Danger zone: it is the owner's own account, so it must not be pressed in any check.
**Update (2026-11-11): Pass 134 (inviting people) was prepared:** the checklist (14 rows, each marked read by Claude, to be read by the owner, or from the record), the SQL counts, the inviting routine and a dated step log are written, and the outside readings made (the domain, the two pages, the five template files, the backup 5 h 26 min old with 1 account, the health address). **Nothing has been sent and no one is invited until the owner says "go"; her approval of the privacy and terms pages was given later that day ("the terms are approved").** Her decisions that day: Pass 124 is not built (the switch stays off for the first invitees), the "email account holders about changes" promise is kept by hand with Bcc from a private list outside the repository, and groups of 3 to 5 a week apart after a quiet week. Still the owner's and unread: the Site URL, the 24-hour link setting, the dashboards' template text and footers, UptimeRobot's dashboard, two-factor on Vercel and Supabase, the security script re-run, and the SQL counts. Sending another invitation has never been tried.
Still not
built elsewhere: a persisted "learned" state, a second Tier 1 rung and repertoire
rotation (Stage 5); see
[`docs/Repertoire-Lifecycle.md`](docs/Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built).

## Find things

| Question | Where |
|---|---|
| How is the plan scheduled, rescheduled, smoothed? | [`Algorithms.md`](docs/Algorithms.md#timeline--scheduler), [`#rescheduling`](docs/Algorithms.md#rescheduling); `lib/scheduling.js` |
| Chunking, splitting, section run-throughs, focus spots | [`Algorithms.md`](docs/Algorithms.md#splitting-a-chunk-pass-97), [`#section-run-throughs`](docs/Algorithms.md#section-run-throughs), [`#focus-spots-v1`](docs/Algorithms.md#focus-spots-v1); `lib/chunking.js` |
| Confidence and the maintenance ladder | [`Repertoire-Lifecycle.md`](docs/Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built), [`Algorithms.md`](docs/Algorithms.md); `lib/confidence.js`, `lib/ladder.js`, `lib/maintenance.js` |
| Revival | [`Algorithms.md`](docs/Algorithms.md#revival); `lib/revival.js`, `TodayTab.jsx` |
| Technique practice (scales) | [`Technique-Practice.md`](docs/Technique-Practice.md); `lib/technique.js`, `components/tabs/technique/` |
| Backups, import/export, merging a backup | [`Algorithms.md`](docs/Algorithms.md#import-merge); `lib/storage.js` |
| Accounts, sync, the device record, the merge engines, deletions | [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md); `lib/backend.js`, `lib/accountSync.js`, `lib/pieceMerge.js`, `lib/techniqueMerge.js`, `lib/recentlyDeleted.js` |
| Deploys, rolling back, the live addresses | [`DEPLOYMENT.md`](DEPLOYMENT.md) |
| What a piece or progress field means | [`Data-Model.md`](docs/Data-Model.md) |
| Why something was built this way, what was rejected, what is still open | [`Decisions.md`](docs/Decisions.md) ([`#open-questions`](docs/Decisions.md#open-questions)) |
| What a person clicks through | [`User-Flows.md`](docs/User-Flows.md) |
| How things should look and behave; the product's rules | [`UX-Principles.md`](docs/UX-Principles.md), [`Product-Principles.md`](docs/Product-Principles.md) |
| Which constants are hand-picked | [`Research.md`](docs/Research.md) |
| Terminology | The UI says **Daily Practice**; the tab id and the component are still `today` / `TodayTab`. |
| Tests | `npm test` (`node:test`; lib-level only, nothing in `components/` is tested) |

## What each pass added

One line per pass that earlier versions of this file described at length; the detail
is in `docs/` (start with the Decisions entry for the pass) and in `git log`. **Keep it
that way:** a new pass adds one line here and its detail goes in `docs/`; a new rule
goes under "Rules that matter every session" only if forgetting it breaks something
silently.

- **Pass 29** — Interleaved practice mode on Daily Practice (rotates chunks past
  Stabilizing; provisional logging). [`Repertoire-Lifecycle.md`](docs/Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29)
- **Pass 30** — Piece Map "tempo climbing" nudge (`hasClimbingTempo`).
- **Pass 31** — `ChecklistItem` shows static instructional copy instead of a per-chunk
  method tip.
- **Pass 32a** — persisted `sortOrder` and a reorderable piece switcher (whole rows only).
- **Pass 32b** — the "Recurring material payoff" panel was removed from Progress.
- **Pass 36** — the reschedule dialog offers a concrete way out when the remaining work
  doesn't fit.
- **Pass 38** — revival copy softened; "Start/Continue revival" became a primary button.
- **Pass 39** — `isPlanActuallyComplete` and `isPieceLearned`; minutes-mode plans
  auto-extend; days-mode pieces get a "Past your target date" prompt.
- **Pass 42** — `AllPiecesTab` (cross-piece summary, week-only time, 14-day heatmap);
  work title required for multi-movement works.
- **Pass 43** — Overview "Continue learning / maintenance" shortcut; Archive gated on a
  finished plan.
- **Pass 45** — `classifyDayCompletion` and day states on Overview's first-week list.
- **Pass 46** — the same day states on the Timeline, plus a reschedule banner there.
- **Pass 47** — Daily Practice's "Go to Day N" catch-up button.
- **Pass 48** — a day swept into a reschedule collapses to "Tasks rescheduled";
  reschedule history chains through `previous`.
- **Pass 49** — section run-throughs became a repeating due/locked gate.
- **Pass 50** — Piece Map shows base chunks only; "Related chunks" in the detail modal.
- **Pass 51** — Progress "Estimated vs. actual practice time"; `piece.sections` kept
  `start <= end`.
- **Pass 52** — difficulty display labels Workable / Challenging / Difficult.
- **Pass 53** — `NumberInput` gained `onDraftChange` and `acceptPlaceholderOnTab`.
- **Pass 54** — revival presets relabeled (Lost / Rough / OK / Comfortable / Solid).
- **Pass 55** — the "what's this revival for?" question was removed.
- **Pass 56** — the Cold-Start check (`__cold_start__`). [`Algorithms.md`](docs/Algorithms.md#cold-start-check)
- **Pass 57** — `RandomStartPanel` on Daily Practice.
- **Pass 58** — piece-level "Overall confidence" (`computeOverallConfidence`) with a
  manual override.
- **Pass 59** — gap-proportional tempo ratchet. [`Algorithms.md`](docs/Algorithms.md#tempo-ratchet-pass-59)
- **Pass 60** — tempo maintenance mode near the target tempo.
- **Pass 61** — Holding's tempo floor retired; `holdingReviewCount`.
- **Pass 66** — due reviews surface inside active plans (`mergeLiveDueReviews`); reviews
  priced by difficulty everywhere.
- **Pass 67** — the "Go to Day N" scan is the single source for whether the button shows.
- **Pass 68** — section run-throughs render only on real today.
- **Pass 69** — Interleaved needs two graduated chunks, grades its rotation by
  difficulty, and draws from the whole piece.
- **Pass 74** — reschedule anchors to `realCurrentDay`.
- **Pass 75** — Week view and Master Agenda collapse swept days; `withLiveReviewStatus`.
- **Passes 76 to 82** — revival reassessment and small UI work (see `git log`).
- **Pass 83** — revival gated on plan completion; the abandoned-plan reminder.
  [`Algorithms.md`](docs/Algorithms.md#the-abandoned-plan-reminder-pass-83)
- **Pass 84** — the "today" tab is called **Daily Practice** everywhere it is named.
- **Pass 85** — `.ghost-btn:disabled` got a real visual treatment.
- **Pass 87** — `ReassessSequencePanel`: revival reassessment left Piece Map.
- **Pass 88** — Revival folded into Daily Practice (no tab of its own).
- **Pass 89** — difficulty-first introduction order (`sortPracticeChunksForIntroduction`).
- **Pass 90** — unified workload smoothing (`smoothOverloadedDays`); read-only historical
  cards. [`Algorithms.md`](docs/Algorithms.md#historical-cards-on-daily-practice)
- **Pass 91** — focus spots, experimental v1. [`Algorithms.md`](docs/Algorithms.md#focus-spots-v1)
- **Pass 92** — shared `classifyDayEmptyState` on every day-list surface.
- **Pass 93** — Settings split into a landing page and an edit page; `mergeEditedPiece`.
- **Pass 94** — five small UI fixes (shared button-width rule, Exit interleaved, and more).
- **Pass 96** — Piece Map's chunk detail links focus spots into Daily Practice (display
  and navigation only: spots are still added, resolved and deleted only from Daily
  Practice or the Wizard).
- **Pass 97** — the "Split a chunk" panel. [`Algorithms.md`](docs/Algorithms.md#splitting-a-chunk-pass-97)
- **Pass 101** — the Technique page (daily scales and arpeggios): `TechniqueTab.jsx`, in
  `NAV_BASE`.
- **Pass 102** — the shared `TechniquePanel` on Master Agenda and Daily Practice (when it
  shows and the Status wording are `techniqueTodaySummary` / `agendaStatusLabel`,
  `lib/technique.js`).
- **Pass 103** — piece keys (`homeKey`, `otherKeys`) tag matching scales.
- **Pass 104** — backups carry the technique library. (Pass 80, redone after this:
  no em dashes in app copy.)
- **Pass 109** — optional account sign-in (Supabase).
- **Pass 110** — "Back up this device": a first backup, checked by reading it back.
- **Pass 111** — every later change goes up by itself.
- **Pass 112** — restore, "Get changes" and Review.
- **Pass 113** — change password; sign out of all devices.
- **Pass 114** — the live site connected to accounts (2026-10-10).
- **Pass 115** — "same" and "changed" made trustworthy (`sent` fingerprints).
- **Pass 116** — the app notices, quietly, that another device changed something.
- **Pass 117** — the merge-by-part engine for a piece.
- **Pass 118** — the merge-by-part engine for the technique library.
- **Pass 119** — tabs of one browser stay in step; only one does the account work.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#several-tabs-of-one-browser-pass-119)
- **Pass 120** — changes from other devices arrive by themselves, behind a switch that is
  off by default; the check runs every minute.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#changes-from-your-other-devices-arrive-by-themselves-pass-120)
- **Pass 121** — a piece held with recorded conflicts asks one plain question per conflicting
  part in Review (this device's, the other device's; at the time also "both devices' sessions",
  with a first screen for many practice records at once, both deleted 2026-10-31 after Pass 126
  made the engine combine practice) and a summary (including what would be removed) before
  anything is applied; the account is read again at the last step; "Decide later" changes nothing.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#settling-a-held-piece-one-question-at-a-time-pass-121)
- **Pass 122** — a piece deleted on one device is deleted everywhere (the owner's 2026-10-23
  rule; the practice goes with it), with a 30-day "Recently deleted" and a "Keep it" button; with
  the automatic switch on a deletion from the last 30 days removes the piece by itself, otherwise
  it is listed; a deletion is no longer held up by practice elsewhere; a combine's duplicate
  carries a `mergedInto` note. Deletions only: the rest of its card is Pass 122b.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#a-piece-deleted-on-one-device-is-deleted-everywhere-with-a-way-back-pass-122)
- **Pass 122b** — what the person leaves unticked in Get changes or Restore is remembered (a new
  piece is left off, "same piece, other copy" means different pieces), with one "Ask me again about
  what I said no to" button; a name match with no composer is "maybe the same piece" and starts
  unticked; piece order follows the person between devices with no question (when both reordered,
  the most recent reorder wins as a whole list, by a dated note every drag leaves); a piece held by
  a refused upload gets Review's plain questions.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#what-the-person-said-no-to-is-remembered-and-order-follows-them-pass-122b)
- **Pass 123** — the app opens with no connection after one visit with one: a small hand-written
  service worker, `public/sw.js` (page network first, `/assets/` files cache first, everything else
  left to the browser), registered by `src/main.jsx` in built versions only; the Account line says
  "Working offline" when the browser reports no connection and an attempt has failed; the worker can
  be turned off everywhere by swapping the file (`DEPLOYMENT.md`).
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#opening-the-app-with-no-connection-pass-123)
- **Pass 125** — the sidebar's piece list scrolls by itself while a piece is dragged near its top or
  bottom edge, so a piece can be moved to any row in one drag (it shows about seven rows and could
  only be dragged to rows already in view). `lib/dragScroll.js`; what a drop does is unchanged.
  [`Decisions.md`](docs/Decisions.md#ux)
- **Pass 126** — the most recent change wins for single-value settings (the owner's approved list): a
  dated note on each setting when it changes (`piece.settingTimes`, technique `partTimes`), the later
  change settles a setting both devices changed, a chunk's practice record both changed is combined,
  a tie and every collection or whole shape is still asked; one quiet line in the Account panel says what
  was kept and from which device. Built 2026-10-29, **merged 2026-10-31 (PR #83, merge commit `0a9d1a7`)**
  together with three follow-ups from her phone check: the reconnect-hold fix (no fresh look, no upload),
  the "Reschedule all" stamp, and the deletion of Review's old practice screens.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#the-most-recent-change-wins-pass-126)
- **Pass 128** — the app has its own address, `measureone.app` (2026-11-01: bought through Vercel, the
  production Site URL, `www` forwarding); the three vercel.app addresses show one quiet, dismissible
  "moved" note (`lib/address.js`, `App.jsx`). Phase 3's first pass with code; **merged 2026-11-01 (PR
  #86, merge commit `c4af6bf`), live as `index-IY8CdtWw.js`**; the rest of Phase 3 is designed
  (Pass 127), not built. [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#phase-3-other-peoples-accounts-designed-not-built)
- **Pass 129** — sign-in emails go out through Resend from `hello@measureone.app` on both Supabase
  projects, in MeasureOne's own wording (five templates, recorded in `supabase/templates/`; the
  dashboards hold the live copy), `hello@measureone.app` forwards to the owner's inbox (ImprovMX), and
  email links last 24 hours on production. No app code. Built 2026-11-05 to 2026-11-06; **merged
  2026-11-06 (PR #88, merge commit `87065bc`)**; the app file stayed `index-IY8CdtWw.js` on all four addresses.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#email-service-pass-129)
- **Pass 130** — change email and delete my account, in the app: two windows and buttons (Account panel
  and welcome screen), the handling of the two links a two-address email change sends, and migration
  `0003_delete_my_account.sql` (a database function that deletes only the caller's own account; the
  password is checked by the app, not the database). The security script gained a seventh group (43
  checks; it deletes its throwaway account A) and its first committed tests, and `lib/backend.js` its
  first (`test/backend.test.mjs`). Built 2026-11-06 on the owner's three answers; **merged 2026-11-06 (PR #90,
  merge commit `ab7916f`), live as `index-BQl7BE2O.js`**, after her trials on the test project's preview and
  migration 0003 plus the security script (43 of 43) on both projects. The Danger zone (a red Settings panel with
  Delete this piece and Delete my account) was added the same day at her request.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#change-email-and-delete-my-account-pass-130)
- **Pass 131** — other people's data: the daily database copy moves to a new private repository
  (`measureone-backups-v2`) where each copy is an artifact GitHub deletes after 30 days (nothing personal in git
  history); the backup's "rows went down" alarm now understands Delete my account (noted, not an emergency); a daily
  keep-awake request for the Free plan; a monthly restore reminder issue; `tools/swap-ids.mjs` for an exact rebuild; the
  restore drill rehearsed on the real latest backup in a scratch database (then tried by the owner in the test project, 2026-11-07, revisions kept); Free
  plan kept through invitations. No app code. Built 2026-11-06 and verified with the owner 2026-11-07; **merged 2026-11-07 (PR 92, merge commit `77ce143`)**; the old
  backups repository was deleted by the owner on 2026-11-10, after the new one's third green scheduled backup.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#other-peoples-data-backups-that-expire-pass-131)
- **Pass 132** — alarms: a "Report a problem" email link (a plain `mailto:` to hello@measureone.app, on the welcome screen
  and as a Settings panel, with only the address and browser name added to the note; no piece data, no error-reporting
  service), and, as the owner's steps outside the app, an outside uptime check (UptimeRobot, two keyword monitors: the app's front page
  and the account service's health address) and a read-back of Supabase's usage emails. Built 2026-11-07, **merged 2026-11-08 (PR #94, merge commit `a9835db`), live as `index-CYcwBRHX.js` on all four addresses**; she set up
  the monitors and saw their alert emails reach her inbox, Supabase's billing "Email Recipient" is her sign-in address, and the link opened the mail app on her computer and her phone and her report arrived (all reported 2026-11-08). [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#alarms-pass-132)
- **Pass 133** — a privacy policy and terms: two plain static pages (`public/privacy.html`, `public/terms.html`, short addresses through
  a new `vercel.json`), written in the first person for one named individual (no "LLC": none exists), every sentence traced in a table in the
  docs; links in the sign-in window (with "Report a problem"), the Account panel and the welcome screen, a footer line in all five email
  templates (the live text is pasted by the owner), one sentence in the Choose a password window (invitation and reset), the delete window's
  backup sentence made exact ("about 30 days"), and the copy-style test extended to the two pages. Built 2026-11-08, **merged 2026-11-09 (PR #96, merge commit `94e93c4`), live as `index-CJNfVn4Z.js`**; the old
  backups repository was deleted 2026-11-10, and pasting the email footers is still the owner's.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#privacy-policy-and-terms-pass-133)
- **Pass 134** — inviting people, the first Phase 3 go-live: a 14-row checklist read from the real things, the SQL counts, the inviting routine
  (`DEPLOYMENT.md`) and a dated step log; no app code. Prepared 2026-11-11 on the owner's five answers (Pass 124 not built; the promise to email
  account holders kept by hand with Bcc; the note given in chat; dates recorded without names; groups of 3 to 5 a week apart). **Nothing sent
  and no one invited until she says "go"**; the first invitation, the quiet week and the groups are dated in the step log as they happen.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#inviting-people-pass-134)
- **Pass 135** — open sign-up, the second Phase 3 go-live: a "Create an account" form in the sign-in window (email, password twice, "I'm 13
  or older", "I agree to the Terms and the Privacy Policy") that always answers "Check your email to confirm your account."; a bot check
  (Cloudflare Turnstile) on sign-up, sign-in, forgot password and the delete-account password check, because Supabase's bot check is for the
  whole project; the confirmation link arrives signed in with a short welcome; the form shows only while the service accepts sign-ups,
  requires the confirmation email and the build has the site key; Change email no longer says an address is taken; the security script's
  check 36 is "a sign-up without a valid bot-check token is refused", with `--dummy-token` and a no-account `--bot-check`; the privacy and
  terms pages name it all. Built 2026-11-12 on the owner's eight answers; **merged 2026-11-13 (PR #100, merge commit `affeaec`); switched on in production 2026-11-14 by the owner, step by step**.
  [`Accounts-and-Backend.md`](docs/Accounts-and-Backend.md#open-sign-up-pass-135)
- **Pass 136** — the review model overhaul written into the docs as design only ("Review model v2", decided 2026-11-16, **not built: nothing in
  `src/` reads it**): a pass table by difficulty and plan length, review windows as a share of the plan, transitions and combos as forms a chunk's
  review takes, early whole-piece run-throughs, and a switch so a piece in progress keeps today's model. The rules are in
  [`Algorithms.md`](docs/Algorithms.md#review-model-v2-planned); the reasons, the 48-scenario simulation and four open questions are in
  [`Decisions.md`](docs/Decisions.md#review-model-overhaul-decided-2026-11-16). Passes 137 to 144 build it, in order. Docs only.
- **Pass 137** — time on cards: a practice card says "planned about N min" beside its timer and, once logged, "N min planned, M min spent" (one
  price, `plannedMinutesFor` in `lib/plannedMinutes.js`, the same conversion the schedule and the due-reviews list use, pinned by a test; none for a
  section run-through, which has no price today); the whole-piece run-through and a technique task each got a wall-clock timer, whose seconds are
  saved (`durationSeconds` beside `stopCount`; `seconds` on the day's task, part of its merge part, cleared by undo). Display only: no schedule
  reads them. [`Algorithms.md`](docs/Algorithms.md#time-on-a-practice-card-pass-137)
- **Pass 138** — the review plan switch and the first card changes: `piece.reviewModel` (null is today's
  plan, 2 the overhaul) with Settings' "Update this piece's review plan" button and its way back, a real
  next-day touch on the new plan (Difficult chunks and any chunk whose learning session was not a Full pass;
  it sits the day after the chunk was learned, stays once logged, and drops quietly if skipped), "Need N clean
  reps in a row" on every card, and a one-time timer alert at the card's planned time, never sooner than 5 minutes
  (`timerAlertMinutes`: 30 minutes for a Difficult 4-measure chunk, 10 for a Workable one) with an "Add a focus spot" button. Built 2026-11-16 (PR #106). [`Algorithms.md`](docs/Algorithms.md#review-model-v2-planned),
  [`Decisions.md`](docs/Decisions.md#review-model-pass-138-build-2026-11-16)
- **Pass 139** — the ladder engine for the new review plan: a pass table by difficulty and plan length (1, 2, 3 up to 30 days; 2, 3, 3 to 60;
  3, 4, 4 to 90; 3, 4, 5 beyond and for minutes plans; `PASS_TABLE_ROWS`, `lib/ladder.js`), a Full pass at 85% or more of target tempo
  counting as two (Stabilizing and Settling only), a chunk moving up only on its own turn (never on its first session, and only on or after
  the day its next review is due; the next-day touch counts one pass), `addHalfPass` (Pass 141 calls it), and a per-piece override (`ladderConfig.overrides`, shown in
  Settings as a table with "set by you" and "Reset to automatic"). Base practice chunks of a piece on `reviewModel` 2 only; a piece on today's
  plan is checked byte-for-byte unchanged. Built 2026-11-17, **merged 2026-11-17 (PR #107, merge commit `4082e91`)**. [`Algorithms.md`](docs/Algorithms.md#review-model-v2-planned),
  [`Decisions.md`](docs/Decisions.md#review-model-pass-139-build-2026-11-17)
- **Pass 140** — review windows and placement for the new review plan: a review is "ready" from its earliest day (`nextDueDate`) and "due" from its latest
  (`dueByDate`, a new per-chunk field, absent when there is no window), the windows are shares of the plan's length (Stabilizing 2 to 5 days up to 3 to 7,
  Settling 3 to 8 up to 4 to 12, Holding from a first gap of 7 to 10 days growing 30% a visit to 30 days), `computeTimeline` puts each on the lightest day inside
  its window from today on (a near tie goes to the earlier day), a third of each day is protected for new material and chunks not yet at their third review, a
  review the day keeps deferring may slip up to two gaps, and reviews are ordered worst first; the due list says "available" or "due", the card says "Ready to
  review" with the latest day in a tooltip. **Measured on the real code, 48 plans: variation of the daily load 0.41 against 0.47 for today's rules, chunks in
  Holding at the end 98% against 51% (with joins still tasks; 90% once Pass 141 made them returns).** Built 2026-11-19, **merged 2026-11-20 (PR #108, merge commit `8353643`)**. [`Algorithms.md`](docs/Algorithms.md#review-model-v2-planned),
  [`Decisions.md`](docs/Decisions.md#review-model-pass-140-build-2026-11-19)
- **Pass 141** — transitions and combos become review forms on the new review plan: they stop being tasks (no introduction day, no schedule, no
  progress key; what they hold is kept as history), and a base chunk's return takes a form in rotation (the chunk, a join with a neighbour, a combo
  for a Difficult chunk; the rotation moves only with Full passes and a return that was not a Full pass is repeated as the chunk). Credit follows how
  much of a chunk was played (the owner's picks, 2026-11-21): a join is half a pass for each of its two chunks and never a chunk's own turn; a combo
  is the chunk's own turn plus half a pass for each neighbour. `lib/reviewForms.js`; sessions carry `form`, `partnerIds`, `partnerCredits`; a card says
  "Today's review is a join: play mm. 23 to 26"; Piece Map says what the next review is. Re-measured on the real code: even load 0.385 (today's 0.466),
  Holding 0.90 on average and 0.72 in the worst of 48 plans, hours 0.44 of today's. Built 2026-11-21, **merged 2026-11-21 (PR #109, merge commit `de4661e`)**.
  [`Algorithms.md`](docs/Algorithms.md#review-model-v2-planned),
  [`Decisions.md`](docs/Decisions.md#review-model-pass-141-build-2026-11-21)
- **Pass 142** — early whole-piece run-throughs for a piece on the new review plan, practice and not reviews (the owner took the credit out, 2026-11-22): one every 3
  practice days from the day after the last chunk is introduced (`runThroughMinutes` on a learning day, never owed), the final day's run-through priced instead of billing
  the daily budget, an optional "Typical run time at target tempo" piece field (`typicalRunSeconds`, in the wizard and Settings, settled by the most recent change), a price
  (median of two or more timed run-throughs, else the field scaled by tempo, else a guess of 8 minutes per 100 measures), and an optional "How did that feel?" number from 1 to 10
  with the previous run-through's number beside it (read by nothing). **Measured: about 2.5 minutes per practice day, 6% to 23% of a plan's time by plan length (of the plan as first drawn; 1.6% to 3.3% of the time a learner really spends, Pass 144).** Built 2026-11-22,
  **merged 2026-11-22 (PR #110, merge commit `b4bfd30`)**. [`Algorithms.md`](docs/Algorithms.md#review-model-v2-planned), [`Decisions.md`](docs/Decisions.md#review-model-pass-142-build-2026-11-22)
- **Pass 143** — the day count of a plan set by minutes per day, for a piece on the new review plan: the plan is played forward with a simulated learner (`lib/minutesPlan.js`, through the
  real timeline, ladder and due list) and the shortest length whose average practice day, until every chunk is learned, fits the minutes per day is used; capped at six months (183 days, the
  owner's limit) with a plain alert in Settings. **Measured, against the card's assumption: the earlier rule was too SHORT, not too long** (the same length at 30 and 60 minutes a day, a plan
  far over its budget), so lengths are now longer (100 measures at 30 minutes a day did not fit in six months; with the 10% leeway she added on 2026-12-01 it fits at 182 days), and **the second half of a minutes plan is not light** (1.05 to 1.20 times the
  first). The lengths follow the schedule's price only: Pass 145 (display only) did not lower them, the review price pass (2026-12-17) did. A piece on today's plan is unchanged (44, 75 and 152 days, recorded). Built 2026-11-22,
  **merged 2026-11-23 (PR #111, merge commit `c48f358`)**. [`Algorithms.md`](docs/Algorithms.md#minutes-plans-on-review-model-2-pass-143), [`Decisions.md`](docs/Decisions.md#review-model-pass-143-build-2026-11-22)
- **Pass 144** — the overhaul checked as one thing, no new rule: the 48-plan grid re-run on the real code with joins and run-throughs in (evenness 0.374 against today's 0.466; Holding 0.908
  against 0.511, worst plan 0.733; **below today's on Holding for every 75-day plan, 0.82 against 0.92, because of the join rule; on 2026-12-03 she chose her own version (a chunk left with half a pass gets the join on its other side soon, measured 0.98 in Holding at about 5% more practice time), to be built in its own pass after this one**), a committed test of an
  18-plan recorded subset and of ONE piece taken through every step (`test/review-model-whole.test.mjs`), the screens' wording that still described the old rules (Settings' Review plan panel; the ladder
  editor's six boxes that do nothing on the updated plan, hidden for such a piece on her word 2026-12-01), and the account Review's words for the switch. **New pieces stay on the earlier plan (her word, 2026-11-23):**
  flipping it is one line in `Wizard.jsx`, and hers to say after she has used the updated plan on a real piece. Corrected: Pass 142's run-through cost was a share of the plan as first drawn (1.6% to 3.3% of
  real time). 2,166 tests, 13 deliberate breakages, all caught in the end (two slipped past the new file at first, both holes in the new test and both closed: a join moving its chunk up, found by Quincy's review, and a merge dropping a window). Built 2026-11-23 (the 10% leeway for minutes plans and the hidden ladder boxes, her word 2026-12-01, on the same branch), **merged 2026-12-04 (PR #112, merge commit `662b98b`), live as `index-Dak8jgat.js` on all four addresses**. [`Decisions.md`](docs/Decisions.md#review-model-pass-144-build-2026-11-23)
- **Pass 150** — the days-mode figure under "Learn it by" tells the truth: it read "At least N/day needed" and priced only the first time each chunk is learned (0.67 of the updated plan's real load, 0.31 of today's plan's), and now reads "At least N/day on average", the average practice day of Pass 143's simulated learner played to the plan's date on the piece's own review plan (`averagePracticeDay`, `lib/minutesPlan.js`; also in the over-2-hours note and the Settings summary). **Display only, both plans (her four picks, 2026-12-03):** the SAVED `minutesPerDay` keeps the earlier rule (`minutesPerDayForDaysPlan`, `lib/scheduling.js`, pinned value for value) because the reschedule check, the revival plan and today's plan's final run-through day read it; a test fails if the new figure is written there. 100 measures in 45 days: 50 before, 70 on the updated plan, 155 on today's. Built 2026-12-04, not yet merged. [`Algorithms.md`](docs/Algorithms.md#what-a-plan-set-by-a-date-asks-a-day-pass-150), [`Decisions.md`](docs/Decisions.md#review-model-pass-150-build-2026-12-04)
- **Pass 145** — your own pace: a card says "your pace: about N min" beside "planned about N min" once there is enough timed history (a chunk's rate learned from the minutes up to its first Full pass, blended with the planned rate by how many chunks of its difficulty have been timed; a review's time as a share of the learning time, starting at 0.7 and learning from her own returns; one attempt capped at 3 times a typical one; two logs of one chunk in a day averaged when they ended in two passes and added when they were one pass), a "Your pace" panel on Progress, and a "Practice cards" panel on the first Settings page with two switches kept on this device only: the timer reminder (all pieces, on by default; a section run-through never has one) and "Show technique on Daily Practice". **Display only:** `lib/pace.js` is imported by no schedule, ladder or merge file (a test fails if it is), nothing it computes is stored, and Interleaved attempts are left out of what it learns (`interleaved: true` on a session InterleavePanel logs). Lowering the PLANNED review price was its own pass, built after it (the review price pass, below). Built 2026-12-06 from main `d749da4` (her words: "Yes, build it"), merged 2026-12-17 (PR #115, `faf7251`). [`Algorithms.md`](docs/Algorithms.md#your-own-pace-pass-145), [`Decisions.md`](docs/Decisions.md#your-own-pace-pass-145-build-2026-12-06)
- **The review price pass** (unnumbered, built 2026-12-17 after Pass 145) — on review model 2 a review is PLANNED at 0.7 of the price of learning the chunk (`REVIEW_PRICE_SHARE`, hand-picked, her number of 2026-12-05; a return in its form and the next-day touch), read only through `reviewPriceShare(piece)` (exactly 1 on today's plan, so those pieces are unchanged) by the five readers of a review's price: the timeline, the due list, the minutes plan's simulated learner, the test helper and the practice card (planned time and timer reminder, through a `priceShare` prop that only the two live review callers pass; a revival card is also role "review" and stays at full price). **Measured: the updated plan's average practice day x0.75, busiest day x0.70, evenness 0.365 to 0.323, Holding 0.943 to 0.945; minutes-per-day plans mostly shorter (100 balanced at 30 min a day 182 to 111 days, 200 at 45 now fits), one a day or two longer (jitter); a date plan asks less a day (100 in 45 days 70 to 55).** **A minutes piece already in progress on the updated plan re-flows (its length changes on the next load, so days practised as planned can read "behind" until a Reschedule: logged open, owner the join pass).** Pass 145's pace share is a different number and is not stacked on this. 2,259 tests (17 new in `test/review-price.test.mjs`), 21 deliberate breakages (19 caught, two by design not), the seeded simulations wider. Built 2026-12-17 on branch `claude/review-price-07`; not pushed, no PR until she asks. [`Algorithms.md`](docs/Algorithms.md#a-reviews-price-on-the-updated-plan-the-review-price-pass), [`Decisions.md`](docs/Decisions.md#review-model-review-price-pass-build-2026-12-17)
- **Pass 151** — today's plan stays put: after practice is logged, a new rating or setting applies from tomorrow and today and past days keep their
  tasks and times (`keptPlan`); a behind piece shows one banner (with days since practice, Reschedule and Pause), and a reschedule or new target date
  clears the no-practice reminder; a one-line warning beside difficulty, chunk size, measure count, start date and Split a chunk says when the plan moves. Built 2026-12-28, not yet merged. [`Algorithms.md`](docs/Algorithms.md#what-stays-put-when-a-setting-changes-pass-151),
  [`Decisions.md`](docs/Decisions.md#today-stays-put-one-banner-pass-151-2026-12-28)
