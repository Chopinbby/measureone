// Pass 144: the whole review plan (review model 2, Passes 138 to 143) checked as one thing.
//
// Every earlier pass tested its own rule. This file is the check that they still agree when
// ONE piece goes through all of them in the order a real person would meet them: learning,
// the next-day touch, windows, joins and focus blocks, an early run-through, a flagged chunk,
// a Partial pass, an Undo, a reschedule, a reload and a merge with a second device's copy.
// It also keeps a small, recorded version of the 48-plan grid (Pass 140, re-run in Pass 144).
//
// What it cannot see: nothing in components/ can be tested, and App.jsx's handlers are
// closures, so the three the story needs (Undo, a flag, an early run-through) are mirrored
// here line for line from App.jsx (handleUnlogSession, handleSetFlag, handleLogRunThrough),
// the same way test/session-undo.test.mjs and test/review-sim-helper.mjs mirror theirs. If one
// of those handlers changes, change its mirror here too.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { generateAllChunks } from "../src/lib/chunking.js";
import { getEffectiveTimeline, isReviewModelV2, passesNeededForChunk } from "../src/lib/scheduling.js";
import { applyRunThroughFlag, restoreDueByFromSnapshot, effectiveDueByDate } from "../src/lib/ladder.js";
import { computeDueReviews } from "../src/lib/maintenance.js";
import { nextReviewForm, isReturnDue, reversePartnerCredits } from "../src/lib/reviewForms.js";
import { buildRunThroughSession } from "../src/lib/plannedMinutes.js";
import { validateAndMigratePiece } from "../src/lib/storage.js";
import { canonicalPiece, planPieceMerge, piecePartFingerprints } from "../src/lib/pieceMerge.js";
import { dateOfDay, makePiece, logSession, runPlan, measureRun, MIXES } from "./review-sim-helper.mjs";

const clone = (x) => JSON.parse(JSON.stringify(x));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/* ------------------------------------------------------------------ */
/*  The recorded grid                                                   */
/* ------------------------------------------------------------------ */

