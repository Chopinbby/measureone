import { PIECE_KEY_PREFIX, ACTIVE_KEY } from "./constants";
import { todayISODate, addDaysISO, parseMeasurePosition } from "./utils";
import { reconcileMinutesPlan } from "./minutesPlan";
import { withDueByDate } from "./ladder";
import { isInRevival } from "./revival";
import { generatePracticeChunks, reassociateTroubleSpots, validSplitPoints } from "./chunking";
import { normalizePieceKey, normalizeOtherKeys, sameSpelledKey } from "./technique";
import { cleanSettingTimes, cleanPartTimes } from "./settingTimes";

/* ------------------------------------------------------------------ */
/*  Schema versioning and migration                                   */
/* ------------------------------------------------------------------ */

const CURRENT_SCHEMA_VERSION = 1;

// Default tunable config for the spaced-repetition maintenance ladder
// (Repertoire-Lifecycle.md#stage-4--maintenance-designed-not-built) —
// stage lengths, graduation pass-counts, tempo floors, and practiceBPM
// ratchet step sizes. Hand-picked defaults, same spirit as EFFORT_TO_MIN /
// LIBERAL_FACTOR (see docs/Research.md). No editing UI reads or writes
// this yet; stored now purely so a later pass's UI is additive. Written as
// a literal default here and in Wizard.jsx's defaultPiece(), matching the
// existing pattern for `revival`'s default object rather than a shared
// constants.js export.
//
// bpmSteps.fail is -2, not the ~8-10 pullback Repertoire-Lifecycle.md
// originally sketched — overridden in conversation with the user while
// building the ladder engine (lib/ladder.js): a real fail should cost the
// same 2 BPM as a soft-miss/pass step, not a steep drop. See
// Decisions.md#spaced-repetition--maintenance.
//
// holding.intervalGrowthFactor from the original draft of this config was
// removed (not just left unused) — Holding's interval growth is driven
// entirely by the reused pass/soft-miss/fail effectiveness multiplier
// (lib/ladder.js), and a second, independent growth constant would be
// exactly the "second multiplier system" the source design doc says not
// to build. See Decisions.md#spaced-repetition--maintenance.
const DEFAULT_LADDER_CONFIG = {
  stabilizing: { intervalDays: 4, graduationPasses: 4, tempoFloorFraction: null },
  settling: { intervalDays: 7, graduationPasses: 4, tempoFloorFraction: 0.7 },
  // tempoFloorStartFraction/tempoFloorStepFraction/tempoFloorCapFraction
  // used to live here — Holding's escalating tempo floor, retired outright
  // in Pass 61 (clearsStageFloor's Holding branch always returns true now,
  // replaced by holdingReviewCount's periodic extra-rep check below).
  // Removed from the schema on direct request, once confirmed a piece
  // already saved with those fields keeps them as harmless dormant data —
  // same "dormant, not removed" precedent as piece.revival.purpose (Pass
  // 55). The design itself (85% start, 5%-per-pass step, capped at 100%)
  // stays fully written up in Repertoire-Lifecycle.md and Decisions.md,
  // and the retired implementation is fully recoverable from git history
  // (the Pass 61 commit), if it's ever worth rebuilding some version of
  // this. See docs/Decisions.md#open-questions.
  holding: { startIntervalDays: 14, maxIntervalDays: 70 },
  bpmSteps: { pass: 2, softMiss: -2, fail: -2 },
  // Pass 59 — the tempo-ratchet's default adaptive rate and its per-session
  // BPM cap. Replaces the flat bpmSteps.pass/softMiss deltas above with a
  // step proportional to the remaining gap to targetBPM (lib/ladder.js);
  // bpmSteps itself is untouched and stays the fallback for a chunk with no
  // targetBPM to be proportional against.
  //
  // Pass 60 — tempoAchievedThreshold and maintenanceK extend this same
  // object rather than a separate namespace. tempoAchievedThreshold (0.85,
  // adjustable up to 1.0) is the fraction of targetBPM at/above which a
  // chunk is considered to be in "tempo maintenance mode"
  // (isInTempoMaintenance, lib/ladder.js) — computed live off
  // practiceBPM/targetBPM, never persisted per chunk. maintenanceK (0.05)
  // is the small, pinned step-size rate substituted for the chunk's own
  // tracked tempoRatchetK while in that mode; the tracked rate itself keeps
  // updating underneath exactly as Pass 59 already has it
  // stepping/halving/recovering, unaffected by this substitution.
  tempoRatchet: { k: 0.3, kCapBpm: 8, tempoAchievedThreshold: 0.85, maintenanceK: 0.05 },
};

// Merges DEFAULT_LADDER_CONFIG into whatever a piece already has, field by
// field, rather than only defaulting when `ladderConfig` is missing
// entirely. A piece migrated once while `bpmSteps` didn't exist yet (saved
// back to storage with a `ladderConfig` that has stabilizing/settling/
// holding but no bpmSteps) would otherwise keep that incomplete shape
// forever — `piece.ladderConfig || DEFAULT_LADDER_CONFIG` only helps when
// the whole object is absent. computeLadderAdvance (lib/ladder.js) reads
// `ladderConfig.bpmSteps.pass/softMiss/fail` unconditionally, so a missing
// `bpmSteps` throws on the very next logged session — a real crash on
// real already-saved data, not just a theoretical gap.
const DEFAULT_REVIVAL = {
  active: false,
  startedAt: null,
  purpose: null,
  tempoLadderStartFraction: 0.6,
  reassessmentComplete: false,
  plan: null,
};

// Same field-by-field reasoning as mergeLadderConfig below, applied to
// piece.revival — `piece.revival || DEFAULT_REVIVAL` only backfills when
// the whole object is missing, so a piece carrying a *partial* revival
// object (a hand-edited backup, or one written by a version predating a
// field like tempoLadderStartFraction, added after revival's initial
// build) would otherwise keep that incomplete shape forever. Every current
// reader already defends individually (`?? 0.6`, `revival.plan &&`), so
// this isn't closing a live crash the way mergeLadderConfig's bpmSteps fix
// was — it's pre-empting the same class of gap before a future reader
// forgets to guard.
export function mergeRevival(existing) {
  if (!existing) return { ...DEFAULT_REVIVAL };
  return { ...DEFAULT_REVIVAL, ...existing };
}

export function mergeLadderConfig(existing) {
  if (!existing) return DEFAULT_LADDER_CONFIG;
  return {
    stabilizing: { ...DEFAULT_LADDER_CONFIG.stabilizing, ...existing.stabilizing },
    settling: { ...DEFAULT_LADDER_CONFIG.settling, ...existing.settling },
    holding: { ...DEFAULT_LADDER_CONFIG.holding, ...existing.holding },
    bpmSteps: { ...DEFAULT_LADDER_CONFIG.bpmSteps, ...existing.bpmSteps },
    // Pass 59 — same field-by-field reasoning as bpmSteps above: a piece
    // migrated once before tempoRatchet existed would otherwise keep an
    // incomplete ladderConfig forever, and computeLadderAdvance reads
    // ladderConfig.tempoRatchet.k/kCapBpm unconditionally. Pass 60's
    // tempoAchievedThreshold/maintenanceK ride along on this same
    // field-by-field spread automatically — no separate merge line needed
    // for them, same as bpmSteps needed none when Pass 59 added
    // tempoRatchet itself alongside it.
    tempoRatchet: { ...DEFAULT_LADDER_CONFIG.tempoRatchet, ...existing.tempoRatchet },
    // Pass 139 — the owner's own numbers for a piece on review model 2
    // (`overrides.passesNeeded`, `overrides.holdingMaxDays`). Carried through
    // only when the piece already has them: there is deliberately NO default
    // here, because writing `overrides: null` into every piece on every load
    // would change every piece's fingerprint and upload every piece again
    // (the Pass 138 rule for `reviewModel`). This builds a new object from an
    // explicit key list, so a key not named here would be dropped on load.
    ...(existing.overrides != null ? { overrides: existing.overrides } : {}),
  };
}

// Backfills a single logged session with a real calendar date. Old sessions
// only carry `day` (a plan-day int, App.jsx:335-345), which stops being a
// stable reference frame once maintenance review runs past a piece's fixed-
// length plan (see Repertoire-Lifecycle.md's "How maintenance surfaces in
// the UI"). `startDate` anchors day 1, so a pre-existing session's date is
// reconstructed as `startDate + (day - 1)` — an approximation (doesn't
// account for non-practice/rest days), but the only data available to
// backfill from for sessions logged before this field existed.
function backfillSessionDate(session, startDate) {
  if (session.loggedDate) return session;
  const loggedDate = typeof session.day === "number" ? addDaysISO(startDate, session.day - 1) : null;
  return { ...session, loggedDate };
}

