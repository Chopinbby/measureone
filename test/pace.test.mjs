// Pass 145 — your own pace (lib/pace.js).
//
// A time estimate learned from the person's own timed sessions, shown on a practice card
// and on Progress. DISPLAY ONLY: the last group below fails if any schedule, ladder or
// plan file reads it. Cards have no render harness (see test/session-undo.test.mjs), which
// is why everything that decides a number lives in lib/.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generatePracticeChunks } from "../src/lib/chunking.js";
import { EFFORT_TO_MIN } from "../src/lib/constants.js";
import {
  PACE_TRUST_K,
  REVIEW_SHARE_START,
  PACE_MIN_CHUNKS,
  median,
  paceTrust,
  chunkDays,
  dayFigure,
  chunkFigures,
  pieceTimingFacts,
  buildPaceModel,
  paceEstimateFor,
  paceLineText,
  describePace,
} from "../src/lib/pace.js";

// ---- fixtures ---------------------------------------------------------------

function piece(measures, difficulty, progress = {}) {
  return {
    id: "p1",
    name: "Test piece",
    totalMeasures: measures,
    measureDifficulty: Array.from({ length: measures }, () => difficulty),
    chunkMode: "custom",
    customChunkSize: 4,
    recurringMode: "none",
    recurringMeasures: 0,
    recurringPairs: [],
    practiceDaysPerWeek: 7,
    minutesPerDay: 40,
    scheduleMode: "days",
    daysToLearn: 30,
    startDate: "2026-01-01",
    status: "active",
    progress,
    sections: [],
  };
}

// One logged session. `minutes` null means a session with no timer time.
function S(day, outcome, minutes, extra = {}) {
  return {
    day,
    outcome,
    cleanReps: 4,
    bpm: 60,
    loggedAt: 1_700_000_000_000 + day * 86_400_000,
    loggedDate: `2026-01-${String(day).padStart(2, "0")}`,
    ...(minutes == null ? {} : { durationSeconds: Math.round(minutes * 60) }),
    ...extra,
  };
}

const PASS = "pass";
const PARTIAL = "soft-miss";
const entry = (...sessions) => ({ doneDays: [...new Set(sessions.map((s) => s.day))], sessions });
const minutesOf = (seconds) => Math.round((seconds / 60) * 1000) / 1000;

// A figure for one chunk's sessions, as the card would work it out.
function learning(...sessions) {
  return chunkFigures(chunkDays(entry(...sessions))).learningSeconds;
}

// ---- the two-logs rule --------------------------------------------------------

describe("two logs of one chunk in one day (the owner's rule, 2026-12-05)", () => {
  test("a Partial pass then a Full pass is ONE pass: added (10 + 6 = 16)", () => {
    assert.equal(minutesOf(learning(S(1, PARTIAL, 10), S(1, PASS, 6))), 16);
  });

  test("two Full passes in a day are two passes: averaged ((6 + 4) / 2 = 5)", () => {
    assert.equal(minutesOf(learning(S(1, PASS, 6), S(1, PASS, 4))), 5);
  });

  test("Partial 10, Full 6, Full 4: the first pass took 16, the second 4, so 10", () => {
    assert.equal(minutesOf(learning(S(1, PARTIAL, 10), S(1, PASS, 6), S(1, PASS, 4))), 10);
  });

  test("attempts after the day's last Full pass are left out (Full 6 then Partial 4 reads 6)", () => {
    assert.equal(minutesOf(learning(S(1, PASS, 6), S(1, PARTIAL, 4))), 6);
  });

  test("a day with no Full pass adds everything, and days before the pass are added", () => {
    assert.equal(minutesOf(learning(S(1, PARTIAL, 10), S(2, PARTIAL, 8), S(3, PASS, 5))), 23);
    // two logs on the pass day are averaged; the earlier day is added to that figure
    assert.equal(minutesOf(learning(S(1, PARTIAL, 20), S(2, PASS, 16), S(2, PASS, 6))), 31);
  });

  test("dayFigure: nothing logged reads as unusable, never as zero minutes", () => {
    assert.equal(dayFigure([]).complete, false);
  });
});

