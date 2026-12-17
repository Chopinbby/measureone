import { createContext } from "react";

// Pass 145 — what a practice card needs to know that is not about one piece: this device's
// "Practice cards" switches (lib/cardPrefs.js) and the pace model (lib/pace.js, derived from
// every piece's logged sessions). Provided once by App.jsx. A context rather than a prop
// because six places render a ChecklistItem (TodayTab's due list and two more, DayChecklist's
// three), and a prop forgotten at one of them would drop the pace line there silently, with
// nothing to fail. The default is "everything on, no pace", so a card rendered outside the
// provider behaves like the cards before this pass.
export const PracticeCardsContext = createContext({
  prefs: { timerReminder: true, techniqueOnDaily: true },
  pace: null,
});