// Synthetic per-piece progress keys that are never a real chunk — unlike
// `sr_<sectionId>` (a section run-through, still backfilled/compared like
// any other entry below), these are whole-piece logs with nothing to put
// ladder state on. Shared by backfillProgressLadderState and
// ladderStateDiffers below so a key only needs adding here once, not at
// each call site separately — "__cold_start__" (Pass 56) was originally
// missed from both, added to only one, and had to be found and fixed as a
// follow-up (see Data-Model.md#pieceprogress-keys-are-not-guaranteed-to-exist-in-the-chunk-set).
const NON_CHUNK_PROGRESS_KEYS = ["__consolidation__", "__cold_start__"];

// Backfills per-chunk ladder state (stage/consecutivePasses/practiceBPM/
// nextDueDate/tier1Done — Repertoire-Lifecycle.md's "The ladder: three
// stages") onto every existing progress entry, and each entry's sessions
// with a real calendar date. Every already-saved piece has no ladder state
// to backfill from, so defaults are the ladder's "not on the ladder yet"
// values, not derived from session history — same non-destructive spirit as
// the rest of this migration. Skips NON_CHUNK_PROGRESS_KEYS
// (Data-Model.md#the-piece-object) since none of them are a real chunk.
// Focus spots (Pass 91 follow-up) — best-effort recovery of startMeasure/
// endMeasure for a spot saved before position validation existed. Re-parses
// its existing free-text position the same way a brand-new spot's position
// is validated at creation time; a spot whose old text never looked like a
// measure reference (empty, or genuinely free text like "the tricky bit")
// simply stays without one — nothing to recover, not an error. A spot that
// already has a startMeasure (created under this validation to begin with)
// is left untouched; this never re-derives over an already-trustworthy
// value.
function backfillSpotMeasures(spot, totalMeasures) {
  if (spot.startMeasure != null) return spot;
  const parsed = parseMeasurePosition(spot.position, totalMeasures);
  return parsed ? { ...spot, startMeasure: parsed.start, endMeasure: parsed.end } : spot;
}

function backfillProgressLadderState(progress, startDate, totalMeasures) {
  const result = {};
  Object.entries(progress || {}).forEach(([key, entry]) => {
    if (NON_CHUNK_PROGRESS_KEYS.includes(key)) {
      result[key] = entry;
      return;
    }
    // Old boolean `weakSpot` (pre-Pass-6) is read forward as the new
    // tri-state `flag`'s middle rung, 'rough' — not left orphaned once
    // `flag` becomes the only field anything actually reads. Only applies
    // when `flag` itself isn't already set, so it can never clobber a flag
    // set after this pass shipped. `weakSpot` itself isn't carried forward
    // once converted — nothing reads it anymore. See
    // Decisions.md#spaced-repetition--maintenance.
    const { weakSpot, ...entryWithoutWeakSpot } = entry;
    const flag = entry.flag !== undefined ? entry.flag : weakSpot ? "rough" : undefined;
    result[key] = {
      ...entryWithoutWeakSpot,
      flag,
      sessions: (entry.sessions || []).map((s) => backfillSessionDate(s, startDate)),
      stage: entry.stage !== undefined ? entry.stage : null,
      consecutivePasses: entry.consecutivePasses !== undefined ? entry.consecutivePasses : 0,
      // Tracks fails logged back-to-back while stage === 'stabilizing', the
      // "this was never actually consolidated" signal (ladder.js's
      // needsRelearning) — distinct from consecutivePasses, which only
      // counts passes and can't tell a 1st fail from a 2nd.
      consecutiveStabilizingFails: entry.consecutiveStabilizingFails !== undefined ? entry.consecutiveStabilizingFails : 0,
      // Persisted re-learning flag (Pass 11) — see lib/ladder.js's
      // needsRelearning. Unlike the other fields above, a piece saved
      // before this flag existed isn't backfilled to a blank default:
      // consecutiveStabilizingFails has been persisted since Pass 1, so a
      // piece already sitting at >=2 while still in Stabilizing gets the
      // flag switched on retroactively here, matching
      // Repertoire-Lifecycle.md's note that this was always possible once
      // the counter existed. Only applies when `needsRelearning` itself
      // isn't already present, so it can never override a value this pass
      // (or a later manual clear) already wrote.
      needsRelearning:
        entry.needsRelearning !== undefined
          ? entry.needsRelearning
          : entry.stage === "stabilizing" && (entry.consecutiveStabilizingFails || 0) >= 2,
      practiceBPM: entry.practiceBPM !== undefined ? entry.practiceBPM : null,
      nextDueDate: entry.nextDueDate !== undefined ? entry.nextDueDate : null,
      tier1Done: entry.tier1Done !== undefined ? entry.tier1Done : false,
      // Per-stage tempo baselines (Pass 26 follow-up, lib/ladder.js) — no
      // real per-stage history exists to reconstruct for a piece saved
      // before this field existed, so the backfill treats "right now" as
      // if the chunk just freshly entered whatever stage it's currently
      // sitting at (its own current practiceBPM), same non-destructive,
      // no-real-history-to-lose spirit as the rest of this migration. The
      // other two stages stay null — the ordinary bpmSteps.fail step
      // covers a fail into either of those until a real entry gets
      // recorded going forward. `entry.stage == null` (not yet on the
      // ladder at all) defaults to Stabilizing, same as `stage` itself
      // does everywhere else in this migration.
      stabilizingEntryBPM:
        entry.stabilizingEntryBPM !== undefined
          ? entry.stabilizingEntryBPM
          : entry.stage === "stabilizing" || entry.stage == null
          ? entry.practiceBPM ?? null
          : null,
      settlingEntryBPM:
        entry.settlingEntryBPM !== undefined
          ? entry.settlingEntryBPM
          : entry.stage === "settling"
          ? entry.practiceBPM ?? null
          : null,
      holdingEntryBPM:
        entry.holdingEntryBPM !== undefined
          ? entry.holdingEntryBPM
          : entry.stage === "holding"
          ? entry.practiceBPM ?? null
          : null,
      // Tempo-ratchet adaptive rate (Pass 59, lib/ladder.js). Backfills to
      // null, same as the entry-BPM fields above — NOT to
      // DEFAULT_LADDER_CONFIG.tempoRatchet.k, even though that's the
      // numerically correct rate for an untouched chunk. computeLadderAdvance
      // already resolves null to that same default at read time
      // (`chunkLadderState.tempoRatchetK ?? ladderConfig.tempoRatchet.k`),
      // so persisting the literal number here bought nothing — and it cost
      // real correctness elsewhere: diffImportedPiece/ladderStateDiffers
      // compares this field by `!==` against a raw (unmigrated) imported
      // piece, where an old export predating this field is `undefined`. A
      // migrated `0.3` vs. an import's missing field read as "these two
      // genuinely disagree" and forced the import-conflict picker on an
      // otherwise byte-identical re-import — reproduced directly, not
      // theoretical. `null` on both sides (`?? null` in the comparison)
      // avoids that false conflict, exactly like the entry-BPM fields
      // already do for the same reason.
      tempoRatchetK: entry.tempoRatchetK !== undefined ? entry.tempoRatchetK : null,
      // Count of logged Holding reviews since this chunk's most recent
      // fresh entry into Holding (Pass 61, lib/ladder.js) — drives the
      // periodic harder-check (every 4th review). Same "no real history to
      // reconstruct" spirit as the entry-BPM/tempoRatchetK fields above: a
      // chunk already sitting in Holding when migrated is backfilled as if
      // it just freshly arrived there, so the harder-check cadence simply
      // starts counting from now rather than trying to reconstruct how many
      // Holding reviews actually happened before this field existed.
      //
      // Backfills to `null`, NOT the literal `0` an untouched chunk would
      // otherwise read as — same false-conflict bug `tempoRatchetK` already
      // had once (see that field's comment above): `0` and "field absent
      // entirely" are NOT the same value under `!==`, so a piece migrated
      // once (backfilled to `0`) compared against a re-imported backup that
      // predates this field (`undefined`) would read as a genuine
      // disagreement — reproduced directly, not theoretical (found in
      // self-review, same session). `computeLadderAdvance` already treats
      // `null` the same as `0` at the one point that actually needs a real
      // number (`chunkLadderState.holdingReviewCount || 0`), so this changes
      // nothing about the actual ladder math — only the backfilled shape.
      holdingReviewCount: entry.holdingReviewCount !== undefined ? entry.holdingReviewCount : null,
      // Pass 91 (experimental v1) — a chunk's flagged focus spots
      // (docs/Data-Model.md#focus-spots-v1). Same null-not-materialized
      // backfill as every ladder-state field above, for the same reason:
      // this codebase's established checklist for a new nested field
      // (CLAUDE.md). Every reader treats `entry.troubleSpots || []`
      // identically either way, so this costs nothing in practice — it's
      // just the established idiom for "this field didn't exist yet on an
      // older save."
      // != null (not !==) deliberately catches both "field never existed"
      // (undefined) and "already migrated once before, backfilled to null"
      // (a second migration pass, e.g. re-running validateAndMigratePiece
      // on its own already-migrated output) — .map would throw on a bare
      // null otherwise. Both non-array cases fall through to the same null
      // result the pre-existing undefined-only check already produced.
      troubleSpots:
        entry.troubleSpots != null
          ? entry.troubleSpots.map((s) => backfillSpotMeasures(s, totalMeasures))
          : null,
    };
  });
  return result;
}