describe("[Pass 144] the recorded grid: 18 plans on the real code, run-throughs counted", () => {
  // 100 and 400 measures, 30, 75 and 120 days, three difficulty mixes. The learner does
  // everything the plan lists and logs every task as a Full pass (review-sim-helper.mjs).
  // Recorded on 2026-11-23, and the 48-plan grid in the same run: evenness of the daily load
  // 0.372 (today's plan 0.466), Holding 0.908 (today 0.511, worst plan 0.733). The bands
  // below are loose on purpose: they are there to be noticed when a later pass moves a number,
  // and the docs (Decisions.md, "Review model, Pass 144") say what each one means.
  const results = [];
  for (const N of [100, 400]) {
    for (const mix of Object.keys(MIXES)) {
      for (const D of [30, 75, 120]) {
        const go = (reviewModel) => {
          const { piece, rows } = runPlan(makePiece({ N, mix, D, reviewModel }), { throughDay: D });
          return { plain: measureRun(piece, rows), withRT: measureRun(piece, rows, { withRunThroughs: true }) };
        };
        results.push({ N, mix, D, old: go(null), next: go(2) });
      }
    }
  }

  test("18 plans were run, of two lengths of piece, three mixes and three plan lengths", () => {
    assert.equal(results.length, 18);
    assert.equal(new Set(results.map((r) => r.D)).size, 3);
  });

  test("with the early run-throughs counted, the daily load is still more even than today's and within the owner's bar", () => {
    const cvNew = mean(results.map((r) => r.next.withRT.cv));
    const cvOld = mean(results.map((r) => r.old.plain.cv));
    assert.ok(cvNew < cvOld, `new ${cvNew.toFixed(3)} against today's ${cvOld.toFixed(3)}`);
    assert.ok(cvNew <= 0.42, `mean variation ${cvNew.toFixed(3)}`);
  });

  test("run-throughs are really in the load: a plan's measured hours rise when they are counted", () => {
    for (const r of results) assert.ok(r.next.withRT.hours > r.next.plain.hours, `${r.N} ${r.mix} ${r.D}`);
    // A plan on today's plan has no early run-throughs, so counting them changes nothing.
    for (const r of results) assert.equal(r.old.withRT.hours, r.old.plain.hours);
  });

  test("the early run-throughs cost a few percent of the time a learner really spends, not more", () => {
    // Pass 142 reported 6% to 23%: that was a share of the plan's DESIGNED minutes (what the
    // timeline shows before anything is logged), which are about a quarter of what a learner
    // does (Decisions.md, Pass 144). Against the minutes actually done it was 2% to 4%; the
    // review price pass (reviews at 0.7 of learning, 2026-12-17) makes the same run-throughs a
    // slightly larger share of a lighter total: 1.4% to 6.0%, mean 3.3% (2.5% mean, 4.5% max before).
    const shares = results.map((r) => (r.next.withRT.hours - r.next.plain.hours) / r.next.withRT.hours);
    assert.ok(mean(shares) <= 0.04, `mean ${mean(shares).toFixed(3)}`);
    assert.ok(Math.max(...shares) <= 0.065, `max ${Math.max(...shares).toFixed(3)}`);
  });

  test("more chunks end in Holding than on today's plan overall, and almost all do on plans of 30 or 120 days", () => {
    assert.ok(mean(results.map((r) => r.next.plain.holdingShare)) > mean(results.map((r) => r.old.plain.holdingShare)));
    assert.ok(mean(results.map((r) => r.next.plain.holdingShare)) >= 0.9);
    assert.ok(Math.min(...results.map((r) => r.next.plain.holdingShare)) >= 0.7);
    for (const D of [30, 120]) {
      const h = mean(results.filter((r) => r.D === D).map((r) => r.next.plain.holdingShare));
      assert.ok(h >= 0.95, `${D} days: ${h.toFixed(3)}`);
    }
  });

  test("KNOWN SHORTFALL (recorded, not fixed): on 75-day plans fewer chunks end in Holding than on today's plan", () => {
    // Today's plan reaches 0.91 on these; the new plan 0.83. The cause is the join rule (a join
    // is half a pass for each of its two chunks and never a chunk's own turn): with the visiting
    // chunk given an ordinary full session the same plans reach 0.93 (Decisions.md, Pass 144).
    // If this starts failing because the plan got better, update the docs and this band together.
    const h75new = mean(results.filter((r) => r.D === 75).map((r) => r.next.plain.holdingShare));
    const h75old = mean(results.filter((r) => r.D === 75).map((r) => r.old.plain.holdingShare));
    assert.ok(h75new < h75old, `new ${h75new.toFixed(3)} against today's ${h75old.toFixed(3)}`);
    assert.ok(h75new >= 0.78 && h75new <= 0.88, `75-day Holding ${h75new.toFixed(3)}`);
  });
});

/* ------------------------------------------------------------------ */
/*  One piece through everything                                        */
/* ------------------------------------------------------------------ */

const SETUP = { N: 100, mix: "balanced (50/25/25)", D: 60 };
const DAY = 28; // "today" for the story's manual events: a week after the break began, windows have opened
const TODAY = dateOfDay(DAY);
const AWAY_UNTIL = 40; // the learner is away from day 21 to 39 and reschedules on day 40

// A return logged the way the app logs it: the form the rotation says, with its partners.
function returnOn(p, id, day, result = "pass") {
  const cs = generateAllChunks(p);
  const chunk = cs.practiceChunks.find((c) => c.id === id);
  const f = nextReviewForm(chunk, cs, p.progress);
  return { p: logSession(p, cs, id, day, dateOfDay(day), { result, form: f.form, partnerIds: f.partnerIds }), f };
}

// App.jsx handleUnlogSession, for the latest session of a chunk (snapshot restore, then the
// neighbours' half passes taken back where they have logged nothing since).
function undoLatest(p, chunkId) {
  const prev = p.progress[chunkId];
  const sessions = [...prev.sessions];
  const undone = sessions.pop();
  const day = undone.day;
  const doneDays = sessions.some((s) => s.day === day) ? prev.doneDays : prev.doneDays.filter((d) => d !== day);
  const snap = undone.ladderSnapshot;
  let entry = {
    ...prev,
    doneDays,
    sessions,
    stage: snap.stage,
    consecutivePasses: snap.consecutivePasses,
    consecutiveStabilizingFails: snap.consecutiveStabilizingFails,
    practiceBPM: snap.practiceBPM,
    nextDueDate: snap.nextDueDate,
    tier1Done: snap.tier1Done,
  };
  entry = restoreDueByFromSnapshot(entry, snap);
  const progress = reversePartnerCredits({ ...p.progress, [chunkId]: entry }, undone).progress;
  return { ...p, progress };
}