// ---- what counts --------------------------------------------------------------

describe("what is left out of the figures", () => {
  test("skipped, provisional, confirmed-Interleaved, Interleaved-marked and join or combo attempts do not count", () => {
    const e = entry(
      S(1, PASS, 99, { skipped: true }),
      S(1, PARTIAL, 99, { provisional: true }),
      S(1, PARTIAL, 99, { provisional: false }), // a provisional attempt once confirmed: only Interleaved makes one
      S(1, PASS, 99, { interleaved: true }),
      S(1, PASS, 99, { form: "join", partnerIds: ["c5"] }),
      S(1, PASS, 99, { form: "combo", partnerIds: ["c5"] }),
      S(1, PASS, 6, { form: "chunk" }),
      S(2, PASS, 3) // an ordinary card session carries none of those keys
    );
    const days = chunkDays(e);
    assert.deepEqual(days.map((d) => d.day), [1, 2]);
    assert.equal(minutesOf(chunkFigures(days).learningSeconds), 6, "only the form:'chunk' pass on day 1 counts, so learning ends there");
  });

  test("a stretch with an untimed attempt on the way is not used at all (a total with a hole reads short)", () => {
    assert.equal(learning(S(1, PARTIAL, null), S(2, PASS, 10)), null);
    assert.equal(learning(S(1, PASS, null)), null);
  });

  test("no Full pass yet: no learning time and no reviews", () => {
    const f = chunkFigures(chunkDays(entry(S(1, PARTIAL, 10), S(2, PARTIAL, 5))));
    assert.equal(f.passed, false);
    assert.equal(f.learningSeconds, null);
    assert.deepEqual(f.reviews, []);
  });

  test("review days after the first Full pass are numbered in the order they were logged; an untimed one is null", () => {
    const f = chunkFigures(chunkDays(entry(S(1, PASS, 30), S(5, PASS, 12), S(9, PARTIAL, null), S(14, PASS, 8))));
    assert.equal(minutesOf(f.learningSeconds), 30);
    assert.deepEqual(f.reviews.map((r) => (r == null ? null : minutesOf(r))), [12, null, 8]);
  });
});

// ---- the cap -----------------------------------------------------------------

describe("one attempt is capped at 3 times the typical attempt of its difficulty", () => {
  // Six hard chunks (24 measures, 4 each, difficulty 3), each learned in a single 10 minute
  // Full pass; chunk c1 also has a forgotten timer: a 600 minute Partial pass first.
  const progress = {};
  ["c1", "c5", "c9", "c13", "c17", "c21"].forEach((id) => {
    progress[id] = entry(S(1, PASS, 10));
  });
  progress.c1 = entry(S(1, PARTIAL, 600), S(1, PASS, 10));
  const p = piece(24, 3, progress);

  test("the cap is 3 x the median attempt once there are 5 timed attempts, and none before", () => {
    const model = buildPaceModel({ p1: p });
    assert.equal(model.caps.hard, 3 * 10 * 60);
    assert.equal(model.caps.easy, Infinity);
    const few = buildPaceModel({ p1: piece(24, 3, { c1: entry(S(1, PASS, 10)) }) });
    assert.equal(few.caps.hard, Infinity, "one timed attempt is too few to say what a typical one is");
  });

  test("a forgotten timer reads as at most the cap, not as 600 minutes", () => {
    const model = buildPaceModel({ p1: p });
    const fig = chunkFigures(chunkDays(p.progress.c1), model.caps.hard);
    assert.equal(minutesOf(fig.learningSeconds), 30 + 10);
    // and so the rate (the median over six chunks) is not dragged to the forgotten one
    assert.ok(Math.abs(model.byLabel.hard.rate - 10 / 12) < 1e-9);
  });
});

// ---- the blend ---------------------------------------------------------------

