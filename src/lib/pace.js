import { EFFORT_TO_MIN } from "./constants";
import { generatePracticeChunks } from "./chunking";
import { sessionOutcome } from "./confidence";

// Pass 145 — your own pace: a time estimate learned from your own timed sessions.
//
// DISPLAY ONLY. Nothing in this file may be read by a schedule, a behind-schedule count, a
// reschedule, a minutes plan, the ladder or confidence (a test fails if scheduling.js,
// maintenance.js, minutesPlan.js or ladder.js imports it). It is DERIVED from the logged
// sessions on every call and never stored, so there is nothing to sync, merge or back up
// (a deleted piece takes its share of the history with it, by design).
//
// WHAT IT MEASURES. For each practice chunk (never a transition, a combo, a join or a
// section run-through):
//   learning time  the timed minutes up to and including its first Full pass;
//   review time    the timed minutes of each later practice day (review 1, 2, 3 ...).
// A chunk's SIZE is its `effort` (measures x average difficulty x repeat discount), the same
// number the schedule prices (planned minutes = effort x EFFORT_TO_MIN, 2.5).
//
// TWO LOGS OF ONE CHUNK ON ONE DAY (the owner's rule, 2026-12-05). Attempts are added up until
// each Full pass: a Partial pass of 10 minutes followed by a Full pass of 6 is ONE pass that
// took 16. If a day holds two or more Full passes, the day's figure is the AVERAGE of those
// passes. Attempts after the day's last Full pass are left out. A day with no Full pass adds
// everything (it is all work toward a pass).
//
// WHAT IS LEFT OUT: a skipped or unconfirmed (provisional) attempt, anything from Interleaved
// practice (the turn length there is set by the rotation clock, not by the person: the
// `interleaved` marker, or `provisional: false` for a confirmed one), a join or a combo
// (played over different measures), and a stretch where any attempt that counts has no timer
// time (a total with a hole in it would read short). One attempt is capped at 3 times the
// typical attempt of its difficulty (once there are 5 timed attempts to take a typical one
// from) so a forgotten timer cannot skew a figure.
//
// HOW MUCH IT IS TRUSTED. By difficulty label, n = chunks timed; trust = n / (n + 10), so 0
// chunks = 0, 5 = a third, 10 = a half, 50 = 83%. The two blends:
//   rate used  = trust x (the median of learning minutes per size point) + (1 - trust) x 2.5
//   share used = trust x (the median of review k minutes / learning minutes) + (1 - trust) x 0.7
// 0.7 is a hand-picked starting guess for how long a review takes against learning (the
// owner's number, 2026-12-05; see docs/Research.md). Each review number has its own share.

export const PACE_TRUST_K = 10;
export const REVIEW_SHARE_START = 0.7;
export const SESSION_CAP_FACTOR = 3;
export const SESSION_CAP_MIN_ATTEMPTS = 5;
// A chunk that has not passed yet gets an estimate only once this many chunks of its
// difficulty have been timed to a Full pass (a chunk that has passed has its own time).
export const PACE_MIN_CHUNKS = 3;
// Reviews are tracked 1..6; a later one reads the sixth's share.
export const MAX_REVIEW_BUCKET = 6;

export const PACE_LABELS = ["easy", "medium", "hard"];

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function paceTrust(n) {
  return n > 0 ? n / (n + PACE_TRUST_K) : 0;
}

function blend(trust, own, start) {
  return trust * own + (1 - trust) * start;
}

// Does this logged session take part in the pace figures at all?
function countsForPace(s) {
  if (!s || s.skipped === true) return false;
  // Interleaved practice: a provisional attempt, a confirmed one (provisional flipped to
  // false), or one marked `interleaved` when it was logged (Pass 145 marks them; an
  // Interleaved Full pass logged before this pass cannot be told from an ordinary one).
  if (s.provisional === true || s.provisional === false) return false;
  if (s.interleaved === true) return false;
  // A join or a combo is played over other measures than the chunk's own.
  if (s.form && s.form !== "chunk") return false;
  return true;
}