// Most recent session date across every chunk, or null if nothing's ever
// been logged. Recomputed fresh on every load (like daysToLearn
// reconciliation below), not backfilled-and-locked-in like startDate,
// since new sessions keep changing what "most recent" means. Includes both
// NON_CHUNK_PROGRESS_KEYS — "__consolidation__" (full run-through sessions,
// Pass 6) and "__cold_start__" (Pass 56) — same as every real chunk,
// unlike backfillProgressLadderState/ladderStateDiffers above: this
// function never special-cases by key at all, it just walks every entry's
// sessions generically, so nothing extra was needed here when
// "__cold_start__" was added. A run-through or a cold-start check is a
// real touch on the piece either way, and Revival's 60+-days-untouched
// auto-trigger (Pass 7, lib/revival.js) reads this value, so excluding
// either here would make a piece practiced only that way look falsely
// stale after every reload.
function computeLastLoggedAt(progress) {
  let latest = null;
  Object.values(progress).forEach((entry) => {
    (entry.sessions || []).forEach((s) => {
      if (s.loggedDate && (!latest || s.loggedDate > latest)) latest = s.loggedDate;
    });
  });
  return latest;
}

export function validateAndMigratePiece(piece) {
  if (!piece || typeof piece !== "object") return null;

  // Ensure critical fields exist; missing optional fields are fine
  if (!piece.id || !piece.name || typeof piece.totalMeasures !== "number") {
    return null;
  }

  const startDate = piece.startDate || todayISODate();
  const progress = backfillProgressLadderState(piece.progress || {}, startDate, piece.totalMeasures);

  // Default missing fields to safe values (non-destructive for old data)
  const migrated = {
    ...piece,
    // Ensure nested objects exist even if old data is incomplete
    progress,
    ladderConfig: mergeLadderConfig(piece.ladderConfig),
    lastLoggedAt: computeLastLoggedAt(progress),
    // Bumped on every local mutation (App.jsx's updatePiece) and carried
    // through export/import unchanged otherwise. Lets mergeImportedPiece
    // tell "an older backup being re-imported" apart from "an intentional
    // hand-edit of a fresh export" — see mergeImportedPiece below. A piece
    // with no updatedAt yet (every piece saved before this field existed)
    // defaults to "now" rather than 0: treating pre-existing local data as
    // freshly touched is the safe direction, since the alternative (0) would
    // make it look infinitely stale and let any import silently overwrite it.
    updatedAt: piece.updatedAt || Date.now(),
    // Persisted piece-switcher/list display order (Pass 32a) — sorted on
    // instead of createdAt wherever pieces are listed. A piece saved before
    // this field existed defaults to its own createdAt value rather than a
    // freshly-computed cross-piece rank: since every other already-loaded
    // piece gets the same treatment, sorting by sortOrder reproduces exactly
    // the createdAt order those pieces already had, so nothing shuffles on
    // first load — only an explicit reorder (App.jsx's moveGroup) ever
    // moves a piece off its createdAt-derived slot after that.
    sortOrder: typeof piece.sortOrder === "number" ? piece.sortOrder : piece.createdAt || 0,
    sections: piece.sections || [{ id: "s1", name: "", start: 1, end: piece.totalMeasures }],
    bpmZones: piece.bpmZones || [],
    recordings: piece.recordings || [],
    // { id, label, url } — same shape, same backfill-on-load rule, and
    // (as of the Pass 24 follow-up) same additive-by-id import merge as
    // recordings above — see MERGE_FIELDS_HANDLED_SEPARATELY and the
    // mergeById call in mergeImportedPiece below.
    documents: piece.documents || [],
    revival: mergeRevival(piece.revival),
    memoryAnchors: piece.memoryAnchors || {},
    // Overall-piece confidence manual override (Pass 58) — same
    // undefined-and-null-both-mean-"auto" escape-hatch shape as each
    // chunk's own progress[id].manualConfidence (isManualOverallConfidence/
    // computeOverallConfidence, lib/confidence.js). Explicit `!== undefined`
    // rather than `|| null` so an actual 0 override (a real, deliberately
    // low rating) survives this backfill instead of being coerced back to
    // null by `||`'s falsy check.
    manualOverallConfidence: piece.manualOverallConfidence !== undefined ? piece.manualOverallConfidence : null,
    // Pieces saved before pause/archive existed default to active.
    status: piece.status || "active",
    // Pieces saved before the manual "finished elsewhere" override existed
    // default to false — only ever set true explicitly, from Settings.
    markedLearnedElsewhere: !!piece.markedLearnedElsewhere,
    // Pass 138 — `reviewModel` is deliberately NOT given a default here:
    // `...piece` above already carries it when it exists, and a missing key
    // must stay missing (a default written on every load would change every
    // piece's fingerprint, so every piece would upload again, and a Settings
    // save must never touch it: lib/pieceEdit.js takes it from the live piece).
    // Pass 91 (experimental v1) — whether this piece tracks focus spots at
    // all, set from the Wizard's yes/no step and changeable later from
    // Settings (docs/Data-Model.md#focus-spots-v1). Scoped to UI only: it
    // gates whether the "add a focus spot" affordances are offered, never
    // whether an already-flagged spot keeps gating/pausing its chunk —
    // scheduling reads focusSpotGate (lib/scheduling.js) directly off
    // progress[id].troubleSpots, not off this flag, so turning tracking off
    // for a piece never silently un-gates or un-pauses real, already-
    // entered data.
    troubleSpotsEnabled: !!piece.troubleSpotsEnabled,
    troubleSpotDefaultMinutes:
      typeof piece.troubleSpotDefaultMinutes === "number" ? piece.troubleSpotDefaultMinutes : 5,
    // Pass 103 — the key of the piece and other keys it passes through, in
    // the same { tonic, quality } shape technique items use (Technique
    // practice links pieces to scales by key, never by specific scale —
    // docs/Technique-Practice.md, Decided 1). Backfilled to null, not to a
    // materialized value, so a piece that never set them stays unchanged
    // and a byte-identical re-import doesn't differ from what's stored.
    homeKey: normalizePieceKey(piece.homeKey),
    otherKeys: normalizeOtherKeys(piece.otherKeys, normalizePieceKey(piece.homeKey)),
    // Pass 97 — extra chunk-boundary measures layered on top of the uniform
    // chunkMode/customChunkSize stepping (generatePracticeChunks,
    // lib/chunking.js), one per chunk a learner has split in two from Daily
    // Practice. A chunk-structure edit (totalMeasures/chunkMode/
    // customChunkSize) is handled at Settings-save time by App.jsx's
    // handleSavePiece via splitPointsAfterStructureEdit (lib/chunking.js). A
    // DIFFERENT check, validSplitPoints, also runs on every load just below
    // — this line is only the "missing field defaults to empty" half.
    chunkSplitPoints: Array.isArray(piece.chunkSplitPoints) ? piece.chunkSplitPoints : [],
    // Plans saved before startDate existed (or backups that predate it)
    // start "today" rather than inheriting createdAt — see getCurrentDay in
    // lib/utils for why createdAt was never a safe stand-in for day 1.
    startDate,
  };

  // Pass 126 — the dated note on each single-value setting ("the most recent change
  // wins", lib/settingTimes.js). Kept only when it holds a real time for a known setting;
  // a piece without any carries no field at all, NOT an empty one, so loading never changes
  // a piece that has none (no fingerprint moves, nothing re-uploads after the deploy).
  const settingTimes = cleanSettingTimes(piece.settingTimes);
  if (settingTimes) migrated.settingTimes = settingTimes;
  else delete migrated.settingTimes;

  // Split points (Pass 97 follow-up) — self-heals any stored split point the
  // app could not have produced on this piece's own current chunk grid
  // (validSplitPoints, lib/chunking.js), same "never trust stored state"
  // spirit as the focus-spot reassociation just below. handleSavePiece
  // (App.jsx) prunes split points when a Settings edit changes
  // totalMeasures/chunkMode/customChunkSize, but that's not the only way a
  // piece can end up with stale ones: a backup import can pair one device's
  // split points with the other device's chunk size (mergeImportedPiece
  // picks each field independently by recency), and a hand-edited file can
  // say anything. Left as-is, that yields chunk shapes the app can't
  // otherwise create (e.g. an 8-measure grid chunk cut into 5+2 rather than
  // a midpoint). Uses validSplitPoints, NOT survivingSplitPoints — a
  // legitimate split is never on the uniform grid, so the resize rule would
  // wipe every real split on every load. Deliberately runs BEFORE the steps
  // below, which derive things from the chunk shape (focus-spot homes via
  // generatePracticeChunks, minutes-mode day counts via generateAllChunks).
  // Silent, no confirmation: there's no one user action to ask about here.
  const withHealedSplits = {
    ...migrated,
    chunkSplitPoints: validSplitPoints(migrated.chunkSplitPoints, migrated),
  };

  // Focus spots (Pass 91 follow-up) — self-heals any spot left mismatched
  // from before reassociateTroubleSpots existed (or from a hand-edited
  // import) on every load, the same "never trust stored state, always
  // re-derive against the piece's current chunks" spirit chunkSet/timeline
  // already follow elsewhere in this app. Guarded on measureDifficulty
  // specifically: unlike every other field this migration backfills,
  // validateAndMigratePiece has never defaulted it (generatePracticeChunks
  // is the only thing in this file that ever needed it), so a piece this
  // function still has to tolerate without it — this file's own test
  // fixtures included, not just a theoretical case — would otherwise crash
  // generatePracticeChunks here on a load path that used to never call it
  // at all. Skipping reassociation for that narrow shape is the same
  // "never make this worse than before" fallback reassociateTroubleSpots
  // itself already follows for a spot it can't place.
  const withReassociatedSpots = Array.isArray(withHealedSplits.measureDifficulty)
    ? {
        ...withHealedSplits,
        progress: reassociateTroubleSpots(withHealedSplits.progress, generatePracticeChunks(withHealedSplits)),
      }
    : withHealedSplits;

  // A "minutes per day" piece's daysToLearn must stay derived from its
  // minutesPerDay budget, not just whatever value happened to be sitting on
  // the stored/imported object — see reconcileMinutesPerDaySchedule for why
  // this can't just live in the Wizard/Settings UI. Runs on every load, not
  // just once, since editing difficulty/measures/recurring material via
  // Settings legitimately changes how many days the same budget needs.
  // Pass 143: reconcileMinutesPlan, not reconcileMinutesPerDaySchedule directly. It
  // hands a piece on today's plan (or planned by days) to that function untouched,
  // and gives a piece on review model 2 its plan-forward day count (lib/minutesPlan.js).
  return reconcileMinutesPlan(withReassociatedSpots);
}

