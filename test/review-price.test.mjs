// The review price pass (the owner's word, 2026-12-05; built 2026-12-17): on review model 2 a
// review is PLANNED at 0.7 of what learning the same chunk costs. Until now every plan priced a
// review the same as learning (Pass 66). Display and plan move together or not at all.
//
// A review's price is read in five places that must keep agreeing (CLAUDE.md, "Review cost is
// priced the same way"): computeTimeline's `reviewEffortOf` (the day's minutes, the smoothing and
// the placement), computeDueReviews / computeDueOnDate (the due list), the minutes plan's simulated
// learner, test/review-sim-helper.mjs (its hand-kept mirror) and the practice card
// (`plannedMinutesFor` and `timerAlertMinutes`, given the share by the two live review callers).
// Every test here restates the numbers (0.7, 2.5) instead of reading the constants, so a change to
// one of them has to be seen and agreed. A piece on today's plan must stay exactly as it was.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { generateAllChunks } from "../src/lib/chunking.js";
import { REVIEW_PRICE_SHARE } from "../src/lib/constants.js";
import { getEffectiveTimeline, reviewPriceShare, timerAlertMinutes, TIMER_ALERT_FLOOR_MINUTES } from "../src/lib/scheduling.js";
import { computeDueReviews, computeDueOnDate, totalDueMinutes } from "../src/lib/maintenance.js";
import { plannedMinutesFor } from "../src/lib/plannedMinutes.js";
import { nextReturnEffort, nextReviewForm, isReturnDue } from "../src/lib/reviewForms.js";
import { playMinutesPlan, planStructureOf, modelTwoMinutesPlan, clearMinutesPlanCache } from "../src/lib/minutesPlan.js";
import { dateOfDay, dayAsTheAppSeesIt, makePiece, runPlan } from "./review-sim-helper.mjs";

const BAL = "balanced (50/25/25)";
const HARD = "mostly hard (25/25/50)";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

// A piece played for a while, so reviews, returns in each form and next-day touches all exist.
const played = (reviewModel, { N = 48, mix = BAL, D = 30, throughDay = 14 } = {}) =>
  runPlan(makePiece({ N, mix, D, reviewModel }), { throughDay }).piece;

describe("[review price] the share and where it applies", () => {
  test("0.7 on review model 2, exactly 1 for every other piece", () => {
    assert.equal(REVIEW_PRICE_SHARE, 0.7);
    assert.equal(reviewPriceShare({ reviewModel: 2 }), 0.7);
    for (const piece of [null, undefined, {}, { reviewModel: null }, { reviewModel: undefined }, { reviewModel: 1 }]) {
      assert.equal(reviewPriceShare(piece), 1);
    }
  });
});

