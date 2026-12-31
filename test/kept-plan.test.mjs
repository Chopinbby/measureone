// Pass 151: a settings change keeps today and past days and applies from tomorrow;
// one banner; the no-practice reminder restarts on a reschedule or a new target date.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { generateAllChunks, splitPracticeChunk } from "../src/lib/chunking.js";
import {
  getEffectiveTimeline,
  applyPlanChange,
  withReschedule,
  computeRescheduleRemainder,
  classifyDayCompletion,
  countBehindDays,
  splitPlan,
  planChangeNote,
  movedIdsForDay,
  computeAbandonedPlanReminder,
  keptEffortFor,
} from "../src/lib/scheduling.js";
import { computeDueReviews } from "../src/lib/maintenance.js";
import { validateAndMigratePiece, mergeImportedPiece, withPlanRedrawn } from "../src/lib/storage.js";
import { planPieceMerge, piecePartFingerprints } from "../src/lib/pieceMerge.js";
import { todayISODate, addDaysISO } from "../src/lib/utils.js";

const today = todayISODate();

function makePiece({ dayNow = 1, model = null, mode = "days", measures = 60, days = 21, hard = [[33, 36]] } = {}) {
  const measureDifficulty = Array(measures).fill(2);
  hard.forEach(([a, b]) => {
    for (let m = a; m <= b; m++) measureDifficulty[m - 1] = 3;
  });
  const startDate = addDaysISO(today, -(dayNow - 1));
  return validateAndMigratePiece({
    id: "p", name: "Made-up piece", totalMeasures: measures, measureDifficulty, sections: [], recurringPassages: [],
    scheduleMode: mode, daysToLearn: days, minutesPerDay: 30, startDate, targetDate: addDaysISO(startDate, days - 1),
    practiceDaysPerWeek: 7, chunkMode: "auto", customChunkSize: 4, progress: {}, reviewModel: model,
  });
}

const timelineOf = (p) => getEffectiveTimeline(p, generateAllChunks(p));

// Logs everything the plan lists on each of the given days, on that day.
function practice(piece, days) {
  let p = piece;
  days.forEach((n) => {
    const d = timelineOf(p).days[n - 1];
    const date = addDaysISO(p.startDate, n - 1);
    const progress = { ...p.progress };
    [...d.newChunkIds, ...d.specialChunkIds, ...d.reviewChunkIds].forEach((id) => {
      const e = progress[id] || {};
      progress[id] = {
        ...e, stage: "stabilizing", nextDueDate: addDaysISO(date, 3),
        doneDays: [...(e.doneDays || []), n],
        sessions: [...(e.sessions || []), { day: n, date, result: "pass", cleanReps: 3 }],
      };
    });
    p = { ...p, progress, lastLoggedAt: date };
  });
  return p;
}

const shown = (p, through) =>
  timelineOf(p).days.slice(0, through).map((d) => [d.newChunkIds, d.specialChunkIds, d.reviewChunkIds, d.minutes]);

// What was shown still reads the same after a change, with one exception: a task the
// piece no longer has (a focus block, once its chunk is not Difficult) is gone, and
// so is its time.
function assertStillShown(before, after, through, label = "") {
  const exists = new Set(generateAllChunks(after).all.map((c) => c.id));
  const now = shown(after, through);
  shown(before, through).forEach(([added, joins, reviews, minutes], i) => {
    const lists = [added, joins, reviews].map((list) => list.filter((id) => exists.has(id)));
    assert.deepEqual(now[i].slice(0, 3), lists, `${label} day ${i + 1}`);
    if (lists.flat().length === [...added, ...joins, ...reviews].length) assert.equal(now[i][3], minutes, `${label} day ${i + 1}`);
    else assert.ok(now[i][3] < minutes, `${label} day ${i + 1} is shorter`);
  });
}

const ease = (p, from, to) => ({ ...p, measureDifficulty: p.measureDifficulty.map((v, i) => (i + 1 >= from && i + 1 <= to ? 2 : v)) });
const change = (before, after) => applyPlanChange(before, after).piece;