/* ------------------------------------------------------------------ */
/*  localStorage load/save, extracted into plain functions so the      */
/*  App component's effects just call these rather than touching       */
/*  localStorage directly. Every call is wrapped defensively since      */
/*  storage can be unavailable (e.g. private browsing).                 */
/* ------------------------------------------------------------------ */

export function loadPiecesFromStorage() {
  const found = {};
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(PIECE_KEY_PREFIX));
    keys.forEach((key) => {
      try {
        const raw = localStorage.getItem(key);
        if (raw) {
          const p = JSON.parse(raw);
          const migrated = validateAndMigratePiece(p);
          if (migrated) {
            found[migrated.id] = migrated;
            // Write the backfilled shape straight back so a piece the user
            // never revisits doesn't keep re-deriving (and drifting) a
            // fresh startDate on every future load — this locks it in once.
            // daysToLearn is different: it's re-checked (not just backfilled
            // once) every load since it's meant to track minutesPerDay, but
            // still only actually re-saved when reconciliation changed it.
            // !p.ladderConfig catches a piece with no ladder state yet (every
            // piece saved before this migration existed); !p.ladderConfig
            // ?.bpmSteps additionally catches a piece that already has a
            // ladderConfig but from before bpmSteps existed on it (see
            // mergeLadderConfig above) — either way the one-time backfill of
            // ladderConfig/lastLoggedAt/per-chunk ladder fields and session
            // loggedDates actually gets persisted, not just recomputed in
            // memory and discarded on the next load. !p.updatedAt catches a
            // piece saved before that field existed, same one-time-backfill
            // reasoning as startDate.
            if (
              !p.startDate ||
              !p.ladderConfig ||
              !p.ladderConfig.bpmSteps ||
              !p.updatedAt ||
              typeof p.sortOrder !== "number" ||
              migrated.daysToLearn !== p.daysToLearn
            ) {
              savePieceToStorage(migrated.id, migrated);
            }
          }
        }
      } catch (e) {
        /* skip unreadable entry */
      }
    });
  } catch (e) {
    /* storage unavailable (e.g. private browsing) */
  }
  return found;
}

export function loadActivePieceId(pieces) {
  let active = null;
  try {
    const raw = localStorage.getItem(ACTIVE_KEY);
    if (raw) active = JSON.parse(raw);
  } catch (e) {
    /* nothing saved yet */
  }
  if (!active || !pieces[active]) {
    const ids = Object.keys(pieces);
    active = ids.length ? ids[0] : null;
  }
  return active;
}

// Returns { ok: true } or { ok: false, error } instead of swallowing the
// failure — a write that silently doesn't happen (most commonly
// QuotaExceededError, since session history only ever grows) used to be
// indistinguishable from a successful save. App.jsx surfaces a persistent
// banner when this comes back false, so a lost write is visible instead of
// discovered later as "why did my session disappear."
export function savePieceToStorage(id, piece) {
  try {
    localStorage.setItem(PIECE_KEY_PREFIX + id, JSON.stringify(piece));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e };
  }
}

export function saveActivePieceIdToStorage(id) {
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, JSON.stringify(id));
    else localStorage.removeItem(ACTIVE_KEY);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e };
  }
}

export function removePieceFromStorage(id) {
  try {
    localStorage.removeItem(PIECE_KEY_PREFIX + id);
  } catch (e) {
    /* storage unavailable */
  }
}

// Pass 106: which pieces need writing, comparing the `pieces` map as it was
// last saved against the current one. A piece counts as changed when its
// object isn't the same object as last time — identity, not `updatedAt`,
// because not every change goes through updatePiece's `updatedAt` bump
// (import builds its merged pieces directly, for one). Identity is exact
// here because nothing edits a piece in place: every path that changes a
// piece hands React a new object for it. Removed = saved last time, gone now.
export function diffPieceMaps(lastSaved, current) {
  const prev = lastSaved || {};
  const next = current || {};
  const has = (obj, id) => Object.prototype.hasOwnProperty.call(obj, id);
  return {
    changed: Object.keys(next).filter((id) => !has(prev, id) || prev[id] !== next[id]),
    removed: Object.keys(prev).filter((id) => !has(next, id)),
  };
}

// Pass 106: the pieces save effect's whole job, here rather than in App.jsx
// so it can be tested. Writes each changed piece, removes each removed one,
// and returns `saved`, the map to compare against next time. A piece whose
// write failed keeps its OLD entry in `saved` (or none, if it's new), so it
// still counts as changed on the next run and gets retried then — the retry
// the old rewrite-every-piece effect got for free. `write`/`remove` are
// parameters only so a test can make a write fail.
export function savePieceChanges(lastSaved, current, write = savePieceToStorage, remove = removePieceFromStorage) {
  const { changed, removed } = diffPieceMaps(lastSaved, current);
  const saved = { ...(lastSaved || {}) };
  const failed = [];
  // Removals first: deleting an old piece is how someone frees space after a
  // full-storage failure, and a retried write in the same run should get
  // that space (handleDeletePiece used to remove the key itself, before
  // this effect ran, so the retry always came after the removal).
  removed.forEach((id) => {
    remove(id);
    delete saved[id];
  });
  changed.forEach((id) => {
    if (write(id, current[id]).ok) saved[id] = current[id];
    else failed.push(id);
  });
  return { saved, failed, changed, removed };
}

/* ------------------------------------------------------------------ */
/*  Technique practice data (Pass 100) — app-level, not part of any    */
/*  piece: one localStorage key of its own, its own schema version,    */
/*  never read or written through setPieces/updatePiece. Shape:        */
/*  docs/Data-Model.md#technique-practice-data-app-level. The engine   */
/*  that reads it is lib/technique.js.                                 */
/* ------------------------------------------------------------------ */

export const TECHNIQUE_KEY = "measureone-technique";
// Where an unreadable technique entry is copied before it's replaced with
// defaults, so a corrupt save is set aside rather than silently lost.
export const TECHNIQUE_CORRUPT_BACKUP_KEY = "measureone-technique-corrupt";
export const TECHNIQUE_SCHEMA_VERSION = 1;

export function defaultTechnique() {
  return {
    schemaVersion: TECHNIQUE_SCHEMA_VERSION,
    items: [],
    methodState: {}, // { [methodId]: { starred, enabled } }
    customMethods: [],
    methodLastUsed: {}, // { [itemId]: { [methodId]: ISO date } }
    walkPosition: 0,
    dayList: null, // { date, tasks: [{ itemId, methodIds, done, tier, tempo? }] }
    settings: { scalesPerDay: 3, minutesPerScale: 5 },
    updatedAt: null,
  };
}

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isISODate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const positiveNumberOrNull = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

