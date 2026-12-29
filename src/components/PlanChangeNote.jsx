import { AlertTriangle } from "lucide-react";
import { planChangeNote } from "../lib/scheduling";

// Pass 151: a short line beside anything that moves the plan, saying when.
// The wording lives in lib/scheduling.js, next to the rules it describes.
export function PlanChangeNote({ piece, change }) {
  const text = planChangeNote(piece, change);
  if (!text) return null;
  return (
    <p className="wizard-hint" style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "8px 0" }}>
      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 3 }} />
      <span>{text}</span>
    </p>
  );
}
