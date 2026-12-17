# Architecture

> **Purpose:** How the codebase is organized today — where a given
> concept's code actually lives.
> **Audience:** Human developers and future Claude Code sessions who need to
> find or place code, not just understand product behavior.
> **Scope:** Tech stack, file/component layout, state management conventions,
> and design tokens. Data shapes live in [Data-Model.md](Data-Model.md);
> computations live in [Algorithms.md](Algorithms.md). For day-to-day coding
> conventions and gotchas, see `CLAUDE.md` at the repo root — this doc is the
> reference, `CLAUDE.md` is the fast-orientation version.
> **Related:** [Data-Model.md](Data-Model.md) · [Algorithms.md](Algorithms.md) ·
> `../CLAUDE.md`
> **Update when:** A file is added, moved, or renamed — this doc should
> always match the real file tree, not describe a plan for it.

## Tech stack

- React 18 (function components + hooks only, no class components)
- `lucide-react` for icons
- No CSS framework — a single hand-written CSS string (`const CSS = \`...\``)
  injected via a `<style>` tag inside the root component. All colors go
  through CSS custom properties defined on `.measureone-app` (see
  "Design tokens" below). There is no Tailwind and no CSS modules.
- No backend of our own. All persistence is client-side `localStorage`,
  and that copy stays the working copy. **On sites connected to an account
  service (Supabase: preview sites, local development and, since Pass 114, the
  live site) a person can optionally sign in, and the app then also keeps a
  copy of every piece and the technique library in their account**: sign-in
  (Pass 109), a checked first backup (Pass 110), every later change sent by
  itself (Pass 111), restore and "Get changes" (Pass 112), change password
  and sign out of all devices (Pass 113), and a quiet notice when another
  device changed something (Pass 116). **Changes from other devices arrive by
  themselves only behind a per-device switch that is off by default** (Pass 120,
  using the engines that merge two devices' copies part by part, Passes 117
  and 118); otherwise "Get changes" brings them in. A piece deleted on one
  device is deleted everywhere, with a 30-day way back (Pass 122). Signed out,
  or with no connection settings, the app is exactly the `localStorage`-only
  app and makes no account request. Since Pass 123 a small service worker
  (`public/sw.js`) lets built versions open with no connection, signed in or
  not. See [Accounts-and-Backend.md](Accounts-and-Backend.md).
- No React Router — navigation is a simple `activeTab` string in state,
  switched via a sidebar.

Running locally: `npm install && npm run dev` (Vite, default port 5173).
`npm run build` produces a static `dist/` — no server-side requirements,
deployable to any static host.

## File structure (current)

