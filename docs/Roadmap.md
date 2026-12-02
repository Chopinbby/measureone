# Roadmap

> **Purpose:** What's built, what's next, and in what priority order — kept
> current rather than treated as a historical log (that's [Decisions.md](Decisions.md)'s
> job).
> **Audience:** Anyone deciding what to work on next — future-you, collaborators,
> future Claude Code sessions picking up unprompted work.
> **Scope:** Feature-level status and priority. Not the reasoning behind past
> decisions (see [Decisions.md](Decisions.md)) and not open design questions
> without a clear feature attached (see each doc's own "Open Questions").
> **Related:** [Decisions.md](Decisions.md) · [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md) ·
> [Research.md](Research.md)
> **Update when:** A roadmap item ships (move it to "Done" or delete it and
> note it in [Decisions.md](Decisions.md) if the reasoning is worth keeping),
> or priority changes.

## Done

Setup wizard, chunking/timeline engine, Piece Map (**since Pass 50** its
grid is filtered to base practice chunks only, running the piece's full
length with no gaps and no transition/combo tiles; a "Related chunks"
field in the chunk-detail modal reaches those instead, as clickable links
that open each one's own detail in turn), Daily Practice (timer,
reps/BPM/effectiveness logging — **since Pass 22** also a read-only "Week"
view alongside Day view/View all, see
[Decisions.md](Decisions.md#ux) — **and, in a later session, genuinely
forward-looking once a piece is past its bounded plan**: `computeDueOnDate`
(`lib/maintenance.js`) shows each of the next few days' own newly-due
reviews instead of the flat "today only" placeholder the week view used to
fall back to; **since Pass 23** a free-text note per
chunk, editable inline during logging, not just from the Piece Map), Progress
tab (rolling-window consistency, consistency heatmap, actual-vs-planned,
**since Pass 51** an estimated-vs-actual practice time panel (every
recently-practiced chunk/transition/combo/section-run-through, paired
against `EFFORT_TO_MIN`-based estimate — see
[Decisions.md](Decisions.md#scheduling)), projected finish (a calendar
date, not a bare day-number, as of a later session), tempo trend,
effectiveness calibration — plus, as of Pass
20, confidence-by-difficulty, folded in when the separate Analytics tab was
removed; see [Decisions.md](Decisions.md#ux). The other folded-in panel,
recurring-material payoff, was removed again in Pass 32b — pure display
removal, the underlying scheduling-effort discount is untouched), multi-piece
support, rescheduling (**since Pass 21** also a multi-piece "Reschedule all"
from Master Agenda, plus "Pick a random piece to practice" and a
maintenance-due random-start panel — see
[Decisions.md](Decisions.md#scheduling); a piece whose remaining work
doesn't fit the days left now offers a concrete way out inline — extend the
target date, or extend the plan directly in "minutes per day" mode — rather
than just a warning, see [Decisions.md](Decisions.md#scheduling); **since
Pass 46–48**, the Timeline tab shows completion states and its own
reschedule entry point, Daily Practice has an alternative "go to the
earliest unfinished day" action alongside Reschedule, a fully-rescheduled
day collapses instead of showing its stale task list, and rescheduling the
same piece more than once now correctly chains through its whole history
instead of losing what an earlier reschedule had placed — see
[Decisions.md](Decisions.md#scheduling); **since Pass 74**, reschedule and
the schedule banner anchor to the real current day rather than whichever
day is being browsed, and a confirmed reschedule lands the user back on
today automatically; **since Pass 75**, the fully-rescheduled-day collapse
also applies to Week view and Master Agenda (previously Day view/Timeline
only), and a review whose due date has passed no longer sits on its
original day looking like a still-open task once it's already live on
today's screen — see [Decisions.md](Decisions.md#scheduling) and
[Decisions.md](Decisions.md#open-questions)), section
run-throughs (**since Pass 49** a repeating due/locked-preview gate, not a
one-time unlock — see [Decisions.md](Decisions.md#scheduling)), reference
recordings and (**since Pass 24**) reference documents (sheet music PDFs,
fingerings — same shape and pattern as recordings; see
[Data-Model.md](Data-Model.md#the-piece-object)), multi-movement works
(movements as self-contained sibling pieces sharing a `workId` — see
[Decisions.md](Decisions.md#multi-movement-works)), backup export/import,
`computeConfidenceAsOf` (used by Progress's "most improved" stat), Revival
(MVP slice — entry flow, base-chunk reassessment reusing
`manualConfidence` (transitions were also individually reassessed
through Pass 88; narrowed to base chunks only on a same-session
follow-up — see [Decisions.md](Decisions.md#revival)), manual flagging (a boolean `weakSpot` at the time;
merged into Pass 6's tri-state rough/lost `progress[id].flag` — see
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#post-run-through-logging);
**as of Pass 54, only settable from ordinary Piece Map, not from
revival's own reassessment pass** — see [Decisions.md](Decisions.md#revival)),
revival plan generation, tempo ladder (**since Pass 55** its starting
point is collected as a straight BPM value, not a percentage of target,
both at revival entry and mid-revival), random start generator, memory
anchors — see [Decisions.md](Decisions.md#revival) and
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md)).

Explicitly **not** part of that Revival slice, and still not built:
Maintenance mode, Performance Preparation mode, automatic lifecycle-state
detection (Learning / Performance Ready / At Risk / etc.), cross-piece
repertoire health dashboards, and reading/memory/technical diagnosis
tagging beyond the manual flag. See
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md) for where these fit.

Pause/Archive (`piece.status`, set from Settings — pulls a piece off the
Master Agenda and suppresses "behind schedule," with no change to how
confidence decays; see
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#pause--archive-built)) —
this is **not** Maintenance mode above, just a manual visibility toggle.
Pause is unconditional, still scoped to "take this off my daily agenda"
regardless of plan state. **Archive is not, as of the same session as Pass
43/45**: it's now disabled until `isPlanActuallyComplete` says the piece's
plan is actually finished (see
[Decisions.md](Decisions.md#lifecycle)) — a real gap this opened is that a
piece genuinely abandoned mid-plan (not finished, never going to be) can't
be archived under this rule. **Decided, in a later session, on direct
request: leave it as-is** — Pause stays the answer for an abandoned piece,
no separate Archive path built; see
[Decisions.md](Decisions.md#open-questions).

**Since Pass 29**, Daily Practice has a fourth view mode, **Interleaved
practice** — rotates chunks that have graduated past Stabilizing
(settling/holding), reusing the existing logging path; a "skip" action
saves time without marking a day done or touching the ladder; an
auto-classified soft-miss/fail logged mid-rotation is saved
**provisionally** (real reps/BPM, ladder untouched) until confirmed or
discarded, since interleaved retrieval often looks rougher than blocked
practice while still being more effective. Leaving Interleaved mode with
an unresolved provisional now warns and discards on confirmation. **Since
Pass 69**, the mode needs two graduated chunks to unlock (not one — a
single chunk can't rotate against anything), rotation duration is graded
by the current chunk's own difficulty (2/3/4 minutes for easy/medium/hard,
not a flat 4), and the eligible pool is scoped to every graduated chunk in
the whole piece rather than just whatever the currently-viewed day happens
to schedule. See
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#interleaved-practice-mode-built-pass-29)
and [Decisions.md](Decisions.md#spaced-repetition--maintenance).
**Since Pass 30**, Piece Map also surfaces a live-derived "tempo climbing"
nudge (a tile marker plus a modal suggestion, +15–30 BPM) when a chunk's
recent sessions show a real upward BPM trend — no new persisted state,
suggestion overlay only, doesn't touch scoring or the ladder. See
[Algorithms.md](Algorithms.md#tempo-climbing-nudge-pass-30).

**Since Pass 31**, the per-chunk dynamic method-suggestion tip
(`suggestMethods()`) is gone, replaced with static instructional copy in
`ChecklistItem` — see
[Product-Principles.md](Product-Principles.md#recommend-the-highest-impact-next-action).
**Since Pass 38**, the Overview "Start/Continue revival" button is
promoted to a `primary-btn`, and revival-mode copy across Overview, the
Revival tab (retired by Pass 88 — see below), and Master Agenda was
reworked to read less clinically — see [Decisions.md](Decisions.md#revival)
for what that dropped (why a revival was started, or when the piece was
last played, is still surfaced nowhere).

**Since Pass 32a**, the sidebar piece switcher is user-reorderable
(persisted `piece.sortOrder`, up/down controls per row, whole-work blocks
move together) — see [Decisions.md](Decisions.md#ux) and
[Data-Model.md](Data-Model.md#the-piece-object).

**Since Pass 42**, there's a first cross-piece summary: `AllPiecesTab`, one
row per piece (progress %, confidence %, days since last touched, time
practiced *this week*) plus a this-week-total stat, a 14-day cross-piece
consistency heatmap, and a "Back to {current piece}" button — reached via
a "View all pieces" button on Progress rather than a new `NAV_BASE` entry.
See [Architecture.md](Architecture.md) for the component and exactly which
functions it calls, and [Decisions.md](Decisions.md#cross-piece-views) for
the scope/placement reasoning, why confidence here can drift slightly from
other screens for an overdue piece, and why "time practiced" is scoped to
the current week rather than all-time. This is *not* the "cross-piece
repertoire health dashboards" item mentioned above under Maintenance mode
— no lifecycle-state detection, no health scoring, just a summary table
and a heatmap. The consistency view was originally deferred out of the
first version as new-aggregation-logic-from-scratch (see Decisions.md);
it was built once actually requested, reusing each session's `loggedDate`
rather than writing anything genuinely new to the confidence/scheduling
engine.

**Since Pass 56**, a Cold-Start check: once every section's own
single-section run-through has been logged at least once, the app offers
a periodic, escalating nudge (3, 7, 14, 28, ... days since anything was
logged on the piece) to play the whole thing through cold — no warm-up —
and log average BPM plus free-text notes. Log-and-display only; nothing
computes off the result yet. See
[Algorithms.md](Algorithms.md#cold-start-check) and
[Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#cold-start-check-built-pass-56).

**Since Pass 57**, Daily Practice has its own `RandomStartPanel` —
`RandomStartPanel` (previously Revival/Master-Agenda-only) pooling every
chunk/transition/combo in the current piece with 2+ logged sessions, so a
practice session doesn't always start from the same place. Hidden below
2 qualifying entries.

**Since Pass 58**, Progress has a piece-level "Overall confidence" stat —
an effort-weighted average of `computeConfidence` across every practice
chunk, with its own manual override (same escape-hatch pattern as
per-chunk `manualConfidence`). Connected to Pass 56's Cold-Start check as
a same-session follow-up: completing a Cold-Start log now offers a short,
optional "rate the piece overall" prompt. See
[Algorithms.md](Algorithms.md#overall-piece-confidence-pass-58) and
[Decisions.md](Decisions.md#overall-piece-confidence). This is a
different question from item 2 below ("a genuinely *learned*... model") —
that item is about *deriving* the scheduling constants from real data;
this stat is a display rollup of the existing hand-tuned
`computeConfidence`, not a new model.

> Passes 59-82 shipped a substantial amount (the tempo ratchet and
> maintenance-mode pinning mentioned in the backlog item below, Holding's
> tempo-floor retirement, revival reassessment's difficulty-reassess
> button and per-chunk timer, Interleaved-mode refinements, and more —
> see `git log` and the one-line pass list in [CLAUDE.md](../CLAUDE.md) for what
> actually landed) but this "Since Pass N" list wasn't kept current
> through that stretch. Not backfilled here, to avoid reconstructing history
> from a summary rather than from having done the work (CLAUDE.md's pass list
> does the same for Passes 76 to 82). Treat a jump in pass numbers below as
> a documentation gap, not evidence that nothing happened in between.

**Since Pass 83**, both "Start revival" entry points (`OverviewTab`'s
title-card button and its own auto-trigger banner) are disabled until a
piece's plan is actually complete (`isPlanActuallyComplete`), and all
three of `computeRevivalTriggers`' auto-trigger conditions are gated the
same way — not just the 60-day staleness one, extended to the other two
once reviewing the staleness fix live surfaced the identical
contradiction for them. A new `computeAbandonedPlanReminder`
(`lib/scheduling.js`) covers the piece this gate now excludes from
revival messaging: an active, non-revival piece with real practice
history gone 14+ days quiet, still with real work left in its plan, gets
its own Overview banner (Reschedule / Pause actions) instead, escalating
in flat weekly steps (14, 21, 28, ...); Master Agenda gets an equivalent
aggregate banner for the subset whose entire plan calendar has run out.
See [Algorithms.md](Algorithms.md#the-abandoned-plan-reminder-pass-83),
[Algorithms.md](Algorithms.md#revival-auto-triggers-pass-7-gated-on-plan-completion-since-pass-83),
and [Decisions.md](Decisions.md#revival). **This substantially — but not
fully — resolves the "gate revival entry behind maintenance" item in the
priority-ordered backlog below and in
[Decisions.md](Decisions.md#open-questions):** it fixes the practical
contradiction without needing the persisted piece-state that item
originally assumed, but gating on `isPlanActuallyComplete` as a
substitute has a newly-surfaced consequence for a piece "finished away
from the app" that was never fully logged in-app — see that Decisions.md
entry for the gap.

> Passes 84-88 shipped a substantial amount too — the Daily Practice
> rename, a real disabled-state for `.ghost-btn`, Piece Map's difficulty
> icon, and, biggest of all, **Revival losing its standalone tab
> entirely**: Pass 87 retired `PieceMapTab`'s shared `sequentialMode`
> embed in favor of a dedicated `ReassessSequencePanel`, and Pass 88
> deleted `RevivalTab.jsx` outright, folding the whole reassessment/plan
> flow into Daily Practice itself (rendered only while a revival is
> active, same "mode within a tab, not a standing nav entry" precedent
> Interleaved mode already set) — plus several same-session follow-ups on
> direct request (the tempo-ladder-starting-point control relocating more
> than once before settling back in Settings; per-card reassess buttons
> replaced by one shared bottom panel; the reassessment sequence itself
> narrowed to base practice chunks only, not transitions). See
> [Decisions.md](Decisions.md#revival) (and the one-line entries in
> [CLAUDE.md](../CLAUDE.md)'s pass list) for the full detail this list
> wasn't kept current enough to carry — same gap, same reason, as the note
> above.

**Since Pass 89**, introduction order within `computeTimeline` is
difficulty-first, not raw measure order: hard chunks and their immediate
measure-neighbors move to the front of the introduction queue, ahead of
easier material that comes earlier in the piece — so a hard passage late
in a piece gets more total practice runway before the plan's deadline,
at the deliberate cost of "day one" no longer always meaning the piece's
literal opening measures. **Since Pass 90**, a separate, broader
daily-workload smoothing pass replaces the old reviews-only version:
introduction, transitions/combos, and Tier 2 reviews are all balanced
together against a scheduleMode-aware load band, settling once every day
is in-band rather than chasing a perfectly even load. **Same-session
follow-up**, once rescheduling was checked against Pass 89's reorder: a
neighbor-detection bug specific to a rescheduled remainder (a chunk could
look adjacent to a hard chunk purely because whatever used to sit between
them had already been practiced and dropped out of the list) was found
and fixed. See
[Algorithms.md#timeline--scheduler](Algorithms.md#timeline--scheduler)
and [Decisions.md](Decisions.md#scheduling) for both.

**Same broader session**, on direct request: Daily Practice can now show a
read-only card for something genuinely completed on a day whose live
schedule no longer lists it there (an item Pass 90's smoothing relocated,
or a review whose due date has since advanced past that occurrence) — the
underlying session record was never actually lost, but the day-by-day
views only ever showed the *current* live projection until now. Scoped to
Daily Practice only for now; Timeline/Week view/Master Agenda don't render
individual item cards today, only rolled-up range badges, so extending
this there is a distinct, larger change. See
[Algorithms.md#historical-cards-on-daily-practice](Algorithms.md#historical-cards-on-daily-practice)
and [Decisions.md](Decisions.md#ux).

**Since Pass 91 (experimental v1)**, a **focus spots** mechanism: flag a
specific passage inside a practice chunk (measure-position-validated, a new
Wizard step and a matching Settings toggle) that needs slow, minutes-based
drilling before it joins the chunk's normal reps/BPM tracking. A spot
flagged at setup holds its whole chunk back from introduction entirely; one
added later from a chunk's own Daily Practice card never pulls an
already-scheduled chunk back off the plan. A dedicated practice card gates
on a minimum practice time (`piece.troubleSpotDefaultMinutes`, default 5)
before it can be logged or resolved — a countdown timer, not just a
suggestion. Marked experimental/v1 deliberately: no Settings-side spot
management list, and focus-spot minutes don't yet feed any cross-piece
"time practiced" total — see
[Decisions.md](Decisions.md#focus-spots-v1) for the full scope-fence and
[Algorithms.md](Algorithms.md#focus-spots-v1) for the mechanism.

**Passes 92-96 were a maintenance/polish arc, not backlog items** —
worth naming here so a jump from Pass 91 straight to Pass 96 elsewhere in
this doc doesn't read as a documentation gap the way the Pass 59-82/84-88
jumps above do. **Pass 92** consolidated the four day-list surfaces' own
separate "nothing left here" checks (`items.length`/`isDayFullySwept`/
`staleReviewIds`) into one shared `classifyDayEmptyState`
(`lib/scheduling.js`): every surface now shows exactly "Tasks
rescheduled" or "Nothing scheduled." for an empty day, the staleness-
specific notes ("Now due — see today," etc.) are gone, Timeline gained a
real empty-day fallback it never had, and Timeline/Week view stopped
special-casing rest days with their own label. **Pass 93** split Settings
into app-wide settings (Pieces, Backup & restore) and a separate "Edit
piece settings" page reachable from the sidebar on every tab, and fixed a
real data-loss bug found in the process: Save used to write the edit
form's whole draft back over the live piece, silently undoing anything
that changed elsewhere while the form was open. **Pass 94** was five
small UI fixes: one shared CSS rule for form-control widths (replacing
scattered inline patches), an exit path for Interleaved mode, the
schedule banner's catch-up button hidden while already on that day, modal
footer spacing, and the obsolete "Tempo ratchet" editor removed from
`LadderConfigEditor` (the field it edited had been unreachable UI since
Pass 59's gap-proportional ratchet replaced it as the live mechanism).
**Pass 96** redesigned the Piece Map chunk card: a new Focus spots
column next to Related chunks, each spot linking into Daily Practice —
an open spot to its practice card, a resolved one to the chunk's next
scheduled day, or plain text mid-revival. **Pass 97** let a learner split
a too-dense chunk into two independent chunks from Daily Practice (a "Split a
chunk" panel below Reassess; confirm-and-no-undo; history copied to the
second half, not double-counted; reschedule history preserved; a split pair
drawn together on Piece Map), with rules for what a later Settings edit or a
mismatched backup import does to existing splits. See
[Decisions.md](Decisions.md#scheduling),
[Decisions.md](Decisions.md#ux), and
[Decisions.md](Decisions.md#focus-spots-v1) for the full detail (Passes
92, 94, and 96's own decision entries respectively; Pass 93's own entry
sits earlier in [Decisions.md](Decisions.md#ux), just above Pass 94's;
Pass 97's is [Decisions.md](Decisions.md#splitting-a-chunk-pass-97)).

**Technique practice (Passes 98–104)** — daily scales and arpeggios: a
Technique page (Today / Library / Methods), the same daily panel on Master
Agenda and every piece's Daily Practice, piece keys that tag and pace
"Repertoire in this key" scales, and technique data in backups. App-level
data, never part of a piece. See [Technique-Practice.md](Technique-Practice.md)
(including what shipped differently from the brief) and
[Decisions.md](Decisions.md#technique-practice).

**Accounts and backend, Phase 1 (Passes 105–114)** — an optional,
invitation-only account (Supabase) that keeps a checked copy of every piece and
the technique library, so losing a browser no longer means losing everything.
This browser's copy stays the working copy; signed out, the app is exactly as
before. Built: sign-in and invite and reset links (109), a first backup checked
by reading it back (110), every later change sent by itself (111), restore on a
new device, "Get changes" and settling a piece changed elsewhere (112), change
password and sign out of all devices (113), and go-live (114): a separate
production project, a security script (`scripts/check-rls.mjs`, 37 checks then, 43 since Pass 130, run
on both projects) and the two Vercel Production settings. Live since
2026-10-10, with the owner's own account (backed up, and restored on a phone)
as the only one for now. See
[Accounts-and-Backend.md](Accounts-and-Backend.md) (including
[Setup (production project)](Accounts-and-Backend.md#setup-production-project))
and [Decisions.md](Decisions.md#accounts-and-backend). Since 2026-10-12 a free
daily backup of the account database runs into a private repository (see
[Backups of the account copy](Accounts-and-Backend.md#backups-of-the-account-copy-2026-10-12)).

**Accounts and backend, Phase 2 (Passes 115–123 and 126; 115 live since 2026-10-14, 116 to 118 since 2026-10-15, 119 since 2026-10-18, 120 since 2026-10-19, 121 since 2026-10-23, 122 since 2026-10-25, 122b since 2026-10-27, 123 since 2026-10-28, 126 since 2026-10-31)** — changes arriving from
other devices, and the app staying safe while they do. Built: "same" and "changed"
made trustworthy (an upload notes what it is about to send, so a lost confirmation no
longer reads as a conflict; sessions are compared by content; the technique library's
last-changed time no longer counts as a change) (115); the app **notices**, quietly,
that another device changed something, with one added line in the Account panel (116);
two merge engines that merge **by part** instead of by whole piece, one for a piece and
one for the technique library (117, 118); every tab of one browser kept in step, with
only one tab doing the account work (119); changes from other devices arriving **by
themselves**, behind a per-device switch that is **off by default**, with the check
running every minute (120); a piece held because both devices changed the same part
asking **one plain question per part** in Review (121); and a piece deleted on one
device **deleted everywhere**, practice included, with a 30-day "Recently deleted" and a
"Keep it" (122, the owner's rule of 2026-10-23). **Pass 122b (live):** what a person
leaves unticked in Get changes or Restore is remembered, with one "Ask me again" button
to take it back; a name match with no composer is only "maybe the same piece"; the order
of the piece list follows the person between devices, **the most recent reorder winning
as a whole list**; and a piece held by a refused upload gets Review's plain questions.
**Pass 123 (live):** the app opens with no connection after one visit with one, through a small
hand-written service worker, and the Account line says "Working offline" when the browser
reports no connection; swapping one file turns the worker off everywhere (DEPLOYMENT.md).
Alongside, a scheduler fix: a chunk done earlier than the day a reschedule places it on is
no longer owed there (a state only merged copies can reach). **Pass 126 (live since 2026-10-31):** the
owner's 2026-10-15 decision, "the most recent change wins, item by item", for single-value settings (the
name, the target date, the notes and the others on her approved list): the later change keeps its value and a
quiet line in the Account panel says so; practice logged on both devices is combined, never chosen between.
Still held and asked about in Review: collections (recordings, documents, section lists and the like), the
chunk layout against practice, and two changes at the very same moment. The same pass closed a hold that a
reconnecting phone caused (an upload now waits for a fresh look at the account), stamped the dates "Reschedule
all" moves, and deleted Review's old practice-record question. **Not built yet:** turning the switch on by
default after a real-use trial (124; **on 2026-10-28 the owner chose to wait with the flip until Phase 3**).
"Always keep both" as a remembered answer, and size and schedule travelling together, have no owner. The first live sighting after the Pass
118 deploy, a technique library held as "changed on another device" that cleared with
nothing to merge, is [Pass 118 open item 9](Decisions.md#open-questions). See
[Accounts-and-Backend.md](Accounts-and-Backend.md#same-and-changed-you-can-trust-pass-115),
[Decisions.md](Decisions.md#accounts-and-backend) and
[Algorithms.md](Algorithms.md#merging-by-part-pass-117).

## Immediate next action

Nothing in the backlog is singled out here. The previous occupant — "fold
Analytics into Progress and remove the Analytics tab" — **shipped in Pass
20** (see the Done section above and
[Decisions.md](Decisions.md#ux) for the pinned-down panel placement).
Pick the next thing from the priority-ordered backlog below rather than
assuming this section is stale. **The one thread already in motion is the
accounts work (Phase 2):** Passes 120 to 123 and 126 are built and live (126, the most recent change wins item by item, was built on 2026-10-29 and **merged on 2026-10-31**: see [Decisions.md](Decisions.md#accounts-and-backend), "Pass 126 build"), and the one pass the docs still name is 124 (turning the automatic switch on by default; on 2026-10-28 the owner chose to wait with the flip until
Phase 3, so it is not scheduled, and it is only ever built on her word). The owner's 2026-10-15
"the most recent change wins, item by item" decision is built for single-value settings (Pass 126);
collections, whole shapes, the chunk grid and a tie are still asked; see backlog
item 5 and [Decisions.md](Decisions.md#open-questions), "When two copies disagree".

## Priority-ordered backlog

1. **Practice journal** — free-text notes per *session* (distinct from
   `piece.notes`, about the piece as a whole, and from the **now-built**
   Pass 23 per-*chunk* note in `piece.memoryAnchors` — labeled "Notes,"
   editable inline from `ChecklistItem` or the Piece Map. A chunk note is
   one persistent string per chunk, shown the same way regardless of which
   session it was written during or after; this item is still about a
   note tied to one specific logged attempt, which nothing currently
   captures. Not started.
2. **Long-term / maintenance scheduling** — what happens after a piece is
   "learned." **Fully designed; the stage-math engine is built and live**:
   a continuous spaced-repetition ladder (Stabilizing → Settling →
   Holding) that every chunk/transition/combo now actually advances
   along, driven by a three-tier session outcome (full pass/soft
   miss/real fail) with a per-chunk `practiceBPM` ratchet — **gap-proportional
   as of Pass 59** (`ladderConfig.tempoRatchet`), with a "tempo maintenance
   mode" pinned-rate substitution once close to target (Pass 60), replacing
   the original flat step (now the fallback for a chunk with no
   `targetBPM`) — and **Holding's own tempo floor retired outright as of
   Pass 61**, replaced by a periodic rep-only harder check
   (`progress[id].holdingReviewCount`)
   (`computeLadderAdvance`, `src/lib/ladder.js`, called from
   `handleLogSession` on every logged session) — see
   [Data-Model.md](Data-Model.md#the-piece-object) and
   [Algorithms.md#session-outcomes--the-maintenance-ladder](Algorithms.md#session-outcomes--the-maintenance-ladder).
   **The Tier 1/Tier 2 split placing review during the front-loaded
   introduction window is also built** (`computeTimeline`,
   `src/lib/scheduling.js` — see
   [Algorithms.md#timeline--scheduler](Algorithms.md#timeline--scheduler)
   rule 4). **Since Pass 90, the budget-contention part of that story is a
   separate, broader mechanism**: daily-workload smoothing now covers
   introduction, transitions/combos, and Tier 2 reviews together against a
   scheduleMode-aware load band, replacing what used to be a narrower
   pass that could only ever relieve an overloaded day by moving reviews —
   see [Algorithms.md#timeline--scheduler](Algorithms.md#timeline--scheduler)
   rule 5 and [Decisions.md](Decisions.md#scheduling). **Post-run-through logging is also built**: the consolidation-day
   checklist captures a stop count, and the Piece Map's rough/lost flag
   demotes a chunk's ladder stage and pins its next review to today (see
   [Repertoire-Lifecycle.md#post-run-through-logging](Repertoire-Lifecycle.md#post-run-through-logging)).
   **Revival's three independent auto-triggers are also built** (Pass 7):
   stop count > 5 on a run-through, a combo or 2+ regular chunks flagged
   lost, or 60+ days since anything logged — any one offers a revival from
   Overview rather than requiring the learner to remember to start one
   themselves (combo escalation *within* an already-triggered revival was
   already built separately — see
   [Repertoire-Lifecycle.md#revival-auto-triggers](Repertoire-Lifecycle.md#revival-auto-triggers)
   for both). **Since Pass 83, none of the three fires unless the piece's
   plan is also actually complete** (`isPlanActuallyComplete`) — see the
   note on this same page above and [Decisions.md](Decisions.md#revival).
   The live "what's due" query that works *beyond* the current
   plan's bounded length (Pass 8, `computeDueReviews`) surfaces in both
   Master Agenda and the per-piece Today tab, suppressed for
   paused/archived pieces and pieces mid-revival. **"What does learned
   mean" (Stage 3) is now resolved *and* implemented, not just resolved
   (Pass 39)**: `isPieceLearned(piece, chunkSet)` (`src/lib/ladder.js`)
   finally queries "is every chunk's stage at Holding" — it's a live
   derivation, not a persisted piece-level state, and it's already
   load-bearing: `isPlanActuallyComplete` (`src/lib/scheduling.js`) reads
   it to decide whether a `scheduleMode: "minutes"` piece should keep
   auto-extending its own plan or finally read as complete, and the same
   function replaced the old calendar-only "has this piece run past its
   plan" check everywhere that question is asked (Daily Practice, Master
   Agenda, the schedule-behind banner, bulk "Reschedule all" eligibility).
   See
   [Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built](Repertoire-Lifecycle.md#stage-4--maintenance-mostly-built)
   and [Decisions.md](Decisions.md#scheduling) for the mechanics. There is
   still no first-class *persisted* "learned" state on `piece` itself —
   `isPieceLearned` stays a live derivation — but **as of Pass 83, that no
   longer blocks "gate revival entry behind maintenance"** (the live
   `isPlanActuallyComplete` derivation was enough to fix that item's actual
   contradiction — see [Decisions.md](Decisions.md#revival)), **and the
   manual Settings transition this once needed for a piece "finished away
   from the app" is now built too** (a later session,
   `piece.markedLearnedElsewhere` — "Mark as learned elsewhere" — an
   unconditional override `isPlanActuallyComplete` checks first, so setting
   it unlocks Archive/Start revival/the Continue-maintenance relabel at
   once, no persisted `piece.stage` field needed after all); see
   [Decisions.md](Decisions.md#open-questions) for the full resolution.
   Repertoire rotation (multiple pieces
   competing for daily practice time while in maintenance) remains
   genuinely undesigned — see
   [Repertoire-Lifecycle.md](Repertoire-Lifecycle.md#stage-5--repertoire-rotation-not-built).
3. Printable/exportable reports, teacher mode, calendar integration —
   explicitly deprioritized until adaptive scheduling (above) is solid.
4. A genuinely *learned* (not hand-tuned) confidence/interval model — see
   [Research.md](Research.md) for what groundwork this needs first. Gated on
   having enough session history to tune against.
5. **Accounts and backend, Phases 2 and 3** — Phase 1 (an optional account
   that keeps a checked copy of every piece and the technique library, restore,
   account settings, live since Pass 114) is Done above, and **Phase 2 is built apart from one parked pass** (Passes 115 to 123 and 126, Done above). Still to build in **Phase 2**: turning other devices' changes on by default after a real-use trial (124; the owner chose on 2026-10-28 to wait with the flip until Phase 3). Pass 126 (merged 2026-10-31): the most recent change wins item by item (a deletion, the piece's place in the list and every single-value setting follow it; collections, whole shapes, the chunk grid and a tie are still held and asked about). No owner yet: "always keep both" as a remembered
   answer, and size and schedule travelling together. **Phase 3**, other people's
   accounts, is **designed (Pass 127, 2026-10-31); Passes 128 to 133 and 135 are built (135 live in production since 2026-11-14), 134 is done by the owner's word (2026-11-12), and 124 is not built.** The owner's answers:
   invitations first and open sign-up later as two go-lives, her own web address, 13 and
   over. The plan, in order: 128 her own web address (done); 129 a real email service (done, 2026-11-06; Supabase's
   built-in sender reaches only the project's own team and only a couple of messages an
   hour, which is why the owner's was the only account then); 130 change email and
   "delete my account" in the app (a database function; done 2026-11-06, merged as PR #90); 131 backups that expire, a real
   restore and the plan question (done, 2026-11-07, merged as PR #92); 132 alarms (done, 2026-11-08, merged as PR #94); 133 a privacy policy and terms (done, 2026-11-09, merged as PR #96; the old backups repository was deleted 2026-11-10; the email footers are still the owner's); then Pass 124
   (the automatic-update switch's default: **not built, decided 2026-11-11, the switch stays off for the first invitees**); 134 inviting people
   (prepared 2026-11-11: the checklist, the counts and the inviting routine are written and the outside readings made; **the owner said on 2026-11-12 that it is done**, and this repository records no dates for its go-live)
   and 135 open sign-up (**built 2026-11-12, merged 2026-11-13 as PR #100, switched on in production 2026-11-14 by the owner, step by step**). The design and who owns each loose
   end: [Accounts-and-Backend.md](Accounts-and-Backend.md#phase-3-other-peoples-accounts-designed-not-built).
   Phase 1's loose ends are in [Decisions.md](Decisions.md#open-questions). Manual
   export and the export reminder stay throughout. See
   [Accounts-and-Backend.md](Accounts-and-Backend.md) and
   [SOW-Accounts-and-Sync.md](SOW-Accounts-and-Sync.md).
6. **Merge two split chunks back into one** — explicitly wanted, deliberately
   deferred from Pass 97 (no undo exists for a split). The representation
   leaves the door open (a split is one boundary measure in
   `piece.chunkSplitPoints`, so un-splitting is removing it), but the hard part
   isn't the boundary: it's what happens to the two halves' *history* if
   either was practiced separately after the split (whose sessions count,
   whose ladder stage wins). Needs its own design pass. See
   [Decisions.md](Decisions.md#splitting-a-chunk-pass-97).
7. **Technique practice follow-ups** (kept for later, not in v1): a
   settings UI for scales per day and minutes per scale (defaults only
   today); repertoire pace per key rather than per scale, if crowding at
   3 tasks a day bothers real use (Decided 5); technique time in
   Progress / "time practiced" / the consistency heatmap; offering to add
   a missing key's scales. See [Technique-Practice.md](Technique-Practice.md#not-in-v1).
8. **Review model overhaul (v2)** — decided 2026-11-16, **Passes 138 to 144 built** (the per-piece switch, the real next-day touch, the timer alert and the "in a row" wording; the pass table; review windows and placement; transitions and combos as forms; early whole-piece run-throughs; the day count of a plan set by minutes per day; the whole-model check, which left new pieces on the earlier plan), the rest (Tier 13, time estimates) **not built**: chunks earn their way up by
   passes that depend on difficulty and plan length, reviews get a window and are placed on lighter
   days, transitions and combos become forms a chunk's review takes, whole-piece run-throughs start
   early, and a piece in progress keeps today's model until its owner switches it. Design only apart
   from Passes 138 to 144 (built): [Algorithms.md](Algorithms.md#review-model-v2-planned),
   [Decisions.md](Decisions.md#review-model-overhaul-decided-2026-11-16). **Revisited in Pass 144 (her word, 2026-11-20):** the
   protected third of each day costs 0.011 of evenness with joins and run-throughs in (it was 0.03), and was kept. **Open for her:** Holding on 45 and 75 day plans (0.82 against today's
   0.92 at 75 days) comes from the join rule; new pieces stay on the earlier plan until she has used the updated plan on a real piece
   ([Decisions.md](Decisions.md#review-model-pass-144-build-2026-11-23)).

## Housekeeping (not urgent, but compounding)

- Rename practice-chunk `kind: "section"` to avoid the naming collision with
  `piece.sections`.
- Centralize the `0.65` efficiency constant (currently a magic number
  repeated in three places) as a named constant alongside `EFFORT_TO_MIN`
  and `LIBERAL_FACTOR` — see [Research.md](Research.md).
- Resolve whether `computeConfidence` and `computeProgressTier` should be
  unified, kept deliberately separate with clearer naming, or one should be
  retired — see [Data-Model.md](Data-Model.md#the-two-how-good-is-this-chunk-scores--dont-conflate-them).