describe("[Pass 151] a settings change applies from tomorrow", () => {
  for (const model of [null, 2]) {
    for (const mode of ["days", "minutes"]) {
      test(`[regression, Pass 151] lowering a rating after day 1 leaves day 1 alone (model ${model}, ${mode})`, () => {
        const before = practice(makePiece({ model, mode }), [1]);
        const after = change(before, ease(before, 33, 36));
        assert.deepEqual(shown(after, 1), shown(before, 1));
        // and it survives a reload
        assert.deepEqual(shown(validateAndMigratePiece(JSON.parse(JSON.stringify(after))), 1), shown(before, 1));
      });
    }
  }

  test("past days, their minutes and their done/behind state do not move", () => {
    for (const model of [null, 2]) {
      for (const dayNow of [3, 6, 12]) {
        let before = makePiece({ model, dayNow });
        before = practice(before, [1, 2].filter((d) => d < dayNow));
        const edits = [
          ease(before, 33, 36),
          { ...before, practiceDaysPerWeek: 5 },
          { ...before, daysToLearn: 30, targetDate: addDaysISO(before.startDate, 29) },
        ];
        edits.forEach((edited) => {
          const after = change(before, edited);
          assertStillShown(before, after, dayNow, `model ${model}, day ${dayNow},`);
          if (edited.targetDate === before.targetDate && edited.practiceDaysPerWeek === before.practiceDaysPerWeek) {
            const cls = (p) => timelineOf(p).days.slice(0, dayNow - 1).map((d) => classifyDayCompletion(d, p, dayNow, Object.fromEntries(generateAllChunks(p).all.map((c) => [c.id, c]))));
            assert.deepEqual(cls(after), cls(before));
          }
        });
      }
    }
  });

  test("every chunk not yet practiced is still planned after today", () => {
    for (const model of [null, 2]) {
      const before = practice(makePiece({ model, dayNow: 2 }), [1]);
      const after = change(before, ease(before, 33, 36));
      const planned = new Set(timelineOf(after).days.flatMap((d) => d.newChunkIds));
      generateAllChunks(after).practiceChunks.forEach((c) => assert.ok(planned.has(c.id), `${c.id} model ${model}`));
      const later = timelineOf(after).days.slice(2).flatMap((d) => d.newChunkIds);
      later.forEach((id) => assert.ok(!(after.progress[id] || {}).sessions?.length, `${id} introduced again`));
    }
  });

  const plannedIds = (p) => {
    const byId = Object.fromEntries(generateAllChunks(p).all.map((c) => [c.id, c]));
    return new Set(timelineOf(p).days.flatMap((d) => {
      const moved = movedIdsForDay(d, p, byId);
      return d.newChunkIds.filter((id) => !moved.has(id));
    }));
  };

  test("[regression, Pass 151] a chunk an earlier reschedule moved off a past day is not dropped by a new rating", () => {
    const missed = practice(makePiece({ dayNow: 10 }), [1]);
    const cs = generateAllChunks(missed);
    const rescheduled = withReschedule(missed, computeRescheduleRemainder(missed, cs, getEffectiveTimeline(missed, cs)).marker);
    const after = change(rescheduled, ease(rescheduled, 33, 36));
    const planned = plannedIds(after);
    generateAllChunks(after).practiceChunks.forEach((c) => {
      if (!after.progress[c.id]?.sessions?.length) assert.ok(planned.has(c.id), c.id);
    });
  });

  test("[regression, Pass 151] in a minutes plan a new rating is not a change of pace: missed days stay behind", () => {
    const before = practice(makePiece({ mode: "minutes", dayNow: 5, days: 40 }), [1]);
    const byId = Object.fromEntries(generateAllChunks(before).all.map((c) => [c.id, c]));
    const states = (p) => timelineOf(p).days.slice(0, 4).map((d) => classifyDayCompletion(d, p, 5, byId));
    // a new rating also changes the derived length of a minutes plan
    const after = change(before, { ...ease(before, 33, 36), daysToLearn: before.daysToLearn - 1 });
    assert.ok(states(before).includes("behind"));
    assert.deepEqual(states(after), states(before));
  });

  test("[regression, Pass 151] a chunk logged late still leaves its own day behind after a new rating", () => {
    let before = practice(makePiece({ dayNow: 5 }), [1]);
    const late = { stage: "stabilizing", doneDays: [4], sessions: [{ day: 4, date: addDaysISO(before.startDate, 3), result: "pass" }] };
    const ids = timelineOf(before).days[1].newChunkIds;
    before = { ...before, progress: { ...before.progress, ...Object.fromEntries(ids.map((id) => [id, late])) } };
    const byId = Object.fromEntries(generateAllChunks(before).all.map((c) => [c.id, c]));
    const dayTwo = (p) => classifyDayCompletion(timelineOf(p).days[1], p, 5, byId);
    assert.equal(dayTwo(before), "behind");
    assert.equal(dayTwo(change(before, ease(before, 33, 36))), "behind");
  });

  test("[regression, Pass 151] splitting a chunk after a setting change keeps both halves on today and leaves missed days behind", () => {
    let before = practice(makePiece({ dayNow: 5 }), [1]);
    before = change(before, ease(before, 33, 36));
    assert.ok(before.keptPlan && before.rescheduleMarker.keepsPast);
    const byId = (p) => Object.fromEntries(generateAllChunks(p).all.map((c) => [c.id, c]));
    const behind = (p) => countBehindDays(p, timelineOf(p), 5, byId(p));
    const today = timelineOf(before).days[4].newChunkIds;
    const r = splitPracticeChunk(before, today[0]);
    const after = {
      ...before,
      chunkSplitPoints: r.chunkSplitPoints,
      progress: r.progress,
      ...splitPlan(before, generateAllChunks(before), timelineOf(before), r.firstHalfId, r.secondHalfId),
    };
    assert.deepEqual(timelineOf(after).days[4].newChunkIds, [r.firstHalfId, r.secondHalfId, ...today.slice(1)]);
    assert.ok(behind(before) > 0);
    assert.equal(behind(after), behind(before));
  });

  test("the note beside a plan setting says when the plan moves", () => {
    const fresh = makePiece();
    const practiced = practice(makePiece({ dayNow: 2 }), [1]);
    assert.match(planChangeNote(practiced, "difficulty"), /starting tomorrow/);
    assert.match(planChangeNote(practiced, "difficulty"), /loses its focus block/);
    const noneHard = practice(makePiece({ dayNow: 3, hard: [] }), [1]);
    assert.doesNotMatch(planChangeNote(noneHard, "difficulty"), /focus block/);
    const lastDay = practice(makePiece({ dayNow: 21, hard: [] }), [1]);
    assert.match(planChangeNote(lastDay, "difficulty"), /no days after today/);
    assert.match(planChangeNote(practice(makePiece({ dayNow: 25, mode: "minutes", days: 60 }), [1]), "difficulty"), /starting tomorrow/);
    assert.match(planChangeNote(fresh, "difficulty"), /right away/);
    assert.match(planChangeNote(practiced, "chunkSize"), /including today and past days/);
    assert.doesNotMatch(planChangeNote(fresh, "chunkSize"), /past days/);
    assert.match(planChangeNote(practiced, "measureCount"), /new measure count rebuilds your whole plan/);
    assert.match(planChangeNote(practiced, "startDate"), /new start date rebuilds your whole plan/);
    assert.doesNotMatch(planChangeNote(fresh, "startDate"), /past days/);
    assert.match(planChangeNote(practiced, "split"), /right away/);
    assert.equal(planChangeNote({ ...practiced, revival: { active: true } }, "difficulty"), null);
  });

  test("a practiced chunk keeps a later review on the plan", () => {
    const before = practice(makePiece({ model: null, dayNow: 1 }), [1]);
    const after = change(before, ease(before, 33, 36));
    const later = timelineOf(after).days.slice(1).flatMap((d) => d.reviewChunkIds);
    assert.ok(timelineOf(before).days[0].newChunkIds.some((id) => later.includes(id)));
  });

  test("a change that moves nothing writes nothing", () => {
    const before = practice(makePiece({ dayNow: 3 }), [1]);
    const result = applyPlanChange(before, { ...before, name: "Renamed" });
    assert.equal(result.kind, "same");
    assert.ok(!("keptPlan" in result.piece));
    assert.equal(result.piece.rescheduleMarker, before.rescheduleMarker);
  });

  test("with nothing logged yet the change applies at once", () => {
    const before = makePiece();
    const after = change(before, ease(before, 33, 36));
    assert.notDeepEqual(shown(after, 1), shown(before, 1));
    assert.ok(!after.keptPlan);
  });

  test("new chunking applies at once and drops the kept days", () => {
    const before = practice(makePiece({ dayNow: 2 }), [1]);
    const kept = change(before, ease(before, 33, 36));
    const result = applyPlanChange(kept, { ...kept, chunkMode: "custom", customChunkSize: 8 });
    assert.equal(result.kind, "now");
    assert.ok(!result.piece.keptPlan);
  });

  test("a second change, the same day and a later day, still keeps what was shown", () => {
    const before = practice(makePiece({ dayNow: 2 }), [1]);
    const once = change(before, ease(before, 33, 36));
    const twice = change(once, { ...once, practiceDaysPerWeek: 5 });
    assert.deepEqual(shown(twice, 2), shown(before, 2));
    // a day later
    const older = { ...twice, startDate: addDaysISO(twice.startDate, -1), targetDate: addDaysISO(twice.targetDate, -1) };
    const thrice = change(older, ease(older, 1, 8));
    assert.deepEqual(shown(thrice, 3), shown(older, 3));
  });

  test("a kept task keeps its planned price, on the card and in the due list", () => {
    const before = practice(makePiece(), [1]);
    const id = timelineOf(before).days[0].newChunkIds[0];
    const oldEffort = generateAllChunks(before).all.find((c) => c.id === id).effort;
    const after = change(before, ease(before, 33, 36));
    assert.equal(keptEffortFor(after, id, 1), oldEffort);
    assert.equal(keptEffortFor(after, id, 2), null);
    const dueToday = { ...after, progress: { ...after.progress, [id]: { ...after.progress[id], nextDueDate: today } } };
    const dueBefore = { ...before, progress: { ...before.progress, [id]: { ...before.progress[id], nextDueDate: today } } };
    assert.equal(computeDueReviews(dueToday, generateAllChunks(dueToday), today)[0].minutes, computeDueReviews(dueBefore, generateAllChunks(dueBefore), today)[0].minutes);
  });
});

