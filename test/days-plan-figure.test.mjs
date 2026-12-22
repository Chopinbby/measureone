// Pass 150 — the days-mode "At least N/day on average" figure tells the truth.
//
// A plan set by a date used to show "At least N/day needed", a figure that priced only
// the first time each chunk is learned and left out every return to a chunk already
// learned (Pass 144: 0.67 of the updated plan's real load, 0.31 of today's plan's). It now
// shows `averagePracticeDay` (lib/minutesPlan.js): the plan played forward to its last
// day by the same perfect learner as Pass 143's minutes plans, on the piece's own review
// plan. Display only: the SAVED minutes per day keeps its earlier rule, moved unchanged
// to `minutesPerDayForDaysPlan` (lib/scheduling.js), because the reschedule check, the
// revival plan and today's plan's final run-through day read it as an input.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateAllChunks } from "../src/lib/chunking.js";
import { minutesPerDayForDaysPlan } from "../src/lib/scheduling.js";
import { EFFORT_TO_MIN, LIBERAL_FACTOR } from "../src/lib/constants.js";
import {
  averagePracticeDay,
  playDaysPlan,
  daysPlanStructureOf,
  clearMinutesPlanCache,
  DAY_FIGURE_STEP,
} from "../src/lib/minutesPlan.js";
import { makePiece, runPlan, measureRun } from "./review-sim-helper.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const EASY = "mostly easy (62/25/12)";
const BALANCED = "balanced (50/25/25)";
const HARD = "mostly hard (25/25/50)";

// Recorded on 2026-12-04 with the schedule's own price (effort * EFFORT_TO_MIN, and
// runThroughPrice). They move only if that price, the ladder, the placement or the
// review forms change: re-record them then, and say so in Decisions.md. `old` is the
// figure the screen showed before this pass (the saved minutes per day's rule).
// The updated plan's four rows were RE-RECORDED on 2026-12-17 by the review price pass (a
// review costs 0.7 of learning on that plan: 55, 55, 40 and 70 became 40, 40, 30 and 55);
// today's plan's four rows did not move, which is the point of the pass's gate.
const RECORDED = [
  { N: 60, mix: BALANCED, D: 30, model: null, minutes: 100, old: 40 },
  { N: 60, mix: BALANCED, D: 30, model: 2, minutes: 40, old: 40 },
  { N: 60, mix: HARD, D: 45, model: null, minutes: 135, old: 45 },
  { N: 60, mix: HARD, D: 45, model: 2, minutes: 40, old: 45 },
  { N: 100, mix: EASY, D: 75, model: null, minutes: 85, old: 20 },
  { N: 100, mix: EASY, D: 75, model: 2, minutes: 30, old: 20 },
  { N: 100, mix: BALANCED, D: 45, model: null, minutes: 155, old: 50 },
  { N: 100, mix: BALANCED, D: 45, model: 2, minutes: 55, old: 50 },
];
const pieceFor = ({ N, mix, D, model }) => makePiece({ N, mix, D, reviewModel: model });
const label = (r) => `${r.N} measures, ${r.mix.split(" (")[0]}, ${r.D} days, ${r.model === 2 ? "updated plan" : "earlier plan"}`;
const oldFigureOf = (p) => minutesPerDayForDaysPlan(generateAllChunks(p), p.daysToLearn, p.practiceDaysPerWeek || 7);

