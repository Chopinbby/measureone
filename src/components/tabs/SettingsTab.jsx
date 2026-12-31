import { useState, useEffect } from "react";
import { Plus, Download, Upload, Pencil, RotateCcw, Check, Pause, Play, Archive, ArchiveRestore, BadgeCheck, Undo2, Target, LogIn, LogOut, CloudUpload, CloudDownload, KeyRound, MonitorSmartphone, Trash2, Mail } from "lucide-react";
import { NumberInput } from "../NumberInput";
import { BasicsFields } from "../fields/BasicsFields";
import { KeyText } from "./technique/KeyText";
import { SkullCrossbones } from "../SkullCrossbones";
import { PlanChangeNote } from "../PlanChangeNote";
import { ReportProblemLink } from "../ReportProblemLink";
import { CONTACT_ADDRESS, REPORT_LABEL } from "../../lib/reportProblem";
import { keyOptionFor } from "./technique/format";

// "D major", or "F♯/G♭ major" for an enharmonic pair, as in the key list.
const keyLabel = (k) => keyOptionFor(k)?.label || `${k.tonic} ${k.quality}`;
import { SectionsEditor } from "../fields/SectionsEditor";
import { DifficultyEditor } from "../fields/DifficultyEditor";
import { RecurringEditor } from "../fields/RecurringEditor";
import { ScheduleFields } from "../fields/ScheduleFields";
import { BpmZonesEditor } from "../fields/BpmZonesEditor";
import { LadderConfigEditor } from "../fields/LadderConfigEditor";
import { RecordingsEditor } from "../fields/RecordingsEditor";
import { RecordingsList } from "../fields/RecordingsList";
import { DocumentsEditor } from "../fields/DocumentsEditor";
import { DocumentsList } from "../fields/DocumentsList";
import { isPlanActuallyComplete, isReviewModelV2 } from "../../lib/scheduling";
import { isInRevival } from "../../lib/revival";
import { formatMinutes } from "../../lib/utils";
import { averagePracticeDay } from "../../lib/minutesPlan";
import { ASK_ME_AGAIN_LABEL, describeAskMeAgainHint } from "../../lib/accountSync";

// The grayed-out look for the plan-incomplete Archive button comes from the
// shared .ghost-btn:disabled rule (App.jsx CSS, Pass 85) — this used to need
// an inline style here because that rule didn't exist yet. No
// pointerEvents: "none" on the button below — that would also remove it
// from :hover hit-testing, which silently kills this title tooltip
// (confirmed: disabled alone already blocks clicks/keyboard, so it isn't
// needed for that).
const ARCHIVE_LOCKED_TITLE = "Available once this piece's learning plan is actually finished";

// The "Schedule" line of the piece summary. A plan set by a date shows what it really
// asks for a practice day, reviews included (Pass 150, lib/minutesPlan.js, display only),
// the same figure as the edit page's "At least N/day on average". A plan set by minutes
// shows the person's own budget, and a revival (or a figure that could not be worked
// out) the saved minutes per day, as before.
function scheduleSummary(piece) {
  const realDay = averagePracticeDay(piece);
  return realDay
    ? `${piece.daysToLearn} days, at least ${formatMinutes(realDay.minutes)}/day on average`
    : `${piece.daysToLearn} days, ${formatMinutes(piece.minutesPerDay)}/day`;
}

