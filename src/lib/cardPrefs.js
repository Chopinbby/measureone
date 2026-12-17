// Pass 145 — the "Practice cards" switches. Two choices about what Daily Practice shows,
// kept on THIS DEVICE only (its own localStorage key), never in a piece, never in the
// account, never in a backup: a phone and a laptop can differ, and nothing here can make
// two copies of a piece disagree (so no merge part, no fingerprint, no upload).
//
//   timerReminder     the timer's one-time "You've been on this chunk for N minutes" note.
//                     On by default. A section run-through never has one (it has no price),
//                     whatever this says.
//   techniqueOnDaily  the technique panel on Daily Practice. On by default. Off hides it THERE
//                     only: Master Agenda and the Technique page are unchanged, and nothing
//                     about any schedule reads it (technique stays out of every schedule path,
//                     Pass 102).
//
// Both apply to every piece.

export const CARD_PREFS_KEY = "measureone-card-prefs";

export const DEFAULT_CARD_PREFS = Object.freeze({ timerReminder: true, techniqueOnDaily: true });

// Anything unreadable, missing or of the wrong kind reads as the default (on).
export function normalizeCardPrefs(raw) {
  const out = { ...DEFAULT_CARD_PREFS };
  if (raw && typeof raw === "object") {
    Object.keys(DEFAULT_CARD_PREFS).forEach((k) => {
      if (typeof raw[k] === "boolean") out[k] = raw[k];
    });
  }
  return out;
}

export function readCardPrefs(storage) {
  try {
    const text = storage && storage.getItem(CARD_PREFS_KEY);
    return normalizeCardPrefs(text ? JSON.parse(text) : null);
  } catch (e) {
    return { ...DEFAULT_CARD_PREFS };
  }
}

// Writes only what differs from the defaults, and removes the key when nothing does, so a
// device that never changed a switch holds nothing. Returns whether it was saved (a full or
// blocked storage must not stop the switch from working for this visit).
export function writeCardPrefs(storage, prefs) {
  try {
    const clean = normalizeCardPrefs(prefs);
    const changed = {};
    Object.keys(DEFAULT_CARD_PREFS).forEach((k) => {
      if (clean[k] !== DEFAULT_CARD_PREFS[k]) changed[k] = clean[k];
    });
    if (Object.keys(changed).length === 0) storage.removeItem(CARD_PREFS_KEY);
    else storage.setItem(CARD_PREFS_KEY, JSON.stringify(changed));
    return true;
  } catch (e) {
    return false;
  }
}

export function withCardPref(prefs, key, value) {
  if (!(key in DEFAULT_CARD_PREFS) || typeof value !== "boolean") return normalizeCardPrefs(prefs);
  return { ...normalizeCardPrefs(prefs), [key]: value };
}