describe("[Pass 150] the figure is what the plan really asks, reviews included", () => {
  test("recorded figures, on both review plans", () => {
    clearMinutesPlanCache();
    for (const r of RECORDED) {
      const fig = averagePracticeDay(pieceFor(r));
      assert.ok(fig, label(r));
      assert.equal(fig.minutes, r.minutes, label(r));
    }
  });

  test("[drift guard] it is the played-forward average day of test/review-sim-helper.mjs (the hand-kept copy of handleLogSession), on both plans", () => {
    clearMinutesPlanCache();
    // The helper keeps a run-through beside the day's tasks; a person spends it, so it is in.
    for (const r of RECORDED.filter((x) => x.N === 60 || x.D === 45)) {
      const p = pieceFor(r);
      const { piece, rows } = runPlan(p, { throughDay: r.D });
      const helper = measureRun(piece, rows, { withRunThroughs: true });
      const fig = averagePracticeDay(p);
      assert.ok(Math.abs(fig.average - helper.mean) < 1e-9, `${label(r)}: ${fig.average} against the helper's ${helper.mean}`);
      assert.equal(fig.practiceDays, helper.days, label(r));
    }
  });

  test("the whole plan is played to its date, not stopped once every chunk is learned", () => {
    clearMinutesPlanCache();
    // 60 measures, balanced, 30 days, updated plan: every chunk is in Holding on day 25 of 30
    // (26 before the review price pass: cheaper reviews also place a little differently).
    const r = RECORDED[1];
    const fig = averagePracticeDay(pieceFor(r));
    assert.equal(fig.learnedDay, 25);
    assert.equal(fig.practiceDays, 29, "every practice day to the date (the final run-through day is not one)");
  });

  test("rounded UP to the next 5 minutes: never below the played-forward average, and less than 5 above it", () => {
    clearMinutesPlanCache();
    for (const r of RECORDED) {
      const fig = averagePracticeDay(pieceFor(r));
      assert.equal(fig.minutes % DAY_FIGURE_STEP, 0, label(r));
      assert.ok(fig.minutes >= fig.average && fig.minutes < fig.average + DAY_FIGURE_STEP, label(r));
    }
  });

  test("the updated plan asks less a day than today's plan for the same piece and date (Pass 144's finding)", () => {
    clearMinutesPlanCache();
    for (const r of RECORDED.filter((x) => x.model === 2)) {
      const earlier = averagePracticeDay(pieceFor({ ...r, model: null }));
      assert.ok(averagePracticeDay(pieceFor(r)).average < earlier.average, label(r));
    }
  });

  test("the price is the schedule's own: the first practice day is the timeline's day one, at effort * EFFORT_TO_MIN", () => {
    // Day 1 of any plan holds only new chunks, so its minutes are their effort at the app's rate.
    for (const model of [null, 2]) {
      const p = makePiece({ N: 60, mix: BALANCED, D: 30, reviewModel: model });
      const { rows } = playDaysPlan(daysPlanStructureOf(p), 30, model);
      const { rows: helperRows } = runPlan(p, { throughDay: 1 });
      assert.equal(rows[0].day, 1);
      assert.equal(rows[0].minutes, helperRows[0].minutes);
      const chunkSet = generateAllChunks(p);
      const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
      assert.equal(rows[0].minutes, helperRows[0].tasks.reduce((s, id) => s + byId[id].effort * EFFORT_TO_MIN, 0));
    }
  });
});

describe("[regression, Pass 150] the first-time-only figure does not come back", () => {
  test("on every recorded plan the figure shown is not the earlier rule's (which also understated today's plan's real average day)", () => {
    clearMinutesPlanCache();
    for (const r of RECORDED) {
      const p = pieceFor(r);
      const fig = averagePracticeDay(p);
      assert.equal(oldFigureOf(p), r.old, `${label(r)}: the earlier figure as recorded`);
      if (r.model === 2) {
        // Since the review price pass a review on the updated plan costs 0.7 of learning, and
        // the earlier rule (kept for the saved minutes per day, which still prices a review in
        // full) can sit AT or ABOVE the real average day of a short plan: 60 measures in 30
        // days reads 39.2 against the earlier 40, 60 hard in 45 days reads 39.7 against 45. So
        // for these rows the guard is that the figure is the played-forward one, not the earlier
        // rule's number (the unrounded average is not the earlier figure, and the screens'
        // wiring is pinned by the two source tests below).
        assert.notEqual(fig.average, r.old, `${label(r)}: the figure shown is the played-forward average, not the earlier rule`);
        continue;
      }
      assert.ok(r.old < fig.average, `${label(r)}: the earlier figure ${r.old} understates ${fig.average}`);
      assert.ok(fig.minutes > r.old, `${label(r)}: the figure shown (${fig.minutes}) must not be the earlier one (${r.old})`);
    }
  });

  test("ScheduleFields shows this figure on the days-mode line and in the over-2-hours note, not the saved minutes per day", () => {
    const src = read("../src/components/fields/ScheduleFields.jsx");
    assert.match(src, /import \{[^}]*\baveragePracticeDay\b[^}]*\} from "\.\.\/\.\.\/lib\/minutesPlan"/);
    assert.match(src, /averagePracticeDay\(\{ \.\.\.draft, daysToLearn: planDays \}\)/, "worked out at the length the date gives");
    assert.match(src, /At least <strong className="mono">\{formatMinutes\(realDay\.minutes\)\}<\/strong>\/day on average/);
    assert.match(src, /const dayFigure = realDay \? realDay\.minutes : draft\.minutesPerDay;/);
    assert.match(src, /const overloaded = draft\.scheduleMode === "days" && dayFigure > MAX_RECOMMENDED_MINUTES_PER_DAY;/);
    assert.match(src, /formatMinutes\(dayFigure\)\}<\/strong>\/day\{realDay \? " on average" : ""\}/, "the note's number is the line's number");
    // The earlier rule lives in lib/scheduling.js only: inlined again here, it would be
    // the obvious thing to show.
    assert.doesNotMatch(src, /LIBERAL_FACTOR|\/ 0\.65/);
  });

  test("the Settings summary shows the same figure for a plan set by a date", () => {
    const src = read("../src/components/tabs/SettingsTab.jsx");
    assert.match(src, /import \{ averagePracticeDay \} from "\.\.\/\.\.\/lib\/minutesPlan";/);
    assert.match(src, /const realDay = averagePracticeDay\(piece\);/);
    assert.match(src, /<dt>Schedule<\/dt><dd className="mono">\{scheduleSummary\(piece\)\}<\/dd>/);
    assert.match(src, /at least \$\{formatMinutes\(realDay\.minutes\)\}\/day on average/);
  });
});