describe("[Pass 151] rescheduling", () => {
  const reschedule = (p) => {
    const cs = generateAllChunks(p);
    return withReschedule(p, computeRescheduleRemainder(p, cs, getEffectiveTimeline(p, cs)).marker);
  };

  test("after practicing today, the new plan starts tomorrow", () => {
    const before = practice(makePiece({ dayNow: 5 }), [5]);
    const after = reschedule(before);
    assert.deepEqual(shown(after, 5), shown(before, 5));
    assert.equal(after.rescheduleMarker.asOfDay, 6);
    assert.equal(after.reminderResetAt, today);
  });

  test("with nothing practiced today it starts today, and gives up a kept copy of today", () => {
    const logged = practice(makePiece({ dayNow: 2 }), [1]);
    const next = { ...logged, startDate: addDaysISO(logged.startDate, -3), targetDate: addDaysISO(logged.targetDate, -3) };
    const withKept = change(next, ease(next, 33, 36));
    assert.equal(withKept.keptPlan.throughDay, 5);
    const after = reschedule(withKept);
    assert.equal(after.rescheduleMarker.asOfDay, 5);
    assert.equal(after.keptPlan.throughDay, 4);
    assert.ok(timelineOf(after).days[4].newChunkIds.length > 0);
  });
});

describe("[Pass 151] the no-practice reminder", () => {
  const quiet = (extra) => {
    const p = practice(makePiece({ dayNow: 40, days: 60 }), [1]);
    return { ...p, lastLoggedAt: addDaysISO(today, -35), ...extra };
  };
  const reminder = (p) => computeAbandonedPlanReminder(p, generateAllChunks(p), timelineOf(p));

  test("shows after 35 quiet days, not after a reschedule or new target date, and returns after 14 more", () => {
    assert.equal(reminder(quiet()).daysSinceLogged, 35);
    assert.equal(reminder(quiet({ reminderResetAt: today })), null);
    assert.equal(reminder(quiet({ reminderResetAt: addDaysISO(today, -13) })), null);
    assert.equal(reminder(quiet({ reminderResetAt: addDaysISO(today, -14) })).daysSinceLogged, 35);
    // an old reset never hides a newer session
    assert.equal(reminder(quiet({ lastLoggedAt: addDaysISO(today, -2), reminderResetAt: addDaysISO(today, -30) })), null);
  });
});

