// A plan set by a date, past that date, with a little left to do: Reschedule used to put the
// leftover on the plan's last day and then read that same day as already moved, so the work
// showed on no screen. All pieces here are made up.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { generateAllChunks } from "../src/lib/chunking.js";
import {
  computeTimeline,
  getEffectiveTimeline,
  computeRescheduleRemainder,
  movedIdsForDay,
  applyPlanChange,
  withReschedule,
  planRescheduleForPieces,
  estimateRescheduleFit,
  rescheduleExtensionFor,
  countBehindDays,
  classifyDayCompletion,
  withLiveReviewStatus,
} from "../src/lib/scheduling.js";
import { validateAndMigratePiece } from "../src/lib/storage.js";
import { addDaysISO, todayISODate } from "../src/lib/utils.js";

const LEFT = "c57"; // mm. 57 to 60, the one chunk never practiced

// A 60-measure, 21-day piece that is `today` days old, with every task logged except LEFT.
function makePiece({ today, model = null, mode = "days" }) {
  const startDate = addDaysISO(todayISODate(), -(today - 1));
  const piece = validateAndMigratePiece({
    id: "p", name: "Made-up piece", totalMeasures: 60, measureDifficulty: Array(60).fill(1), sections: [], recurringPassages: [],
    scheduleMode: mode, daysToLearn: 21, minutesPerDay: 30, startDate, targetDate: mode === "days" ? addDaysISO(startDate, 20) : null,
    practiceDaysPerWeek: 7, chunkMode: "custom", customChunkSize: 4, progress: {}, reviewModel: model,
  });
  // validateAndMigratePiece works out a minutes plan's own length; these tests want 21.
  piece.daysToLearn = 21;
  computeTimeline(piece, generateAllChunks(piece)).days.forEach((d) =>
    [...d.newChunkIds, ...d.specialChunkIds].forEach((id) => {
      if (id === LEFT) return;
      const e = (piece.progress[id] ||= { doneDays: [], sessions: [] });
      const date = addDaysISO(startDate, d.dayNumber - 1);
      e.doneDays.push(d.dayNumber);
      e.sessions.push({ day: d.dayNumber, date, result: "pass", cleanReps: 3 });
      piece.lastLoggedAt = date;
    })
  );
  return piece;
}

const remainderOf = (piece) => {
  const chunkSet = generateAllChunks(piece);
  return computeRescheduleRemainder(piece, chunkSet, getEffectiveTimeline(piece, chunkSet)).marker;
};

// The days whose task list a screen would show `id` on.
function daysShowing(piece, id = LEFT) {
  const chunkSet = generateAllChunks(piece);
  const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
  return getEffectiveTimeline(piece, chunkSet)
    .days.filter((d) => [...d.newChunkIds, ...d.specialChunkIds].includes(id) && !movedIdsForDay(d, piece, byId).has(id))
    .map((d) => d.dayNumber);
}

const CASES = [
  ["one day past, earlier review plan", { today: 22 }],
  ["four days past, earlier review plan", { today: 25 }],
  ["one day past, updated review plan", { today: 22, model: 2 }],
  ["four days past, updated review plan", { today: 25, model: 2 }],
];

describe("[regression] leftover work past a plan's end stays on screen", () => {
  CASES.forEach(([label, options]) => {
    // The state the button used to save, so pieces already in it get their work back.
    test(`a piece already rescheduled in place, ${label}`, () => {
      const piece = makePiece(options);
      const after = { ...piece, rescheduleMarker: remainderOf(piece) };
      assert.deepEqual(daysShowing(after), [21], "on the last day of the plan, and only there");
    });

    // An earlier rating change keeps a copy of the past days, which must not cover the leftover.
    test(`a piece that also keeps its past days, ${label}`, () => {
      const piece = makePiece(options);
      const rerated = applyPlanChange(piece, { ...piece, measureDifficulty: piece.measureDifficulty.map((v, i) => (i < 4 ? 2 : v)) }).piece;
      assert.ok(rerated.keptPlan, "the rating change keeps the past days");
      assert.deepEqual(daysShowing(withReschedule(rerated, remainderOf(rerated))), [21]);
    });
  });

  test("a minutes-a-day piece past its length, after Reschedule all", () => {
    const piece = makePiece({ today: 25, mode: "minutes" });
    const [plan] = planRescheduleForPieces({ p: piece });
    assert.equal(plan.extend, null);
    assert.deepEqual(daysShowing(withReschedule(piece, plan.marker)), [21]);
  });

  // Two devices: one reschedules, the other has already done the chunk on its own earlier
  // day. Merged, the chunk is both placed again and done, and the last day does not owe it.
  test("a leftover another device already did is not owed on the last day", () => {
    const piece = makePiece({ today: 25 });
    const marker = remainderOf(piece);
    piece.progress[LEFT] = { doneDays: [5], sessions: [{ day: 5, date: addDaysISO(piece.startDate, 4), result: "pass", cleanReps: 3 }] };
    const after = { ...piece, rescheduleMarker: marker };
    const chunkSet = generateAllChunks(after);
    const day = withLiveReviewStatus(getEffectiveTimeline(after, chunkSet), after, 25).days[20];
    assert.ok(day.newChunkIds.includes(LEFT));
    assert.notEqual(classifyDayCompletion(day, after, 25, Object.fromEntries(chunkSet.all.map((c) => [c.id, c]))), "behind");
  });

  test("a target date moved earlier than today in Settings", () => {
    const piece = makePiece({ today: 10 });
    const change = applyPlanChange(piece, { ...piece, targetDate: addDaysISO(piece.startDate, 4), daysToLearn: 5 });
    assert.equal(change.kind, "now");
    // What the Settings save does next (App.jsx, handleSavePiece).
    const saved = { ...change.piece, rescheduleMarker: remainderOf(piece) };
    if (saved.rescheduleMarker) assert.equal(daysShowing(saved).length, 1);
  });
});