// App.jsx handleSetFlag ("rough" or "lost" pins the review to today; clearing restores it).
function setFlag(p, chunkId, flag, todayIso) {
  const progress = { ...p.progress };
  const prevEntry = progress[chunkId] ? { ...progress[chunkId] } : { doneDays: [] };
  const entry = { ...prevEntry, flag };
  if (flag === "rough" || flag === "lost") {
    if (!prevEntry.flag) {
      entry.flagSnapshot = {
        stage: prevEntry.stage ?? null,
        consecutivePasses: prevEntry.consecutivePasses ?? 0,
        nextDueDate: prevEntry.nextDueDate ?? null,
        ...("dueByDate" in prevEntry ? { dueByDate: prevEntry.dueByDate } : {}),
      };
    }
    const advance = applyRunThroughFlag({ stage: prevEntry.stage, consecutivePasses: prevEntry.consecutivePasses }, flag, todayIso);
    entry.stage = advance.stage;
    entry.consecutivePasses = advance.consecutivePasses;
    entry.nextDueDate = advance.nextDueDate;
    delete entry.dueByDate;
  } else if (prevEntry.flagSnapshot) {
    const snap = prevEntry.flagSnapshot;
    entry.stage = snap.stage;
    entry.consecutivePasses = snap.consecutivePasses;
    entry.nextDueDate = snap.nextDueDate;
    if (snap.dueByDate) entry.dueByDate = snap.dueByDate;
    else delete entry.dueByDate;
    entry.flagSnapshot = undefined;
  }
  progress[chunkId] = entry;
  return { ...p, progress };
}

// App.jsx handleLogRunThrough (an early whole-piece run-through; writes only __consolidation__).
function logRunThrough(p, day, { stopCount = 2, durationSeconds = 600, feel } = {}) {
  const progress = { ...p.progress };
  const prevEntry = progress["__consolidation__"] || { doneDays: [] };
  const doneDays = prevEntry.doneDays.includes(day) ? prevEntry.doneDays : [...prevEntry.doneDays, day];
  const sessions = [
    ...(prevEntry.sessions || []),
    buildRunThroughSession({ day, stopCount, loggedAt: Date.parse(`${dateOfDay(day)}T11:00:00`), loggedDate: dateOfDay(day), durationSeconds, feel, early: true }),
  ];
  progress["__consolidation__"] = { ...prevEntry, doneDays, sessions };
  return { ...p, progress, lastLoggedAt: dateOfDay(day) };
}

// `tier1Done` is compared as true or false: a chunk's first practice record is written without it
// and a load adds it (CLAUDE.md, "the same means the same after a reload").
const ladderOf = (e) => ({ stage: e.stage, consecutivePasses: e.consecutivePasses, nextDueDate: e.nextDueDate, dueByDate: e.dueByDate, tier1Done: !!e.tier1Done });
const nonChunkKeys = (progress) => Object.keys(progress).filter((k) => k.startsWith("__"));

// The piece after thirty plan days of a learner who does everything listed. The same run
// is kept as it stood at the end of day 20: the story's events (steps 5 to 11) happen on that
// copy, because a reschedule only makes sense for a piece with chunks not yet introduced (by
// day 30 every chunk is, since all introductions end by the midpoint).
let snapshotDay20 = null;
const THIRTY = runPlan(makePiece({ ...SETUP, reviewModel: 2 }), {
  throughDay: 30,
  afterDay: (piece, d) => {
    if (d === 20) snapshotDay20 = piece;
  },
});
const piece30 = THIRTY.piece;
const cs30 = generateAllChunks(piece30);
const sessionsOf = (p, id) => ((p.progress[id] || {}).sessions || []).filter((s) => !s.skipped);

// Picks used by several steps (chosen once, from the piece as it stands after thirty days).
const inLadder = (p, c) => ["stabilizing", "settling"].includes((p.progress[c.id] || {}).stage);
const middle = cs30.practiceChunks.slice(2, -2);