describe("how much the figures are trusted: n / (n + 10)", () => {
  test("0, 5, 10 and 50 chunks give 0, a third, a half and 83%", () => {
    assert.equal(PACE_TRUST_K, 10);
    assert.equal(paceTrust(0), 0);
    assert.ok(Math.abs(paceTrust(5) - 1 / 3) < 1e-12);
    assert.equal(paceTrust(10), 0.5);
    assert.ok(Math.abs(paceTrust(50) - 50 / 60) < 1e-12);
  });

  test("with nothing timed the rate in use is today's 2.5 and the review share is 0.7", () => {
    const model = buildPaceModel({ p1: piece(24, 3, {}) });
    assert.equal(model.byLabel.hard.n, 0);
    assert.equal(model.byLabel.hard.rateUsed, EFFORT_TO_MIN);
    assert.equal(REVIEW_SHARE_START, 0.7);
    model.byLabel.hard.reviews.forEach((r) => assert.equal(r.shareUsed, 0.7));
  });

  test("three chunks that took 3 minutes per size point: rate used is 3/13 of the way from 2.5 to 3", () => {
    // size = 4 measures x difficulty 3 = 12, so 36 minutes of learning is a rate of 3
    const p = piece(24, 3, { c1: entry(S(1, PASS, 36)), c5: entry(S(1, PASS, 36)), c9: entry(S(1, PASS, 36)) });
    const hard = buildPaceModel({ p1: p }).byLabel.hard;
    assert.equal(hard.n, 3);
    assert.ok(Math.abs(hard.rateUsed - ((3 / 13) * 3 + (10 / 13) * 2.5)) < 1e-12);
  });

  test("ten chunks, each reviewed at 40% of its learning time: review 1's share in use is 0.55", () => {
    const progress = {};
    for (let m = 1; m <= 37; m += 4) progress[`c${m}`] = entry(S(1, PASS, 36), S(5, PASS, 14.4));
    const model = buildPaceModel({ p1: piece(44, 3, progress) });
    const hard = model.byLabel.hard;
    assert.equal(hard.n, 10);
    assert.ok(Math.abs(hard.rateUsed - 2.75) < 1e-12, "half way from 2.5 to 3");
    const r1 = hard.reviews[0];
    assert.equal(r1.n, 10);
    assert.ok(Math.abs(r1.share - 0.4) < 1e-12);
    assert.ok(Math.abs(r1.shareUsed - 0.55) < 1e-12);
    assert.equal(hard.reviews[1].n, 0, "review 2 has no history, so it stays at the starting 0.7");
    assert.equal(hard.reviews[1].shareUsed, 0.7);
  });

  test("difficulty labels never mix: easy chunks do not move the hard rate", () => {
    const easy = piece(24, 1, { c1: entry(S(1, PASS, 20)), c5: entry(S(1, PASS, 20)), c9: entry(S(1, PASS, 20)) });
    const model = buildPaceModel([easy]);
    assert.equal(model.byLabel.easy.n, 3);
    assert.equal(model.byLabel.hard.n, 0);
    assert.equal(model.byLabel.hard.rateUsed, EFFORT_TO_MIN);
  });

  test("the history is every piece's: two pieces pool their chunks", () => {
    const a = piece(24, 3, { c1: entry(S(1, PASS, 36)), c5: entry(S(1, PASS, 36)) });
    const b = { ...piece(24, 3, { c1: entry(S(1, PASS, 36)) }), id: "p2" };
    assert.equal(buildPaceModel({ p1: a, p2: b }).byLabel.hard.n, 3);
    assert.equal(buildPaceModel({ p1: a }).byLabel.hard.n, 2, "a deleted piece takes its share of the history with it");
  });
});

// ---- the card's estimate -------------------------------------------------------