// One library item with every field the engine reads, defaulted. Also the
// constructor for a newly added item (App.jsx's add handler). Returns null
// for anything unusable (no id, or no tonic/quality to key it by).
export function normalizeTechniqueItem(raw) {
  if (!isPlainObject(raw) || raw.id == null || typeof raw.tonic !== "string") return null;
  if (raw.quality !== "major" && raw.quality !== "minor") return null;
  const octaves = Number.isInteger(raw.octaves) && raw.octaves >= 1 && raw.octaves <= 4 ? raw.octaves : 2;
  return {
    id: String(raw.id),
    form: raw.form === "arpeggio" ? "arpeggio" : "scale",
    tonic: raw.tonic,
    quality: raw.quality,
    minorForm: raw.quality === "minor" && ["natural", "harmonic", "melodic"].includes(raw.minorForm) ? raw.minorForm : null,
    octaves,
    hands: ["together", "thirds", "sixths"].includes(raw.hands) ? raw.hands : "together",
    evenTempo: positiveNumberOrNull(raw.evenTempo),
    checkOctaves: Number.isInteger(raw.checkOctaves) && raw.checkOctaves >= 1 && raw.checkOctaves <= 4 ? raw.checkOctaves : octaves,
    lastCheckedDate: isISODate(raw.lastCheckedDate) ? raw.lastCheckedDate : null,
    // The exact time (ms since 1970) the tempo was logged, so that when two devices
    // log different tempos on the same day the later one can win (Pass 118). null
    // for a tempo logged before this existed: it can't be placed within its day.
    lastCheckedAt: positiveNumberOrNull(raw.lastCheckedAt),
    lastPracticedDate: isISODate(raw.lastPracticedDate) ? raw.lastPracticedDate : null,
    practicedDates: Array.isArray(raw.practicedDates) ? raw.practicedDates.filter(isISODate) : [],
    starred: !!raw.starred,
    inRotation: raw.inRotation !== false,
  };
}

// A done task's snapshot of what completing it changed, so the check-off
// can be undone after a reload too (lib/technique.js uncompleteTask).
function normalizeUndo(u) {
  const item = isPlainObject(u.item) ? u.item : {};
  return {
    walkPosition: Number.isInteger(u.walkPosition) ? u.walkPosition : 0,
    advancedTo: Number.isInteger(u.advancedTo) ? u.advancedTo : null,
    checkOctaves: Number.isInteger(u.checkOctaves) ? u.checkOctaves : null,
    item: {
      lastPracticedDate: isISODate(item.lastPracticedDate) ? item.lastPracticedDate : null,
      practicedDates: Array.isArray(item.practicedDates) ? item.practicedDates.filter(isISODate) : [],
      evenTempo: positiveNumberOrNull(item.evenTempo),
      lastCheckedDate: isISODate(item.lastCheckedDate) ? item.lastCheckedDate : null,
      lastCheckedAt: positiveNumberOrNull(item.lastCheckedAt),
    },
    methodLastUsed: isPlainObject(u.methodLastUsed)
      ? Object.fromEntries(Object.entries(u.methodLastUsed).map(([k, v]) => [k, isISODate(v) ? v : null]))
      : {},
  };
}

function normalizeDayList(raw) {
  if (!isPlainObject(raw) || !isISODate(raw.date) || !Array.isArray(raw.tasks)) return null;
  const tasks = raw.tasks
    .filter((t) => isPlainObject(t) && t.itemId != null)
    .map((t) => ({
      itemId: String(t.itemId),
      methodIds: Array.isArray(t.methodIds) ? t.methodIds.map(String) : [],
      done: !!t.done,
      tier: typeof t.tier === "string" ? t.tier : null,
      tempo: positiveNumberOrNull(t.tempo),
      // Pass 137: the seconds a done task's timer ran. A key only when there is a real time, never a
      // materialized null, so every existing library keeps its fingerprint (no device re-uploads).
      ...(t.done && Number.isFinite(t.seconds) && t.seconds >= 1 ? { seconds: Math.round(t.seconds) } : {}),
      ...(t.done && isPlainObject(t.undo) ? { undo: normalizeUndo(t.undo) } : {}),
    }));
  return { date: raw.date, tasks };
}

// Pure: any parsed value in, a complete, current-schema technique object
// out. Missing fields are backfilled; wrong-typed fields fall back to their
// default rather than failing the whole load. A save with no schemaVersion
// is treated as version 1 (the first shipped shape).
export function validateAndMigrateTechnique(raw) {
  const d = defaultTechnique();
  if (!isPlainObject(raw)) return d;
  const items = Array.isArray(raw.items) ? raw.items.map(normalizeTechniqueItem).filter(Boolean) : [];
  const methodState = {};
  if (isPlainObject(raw.methodState)) {
    for (const [id, st] of Object.entries(raw.methodState)) {
      if (isPlainObject(st)) methodState[id] = { starred: !!st.starred, enabled: st.enabled !== false };
    }
  }
  const customMethods = Array.isArray(raw.customMethods)
    ? raw.customMethods.filter((m) => isPlainObject(m) && m.id != null && typeof m.name === "string" && m.name.trim())
        .map((m) => ({
          id: String(m.id),
          name: m.name,
          technique: typeof m.technique === "string" ? m.technique : "Rhythm",
          description: typeof m.description === "string" ? m.description : "",
          appliesTo: ["both", "scale", "arpeggio", "together"].includes(m.appliesTo) ? m.appliesTo : "both",
          custom: true,
        }))
    : [];
  const methodLastUsed = {};
  if (isPlainObject(raw.methodLastUsed)) {
    for (const [itemId, used] of Object.entries(raw.methodLastUsed)) {
      if (!isPlainObject(used)) continue;
      methodLastUsed[itemId] = Object.fromEntries(Object.entries(used).filter(([, v]) => isISODate(v)));
    }
  }
  const walkPosition = Number.isInteger(raw.walkPosition) && raw.walkPosition >= 0 && raw.walkPosition < 24 ? raw.walkPosition : 0;
  const settings = { ...d.settings };
  if (isPlainObject(raw.settings)) {
    if (Number.isInteger(raw.settings.scalesPerDay) && raw.settings.scalesPerDay >= 1) settings.scalesPerDay = raw.settings.scalesPerDay;
    if (typeof raw.settings.minutesPerScale === "number" && raw.settings.minutesPerScale > 0) settings.minutesPerScale = raw.settings.minutesPerScale;
  }
  // Pass 126 — the dated note on a scale's octaves and hands and on the two settings
  // (lib/settingTimes.js). Absent unless a real note exists, like a piece's.
  const partTimes = cleanPartTimes(raw.partTimes);
  return {
    schemaVersion: TECHNIQUE_SCHEMA_VERSION,
    items,
    methodState,
    customMethods,
    methodLastUsed,
    walkPosition,
    dayList: normalizeDayList(raw.dayList),
    settings,
    ...(partTimes ? { partTimes } : {}),
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : null,
  };
}

// Never throws. Missing key → defaults. Unreadable JSON → the raw text is
// copied to TECHNIQUE_CORRUPT_BACKUP_KEY first (so the next save can't
// silently destroy it), then defaults. Storage unavailable → defaults.
export function loadTechniqueFromStorage() {
  try {
    const raw = localStorage.getItem(TECHNIQUE_KEY);
    if (!raw) return defaultTechnique();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      try {
        localStorage.setItem(TECHNIQUE_CORRUPT_BACKUP_KEY, raw);
      } catch (e2) {
        /* nowhere to set it aside */
      }
      return defaultTechnique();
    }
    return validateAndMigrateTechnique(parsed);
  } catch (e) {
    return defaultTechnique();
  }
}

// { ok: true } or { ok: false, error }, same contract as savePieceToStorage.
export function saveTechniqueToStorage(technique) {
  try {
    localStorage.setItem(TECHNIQUE_KEY, JSON.stringify(technique));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e };
  }
}

/* ------------------------------------------------------------------ */
/*  Export reminder — nudges toward a backup export since this app has  */
/*  no server-side persistence at all (see CLAUDE.md's "no backend").   */
/*  App-level, not per-piece: a single export already bundles every     */
/*  piece together, so there's only one "last exported" instant to      */
/*  track, not one per piece.                                           */
/* ------------------------------------------------------------------ */

const LAST_EXPORTED_AT_KEY = "measureone-last_exported_at";
const FIRST_USE_AT_KEY = "measureone-first_use_at";
const EXPORT_REMINDER_INTERVAL_MS = 1 * 24 * 60 * 60 * 1000; // 1 day

export function loadLastExportedAt() {
  try {
    const raw = localStorage.getItem(LAST_EXPORTED_AT_KEY);
    return raw ? Number(raw) : null;
  } catch (e) {
    return null;
  }
}

export function saveLastExportedAt(timestamp) {
  try {
    localStorage.setItem(LAST_EXPORTED_AT_KEY, String(timestamp));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e };
  }
}