// One chunk's logged days, in the order they were first logged: [{ day, attempts: [{ seconds, pass }] }].
export function chunkDays(entry) {
  const order = [];
  const byDay = new Map();
  ((entry && entry.sessions) || []).forEach((s) => {
    if (!countsForPace(s)) return;
    if (!byDay.has(s.day)) {
      const d = { day: s.day, attempts: [] };
      byDay.set(s.day, d);
      order.push(d);
    }
    const n = Number(s.durationSeconds);
    byDay.get(s.day).attempts.push({
      seconds: Number.isFinite(n) && n > 0 ? n : 0,
      pass: sessionOutcome(s) === "pass",
    });
  });
  return order;
}

// One day's figure under the two-logs rule. `complete` is false when an attempt that
// counts has no timer time.
export function dayFigure(attempts, capSeconds = Infinity) {
  let acc = 0;
  let accComplete = true;
  const groups = [];
  let groupsComplete = true;
  attempts.forEach((a) => {
    acc += Math.min(a.seconds, capSeconds);
    if (!(a.seconds > 0)) accComplete = false;
    if (a.pass) {
      groups.push(acc);
      if (!accComplete) groupsComplete = false;
      acc = 0;
      accComplete = true;
    }
  });
  if (groups.length > 0) {
    return { seconds: groups.reduce((x, y) => x + y, 0) / groups.length, complete: groupsComplete, passed: true };
  }
  return { seconds: acc, complete: accComplete && attempts.length > 0, passed: false };
}

// A chunk's learning and review times from its logged days.
//   passed          it has a Full pass
//   learningSeconds the time to its first Full pass, or null when it has none, or when an
//                   attempt on the way has no timer time
//   reviews         one entry per day after the first Full pass: seconds, or null (untimed)
export function chunkFigures(days, capSeconds = Infinity) {
  const figs = days.map((d) => dayFigure(d.attempts, capSeconds));
  const firstPass = figs.findIndex((f) => f.passed);
  if (firstPass < 0) return { passed: false, learningSeconds: null, reviews: [] };
  const upTo = figs.slice(0, firstPass + 1);
  const learningSeconds = upTo.every((f) => f.complete) ? upTo.reduce((x, f) => x + f.seconds, 0) : null;
  const reviews = figs.slice(firstPass + 1).map((f) => (f.complete && f.seconds > 0 ? f.seconds : null));
  return { passed: true, learningSeconds, reviews };
}

// Every practice chunk of a piece that has logged days, kept per piece object so a piece
// that did not change costs nothing to read again.
const factsCache = new WeakMap();

export function pieceTimingFacts(piece) {
  if (!piece || typeof piece !== "object") return [];
  if (factsCache.has(piece)) return factsCache.get(piece);
  const facts = [];
  try {
    generatePracticeChunks(piece).forEach((chunk) => {
      const effort = Number(chunk.effort);
      if (!(effort > 0)) return;
      const entry = piece.progress && piece.progress[chunk.id];
      const days = chunkDays(entry);
      if (days.length === 0) return;
      facts.push({ id: chunk.id, label: chunk.difficultyLabel, effort, days });
    });
  } catch (e) {
    // A piece that cannot be chunked contributes nothing; never throw into a render.
  }
  factsCache.set(piece, facts);
  return facts;
}

function emptyLabel() {
  return { n: 0, rate: null, trust: 0, rateUsed: EFFORT_TO_MIN, reviews: [] };
}