```
MeasureOne.jsx/
├── CLAUDE.md
├── docs/                       # this directory
├── scripts/                    # not part of the app (nothing in src/ imports it):
│                               # check-rls.mjs (Pass 114), the security checks run
│                               # against a Supabase project with two throwaway
│                               # accounts
├── supabase/migrations/        # 0001 tables and security rules, 0002 revision rule,
│                               # 0003 delete-my-account function (Pass 108/110/130):
│                               # run by hand in a project's SQL Editor; the app
│                               # can't run them
├── index.html
├── package.json
├── vite.config.js
├── public/sw.js                # Pass 123: the offline worker (a service worker). Copied
│                               # into the build UNTOUCHED (Vite never rewrites files in
│                               # public/), so it is plain ES5; registered by src/main.jsx
│                               # in built versions only. Saves the page and /assets/ for
│                               # opening with no connection; leaves everything else to the
│                               # browser. How to change it and how to turn it off:
│                               # DEPLOYMENT.md, "The offline worker, and turning it off".
├── public/privacy.html,        # Pass 133: the privacy policy and the terms of use, plain static
│   public/terms.html           # pages (no scripts, no outside requests), copied into the build
│                               # untouched like sw.js. Every sentence is traced in a table in
│                               # Accounts-and-Backend.md; test/copy-style.test.mjs reads both
│                               # whole and fails on an em dash.
├── vercel.json                 # Pass 133: two rewrites, /privacy to /privacy.html and /terms to
│                               # /terms.html; the repository's only Vercel config (DEPLOYMENT.md)
├── test/                       # `npm test` — node:test, run against the
│                               # real lib/ modules via a small loader hook
│                               # (extensionless-loader.mjs) that lets Node
│                               # resolve lib/'s extensionless imports.
│                               # LIB-LEVEL ONLY: there is no harness for
│                               # rendering components, so nothing under
│                               # components/ is covered. Logic that needs
│                               # protecting belongs in lib/ — that's why
│                               # lib/history.js exists (Pass 20). One
│                               # exception: browser-compat.test.mjs (Pass
│                               # 101) scans all of src/ for syntax the
│                               # Safari 14 build target can't parse (and,
│                               # since Pass 123, public/ too).
└── src/
    ├── main.jsx                 # ReactDOM entry point, just mounts <App />; in
    │                            # built versions also registers public/sw.js
    │                            # (Pass 123) once the page has loaded
    ├── App.jsx                  # state + layout only — ~4,400 lines; renders
    │                            # the sidebar and whichever tab is active,
    │                            # owns updatePiece and every handler passed
    │                            # down as props. The CSS string also still
    │                            # lives here (see "Design tokens" below).
    ├── lib/                      # pure functions — chunking, scheduling,
    │   │                         # confidence, revival, storage, shared
    │   │                         # constants/utils. No JSX, no React state.
    │   ├── utils.js               # clamp, formatting, resize helpers
    │   ├── constants.js            # EFFORT_TO_MIN, DIFFICULTY_META, etc. —
    │   │                           # single source of truth, see Research.md
    │   ├── chunking.js              # generatePracticeChunks and friends; since
    │   │                            # Pass 97 also chunk splitting (splitPracticeChunk,
    │   │                            # split-point validity, Piece Map pair grouping)
    │   ├── scheduling.js             # computeTimeline and friends
    │   ├── confidence.js              # computeConfidence and friends; also
    │   │                               # getSuggestedStartingBPM — the
    │   │                               # system-recommended (guidance-only)
    │   │                               # starting tempo, one of three
    │   │                               # distinct tempo concepts, see
    │   │                               # Algorithms.md#starting-suggested-and-demonstrated-tempo
    │   ├── revival.js                  # computeRevivalPlan, computeComboEscalations,
    │   │                                # and computeRevivalTriggers (Pass 7's three
    │   │                                # independent auto-trigger conditions, read by
    │   │                                # OverviewTab — see Repertoire-Lifecycle.md#revival-auto-triggers).
    │   │                                # Also isInRevival(piece) — the single source of
    │   │                                # truth for "is this piece in revival", reading
    │   │                                # revival.active. EVERY boolean revival gate in
    │   │                                # the app routes through it (App.jsx, OverviewTab,
    │   │                                # TodayTab, MasterAgendaTab, computeDueReviews,
    │   │                                # storage.js's mergeImportedPiece); the rule used
    │   │                                # to be written twice against two different
    │   │                                # fields — see Decisions.md#revival
    │   ├── ladder.js                     # computeLadderAdvance — spaced-repetition
    │   │                                  # maintenance stage math; called from
    │   │                                  # App.jsx's handleLogSession on every
    │   │                                  # logged session. Also applyRunThroughFlag
    │   │                                  # (Pass 6's rough/lost demote-and-pin,
    │   │                                  # called from handleSetFlag), STAGES
    │   │                                  # (exported for confidence.js's reuse),
    │   │                                  # and computeDemonstratedTempoBaseline
    │   │                                  # (Pass 10-adjacent: 3+ clean reps at a
    │   │                                  # bpm above the current baseline
    │   │                                  # overrides it outright — the third of
    │   │                                  # the three tempo concepts, see
    │   │                                  # Algorithms.md#starting-suggested-and-demonstrated-tempo).
    │   │                                  # needsRelearning (Pass 11) is a persisted,
    │   │                                  # sticky flag threaded through
    │   │                                  # chunkLadderState on every call, not just a
    │   │                                  # per-call return value — see
    │   │                                  # Repertoire-Lifecycle.md#the-short-structured-re-learning-pass-built.
    │   │                                  # Pass 26 follow-up: a real fail resets
    │   │                                  # practiceBPM to the recorded per-stage entry
    │   │                                  # tempo (stabilizingEntryBPM/settlingEntryBPM/
    │   │                                  # holdingEntryBPM, also threaded through
    │   │                                  # chunkLadderState) for whichever stage it
    │   │                                  # demotes into, instead of a flat step — see
    │   │                                  # Decisions.md#spaced-repetition--maintenance
    │   ├── maintenance.js                 # computeDueReviews — the live "what's
    │   │                                  # due" query (Pass 8). Reads each chunk's
    │   │                                  # nextDueDate against a real calendar date,
    │   │                                  # entirely independent of computeTimeline /
    │   │                                  # timeline.days[], so it still answers for a
    │   │                                  # piece that has run past its plan. Skips a
    │   │                                  # chunk outright if needsRelearning is set
    │   │                                  # (Pass 11), regardless of nextDueDate. Called
    │   │                                  # by both MasterAgendaTab and TodayTab
    │   │                                  # (plus totalDueMinutes, the shared
    │   │                                  # effort→minutes total for a due list).
    │   │                                  # Also computeDueOnDate (a later session) —
    │   │                                  # the narrower "what's newly due on this
    │   │                                  # exact date" sibling (exact match, not
    │   │                                  # accumulating like computeDueReviews),
    │   │                                  # powering WeekView.jsx's forward-looking
    │   │                                  # maintenance-mode week
    │   ├── history.js                    # computePracticeHistory (Pass 20) —
    │   │                                  # turns persisted progress keys back
    │   │                                  # into readable day-by-day labels for
    │   │                                  # ProgressTab's "Recent practice
    │   │                                  # history". Lives in lib/ because it
    │   │                                  # absorbs a real mismatch, not just
    │   │                                  # formatting: piece.progress is
    │   │                                  # PERSISTED and keyed by chunk id,
    │   │                                  # while the chunk set is RE-DERIVED
    │   │                                  # every render, so the two can
    │   │                                  # disagree — see
    │   │                                  # Algorithms.md#practice-history-labels
    │   │                                  # — since Pass 90, also
    │   │                                  # findHistoricalItemsForDay/
    │   │                                  # findNextOccurrenceDay, for
    │   │                                  # DayChecklist's "what actually
    │   │                                  # happened here" cards — see
    │   │                                  # Algorithms.md#historical-cards-on-daily-practice
    │   ├── works.js                      # multi-movement grouping helpers
    │   ├── pieceEdit.js                  # mergeEditedPiece — what Save takes from the edit
    │   │                                  # form's draft vs. keeps from the live piece
    │   ├── dragScroll.js                 # Pass 125: the sidebar's piece list scrolls by
    │   │                                  # itself while a piece is dragged near its top or
    │   │                                  # bottom edge (dragScrollStep, createDragAutoScroller).
    │   │                                  # Pure arithmetic and a small timer loop; App.jsx
    │   │                                  # connects it to the list's drag events
    │   ├── coldStart.js                   # Pass 56 — coldStartGateMet,
    │   │                                  # coldStartDueThreshold (live
    │   │                                  # derivation, no persisted
    │   │                                  # "already shown" flag),
    │   │                                  # applyColdStartLog/Unlog. See
    │   │                                  # Algorithms.md#cold-start-check
    │   ├── technique.js                   # Pass 99 — Technique practice engine
    │   │                                  # (scales/arpeggios): day list, walk,
    │   │                                  # pace, methods. Pure, no clock — see
    │   │                                  # Algorithms.md#technique-practice-engine-pass-99
    │   ├── storage.js                     # localStorage load/save/export/import;
    │   │                                  # also the app-level technique key (Pass 100)
    │   ├── backend.js                     # Pass 108/109: the ONLY file that touches
    │   │                                  # the Supabase library, and never through a
    │   │                                  # top-level import: loadBackend() fetches the
    │   │                                  # ~59 KB library on demand (Accounts-and-
    │   │                                  # Backend.md, Design K). isBackendConfigured()
    │   │                                  # is false when the connection settings are
    │   │                                  # missing (tests, a fresh checkout, and the
    │   │                                  # live site before Pass 114). Also the wording
    │   │                                  # and helpers for sign-in errors, password
    │   │                                  # change and "sign out of all devices" (Pass 113)
    │   ├── accountSync.js                 # Pass 110-116: copying this device to the
    │   │                                  # account. No React; takes the client as an
    │   │                                  # argument so a test can fake it. The first
    │   │                                  # backup (adds only, checked by reading it
    │   │                                  # back), then what's waiting (computeWaiting),
    │   │                                  # uploading it "only if still at revision N",
    │   │                                  # refusals (judgeRefusal; since Pass 115 each
    │   │                                  # attempt first notes a `sent` fingerprint, so
    │   │                                  # a lost confirmation isn't read as a
    │   │                                  # conflict), retry timing and the status
    │   │                                  # wording. Pieces and the technique library
    │   │                                  # are fingerprinted and compared in the form
    │   │                                  # a reload would give them (canonicalPiece,
    │   │                                  # canonicalTechnique: defined in pieceMerge.js
    │   │                                  # and techniqueMerge.js, re-exported here).
    │   │                                  # Pass 112: restore and get changes
    │   │                                  # (fetchAccountCopy, planAccountMerge,
    │   │                                  # applyAccountMerge). Pass 116: noticing that
    │   │                                  # another device changed something (the light
    │   │                                  # read checkAccountChanges, the sorter
    │   │                                  # classifyAccountChanges, the throttle
    │   │                                  # createAccountChecker). The device record's
    │   │                                  # `parts` (Pass 117, 118) are written here too.
    │   │                                  # Passes 120 to 122b: the automatic update
    │   │                                  # (applyAccountMerge with `automatic`), Review's
    │   │                                  # questions (planSettle, buildSettleQuestions,
    │   │                                  # rereadSettleItem), deletions (Pass 122) and
    │   │                                  # the remembered answers (`declined`,
    │   │                                  # planDeclines, orderChoiceFor)
    │   ├── pieceMerge.js                  # Pass 117: the merge-by-part ENGINE for one
    │   │                                  # piece (planPieceMerge), plus fingerprint,
    │   │                                  # canonicalPiece and piecePartFingerprints.
    │   │                                  # Pure; never imports the account code (the
    │   │                                  # account code imports it). Called by
    │   │                                  # tabSync.js (Pass 119), the automatic update
    │   │                                  # (Pass 120) and Review's questions (Pass 121,
    │   │                                  # its `choices`). Pass 122b: also the piece
    │   │                                  # list's order (the dated note a drag leaves:
    │   │                                  # sortPiecesForSwitcher, planSwitcherMove,
    │   │                                  # compareSwitcherOrder) and the display parts
    │   │                                  # the engine settles itself (SOFT_PARTS).
    │   │                                  # Algorithms.md#merging-by-part-pass-117
    │   ├── settingTimes.js                # Pass 126: the dated note on a single-value
    │   │                                  # setting (RECENCY_FIELDS, stampChangedSettings,
    │   │                                  # compareRecency) and the technique library's
    │   │                                  # partTimes. Pure; the merge engines import it.
    │   ├── techniqueMerge.js              # Pass 118: the same for the technique
    │   │                                  # library (planTechniqueMerge), plus
    │   │                                  # canonicalTechnique and
    │   │                                  # techniquePartFingerprints. Used by the
    │   │                                  # automatic update (Pass 120), where a base is
    │   │                                  # recorded.
    │   │                                  # Algorithms.md#merging-the-technique-library-by-part-pass-118
    │   ├── tabSync.js                     # Pass 119: several tabs of one browser.
    │   │                                  # reconcileFromStorage (what a tab does about
    │   │                                  # what another tab wrote, built on the two merge
    │   │                                  # engines), the write-time guard, the busy
    │   │                                  # test (isPieceBusy, shared with Pass 120) and
    │   │                                  # the lease (createTabLease: one tab does the
    │   │                                  # account work). Pure; App.jsx schedules it.
    │   │                                  # Accounts-and-Backend.md#several-tabs-of-one-browser-pass-119
    │   ├── settleFlow.js                  # Pass 121: the walk through a held piece's questions
    │   │                                  # as plain data (startSettle, settleChoose,
    │   │                                  # settleNext, settleBack, settleView), which
    │   │                                  # SettleConflictModal draws. Pure.
    │   │                                  # Accounts-and-Backend.md#settling-a-held-piece-one-question-at-a-time-pass-121
    │   ├── recentlyDeleted.js             # Pass 122: the 30-day window (isRecentlyDeleted,
    │                                      # deletedCutoffIso), what a deletion on another
    │                                      # device means here (deletionsElsewhere,
    │                                      # deletedForPerson, recentlyDeletedList) and the
    │                                      # delete window's wording. Pure.
    │                                      # Accounts-and-Backend.md#a-piece-deleted-on-one-device-is-deleted-everywhere-with-a-way-back-pass-122
    │   └── reportProblem.js               # Pass 132: the "Report a problem" mailto link and its note (reportProblem,
    │                                      # reportBody). Reads only a host and a browser's name text. Pure.
    │                                      # Accounts-and-Backend.md#alarms-pass-132
    └── components/
        ├── NumberInput.jsx, MemoryAnchorField.jsx, Manuscript.jsx,
        │   ScheduleBanner.jsx, Sparkline.jsx,
        │   PartSwitcher.jsx                     # small standalone pieces
        ├── Wizard.jsx                            # create-only piece setup
        ├── RevivalEntryModal.jsx, DeletePieceModal.jsx
        ├── ExportPiecesModal.jsx, ImportPiecesModal.jsx,
        │   PieceCheckRow.jsx                       # per-piece export/import picker
        ├── SignInModal.jsx, ChoosePasswordModal.jsx  # Pass 109/113: sign in; choose or
        │                                              # change a password (App.jsx owns the state)
        ├── ChangeEmailModal.jsx, DeleteAccountModal.jsx  # Pass 130: change email (a link to both
        │                                              # addresses); delete my account (password again);
        │                                              # opened from Settings and the welcome screen
        ├── SkullCrossbones.jsx                    # Pass 130: the Danger zone's icon (lucide has no crossbones)
        ├── ReportProblemLink.jsx                  # Pass 132: the "Report a problem" link (welcome screen and Settings)
        ├── SettleConflictModal.jsx, RecentlyDeletedModal.jsx  # Pass 121/122: Review's one
        │                                              # question at a time (draws settleFlow's
        │                                              # settleView); the 30-day Recently deleted list
        ├── fields/                                # editors shared by
        │   │                                       # Wizard and SettingsTab
        │   └── BasicsFields.jsx, SectionsEditor.jsx, DifficultyEditor.jsx,
        │       RecurringEditor.jsx, ScheduleFields.jsx, BpmZonesEditor.jsx,
        │       RecordingsEditor.jsx, RecordingsList.jsx,
        │       DocumentsEditor.jsx, DocumentsList.jsx,
        │       LadderConfigEditor.jsx (Pass 17; used only by SettingsTab's
        │       edit page, in its "Maintenance ladder" panel, not by Wizard;
        │       Pass 139: also shows the pass table for a piece on review model 2)
        └── tabs/
            ├── OverviewTab.jsx, TimelineTab.jsx, PieceMapTab.jsx,
            │   ProgressTab.jsx, SettingsTab.jsx,
            │   MasterAgendaTab.jsx, AllPiecesTab.jsx (Pass 42)
            └── TodayTab.jsx                       # also renders revival's
                │                                  # reassessment + plan
                │                                  # while isInRevival() —
                │                                  # no separate tab/file
                │                                  # since Pass 88
                ├── today/  ChecklistItem.jsx, DayChecklist.jsx,
                │            FocusPanel.jsx, SectionRunThroughPanel.jsx,
                │            ReassessPanel.jsx, WeekView.jsx,
                │            InterleavePanel.jsx (Pass 29),
                │            ColdStartPanel.jsx (Pass 56),
                │            FocusSpotCard.jsx (Pass 91, experimental v1),
                │            SplitChunkPanel.jsx (Pass 97)
                ├── revival/  RandomStartPanel.jsx,
                │            ReassessSequencePanel.jsx (Pass 87)
                └── technique/  TechniquePanel.jsx, TechniqueTaskCard.jsx,
                             TechniqueLibrary.jsx, TechniqueMethods.jsx,
                             AddTechniqueItemForm.jsx, StarButton.jsx,
                             KeyText.jsx (♯/♭ in key names), format.js
                             (key list, labels) — Pass 101; TechniqueTab.jsx
                             sits beside the other tabs
```

