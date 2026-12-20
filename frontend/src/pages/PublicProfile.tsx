import { useEffect, useState } from "react";
import { api, mediaUrl } from "../lib/api";
import { useNavigate, useParams } from "react-router-dom";

import { openPhotoViewer } from "../lib/photoViewer";
import Icon from "../components/Icon";

type UserProfile = {
  id: string;
  name: string;
  username: string;
  about: string;
  profilePic: string;
  isOnline: boolean;
  lastSeen?: string | null;
  accountType?: string;
  isBusiness?: boolean;
  businessActive?: boolean;
  businessName?: string;
  businessCategory?: string;
  businessDescription?: string;
  businessAddress?: string;
  businessWebsite?: string;
  businessHours?: string;
  businessVerified?: boolean;
  activePlan?: string;
};

export default function PublicProfile() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const formatLastSeen = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMin = Math.floor(diffMs / (1000 * 60));
    const diffHr = Math.floor(diffMin / 60);

    if (diffMin < 1) return "just now";
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffHr < 24) return `${diffHr}h ago`;

    return date.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  useEffect(() => {
    if (!id) return;

    // A new profile id must show the loader again before the fetch starts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);

    api
      .get(`/api/user/${id}`)
      .then((res) => setUser(res.data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, [id]);

  const status = user
    ? user.isOnline
      ? "Online"
      : user.lastSeen
      ? `Last seen ${formatLastSeen(user.lastSeen)}`
      : ""
    : "";

  const displayName = user?.name || "User";
  const initial = displayName.trim().charAt(0).toUpperCase() || "U";

  return (
    <div className="prof-page">
      <div className="pub-topbar">
        <button
          type="button"
          className="pub-back"
          onClick={() => navigate(-1)}
          aria-label="Back"
        >
          <Icon name="back" size={18} strokeWidth={2} />
        </button>
        <span className="pub-topbar-title">Profile</span>
      </div>

      {loading && <div className="pub-state">Loading...</div>}

      {!loading && !user && <div className="pub-state">User not found</div>}

      {!loading && user && (
        <>
          {/* Hero card */}
          <div className="prof-hero">
            <div className="prof-hero-banner" />

            <div className="prof-avatar-wrap">
              <div
                className="prof-avatar"
                onClick={() => {
                  if (!user.profilePic) return;
                  openPhotoViewer(mediaUrl(user.profilePic), user.name);
                }}
                title={user.profilePic ? "View photo" : undefined}
                style={!user.profilePic ? { cursor: "default" } : undefined}
              >
                {user.profilePic ? (
                  <img src={mediaUrl(user.profilePic)} alt="dp" />
                ) : (
                  <span className="prof-avatar-letter">{initial}</span>
                )}
              </div>
            </div>

            <div className="prof-hero-name">
              {displayName}
              {user.activePlan === "pro" && (
                <span className="business-badge">Pro</span>
              )}
            </div>
            <div className="prof-hero-username">@{user.username}</div>

            {status && (
              <div
                className={`pub-status${user.isOnline ? " is-online" : ""}`}
              >
                {user.isOnline && <span className="pub-dot" />}
                {status}
              </div>
            )}

            {user.about && <div className="prof-hero-about">{user.about}</div>}
          </div>

          {/* Info card */}
          <div className="prof-card">
            <div className="prof-card-title">About</div>

            <div className="prof-row">
              <div className="prof-row-icon">
                <Icon name="user" size={18} strokeWidth={1.6} />
              </div>
              <div className="prof-row-body">
                <div className="prof-row-label">Name</div>
                <div className="prof-row-value">{displayName}</div>
              </div>
            </div>

            <div className="prof-row">
              <div className="prof-row-icon">
                <Icon name="contact" size={18} strokeWidth={1.6} />
              </div>
              <div className="prof-row-body">
                <div className="prof-row-label">Username</div>
                <div className="prof-row-value">@{user.username}</div>
              </div>
            </div>

            {user.about && (
              <div className="prof-row">
                <div className="prof-row-icon">
                  <Icon name="chat" size={18} strokeWidth={1.6} />
                </div>
                <div className="prof-row-body">
                  <div className="prof-row-label">Bio</div>
                  <div className="prof-row-value">{user.about}</div>
                </div>
              </div>
            )}
          </div>

          {/* Business card */}
          {(user.isBusiness || user.accountType === "business") &&
            user.businessActive && (
              <div className="prof-card">
                <div className="prof-biz-head">
                  <span className="prof-biz-name">
                    {user.businessName || "Business"}
                  </span>
                  <span className="business-badge">Business</span>
                  {user.businessVerified && (
                    <span className="prof-biz-verified">✓ Verified</span>
                  )}
                </div>
                {user.businessCategory && (
                  <div className="prof-biz-category">
                    {user.businessCategory}
                  </div>
                )}
                {user.businessDescription && (
                  <div className="prof-biz-desc">{user.businessDescription}</div>
                )}
                <div className="prof-biz-grid">
                  {user.businessAddress && (
                    <div>
                      <span className="prof-biz-key">Address: </span>
                      {user.businessAddress}
                    </div>
                  )}
                  {user.businessHours && (
                    <div>
                      <span className="prof-biz-key">Hours: </span>
                      {user.businessHours}
                    </div>
                  )}
                  {user.businessWebsite && (
                    <div>
                      <span className="prof-biz-key">Website: </span>
                      <a
                        href={
                          /^https?:\/\//i.test(user.businessWebsite)
                            ? user.businessWebsite
                            : `https://${user.businessWebsite}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "var(--primary)" }}
                      >
                        {user.businessWebsite}
                      </a>
                    </div>
                  )}
                </div>
              </div>
            )}
        </>
      )}
    </div>
  );
}
