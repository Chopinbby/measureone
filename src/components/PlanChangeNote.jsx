import { AlertTriangle, Info } from "lucide-react";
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

// The same line behind a small info icon, on the heading's row. Shown on hover,
// and on focus so that a tap or the keyboard opens it too (tabIndex, not a
// button: Safari does not focus a button that is tapped).
export function PlanChangeTip({ piece, change, children }) {
  const text = planChangeNote(piece, change);
  return (
    <div className="info-heading">
      {children}
      {text && (
        <>
          <span className="info-tip" tabIndex={0} role="note" aria-label={text}>
            <Info size={15} />
          </span>
          <span className="info-bubble" aria-hidden="true">{text}</span>
        </>
      )}
    </div>
  );
}