describe("[Pass 150] display only: the saved minutes per day and every schedule are unchanged", () => {
  // The rule exactly as it stood inline in ScheduleFields.jsx's effect before this pass.
  function ruleBeforePass150(chunkSet, calendarDays, practiceDaysPerWeek) {
    const totalMinutesNeeded = (chunkSet.all.reduce((s, c) => s + c.effort, 0) * EFFORT_TO_MIN) / 0.65;
    const practiceDayCount = Math.max(1, Math.round((calendarDays * practiceDaysPerWeek) / 7));
    const consolidationDays = practiceDayCount >= 5 ? 1 : 0;
    const learningDays = Math.max(1, practiceDayCount - consolidationDays);
    return Math.max(10, Math.ceil((totalMinutesNeeded * LIBERAL_FACTOR) / learningDays / 5) * 5);
  }

  test("minutesPerDayForDaysPlan is the earlier rule, value for value", () => {
    for (const N of [8, 24, 60, 100, 200, 400]) {
      for (const mix of [EASY, BALANCED, HARD]) {
        const chunkSet = generateAllChunks(makePiece({ N, mix, D: 30 }));
        for (const days of [1, 4, 5, 7, 14, 30, 45, 75, 120, 365]) {
          for (const perWeek of [3, 5, 7]) {
            assert.equal(minutesPerDayForDaysPlan(chunkSet, days, perWeek), ruleBeforePass150(chunkSet, days, perWeek), `${N} ${mix} ${days} days ${perWeek}/week`);
          }
        }
      }
    }
  });

  test("ScheduleFields still saves the earlier rule as minutes per day", () => {
    const src = read("../src/components/fields/ScheduleFields.jsx");
    assert.match(src, /const needed = minutesPerDayForDaysPlan\(chunkSet, calendarDays, practiceDaysPerWeek\);\s*if \(calendarDays !== draft\.daysToLearn\) set\(\{ daysToLearn: calendarDays \}\);\s*if \(needed !== draft\.minutesPerDay\) set\(\{ minutesPerDay: needed \}\);/);
    // Never the new figure: the reschedule check, the revival plan and today's plan's
    // final day read the saved value as an input.
    assert.doesNotMatch(src, /set\(\{[^}]*minutesPerDay:\s*(realDay|dayFigure)/);
  });

  test("nothing in a load, a merge or a schedule calls it (it is read by two screens only)", () => {
    // A call or an import; a comment naming the function is fine.
    const uses = /\b(averagePracticeDay|playDaysPlan)\(|import[^;]*\b(averagePracticeDay|playDaysPlan)\b/;
    for (const f of ["storage.js", "pieceMerge.js", "scheduling.js", "maintenance.js", "ladder.js", "revival.js", "accountSync.js", "tabSync.js"]) {
      assert.doesNotMatch(read(`../src/lib/${f}`), uses, f);
    }
    assert.doesNotMatch(read("../src/App.jsx"), uses, "App.jsx");
  });

  test("it does not change the piece it is given", () => {
    clearMinutesPlanCache();
    const p = pieceFor(RECORDED[3]);
    const before = JSON.stringify(p);
    averagePracticeDay(p);
    assert.equal(JSON.stringify(p), before);
  });
});

describe("[Pass 150] when there is no figure, the saved minutes per day is shown as before", () => {
  test("a plan set by minutes per day: none (its line is the day count, Pass 143)", () => {
    assert.equal(averagePracticeDay(makePiece({ N: 60, mix: BALANCED, D: 30, scheduleMode: "minutes" })), null);
  });

  test("a revival: none (its plan is packed from the saved minutes per day itself)", () => {
    const p = { ...pieceFor(RECORDED[0]), revival: { active: true } };
    assert.equal(averagePracticeDay(p), null);
    assert.ok(averagePracticeDay({ ...p, revival: { active: false } }), "an ended revival is an ordinary piece again");
  });

  test("nothing to practice: none", () => {
    assert.equal(averagePracticeDay(makePiece({ N: 0, mix: BALANCED, D: 30 })), null);
  });

  test("a simulation that fails: none, and nothing is thrown into the page", () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
      assert.equal(averagePracticeDay(pieceFor(RECORDED[0]), () => { throw new Error("boom"); }), null);
    } finally {
      console.warn = warn;
    }
  });
});