describe("paceEstimateFor: the number on a card", () => {
  const chunkOf = (p, id) => generatePracticeChunks(p).find((c) => c.id === id);
  // Three hard chunks learned at 3 minutes per size point (36 min each), and c13 untouched.
  const progress = { c1: entry(S(1, PASS, 36)), c5: entry(S(1, PASS, 36)), c9: entry(S(1, PASS, 36)) };
  const p = piece(24, 3, progress);
  const model = buildPaceModel({ p1: p });
  const rateUsed = (3 / 13) * 3 + (10 / 13) * 2.5;

  test("a chunk not yet started: effort x the rate in use, once 3 chunks of its difficulty are timed", () => {
    const est = paceEstimateFor(model, p, chunkOf(p, "c13"), 4);
    assert.deepEqual(est, { minutes: Math.round(12 * rateUsed), kind: "learning" });
    assert.equal(paceLineText(est), `your pace: about ${Math.round(12 * rateUsed)} min`);
  });

  test("with fewer than 3 timed chunks of the difficulty there is no estimate for a chunk not yet passed", () => {
    assert.equal(PACE_MIN_CHUNKS, 3);
    const two = piece(24, 3, { c1: progress.c1, c5: progress.c5 });
    assert.equal(paceEstimateFor(buildPaceModel({ p1: two }), two, chunkOf(two, "c13"), 4), null);
  });

  test("a chunk already started reads the same as an untouched one: no time-left figure, however long it has had", () => {
    [5, 60].forEach((minutes) => {
      const started = piece(24, 3, { ...progress, c13: entry(S(2, PARTIAL, minutes)) });
      const m = buildPaceModel({ p1: started });
      const whole = Math.round(12 * m.byLabel.hard.rateUsed);
      const est = paceEstimateFor(m, started, chunkOf(started, "c13"), 3);
      assert.deepEqual(est, { minutes: whole, kind: "learning" }, `after ${minutes} minutes`);
      assert.equal(paceLineText(est), `your pace: about ${whole} min`);
    });
  });

  test("a chunk that has passed: ITS OWN learning time x the review share in use (0.7 with no history)", () => {
    const est = paceEstimateFor(model, p, chunkOf(p, "c1"), 6);
    assert.deepEqual(est, { minutes: Math.round(36 * 0.7), kind: "review" });
  });

  test("it needs no history of other chunks: one chunk's own Full pass is enough for its own reviews", () => {
    const solo = piece(24, 3, { c1: entry(S(1, PASS, 20)) });
    const est = paceEstimateFor(buildPaceModel({ p1: solo }), solo, chunkOf(solo, "c1"), 5);
    assert.equal(est.minutes, 14);
  });

  test("the review number moves on: a second review reads the second share, not the first", () => {
    const progress10 = {};
    for (let m = 1; m <= 37; m += 4) progress10[`c${m}`] = entry(S(1, PASS, 36), S(5, PASS, 14.4));
    const big = piece(44, 3, { ...progress10, c41: entry(S(1, PASS, 36)) });
    const m = buildPaceModel({ p1: big });
    const c41 = chunkOf(big, "c41");
    assert.equal(paceEstimateFor(m, big, c41, 5).minutes, Math.round(36 * 0.55), "review 1: learned from ten chunks");
    const c1 = chunkOf(big, "c1");
    assert.equal(paceEstimateFor(m, big, c1, 9).minutes, Math.round(36 * 0.7), "review 2: nothing learned yet, back to 0.7");
  });

  test("a wrongly rated chunk corrects itself after its first Full pass", () => {
    // rated Workable (planned 10 min) but it really takes 30 minutes to learn
    const easy = piece(24, 1, { c1: entry(S(1, PASS, 30)) });
    assert.equal(Math.round(generatePracticeChunks(easy)[0].effort * EFFORT_TO_MIN), 10);
    const est = paceEstimateFor(buildPaceModel({ p1: easy }), easy, chunkOf(easy, "c1"), 4);
    assert.equal(est.minutes, 21, "30 x 0.7, not 10 x 0.7");
  });

  test("nothing is said once something is logged on the card today, or for a card with no price", () => {
    const logged = piece(24, 3, { ...progress, c13: entry(S(4, PARTIAL, 10)) });
    assert.equal(paceEstimateFor(buildPaceModel({ p1: logged }), logged, chunkOf(logged, "c13"), 4), null);
    assert.equal(paceEstimateFor(model, p, { id: "sr_1", kind: "section-run-through" }, 4), null);
    assert.equal(paceEstimateFor(model, p, { ...chunkOf(p, "c13"), kind: "transition" }, 4), null, "transitions and combos have no pace");
    assert.equal(paceEstimateFor(null, p, chunkOf(p, "c13"), 4), null);
  });

  test("a chunk whose learning was never fully timed has no review estimate", () => {
    const untimed = piece(24, 3, { c1: entry(S(1, PASS, null)) });
    assert.equal(paceEstimateFor(buildPaceModel({ p1: untimed }), untimed, chunkOf(untimed, "c1"), 5), null);
  });

  test("an estimate is never below 1 minute", () => {
    const quick = piece(24, 1, { c1: entry(S(1, PASS, 0.5)) });
    assert.equal(paceEstimateFor(buildPaceModel({ p1: quick }), quick, chunkOf(quick, "c1"), 5).minutes, 1);
  });
});