This split (see "Module layout" below for the reasoning) replaced the
original single ~3,900-line `App.jsx` inherited from the app's origin as a
single-file Claude.ai artifact.

## Main UI components

| Component | Purpose |
|---|---|
| `NumberInput` | Every numeric field uses this instead of a raw `<input type="number">` — decouples displayed text from committed value (commits on blur/Enter) to avoid a controlled-input bug where clearing a field to retype gets fought by React re-rendering the old value mid-keystroke. Always use this for numeric fields. **Two optional props, both additive (Pass 53); a consumer that opts into neither behaves as before.** `onDraftChange(text)` fires on every keystroke with the raw, uncommitted text, for a signal that shouldn't wait for blur (for example, "has the user typed *something*"). `acceptPlaceholderOnTab` makes tabbing out of an empty field commit the shown placeholder as if it had been typed; it only fires when the placeholder parses as a number, so a format hint like "e.g. 10" is never committed. `ChecklistItem`'s reps/BPM fields use both and gate the Log button on the drafts (`hasRepsDraft && hasBpmDraft`), so it enables the moment you start typing; what gets logged still reads the committed values. `InterleavePanel`'s twin fields use `acceptPlaceholderOnTab` only and gate on the committed values, which is fine because Tab commits either way. The tab order there is still not literally reps, BPM, Log: see [Decisions.md](Decisions.md#open-questions). |
| `ManuscriptDoodle` / `ManuscriptStrip` | Decorative SVG staff/clef band and the colored horizontal strip of practice chunks shown on the dashboard and wizard review step. `ManuscriptStrip` uses a custom tooltip, not native `title`. |
| `BasicsFields`, `SectionsEditor`, `DifficultyEditor`, `RecurringEditor`, `ScheduleFields`, `BpmZonesEditor`, `RecordingsEditor`, `DocumentsEditor` | Shared field-editor components, used in both `Wizard` and Settings — see [Product-Principles.md](Product-Principles.md#shared-editors-not-divergent-flows). Add new piece-level fields to one of these rather than duplicating markup. Target tempo lives in `BasicsFields`, not `ScheduleFields`, despite being schedule-adjacent — see the Product-Principles entry for why (it and the other Wizard-first-step extras don't gate plan generation, so they're grouped for convenience rather than by strict topical fit). Tempo zones, recordings, and documents are rendered directly in `Wizard.jsx`'s first step (not folded into `BasicsFields` itself), specifically so they don't also appear a second time in Settings' "Piece" panel — Settings keeps its own separate "Tempo zones"/"Recordings"/"Documents" panels for post-setup editing, unchanged. `BasicsFields` owns the "single piece / multiple movements" toggle as local state; an optional `onMultiPartChange` callback prop mirrors it up to whichever parent needs to see it — both `Wizard` and `SettingsTab` use this to block advancing/saving whenever the toggle is on and the work title is blank, see [Decisions.md](Decisions.md#multi-movement-works). **Since Pass 103**, `BasicsFields` also holds the piece's key fields ("Key of the piece", "Other keys in this piece" as chips), picked from `KEY_OPTIONS`/`keyOptionFor` (`components/tabs/technique/format.js`: 24 keys, each enharmonic pair one entry); `homeKey`/`otherKeys` are on `EDIT_FORM_FIELDS`. |
| `RecordingsList`, `DocumentsList` | Render `piece.recordings` / `piece.documents` as clickable links; used on the Piece Overview dashboard and in Settings' read-only Piece Details. Identical component shape ({id, label, url}, filter-then-map, no empty-state placeholder) — `DocumentsList` differs only in icon (`FileText` vs `ExternalLink`), kept as a separate small component rather than a shared one with a prop-driven icon since the two are simple enough that the duplication costs less than the indirection would. |
| `PartSwitcher` | Strip of sibling movements on the Overview of any piece belonging to a multi-movement work, plus "Add a movement". Shows each movement's own measures-touched percentage — deliberately not a combined work total, see [Decisions.md](Decisions.md#multi-movement-works). Does **not** render a work-title heading of its own — the hero card's eyebrow directly above already names the work; a `workName` prop and an `<h3>` heading here were removed to stop showing that title twice on the same screen. |
| `Wizard` | Multi-step modal for creating a new piece (create-only — see [User-Flows.md](User-Flows.md#1-setting-up-a-new-piece)). |
| `ScheduleBanner` | The "N days behind schedule" banner (Overview, Today) — a day-count since Pass 70, not the earlier chunk-count. |
| `OverviewTab` | The dashboard / landing screen. Renders `ScheduleBanner`, plus — since Pass 7 — a revival-suggestion banner driven by `computeRevivalTriggers(piece, chunkSet)` (`lib/revival.js`) whenever any of Revival's three auto-trigger conditions fire and no revival is already active; lists every reason that independently fired, not just the first. Takes `chunkSet`/`timeline` as props (passed down from `App.jsx` alongside `piece`, the same values every other tab already receives) — no longer just for the revival check: also `isPlanActuallyComplete` (gates the "Continue learning"/"Continue maintenance" button, same session as Pass 43/45 — **since a later session, also true whenever `piece.markedLearnedElsewhere` is set from Settings**, regardless of the piece's own calendar/logged-session state), `computeScheduleStatus`/`countBehindDays` (today's-row "behind N days" note — a day-count since Pass 70, not the earlier chunk-count, and **since a later session, suppressed outright while `isInRevival(piece)`**, since it was being judged against the original pre-revival plan), and `classifyDayCompletion` (graying/strikethrough on the "first week" list). See [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#revival-auto-triggers) and [Decisions.md](Decisions.md#ux). |
| `TimelineTab` | Full day-by-day schedule, grouped by week; day cards jump to that day in Today. |
| `PieceMapTab` | **Since Pass 97, a chunk that was split in two is drawn together with its other half inside one dashed box** (`computeSplitDisplayGroups`, `lib/chunking.js`, derived live from `piece.chunkSplitPoints`; display only — each cell inside is still the ordinary cell). **Since Pass 50, the grid shows only base practice chunks** (`kind === "section"`) — no gaps, m.1 through the piece's last measure, no transition/combo tiles. Colored by confidence. Clicking a tile opens a **modal** (not inline — see [UX-Principles.md](UX-Principles.md#detail-on-demand-uses-a-real-modal-not-inline-expansion)) with BPM inputs, manual-confidence override, a run-through flag toggle (untouched/rough/lost — replaces the old boolean weak-spot toggle as of Pass 6, see [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging)), a memory-anchor field, and — **since Pass 50** — a "Related chunks" field listing every transition/combo (or, symmetrically, base chunk) whose range overlaps the selected one (`findRelatedChunks`, `lib/utils.js`), as clickable links that open that chunk's own detail in the same modal so transitions/combos (no grid tile of their own now) stay reachable, and navigation never dead-ends. **Since Pass 11**, a flagged-for-relearning chunk also shows a small icon on its grid cell plus a "Needs reinforcement" ladder-status row in the modal, with a "Clear, resume review" button (`onClearRelearning` prop) — the manual half of `needsRelearning`'s dual exit, see [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#the-short-structured-re-learning-pass-built). That prop defaults to a no-op, same defensive pattern `onSetFlag`/`onSetMemoryAnchor` already use. **As of Pass 87, this is the component's only render path** — Revival's reassessment pass used to embed it via a `sequentialMode` prop (grid hidden behind the flag, one-chunk-at-a-time detail wrapped in a modal-over-grid, its own Previous/Next/Finish footer and assessment timer); that sharing is retired in favor of a dedicated component, `ReassessSequencePanel` (see that row below and [Algorithms.md](Algorithms.md#revival)). `PieceMapTab` no longer accepts `sequentialMode`, `initialSelectedId`, `onFinishSequential`, or `hideHeader` — every carve-out that used to exist specifically for that mode is gone from this file along with it, including this row's own `onClearRelearning`-no-op gap, which now reproduces identically inside `ReassessSequencePanel` instead (see that row). |
| `PieceMapTab` (cont'd) | **Since Pass 96**, the chunk-detail modal's layout changed: the run-through flag toggle moved down to sit directly above the Current BPM/Target BPM row (its own "Run-through flag" label is gone — the button's text already says what it does), which puts "Related chunks" directly under the card details instead. A new "Focus spots" field sits beside it, side by side in a two-column row that stacks only once the modal is too narrow for both (`.related-focus-row`, App.jsx CSS) — populated from `progress[chunk.id].troubleSpots`, gated on `chunk.kind === "section"` (never shown for a transition/combo). Each spot is a link to its task on Today's Practice — an open spot to its `FocusSpotCard`, a resolved one to its chunk's next scheduled occurrence (`findNextScheduledDay`, `lib/history.js`), or plain unlinked text mid-revival — landing there via three new props, `timeline`/`realCurrentDay`/`onSelectDay` (`handleSelectDay`, gaining an optional `scrollTargetId` second argument), and a scroll-and-highlight effect in App.jsx. See [Algorithms.md](Algorithms.md#piece-map-focus-spots-linked-to-todays-practice-pass-96) for the full mechanism. Still display-only for the feature itself — adding, resolving, or deleting a spot stays on the chunk's own Daily Practice card or the Wizard's Focus spots step. |
| `MemoryAnchorField` | Small commit-on-blur textarea, same decouple-from-render pattern as `NumberInput`, for `piece.memoryAnchors`, labeled "Notes" in the UI (was "Memory anchor" before Pass 23). Used in the Piece Map modal, and **since Pass 23** inline in `ChecklistItem` during ordinary learning-phase logging — same component, two entry points. The label is a plain "Notes" everywhere now — the `optional` prop (added in Pass 37 as a narrow, one-call-site-only exception so PieceMapTab's `sequentialMode` rendering could drop the word "optional" without touching the label anywhere else this component is used) is gone; "— optional" no longer renders anywhere. |
| `ChecklistItem` / `DayChecklist` | The practice-logging UI for a regular chunk: timer, reps/BPM inputs, a "needs more work" fail override, checkbox that submits directly (`submitLog()`). Reps/BPM are auto-classified into a pass/soft-miss/fail outcome — see [Algorithms.md](Algorithms.md#session-outcomes--the-maintenance-ladder) — not a free-standing effectiveness rating; the outcome's *display* label ("Full pass"/"Partial pass"/"Needs rework" as of Pass 26 — the internal values are still `pass`/`soft-miss`/`fail`) comes from `SESSION_OUTCOME_META` (`lib/constants.js`), not hardcoded here. **Since Pass 26**, the card also states its actual requirement before logging — "Need N clean reps at M+ BPM to progress this chunk" (**since Pass 138**: "Need N clean reps in a row at M+ BPM...", the wording and both "Save anyway?" questions coming from `lib/confidence.js`, which `InterleavePanel` shares), reusing the same `requiredReps`/`practiceBPM` values the classification itself judges against — and `submitLog` shows a `window.confirm` checkpoint (not a hard block) before saving an attempt that falls short: on reps (some but not all required, not zero), or on tempo alone with reps otherwise met. Both skip the checkpoint when the "needs more work" checkbox is already checked, since that's already an explicit fail declaration. Stays visible (relabeled "Log another attempt") even once something's logged for the day, so a same-day re-attempt is reachable, not just supported by the data model. On a chunk's first-ever encounter (no session logged, no `practiceBPM` yet), the BPM field's placeholder shows `getSuggestedStartingBPM`'s recommendation and a one-line note invites the learner to pick their own tempo instead — gone once a real session exists. **Since Pass 11**, `ChecklistItem` also resolves `getSuggestedStartingBPM` unconditionally on every render (not just first encounter) and passes it through `sessionInput.suggestedStartingBPM` on every `onLogSession` call — `handleLogSession` (`App.jsx`) needs this value to reset `practiceBPM` the moment a chunk gets flagged for re-learning, which can happen well past its first session; see [Algorithms.md](Algorithms.md#starting-suggested-and-demonstrated-tempo). The undo control's label/tooltip differ depending on whether undo will fully reverse the session (stage/tempo/schedule) or only remove the log record — computed client-side from the same latest-session-plus-snapshot check `handleUnlogSession` uses, so the copy never promises more than it'll do; see [Algorithms.md](Algorithms.md#session-outcomes--the-maintenance-ladder). `ChecklistItem` accepts an optional `tempoLadder` prop (rendered as an extra tip line when present) — used by revival plan items only. **Since Pass 23, the notes line works differently and is no longer revival-only:** `ChecklistItem` reads a chunk's note straight off `piece.memoryAnchors` unconditionally (the `memoryAnchor` prop, still passed by revival plan items — `TodayTab`'s revival branch as of Pass 88, `RevivalTab` before it — is an override that resolves to the same string, not a second source of truth), so notes now show up read-only everywhere a chunk renders — including the maintenance due-review panel, which never showed them before this. Editing (a "+ Add a note" / "Edit note" inline `MemoryAnchorField`, labeled "Notes" in the UI) is offered only where an `onSetMemoryAnchor` handler is actually passed in — currently just `DayChecklist`, i.e. ordinary learning-phase logging. See [Decisions.md](Decisions.md#ux) for why the read went universal while the edit control didn't. **On a consolidation day, `DayChecklist` renders a distinct internal `ConsolidationPanel` instead of a list of `ChecklistItem`s** — a stop-count input (Log/Undo, same append-and-remove-most-recent-record shape as regular logging, but no ladder state to fully reverse) rather than reps/BPM, since there's no new material to grade (Pass 6, see [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging)). **Since Pass 138** the card also shows a one-time timer alert (text and an "Add a focus spot" button) once the running timer reaches the minutes the card was planned for, held to at least 5 (`timerAlertMinutes`, `lib/scheduling.js`, built on Pass 137's `plannedMinutesFor` in `lib/plannedMinutes.js`; the words from `timerAlertMessage`, `lib/ladder.js`), on every piece. The practice timer's per-second tick is display-only; `submitLog` computes the actual `durationSeconds` it saves from a wall-clock timestamp captured at the moment "Log practice" is clicked (`timerStartRef`), not from whatever the last tick happened to leave the displayed value at — the tick alone could undercount by up to a second, more if a `window.confirm` shortfall dialog delayed the save. **Since Pass 90**, `DayChecklist` also appends a read-only `historical` variant of `ChecklistItem` for anything genuinely completed on the day being viewed that the *current* live schedule no longer lists there (found via `findHistoricalItemsForDay`, `lib/history.js` — see [Algorithms.md](Algorithms.md#historical-cards-on-daily-practice)); passing `historical` hides the timer, reps/BPM inputs, fail checkbox, log/undo controls, and note editing, and — same-session follow-up, once seen rendered — also hides the requirement and Spaced Repetition lines, leaving just the "Logged: ..." line plus a `Go to next scheduled practice (Day N) →` link (`TodayTab`'s `handleGoToDay`). Daily Practice only for now — Timeline/Week/Master Agenda don't render per-item `ChecklistItem`s at all, only rolled-up range badges. **Since Pass 145** the card also reads `PracticeCardsContext` (`components/PracticeCardsContext.js`, provided once by `App.jsx`): this device's two "Practice cards" switches (`lib/cardPrefs.js`; the timer note on or off) and the pace model (`lib/pace.js`, derived from every piece's sessions), and shows "your pace: about M min" beside "planned about N min" before anything is logged on it today (display only). |
| `FocusPanel` | Ranks everything touched so far by confidence, independent of today's schedule. |
| `SectionRunThroughPanel` | Surfaces section run-throughs that are currently due, or locked/grayed the day before they will be. **Since Pass 49, single-section run-throughs are a repeating gate** (due → not due → due again as the section's slowest chunk picks up more sessions), not a permanent once-unlocked panel. **Since a later session, combined (section-pair) run-throughs get the same repeating treatment once they first unlock** — previously stayed available forever after their one-time unlock; the component itself needed no change, since it already renders `item.locked` generically regardless of `kind`. See [Algorithms.md](Algorithms.md#section-run-throughs). |
| `ColdStartPanel` (Pass 56) | Offers a whole-piece cold play-through once every section's own run-through has been logged at least once, then re-offers it at a widening gap (3, 7, 14, 28, ... days) since the piece was last touched — a periodic nudge that renders only on the day a new threshold is actually crossed (`coldStartDueThreshold`, `lib/coldStart.js`), not a persistent checklist item. Two fields (average BPM, free-text notes) log to a synthetic `piece.progress["__cold_start__"]` key. **Since Pass 58**, a successful log also shows a short, genuinely optional "rate the piece overall right now?" prompt — the same `CONFIDENCE_PRESETS` quick-tap values `PieceMapTab`'s revival "Quick rate" uses, plus Skip (writes nothing). See [Algorithms.md](Algorithms.md#cold-start-check) and [Decisions.md](Decisions.md#overall-piece-confidence). |
| `ReassessPanel` | Re-rate difficulty for a measure range; Apply commits and closes in one action. |
| `SplitChunkPanel` | **Pass 97.** "Split a chunk": one chip per eligible chunk (today's practiced base chunks of 2+ measures, built in `TodayTab`), each calling `onSplitChunk` (`App.jsx`'s `handleSplitChunk`, which owns the `window.confirm` and the actual split). Renders nothing when the list is empty. Regular Today's Practice view only — not revival, not Interleaved. See [Algorithms.md](Algorithms.md#splitting-a-chunk-pass-97). |
| `TodayTab` | Composes `ScheduleBanner`, `FocusPanel`, **since Pass 91 (experimental v1)** a file-local `FocusSpotsPanel` (renders unconditionally, independent of view mode, right after `FocusPanel` — one `FocusSpotCard` per unresolved focus spot anywhere in the piece, reading `piece.progress` directly rather than the current day's schedule, since a gated chunk may not appear in any day's checklist at all; see [Algorithms.md](Algorithms.md#focus-spots-v1)), `DayChecklist` (or all days in "View all" mode), `SectionRunThroughPanel`, **since Pass 57** a `RandomStartPanel` (see that row below for the pool it builds), **since Pass 56** `ColdStartPanel`, `ReassessPanel`, **since Pass 97** `SplitChunkPanel` (right below `ReassessPanel`, hidden in Interleaved mode). **Since Pass 8 it has a second day-view branch**: once the piece has run past the end of its bounded plan, the "Day N of N" header becomes "Plan complete — maintenance, day N" and `DayChecklist` is replaced by an internal `DueReviewPanel` listing `computeDueReviews(...)` output. Prev/next day nav is disabled in that state (no bounded grid left to page through); "View all" still shows the whole original plan, so the plan stays reachable. Due items render through the same `ChecklistItem` the plan uses, keyed to the elapsed day number, so logging, undo and the ladder advance are the one code path either way. **Since Pass 22, a third view mode ("Week", between "Day view" and "View all") renders `WeekView`** instead of `DayChecklist`/`DueReviewPanel` — see that component's own row below. **Since Pass 29, a fourth mode ("Interleaved") renders `InterleavePanel`** — disabled with an inline reason unless at least two chunks *anywhere in the piece* (**Pass 69**; was today's list only, and a one-chunk minimum, before that) have graduated past Stabilizing, rather than switching into an empty or single-item rotation; see that component's own row below. **Since Pass 88, none of the above renders while `isInRevival(piece)`** — this component instead renders the whole revival flow directly: a header (piece name, "Returning to its former glory," "End revival," plus "Redo reassessment" once reassessment is complete), then either `ReassessSequencePanel` (see that row below) while `!revival.reassessmentComplete`, or the generated plan (Flagged chunks, a "Needs another look" combo-escalation panel, the day-by-day `ChecklistItem` list, `RandomStartPanel`, and a shared bottom `ReassessPanel`) once it's true — all lifted from the now-deleted `RevivalTab.jsx`, not redesigned. See [Decisions.md](Decisions.md#revival). **Since Pass 102**, the shared `TechniquePanel` renders right under the page header, before the piece's own tasks: in the normal view only while `isRealToday`, and always in the revival view (no day navigation there). Same visibility rule as Master Agenda (`techniqueTodaySummary`). It's app-level data, and nothing schedule-related on this tab reads it. |
| `WeekView` | Pass 22. Read-only 7-day-card view for `TodayTab`'s "Week" mode — see [Decisions.md](Decisions.md#ux) for why it never logs (a session logged from a non-today cell would be keyed to the wrong day). Inside a bounded plan, the window slides to keep the current day centered (clamped at both ends) rather than paging fixed week blocks like `TimelineTab` does; each card is a link into `TodayTab`'s Day view for that day. Past the plan, it falls back to 7 calendar days around today — the 3 days before today still read `"—"`, but **since a later session, the 3 days after today are genuinely forward-looking**, each showing its own newly-due items via `computeDueOnDate` (`lib/maintenance.js`, an exact-date match, not accumulating) rather than a flat "Not due yet" placeholder; today's own cell still reads the real backlog via `computeDueReviews`/the `dueItems` prop. Resolves a once-open question — see [Decisions.md](Decisions.md#open-questions). **Since Pass 75**, a past day fully swept by a reschedule collapses to "Tasks rescheduled," and a card carrying a stale (overdue, unlogged) review no longer shows it as if still open there — both via `lib/scheduling.js` (`isDayFullySwept`, `withLiveReviewStatus`), shared with `MasterAgendaTab`/`TimelineTab`. **Since Pass 92**, a day emptied purely by that staleness reads "Nothing scheduled.", the same shared `classifyDayEmptyState` result every other empty day gets; the dedicated "Now due — see today" note this originally showed instead is gone. |
| `InterleavePanel` | Pass 29. `TodayTab`'s fourth view mode ("Interleaved") — rotates through chunks past Stabilizing (**since Pass 69**, pooled from the whole piece, not just today's schedule) on a mode-level timer (mirrors `ChecklistItem`'s own per-chunk timer pattern; **since Pass 69** the duration is graded by the current chunk's difficulty, `ROTATION_SECONDS_BY_DIFFICULTY`, not one flat value), reusing the same rep/BPM inputs and `onLogSession` call the regular checklist uses. Adds "Skip, just save time" and, when an auto-classified soft-miss/fail lands mid-rotation, saves it **provisionally** rather than committing it — see [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29). Leaving this mode with an unresolved provisional is gated by `App.jsx`'s `guardLeavingInterleaved`, reported up via `onInterleaveRiskChange` since `TodayTab` is the only thing that knows whether this panel is actually on screen. |
| `RevivalEntryModal` | Collects `lastPlayedDate` and `tempoLadderStartFraction` before a revival cycle starts; nothing else gates "Begin revival." Styled like `Wizard`'s modal shell. **Since Pass 55, no longer collects `purpose`** — the "What's this revival for?" field, `REVIVAL_PURPOSE_OPTIONS`, and the `disabled={!purpose}` gate are all gone; `piece.revival.purpose` stays defined-but-always-`null` on the schema rather than being stripped (see [Data-Model.md](Data-Model.md#revival)). The `performanceTempo` field this row used to also mention was removed outright in Pass 35, well before this — a pre-existing doc error, not a Pass 55 change, corrected here while touching this row. **Since the same session as Pass 55, `tempoLadderStartFraction` is collected as a straight BPM value** ("Tempo ladder starting point (BPM)"), not a percentage of target — derived from `BPM / targetBPM` on commit, with the field's `min`/`max` mirroring the old 10%–95%-of-target bounds so the result can't land outside that range; falls back to a flat 60% default when the piece has no `targetBPM`. |
| `DeletePieceModal` | Confirms permanent deletion by requiring the piece's exact name to be typed back, rather than a single `window.confirm()` — deletion has no undo and takes all practice history with it. |
| `ExportPiecesModal` / `ImportPiecesModal` / `PieceCheckRow` | Per-piece export/import picker — lets the user choose which pieces to include rather than an all-or-nothing backup file. **Since Pass 104**, each also has a "Technique library" row (a `PieceCheckRow`); the import row previews the merge ("N new, N newer tempos. Nothing here is removed.") and a red note says when the file's technique library, or some scales in it, couldn't be read. `PieceCheckRow` is the shared checkbox-row list item both modals render. **Since Pass 13**, `ImportPiecesModal` also shows a small "keep what's here" / "use the imported version" chooser under any matched piece whose practice-ladder progress genuinely conflicts with what's already saved (`diffImportedPiece`, [Algorithms.md](Algorithms.md#import-merge)) — most matches never show it, since an updatedAt-based recency check already resolves the common cases automatically. |
| `RandomStartPanel` | Picks a uniformly random item from a pool and displays it (plus its memory anchor/note, if any) so a review session doesn't always start from the same place. Originally revival-only; **since Pass 21** also used by `MasterAgendaTab`'s Maintenance-due subtab; **since Pass 57** also used directly by `TodayTab`, all three on the same "don't let yourself choose the starting point" reasoning. Two ways to supply the pool: a ready-made list built via the exported `chunkEntry` helper, so labels can't drift between callers (`MasterAgendaTab`'s cross-piece maintenance-due pool, which needs to name each pick's piece; `TodayTab`'s single-piece pool of every chunk/transition/combo with 2+ logged sessions, hidden below 2 qualifying entries — **known gap**: filters on raw session count, not `loggedSessions()`, so a chunk padded by a skip/unconfirmed attempt can qualify too), or the original single-piece chunk/transition/section props, which `TodayTab`'s revival branch still passes unchanged (`RevivalTab` before Pass 88; sections stay in the pool only in this single-piece form). No changes to the component itself were needed to add the third caller. |
| `ReassessSequencePanel` (Pass 87, `components/tabs/revival/`) | The whole "rate your confidence on each chunk" UI for revival's reassessment phase — one chunk shown inline at a time (no grid, no modal-over-grid): Quick rate (`CONFIDENCE_PRESETS`), a "Log time" timer (stopping it logs directly — no separate log step, a same-session follow-up), Current/Target BPM, a collapsible Notes field, a collapsible "Chunk Info" stats dropdown, an "N of M rated" count next to a grid-icon button that opens a separate "Progress" modal (difficulty-tinted, checkmark-when-rated squares, one per chunk), and Previous/Next/Finish footer controls. **Walks base practice chunks only** (`kind: "section"`, `TodayTab`'s `revivalBaseChunks`) — a transition is still scheduled for practice in the generated plan below, just not individually rated here (a same-session follow-up to Pass 87/88, once it came up that a transition was showing up as something to rate). Retired `PieceMapTab`'s old `sequentialMode` embed entirely (see that row above) — this is a dedicated component, not a shared one. Rendered only by `TodayTab.jsx`'s revival branch (see that row above); never a standalone tab. The flagged-chunks summary (rough/lost, same field Piece Map's run-through flag sets — see [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging)) and the tempo-ladder-starting-point control (now in `SettingsTab`, see that row below) are no longer part of this component or its reassessment phase at all — flagging only ever happens through ordinary Piece Map now, and the tempo ladder is collected once at revival entry (`RevivalEntryModal`) and edited afterward from Settings. See [Algorithms.md](Algorithms.md#revival) and [Decisions.md](Decisions.md#revival). |
| `ProgressTab` | **Since Pass 58, the first panel on the tab is "Overall confidence"** — the resolved value (auto or manual) of `computeOverallConfidence` (`lib/confidence.js`), with an inline set/clear control mirroring `PieceMapTab`'s existing confidence-override `.field` block exactly (`NumberInput` + "Reset to automatic," or a hint showing the auto value + "Set manually"). Below that, trend/diagnosis charts, in render order: rolling-window consistency + most-improved stat cards, consistency heatmap, actual-vs-planned, **estimated vs. actual practice time** (Pass 51), projected finish, tempo trend, outcome breakdown, **confidence by difficulty**, recent practice history. **Also since Pass 58**: the outcome-breakdown denominator (`allJudgedSessions`, `lib/confidence.js`) now excludes any session `sessionOutcome()` can't classify at all (a `"__consolidation__"` or `"__cold_start__"` session, which is neither skipped/provisional nor chunk-shaped) — found on review, a pre-existing dilution bug since Pass 6, not new to this pass. "Confidence by difficulty" was folded in from the former `AnalyticsTab` in **Pass 20**, which removed that tab entirely (file deleted, `analytics` entry gone from `NAV_BASE`) — relocated verbatim, not redesigned; its placement is pinned down rather than incidental, see [Decisions.md](Decisions.md#ux). The other Pass 20 fold-in, **recurring material payoff, was removed outright in Pass 32b** — display-only removal, the underlying scheduling-effort discount in `lib/chunking.js` is untouched. The `.analytics-*` CSS classes survive the rename and are **not** Analytics-specific — Progress's outcome bars always shared them. Recent practice history's labels come from `computePracticeHistory` (`lib/history.js`), not from logic inline here. **Since Pass 42**, a "View all pieces" button in the header links to `AllPiecesTab`. **Since Pass 51**, "Estimated vs. actual practice time" shows every practice chunk/transition/combo/single-section-run-through with a logged session in the same trailing window Consistency uses, as `EFFORT_TO_MIN`-based estimate vs. summed actual `durationSeconds` — reusing the actual-vs-planned chart's paired-bar visual language, but each item's pair scaled to its own taller bar rather than one shared scale, so a short chunk and a long run-through are both legible. Whole-piece and section-pair run-throughs are deliberately excluded — see [Decisions.md](Decisions.md#scheduling). |
| `AllPiecesTab` (Pass 42) | Cross-piece summary: a "Practiced this week" stat, a piece count, a 14-day cross-piece consistency heatmap, and one row per piece in `pieces` — progress % (`computeProgressTier`, same measure-tier math `OverviewTab` uses for "Measures learned"), confidence % (`computeConfidence`, same averaging `OverviewTab` uses for "Total progress"), days since last touched (`piece.lastLoggedAt`), and time practiced *this week* (`sumPracticeSecondsSince`, Monday through today via `startOfWeekISO` — both `lib/utils.js`, Pass 42 follow-up). A "Back to {current piece}" button in the header reuses the same `onSelectPiece` (`switchToPiece`) call the rows use, just passed the currently-open piece's id instead of a row's. Clicking a row lands on that piece's Overview. Not in `NAV_BASE` — reached only via `ProgressTab`'s button, a "button-triggered `activeTab`, no permanent nav entry" shape the old `"revival"` `activeTab` value used to share before Pass 88 retired it (revival is a mode within `TodayTab` now, not its own `activeTab` at all — see the `TodayTab` row above and [Decisions.md](Decisions.md#revival)). Confidence is computed off `elapsedDay(piece)` (unclamped real calendar days), not the timeline-clamped `getCurrentDay` `OverviewTab`/`MasterAgendaTab` use for the piece currently open — see [Decisions.md](Decisions.md#cross-piece-views) for why. The consistency heatmap (`computeCrossPieceConsistency`, `lib/utils.js`) reads each session's `loggedDate` directly rather than `ProgressTab`'s plan-relative day numbers, so pieces with different start dates share one calendar axis; "touched" excludes skipped/provisional sessions via the existing `loggedSessions()`, the same rule `ProgressTab`'s own heatmap uses. |
| `MasterAgendaTab` | Cross-piece daily view — aggregates every *active* piece's scheduled tasks for a selected date (date-navigable, not locked to today) into one list, so a multi-piece user isn't switching between pieces to see the whole day. **First item in the sidebar as of Pass 18.** For a piece still inside its plan it reads `getEffectiveTimeline(...).days[dayNumber - 1]` directly, the same fixed-length, `daysToLearn`-bounded indexing `TodayTab` uses. **Since Pass 8, a piece that has run past its plan no longer falls out of that indexing** — it renders a due-maintenance summary from `computeDueReviews` (`lib/maintenance.js`) instead: merged measure ranges under a "Due" tag, plus a count. That branch only ever fires for the real today, since due-ness is strictly "as of today" and the date picker must not become a forward-looking window. **Since Pass 19 the content is split across three subtabs** — Learning phase / Maintenance due / Revival — with counts in the labels. The first two are a pure presentation split of the same `agendaData.items` array, partitioned on the `isDueList` flag that already distinguished the two card shapes; no new computation, and the combined count is unchanged. The Revival subtab is *not* such a split: pieces in revival are skipped when building the other two lists (`isInRevival`), so each piece appears in exactly one subtab, and revival cards are built from a separate derivation — status (reassessment in progress / plan ready) plus the **highest-priority items** as merged measure ranges under a "Start here" tag. Not "today's work": a revival plan is priority-ordered, not dated. Uses `piece.revival.plan` when one exists (so it agrees with what `TodayTab`'s revival branch shows — `RevivalTab` before Pass 88) and falls back to a live `computeRevivalPlan` call mid-reassessment. Revival cards deliberately carry no time estimate and contribute nothing to the "Total planned" banner. The selected subtab persists across tab switches via a module-level variable (not state, not `localStorage`) — a fresh page load starts on Learning phase. See [Decisions.md](Decisions.md#revival). **Since Pass 21, three more controls, all gated to the real today (the date picker must not turn these into a forward-looking action):** a "Reschedule all" panel on the Learning-phase subtab, shown whenever `planRescheduleForPieces` finds any behind-schedule pieces, applying the bulk reschedule described in [Algorithms.md](Algorithms.md#rescheduling); a "Pick a random piece to practice" button (offered once two or more pieces have real work today) that switches the active piece; and a `RandomStartPanel` on the Maintenance-due subtab, pooling every due spot across every piece so a review session doesn't always start at the top of the same list — see [Decisions.md](Decisions.md#scheduling) for all three. **Since Pass 75**, a per-piece day card shares the same `isDayFullySwept`/`withLiveReviewStatus` treatment `WeekView` gets (see that row above) — a fully-rescheduled day collapses to "Tasks rescheduled," and a stale review no longer shows as if still open. **Since Pass 92**, a day emptied purely by that staleness reads "Nothing scheduled." (via the same shared `classifyDayEmptyState`, `lib/scheduling.js`, all four day-list surfaces now use), replacing the dedicated "Now due — see today" note this originally showed. **Since Pass 102**, on the real today it also shows the shared `TechniquePanel` (`variant="shared"`) directly under the Total planned banner, above the random-piece button and the subtabs. Total planned adds the technique minutes, with an "includes Nm technique" line under the number. Both the minutes and the panel's visibility come from `techniqueTodaySummary` (`lib/technique.js`), and the Status wording from `agendaStatusLabel` there too. Technique counts toward the Busy/Moderate tier, never toward "N pieces scheduled", and a day with scales but no pieces reads "<tier> — technique only". |
| `TechniqueTab` (Pass 101) | The Technique page, app-level (not scoped to the open piece), second in the sidebar after Master Agenda with a hairline divider (`.nav-divider`) before the piece-scoped items. Eyebrow "Technique", h1 "Scales and arpeggios", an "Add scale or arpeggio" button (`AddTechniqueItemForm`), and three subtabs: **Today** (`TechniquePanel` with the circle-of-fifths walk hint), **Library** (`TechniqueLibrary`: filter, three sorts, row editor, the check-octaves keep/start-fresh prompt inside the row) and **Methods** (`TechniqueMethods`). `TechniquePanel` is deliberately standalone: **since Pass 102** the same component is on Master Agenda and Daily Practice (`variant="shared"`, no walk hint), fed by one `techniquePanelHandlers` bundle from `App.jsx`, so a check-off on any screen shows on all of them. On those two screens it only appears when `techniqueTodaySummary(technique, today).visible`: today's saved list, with at least one task. So no empty panel shows on every piece's page when the library is empty or every scale is switched off. The Technique page always shows its panel, empty states included. Every change goes through `App.jsx`'s `handleTechnique*` handlers and `updateTechnique`, never `setPieces`/`updatePiece`. Layout and copy follow [the mockup](mockups/technique-practice.html); behavior follows [Technique-Practice.md](Technique-Practice.md). |
| `SettingsTab` | **Landing page (non-editing):** only what isn't about the current piece — "Pieces" (Add new piece) and "Backup & restore" (Export/Import) — plus a read-only "Current piece details" summary (name, composer, measures, schedule, notes, recordings, documents) directly above the "Edit piece settings" button (`startEditing`, `App.jsx`; the same button is in the sidebar on every tab, **since Pass 93**). **Edit page ("Edit piece settings"):** the shared field-editor components inside the draft form, plus three draft-form panels that used to apply immediately and now save with "Save changes" (**Pass 93**): "Focus spots" (On/Off toggle for `piece.troubleSpotsEnabled` and, only while On, a `NumberInput` for `piece.troubleSpotDefaultMinutes` — see [Algorithms.md](Algorithms.md#focus-spots-v1)), "Revival settings" (only while `isInRevival(editDraft)`; the tempo ladder's starting-BPM field, `tempoLadderStartFraction`, derived from `BPM / targetBPM` on commit), and "Learned elsewhere" (`piece.markedLearnedElsewhere`, an unconditional override for a piece finished away from the app, freely reversible; marking it asks for confirmation first). "Save changes" is disabled on a blank piece name or zero total measures, or a blank work title with "Multiple movements" on. **Below the Save/Discard row, outside the draft**, an "Applies immediately" group: Practice status (Pause/Archive/Resume/Reactivate — Archive gated on `isPlanActuallyComplete`), which still acts on the live piece straight away. **Delete this piece used to be the second control there; since the Pass 130 follow-up it is in the landing page's "Danger zone" panel** (`.panel.danger-zone`, a skull-and-crossbones heading icon, `SkullCrossbones.jsx`, drawn in lucide's style because lucide has no crossbones), together with "Delete my account" (shown only while signed in). Each only calls `onDelete` / `onDeleteAccount`, which open their confirmation windows; nothing deletes from the panel itself. **Just above the Danger zone is a "Report a problem" panel (Pass 132)**: a button-styled mailto link (`ReportProblemLink`), shown signed in or out, with the contact address as text under it. **Save never writes the whole draft back:** `handleSavePiece` builds the saved piece with `mergeEditedPiece` (`lib/pieceEdit.js`), which takes only the fields the form edits (an allow-list, `EDIT_FORM_FIELDS`) from the draft and keeps everything else — progress, chunk notes, `status`, the rest of `revival`, etc. — from the live piece. Without that, Save silently undid anything that changed while the form was open (logged practice, ratings, a Pause/Archive, an ended revival). If you add a field to the edit form, add it to `EDIT_FORM_FIELDS` or the edit won't save. **The "Account" panel** (Pass 109 on; rendered only when `authEnabled`, after "Backup & restore") shows sign-in, or the signed-in email with Sign out; once signed in, "Back up this device" (its first-backup question is asked inline, never in a pop-up), "Get changes from your account" and, while anything is held, "Review"; the one-line sync status (`describeSyncStatus`: the held message, "N changes waiting to back up", or when it last backed up) plus, since Pass 116, a "Changes from another device" line; the last result of a restore, Get changes or Review (`accountNotice`); and, in a group at the bottom, Change password, Change email (Pass 130) and Sign out of all devices (Pass 113). Delete my account is in the Danger zone panel, not here. Its state (`authSession`, `backup`, `syncInfo`, `accountNotice`) lives in `App.jsx`, not here, so leaving Settings loses nothing. |
| `App` | Root component. Owns all state and renders the sidebar + active tab, or the empty-state/loading screens. |

## State management

Everything lives in `App`'s `useState`/`useEffect` — no external state
library.

- `pieces` (object, id → piece) + `activePieceId` — the multi-piece
  collection. `piece = activePieceId ? pieces[activePieceId] : null` is
  derived, not stored separately.
- `updatePiece(updaterFnOrValue)` — the one function every mutation goes
  through, always updating `pieces[activePieceId]`. **Use this, not
  `setPieces` directly**, for any change to the active piece. Persistence
  itself, though, is **not** scoped to just the active piece: the
  auto-save `useEffect` writes any piece in `pieces` that changed, whichever
  piece it is (**Pass 29 follow-up** — it used to persist
  only `pieces[activePieceId]`, which silently lost a discard applied to a
  *different* piece than the one a handler switched to in the same event —
  see [Decisions.md](Decisions.md#spaced-repetition--maintenance)). If you
  add a handler that mutates a piece other than the currently active one,
  it's already covered — nothing extra to remember at the call site.
  **Since Pass 106 it writes only what changed**: `lastSavedPiecesRef` holds
  the `pieces` map as last written (set to the loaded map on load, so a
  reload writes nothing), and `savePieceChanges` (`lib/storage.js`) writes
  each piece `diffPieceMaps` reports changed and removes each one it reports
  gone — which is how a deleted piece's key is removed now;
  `handleDeletePiece` no longer does it itself. Removals run before writes,
  so deleting an old piece to free space after a full-storage failure lets
  the retried write succeed in that same run. **"Changed" means a
  different object, not a newer `updatedAt`**, since not every change goes
  through `updatePiece`'s bump (a re-imported older backup can add sessions
  without moving `updatedAt`). That's only exact because nothing edits a
  piece object in place — keep it that way: a piece mutated in place would
  never be written. A failed write isn't marked saved, so it's retried on
  the next change, and `storageError` still means "this run had a failed
  write". Import and "Reschedule all" still also save their pieces directly
  (since Pass 119 through `writePieceDirect`, which passes the same guard
  as the effect and records the piece as saved, so it isn't written a second
  time). Before Pass 106 the effect re-saved every
  piece on every change; **measured, in a later session, at
  generously-scaled synthetic data** (100 pieces × 1,600 logged sessions
  each, ~20MB), that full re-save took ~48ms — see
  [Decisions.md](Decisions.md#open-questions) for the benchmark. Pass 106
  wasn't about speed locally; it's the groundwork for sending only changed
  pieces to an account copy, which Pass 111 now does — see "Account sign-in
  and the automatic backup" below and
  [Accounts-and-Backend.md](Accounts-and-Backend.md).
  **Since Pass 119 two or more tabs of one browser stay in step.** Every
  tab shares one `localStorage` but keeps its own `pieces`, and until then a
  tab saved over whatever another tab had written (and brought a piece the
  other had deleted back). Now: (1) the save effect (and the technique
  one) is preceded by a **write guard** (`guardPieceWrites`,
  `lib/tabSync.js`): a piece whose stored copy is no longer what this tab
  last saved or loaded is not written; the tab reconciles instead.
  `lastSavedPiecesRef` therefore means "what storage held when this tab last
  looked", and only moves through the save effect, the reconcile
  (`settleBaselines`) or `writePieceDirect`. (2) A `storage` listener
  (pieces' and the technique library's keys only; the active piece id is
  per tab on purpose) calls `runTabSync`, the one function that reads storage,
  asks `reconcileFromStorage` what to do (reload, add, remove, or merge by part with
  Pass 117's engine, never dropping either side's sessions) and applies it
  through `setPieces`/`setTechnique`; it never writes, the save effects do.
  (3) A piece **in use** (an unconfirmed Interleaved attempt, a running
  reassessment timer, an open settings draft; `isPieceBusy`) is never
  changed by another tab until idle. (4) A **lease** in `localStorage`
  (`createTabLease`) lets one tab at a time upload and look at the account;
  the others still follow storage. **If you add another place that writes a
  piece key, it must pass the guard** (or go through state and the save
  effect). See
  [Accounts-and-Backend.md](Accounts-and-Backend.md#several-tabs-of-one-browser-pass-119).
- `handleSavePiece` (`SettingsTab`'s "Save changes") additionally runs
  `migrateOrphanedProgress(piece, updated)` (`lib/chunking.js`, a later
  session) before persisting — reattaches any `piece.progress` entry whose
  chunk id an edit just regenerated (`totalMeasures`/`chunkMode`/
  `customChunkSize`) onto whichever current chunk best overlaps the same
  measures, rather than leaving it permanently orphaned. See
  [Algorithms.md](Algorithms.md#chunking) and
  [Data-Model.md](Data-Model.md#pieceprogress-keys-are-not-guaranteed-to-exist-in-the-chunk-set).
  **Since Pass 97**, the same save also decides what happens to the piece's split
  points when `totalMeasures`/`chunkMode`/`customChunkSize` changed
  (`splitPointsAfterStructureEdit`, `lib/chunking.js`) — confirming with
  `window.confirm` only when a split is actually lost; see
  [Algorithms.md](Algorithms.md#interaction-with-a-later-settings-structure-edit).
  Separately, `validateAndMigratePiece` (`lib/storage.js`) re-checks split points on
  every *load* (`validSplitPoints`) and clears any the piece's own chunk grid
  couldn't have produced — a different rule from the save-time one, see
  [Algorithms.md](Algorithms.md#load-time-self-heal-validsplitpoints-not-survivingsplitpoints).
  **Since Pass 91 (experimental v1), chained right after it**:
  `reassociateTroubleSpots(..., generateAllChunks(updated).practiceChunks)`
  (`lib/chunking.js`) — a second, spot-precise pass on top, since
  `migrateOrphanedProgress` alone can't tell a chunk id that's merely
  *reused* (still exists, now covers different measures) from one that's
  genuinely unchanged. See
  [Algorithms.md](Algorithms.md#focus-spots-v1).
- `editDraft` (+ `setEditDraftState`) — lives at the `App` level so
  navigating away from Settings mid-edit and back doesn't lose in-progress
  changes (it used to live inside `SettingsTab`, which unmounts on tab
  switch and silently discarded edits).
- `dayOverride` — lets the user browse other days in Today without changing
  which day is "actually" today; `null` means "follow real time."
  `getCurrentDay(piece, totalDays)` derives the real day from
  `piece.startDate` (day 1, editable on the Schedule tab) vs. today's date —
  not `piece.createdAt`, which is sort-order bookkeeping only. See
  Data-Model.md and Decisions.md#scheduling. **Since Pass 74**, `App.jsx`
  keeps both `realCurrentDay` (`= getCurrentDay(...)`, always the real day)
  and `currentDay` (`= dayOverride || realCurrentDay`, whichever day is
  being browsed) as two separate values, not one — anything that decides
  *when a chunk actually became due* (rescheduling, `ScheduleBanner`'s
  behind-count) must anchor to `realCurrentDay`; only what's rendered for
  the browsed day should use `currentDay`. Passed down as two distinct
  props for exactly this reason; don't collapse them back into one.
- `wizardOpen`, `switcherOpen`, `settingsEditing`, `activeTab`, `loaded`,
  `revivalModalOpen` — straightforward UI state.
- `interleaveRisk` (**Pass 29 follow-up**) — `{ chunkIds, day } | null`,
  reported up from `TodayTab` (via `onInterleaveRiskChange`) whenever
  Interleaved mode is actively showing an unconfirmed provisional session.
  `App.jsx` reads it to gate every place it owns that can navigate away
  (sidebar nav, the piece switcher, "Edit piece settings," finishing the "Add new
  piece" wizard) through one shared function,
  `confirmAndDiscardProvisional`/`guardLeavingInterleaved` — see
  [Decisions.md](Decisions.md#spaced-repetition--maintenance).
- **Technique practice (Pass 100): `technique`, its own state, never part
  of `pieces`.** Loaded in the same mount effect as pieces
  (`loadTechniqueFromStorage`, `lib/storage.js`) and saved by its own
  effect gated on `loaded` (`saveTechniqueToStorage`). Every change goes
  through `updateTechnique(updaterFnOrValue)`, which bumps
  `technique.updatedAt` — **never `setPieces`/`updatePiece`**. The
  `handleTechnique*` handlers (check off, log tempo, star scale/method,
  in-rotation and method switches, add/edit item, add custom method,
  change check octaves with keep/start fresh, and — since Pass 101 —
  un-check) wrap `lib/technique.js`; `TechniqueTab` calls them, and Master
  Agenda / Daily Practice get the card handlers as one
  `techniquePanelHandlers` bundle (Pass 102). Adding a scale, putting one
  back in rotation or switching it off, and importing a backup, also top up
  today's list (`topUpDayList`). `techniqueRepertoireKeys` is
  `useMemo(repertoireKeysFromPieces(pieces))` — every key of every active
  piece (Pass 103).
  - **Today's list:** one effect builds it whenever the saved list's date
    isn't `techniqueToday`, rolling unfinished tasks forward
    (`buildDayList`). `techniqueToday` has its own trigger, since nothing
    app-wide re-reads the date while the app is open: window `focus`,
    `visibilitychange` to visible, and a 60-second interval, each just
    re-reading `todayISODate()`. This is technique-only; every other
    screen's "today" is unchanged.
  - **Its own failure flag:** `techniqueStorageError` is separate from
    `storageError`, because the pieces save effect resets `storageError` on
    every run and would otherwise clear a technique failure (and vice
    versa). The existing storage banner shows while either is set.
- **Account sign-in, the automatic backup, restore, account settings and
  noticing other devices (Passes 109-118): all optional, all behind `authEnabled`**
  (`isBackendConfigured()`; false in tests, in a fresh checkout and on the live
  site before Pass 114, and then none of what follows renders or runs; the live
  site has had the connection settings since go-live). `authSession` is only
  `{ email, userId }` (the library holds the real session), kept current by one `onAuthStateChange` listener.
  The account library is downloaded only when something needs it. The
  persistence path is unchanged: pieces and technique are still written to
  `localStorage` by their own save effects, and **the upload is a separate
  step that only watches**:
  - **Where it hooks in.** A single `useEffect` on `[pieces, technique,
    loaded]`, **declared after both save effects** (so what it looks at is
    already saved on this device), in the block headed "Keeping the backup
    current (Pass 111)" in `App.jsx`. It works out what's waiting
    (`syncSnapshot`, no network), notes a piece that left `pieces` as deleted
    (`noteLocalDeletions`, so a deletion is something this session *saw*,
    never inferred from a piece being absent) and restarts a quiet-period timer
    (5 seconds, at most 60 after the first unsent change). Three more effects:
    sign-in / sign-out / account change (bumps `syncGenRef` so a run in flight
    stops, clears the timers and failure count, schedules a startup look);
    `online` / `focus` / `visibilitychange` listeners; and a 30-second clock
    while Settings is showing (for "Backed up 3 minutes ago").
  - **It only schedules.** What's waiting, how it's sent, what a refusal
    means, the retry gaps and every word shown are in `lib/accountSync.js` and
    tested there. Timers and listeners read refs (`syncLatestRef`), never
    state captured when they were set up.
  - **It never changes what this device holds.** The only thing it writes on
    this device is the device record (`measureone-account-sync`, filed under
    the account's user id). The held-piece banner reuses
    `.storage-error-banner`; the Account panel's status line is
    `describeSyncStatus`. Nothing goes through `setPieces`/`updatePiece`.
  - **Restore and Get changes (Pass 112)** are one flow, run by `openAccountFlow` /
    `applyAccountFlow` in `App.jsx` over `fetchAccountCopy`, `planAccountMerge` and
    `applyAccountMerge` in `lib/accountSync.js`. Unlike the upload it does change what
    this device holds (by adding or updating, never removing unless asked), and it
    saves the device record BEFORE any state changes (CLAUDE.md, "Accounts, sync and deploys").
  - **Account settings (Pass 113):** `openChangePassword` (the choose-a-password
    window in `mode="change"`) and `handleSignOutAll` in `App.jsx`, with their words
    and the sign-out result logic in `lib/backend.js` (`describeSignOutAll`). They
    touch no piece, technique data or device record.
  - **Change email and delete my account (Pass 130):** `openChangeEmail` /
    `openDeleteAccount` open `ChangeEmailModal.jsx` and `DeleteAccountModal.jsx`;
    `handleDeleteAccount` runs `deleteMyAccount` (`lib/backend.js`: password check by
    signing in again, then the `delete_my_account` database function, then a local
    sign-out) with `accountFlowBusyRef` held, and `emailLinkNotice` shows what the two
    links of an email change leave to say. All the deciding and wording is in
    `lib/backend.js` (`test/backend.test.mjs`). Neither touches a piece, technique data
    or the device record.
  - **Report a problem (Pass 132):** `ReportProblemLink.jsx` is a plain `<a href="mailto:...">` built by `reportProblem()`
    (`lib/reportProblem.js`, `test/reportProblem.test.mjs`) from only `window.location.hostname` and `navigator.userAgent`. It is
    on the welcome screen (`App.jsx`) and in its own `SettingsTab` panel just above the Danger zone. It touches no piece,
    technique data, storage or account, and it exists only once the app has loaded (a page that never loads shows none).
  - **Noticing another device's changes (Pass 116):** `requestCheck(trigger)` in
    `App.jsx` adds only the gates that need app state (signed in, first backup
    checked, and no upload run, manual backup or "Get changes" running) and hands the
    rest to `createAccountChecker` (`lib/accountSync.js`), which owns the throttle.
    The last light read is kept in `checkRowsRef` and re-sorted against the device
    record by `refreshSyncInfo` every time the status is refreshed, so the Account
    panel's extra line shrinks by itself. It reads only ids and revisions and applies
    nothing; a new trigger goes through `requestCheck`, never straight to
    `checkAccountChanges`.
  - **Parts in the device record (Passes 117, 118):** the record's entries carry
    `parts` (a fingerprint per part, never a copy of the data), the base the two
    merge engines compare against. A startup step (`withPartsRecorded`, called from
    `App.jsx`) records them for pieces that still equal their record;
    `withTechniquePartsRecorded` is built and tested but **`App.jsx` does not call it
    yet** (Pass 120). **Nothing in `App.jsx` calls either merge engine yet:** "Get
    changes" and Review still merge with the import path's own functions.
  - **The technique clock (Pass 118):** `lib/technique.js` has no clock, so
    `handleTechniqueComplete` passes `Date.now()` to `completeTask`, which stores it
    as the scale's `lastCheckedAt` along with a tempo. Any new place that logs a
    tempo must pass the time too.
- `storageError` (a failed `localStorage` write) and `exportReminderDue` /
  `exportReminderDismissed` (**Pass 12** — a day-plus since the last export,
  or since first use if never exported; `isExportReminderDue`,
  `lib/storage.js`) each drive their own dismissible banner above the main
  content. `exportReminderDismissed` is plain in-memory state, not
  persisted — a reload always re-shows a still-due reminder, so dismissing
  it is per-session, not a permanent "don't ask again."
- `NAV_BASE` — the sidebar, rendered directly (the old `navItems` /
  `REVIVAL_NAV_ITEM` splice is gone since Pass 88; revival lives inside
  Daily Practice). Order: Master Agenda (**Pass 18** moved it first),
  Technique (**Pass 101**, app-level, followed by a hairline `.nav-divider`),
  then the piece-scoped items. Pass 18 also renamed the `overview` entry's
  visible label to **"Piece Overview"**; its key and route stay
  `"overview"`, so every `setActiveTab("overview")` call site is
  unaffected. Every item's click goes through `guardLeavingActiveWork`.
- Backup: `handleExportClick` opens `ExportPiecesModal` (pick which pieces
  to include, then `downloadBackup` on that subset — not an all-or-nothing
  export); `handleConfirmExport` also records `saveLastExportedAt(Date.now())`
  (**Pass 12**), which is what clears the export-reminder banner above and
  resets its day-plus timer. `handleImportClick`/`handleImportFile` open
  `ImportPiecesModal`, and `handleConfirmImport` restores the selected
  pieces, matching by id or by name+composer so re-importing a backup
  updates an existing piece instead of duplicating it. **Since Pass 13**,
  it also re-derives each matched piece's ladder-state diff at confirm time
  and threads the resolved side (automatic, or the user's pick from the
  modal's divergence chooser) into `mergeImportedPiece`'s `ladderChoice`
  parameter — see [Algorithms.md](Algorithms.md#import-merge). **Since
  Pass 104**, both modals also have a "Technique library" row (export: on
  by default; `downloadBackup(subset, technique)` adds a separate
  `technique` block). On import, `readBackupTechnique` reads the block
  (`importTechnique`/`importTechniqueInfo` state), and `handleConfirmImport`
  merges it with `mergeImportedTechnique` through `updateTechnique`, then
  tops up today's list. A file with only a technique library can be
  exported and imported.

`chunkSet` and `timeline` are `useMemo`'d off `piece` — pure derivations,
never stored in `piece` itself. Schedule-related state that must persist
(like the reschedule marker) goes on `piece` as input data, and the
derivation recomputes from it on every render where `piece` changed.
**Since Pass 75's follow-up**, `timeline` itself is actually three chained
`useMemo`s, not one: a `rawTimeline` (`getEffectiveTimeline`), then
`realCurrentDay` (needs `rawTimeline.days.length`), then the real `timeline`
(`withLiveReviewStatus(rawTimeline, piece, realCurrentDay)`) — split this
way to break what would otherwise be a circular dependency (`timeline`
needs `realCurrentDay` to mark stale reviews, but `realCurrentDay` needs
`rawTimeline`'s day count).

- **Pass 39**: one more `useEffect`, scoped to the active piece only —
  watches `[loaded, piece, chunkSet, timeline, settingsEditing]` and, for a
  `scheduleMode: "minutes"` piece past its own day count but not yet
  learned, calls `updatePiece` with `computeMinutesModeAutoExtend`'s patch
  (`lib/scheduling.js`). Self-limiting by construction: applying the patch
  always grows `daysToLearn` past the piece's real elapsed day, so the next
  run of the same effect finds nothing left to do. Skipped while
  `settingsEditing` is true, so it can't write underneath an in-progress
  Settings edit. See [Algorithms.md](Algorithms.md#detecting-that-a-piece-has-run-past-its-plan).

## Design tokens

CSS custom properties on `.measureone-app`: `--paper`, `--paper-card`,
`--ink`, `--ink-soft`, `--ink-faint`, `--line`, `--brass`/`--brass-deep`
(primary accent), `--teal` (easy/confident/positive), `--brick`
(hard/needs-work/danger). Fonts: Fraunces (headings), Inter (body/UI), IBM
Plex Mono (numbers). See [UX-Principles.md](UX-Principles.md) for the intent
behind this system, not just the token names.

## Module layout (the old "Suggested refactor" — now done)

The single-file `App.jsx` was split into `lib/` (pure functions, no JSX) and
`components/` (everything with JSX) along the lines this section used to
propose — see "File structure" above for the resulting tree. It was done
incrementally, one module at a time, with a build and a manual browser pass
through the affected screens after each move; the commit history has one
commit per module for exactly this reason, so `git log -- src/` is a
reasonable changelog of how the split happened if that's ever useful.

A few decisions made along the way that weren't spelled out in the original
plan:
- Two generic modules were added that the original plan didn't call out:
  `lib/utils.js` (cross-cutting helpers like `clamp` and formatting, needed
  by more than one of chunking/scheduling/confidence) and
  `lib/constants.js` (single source of truth for values like
  `EFFORT_TO_MIN` and `DIFFICULTY_META` that both `lib/` and `components/`
  need — centralizing them avoids the exact kind of accidental divergence
  [Research.md](Research.md) warns about).
- `ChecklistItem`, `DayChecklist`, `FocusPanel`, `SectionRunThroughPanel`,
  `ReassessPanel`, `SplitChunkPanel` (Pass 97), and (since Pass 22) `WeekView` — all consumed only by
  `TodayTab` — live under `components/tabs/today/` rather than flat in
  `components/tabs/`, to keep that cluster visually grouped.
  `RandomStartPanel` (originally consumed only by the now-deleted
  `RevivalTab`; **since Pass 21** `MasterAgendaTab` also imports it
  directly for the Maintenance-due tab's random-start pool, and **since
  Pass 57** `TodayTab` imports it directly too, for its own ordinary,
  non-revival "Random start" panel) got the same treatment under
  `components/tabs/revival/` — the directory name now describes its
  origin, not its only consumer. `ReassessSequencePanel` (Pass 87) lives
  in the same directory, consumed only by `TodayTab`'s revival branch.
- The CSS string stays in `App.jsx` — splitting components into files
  doesn't change that styling is one global stylesheet regardless of where
  the JSX referencing a class name lives (see
  [UX-Principles.md](UX-Principles.md)); moving it to its own
  `src/styles.js` would shrink `App.jsx` further but wasn't done as part of
  this pass.

**Still open**, deliberately not part of this refactor: renaming
practice-chunk `kind: "section"` to something like `"chunk"` — it still
collides in name (not in code, just in a human's head) with
`piece.sections`. See
[Data-Model.md](Data-Model.md#practice-chunks-vs-sections-vs-transitions-vs-combos-vs-run-throughs)
and [Roadmap.md](Roadmap.md).