// Lazily seeds the anchor the reminder falls back to for a piece/app that's
// never been exported at all — written once, the first time anything reads
// it, so a user upgrading into this feature isn't retroactively treated as
// already overdue just because they've had the app open for a while.
// Missing/unavailable storage reads as null, same conservative-no-reminder
// direction as isExportReminderDue takes below.
export function loadOrInitFirstUseAt() {
  try {
    const raw = localStorage.getItem(FIRST_USE_AT_KEY);
    if (raw) return Number(raw);
    const now = Date.now();
    localStorage.setItem(FIRST_USE_AT_KEY, String(now));
    return now;
  } catch (e) {
    return null;
  }
}

// Pure so it's cheaply unit-testable without a localStorage shim (see
// test/storage.test.mjs, which otherwise only exercises pure functions from
// this file). lastExportedAt is the anchor whenever an export has actually
// happened; firstUseAt is only consulted as a fallback for "never exported
// yet." Neither anchor available (e.g. storage unavailable entirely) means
// there's nothing to measure elapsed time against, so no reminder rather
// than a false positive.
export function isExportReminderDue(lastExportedAt, firstUseAt, now = Date.now()) {
  const anchor = lastExportedAt || firstUseAt;
  if (!anchor) return false;
  return now - anchor >= EXPORT_REMINDER_INTERVAL_MS;
}