describe("[review price] the plan: a day's minutes price a review at 0.7 on the updated plan, in full on today's", () => {
  // Day minutes are `Math.round(minutesFor(day))` (computeTimeline): new and special tasks at
  // effort * 2.5, a review at its form's effort * 2.5 * share, plus the day's early run-through.
  const expectedDayMinutes = (piece, chunkSet, day, share) => {
    const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
    const learning = [...day.newChunkIds, ...day.specialChunkIds].map((id) => byId[id].effort * 2.5);
    const reviews = day.reviewChunkIds.map((id) => {
      const c = byId[id];
      const effort = piece.reviewModel === 2 && c.kind === "section" ? nextReturnEffort(c, chunkSet, piece.progress) : c.effort;
      return effort * 2.5 * share;
    });
    return Math.round(sum(learning) + sum(reviews) + (day.runThroughMinutes || 0));
  };

  for (const [model, share] of [[2, 0.7], [null, 1]]) {
    test(`${model === 2 ? "the updated plan" : "today's plan"}: every day of the timeline adds up at a review price of ${share}`, () => {
      const piece = played(model);
      const chunkSet = generateAllChunks(piece);
      const timeline = getEffectiveTimeline(piece, chunkSet, { asOfDay: 15 });
      let reviewDays = 0;
      timeline.days.forEach((day) => {
        if (day.type !== "learning") return;
        if (day.reviewChunkIds.length) reviewDays += 1;
        assert.equal(day.minutes, expectedDayMinutes(piece, chunkSet, day, share), `day ${day.dayNumber}`);
      });
      assert.ok(reviewDays >= 5, `setup: ${reviewDays} days hold a review`);
    });
  }

  test("the next-day touch is a review too: it is priced at 0.7 on the updated plan", () => {
    // Day 2 of a plan holds the next-day touch for each chunk learned on day 1 that earns one.
    const piece = makePiece({ N: 48, mix: HARD, D: 30, reviewModel: 2 });
    const chunkSet = generateAllChunks(piece);
    const day2 = getEffectiveTimeline(piece, chunkSet, { asOfDay: 1 }).days[1];
    assert.ok(day2.reviewChunkIds.length >= 1, "setup: day 2 has a touch");
    assert.equal(day2.minutes, expectedDayMinutes(piece, chunkSet, day2, 0.7));
    assert.notEqual(day2.minutes, expectedDayMinutes(piece, chunkSet, day2, 1), "and it is not the full price");
  });

  test("the timeline and the simulated learner (the helper's default price) agree day by day, the due list's rounding aside", () => {
    // After each day, what the app would list for the NEXT day (the timeline with the live due
    // list merged in) is compared with what the learner then really does on it. Only on days where
    // every review is a plain return of its chunk or the next-day touch: a join or a combo credits a
    // neighbour half a pass, which can change that neighbour's own form LATER IN THE SAME DAY, and the
    // plan (made at the start of the day) cannot know that. That mismatch is older than the price and
    // is not what this test is about.
    const next = {};
    const { rows } = runPlan(makePiece({ N: 48, mix: BAL, D: 30, reviewModel: 2 }), {
      throughDay: 24,
      afterDay: (p, d) => {
        const { day, merged } = dayAsTheAppSeesIt(p, d + 1);
        if (!(day && merged && day.type === "learning")) return;
        const chunkSet = generateAllChunks(p);
        const byId = Object.fromEntries(chunkSet.all.map((c) => [c.id, c]));
        const plain = merged.reviewChunkIds.every(
          (id) => !isReturnDue(p.progress[id], dateOfDay(d + 1)) || nextReviewForm(byId[id], chunkSet, p.progress).form === "chunk"
        );
        if (plain) next[d + 1] = merged.minutes;
      },
    });
    let compared = 0;
    rows.forEach((r) => {
      if (r.type !== "learning" || next[r.day] == null) return;
      compared += 1;
      const done = r.minutes + r.runThroughMinutes;
      assert.ok(Math.abs(done - next[r.day]) <= 0.5 + 0.5 * r.tasks.length, `day ${r.day}: the learner did ${done}, the list said ${next[r.day]}`);
    });
    assert.ok(compared >= 8, `setup: ${compared} days compared`);
  });

  test("the helper's default price is the app's: 0.7 on the updated plan, 1 on today's (a day of reviews costs less)", () => {
    const upd = makePiece({ N: 48, mix: BAL, D: 30, reviewModel: 2 });
    const defaulted = runPlan(upd, { throughDay: 14 }).rows;
    const full = runPlan(upd, { throughDay: 14, price: 1 }).rows;
    assert.ok(sum(defaulted.map((r) => r.minutes)) < sum(full.map((r) => r.minutes)) * 0.95, "the default is cheaper than the full price");
    const old = makePiece({ N: 48, mix: BAL, D: 30 });
    assert.deepEqual(runPlan(old, { throughDay: 14 }).rows, runPlan(old, { throughDay: 14, price: 1 }).rows);
  });
});