describe("[Pass 151] two devices", () => {
  test("kept days and the restart date never ask a question", () => {
    const base = practice(makePiece({ dayNow: 2 }), [1]);
    const parts = piecePartFingerprints(base);
    const a = { ...base, keptPlan: { throughDay: 2, days: [], efforts: {} }, reminderResetAt: addDaysISO(today, -3) };
    const b = { ...base, keptPlan: { throughDay: 3, days: [], efforts: {} }, reminderResetAt: today };
    for (const [local, remote] of [[a, b], [b, a]]) {
      const result = planPieceMerge({ local, remote, base: parts });
      assert.deepEqual(result.conflicts || [], []);
      assert.equal(result.merged.keptPlan.throughDay, 3);
      assert.equal(result.merged.reminderResetAt, today);
    }
  });

  test("an old piece gains neither field on load", () => {
    const loaded = validateAndMigratePiece(JSON.parse(JSON.stringify(makePiece())));
    assert.ok(!("keptPlan" in loaded) && !("reminderResetAt" in loaded));
  });
});

// Not yet practiced, and on no day of the plan (a day it has been moved off does not count).
function missing(p) {
  const chunkSet = generateAllChunks(p);
  const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
  const listed = new Set(timelineOf(p).days.flatMap((d) => {
    const moved = movedIdsForDay(d, p, byId);
    return d.newChunkIds.filter((id) => !moved.has(id));
  }));
  return chunkSet.practiceChunks.filter((c) => !p.progress[c.id]?.sessions?.length && !listed.has(c.id)).map((c) => c.id);
}
const reschedule = (p, extend) => {
  const cs = generateAllChunks(p);
  return withReschedule(p, computeRescheduleRemainder(p, cs, getEffectiveTimeline(p, cs)).marker, extend);
};
// The same piece, `by` days later.
const aged = (p, by) => ({ ...p, startDate: addDaysISO(p.startDate, -by), targetDate: addDaysISO(p.targetDate, -by) });