describe("[Pass 144] one piece through everything (100 measures, 60 days, review model 2)", () => {
  test("setup: the piece is on the new plan, every chunk has been introduced, and the story has chunks to work with", () => {
    assert.ok(isReviewModelV2(piece30));
    cs30.practiceChunks.forEach((c) => assert.ok(sessionsOf(piece30, c.id).length >= 1, `${c.id} never introduced`));
    assert.ok(middle.filter((c) => inLadder(piece30, c)).length >= 6, "chunks in Stabilizing or Settling to use");
  });

  test("1. introductions: transitions and combos are never tasks, and have no progress of their own", () => {
    [...cs30.transitions, ...cs30.combos].forEach((x) => assert.equal(piece30.progress[x.id], undefined, x.id));
    THIRTY.rows.forEach((r) => r.tasks.forEach((id) => assert.ok(!/^(t_|x_)/.test(id), `${id} listed on day ${r.day}`)));
  });

  test("2. the next-day touch: a Difficult chunk is on the plan again the day after it was learned", () => {
    const hard = cs30.practiceChunks.filter((c) => c.difficultyLabel === "hard");
    assert.ok(hard.length >= 3, "setup: Difficult chunks exist");
    let checked = 0;
    for (const c of hard) {
      const logged = sessionsOf(piece30, c.id);
      if (logged.length < 2 || logged[0].day > 28) continue;
      assert.equal(logged[1].day, logged[0].day + 1, `${c.id}: learned day ${logged[0].day}, next session day ${logged[1].day}`);
      checked++;
    }
    assert.ok(checked >= 3, `${checked} Difficult chunks checked`);
  });

  test("3. windows: after its second session a chunk is only logged on or after the day its window opened", () => {
    for (const c of cs30.practiceChunks) {
      const logged = sessionsOf(piece30, c.id);
      for (let i = 2; i < logged.length; i++) {
        const opened = logged[i].ladderSnapshot && logged[i].ladderSnapshot.nextDueDate;
        if (opened) assert.ok(logged[i].loggedDate >= opened, `${c.id} session ${i} on ${logged[i].loggedDate}, window opened ${opened}`);
      }
    }
  });

  test("4. forms: joins and focus blocks were returned; a join never moved its chunk up and credited its neighbour half a pass", () => {
    const all = cs30.practiceChunks.flatMap((c) => sessionsOf(piece30, c.id).map((s, i, list) => ({ c, s, next: list[i + 1] })));
    const joins = all.filter((x) => x.s.form === "join");
    const combos = all.filter((x) => x.s.form === "combo");
    assert.ok(joins.length >= 5, `${joins.length} joins`);
    assert.ok(combos.length >= 1, `${combos.length} focus blocks`);
    joins.forEach(({ c, s, next }) => {
      if (next && next.ladderSnapshot && s.ladderSnapshot) assert.equal(next.ladderSnapshot.stage, s.ladderSnapshot.stage, `${c.id} moved up on a join`);
      (s.partnerCredits || []).forEach((pc) => assert.equal(pc.credit, 0.5));
    });
    assert.ok(joins.some(({ s }) => (s.partnerCredits || []).length > 0), "at least one join gave its neighbour credit");

    // The rule where it bites (the run above never had a join land on the count a chunk needs):
    // a chunk half a pass short of moving up, on or after its due day. A Full-pass join brings
    // its count to what the stage needs and must still leave it where it is; the same Full pass
    // on the chunk's own turn moves it up, so the setup really is at the edge.
    const edge = middle.find((c) => inLadder(piece30, c) && nextReviewForm(c, cs30, piece30.progress).form === "join");
    assert.ok(edge, "setup: a chunk whose next return is a join");
    const need = passesNeededForChunk(piece30, edge, piece30.progress[edge.id]);
    assert.ok(need >= 1, `setup: ${edge.id} needs ${need} passes`);
    const primed = clone(piece30);
    primed.progress[edge.id] = { ...primed.progress[edge.id], consecutivePasses: need - 0.5 };
    const due = primed.progress[edge.id].nextDueDate;
    let day = 31;
    while (due && dateOfDay(day) < due) day++;
    const stage = primed.progress[edge.id].stage;
    const f = nextReviewForm(edge, generateAllChunks(primed), primed.progress);
    assert.equal(f.form, "join");
    const joined = logSession(primed, generateAllChunks(primed), edge.id, day, dateOfDay(day), { result: "pass", form: "join", partnerIds: f.partnerIds }).progress[edge.id];
    assert.equal(joined.stage, stage, `${edge.id} moved up on a join`);
    assert.equal(joined.consecutivePasses, need, "the join's half pass is counted");
    const ownTurn = logSession(primed, generateAllChunks(primed), edge.id, day, dateOfDay(day), { result: "pass", form: "chunk" }).progress[edge.id];
    assert.notEqual(ownTurn.stage, stage, "setup: the same Full pass on the chunk's own turn moves it up");
  });

  // ---- the events of the story, one after another on `p` ----
  let p = clone(snapshotDay20);
  const cs = generateAllChunks(p);
  const byId = Object.fromEntries(cs.practiceChunks.map((c) => [c.id, c]));
  const pick = (pred, notIds = []) => middle.find((c) => inLadder(p, c) && !notIds.includes(c.id) && pred(c));
  const formOf = (id) => nextReviewForm(byId[id], generateAllChunks(p), p.progress).form;
  let flagged, partial, partialJoin, joinUndone;

  test("5. an early run-through changes no chunk's ladder, window, sessions or the plan, and a feel number is read by nothing", () => {
    const before = clone(p.progress);
    const planBefore = JSON.stringify(getEffectiveTimeline(p, cs, { asOfDay: DAY }).days);
    const plain = logRunThrough(p, DAY);
    const felt = logRunThrough(p, DAY, { feel: 9 });
    for (const id of Object.keys(before)) if (!id.startsWith("__")) assert.deepEqual(plain.progress[id], before[id], `${id} changed`);
    assert.equal(plain.progress["__consolidation__"].sessions.length, 1);
    assert.equal(felt.progress["__consolidation__"].sessions[0].feel, 9);
    assert.equal(JSON.stringify(getEffectiveTimeline(felt, cs, { asOfDay: DAY }).days), JSON.stringify(getEffectiveTimeline(plain, cs, { asOfDay: DAY }).days), "the feel number changed the plan");
    assert.equal(JSON.stringify(getEffectiveTimeline(plain, cs, { asOfDay: DAY }).days), planBefore, "logging a run-through changed the plan");
    p = felt;
  });

  test("6. a flagged chunk: the flag pins the review to today and clears its window; clearing the flag puts both back", () => {
    flagged = pick(() => true);
    const before = ladderOf(p.progress[flagged.id]);
    assert.ok(before.dueByDate, "setup: the chunk has a window");
    const rough = setFlag(p, flagged.id, "rough", TODAY);
    const e = rough.progress[flagged.id];
    assert.equal(e.nextDueDate, TODAY);
    assert.ok(!("dueByDate" in e), "the window's latest day must go with the flag");
    assert.equal(effectiveDueByDate(e), TODAY);
    assert.ok(computeDueReviews(rough, generateAllChunks(rough), TODAY).some((i) => i.chunkId === flagged.id), "listed as due today");
    const cleared = setFlag(rough, flagged.id, undefined, TODAY);
    assert.deepEqual(ladderOf(cleared.progress[flagged.id]), before);
    p = cleared;
  });

  test("7. a Partial pass on the chunk's own turn starts its count over and moves nobody up; on a join it changes nothing", () => {
    partial = pick((c) => formOf(c.id) === "chunk" && (p.progress[c.id].consecutivePasses || 0) > 0, [flagged.id]);
    assert.ok(partial, "setup: a chunk with a count and a plain return next");
    const stage = p.progress[partial.id].stage;
    const after = returnOn(p, partial.id, DAY, "soft-miss").p.progress[partial.id];
    assert.equal(after.consecutivePasses, 0);
    assert.equal(after.stage, stage);

    partialJoin = pick((c) => formOf(c.id) === "join", [flagged.id, partial.id]);
    assert.ok(partialJoin, "setup: a chunk whose next return is a join");
    const ret = returnOn(p, partialJoin.id, DAY, "soft-miss");
    assert.equal(ret.f.form, "join");
    assert.deepEqual(ladderOf(ret.p.progress[partialJoin.id]), ladderOf(p.progress[partialJoin.id]), "a Partial join moved the chunk's ladder");
    ret.f.partnerIds.forEach((id) => assert.deepEqual(ladderOf(ret.p.progress[id]), ladderOf(p.progress[id]), `${id} was credited by a Partial join`));
    assert.equal(sessionsOf(ret.p, partialJoin.id).length, sessionsOf(p, partialJoin.id).length + 1, "the attempt is still recorded");
    // Not a Full pass, so the rotation does not move on: the chunk comes back as itself.
    assert.equal(nextReviewForm(byId[partialJoin.id], generateAllChunks(ret.p), ret.p.progress).form, "chunk");
  });

  test("8. Undo of a join takes back the chunk's ladder and the neighbour's half pass", () => {
    joinUndone = pick((c) => formOf(c.id) === "join", [flagged.id, partial.id, partialJoin.id]);
    assert.ok(joinUndone, "setup: another chunk whose next return is a join");
    const ret = returnOn(p, joinUndone.id, DAY, "pass");
    const partner = ret.f.partnerIds[0];
    assert.ok((ret.p.progress[partner].consecutivePasses || 0) > (p.progress[partner].consecutivePasses || 0), "setup: the join credited the neighbour");
    const undone = undoLatest(ret.p, joinUndone.id);
    assert.deepEqual(ladderOf(undone.progress[joinUndone.id]), ladderOf(p.progress[joinUndone.id]));
    assert.equal(undone.progress[joinUndone.id].sessions.length, p.progress[joinUndone.id].sessions.length);
    assert.equal(undone.progress[partner].consecutivePasses, p.progress[partner].consecutivePasses);
    // The plan goes on from the restored state: the same return is next.
    assert.equal(nextReviewForm(byId[joinUndone.id], generateAllChunks(undone), undone.progress).form, "join");
  });

  let rescheduled;
  test("9. a reschedule (twice) after a break: the plan keeps its length, the chunks still to learn move to the new days, no join is placed", () => {
    const unintroduced = cs.practiceChunks.filter((c) => !(p.progress[c.id] && (p.progress[c.id].sessions || []).length)).map((c) => c.id);
    assert.ok(unintroduced.length >= 5, `setup: ${unintroduced.length} chunks not yet introduced on day 20`);
    const first = { asOfDay: AWAY_UNTIL, remainingChunkOrder: unintroduced, remainingConnectorIds: [], previous: null };
    const second = { asOfDay: AWAY_UNTIL + 5, remainingChunkOrder: unintroduced, remainingConnectorIds: [], previous: first };
    for (const marker of [first, second]) {
      const tl = getEffectiveTimeline({ ...p, rescheduleMarker: marker }, cs, { asOfDay: marker.asOfDay });
      assert.equal(tl.days.length, SETUP.D);
      tl.days.forEach((d) => {
        assert.deepEqual(d.specialChunkIds || [], []);
        [...(d.reviewChunkIds || []), ...(d.newChunkIds || [])].forEach((id) => assert.ok(!/^(t_|x_)/.test(id), `${id} placed on day ${d.dayNumber}`));
      });
      for (const id of unintroduced) {
        // Days before the reschedule keep showing what was first planned (a day swept into a
        // reschedule collapses to "Tasks rescheduled", Pass 48); from the reschedule day on, the
        // chunk is introduced exactly once.
        const asNew = tl.days.filter((d) => d.dayNumber >= marker.asOfDay && (d.newChunkIds || []).includes(id));
        assert.equal(asNew.length, 1, `${id} introduced ${asNew.length} times from day ${marker.asOfDay} on`);
      }
      const future = tl.days.filter((d) => d.dayNumber >= marker.asOfDay && d.type !== "consolidation");
      for (const c of cs.practiceChunks) {
        if (unintroduced.includes(c.id)) continue;
        assert.ok(future.filter((d) => (d.reviewChunkIds || []).includes(c.id)).length <= 1, `${c.id} has more than one review left on the plan after the reschedule`);
      }
    }
    rescheduled = first;
    p = { ...p, rescheduleMarker: first };
  });

  let reloaded;
  test("10. reload: nothing is lost, nothing is added, and the same piece gives the same plan", () => {
    reloaded = validateAndMigratePiece(clone(p));
    assert.equal(reloaded.reviewModel, 2);
    assert.deepEqual(reloaded.rescheduleMarker, rescheduled, "the reschedule marker did not survive the reload");
    for (const id of Object.keys(p.progress).filter((k) => !k.startsWith("__"))) assert.deepEqual(ladderOf(reloaded.progress[id]), ladderOf(p.progress[id]), id);
    assert.deepEqual(nonChunkKeys(reloaded.progress), nonChunkKeys(p.progress));
    assert.equal(JSON.stringify(canonicalPiece(reloaded)), JSON.stringify(canonicalPiece(validateAndMigratePiece(clone(reloaded)))), "a second reload changed it");
    const a = getEffectiveTimeline(p, cs, { asOfDay: AWAY_UNTIL }).days;
    const b = getEffectiveTimeline(reloaded, generateAllChunks(reloaded), { asOfDay: AWAY_UNTIL }).days;
    assert.equal(JSON.stringify(a), JSON.stringify(b));
    // A piece on today's plan is not given the field by a load (it would change every fingerprint).
    const old = validateAndMigratePiece(clone({ ...makePiece({ ...SETUP, reviewModel: null }) }));
    assert.ok(!("reviewModel" in old), "a load wrote reviewModel onto a piece on today's plan");
  });

  test("11. a second device's copy: different chunks merge with both windows and the run-through kept, the same chunk keeps both sessions", () => {
    const origin = reloaded;
    const ids = cs.practiceChunks.map((c) => c.id);
    const X = ids.find((id) => formOf(id) === "join");
    const Y = ids[ids.length - 2];
    assert.ok(X && Y && X !== Y && Math.abs(ids.indexOf(X) - ids.indexOf(Y)) >= 3, "setup: two chunks far apart");
    const a = logRunThrough(returnOn(clone(origin), X, 41).p, 42, { feel: 6 });
    assert.deepEqual(a.rescheduleMarker, rescheduled);
    const b = returnOn(clone(origin), Y, 41).p;
    const plan = planPieceMerge({ local: validateAndMigratePiece(clone(a)), remote: validateAndMigratePiece(clone(b)), base: piecePartFingerprints(origin) });
    assert.ok(["merged", "conflicts"].includes(plan.status), plan.status);
    assert.equal(plan.conflicts.length, 0, JSON.stringify(plan.conflicts));
    const m = plan.merged;
    assert.equal(m.reviewModel, 2);
    assert.equal(sessionsOf(m, X).length, sessionsOf(origin, X).length + 1);
    assert.equal(sessionsOf(m, Y).length, sessionsOf(origin, Y).length + 1);
    assert.equal(m.progress["__consolidation__"].sessions.length, origin.progress["__consolidation__"].sessions.length + 1);
    for (const id of [X, Y]) assert.ok(m.progress[id].dueByDate && m.progress[id].dueByDate > m.progress[id].nextDueDate, `${id}: window kept`);
    assert.equal(JSON.stringify(canonicalPiece(m)), JSON.stringify(canonicalPiece(validateAndMigratePiece(clone(m)))), "the merged piece does not survive a reload unchanged");
    // The same chunk logged on both devices: both sessions are kept.
    const a2 = returnOn(clone(origin), Y, 41).p;
    const b2 = returnOn(clone(origin), Y, 43).p;
    const both = planPieceMerge({ local: validateAndMigratePiece(clone(a2)), remote: validateAndMigratePiece(clone(b2)), base: piecePartFingerprints(origin) });
    assert.equal(both.conflicts.length, 0, JSON.stringify(both.conflicts));
    assert.equal(sessionsOf(both.merged, Y).length, sessionsOf(origin, Y).length + 2);
    // A chunk both devices changed is combined by the engine: its window must come through whole.
    const w = both.merged.progress[Y];
    assert.ok(w.dueByDate && w.dueByDate > w.nextDueDate, "the combined chunk lost its window's latest day");
    // And the merged piece still makes a plan.
    assert.deepEqual(m.rescheduleMarker, rescheduled, "the merge changed the reschedule marker");
    assert.doesNotThrow(() => getEffectiveTimeline(m, generateAllChunks(m), { asOfDay: 43 }));
  });
});