describe("[review price] the due list and the card agree with the plan", () => {
  test("a due item costs 0.7 of its form's learning price on the updated plan, and the full price on today's", () => {
    for (const [model, share] of [[2, 0.7], [null, 1]]) {
      const piece = played(model, { throughDay: 20 });
      const chunkSet = generateAllChunks(piece);
      // One day past what was practised, so reviews of every stage are due.
      const due = computeDueReviews(piece, chunkSet, dateOfDay(60));
      assert.ok(due.length >= 5, `setup: ${due.length} due`);
      due.forEach((it) => {
        const priced = model === 2 && it.formChunk ? it.formChunk : it.chunk;
        assert.equal(it.minutes, Math.round((priced.effort || 1) * 2.5 * share), `${it.chunkId}`);
      });
      assert.equal(totalDueMinutes(due), sum(due.map((i) => i.minutes)));
    }
  });

  test("the day-by-day query prices the same way", () => {
    const piece = played(2, { throughDay: 20 });
    const chunkSet = generateAllChunks(piece);
    let seen = 0;
    for (let d = 21; d <= 70; d++) {
      computeDueOnDate(piece, chunkSet, dateOfDay(d)).forEach((it) => {
        seen += 1;
        assert.equal(it.minutes, Math.round((it.formChunk ? it.formChunk : it.chunk).effort * 2.5 * 0.7));
      });
    }
    assert.ok(seen >= 3, `setup: ${seen} items`);
  });

  test("the card shows the list's number: plannedMinutesFor with the share is what the due item says", () => {
    const piece = played(2, { throughDay: 20 });
    const chunkSet = generateAllChunks(piece);
    computeDueReviews(piece, chunkSet, dateOfDay(60)).forEach((it) => {
      assert.equal(plannedMinutesFor(it.formChunk || it.chunk, reviewPriceShare(piece)), it.minutes);
    });
  });

  test("the card's numbers: 10 minutes to learn a 4-measure Workable chunk is 7 to review, 20 is 14, 30 is 21", () => {
    for (const [effort, learn, review] of [[4, 10, 7], [8, 20, 14], [12, 30, 21]]) {
      assert.equal(plannedMinutesFor({ effort }), learn, "no share given: the price it always had");
      assert.equal(plannedMinutesFor({ effort }, 1), learn);
      assert.equal(plannedMinutesFor({ effort }, 0.7), review);
    }
    assert.equal(plannedMinutesFor({ effort: 0 }, 0.7), null, "no price stays no price");
    assert.equal(plannedMinutesFor(null, 0.7), null);
  });

  test("the timer reminder follows the planned time, and its 5-minute floor still holds after the share", () => {
    assert.equal(TIMER_ALERT_FLOOR_MINUTES, 5);
    assert.equal(timerAlertMinutes({ effort: 12 }), 30);
    assert.equal(timerAlertMinutes({ effort: 12 }, 0.7), 21);
    assert.equal(timerAlertMinutes({ effort: 8 }, 0.7), 14);
    assert.equal(timerAlertMinutes({ effort: 4 }, 0.7), 7);
    assert.equal(timerAlertMinutes({ effort: 2 }), 5, "a 5-minute learning card");
    assert.equal(timerAlertMinutes({ effort: 2.4 }, 0.7), 5, "planned 4 minutes after the share, held to the floor");
    assert.equal(timerAlertMinutes({}, 0.7), null, "a card with no price never alerts");
  });
});

describe("[review price] the minutes plan's simulated learner prices a review at 0.7 on the updated plan", () => {
  test("a minutes plan's days are cheaper than the same plan with every review at the full price", () => {
    const piece = makePiece({ N: 60, mix: BAL, D: 30, scheduleMode: "minutes", reviewModel: 2, minutesPerDay: 30 });
    const structure = planStructureOf(piece);
    const run = playMinutesPlan(structure, 90);
    const full = runPlan({ ...piece, daysToLearn: 90 }, { throughDay: 60, price: 1 }).rows.filter((r) => r.type === "learning");
    const cheap = runPlan({ ...piece, daysToLearn: 90 }, { throughDay: 60 }).rows.filter((r) => r.type === "learning");
    assert.ok(sum(cheap.map((r) => r.minutes)) < sum(full.map((r) => r.minutes)) * 0.95);
    // and the learner is the cheaper one, day for day (run-throughs apart)
    run.rows.slice(0, 30).forEach((r, i) => {
      assert.ok(Math.abs(r.minutes - r.runThroughMinutes - cheap[i].minutes) < 1e-9, `day ${r.day}`);
    });
  });

  test("recorded: the lengths this moved (the full list is in Decisions.md)", () => {
    clearMinutesPlanCache();
    const len = (o) => modelTwoMinutesPlan(makePiece({ D: 30, scheduleMode: "minutes", reviewModel: 2, ...o })).days;
    assert.equal(len({ N: 100, mix: BAL, minutesPerDay: 30 }), 111);
    assert.equal(len({ N: 200, mix: BAL, minutesPerDay: 60 }), 126);
  });
});