// `technique` (Pass 104, optional): the app-level technique object, written
// as an extra top-level "technique" block next to "pieces". It carries its
// own schemaVersion (validateAndMigrateTechnique). Everything else in the
// file is exactly as before, so older app versions and parseBackupPieces
// simply ignore it. Omitted entirely when null (the export modal's
// "Technique library" row switched off).
export function downloadBackup(pieces, technique = null) {
  const backup = {
    exportedAt: new Date().toISOString(),
    version: 1,
    pieces: Object.values(pieces),
    ...(technique ? { technique } : {}),
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `measureone-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Returns the array of pieces found in a parsed backup file, or null if the
// shape doesn't look like a backup. Throws if `rawText` isn't valid JSON —
// callers should catch that separately to show a "not valid JSON" message
// distinct from "valid JSON but no pieces in it."
export function parseBackupPieces(rawText) {
  const data = JSON.parse(rawText);
  return Array.isArray(data.pieces) ? data.pieces : Array.isArray(data) ? data : null;
}

/* ------------------------------------------------------------------ */
/*  Technique data in backups (Pass 104).                              */
/* ------------------------------------------------------------------ */

// Reads a backup's technique block. Returns { technique, unreadable,
// skippedItems }:
// - no block (a backup from before Pass 104, exported with the Technique row
//   off, or a bare-array backup): technique null, unreadable false;
// - a block that's there but can't be read (not an object, or an `items`
//   that isn't a list): technique null, unreadable TRUE — so the import can
//   say so instead of quietly importing pieces only;
// - otherwise the block validated to the current schema, plus how many of
//   its scales couldn't be read (skipped by validateAndMigrateTechnique), so
//   the import can say that too instead of dropping them without a word.
// Throws only on unparseable JSON, same as parseBackupPieces.
export function readBackupTechnique(rawText) {
  const data = JSON.parse(rawText);
  if (!data || Array.isArray(data) || !("technique" in data)) {
    return { technique: null, unreadable: false, skippedItems: 0 };
  }
  const block = data.technique;
  if (!isPlainObject(block) || ("items" in block && !Array.isArray(block.items))) {
    return { technique: null, unreadable: true, skippedItems: 0 };
  }
  const technique = validateAndMigrateTechnique(block);
  const skippedItems = Array.isArray(block.items) ? block.items.length - technique.items.length : 0;
  return { technique, unreadable: false, skippedItems };
}

// Just the validated block, or null (no block, or unreadable).
export function parseBackupTechnique(rawText) {
  return readBackupTechnique(rawText).technique;
}

// Item identity for the merge: form, key (tonic as spelled + major/minor +
// minor form — the design doc's "key"), octaves and hands. Two items that
// differ only in tempo, star, rotation or dates are the same item.
function sameTechniqueItem(a, b) {
  return (
    a.form === b.form &&
    sameSpelledKey(a, b) &&
    (a.minorForm || null) === (b.minorForm || null) &&
    a.octaves === b.octaves &&
    a.hands === b.hands
  );
}

const laterDate = (a, b) => (!a ? b || null : !b ? a : a >= b ? a : b);

// Merges a backup's technique block into what's here. Never removes
// anything already here:
// - Same item (sameTechniqueItem): the more recently CHECKED tempo wins —
//   evenTempo, lastCheckedDate, lastCheckedAt and checkOctaves move together, since a tempo
//   only means something with the octaves it was measured over. A tie (or no
//   check on either side) keeps what's here. An EMPTY tempo never replaces a
//   real one here, even with a newer check date (a "Start fresh" on the
//   other device clears the tempo but keeps the last check date) — that
//   would remove something already here (Pass 104 review fix). Practice dates are combined
//   (lastPracticedDate the later of the two, practicedDates the union), and
//   the imported method last-used dates are folded in, later date per
//   method. Star, rotation, octaves and hands stay as they are here.
// - Items not here are added (a fresh id if theirs is already taken here).
// - Custom methods not here (by id, or by the same name) are added; a
//   method's saved star/on-off state is added only where there's none here.
// - Today's list, settings and the walk position stay as they are — except
//   the walk position is taken from the backup when the library here was
//   empty (a restore onto a fresh device), so the walk resumes where it was.
// Returns { technique, stats: { itemsAdded, temposUpdated, methodsAdded,
// methodStatesAdded } } — stats feed the import modal's preview and the
// final message.
export function mergeImportedTechnique(existing, imported) {
  const local = validateAndMigrateTechnique(existing);
  const incoming = validateAndMigrateTechnique(imported);
  const stats = { itemsAdded: 0, temposUpdated: 0, methodsAdded: 0, methodStatesAdded: 0 };

  const items = local.items.map((it) => ({ ...it }));
  const methodLastUsed = Object.fromEntries(Object.entries(local.methodLastUsed).map(([k, v]) => [k, { ...v }]));
  const takenIds = new Set(items.map((it) => it.id));
  const foldUsed = (targetId, used) => {
    if (!used) return;
    const into = { ...(methodLastUsed[targetId] || {}) };
    for (const [mid, date] of Object.entries(used)) into[mid] = laterDate(into[mid], date);
    methodLastUsed[targetId] = into;
  };

  for (const inc of incoming.items) {
    const here = items.find((it) => sameTechniqueItem(it, inc));
    if (here) {
      const newerCheck = inc.lastCheckedDate && (!here.lastCheckedDate || inc.lastCheckedDate > here.lastCheckedDate);
      if (newerCheck && inc.evenTempo != null) {
        here.evenTempo = inc.evenTempo;
        here.lastCheckedDate = inc.lastCheckedDate;
        here.lastCheckedAt = inc.lastCheckedAt; // the exact time moves with the tempo it belongs to (Pass 118)
        here.checkOctaves = inc.checkOctaves;
        stats.temposUpdated++;
      }
      here.lastPracticedDate = laterDate(here.lastPracticedDate, inc.lastPracticedDate);
      here.practicedDates = [...new Set([...here.practicedDates, ...inc.practicedDates])].sort();
      foldUsed(here.id, incoming.methodLastUsed[inc.id]);
    } else {
      let id = inc.id;
      while (takenIds.has(id)) id = `${inc.id}_imported_${Math.random().toString(36).slice(2, 7)}`;
      takenIds.add(id);
      items.push({ ...inc, id });
      foldUsed(id, incoming.methodLastUsed[inc.id]);
      stats.itemsAdded++;
    }
  }

  const customMethods = [...local.customMethods];
  for (const m of incoming.customMethods) {
    const clash = customMethods.some((c) => c.id === m.id || c.name.trim().toLowerCase() === m.name.trim().toLowerCase());
    if (!clash) {
      customMethods.push(m);
      stats.methodsAdded++;
    }
  }

  const methodState = { ...local.methodState };
  for (const [mid, st] of Object.entries(incoming.methodState)) {
    if (!(mid in methodState)) {
      methodState[mid] = st;
      stats.methodStatesAdded++;
    }
  }

  return {
    technique: {
      ...local,
      items,
      methodLastUsed,
      customMethods,
      methodState,
      walkPosition: local.items.length === 0 ? incoming.walkPosition : local.walkPosition,
    },
    stats,
  };
}

/* ------------------------------------------------------------------ */
/*  Import matching & merging — re-importing a backup (e.g. after      */
/*  hand-editing scheduling fields in the exported JSON) should update */
/*  the piece it already matches, not create a second copy of it, and  */
/*  should never let an import that's missing/blank on some field      */
/*  silently erase what's already there — especially practice history. */
/* ------------------------------------------------------------------ */

function normalizeMatchKey(s) {
  return (s || "").trim().toLowerCase();
}

// Finds the existing piece a freshly-imported piece should merge into, if
// any. Exact id match covers the common case (re-importing your own
// previously-exported, unedited-by-hand data). Falling back to name+composer
// ("song identity") covers a piece re-created independently or shared from
// elsewhere, which would otherwise get a fresh id and show up as a duplicate
// even though it's clearly the same piece. Composer is only compared when
// both sides actually have one, so a sparse composer field on either side
// doesn't block an otherwise-obvious name match.
export function findMatchingPiece(existingPieces, imported) {
  if (existingPieces[imported.id]) return existingPieces[imported.id];
  const name = normalizeMatchKey(imported.name);
  if (!name) return null;
  const importedComposer = normalizeMatchKey(imported.composer);
  return (
    Object.values(existingPieces).find((p) => {
      if (normalizeMatchKey(p.name) !== name) return false;
      const existingComposer = normalizeMatchKey(p.composer);
      if (importedComposer && existingComposer && importedComposer !== existingComposer) return false;
      return true;
    }) || null
  );
}

// Shared rule for most piece-level fields: an imported value that's actually
// populated wins — this is what lets an intentional edit made directly in
// an exported file (e.g. changing minutesPerDay) take effect on re-import —
// but a field the import left blank, null, or empty never overwrites
// something the existing piece already has.
function preferPresent(importedVal, existingVal) {
  if (importedVal === undefined || importedVal === null) return existingVal;
  if (typeof importedVal === "string" && importedVal.trim() === "") return existingVal;
  if (Array.isArray(importedVal) && importedVal.length === 0 && Array.isArray(existingVal) && existingVal.length > 0) {
    return existingVal;
  }
  return importedVal;
}

// preferPresent alone can't tell "an intentional hand-edit of a fresh
// export" apart from "a stale backup being re-imported by accident" — both
// look like "the import has a value, use it." That distinction used to not
// exist at all: re-importing an old backup would silently revert whatever
// scalar fields it happened to carry, including piece.status (an old
// backup re-imported after pausing/archiving a piece would silently make it
// active again) and per-chunk currentBPM/targetBPM/manualConfidence. This
// wraps preferPresent with the one extra bit `mergeImportedPiece` now
// tracks: importIsStale, true when the imported piece's updatedAt predates
// the existing piece's. When stale, the preference direction flips —
// existing wins if both sides have a value, imported only fills in a gap
// existing doesn't have. Still not a schema change for most fields (no new
// "protected" list to maintain); when the import isn't stale (including the
// no-timestamp-available case, preserved for pieces saved before updatedAt
// existed), behavior is unchanged from before.
function preferByRecency(importedVal, existingVal, importIsStale) {
  return importIsStale ? preferPresent(existingVal, importedVal) : preferPresent(importedVal, existingVal);
}

// Additive merge for arrays of {id, ...} records (sections, recordings,
// bpmZones): existing entries are kept, imported entries are added or
// overlay an existing entry with the same id. Never drops an existing entry
// just because the import doesn't happen to repeat it.
function mergeById(existingList, importedList) {
  const byId = Object.fromEntries((existingList || []).map((item) => [item.id, item]));
  (importedList || []).forEach((item) => {
    if (item && item.id) byId[item.id] = { ...byId[item.id], ...item };
  });
  return Object.values(byId);
}

// Text of a value with every object's keys in sorted order, so two values with
// the same content give the same text whatever order their keys came in.
function stableStringify(v) {
  if (Array.isArray(v)) return "[" + v.map((x) => (x === undefined ? "null" : stableStringify(x))).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stableStringify(v[k])).join(",") + "}";
  }
  return JSON.stringify(v);
}

// Pass 115: two sessions are the same when they hold the same CONTENT, with
// key order ignored. (It used to compare JSON text, which depends on key
// order; the account's database returns keys reordered.)
export function mergeSessionArrays(existingSessions, importedSessions) {
  const combined = [...(existingSessions || []), ...(importedSessions || [])];
  const seen = new Set();
  return combined.filter((s) => {
    const key = stableStringify(s);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Pass 91 (experimental v1) — additive by spot id, same spirit as
// mergeById (sections/recordings/documents/bpmZones above): a spot only one
// side has is kept outright, a spot both sides have keeps whichever side's
// scalar fields (name/position/resolved/etc.) the import carries, per the
// general `{...e, ...i}` convention every other per-chunk field already
// follows in mergeProgress below, but with its own `sessions` unioned via
// the same mergeSessionArrays dedup the chunk's own sessions already use —
// a trouble-spot session is real logged practice time, and "practice
// history is the one thing that must never silently disappear" (see this
// file's own header) applies just as much to it as to the parent chunk's
// sessions array.
function mergeTroubleSpots(existingSpots, importedSpots) {
  const byId = Object.fromEntries((existingSpots || []).map((s) => [s.id, s]));
  (importedSpots || []).forEach((s) => {
    if (!s || !s.id) return;
    const e = byId[s.id];
    byId[s.id] = e ? { ...e, ...s, sessions: mergeSessionArrays(e.sessions, s.sessions) } : s;
  });
  return Object.values(byId);
}

// Ladder-state fields a chunk carries once it's on the spaced-repetition
// ladder (Repertoire-Lifecycle.md's "The ladder: three stages"). Ladder
// state is *derived* from practice history (computeLadderAdvance,
// lib/ladder.js), not something anyone hand-edits in an exported file the
// way minutesPerDay might be, so mergeProgress below never per-field-merges
// it the way it does most other fields — it's always taken wholesale from
// one side or the other (see `ladderChoice` on mergeProgress/
// mergeImportedPiece and `diffImportedPiece` below for how that side gets
// picked). NON_CHUNK_PROGRESS_KEYS (above) aren't real chunks and carry
// none of these, so callers skip them rather than compare them.
const LADDER_STATE_FIELDS = [
  "stage",
  "consecutivePasses",
  "consecutiveStabilizingFails",
  "practiceBPM",
  "nextDueDate",
  "tier1Done",
  // Pass 26 follow-up (lib/ladder.js) — flat scalars, so `!==` below still
  // does a correct comparison, unlike it would for a nested object.
  "stabilizingEntryBPM",
  "settlingEntryBPM",
  "holdingEntryBPM",
  // Pass 59 (lib/ladder.js) — same flat-scalar treatment as the three
  // entryBPM fields above.
  "tempoRatchetK",
  // Pass 61 (lib/ladder.js) — same flat-scalar treatment.
  "holdingReviewCount",
  // Pass 140 (lib/ladder.js) — the latest day of a review window. Absent means
  // "the same day as nextDueDate" and is never stored as null, so a missing key
  // and a null read the same here.
  "dueByDate",
];

// True when the existing piece and a freshly-imported candidate actually
// disagree on ladder state for some chunk *both* sides have progress on —
// the one situation `diffImportedPiece` (below) can't resolve by `updatedAt`
// alone. A chunk only one side has touched is never a conflict (mergeProgress
// just takes that side's entry outright, same as it always has), so only
// chunks present on both sides are compared. `null`/`undefined` on a field
// are treated as the same "not set" value so a field that's merely absent on
// one side (e.g. an older export) doesn't register as a false conflict.
function ladderStateDiffers(existingProgress, importedProgress) {
  const existing = existingProgress || {};
  const imported = importedProgress || {};
  return Object.keys(existing).some((chunkId) => {
    if (NON_CHUNK_PROGRESS_KEYS.includes(chunkId)) return false;
    const e = existing[chunkId];
    const i = imported[chunkId];
    if (!e || !i) return false;
    return LADDER_STATE_FIELDS.some((field) => (e[field] ?? null) !== (i[field] ?? null));
  });
}

// Pass 13: resolves the open question logged in Decisions.md — a chunk's
// ladder state used to always keep the existing piece's value on import,
// silently wrong when the *imported* backup was actually the more-advanced
// copy (e.g. restoring from a second device practiced on more recently).
// Whenever `updatedAt` alone can tell which side is ahead, that's a "clean"
// case (one side is unambiguously a stale copy of the other) and is resolved
// automatically here — same spirit as `preferByRecency` already applies to
// status/BPM/confidence, just extended to ladder state, which that mechanism
// never covered. Only a genuine tie (including both sides missing
// `updatedAt` entirely) combined with real per-chunk ladder differences
// counts as actual divergence: `resolution` comes back null, and the caller
// (ImportPiecesModal) is expected to ask the user which side to keep rather
// than silently picking one.
export function diffImportedPiece(existing, imported) {
  const existingUpdatedAt = typeof existing.updatedAt === "number" ? existing.updatedAt : 0;
  const importedUpdatedAt = typeof imported.updatedAt === "number" ? imported.updatedAt : 0;

  if (importedUpdatedAt < existingUpdatedAt) return { hasDivergence: false, resolution: "existing" };
  if (importedUpdatedAt > existingUpdatedAt) return { hasDivergence: false, resolution: "imported" };

  if (ladderStateDiffers(existing.progress, imported.progress)) {
    return { hasDivergence: true, resolution: null };
  }
  return { hasDivergence: false, resolution: "existing" };
}

// Practice history is the one thing that must never silently disappear, so
// it merges per chunk and per session rather than one side replacing the
// other outright — e.g. sessions logged in the app after a backup was
// exported (but before it was hand-edited and re-imported) survive the
// re-import instead of being wiped by the now-stale exported snapshot.
// `importIsStale` (see preferByRecency above) governs currentBPM/targetBPM/
// manualConfidence the same way it governs piece-level fields in
// mergeImportedPiece — those three are the per-chunk fields a stale import
// could otherwise silently roll back (e.g. a manual confidence override set
// today, reverted by re-importing last month's export).
//
// `ladderChoice` ("existing" or "imported") says which side's whole-piece
// ladder state (see LADDER_STATE_FIELDS above) wins for every chunk both
// sides have progress on — resolved automatically by `diffImportedPiece`
// when updatedAt alone can decide it, or by the user's explicit pick in
// ImportPiecesModal when it's real divergence. It's a single per-piece
// choice, not per chunk (see Decisions.md — deliberately not built more
// granular than that).
function mergeProgress(existingProgress, importedProgress, importIsStale, ladderChoice) {
  const existing = existingProgress || {};
  const imported = importedProgress || {};
  const merged = {};
  new Set([...Object.keys(existing), ...Object.keys(imported)]).forEach((chunkId) => {
    const e = existing[chunkId];
    const i = imported[chunkId];
    if (!e) { merged[chunkId] = i; return; }
    if (!i) { merged[chunkId] = e; return; }
    const ladderSource = ladderChoice === "imported" ? i : e;
    const mergedEntry = {
      ...e,
      ...i,
      doneDays: [...new Set([...(e.doneDays || []), ...(i.doneDays || [])])].sort((a, b) => a - b),
      sessions: mergeSessionArrays(e.sessions, i.sessions),
      troubleSpots: mergeTroubleSpots(e.troubleSpots, i.troubleSpots),
      currentBPM: preferByRecency(i.currentBPM, e.currentBPM, importIsStale),
      targetBPM: preferByRecency(i.targetBPM, e.targetBPM, importIsStale),
      manualConfidence: preferByRecency(i.manualConfidence, e.manualConfidence, importIsStale),
      flag: i.flag !== undefined ? i.flag : e.flag,
      stage: ladderSource.stage,
      consecutivePasses: ladderSource.consecutivePasses,
      consecutiveStabilizingFails: ladderSource.consecutiveStabilizingFails,
      practiceBPM: ladderSource.practiceBPM,
      nextDueDate: ladderSource.nextDueDate,
      tier1Done: ladderSource.tier1Done,
      stabilizingEntryBPM: ladderSource.stabilizingEntryBPM,
      settlingEntryBPM: ladderSource.settlingEntryBPM,
      holdingEntryBPM: ladderSource.holdingEntryBPM,
      tempoRatchetK: ladderSource.tempoRatchetK,
      holdingReviewCount: ladderSource.holdingReviewCount,
      // Undo-scratch data for "revert this chunk's schedule if the flag gets
      // cleared" (see App.jsx's handleSetFlag) — always the existing side,
      // not something an exported file should be trusted to set, and not
      // part of "ladder state" a user would consciously choose between.
      flagSnapshot: e.flagSnapshot,
    };
    // Pass 140: the review window's latest day travels with nextDueDate (the
    // earliest), from the same side; the key is removed when that side has none.
    merged[chunkId] = withDueByDate(mergedEntry, ladderSource.dueByDate || null);
  });
  return merged;
}

const MERGE_FIELDS_HANDLED_SEPARATELY = [
  "id", "createdAt", "workId", "progress", "sections", "recordings", "documents",
  "bpmZones", "revival", "memoryAnchors", "measureDifficulty", "totalMeasures",
  // sortOrder is display arrangement, not "data" in the sense preferByRecency
  // was built for — an unstale re-import silently reshuffling the switcher
  // (e.g. syncing a backup from a second device after manually reordering
  // here) shouldn't win just because its updatedAt happens to be newer. Left
  // to the same explicit existing/imported choice as ladder state, not
  // recency — see orderChoice below.
  "sortOrder",
];

// An import, or two copies being combined, draws the plan fresh. The reschedule
// marker and the days kept beside it (Pass 151, keptPlan) go together: kept days
// left behind without their marker hid measures from the plan.
export function withPlanRedrawn(piece) {
  const { keptPlan, ...rest } = piece;
  return { ...rest, rescheduleMarker: null };
}

// Merges a freshly-imported piece into the existing piece it matched,
// non-destructively — see the field-level helpers above for the reasoning
// on each piece. Caller is responsible for re-deriving workId (ensureWorkId)
// and clearing rescheduleMarker afterward, same as any other schedule edit.
//
// importIsStale: whether the imported snapshot predates whatever's already
// on this device, by piece.updatedAt (bumped on every local mutation —
// App.jsx's updatePiece). Missing timestamp on either side reads as 0, so:
// an import with no updatedAt at all (a backup exported before this field
// existed) is always treated as stale against a piece that has one — the
// conservative direction, since there's no way to actually know its age;
// an existing piece with no updatedAt yet (shouldn't happen once loaded
// through validateAndMigratePiece, which backfills it) never counts an
// import as stale, since there's nothing to protect. This is what fixes the
// "importing an older backup silently overwrites newer progress" failure
// mode — previously *any* field the import had a value for won outright,
// including piece.status (silently un-pausing/un-archiving a piece) and
// per-chunk currentBPM/targetBPM/manualConfidence.
//
// ladderChoice ("existing" or "imported", default "existing"): which side's
// ladder state wins for chunks both sides have progress on — see
// diffImportedPiece/mergeProgress above. Defaults to "existing" so a caller
// that doesn't pass one at all (including every pre-Pass-13 call site and
// test) gets exactly the behavior this function always had.
//
// orderChoice ("existing" or "imported", default "existing"): which side's
// sortOrder (Pass 32a) wins for a matched piece. A single per-import choice,
// not per-piece like ladderChoice — order is a whole-list arrangement, not
// independent per-chunk data, so there's no meaningful "divergence" to
// detect per row the way diffImportedPiece does for ladder state; the user
// just picks once in ImportPiecesModal and it applies to every matched
// piece in that import. Defaults to "existing" so an import never silently
// reshuffles the switcher — an imported sortOrder only ever applies when the
// user explicitly asks for it, and even then only if the import actually
// carries one (a pre-Pass-32 backup has no sortOrder to apply, so this falls
// back to existing regardless of the choice).
export function mergeImportedPiece(existing, imported, ladderChoice = "existing", orderChoice = "existing") {
  const importedUpdatedAt = typeof imported.updatedAt === "number" ? imported.updatedAt : 0;
  const existingUpdatedAt = typeof existing.updatedAt === "number" ? existing.updatedAt : 0;
  const importIsStale = importedUpdatedAt < existingUpdatedAt;

  const merged = { ...existing };

  Object.keys(imported).forEach((key) => {
    if (MERGE_FIELDS_HANDLED_SEPARATELY.includes(key)) return;
    merged[key] = preferByRecency(imported[key], existing[key], importIsStale);
  });
  // Whichever side is more recent should win going forward regardless of
  // which fields above changed — otherwise a stale import (imported.updatedAt
  // preserved as-is) could make this piece look older than it actually is on
  // the very next comparison.
  merged.updatedAt = Math.max(importedUpdatedAt, existingUpdatedAt) || undefined;

  merged.sortOrder =
    orderChoice === "imported" && typeof imported.sortOrder === "number" ? imported.sortOrder : existing.sortOrder;

  // totalMeasures and measureDifficulty must move together — mixing sources
  // would leave measureDifficulty the wrong length for totalMeasures.
  if (imported.totalMeasures && imported.measureDifficulty && imported.measureDifficulty.length && !importIsStale) {
    merged.totalMeasures = imported.totalMeasures;
    merged.measureDifficulty = imported.measureDifficulty;
  }

  merged.sections = mergeById(existing.sections, imported.sections);
  merged.recordings = mergeById(existing.recordings, imported.recordings);
  merged.documents = mergeById(existing.documents, imported.documents);
  merged.bpmZones = mergeById(existing.bpmZones, imported.bpmZones);
  merged.memoryAnchors = { ...(existing.memoryAnchors || {}), ...(imported.memoryAnchors || {}) };
  merged.progress = mergeProgress(existing.progress, imported.progress, importIsStale, ladderChoice);
  // An in-progress revival is live session state — protect it from being
  // overwritten by a stale import even if the import's revival looks
  // "present" by the generic rule above.
  merged.revival = isInRevival(existing) ? existing.revival : (imported.revival || existing.revival);

  merged.id = existing.id;
  merged.createdAt = existing.createdAt;

  return merged;
}
