import { useState } from "react";

import Icon from "../Icon";
import { api, mediaUrl } from "../../lib/api";
import { isPaid } from "../../lib/plan";

type Props = {
  user: { userId: string; name: string; username?: string; profilePic?: string };
  muted: boolean;
  wallpaper?: string;
  blocked: boolean;
  blockedByThem: boolean;
  onClose: () => void;
  onViewProfile: () => void;
  onToggleMute: (value: boolean) => void;
  onPickWallpaper: (file: File) => Promise<void> | void;
  onResetWallpaper: () => void;
  onClearChat: () => Promise<void> | void;
  onToggleBlock: (blocked: boolean) => Promise<void> | void;
};

/** Per-contact settings, like WhatsApp's chat options. */
export default function ChatSettingsSheet({
  user,
  muted,
  wallpaper,
  blocked,
  blockedByThem,
  onClose,
  onViewProfile,
  onToggleMute,
  onPickWallpaper,
  onResetWallpaper,
  onClearChat,
  onToggleBlock,
}: Props) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportText, setReportText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const avatar = mediaUrl(user.profilePic);
  const paid = isPaid();

  const exportChat = async () => {
    if (!isPaid()) {
      setNote("Chat export is a Pro feature. Upgrade in Settings.");
      return;
    }
    setNote("");
    try {
      const res = await api.get(`/api/messages/export/${user.userId}`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(new Blob([res.data], { type: "text/plain" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `nexachat-${user.username || "chat"}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNote("Chat exported");
    } catch (err) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not export this chat";
      setNote(message);
    }
  };

  const run = async (task: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grabber" />

        <div className="sheet-head">
          <strong>Chat settings</strong>
          <button
            type="button"
            className="sheet-close"
            onClick={onClose}
            aria-label="Close"
          >
            <Icon name="close" size={14} />
          </button>
        </div>

        <button type="button" className="sheet-contact" onClick={onViewProfile}>
          <div className="chat-avatar">
            {avatar ? <img src={avatar} alt="" /> : <Icon name="user" size={18} />}
          </div>
          <div style={{ minWidth: 0, flex: 1, textAlign: "left" }}>
            <div className="chat-name">{user.name}</div>
            <div className="chat-head-status">
              {user.username ? `@${user.username}` : "View profile"}
            </div>
          </div>
          <span className="sheet-chevron">›</span>
        </button>

        <div className="sheet-row">
          <div>
            <div className="sheet-row-title">Mute notifications</div>
            <div className="sheet-row-desc">
              No sound or popup for this chat
            </div>
          </div>
          <button
            type="button"
            className="switch"
            data-on={muted}
            aria-pressed={muted}
            aria-label="Mute notifications"
            onClick={() => onToggleMute(!muted)}
          >
            <span />
          </button>
        </div>

        <div className="sheet-row">
          <div>
            <div className="sheet-row-title">Chat wallpaper</div>
            <div className="sheet-row-desc">
              {wallpaper ? "Custom photo for this chat" : "Using the app wallpaper"}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {wallpaper && <span className="sheet-wall-thumb" style={{ backgroundImage: `url(${wallpaper})` }} />}

            <label className="sheet-btn">
              {wallpaper ? "Change" : "Choose"}
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    if (!isPaid()) {
                      setNote("Custom wallpaper is a Pro feature. Upgrade in Settings.");
                    } else {
                      void onPickWallpaper(file);
                    }
                  }
                  e.target.value = "";
                }}
              />
            </label>

            {wallpaper && (
              <button
                type="button"
                className="sheet-btn sheet-btn-ghost"
                onClick={onResetWallpaper}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="sheet-row">
          <div>
            <div className="sheet-row-title">Export chat</div>
            <div className="sheet-row-desc">
              {paid
                ? "Download this chat as a text file"
                : "Pro feature — upgrade in Settings"}
            </div>
          </div>

          <button
            type="button"
            className="sheet-btn sheet-btn-ghost"
            disabled={busy}
            onClick={() => void run(exportChat)}
          >
            Export
          </button>
        </div>

        <div className="sheet-row">
          <div>
            <div className="sheet-row-title">Clear chat</div>
            <div className="sheet-row-desc">
              Messages disappear from your side only
            </div>
          </div>

          {confirmClear ? (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="sheet-btn sheet-btn-ghost"
                onClick={() => setConfirmClear(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sheet-btn sheet-btn-danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await onClearChat();
                    setConfirmClear(false);
                    setNote("Chat cleared");
                  })
                }
              >
                Clear
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="sheet-btn sheet-btn-ghost"
              onClick={() => setConfirmClear(true)}
            >
              Clear
            </button>
          )}
        </div>

        <div className="sheet-row sheet-row-last">
          <div>
            <div className="sheet-row-title">
              {blocked ? "Unblock contact" : "Block contact"}
            </div>
            <div className="sheet-row-desc">
              {blocked
                ? "You will be able to message again"
                : "Blocked contacts cannot message or call you"}
            </div>
          </div>

          {confirmBlock ? (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="sheet-btn sheet-btn-ghost"
                onClick={() => setConfirmBlock(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sheet-btn sheet-btn-danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await onToggleBlock(!blocked);
                    setConfirmBlock(false);
                    setNote(blocked ? "Contact unblocked" : "Contact blocked");
                  })
                }
              >
                {blocked ? "Unblock" : "Block"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="sheet-btn sheet-btn-ghost"
              onClick={() => setConfirmBlock(true)}
            >
              {blocked ? "Unblock" : "Block"}
            </button>
          )}
        </div>

        <div className="sheet-row">
          <div>
            <div className="sheet-row-title">Report contact</div>
            <div className="sheet-row-desc">
              Tell us about abuse, spam or fake profiles
            </div>
          </div>

          <button
            type="button"
            className="sheet-btn sheet-btn-ghost"
            onClick={() => setReportOpen(true)}
          >
            Report
          </button>
        </div>

        {reportOpen && (
          <div style={{ padding: "4px 0 10px" }}>
            <textarea
              value={reportText}
              onChange={(e) => setReportText(e.target.value)}
              placeholder="What happened?"
              maxLength={500}
              rows={3}
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                color: "var(--text-main)",
                fontSize: 14,
                resize: "vertical",
              }}
            />
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button
                type="button"
                className="sheet-btn sheet-btn-ghost"
                onClick={() => {
                  setReportOpen(false);
                  setReportText("");
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sheet-btn sheet-btn-danger"
                disabled={busy || reportText.trim().length < 3}
                onClick={() =>
                  void run(async () => {
                    try {
                      const res = await api.post(
                        `/api/user/report/${user.userId}`,
                        { reason: reportText }
                      );
                      setNote(res.data?.message || "Report sent. Thank you.");
                      setReportOpen(false);
                      setReportText("");
                    } catch (err) {
                      const message =
                        (err as { response?: { data?: { message?: string } } })
                          ?.response?.data?.message || "Could not send the report";
                      setNote(message);
                    }
                  })
                }
              >
                Send report
              </button>
            </div>
          </div>
        )}

        {blockedByThem && (
          <div className="sheet-note">This contact has blocked you.</div>
        )}

        {note && <div className="sheet-note">{note}</div>}
      </div>
    </div>
  );
}