describe("[review price] what the pass leaves alone, and that nothing else reads the share", () => {
  const sources = (dir, ext) =>
    readdirSync(new URL(dir, import.meta.url), { recursive: true })
      .filter((f) => f.endsWith(ext))
      .map((f) => [`${dir}${f}`, read(`${dir}${f}`)]);
  const srcFiles = [...sources("../src/", ".js"), ...sources("../src/", ".jsx")];
  // Code only: a comment may name the function without calling it.
  const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const filesWith = (needle) => srcFiles.filter(([, text]) => code(text).includes(needle)).map(([f]) => f.replace("../src/", "")).sort();

  test("the constant is read in one place (reviewPriceShare), and that function in the five readers' files only", () => {
    assert.deepEqual(filesWith("REVIEW_PRICE_SHARE"), ["lib/constants.js", "lib/scheduling.js"]);
    // a new reader of a review's price is a new decision: add it here on purpose
    assert.deepEqual(filesWith("reviewPriceShare"), [
      "components/tabs/TodayTab.jsx",
      "components/tabs/today/DayChecklist.jsx",
      "lib/maintenance.js",
      "lib/minutesPlan.js",
      "lib/scheduling.js",
    ]);
  });

  test("a card gets the share from its caller, never from its role (a revival card is also role \"review\")", () => {
    const card = code(read("../src/components/tabs/today/ChecklistItem.jsx"));
    assert.match(card, /priceShare = 1,/);
    assert.match(card, /plannedMinutesFor\(formChunk, priceShare\)/);
    assert.match(card, /timerAlertMinutes\(formChunk, priceShare\)/);
    assert.doesNotMatch(card, /reviewPriceShare|REVIEW_PRICE_SHARE/);
    assert.equal((card.match(/priceShare\s*=/g) || []).length, 1, "the prop's default is the only assignment");
    const day = read("../src/components/tabs/today/DayChecklist.jsx");
    assert.equal((day.match(/priceShare=/g) || []).length, 1, "one live caller in DayChecklist");
    assert.match(day, /priceShare=\{role === "review" \? reviewPriceShare\(piece\) : 1\}/);
    const today = read("../src/components/tabs/TodayTab.jsx");
    assert.equal((today.match(/priceShare=/g) || []).length, 1, "only the due list; the revival cards stay at the full price");
    const dueList = today.slice(today.indexOf("function DueReviewPanel"), today.indexOf("export function TodayTab"));
    assert.match(dueList, /priceShare=\{reviewPriceShare\(piece\)\}/);
  });

  test("revival, the reschedule fit, the older day-count rule and the Progress panel do not read it", () => {
    for (const f of ["lib/revival.js", "lib/storage.js", "lib/utils.js", "components/tabs/ProgressTab.jsx"]) {
      const text = srcFiles.find(([name]) => name === `../src/${f}`)[1];
      assert.doesNotMatch(text, /reviewPriceShare|REVIEW_PRICE_SHARE/, f);
    }
    const sched = read("../src/lib/scheduling.js");
    for (const fn of ["computeDaysNeededForMinutesPerDay", "minutesPerDayForDaysPlan", "estimateRescheduleFit"]) {
      const start = sched.indexOf(`export function ${fn}`);
      assert.ok(start >= 0, fn);
      const body = sched.slice(start, sched.indexOf("\nexport ", start + 10));
      assert.doesNotMatch(body, /reviewPriceShare|REVIEW_PRICE_SHARE/, fn);
    }
  });

  test("Pass 145's pace is not stacked on it: lib/pace.js never reads the share and keeps its own 0.7", () => {
    const pace = read("../src/lib/pace.js");
    assert.doesNotMatch(pace, /reviewPriceShare|REVIEW_PRICE_SHARE/);
    assert.match(pace, /export const REVIEW_SHARE_START = 0\.7;/);
  });
});