describe("[Pass 151] nothing drops out of the plan", () => {
  test("[regression, Pass 151] an import that loses the reschedule does not hide measures behind the kept days", () => {
    const before = practice(makePiece({ dayNow: 2 }), [1]);
    const kept = change(before, ease(before, 33, 36));
    const imported = validateAndMigratePiece({ ...mergeImportedPiece(kept, JSON.parse(JSON.stringify(kept))), rescheduleMarker: null });
    assert.deepEqual(missing(imported), []);
  });

  test("a redrawn plan drops the reschedule and the kept days together", () => {
    const before = practice(makePiece({ dayNow: 2 }), [1]);
    const redrawn = withPlanRedrawn(change(before, ease(before, 33, 36)));
    assert.equal(redrawn.rescheduleMarker, null);
    assert.ok(!("keptPlan" in redrawn));
    assert.ok(!("keptPlan" in withPlanRedrawn(before)), "a piece that never had it gains nothing");
  });

  test("[regression, Pass 151] rescheduling twice on one day, past the date, drops nothing", () => {
    // past the date, something practiced today, a new date, then a reschedule again the same day
    const before = { ...practice(makePiece({ measures: 96, days: 10, dayNow: 16 }), [1]), lastLoggedAt: today };
    const first = reschedule(before, { daysToLearn: 38, targetDate: addDaysISO(before.startDate, 37) });
    assert.deepEqual(missing(first), []);
    assert.deepEqual(missing(reschedule(first)), []);
    // the same for a change of pace made after it
    assert.deepEqual(missing(change(first, { ...first, practiceDaysPerWeek: 5 })), []);
  });

  test("[regression, Pass 151] two devices: the kept days come from the same copy as the reschedule", () => {
    const base = practice(makePiece({ dayNow: 2 }), [1]);
    const rated = change(base, ease(base, 33, 36));
    const moved = reschedule(base);
    for (const [local, remote] of [[rated, moved], [moved, rated]]) {
      for (const choice of ["local", "remote"]) {
        const result = planPieceMerge({ local, remote, base: piecePartFingerprints(base), choices: { rescheduleMarker: choice } });
        const chosen = choice === "local" ? local : remote;
        assert.equal(result.merged.keptPlan?.throughDay, chosen.keptPlan?.throughDay, choice);
        assert.deepEqual(missing(result.merged), [], choice);
      }
    }
  });
});

