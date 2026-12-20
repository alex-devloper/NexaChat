import { useEffect, useRef, useState } from "react";
import { api, mediaUrl } from "../lib/api";
import { avatarDataUrl } from "../lib/avatar";
import Navbar from "../components/Navbar";
import AvatarEditor from "../components/profile/AvatarEditor";
import Icon from "../components/Icon";

/** Cached user object from localStorage plus the fresh copy from the API. */
type SessionUser = {
  id?: string;
  name?: string;
  username?: string;
  email?: string;
  about?: string;
  profilePic?: string;
  businessName?: string;
  businessCategory?: string;
  businessDescription?: string;
  businessAddress?: string;
  businessWebsite?: string;
  businessHours?: string;
  accountType?: string;
  isBusiness?: boolean;
  businessActive?: boolean;
  businessVerified?: boolean;
  activePlan?: string;
};

export default function Profile() {
  const [userData, setUserData] = useState<SessionUser>(() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "{}");
    } catch {
      return {};
    }
  });

  const [name, setName] = useState(userData.name || "");
  const [about, setAbout] = useState(userData.about || "");
  const [profilePic, setProfilePic] = useState(userData.profilePic || "");

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string>("");
  const [editMode, setEditMode] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);

  // Photo picked but not saved yet (shown in the crop editor).
  const [pendingPhoto, setPendingPhoto] = useState<{
    file: File;
    url: string;
  } | null>(null);

  const clearPending = () => {
    setPendingPhoto((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const pickPhoto = (file: File | undefined) => {
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setMsg("Please choose an image file");
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setMsg("Photo is too large (max 15 MB)");
      return;
    }

    clearPending();
    setMsg("");
    setPendingPhoto({ file, url: URL.createObjectURL(file) });
  };

  useEffect(() => {
    setName(userData.name || "");
    setAbout(userData.about || "");
    setProfilePic(userData.profilePic || "");

    if (userData?.id) {
      api
        .get(`/api/user/${userData.id}`)
        .then((res) => {
          const fresh = res.data?.user;
          if (fresh) {
            setUserData((prev) => ({ ...prev, ...fresh }));
            localStorage.setItem(
              "user",
              JSON.stringify({ ...userData, ...fresh })
            );
          }
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save profile (name + about + profilePic). Empty string means success;
  // otherwise the returned text is the reason that will be shown to the user.
  const saveProfile = async (newProfilePic?: string): Promise<string> => {
    if (!userData?.id) {
      setMsg("Could not update the profile");
      return "Could not update the profile (session missing user id)";
    }

    try {
      setSaving(true);
      setMsg("");

      const finalProfilePic =
        typeof newProfilePic === "string" ? newProfilePic : profilePic;

      const res = await api.put(`/api/user/update/${userData.id}`, {
        name: name || userData.name || "User",
        about,
        profilePic: finalProfilePic,
      });

      const updatedUser = {
        ...userData,
        name: res.data.user.name,
        about: res.data.user.about,
        profilePic: res.data.user.profilePic,
      };

      // Never let a full storage quota fail an upload the server already saved.
      try {
        localStorage.setItem("user", JSON.stringify(updatedUser));
      } catch {
        // Ignore cache write errors.
      }
      setUserData(updatedUser);

      setProfilePic(res.data.user.profilePic || "");
      setMsg("Profile updated");
      return "";
    } catch (err) {
      console.log("Save profile error:", err);
      const response = (err as {
        response?: { status?: number; data?: { message?: string } };
      })?.response;
      const detail = response?.data?.message;
      const reason = detail
        ? `${detail}${response?.status ? ` (${response.status})` : ""}`
        : (err as Error)?.message || "Could not update the profile";
      setMsg(reason);
      return reason;
    } finally {
      setSaving(false);
    }
  };

  // Upload DP. Empty string means success; otherwise the returned text is
  // the real reason, so the user can report it when something goes wrong.
  const uploadDp = async (file: File): Promise<string> => {
    try {
      setSaving(true);
      setMsg("");

      // Save a small image inside the profile so a server restart cannot
      // delete it (Render wipes local uploads on every deploy/restart).
      const dataUrl = await avatarDataUrl(file);
      const error = await saveProfile(dataUrl);
      if (error) return error;

      setMsg("Profile photo updated");
      return "";
    } catch (err) {
      console.log("DP upload error:", err);
      const reason = `Could not upload the photo: ${
        (err as Error)?.message || "unknown error"
      }`;
      setMsg(reason);
      return reason;
    } finally {
      setSaving(false);
    }
  };

  // Remove DP
  const removeDp = async () => {
    if (saving) return;
    const prev = profilePic;
    setProfilePic("");
    const error = await saveProfile("");

    if (!error) {
      setMsg("Profile photo removed");
    } else {
      // Keep the old photo visible when the server did not save the change.
      setProfilePic(prev);
    }
  };

  const displayName = name || "User";
  const initial = displayName.trim().charAt(0).toUpperCase() || "U";

  return (
    <>
      <Navbar />

      <div className="prof-page">
        {/* Hero card */}
        <div className="prof-hero">
          <div className="prof-hero-banner" />

          <div className="prof-avatar-wrap">
            <div
              className="prof-avatar"
              onClick={() => fileRef.current?.click()}
              title="Click to change photo"
            >
              {profilePic ? (
                <img src={mediaUrl(profilePic)} alt="dp" />
              ) : (
                <span className="prof-avatar-letter">{initial}</span>
              )}
            </div>
            <button
              type="button"
              className="prof-avatar-edit"
              onClick={() => fileRef.current?.click()}
              disabled={saving}
              aria-label="Change photo"
              title="Change photo"
            >
              <Icon name="image" size={16} strokeWidth={2} />
            </button>
          </div>

          <div className="prof-hero-name">{displayName}</div>
          <div className="prof-hero-username">
            @{userData.username || "username"}
          </div>
          <div className={`prof-hero-about${about ? "" : " is-empty"}`}>
            {about || "No bio yet"}
          </div>

          <div className="prof-hero-actions">
            <button
              type="button"
              className="prof-btn prof-btn-ghost"
              onClick={() => setEditMode(true)}
            >
              Edit profile
            </button>
            <button
              type="button"
              className="prof-btn prof-btn-primary"
              onClick={() => fileRef.current?.click()}
              disabled={saving}
            >
              {saving ? "Uploading..." : "Change photo"}
            </button>
          </div>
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
              <div className="prof-row-value">
                {displayName}
                {userData?.activePlan === "pro" && (
                  <span className="business-badge">Pro</span>
                )}
              </div>
            </div>
          </div>

          <div className="prof-row">
            <div className="prof-row-icon">
              <Icon name="contact" size={18} strokeWidth={1.6} />
            </div>
            <div className="prof-row-body">
              <div className="prof-row-label">Username</div>
              <div className="prof-row-value">
                @{userData.username || "username"}
              </div>
            </div>
          </div>

          <div className="prof-row">
            <div className="prof-row-icon">
              <Icon name="chat" size={18} strokeWidth={1.6} />
            </div>
            <div className="prof-row-body">
              <div className="prof-row-label">Bio</div>
              <div className={`prof-row-value${about ? "" : " is-empty"}`}>
                {about || "No bio yet"}
              </div>
            </div>
          </div>
        </div>

        {/* Photo actions card */}
        <div className="prof-card prof-card-list">
          <button
            type="button"
            className="prof-action-row"
            onClick={() => fileRef.current?.click()}
            disabled={saving}
          >
            <span className="prof-row-icon">
              <Icon name="image" size={18} strokeWidth={1.6} />
            </span>
            <span className="prof-action-text">Choose photo</span>
          </button>

          <button
            type="button"
            className="prof-action-row"
            onClick={() => cameraRef.current?.click()}
            disabled={saving}
          >
            <span className="prof-row-icon">
              <Icon name="image" size={18} strokeWidth={1.6} />
            </span>
            <span className="prof-action-text">Take photo</span>
          </button>

          {profilePic && (
            <button
              type="button"
              className="prof-action-row prof-action-danger"
              onClick={removeDp}
              disabled={saving}
            >
              <span className="prof-row-icon">
                <Icon name="trash" size={18} strokeWidth={1.6} />
              </span>
              <span className="prof-action-text">Remove photo</span>
            </button>
          )}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => {
            pickPhoto(e.target.files?.[0]);
            e.target.value = "";
          }}
        />

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="user"
          style={{ display: "none" }}
          onChange={(e) => {
            pickPhoto(e.target.files?.[0]);
            e.target.value = "";
          }}
        />

        {/* Business details (read-only; edit in Settings) */}
        {(userData?.accountType === "business" || userData?.isBusiness) &&
          userData?.businessActive && (
            <div className="prof-card">
              <div className="prof-biz-head">
                <span className="prof-biz-name">
                  {userData?.businessName || "Business"}
                </span>
                <span className="business-badge">Business</span>
                {userData?.businessVerified && (
                  <span className="prof-biz-verified">✓ Verified</span>
                )}
              </div>
              {userData?.businessCategory && (
                <div className="prof-biz-category">
                  {userData.businessCategory}
                </div>
              )}
              {userData?.businessDescription && (
                <div className="prof-biz-desc">
                  {userData.businessDescription}
                </div>
              )}
              <div className="prof-biz-grid">
                {userData?.businessAddress && (
                  <div>
                    <span className="prof-biz-key">Address: </span>
                    {userData.businessAddress}
                  </div>
                )}
                {userData?.businessHours && (
                  <div>
                    <span className="prof-biz-key">Hours: </span>
                    {userData.businessHours}
                  </div>
                )}
                {userData?.businessWebsite && (
                  <div>
                    <span className="prof-biz-key">Website: </span>
                    <a
                      href={
                        /^https?:\/\//i.test(userData.businessWebsite)
                          ? userData.businessWebsite
                          : `https://${userData.businessWebsite}`
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {userData.businessWebsite}
                    </a>
                  </div>
                )}
              </div>
              <div className="prof-biz-note">
                Edit these details in Settings.
              </div>
            </div>
          )}

        {msg && <div className="prof-msg">{msg}</div>}

        {/* Edit profile sheet (WhatsApp style) */}
        {editMode && (
          <div
            className="prof-sheet-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget && !saving) setEditMode(false);
            }}
          >
            <div className="prof-sheet">
              <div className="prof-sheet-head">
                <button
                  type="button"
                  className="prof-sheet-cancel"
                  onClick={() => setEditMode(false)}
                  disabled={saving}
                >
                  Cancel
                </button>
                <span className="prof-sheet-title">Edit profile</span>
                <button
                  type="button"
                  className="prof-sheet-save"
                  onClick={() => {
                    void saveProfile().then((error) => {
                      if (!error) setEditMode(false);
                    });
                  }}
                  disabled={saving}
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>

              <label className="prof-field">
                <span className="prof-field-label">Name</span>
                <input
                  className="prof-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  maxLength={60}
                />
              </label>

              <label className="prof-field">
                <span className="prof-field-label">About</span>
                <textarea
                  className="prof-input prof-textarea"
                  value={about}
                  onChange={(e) => setAbout(e.target.value)}
                  placeholder="Write something about you..."
                  maxLength={140}
                />
                <span className="prof-field-count">{about.length}/140</span>
              </label>
            </div>
          </div>
        )}

        {pendingPhoto && (
          <AvatarEditor
            src={pendingPhoto.url}
            busy={saving}
            onCancel={clearPending}
            onSave={async (file) => {
              const error = await uploadDp(file);
              clearPending();
              if (error) setMsg(error);
            }}
          />
        )}
      </div>
    </>
  );
}
