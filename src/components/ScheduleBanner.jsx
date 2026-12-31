import { ArrowLeft, Pause, RotateCcw } from "lucide-react";
import { shouldShowScheduleBanner, countBehindDays, daysSinceLastLogged } from "../lib/scheduling";

/* ------------------------------------------------------------------ */
/*  Schedule banner (shared by Overview, Today, and Timeline)         */
/* ------------------------------------------------------------------ */

// `earliestBehindDay`/`onDayChange` are optional — only Today's Practice
// (Pass 47) has a "current day" to jump away from, so Overview and Timeline
// simply don't pass them and get the reschedule-only banner unchanged. When
// they are passed, the "go to the oldest unfinished day" action folds into
// this same banner instead of Today rendering a second one right below it —
// combined on request once both existed side by side.
// `currentDay` used to double as both "how behind is this piece" and "what
// day is being browsed" — the same value, conflated. Pass 74: schedule
// status must always be measured against the real current day, never the
// browsed one (Timeline/day-nav can set `currentDay` to a past or future
// day), so this only ever takes `realCurrentDay` now — there's nothing else
// here that needed the browsed day in the first place.
export function ScheduleBanner({ piece, chunkSet, timeline, realCurrentDay, onReschedule, onPausePiece, earliestBehindDay, onDayChange }) {
  // Passed through so countBehindDays can recognize a connector that rode
  // along into a reschedule via a linked practice chunk, not just one
  // whose own id is directly listed on the marker — see isDayFullySwept
  // (lib/scheduling.js).
  const chunkById = Object.fromEntries((chunkSet?.all || []).map((c) => [c.id, c]));
  const behindDays = countBehindDays(piece, timeline, realCurrentDay, chunkById);
  // Pass 16, redefined Pass 39 — shouldShowScheduleBanner needs the full
  // piece/chunkSet (not just a precomputed elapsedDay number) to tell
  // "still in the plan" from "plan's actually over" from "calendar ran out
  // with real work left" apart. See that function for why those three
  // aren't all the same thing.
  //
  // Same-session follow-up to Pass 70: this used to pass
  // computeScheduleStatus's missedCount here instead of behindDays —
  // missedCount only ever looks at base practice chunks, so a piece with
  // every one of those touched but a transition/combo/review still
  // unlogged past its day read as fully caught up and suppressed the
  // banner entirely, even on Today's Practice where `earliestBehindDay`
  // (Pass 67's classifyDayCompletion-based scan, which never had this
  // blind spot) had already found a real day to jump to — the button was
  // computed correctly and then hidden behind this narrower gate. Passing
  // behindDays instead fixes that dead end and makes this the same signal
  // Master Agenda's per-piece badge already uses.
  if (!shouldShowScheduleBanner(piece, chunkSet, timeline, behindDays)) return null;
  const hasCatchUp = earliestBehindDay != null && typeof onDayChange === "function";
  // Pass 151: the one banner for a piece that is behind also says how long
  // since anything was logged, and offers Pause beside Reschedule.
  const quietDays = daysSinceLastLogged(piece);
  const canPause = typeof onPausePiece === "function" && (piece.status || "active") === "active";
  return (
    <div className="schedule-banner">
      <div>
        <p className="schedule-banner-title">
          {behindDays} day{behindDays === 1 ? "" : "s"} behind schedule
        </p>
        {quietDays > 0 && (
          <p className="schedule-banner-sub">
            Last practice logged {quietDays} day{quietDays === 1 ? "" : "s"} ago.
          </p>
        )}
        <p className="schedule-banner-sub">
          {hasCatchUp
            ? "Life happens. Rebalance incomplete tasks across your remaining plan days, or pick up where you left off."
            : "Life happens. Rebalance what's left across the rest of your plan without losing what you've already learned."}
        </p>
      </div>
      <div className="schedule-banner-actions">
        <button className="primary-btn outline-accent" onClick={onReschedule}>
          <RotateCcw size={15} /> Reschedule remaining days
        </button>
        {hasCatchUp && (
          <button className="ghost-btn" onClick={() => onDayChange(earliestBehindDay)}>
            <ArrowLeft size={15} /> Go to Day {earliestBehindDay}
          </button>
        )}
        {canPause && (
          <button className="ghost-btn" onClick={onPausePiece}>
            <Pause size={15} /> Pause this plan
          </button>
        )}
      </div>
    </div>
  );
}