describe("[Pass 151] today and past days, the harder cases", () => {
  test("[regression, Pass 151] on the last day, or past the target date, a new rating rewrites nothing", () => {
    for (const model of [null, 2]) {
      for (const dayNow of [21, 25]) {
        const before = practice(makePiece({ dayNow, model }), [1]);
        const after = change(before, ease(before, 33, 36));
        assertStillShown(before, after, 21, `model ${model}, day ${dayNow},`);
        assert.deepEqual(missing(after), []);
      }
    }
  });

  test("[regression, Pass 151] rescheduling to a new date leaves past days, and a practiced today, as they were", () => {
    for (const practicedToday of [true, false]) {
      const before = practice(makePiece({ dayNow: 8 }), practicedToday ? [1, 8] : [1]);
      const after = reschedule(before, { daysToLearn: 35, targetDate: addDaysISO(before.startDate, 34) });
      const through = practicedToday ? 8 : 7;
      assert.deepEqual(shown(after, through), shown(before, through), `practiced today: ${practicedToday}`);
      assert.equal(timelineOf(after).days.length, 35);
      assert.deepEqual(missing(after), []);
    }
  });

  test("[regression, Pass 151] a past day that was rescheduled onto today does not turn into behind", () => {
    // days 2 to 4 missed, rescheduled on day 5, so what day 2 held is now on today's list
    const moved = reschedule(practice(makePiece({ dayNow: 5 }), [1]));
    const byId = (p) => Object.fromEntries(generateAllChunks(p).all.map((c) => [c.id, c]));
    const states = (p) => timelineOf(p).days.slice(0, 4).map((d) => classifyDayCompletion(d, p, 5, byId(p)));
    const onToday = timelineOf(moved).days[4].newChunkIds;
    assert.ok(timelineOf(moved).days.slice(1, 4).some((d) => d.newChunkIds.some((id) => onToday.includes(id))));
    assert.equal(states(moved)[1], "empty", "day 2 reads as rescheduled");
    // a change of pace leaves today's list where it is
    const slower = change(moved, { ...moved, practiceDaysPerWeek: 5 });
    assert.deepEqual(states(slower), states(moved), "after a settings change");
    // and so does a reschedule made after practicing something else today
    const again = reschedule({ ...moved, lastLoggedAt: today });
    assert.deepEqual(states(again), states(moved), "after a second reschedule");
  });

  test("[regression, Pass 151] a kept day never lists a task that no longer exists", () => {
    // every day of the plan shown, the focus block among them, then the chunk is eased
    const p = practice(makePiece({ dayNow: 13, hard: [[9, 12]] }), [1, 2, 3]);
    assert.ok(timelineOf(p).days[12].specialChunkIds.includes("x_c9"), "the focus block is on today's list");
    const after = change(p, ease(p, 9, 12));
    const exists = new Set(generateAllChunks(after).all.map((c) => c.id));
    const listed = (q) => timelineOf(q).days.flatMap((d) => [...d.newChunkIds, ...d.specialChunkIds, ...d.reviewChunkIds]);
    assert.deepEqual(listed(after).filter((id) => !exists.has(id)), []);
    // the days' totals no longer count the block, and rating it Difficult again brings it back
    const spent = (q) => timelineOf(q).days.slice(0, 13).reduce((s, d) => s + d.minutes, 0);
    assert.ok(spent(after) < spent(p));
    const back = change(after, { ...after, measureDifficulty: p.measureDifficulty });
    assert.ok(listed(back).every((id) => new Set(generateAllChunks(back).all.map((c) => c.id)).has(id)));
  });

  test("[regression, Pass 151] splitting a chunk keeps its joins on today and past days", () => {
    let p = practice(makePiece({ dayNow: 4 }), [1, 2, 3, 4]);
    p = change(p, ease(p, 33, 36)); // makes a kept copy of days 1 to 4
    const through = p.keptPlan.throughDay;
    const cs = generateAllChunks(p);
    // the chunk on the left of a join that a kept day lists
    const join = timelineOf(p).days.slice(0, through).flatMap((d) => d.specialChunkIds).find((id) => id.startsWith("t_"));
    const r = splitPracticeChunk(p, join.split("_")[1]);
    const after = validateAndMigratePiece({ ...p, chunkSplitPoints: r.chunkSplitPoints, progress: r.progress, ...splitPlan(p, cs, timelineOf(p), r.firstHalfId, r.secondHalfId) });
    const exists = new Set(generateAllChunks(after).all.map((c) => c.id));
    const listed = timelineOf(after).days.slice(0, through).flatMap((d) => [...d.newChunkIds, ...d.specialChunkIds, ...d.reviewChunkIds]);
    assert.deepEqual(listed.filter((id) => !exists.has(id)), []);
    assert.ok(listed.includes(`t_${r.secondHalfId}_${join.split("_")[2]}`), "the join is still there, from the second half");
  });

  test("[regression, Pass 151] a day that read rescheduled stays so after practice and a new pace", () => {
    const byId = (p) => Object.fromEntries(generateAllChunks(p).all.map((c) => [c.id, c]));
    let found = 0;
    for (const later of [1, 2]) {
      // only day 3 practiced out of the first three, rescheduled, then practiced again
      const dayNow = 3;
      let p = reschedule(practice(makePiece({ measures: 34, days: 33, dayNow, hard: [[12, 22]] }), [3]));
      p = aged(p, later);
      const now = dayNow + later;
      p = practice(p, [now]);
      const states = (q) => timelineOf(q).days.slice(0, now - 1).map((d) => classifyDayCompletion(d, q, now, byId(q)));
      const slower = change(p, { ...p, practiceDaysPerWeek: 5 });
      const after = states(slower);
      states(p).forEach((was, i) => {
        if (was !== "behind") assert.ok(after[i] !== "behind", `day ${i + 1} of ${now}: ${was} became behind`);
        if (was === "empty") found += 1;
      });
      // and it still holds after a reload, and after a second change
      assert.deepEqual(states(validateAndMigratePiece(JSON.parse(JSON.stringify(slower)))), after);
      const again = change(slower, { ...slower, practiceDaysPerWeek: 7 });
      states(again).forEach((v, i) => after[i] !== "behind" && assert.ok(v !== "behind", `second change, day ${i + 1}`));
    }
    assert.ok(found > 0, "the plans used here have rescheduled days");
  });

  test("[regression, Pass 151] a second rating change does not put an old day's price on today's card", () => {
    const before = practice(makePiece({ dayNow: 2 }), [1]);
    const once = change(before, ease(before, 33, 36));
    const id = timelineOf(once).days[0].newChunkIds[0];
    const day = timelineOf(once).days.findIndex((d, i) => i >= 2 && d.reviewChunkIds.includes(id)) + 1;
    assert.ok(day > 2);
    const later = aged(once, day - 2);
    const price = (p) => keptEffortFor(p, id, day) ?? generateAllChunks(p).all.find((c) => c.id === id).effort;
    const harder = { ...later, measureDifficulty: later.measureDifficulty.map((v, i) => (i < 8 ? 3 : v)) };
    const twice = change(later, harder);
    assert.equal(twice.keptPlan.throughDay, day, "the second change moves the plan");
    assert.equal(price(twice), price(later));
  });
});

