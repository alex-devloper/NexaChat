import Icon from "./Icon";

export type NotificationBannerProps = {
  name: string;
  text: string;
  avatar?: string;
  time: string;
  onClick?: () => void;
  onClose?: () => void;
};

/** Modern in-app message banner shown while the app is open. */
export default function NotificationBanner({
  name,
  text,
  avatar,
  time,
  onClick,
  onClose,
}: NotificationBannerProps) {
  return (
    <div
      className="nx-notice"
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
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
      </div>

      {onClose && (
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

      <span className="nx-notice-progress" />
    </div>
  );
}