// What App.jsx's handleReschedule works out before it opens its question.
function askButton(piece) {
  const chunkSet = generateAllChunks(piece);
  const timeline = getEffectiveTimeline(piece, chunkSet);
  const marker = remainderOf(piece);
  const fit = estimateRescheduleFit(
    piece, chunkSet.practiceChunks, timeline, timeline.days.length, marker.remainingChunkOrder,
    [...chunkSet.transitions, ...chunkSet.combos], marker.remainingConnectorIds
  );
  return { marker, fit, extension: rescheduleExtensionFor(piece, timeline, fit) };
}

describe("[regression] Reschedule moves a target date that has passed", () => {
  CASES.forEach(([label, options]) => {
    test(`even when what's left would fit one day, ${label}`, () => {
      const piece = makePiece(options);
      const { marker, fit, extension } = askButton(piece);
      assert.equal(fit.fits, true, "the case that used to skip the date");
      assert.equal(extension.pastDate, true);
      assert.equal(extension.targetDate, todayISODate());
      assert.equal(extension.daysToLearn, options.today);

      // What the button's Confirm does next (App.jsx, handleConfirmRescheduleWithExtension).
      const after = withReschedule(piece, marker, { targetDate: extension.targetDate, daysToLearn: extension.daysToLearn });
      assert.deepEqual(daysShowing(after), [options.today], "on today");
      const chunkSet = generateAllChunks(after);
      const timeline = withLiveReviewStatus(getEffectiveTimeline(after, chunkSet), after, options.today);
      assert.equal(countBehindDays(after, timeline, options.today, Object.fromEntries(chunkSet.all.map((c) => [c.id, c]))), 0);
    });
  });

  // The old last day was a run-through nobody logged. A kept copy of it used to read
  // "behind" for good once the plan had grown past it.
  test("the old run-through day is not owed after the date has moved, by either button", () => {
    const behind = (p, today) => {
      const chunkSet = generateAllChunks(p);
      const timeline = withLiveReviewStatus(getEffectiveTimeline(p, chunkSet), p, today);
      const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
      return timeline.days.filter((d) => classifyDayCompletion(d, p, today, byId) === "behind").map((d) => d.dayNumber);
    };
    const piece = makePiece({ today: 25 });
    assert.ok(behind(piece, 25).includes(21), "still owed while it is the plan's last day");
    const [plan] = planRescheduleForPieces({ p: piece });
    const all = withReschedule(piece, plan.marker, { targetDate: plan.extend.targetDate, daysToLearn: plan.extend.daysToLearn });
    assert.equal(all.keptPlan.days[20].type, "consolidation", "the copy is kept");
    assert.deepEqual(behind(all, 25), []);
  });

  test("nothing extra is asked inside the plan when the work fits", () => {
    const piece = makePiece({ today: 12 });
    const chunkSet = generateAllChunks(piece);
    const timeline = getEffectiveTimeline(piece, chunkSet);
    assert.equal(rescheduleExtensionFor(piece, timeline, { fits: true, requiredDays: 1 }), null);
  });

  test("a minutes-a-day piece has no date to move", () => {
    const piece = makePiece({ today: 25, mode: "minutes" });
    const timeline = getEffectiveTimeline(piece, generateAllChunks(piece));
    assert.equal(rescheduleExtensionFor(piece, timeline, { fits: true, requiredDays: 1 }), null);
  });
});