describe("[Pass 151] later reviews survive a new rating", () => {
  test("[regression, Pass 151] transitions, and today's chunks, keep a later review on the plan", () => {
    const before = practice(makePiece({ dayNow: 20, measures: 120, days: 45 }), Array.from({ length: 19 }, (_, i) => i + 1));
    const after = change(before, ease(before, 33, 36));
    const later = (p) => new Set(timelineOf(p).days.slice(20).filter((d) => d.type === "learning").flatMap((d) => d.reviewChunkIds));
    const still = later(after);
    // easing a Difficult chunk removes its focus block altogether, so only tasks that still exist count
    const exists = new Set(generateAllChunks(after).all.map((c) => c.id));
    const had = [...later(before)].filter((id) => exists.has(id));
    assert.ok(had.filter((id) => id.startsWith("t_")).length > 10, "the piece has join reviews to lose");
    assert.deepEqual(had.filter((id) => !still.has(id)), []);
  });
});

describe("[Pass 151] across many pieces", () => {
  const harden = (p, from, to) => ({ ...p, measureDifficulty: p.measureDifficulty.map((v, i) => (i + 1 >= from && i + 1 <= to ? 3 : v)) });
  test("whatever the change, what was shown stays and every chunk is still planned", () => {
    for (const model of [null, 2]) {
      for (const mode of ["days", "minutes"]) {
        for (const [measures, days] of [[34, 10], [60, 21], [120, 45]]) {
          for (const dayNow of [2, 5, days - 1, days, days + 3]) {
            const before = practice(makePiece({ model, mode, measures, days, dayNow, hard: [[9, 12]] }), [1, 2, 3].filter((d) => d < dayNow));
            const edits = [ease(before, 9, 12), harden(before, 1, 8), harden(before, 25, 32), { ...before, practiceDaysPerWeek: 5 }];
            edits.forEach((edited, n) => {
              const label = `model ${model}, ${mode}, ${measures}m/${days}d, day ${dayNow}, edit ${n}`;
              const after = change(before, edited);
              const through = Math.min(dayNow, timelineOf(before).days.length);
              if (after.keptPlan) assertStillShown(before, after, through, label);
              assert.deepEqual(missing(after), [], label);
              const again = change(after, harden(after, 13, 20));
              if (again.keptPlan) assertStillShown(after, again, through, label);
              assert.deepEqual(missing(again), [], label);
              // past its date a piece is only rescheduled with a new date
              const extend = dayNow >= days ? { daysToLearn: dayNow + 10, targetDate: addDaysISO(again.startDate, dayNow + 9) } : {};
              assert.deepEqual(missing(reschedule(again, extend)), [], label);
            });
          }
        }
      }
    }
  });
});

// What today's screen lists: the day's tasks, less what a reschedule has moved off it.
function visible(p, n) {
  const byId = Object.fromEntries(generateAllChunks(p).all.map((c) => [c.id, c]));
  const d = timelineOf(p).days[n - 1];
  const moved = movedIdsForDay(d, p, byId);
  return [d.newChunkIds, d.specialChunkIds, d.reviewChunkIds].map((list) => list.filter((id) => !moved.has(id)));
}

// Logs one task on day `n`.
function logOne(p, n, id) {
  const e = p.progress[id] || {};
  const date = addDaysISO(p.startDate, n - 1);
  return {
    ...p,
    lastLoggedAt: date,
    progress: {
      ...p.progress,
      [id]: { ...e, stage: "stabilizing", nextDueDate: addDaysISO(date, 3), doneDays: [...(e.doneDays || []), n], sessions: [...(e.sessions || []), { day: n, date, result: "pass", cleanReps: 3 }] },
    },
  };
}

describe("[Pass 151] a reschedule never takes anything off today's list", () => {
  for (const model of [null, 2]) {
    test(`[regression, Pass 151] with a missed day behind it, on a practiced day (model ${model})`, () => {
      // day 2 was skipped; one task is logged today (day 3)
      let before = practice(makePiece({ model, dayNow: 3 }), [1]);
      before = logOne(before, 3, visible(before, 3).flat()[0]);
      const listed = visible(before, 3);
      for (const [label, after] of [
        ["reschedule", reschedule(before)],
        ["new date", change(before, { ...before, daysToLearn: 35, targetDate: addDaysISO(before.startDate, 34) })],
        ["new practice days", change(before, { ...before, practiceDaysPerWeek: 5 })],
      ]) {
        assert.deepEqual(visible(after, 3), listed, label);
        assert.deepEqual(missing(after), [], label);
      }
    });

    test(`[regression, Pass 151] a task finished today stays, after a new rating and then a reschedule (model ${model})`, () => {
      for (const dayNow of [3, 6, 9]) {
        let before = practice(makePiece({ model, dayNow }), [1]);
        before = logOne(before, dayNow, visible(before, dayNow).flat()[0]);
        let rated = change(before, ease(before, 33, 36));
        visible(rated, dayNow).flat().forEach((id) => {
          if (!(rated.progress[id]?.doneDays || []).includes(dayNow)) rated = logOne(rated, dayNow, id);
        });
        const listed = visible(rated, dayNow);
        assert.deepEqual(visible(reschedule(rated), dayNow), listed, `day ${dayNow}`);
        // and the next morning that day reads done, not behind
        const next = aged(reschedule(rated), 1);
        const byId = Object.fromEntries(generateAllChunks(next).all.map((c) => [c.id, c]));
        assert.equal(classifyDayCompletion(timelineOf(next).days[dayNow - 1], next, dayNow + 1, byId), "done", `day ${dayNow}`);
      }
    });
  }
});

