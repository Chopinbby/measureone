// Pass 145 — the "Practice cards" switches (lib/cardPrefs.js): this device only, on by default.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CARD_PREFS_KEY,
  DEFAULT_CARD_PREFS,
  normalizeCardPrefs,
  readCardPrefs,
  writeCardPrefs,
  withCardPref,
} from "../src/lib/cardPrefs.js";
import { timerAlertMinutes } from "../src/lib/scheduling.js";

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

describe("card switches", () => {
  test("both are on by default, for a device that never touched them", () => {
    assert.deepEqual(DEFAULT_CARD_PREFS, { timerReminder: true, techniqueOnDaily: true });
    assert.deepEqual(readCardPrefs(fakeStorage()), { timerReminder: true, techniqueOnDaily: true });
  });

  test("a switch turned off is remembered, and only what differs is stored", () => {
    const st = fakeStorage();
    assert.equal(writeCardPrefs(st, withCardPref(readCardPrefs(st), "timerReminder", false)), true);
    assert.deepEqual(JSON.parse(st.data[CARD_PREFS_KEY]), { timerReminder: false });
    assert.deepEqual(readCardPrefs(st), { timerReminder: false, techniqueOnDaily: true });
    writeCardPrefs(st, withCardPref(readCardPrefs(st), "techniqueOnDaily", false));
    assert.deepEqual(readCardPrefs(st), { timerReminder: false, techniqueOnDaily: false });
  });

  test("turning everything back on leaves nothing stored", () => {
    const st = fakeStorage({ [CARD_PREFS_KEY]: JSON.stringify({ timerReminder: false }) });
    writeCardPrefs(st, { timerReminder: true, techniqueOnDaily: true });
    assert.equal(CARD_PREFS_KEY in st.data, false);
  });

  test("unreadable or wrong-shaped storage reads as the defaults, never as off", () => {
    for (const bad of ["{oops", "null", "[]", '"x"', '{"timerReminder":"no"}', '{"timerReminder":0}', "42"]) {
      assert.deepEqual(readCardPrefs(fakeStorage({ [CARD_PREFS_KEY]: bad })), { timerReminder: true, techniqueOnDaily: true }, bad);
    }
    assert.deepEqual(normalizeCardPrefs(undefined), { timerReminder: true, techniqueOnDaily: true });
    assert.deepEqual(readCardPrefs(null), { timerReminder: true, techniqueOnDaily: true });
  });

  test("a key it does not know is ignored, and a bad value does not change a switch", () => {
    assert.deepEqual(withCardPref({}, "somethingElse", false), { timerReminder: true, techniqueOnDaily: true });
    assert.deepEqual(withCardPref({}, "timerReminder", "off"), { timerReminder: true, techniqueOnDaily: true });
  });

  test("a storage that refuses to write does not throw (the switch still works for this visit)", () => {
    const refuses = { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    assert.equal(writeCardPrefs(refuses, { timerReminder: false, techniqueOnDaily: true }), false);
  });

  test("the key is its own: not a piece key, so no backup, merge or account upload can carry it", () => {
    assert.ok(!CARD_PREFS_KEY.startsWith("measureone-piece:"));
    assert.notEqual(CARD_PREFS_KEY, "measureone-technique");
    const accountSource = readFileSync(new URL("../src/lib/accountSync.js", import.meta.url), "utf8");
    assert.ok(!accountSource.includes("cardPrefs") && !accountSource.includes("card-prefs"));
  });

  test("a section run-through never has a timer reminder, whatever the switch says (it has no price)", () => {
    assert.equal(timerAlertMinutes({ id: "sr_1", kind: "section-run-through" }), null);
  });
});