// The model: for each difficulty label, how many chunks were timed, the rate and the
// review shares in use. `pieces` is the app's pieces object (id -> piece) or an array.
export function buildPaceModel(pieces) {
  const list = Array.isArray(pieces) ? pieces : Object.values(pieces || {});
  const facts = [];
  list.forEach((p) => pieceTimingFacts(p).forEach((f) => facts.push(f)));

  // The cap: 3 x the typical timed attempt of the label.
  const caps = {};
  PACE_LABELS.forEach((label) => {
    const secs = [];
    facts.forEach((f) => {
      if (f.label !== label) return;
      f.days.forEach((d) => d.attempts.forEach((a) => a.seconds > 0 && secs.push(a.seconds)));
    });
    caps[label] = secs.length >= SESSION_CAP_MIN_ATTEMPTS ? SESSION_CAP_FACTOR * median(secs) : Infinity;
  });

  const byLabel = {};
  PACE_LABELS.forEach((label) => {
    const rates = [];
    const ratios = Array.from({ length: MAX_REVIEW_BUCKET }, () => []);
    facts.forEach((f) => {
      if (f.label !== label) return;
      const fig = chunkFigures(f.days, caps[label]);
      if (!(fig.learningSeconds > 0)) return;
      rates.push(fig.learningSeconds / 60 / f.effort);
      fig.reviews.forEach((sec, i) => {
        if (sec == null) return;
        ratios[Math.min(i, MAX_REVIEW_BUCKET - 1)].push(sec / fig.learningSeconds);
      });
    });
    const trust = paceTrust(rates.length);
    const rate = median(rates);
    byLabel[label] = {
      n: rates.length,
      rate,
      trust,
      rateUsed: rate == null ? EFFORT_TO_MIN : blend(trust, rate, EFFORT_TO_MIN),
      reviews: ratios.map((arr, i) => {
        const t = paceTrust(arr.length);
        const share = median(arr);
        return {
          k: i + 1,
          n: arr.length,
          share,
          trust: t,
          shareUsed: share == null ? REVIEW_SHARE_START : blend(t, share, REVIEW_SHARE_START),
        };
      }),
    };
  });
  return { byLabel, caps };
}

function wholeMinutes(m) {
  return Math.max(1, Math.round(m));
}

// The estimate for ONE practice chunk's card, shown before anything is logged on it today.
// Returns null when there is nothing honest to say. Otherwise:
//   { minutes, kind: "learning" | "review" }
// The figure is always for a whole sitting of that kind. There is deliberately no "time
// left" for a chunk already started (the owner, 2026-12-07: it is an estimate that could
// change drastically), so a started chunk reads the same as an untouched one.
export function paceEstimateFor(model, piece, chunk, day) {
  if (!model || !piece || !chunk || chunk.kind !== "section") return null;
  const effort = Number(chunk.effort);
  if (!(effort > 0)) return null;
  const label = model.byLabel[chunk.difficultyLabel];
  if (!label) return null;
  const days = chunkDays(piece.progress && piece.progress[chunk.id]);
  if (days.some((d) => d.day === day)) return null;
  const fig = chunkFigures(days, model.caps[chunk.difficultyLabel]);

  if (fig.passed) {
    if (!(fig.learningSeconds > 0)) return null;
    const bucket = Math.min(fig.reviews.length, MAX_REVIEW_BUCKET - 1);
    return {
      minutes: wholeMinutes((fig.learningSeconds / 60) * label.reviews[bucket].shareUsed),
      kind: "review",
    };
  }

  if (label.n < PACE_MIN_CHUNKS) return null;
  return { minutes: wholeMinutes(effort * label.rateUsed), kind: "learning" };
}

// The card's words. Neutral: no colour, no "over" or "under".
export function paceLineText(est) {
  if (!est) return "";
  return `your pace: about ${est.minutes} min`;
}

// Progress's "Your pace" panel: one row per difficulty with at least one timed chunk.
// `learningFactor` is the rate in use against the plan's own (2.5), "1.2" meaning your
// learning runs 20% over the plan; `firstReviewPercent` is review 1's share of learning.
export function describePace(model) {
  if (!model) return [];
  return PACE_LABELS.filter((l) => model.byLabel[l].n > 0).map((label) => {
    const m = model.byLabel[label];
    return {
      label,
      chunks: m.n,
      learningFactor: Math.round((m.rateUsed / EFFORT_TO_MIN) * 100) / 100,
      firstReviewPercent: Math.round(m.reviews[0].shareUsed * 100),
      reviewChunks: m.reviews[0].n,
      enough: m.n >= PACE_MIN_CHUNKS,
    };
  });
}
