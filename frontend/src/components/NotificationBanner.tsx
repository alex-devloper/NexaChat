import { useState } from "react";

import Icon from "./Icon";

export type NotificationBannerProps = {
  name: string;
  text: string;
  avatar?: string;
  time: string;
  onClick?: () => void;
  onClose?: () => void;
  /** When set, the banner shows a Reply button with an inline text field. */
  onReply?: (text: string) => boolean | void | Promise<boolean | void>;
  /** Pauses the auto-dismiss timer while the user is typing a reply. */
  onHold?: (hold: boolean) => void;
};

/** Modern in-app message banner shown while the app is open. */
export default function NotificationBanner({
  name,
  text,
  avatar,
  time,
  onClick,
  onClose,
  onReply,
  onHold,
}: NotificationBannerProps) {
  const [replying, setReplying] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const submitReply = async () => {
    const body = replyText.trim();
    if (!body || sending || !onReply) return;

    setSending(true);
    try {
      const result = await onReply(body);
      if (result === false) {
        onHold?.(false);
        return;
      }
      setReplying(false);
      setReplyText("");
      onHold?.(false);
      onClose?.();
    } finally {
      setSending(false);
    }
  };

  const closeReply = () => {
    setReplying(false);
    setReplyText("");
    onHold?.(false);
  };

  return (
    <div
      className={`nx-notice${replying ? " nx-notice-replying" : ""}`}
      onClick={() => {
        if (!replying) onClick?.();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (replying) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick?.();
        }
      }}
    >
      <div className="nx-notice-avatar">
        {avatar ? <img src={avatar} alt="" /> : <Icon name="user" size={20} />}
        <span className="nx-notice-badge">
          <Icon name="bell" size={9} />
        </span>
      </div>

      <div className="nx-notice-body">
        <div className="nx-notice-head">
          <span className="nx-notice-label">New message</span>
          <span className="nx-notice-time">{time}</span>
        </div>
        <div className="nx-notice-name">{name}</div>
        <div className="nx-notice-text">{text}</div>

        {onReply && !replying && (
          <button
            type="button"
            className="nx-notice-reply-btn"
            onClick={(e) => {
              e.stopPropagation();
              setReplying(true);
              onHold?.(true);
            }}
          >
            Reply
          </button>
        )}
      </div>

      {onClose && !replying && (
        <button
          type="button"
          className="nx-notice-close"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label="Dismiss"
        >
          <Icon name="close" size={14} />
        </button>
      )}

      {replying && (
        <div
          className="nx-notice-reply-row"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            autoFocus
            className="nx-notice-reply-input"
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder={`Reply to ${name}…`}
            aria-label="Reply text"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitReply();
              }
              if (e.key === "Escape") closeReply();
            }}
          />
          <button
            type="button"
            className="nx-notice-reply-send"
            disabled={sending || !replyText.trim()}
            onClick={() => void submitReply()}
          >
            {sending ? "…" : "Send"}
          </button>
        </div>
      )}

      {!replying && <span className="nx-notice-progress" />}
    </div>
  );
}