describe("[Pass 151] a reschedule made after the plan has ended", () => {
  // Today was not one of the old plan's days, so there is no list of its own to keep:
  // what the new schedule places later must not also show on today.
  test("[regression, Pass 151] no chunk is listed twice", () => {
    const before = { ...practice(makePiece({ measures: 96, days: 10, dayNow: 16 }), [1]), lastLoggedAt: today };
    const after = reschedule(before, { daysToLearn: 38, targetDate: addDaysISO(before.startDate, 37) });
    const byId = Object.fromEntries(generateAllChunks(after).all.map((c) => [c.id, c]));
    const listed = timelineOf(after).days.flatMap((d) => {
      const moved = movedIdsForDay(d, after, byId);
      return d.newChunkIds.filter((id) => !moved.has(id) && !after.progress[id]?.sessions?.length);
    });
    assert.deepEqual(listed.filter((id, i) => listed.indexOf(id) !== i), []);
    assert.deepEqual(missing(after), []);
  });
});

describe("[Pass 151] a new rating with rest days in the week", () => {
  const laterReviews = (p, from) => new Set(timelineOf(p).days.slice(from).filter((d) => d.type === "learning").flatMap((d) => d.reviewChunkIds));
  const restDays = (p) => timelineOf(p).days.filter((d) => d.type === "rest").map((d) => d.dayNumber);
  for (const model of [null, 2]) {
    test(`[regression, Pass 151] later reviews are kept and rest days do not move (model ${model})`, () => {
      let checked = 0;
      for (const perWeek of [3, 4, 5, 6]) {
        for (const dayNow of [4, 9, 17]) {
          let before = validateAndMigratePiece({ ...makePiece({ model, dayNow, measures: 64, days: 30 }), practiceDaysPerWeek: perWeek });
          before = practice(before, [1, 2, 3]);
          for (const [label, edited] of [["easier", ease(before, 33, 36)], ["harder", { ...before, measureDifficulty: before.measureDifficulty.map((v, i) => (i >= 60 ? 3 : v)) }]]) {
            const after = change(before, edited);
            const note = `${perWeek} days a week, day ${dayNow}, ${label}`;
            assert.deepEqual(restDays(after), restDays(before), note);
            const exists = new Set(generateAllChunks(after).all.map((c) => c.id));
            // What the plan worked out afresh from the new rating (as the earlier
            // version did it) still reviews later. A chunk skipped before today can
            // have had all its reviews moved earlier by the new rating itself.
            const fresh = laterReviews(edited, dayNow);
            const had = [...laterReviews(before, dayNow)].filter((id) => exists.has(id) && fresh.has(id));
            const still = laterReviews(after, dayNow);
            checked += had.length;
            assert.deepEqual(had.filter((id) => !still.has(id)), [], note);
          }
        }
      }
      assert.ok(checked > 20, `checked only ${checked} later reviews`);
    });
  }
});

describe("[Pass 151] a new rating near the end of a plan", () => {
  for (const model of [null, 2]) {
    test(`[regression, Pass 151] the final run-through day stays (model ${model})`, () => {
      for (const perWeek of [3, 5, 7]) {
        for (const left of [2, 4, 7, 11]) {
          const days = 30;
          let before = validateAndMigratePiece({ ...makePiece({ model, dayNow: days - left, measures: 64, days }), practiceDaysPerWeek: perWeek });
          before = practice(before, [1, 2, 3]);
          const after = change(before, ease(before, 33, 36));
          const last = (p) => timelineOf(p).days[days - 1];
          const note = `${perWeek} days a week, ${left} days left`;
          assert.equal(last(before).type, "consolidation", note);
          assert.equal(last(after).type, "consolidation", note);
          assert.equal(last(after).minutes, last(before).minutes, note);
          assert.deepEqual(missing(after), [], note);
        }
      }
    });
  }
});