// ---- Progress's summary ----------------------------------------------------------

describe("describePace: one row per difficulty that has been timed", () => {
  test("rows only for labels with timed chunks, with the factor against the plan and the first review share", () => {
    const p = piece(24, 3, { c1: entry(S(1, PASS, 36)), c5: entry(S(1, PASS, 36)), c9: entry(S(1, PASS, 36)) });
    const rows = describePace(buildPaceModel({ p1: p }));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].label, "hard");
    assert.equal(rows[0].chunks, 3);
    assert.equal(rows[0].enough, true);
    assert.equal(rows[0].learningFactor, Math.round((((3 / 13) * 3 + (10 / 13) * 2.5) / 2.5) * 100) / 100);
    assert.equal(rows[0].firstReviewPercent, 70);
    assert.deepEqual(describePace(buildPaceModel({})), []);
    assert.deepEqual(describePace(null), []);
  });
});

// ---- plumbing --------------------------------------------------------------------

describe("plumbing", () => {
  test("a piece's facts are kept per piece object, and a piece nobody changed costs nothing to read again", () => {
    const p = piece(24, 3, { c1: entry(S(1, PASS, 10)) });
    assert.equal(pieceTimingFacts(p), pieceTimingFacts(p));
    assert.notEqual(pieceTimingFacts({ ...p }), pieceTimingFacts(p));
  });

  test("a broken piece contributes nothing and never throws", () => {
    assert.deepEqual(pieceTimingFacts(null), []);
    assert.deepEqual(pieceTimingFacts({}), []);
    assert.doesNotThrow(() => buildPaceModel({ a: null, b: { progress: null }, c: {} }));
  });

  test("median", () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 2.5);
    assert.equal(median([]), null);
  });
});

// ---- display only ---------------------------------------------------------------------

describe("display only: nothing that plans, schedules or judges may read the pace", () => {
  const read = (f) => readFileSync(new URL(`../src/lib/${f}`, import.meta.url), "utf8");
  for (const file of [
    "scheduling.js",
    "maintenance.js",
    "minutesPlan.js",
    "ladder.js",
    "reviewForms.js",
    "confidence.js",
    "revival.js",
    "storage.js",
    "pieceMerge.js",
    "accountSync.js",
    "technique.js",
  ]) {
    test(`${file} does not import pace.js`, () => {
      assert.ok(!/from\s+["']\.\/pace(\.js)?["']/.test(read(file)), `${file} reads the pace`);
    });
  }
});

// ---- the one contract no test can reach from a card ------------------------------------

describe("the Interleaved marker reaches the saved session", () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

  test("InterleavePanel sends `interleaved: true` on a logged turn, and handleLogSession writes it only when set", () => {
    assert.match(read("../src/components/tabs/today/InterleavePanel.jsx"), /interleaved:\s*true/);
    const app = read("../src/App.jsx");
    assert.match(app, /skipped, provisional, interleaved,/, "handleLogSession must read the marker from its input");
    assert.match(app, /\.\.\.\(interleaved === true \? \{ interleaved: true \} : \{\}\)/, "and write it only when it is true (no key on any other session)");
  });
});
