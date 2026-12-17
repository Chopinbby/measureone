import { useState, useEffect, useRef } from "react";
import { formatRange, formatDuration, todayISODate } from "../../../lib/utils";
import { DIFFICULTY_META, SESSION_OUTCOME_META } from "../../../lib/constants";
import {
  computeConfidence,
  classifySessionOutcome,
  getDefaultTargetBPM,
  getSuggestedStartingBPM,
  resolveRequiredReps,
  requirementLine,
  cleanRepsInARow,
} from "../../../lib/confidence";
import { ladderStatusFor } from "../../../lib/scheduling";
import { NumberInput } from "../../NumberInput";
import { ReassessPanel } from "./ReassessPanel";

// Fixed for this pass (Pass 29), graded by difficulty since Pass 69 — a
// tuning choice, not a design one. Configurable-per-user rotation interval
// is still explicitly deferred scope; this only varies the fixed duration
// by how hard the current chunk is. "hard" keeps the original flat value.
const ROTATION_SECONDS_BY_DIFFICULTY = { easy: 120, medium: 180, hard: 240 };

// Interleaved practice: rotates through chunks that have graduated past
// Stabilizing, prompting a log (or an explicit skip) for whichever one is
// "up" every ROTATION_SECONDS_BY_DIFFICULTY[current chunk's difficulty]
// seconds. Reuses the exact same rep/BPM/manualFail inputs and
// onLogSession call that ChecklistItem's regular checklist uses
// — this file doesn't reimplement that path, it just drives it from a
// mode-level timer instead of a per-item one (mirroring the setInterval/
// durationSeconds pattern ChecklistItem already uses for its own timer).
export function InterleavePanel({
  piece,
  day,
  items,
  ladderConfig,
  onLogSession,
  onConfirmProvisionalSession,
  onDiscardProvisionalSession,
  onReassessRange,
}) {
  const [index, setIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [reps, setReps] = useState("");
  const [bpm, setBpm] = useState("");
  const [manualFail, setManualFail] = useState(false);

  const safeIndex = items.length ? index % items.length : 0;
  const current = items[safeIndex];

  // Pass 72 — mirrors ChecklistItem.jsx's timerStartRef: records the wall-
  // clock moment the current running segment began, plus the seconds it
  // started from, so the tick below can recompute elapsedSeconds from
  // Date.now() instead of blindly incrementing. resetTurn (below) zeroes
  // this out whenever a NEW turn starts — whether triggered by the
  // rotation timer itself, a manual skip, or a manual log — since the
  // rotation can advance to a new chunk without `running` ever toggling,
  // so the effect below (keyed on `running`) wouldn't otherwise notice.
  const turnStartRef = useRef(null);

  const resetTurn = () => {
    turnStartRef.current = { startedAt: Date.now(), baseSeconds: 0 };
    setElapsedSeconds(0);
    setReps("");
    setBpm("");
    setManualFail(false);
  };

  const advance = () => {
    setIndex((i) => (items.length ? (i + 1) % items.length : 0));
    resetTurn();
  };

  useEffect(() => {
    if (!running || items.length === 0) return;
    // Pass 69 — rotation duration is now graded by the CURRENT chunk's own
    // difficulty, not a flat constant, so the threshold this interval
    // checks against has to be captured fresh for whichever chunk is
    // actually showing right now. Without `current?.id` in the dependency
    // array below, this closure would keep whatever chunk was current when
    // the effect last (re)ran — advance() rotates `index`/`current` forward
    // without this effect itself re-running, so a later tick could
    // silently check the OLD chunk's duration against the NEW chunk's
    // elapsed time. Adding it tears the interval down and recreates it on
    // every rotation, same as if `running` had toggled — resetTurn()
    // inside advance() already zeroes elapsedSeconds, so this doesn't
    // change today's reset behavior, it just keeps the threshold pointed
    // at the right chunk.
    const rotationSeconds = ROTATION_SECONDS_BY_DIFFICULTY[current.chunk.difficultyLabel];
    // Resuming after a pause carries over the seconds already elapsed —
    // same as resetTurn does for a fresh turn, but anchored to elapsedSeconds
    // (not 0) since a pause doesn't reset the turn itself.
    turnStartRef.current = { startedAt: Date.now(), baseSeconds: elapsedSeconds };
    const id = setInterval(() => {
      const recomputed =
        turnStartRef.current.baseSeconds + Math.round((Date.now() - turnStartRef.current.startedAt) / 1000);
      // A backgrounded tab can let real elapsed time run well past
      // rotationSeconds — possibly several rotations' worth — before this
      // tick ever fires. advance() (via resetTurn) resets turnStartRef to
      // *this* moment, so the very next tick starts counting fresh toward
      // the new chunk's own rotation instead of immediately tripping this
      // same check again — advancing exactly once per tick that notices
      // the crossing, not once per rotation-length missed.
      if (recomputed >= rotationSeconds) {
        advance();
      } else {
        setElapsedSeconds(recomputed);
      }
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, items.length, current?.id]);

  if (items.length === 0 || !current) {
    return (
      <div className="panel">
        <h3>Interleaved practice</h3>
        <p className="wizard-hint" style={{ margin: 0 }}>
          No chunks have graduated past Stabilizing yet.
        </p>
      </div>
    );
  }

  const { chunk } = current;
  const entry = piece.progress[chunk.id] || {};
  const conf = computeConfidence(chunk, piece, day);
  const targetBPM = entry.targetBPM || getDefaultTargetBPM(piece, chunk);
  const practiceBPM = entry.practiceBPM ?? null;
  // Pass 61 follow-up — same fix as ChecklistItem.jsx: without stage/
  // holdingReviewCount, a chunk's 4th/8th/12th Holding review would be
  // judged against the easier baseline here while the same review logged
  // through the normal Day-view checklist correctly required one more
  // rep — a real, reachable inconsistency, not just a display gap, since
  // this value feeds straight into classifySessionOutcome below.
  const requiredReps = resolveRequiredReps(chunk, entry.stage, entry.holdingReviewCount);
  const suggestedStartingBPM = getSuggestedStartingBPM(piece, chunk);
  // Pass 139: the new review plan reads its pass table here (null otherwise).
  const ladderStatus = ladderStatusFor(piece, chunk, entry, todayISODate());
  const canLog = reps !== "" && bpm !== "";
  // A chunk can come back around in rotation (or the learner can revisit
  // it) while an earlier turn's soft-miss/fail is still sitting
  // unresolved — surfaced here so it isn't silently forgotten mid-session,
  // without blocking the rotation on it (see submitLog below and
  // docs/Decisions.md).
  const sessionsToday = (entry.sessions || []).filter((s) => s.day === day);
  const pendingProvisional = [...sessionsToday].reverse().find((s) => s.provisional);

  const submitLog = () => {
    if (!canLog) return;
    const cleanReps = Number(reps);
    const bpmAttempted = Number(bpm);
    const priorSessions = entry.sessions || [];
    const previousSession = priorSessions.length ? priorSessions[priorSessions.length - 1] : null;
    const previousOutcome = previousSession ? previousSession.outcome : null;
    const outcome = classifySessionOutcome({
      cleanReps,
      bpm: bpmAttempted,
      requiredReps,
      practiceBPM,
      manualFail,
      previousOutcome,
      previousCleanReps: previousSession ? previousSession.cleanReps : null,
    });
    // Interleaved retrieval often looks rougher than the same chunk would
    // in focused, blocked practice while still being the more effective
    // long-term practice — so an AUTO-classified soft-miss/fail (not a
    // manual "needs more work" override, which is already a deliberate
    // fail decision the learner made on purpose) is saved provisionally
    // rather than committed immediately. No blocking confirm dialog here
    // — the point is the rotation keeps flowing; resolving it happens on
    // this chunk's own card, here or in Day view, whenever the learner
    // gets to it. See App.jsx's handleLogSession `provisional` branch.
    const isAutoNonPass = outcome !== "pass" && !manualFail;
    onLogSession(chunk.id, day, {
      cleanReps,
      bpm: bpmAttempted,
      outcome,
      durationSeconds: elapsedSeconds,
      targetBPM,
      suggestedStartingBPM,
      ...(isAutoNonPass ? { provisional: true } : {}),
      // Pass 145: marks the attempt as Interleaved so "your pace" can leave it out (the turn's
      // length is set by the rotation clock, not by how long the chunk took).
      interleaved: true,
    });
    advance();
  };

  const skipTurn = () => {
    onLogSession(chunk.id, day, { skipped: true, durationSeconds: elapsedSeconds });
    advance();
  };

  return (
    <div className="panel">
      <div className="checklist-row" style={{ marginBottom: 8 }}>
        <h3 style={{ margin: 0 }}>Interleaved practice</h3>
        <span className="tag subtle">{safeIndex + 1} of {items.length}</span>
      </div>
      <p className="wizard-hint">
        Rotates through chunks past Stabilizing, one at a time. Log what you play, or skip to move on without
        recording an outcome. A rough result here is saved but held for your review, not applied immediately.
        Interleaved retrieval often looks harder than it is.
      </p>

      <div className="timer-row">
        <button type="button" className={`timer-btn ${running ? "running" : ""}`} onClick={() => setRunning((r) => !r)}>
          {running ? "Pause" : "Start"} rotation
        </button>
        <span className="timer-display mono">
          {formatDuration(elapsedSeconds)} / {formatDuration(ROTATION_SECONDS_BY_DIFFICULTY[chunk.difficultyLabel])}
        </span>
      </div>

      <div className="checklist-item">
        <div className="checklist-body">
          <div className="checklist-row">
            {chunk.label && <span className="checklist-label">{chunk.label}</span>}
            <span className="mono">{formatRange(chunk.start, chunk.end)}</span>
            <span className="tag tag-review">Review</span>
            <span className="tag subtle">{DIFFICULTY_META[chunk.difficultyLabel].label}</span>
            <span className="conf-pill mono">{conf}%</span>
          </div>

          {/* key forces a fresh instance whenever rotation moves to a new
              chunk (auto-advance, skip, or log) — same fix Pass 76 needed
              for PieceMapTab's identical reuse of this component: without
              it, an opened-but-not-yet-Applied panel keeps the PREVIOUS
              chunk's From/To values after rotation moves on, and Apply
              would silently reassess the wrong measures. Prefixed (not a
              bare key={chunk.id}) since that bare form is what collided
              with a sibling's own key={selectedChunk.id} in PieceMapTab —
              see that fix's comment for the full explanation. */}
          <ReassessPanel
            key={`reassess-${chunk.id}`}
            piece={piece}
            todaysRanges={[{ start: chunk.start, end: chunk.end }]}
            onReassessRange={onReassessRange}
          />

          <p className="tip-line">
            {requirementLine(requiredReps, practiceBPM)}
          </p>
          <p className="tip-line">
            Ladder:{" "}
            {ladderStatus ? (
              <>
                {ladderStatus.stageLabel}, {ladderStatus.progressLabel}
                {ladderStatus.dueLabel ? (
                  <>
                    {" · "}
                    <span title={ladderStatus.dueTitle}>{ladderStatus.dueSentence || `Next review ${ladderStatus.dueLabel}`}</span>
                  </>
                ) : null}
              </>
            ) : (
              "not started yet"
            )}
          </p>

          {pendingProvisional && (
            <div className="tip-line">
              <div>
                Unresolved from earlier: {cleanRepsInARow(pendingProvisional.cleanReps)} at {pendingProvisional.bpm} BPM, which would be a{" "}
                {(SESSION_OUTCOME_META[pendingProvisional.outcome] || {}).label?.toLowerCase() || "non-pass"}.
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                <button
                  type="button"
                  className="primary-btn sm"
                  onClick={() => onConfirmProvisionalSession(chunk.id, day, { targetBPM, suggestedStartingBPM })}
                >
                  Confirm
                </button>
                <button type="button" className="ghost-btn sm" onClick={() => onDiscardProvisionalSession(chunk.id, day)}>
                  Discard
                </button>
              </div>
            </div>
          )}

          <div className="log-row">
            <label>
              <span>Most clean reps in a row (aim {requiredReps})</span>
              <NumberInput
                value={reps}
                min={0}
                onCommit={(n) => setReps(n)}
                placeholder={String(requiredReps)}
                acceptPlaceholderOnTab
              />
            </label>
            <label>
              <span>BPM achieved</span>
              <NumberInput
                value={bpm}
                min={20}
                onCommit={(n) => setBpm(n)}
                acceptPlaceholderOnTab
                placeholder={
                  practiceBPM != null
                    ? String(practiceBPM)
                    : suggestedStartingBPM != null
                    ? String(suggestedStartingBPM)
                    : targetBPM
                    ? String(targetBPM)
                    : "e.g. 88"
                }
              />
            </label>
          </div>
          <label className="fail-override-row">
            <input type="checkbox" checked={manualFail} onChange={(e) => setManualFail(e.target.checked)} />
            <span>Needs more work (mark as a fail regardless of reps)</span>
          </label>

          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button className="primary-btn sm" disabled={!canLog} onClick={submitLog}>
              Log practice
            </button>
            <button className="ghost-btn" onClick={skipTurn} title="Save the time spent without recording an outcome">
              Skip, just save time
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