describe("[Pass 150] a pure function of the plan's structure, its length and its review plan", () => {
  test("not of the start date, the progress, a marker, the saved minutes per day, the name or the clock", () => {
    clearMinutesPlanCache();
    const p = pieceFor(RECORDED[1]);
    const want = averagePracticeDay(p).average;
    const variants = [
      { ...p, startDate: "2031-07-09" },
      { ...p, progress: { c1: { doneDays: [1], sessions: [{ day: 1, outcome: "pass" }], stage: "holding" } } },
      { ...p, rescheduleMarker: { asOfDay: 5, previous: null } },
      { ...p, minutesPerDay: 999 },
      { ...p, name: "Another name", notes: "notes" },
    ];
    for (const v of variants) {
      clearMinutesPlanCache();
      assert.equal(averagePracticeDay(v).average, want);
    }
    const RealDate = Date;
    globalThis.Date = class extends RealDate {
      constructor(...a) {
        super(...(a.length ? a : [Date.UTC(2040, 0, 1)]));
      }
      static now() {
        return RealDate.UTC(2040, 0, 1);
      }
    };
    try {
      clearMinutesPlanCache();
      assert.equal(averagePracticeDay(p).average, want);
    } finally {
      globalThis.Date = RealDate;
    }
  });

  test("the saved minutes per day is not part of what it reads (ScheduleFields rewrites it)", () => {
    assert.equal("minutesPerDay" in daysPlanStructureOf(pieceFor(RECORDED[0])), false);
  });

  test("the length, the review plan and the practice days a week each move it", () => {
    clearMinutesPlanCache();
    const p = pieceFor(RECORDED[1]);
    const base = averagePracticeDay(p).average;
    assert.notEqual(averagePracticeDay({ ...p, daysToLearn: 45 }).average, base, "length");
    assert.notEqual(averagePracticeDay({ ...p, reviewModel: null }).average, base, "review plan");
    const fiveDays = averagePracticeDay({ ...p, practiceDaysPerWeek: 5 });
    assert.notEqual(fiveDays.average, base, "practice days a week");
    assert.ok(fiveDays.practiceDays < averagePracticeDay(p).practiceDays, "rest days are not practice days");
  });

  test("it is remembered, and a different length or plan is not served from memory", () => {
    clearMinutesPlanCache();
    const p = pieceFor(RECORDED[1]);
    const a = averagePracticeDay(p);
    assert.equal(averagePracticeDay({ ...p, name: "renamed" }), a, "same structure: the same answer, from memory");
    assert.notEqual(averagePracticeDay({ ...p, daysToLearn: 31 }), a);
    assert.notEqual(averagePracticeDay({ ...p, reviewModel: null }), a);
  });
});