export function SettingsTab({
  // Pass 145: the "Practice cards" switches, this device only (lib/cardPrefs.js). Nothing is
  // shown unless the app passes the handler.
  cardPrefs = { timerReminder: true, techniqueOnDaily: true },
  onSetCardPref,
  piece,
  chunkSet,
  timeline,
  editDraft,
  setEditDraft,
  onSave,
  onDelete,
  editing,
  onStartEdit,
  onDiscard,
  onAddPiece,
  onExportClick,
  onImportClick,
  onSetStatus,
  // Pass 138: switches this piece to the updated review plan (2) or back to the
  // earlier one (null). App.jsx's handleSetReviewModel.
  onSetReviewModel,
  // Account sign-in (Pass 109). authEnabled is false whenever no account
  // backend is configured (the live site, a fresh checkout), and then the
  // Account panel doesn't render at all.
  authEnabled,
  authChecking,
  authEmail,
  onSignIn,
  onSignOut,
  // First backup to the account (Pass 110). The handler, and the question it
  // asks first, are in App.jsx; backupLines is the last result as plain
  // lines ([{ text, problem }], lib/accountSync.js describeBackupResult), and
  // backupCheckedAt is when a finished one was checked (null otherwise).
  onBackUp,
  // The first backup to an account asks first. The question (backupAskText,
  // null when it isn't showing) is part of this panel, never a browser
  // pop-up, which some browsers block (see App.jsx handleBackUpDevice).
  backupAskText = null,
  onConfirmBackUp,
  onCancelBackUp,
  // Keeping the backup current (Pass 111). syncActive: this device's first
  // backup has been checked, so changes now go up by themselves. syncStatus is
  // the one quiet line ({ text, tone } from lib/accountSync.js
  // describeSyncStatus, or null). syncRunning: an upload is in flight.
  syncActive = false,
  syncRunning = false,
  syncStatus = null,
  // Noticing that another device changed something (Pass 116): one more quiet
  // line ("Changes from another device: 3 pieces. Press Get changes.") or
  // null. It only tells; nothing is applied until "Get changes" is pressed.
  accountChangesText = null,
  backupRunning = false,
  backupLines = [],
  backupCheckedAt = null,
  // Getting things from the account (Pass 112). "Get changes from your
  // account" and Review (for pieces held as changed on another device) both
  // open one flow, in App.jsx. accountBusy: the account is being read or the
  // result applied. accountNotice is that flow's last result, as plain lines
  // ([{ text, problem }]) or null; it's shown in the page, never as a browser
  // pop-up.
  onGetChanges,
  onReviewHeld,
  heldCount = 0,
  accountBusy = false,
  accountNotice = null,
  onDismissAccountNotice,
  // Changes from other devices arrive by themselves (Pass 120). `autoUpdate` is
  // the switch "Update automatically from other devices" (on this device only,
  // off unless chosen); `onSetAutoUpdate(on)` changes it. `autoUpdateNotice` is
  // the last "Updated from another device: ..." line (text or null, dismissible
  // here), and `autoPendingText` the line that says a change is waiting for the
  // person to be done with a piece. The app does the work (App.jsx).
  autoUpdate = false,
  onSetAutoUpdate,
  autoUpdateNotice = null,
  onDismissAutoUpdateNotice,
  autoPendingText = null,
  // A piece deleted on another device (Pass 122). `deletedElsewhere` is the pieces the
  // account marks deleted that are still here and that nothing removes by itself (the switch
  // is off, or the deletion is older than 30 days, or it was a combine's duplicate):
  // [{ id, name, unsynced }], each with "Delete it here too" and "Keep it". "Recently
  // deleted" opens the list of pieces deleted in the last 30 days, with Restore.
  deletedElsewhere = [],
  onKeepDeleted,
  onDeleteDeletedHere,
  onOpenRecentlyDeleted,
  // What the person said no to (Pass 122b). `declinedSummary` is { pieces, pairs }: pieces left
  // off this device and pairs of pieces said to be different. While it is not empty the Account
  // panel offers "Ask me again about what I said no to" (`onAskMeAgain`: App.jsx forgets them all
  // on this device, so they are offered again).
  declinedSummary = { pieces: 0, pairs: 0 },
  onAskMeAgain,
  // Account settings (Pass 113). "Change password" opens a window (App.jsx).
  // "Sign out of all devices" asks first, here in the panel (signOutAllAsking),
  // never as a browser pop-up. signOutNotice is the last result ({ text,
  // problem }), shown whether the person is still signed in or not.
  // Pass 130: "Change email" and "Delete my account" each open a window too
  // (App.jsx); the second asks for the password again inside it. "Delete my
  // account" and "Delete this piece" (onDelete) sit together in the Danger zone
  // panel at the bottom of this page.
  onChangePassword,
  onChangeEmail,
  onDeleteAccount,
  signOutAllAsking = false,
  onAskSignOutAll,
  onConfirmSignOutAll,
  onCancelSignOutAll,
  signOutAllBusy = false,
  signOutNotice = null,
  onDismissSignOutNotice,
}) {
  // Mirrors BasicsFields' own local "multiple movements" toggle state, the
  // same way Wizard.jsx does — needed here too so Save can be blocked when
  // the toggle is on but the work title is blank (same rule as the Wizard,
  // see CLAUDE.md). Unlike Wizard, SettingsTab itself never unmounts between
  // edit sessions (editDraft/editing live in App.jsx precisely so switching
  // tabs mid-edit doesn't lose the draft), so this can't just be a useState
  // initializer the way BasicsFields' own copy is — it has to be reset
  // explicitly whenever a new edit session starts.
  const [multiPart, setMultiPart] = useState(false);
  useEffect(() => {
    if (editing) setMultiPart(!!(editDraft?.workId || editDraft?.workName));
  }, [editing]);

  // Pass 138: whether the review plan question is open. Asked in the page,
  // never in a browser pop-up (a blocked pop-up reads as "No"). Closed again
  // whenever the piece changes, so a question never carries over to another piece.
  const [reviewPlanAsking, setReviewPlanAsking] = useState(false);
  useEffect(() => {
    setReviewPlanAsking(false);
  }, [piece.id]);

  // The last "Sign out of all devices" result, in plain words (Pass 113).
  const signOutNoticeBlock = (marginTop) =>
    signOutNotice && signOutNotice.text ? (
      <div role="status" style={{ marginTop, display: "flex", flexDirection: "column", gap: 4 }}>
        <p className={signOutNotice.problem ? "tq-error" : "tq-ok"} style={{ margin: 0, fontSize: 13 }}>
          {signOutNotice.text}
        </p>
        {onDismissSignOutNotice && (
          <div>
            <button type="button" className="link-btn" onClick={onDismissSignOutNotice}>
              Dismiss
            </button>
          </div>
        )}
      </div>
    ) : null;

  if (!editing || !editDraft) {
    return (
      <div className="tab-pane">
        <div className="tab-header"><h1>Settings</h1></div>
        <div className="panel">
          <h3>Pieces</h3>
          <p className="wizard-hint" style={{ marginBottom: 12 }}>Add another piece to your practice rotation.</p>
          <button className="ghost-btn" onClick={onAddPiece}>
            <Plus size={14} /> Add new piece
          </button>
        </div>
        {/* Pass 145: two switches about what Daily Practice shows. Both are on by default, apply
            to every piece, and are kept on this device only (lib/cardPrefs.js): never in a
            piece, a backup or the account. Nothing here changes any plan. */}
        {onSetCardPref && (
          <div className="panel">
            <h3>Practice cards</h3>
            <p className="wizard-hint" style={{ marginBottom: 12 }}>
              What Daily Practice shows on a card. These choices apply to every piece and are kept on this device only.
            </p>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 500, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={cardPrefs.timerReminder}
                onChange={(e) => onSetCardPref("timerReminder", e.target.checked)}
              />
              Timer reminder
            </label>
            <p className="wizard-hint" style={{ margin: "6px 0 14px", fontSize: 13 }}>
              {cardPrefs.timerReminder
                ? "On: when a card's timer runs past the time the card is planned for (never sooner than 5 minutes), a short note says so and offers to add a focus spot. It changes nothing about how the session counts. Section run-throughs never show it."
                : "Off: a card's timer never shows the note, however long it runs."}
            </p>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 500, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={cardPrefs.techniqueOnDaily}
                onChange={(e) => onSetCardPref("techniqueOnDaily", e.target.checked)}
              />
              Show technique on Daily Practice
            </label>
            <p className="wizard-hint" style={{ margin: "6px 0 0", fontSize: 13 }}>
              {cardPrefs.techniqueOnDaily
                ? "On: today's technique list shows on Daily Practice."
                : "Off: today's technique list is hidden on Daily Practice. It still shows on Master Agenda and on the Technique page, and no plan changes."}
            </p>
          </div>
        )}
        <div className="panel">
          <h3>Backup & restore</h3>
          <p className="wizard-hint" style={{ marginBottom: 12 }}>
            Everything is saved only in this browser. Export a backup file now and then, or before
            switching browsers or devices. You can import it back in later. Both let you choose
            which pieces to include.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="ghost-btn" onClick={onExportClick}>
              <Download size={14} /> Export pieces
            </button>
            <button className="ghost-btn" onClick={onImportClick}>
              <Upload size={14} /> Import backup
            </button>
          </div>
        </div>
        {/* Account (Pass 109, backup Pass 110). Signed out there's only Sign in.
            Signed in, "Back up this device" copies this device's pieces and
            technique library to the account and checks the copy by reading
            it back (the first backup to an account asks first, in App.jsx).
            It never changes anything on this device, and signing out leaves
            this device's data exactly as it is. */}
        {authEnabled && (
          <div className="panel">
            <h3>Account</h3>
            {authChecking ? (
              <p className="wizard-hint" style={{ margin: 0 }}>Checking your account...</p>
            ) : authEmail ? (
              <>
                <p className="wizard-hint" style={{ marginBottom: 12 }}>
                  Signed in as <strong>{authEmail}</strong>.{" "}
                  {syncActive
                    ? "Changes on this device are backed up to your account automatically while you're signed in. Nothing on this device changes, and anything in your account that differs is left as it is. Signing out stops that, and doesn't remove anything from this device."
                    : "Backing up copies the pieces and technique library on this device to your account. Nothing on this device changes, and anything your account already holds is left as it is. Signing out doesn't remove anything from this device."}
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="ghost-btn" onClick={onBackUp} disabled={backupRunning || !!backupAskText || syncRunning || accountBusy}>
                    <CloudUpload size={14} /> {backupRunning ? "Backing up..." : "Back up this device"}
                  </button>
                  <button className="ghost-btn" onClick={onGetChanges} disabled={backupRunning || !!backupAskText || syncRunning || accountBusy}>
                    <CloudDownload size={14} /> {accountBusy ? "Reading your account..." : "Get changes from your account"}
                  </button>
                  {onOpenRecentlyDeleted && (
                    <button className="ghost-btn" onClick={onOpenRecentlyDeleted} disabled={backupRunning || !!backupAskText || syncRunning || accountBusy}>
                      <Trash2 size={14} /> Recently deleted
                    </button>
                  )}
                  {onAskMeAgain && declinedSummary.pieces + declinedSummary.pairs > 0 && (
                    <button className="ghost-btn" onClick={onAskMeAgain} disabled={backupRunning || !!backupAskText || syncRunning || accountBusy}>
                      <RotateCcw size={14} /> {ASK_ME_AGAIN_LABEL}
                    </button>
                  )}
                  <button className="ghost-btn" onClick={onSignOut} disabled={backupRunning || accountBusy}>
                    <LogOut size={14} /> Sign out
                  </button>
                </div>
                {onAskMeAgain && declinedSummary.pieces + declinedSummary.pairs > 0 && (
                  <p className="wizard-hint" style={{ margin: "8px 0 0", fontSize: 13 }}>
                    {describeAskMeAgainHint(declinedSummary)}
                  </p>
                )}
                {/* Pass 120: off unless chosen, on this device only (it is kept in the
                    device record, never in the account). Offered once this device's
                    first backup is checked, because the look at the account that
                    drives it only runs then. */}
                {syncActive && onSetAutoUpdate && (
                  <div style={{ marginTop: 14 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 500, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={autoUpdate}
                        onChange={(e) => onSetAutoUpdate(e.target.checked)}
                        disabled={backupRunning || accountBusy}
                      />
                      Update automatically from other devices
                    </label>
                    <p className="wizard-hint" style={{ margin: "6px 0 0", fontSize: 13 }}>
                      {autoUpdate
                        ? "On: about once a minute while this page is open, changes from your other devices are brought in by themselves. A piece changed in both places is merged. When the same setting was changed on both devices, the more recent change is kept and a line here says what was kept. When the same chunk was practiced on both, both devices' sessions are kept. The piece is held and Review asks what to keep, one question at a time, only when that can't settle it (for example a recording, document or section list changed on both, the piece's measure count or chunk layout changed on one device while the other practiced, or two changes made at the very same moment). A piece deleted on another device in the last 30 days is removed here too, even if you practiced it here since your last backup (you can bring it back from Recently deleted). Older deletions and a piece that may be the same one under another name are left for you. A piece you're in the middle of waits until you're done with it. This choice is for this device only."
                        : "Off: changes from your other devices are noticed and listed here, and you bring them in with Get changes from your account. Turn this on to have them arrive by themselves. This choice is for this device only."}
                    </p>
                  </div>
                )}
                {syncStatus && (
                  <p
                    role="status"
                    className={syncStatus.tone === "ok" ? "tq-ok" : syncStatus.tone === "problem" ? "tq-error" : "wizard-hint"}
                    style={{ margin: "12px 0 0", fontSize: 13 }}
                  >
                    {syncStatus.text}
                  </p>
                )}
                {accountChangesText && (
                  <p role="status" className="wizard-hint" style={{ margin: "8px 0 0", fontSize: 13 }}>
                    {accountChangesText}
                  </p>
                )}
                {deletedElsewhere.length > 0 && (
                  <div role="group" aria-label="Deleted on another device" style={{ margin: "12px 0 0", padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 8 }}>
                    <p className="wizard-hint" style={{ margin: "0 0 8px", fontSize: 13 }}>
                      <strong>Deleted on another device.</strong> These are still on this device, and nothing removes them unless you choose to.
                    </p>
                    {deletedElsewhere.map((d) => (
                      <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between", padding: "6px 0", flexWrap: "wrap" }}>
                        <span style={{ fontSize: 14 }}>
                          {d.name} was deleted on another device.
                          {d.unsynced && <span className="tip-line" style={{ display: "block", margin: 0 }}>It has practice here that your account never got.</span>}
                        </span>
                        <span style={{ display: "flex", gap: 8 }}>
                          <button className="ghost-btn" onClick={() => onDeleteDeletedHere && onDeleteDeletedHere(d.id)} disabled={accountBusy || backupRunning}>
                            Delete it here too
                          </button>
                          <button className="ghost-btn" onClick={() => onKeepDeleted && onKeepDeleted(d.id)} disabled={accountBusy || backupRunning}>
                            Keep it
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {autoPendingText && (
                  <p role="status" className="wizard-hint" style={{ margin: "8px 0 0", fontSize: 13 }}>
                    {autoPendingText}
                  </p>
                )}
                {autoUpdateNotice && (
                  <div role="status" style={{ margin: "8px 0 0", display: "flex", flexDirection: "column", gap: 4 }}>
                    <p className="tq-ok" style={{ margin: 0, fontSize: 13 }}>
                      {autoUpdateNotice}
                    </p>
                    {onDismissAutoUpdateNotice && (
                      <div>
                        <button type="button" className="link-btn" onClick={onDismissAutoUpdateNotice}>
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {heldCount > 0 && (
                  <div style={{ margin: "10px 0 0" }}>
                    <button className="ghost-btn" onClick={onReviewHeld} disabled={accountBusy || backupRunning}>
                      Review
                    </button>
                    <p className="wizard-hint" style={{ margin: "6px 0 0", fontSize: 13 }}>
                      Review shows what was changed in both places and lets you choose what to keep. Nothing changes until you confirm.
                    </p>
                  </div>
                )}
                {accountNotice && accountNotice.lines.length > 0 && (
                  <div role="status" style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                    {accountNotice.lines.map((line, i) => (
                      <p
                        key={i}
                        className={line.problem ? "tq-error" : i === 0 && !accountNotice.lines.some((l) => l.problem) ? "tq-ok" : "wizard-hint"}
                        style={{ margin: 0, fontSize: 13 }}
                      >
                        {line.text}
                      </p>
                    ))}
                    {onDismissAccountNotice && (
                      <div>
                        <button type="button" className="link-btn" onClick={onDismissAccountNotice}>
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {backupAskText && (
                  <div
                    role="group"
                    aria-label="Confirm backup"
                    style={{ marginTop: 12, padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--white)" }}
                  >
                    <p style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.5 }}>{backupAskText}</p>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button className="primary-btn" onClick={onConfirmBackUp} autoFocus>
                        Back up
                      </button>
                      <button className="ghost-btn" onClick={onCancelBackUp}>
                        Not now
                      </button>
                    </div>
                  </div>
                )}
                {backupLines.length > 0 && (
                  <div role="status" style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 4 }}>
                    {backupLines.map((line, i) => (
                      <p
                        key={i}
                        className={line.problem ? "tq-error" : i === 0 && !line.plain && !backupLines.some((l) => l.problem) ? "tq-ok" : "wizard-hint"}
                        style={{ margin: 0, fontSize: 13 }}
                      >
                        {line.text}
                      </p>
                    ))}
                    {backupCheckedAt && (
                      <p className="wizard-hint" style={{ margin: 0, fontSize: 13 }}>
                        Checked at {new Date(backupCheckedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
                      </p>
                    )}
                  </div>
                )}
                {/* Account settings (Pass 113, 130). Change password and Change email
                    each open their own window. Sign out of all devices asks first,
                    right here, then ends every session the account has (this
                    device's too) and leaves this device's data exactly as it is.
                    Deleting the account is in the Danger zone at the bottom of the
                    page, and never removes this device's pieces either. */}
                <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <button className="ghost-btn" onClick={onChangePassword} disabled={signOutAllBusy}>
                      <KeyRound size={14} /> Change password
                    </button>
                    {onChangeEmail && (
                      <button className="ghost-btn" onClick={onChangeEmail} disabled={signOutAllBusy}>
                        <Mail size={14} /> Change email
                      </button>
                    )}
                    <button
                      className="ghost-btn"
                      onClick={onAskSignOutAll}
                      disabled={backupRunning || accountBusy || signOutAllBusy || signOutAllAsking}
                    >
                      <MonitorSmartphone size={14} /> {signOutAllBusy ? "Signing out..." : "Sign out of all devices"}
                    </button>
                  </div>
                  {signOutAllAsking && (
                    <div
                      role="group"
                      aria-label="Confirm sign out of all devices"
                      style={{ marginTop: 12, padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--white)" }}
                    >
                      <p style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.5 }}>
                        This signs you out on every device, including this one. Nothing is deleted from any device.
                      </p>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button className="primary-btn" onClick={onConfirmSignOutAll} autoFocus>
                          Sign out of all devices
                        </button>
                        <button className="ghost-btn" onClick={onCancelSignOutAll}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  {signOutNoticeBlock(12)}
                </div>
              </>
            ) : (
              <>
                {signOutNoticeBlock(0)}
                <p className="wizard-hint" style={signOutNotice && signOutNotice.text ? { marginBottom: 12, marginTop: 12 } : { marginBottom: 12 }}>
                  Sign in to back up this device's pieces and technique library to your account.
                </p>
                <button className="ghost-btn" onClick={onSignIn}>
                  <LogIn size={14} /> Sign in
                </button>
              </>
            )}
            {/* Pass 133: the two pages, signed in or out. A new tab, so Settings stays put. */}
            <p className="wizard-hint" style={{ margin: "14px 0 0" }}>
              <a className="link-btn" href="/privacy.html" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
              {" · "}
              <a className="link-btn" href="/terms.html" target="_blank" rel="noopener noreferrer">Terms</a>
            </p>
          </div>
        )}
        {/* Read-only summary of whichever piece "Edit piece settings" will
            open — everything else about the current piece (status, revival,
            focus spots, delete, every editable field) lives behind that
            button. Sections/chunk size/recurring material used to be rows
            here too; they're editable on the edit page, so they're no longer
            repeated in this summary. */}
        <div className="panel">
          <h3>Current piece details</h3>
          <dl className="def-list">
            <div><dt>Name</dt><dd>{piece.name}</dd></div>
            {piece.composer && <div><dt>Composer</dt><dd>{piece.composer}</dd></div>}
            <div><dt>Measures</dt><dd className="mono">{piece.totalMeasures}</dd></div>
            <div><dt>Schedule</dt><dd className="mono">{scheduleSummary(piece)}</dd></div>
            {piece.homeKey && <div><dt>Key</dt><dd><KeyText text={keyLabel(piece.homeKey)} /></dd></div>}
            {piece.otherKeys?.length > 0 && (
              <div><dt>Other keys</dt><dd><KeyText text={piece.otherKeys.map(keyLabel).join(", ")} /></dd></div>
            )}
          </dl>
          {piece.notes && (
            <div className="piece-notes">
              <h4>Notes</h4>
              <p>{piece.notes}</p>
            </div>
          )}
          {piece.recordings && piece.recordings.length > 0 && (
            <div className="piece-notes">
              <h4>Recordings</h4>
              <RecordingsList recordings={piece.recordings} />
            </div>
          )}
          {piece.documents && piece.documents.length > 0 && (
            <div className="piece-notes">
              <h4>Documents</h4>
              <DocumentsList documents={piece.documents} />
            </div>
          )}
          <button className="primary-btn" onClick={onStartEdit}>
            <Pencil size={15} /> Edit piece settings
          </button>
        </div>
        {/* Review plan (Pass 138). The switch between today's review plan and the updated one
            (docs/Algorithms.md#review-model-v2-planned). It changes piece.reviewModel only: the
            practice already logged is never touched, and the way back is always here. Visible
            for every piece. Pass 144 left new pieces on the earlier plan (the owner's call: not
            until she has used the updated plan on a real piece), so this button is how a piece
            gets it. */}
        {typeof onSetReviewModel === "function" && (
          <div className="panel">
            <h3>Review plan</h3>
            {isReviewModelV2(piece) ? (
              <>
                <p className="wizard-hint" style={{ marginBottom: 12 }}>
                  This piece uses the updated review plan. A chunk moves up after a number of passes that depends on
                  its difficulty and the length of your plan. A review can happen on any day inside a short window,
                  and the app puts it on a lighter day. Joins and Focus blocks come back as part of a chunk's own
                  reviews, not as separate tasks. Difficult chunks, and any chunk whose first session wasn't a Full
                  pass, get a next-day review. Once every chunk has been learned, a whole-piece run-through is planned
                  every few practice days.
                </p>
                {reviewPlanAsking ? (
                  <div role="alert">
                    <p style={{ margin: "0 0 10px", fontSize: 14 }}>
                      Switch "{piece.name || "this piece"}" back to the earlier review plan? Its plan will change back.
                      Practice you've already logged is kept.
                    </p>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        className="primary-btn"
                        onClick={() => {
                          onSetReviewModel(null);
                          setReviewPlanAsking(false);
                        }}
                      >
                        Switch back
                      </button>
                      <button className="ghost-btn" onClick={() => setReviewPlanAsking(false)}>
                        Keep the updated plan
                      </button>
                    </div>
                  </div>
                ) : (
                  <button className="ghost-btn" onClick={() => setReviewPlanAsking(true)}>
                    Switch back to the earlier review plan
                  </button>
                )}
              </>
            ) : (
              <>
                <p className="wizard-hint" style={{ marginBottom: 12 }}>
                  This piece uses the earlier review plan. The updated plan changes how reviews work. A chunk moves
                  up after a number of passes that depends on its difficulty and the length of your plan. A review can
                  happen on any day inside a short window, and the app puts it on a lighter day. Joins and Focus
                  blocks come back as part of a chunk's own reviews, not as separate tasks. Difficult chunks, and any
                  chunk whose first session wasn't a Full pass, get a next-day review. Once every chunk has been
                  learned, a whole-piece run-through is planned every few practice days.
                </p>
                {reviewPlanAsking ? (
                  <div role="alert">
                    <p style={{ margin: "0 0 10px", fontSize: 14 }}>
                      Update the review plan for "{piece.name || "this piece"}"? Its plan will change: some days will
                      gain or lose review tasks. Practice you've already logged is kept, and you can switch back whenever you
                      like.
                    </p>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        className="primary-btn"
                        onClick={() => {
                          onSetReviewModel(2);
                          setReviewPlanAsking(false);
                        }}
                      >
                        Update the review plan
                      </button>
                      <button className="ghost-btn" onClick={() => setReviewPlanAsking(false)}>
                        Not now
                      </button>
                    </div>
                  </div>
                ) : (
                  <button className="ghost-btn" onClick={() => setReviewPlanAsking(true)}>
                    Update this piece's review plan
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {/* Report a problem (Pass 132). A plain email link, shown signed in or out and whether
            or not an account service is configured, so a person who can't sign in can still
            reach it. It opens the person's own email app; nothing is sent from here, and the
            note holds no piece data (lib/reportProblem.js, tested). */}
        <div className="panel">
          <h3>{REPORT_LABEL}</h3>
          <p className="wizard-hint" style={{ marginBottom: 12 }}>
            Something not working, or hard to follow? Tell us what happened and what you were doing.
            This opens a new message in your email app, ready to send. Nothing is sent until you press
            send there. Please don't include private information.
          </p>
          <ReportProblemLink className="ghost-btn">
            <Mail size={14} /> {REPORT_LABEL}
          </ReportProblemLink>
          <p className="wizard-hint" style={{ margin: "10px 0 0", fontSize: 13 }}>
            If nothing opens, write to {CONTACT_ADDRESS}.
          </p>
        </div>
        {/* Danger zone (Pass 130 follow-up): the two things here that delete. Each one
            only opens its own confirmation window (App.jsx), so nothing is deleted from
            this panel directly. Deleting a piece was on the edit page before; it is here
            now so both sit together, away from the editing controls. "Delete my account"
            shows only while signed in. */}
        <div className="panel danger-zone">
          <h3>
            <SkullCrossbones size={18} /> Danger zone
          </h3>
          <p className="wizard-hint" style={{ margin: 0 }}>
            Each of these asks you to confirm before anything is deleted.
          </p>
          <div className="danger-row">
            <div className="danger-row-text">
              <p className="danger-row-title">Delete this piece</p>
              <p className="wizard-hint danger-row-hint">
                Delete "{piece.name || "this piece"}" and its practice history. You'll be asked to type its name to confirm.
              </p>
            </div>
            <button className="danger-btn" onClick={onDelete}>
              <Trash2 size={14} /> Delete this piece
            </button>
          </div>
          {authEnabled && authEmail && onDeleteAccount && (
            <div className="danger-row">
              <div className="danger-row-text">
                <p className="danger-row-title">Delete my account</p>
                <p className="wizard-hint danger-row-hint">
                  Permanently deletes your account ({authEmail}) and its online copy of your pieces. The pieces on this
                  device stay here. You'll be asked for your password.
                </p>
              </div>
              <button className="danger-btn" onClick={onDeleteAccount} disabled={backupRunning || accountBusy || signOutAllBusy}>
                <Trash2 size={14} /> Delete my account
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Practice status is the only control on this page that still acts on the
  // live piece the moment it's clicked (it has gating and side effects, so it
  // was deliberately not folded into editDraft). Delete used to be the second;
  // it moved to the Danger zone on the landing page.
  // Everything else here, including Focus spots, Revival settings and Mark as
  // learned elsewhere, edits editDraft and is saved or discarded with the
  // form. handleSavePiece (App.jsx) keeps the live `status` over the draft's
  // stale copy, so Save can't quietly undo a Pause/Archive done from here.
  const status = piece.status || "active";
  const planComplete = isPlanActuallyComplete(piece, chunkSet, timeline);
  // Whether the plan would read as finished WITHOUT the manual override —
  // the "Mark as learned elsewhere" button is only offered when it isn't.
  const naturallyComplete = isPlanActuallyComplete({ ...piece, markedLearnedElsewhere: false }, chunkSet, timeline);

  const confirmMarkLearned = () => {
    const ok = window.confirm(
      `Mark "${editDraft.name || "this piece"}" as learned elsewhere?\n\n` +
        "Once you save, this piece is treated as finished, whatever is logged in the app: " +
        "Daily Practice and Master Agenda switch it to maintenance reviews instead of the rest of " +
        "its learning plan, it stops being flagged as behind schedule, and Archive and Start " +
        "revival unlock.\n\n" +
        "Nothing is deleted or rescheduled, and you can undo this any time. " +
        "Nothing changes until you click Save changes."
    );
    if (ok) setEditDraft({ markedLearnedElsewhere: true });
  };

  return (
    <div className="tab-pane">
      <div className="tab-header"><h1>Edit piece settings</h1></div>
      <div className="panel"><h3>Piece</h3><BasicsFields draft={editDraft} set={setEditDraft} onMultiPartChange={setMultiPart} measureCountNote={<PlanChangeNote piece={piece} change="measureCount" />} /></div>
      <div className="panel"><h3>Sections</h3><SectionsEditor draft={editDraft} set={setEditDraft} /></div>
      {/* Tempo zones sits right after Sections, matching the Wizard's order
          — sections are the more natural thing to set first, and tempo
          zones can copy their ranges from them (BpmZonesEditor's "Copy
          ranges from sections" button). */}
      <div className="panel"><h3>Tempo zones</h3><BpmZonesEditor draft={editDraft} set={setEditDraft} /></div>
      <div className="panel"><h3>Difficulty</h3><PlanChangeNote piece={piece} change="difficulty" /><DifficultyEditor draft={editDraft} set={setEditDraft} /></div>
      <div className="panel"><h3>Recurring material</h3><RecurringEditor draft={editDraft} set={setEditDraft} /></div>
      <div className="panel"><h3>Schedule</h3><ScheduleFields draft={editDraft} set={setEditDraft} isRevival={!!editDraft.revival?.active} chunkSizeNote={<PlanChangeNote piece={piece} change="chunkSize" />} startDateNote={<PlanChangeNote piece={piece} change="startDate" />} /></div>
      <div className="panel"><h3>Maintenance ladder</h3><LadderConfigEditor draft={editDraft} set={setEditDraft} /></div>
      {/* Pass 91 (experimental v1) — shown unconditionally, unlike the
          revival panel below: this is the "can change later" affordance the
          Wizard's own yes/no step promises, so it has to be reachable
          regardless of what was chosen at setup, not just once the feature
          is already on. Toggling it only ever changes whether the "add a
          focus spot" UI is offered — it never touches (or hides) an
          already-flagged spot's own gating/pausing, which reads straight off
          progress[id].troubleSpots (lib/scheduling.js's focusSpotGate), not
          off this flag. Pass 93: now a draft field, saved with Save changes. */}
      <div className="panel">
        <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}><Target size={15} /> Focus spots</h3>
        <p className="wizard-hint" style={{ marginBottom: 12 }}>
          Flag passages that need slow, deliberate drilling before they're ready for normal-tempo
          work. A chunk with unresolved focus spots is held back from your regular schedule until
          every spot on it resolves.
        </p>
        <div className="field">
          <span>Track focus spots for this piece</span>
          <div className="segmented">
            <button
              type="button"
              className={!editDraft.troubleSpotsEnabled ? "active" : ""}
              onClick={() => setEditDraft({ troubleSpotsEnabled: false })}
            >
              Off
            </button>
            <button
              type="button"
              className={editDraft.troubleSpotsEnabled ? "active" : ""}
              onClick={() => setEditDraft({ troubleSpotsEnabled: true })}
            >
              On
            </button>
          </div>
        </div>
        {editDraft.troubleSpotsEnabled && (
          <label className="field" style={{ maxWidth: 340, marginBottom: 0 }}>
            <span>Default focus-spot session length (minutes)</span>
            <NumberInput
              value={editDraft.troubleSpotDefaultMinutes}
              min={1}
              max={120}
              onCommit={(n) => setEditDraft({ troubleSpotDefaultMinutes: n })}
            />
            <p className="tip-line">Applies to new focus spots going forward. Existing ones keep the value they were created with.</p>
          </label>
        )}
      </div>
      {isInRevival(editDraft) && (
        <div className="panel">
          <h3>Revival settings</h3>
          <label className="field">
            <span>Tempo ladder starting point (BPM)</span>
            <NumberInput
              value={editDraft.targetBPM ? Math.round((editDraft.revival.tempoLadderStartFraction ?? 0.6) * editDraft.targetBPM) : ""}
              min={editDraft.targetBPM ? Math.round(editDraft.targetBPM * 0.1) : 20}
              max={editDraft.targetBPM ? Math.round(editDraft.targetBPM * 0.95) : 400}
              onCommit={(n) =>
                setEditDraft({
                  revival: { ...editDraft.revival, tempoLadderStartFraction: editDraft.targetBPM ? n / editDraft.targetBPM : 0.6 },
                })
              }
              placeholder={editDraft.targetBPM ? undefined : "e.g. 88"}
            />
            {!editDraft.targetBPM && (
              <p className="tip-line">
                The tempo ladder starts at a fraction of the target tempo. This piece has no given
                target tempo, so there's nothing to start a fraction of. Set it below, or practice
                tasks will suggest a flat default to start.
              </p>
            )}
          </label>
        </div>
      )}
      {(editDraft.markedLearnedElsewhere || !naturallyComplete) && (
        <div className="panel">
          <h3>Learned elsewhere</h3>
          {!editDraft.markedLearnedElsewhere ? (
            <>
              <p className="wizard-hint" style={{ marginBottom: 8 }}>
                Already know this piece from before you started tracking it here, or learned it
                away from the app entirely? You can mark it finished manually instead of logging
                every chunk retroactively. This unlocks Archive and Start revival and stops the
                schedule from flagging it as behind, the same as genuinely finishing the plan
                would.
              </p>
              <button className="ghost-btn" onClick={confirmMarkLearned}>
                <BadgeCheck size={14} /> Mark as learned elsewhere
              </button>
            </>
          ) : (
            <>
              <p className="wizard-hint" style={{ marginBottom: 8 }}>
                Marked as learned elsewhere. This piece is treated as finished regardless of
                what's actually logged in-app.
              </p>
              <button className="ghost-btn" onClick={() => setEditDraft({ markedLearnedElsewhere: false })}>
                <Undo2 size={14} /> Undo: treat as still in progress
              </button>
            </>
          )}
        </div>
      )}
      <div className="panel"><h3>Recordings</h3><RecordingsEditor draft={editDraft} set={setEditDraft} /></div>
      <div className="panel"><h3>Documents</h3><DocumentsEditor draft={editDraft} set={setEditDraft} /></div>
      <div className="edit-actions">
        <button className="ghost-btn" onClick={onDiscard}>Discard changes</button>
        <button
          className="primary-btn"
          disabled={!(editDraft.name.trim().length > 0 && editDraft.totalMeasures > 0) || (multiPart && !editDraft.workName.trim())}
          onClick={() => onSave(editDraft)}
        >
          <Check size={15} /> Save changes
        </button>
      </div>
      <div style={{ borderTop: "2px solid var(--line)", paddingTop: 18, display: "flex", flexDirection: "column", gap: 16 }}>
        <div>
          <h3 style={{ fontSize: 17, marginBottom: 4 }}>Applies immediately</h3>
          <p className="wizard-hint" style={{ margin: 0 }}>
            Changes in this section take effect as soon as you make them. They aren't part of Save
            changes or Discard changes.
          </p>
        </div>
        <div className="panel">
          <h3>Practice status</h3>
          <p className="wizard-hint" style={{ marginBottom: 12 }}>
            {status === "archived"
              ? "This piece is archived: it won't appear on your Master Agenda, and its confidence will keep quietly fading the longer it goes untouched, the same recency decay that applies to any chunk you stop practicing."
              : status === "paused"
                ? "This piece is paused: it won't appear on your Master Agenda and won't flag chunks as behind schedule. Confidence still fades exactly as it would if the piece were active."
                : "Active pieces appear on your Master Agenda and can flag chunks as behind schedule. Pause a piece you're setting aside mid-plan, or archive one you're done learning. Either way it drops off your daily agenda until you bring it back."}
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {status === "active" && (
              <>
                <button className="ghost-btn" onClick={() => onSetStatus("paused")}>
                  <Pause size={14} /> Pause piece
                </button>
                <button
                  className="ghost-btn"
                  disabled={!planComplete}
                  title={planComplete ? undefined : ARCHIVE_LOCKED_TITLE}
                  onClick={() => onSetStatus("archived")}
                >
                  <Archive size={14} /> Archive piece
                </button>
              </>
            )}
            {status === "paused" && (
              <>
                <button className="ghost-btn" onClick={() => onSetStatus("active")}>
                  <Play size={14} /> Resume piece
                </button>
                <button
                  className="ghost-btn"
                  disabled={!planComplete}
                  title={planComplete ? undefined : ARCHIVE_LOCKED_TITLE}
                  onClick={() => onSetStatus("archived")}
                >
                  <Archive size={14} /> Archive piece
                </button>
              </>
            )}
            {status === "archived" && (
              <button className="ghost-btn" onClick={() => onSetStatus("active")}>
                <ArchiveRestore size={14} /> Reactivate piece
              </button>
            )}
          </div>
          {status !== "archived" && !planComplete && (
            <p className="wizard-hint" style={{ marginTop: 8, marginBottom: 0 }}>
              Archive unlocks once this piece's plan is actually finished. This one still has
              practicing left to do. Pause it instead if you want it off your daily agenda for now.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
