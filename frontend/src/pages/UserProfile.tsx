import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import Icon from "../components/Icon";

export default function Profile() {
  const userData = JSON.parse(sessionStorage.getItem("user") || "{}");

  const [name, setName] = useState(userData.name || "");
  const [about, setAbout] = useState(userData.about || "");
  const [profilePic, setProfilePic] = useState(userData.profilePic || "");

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string>("");

  // ✅ Edit mode toggle (Instagram like)
  const [editMode, setEditMode] = useState(false);

  // ✅ file picker ref
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setName(userData.name || "");
    setAbout(userData.about || "");
    setProfilePic(userData.profilePic || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ✅ Save profile (name + about + profilePic)
  const saveProfile = async (newProfilePic?: string) => {
    if (!userData?.id) return;

    try {
      setSaving(true);
      setMsg("");

      const finalProfilePic =
        typeof newProfilePic === "string" ? newProfilePic : profilePic;

      const res = await api.put(`/api/user/update/${userData.id}`,
        {
          name,
          about,
          profilePic: finalProfilePic,
        }
      );

      // ✅ update session
      const updatedUser = {
        ...userData,
        name: res.data.user.name,
        about: res.data.user.about,
        profilePic: res.data.user.profilePic,
      };

      sessionStorage.setItem("user", JSON.stringify(updatedUser));

      // ✅ update UI
      setProfilePic(res.data.user.profilePic || "");
      setMsg("Profile updated");
    } catch (err) {
      console.log("Save profile error:", err);
      setMsg("Could not update the profile");
    } finally {
      setSaving(false);
    }
  };

  // ✅ Change Photo (upload)
  const uploadDp = async (file: File) => {
    try {
      setSaving(true);
      setMsg("");

      const formData = new FormData();
      formData.append("file", file);

      const res = await api.post("/api/upload", formData);

      const url = res.data?.file?.url;
      if (!url) {
        setMsg("Upload failed");
        return;
      }

      // ✅ save url in profile
      await saveProfile(url);
      setMsg("Profile photo updated");
    } catch (err) {
      console.log("DP upload error:", err);
      setMsg("Could not upload the photo");
    } finally {
      setSaving(false);
    }
  };

  // ✅ Remove Photo
  const removeDp = async () => {
    setProfilePic("");
    await saveProfile("");
    setMsg("Profile photo removed");
  };

  return (
    <div style={{ padding: 20, maxWidth: 520, margin: "0 auto" }}>
      <h2 style={{ marginBottom: 10 }}>Profile</h2>

      {/* ✅ PROFILE HEADER (Instagram style) */}
      <div
        style={{
          marginTop: 10,
          padding: 16,
          border: "1px solid #ddd",
          borderRadius: 16,
          background: "white",
          display: "flex",
          gap: 16,
          alignItems: "center",
        }}
      >
        {/* DP */}
        <div
          style={{
            width: 92,
            height: 92,
            borderRadius: "50%",
            background: "#eee",
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          {profilePic ? (
            <img
              src={profilePic}
              alt="dp"
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <Icon name="user" size={40} strokeWidth={1.2} />
          )}
        </div>

        {/* info */}
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: 18 }}>
            {name || "User"}
          </div>

          <div style={{ fontSize: 13, color: "gray", marginTop: 2 }}>
            @{userData.username || "username"}
          </div>

          <div style={{ marginTop: 8, fontSize: 13, color: "#333" }}>
            {about ? about : "No bio yet"}
          </div>

          {/* Buttons */}
          <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
            <button
              onClick={() => setEditMode((p) => !p)}
              style={{
                padding: "8px 12px",
                borderRadius: 10,
                border: "1px solid #ccc",
                background: "#fff",
                cursor: "pointer",
                fontWeight: 700,
                flex: 1,
              }}
            >
              {editMode ? "Close Edit" : "Edit Profile"}
            </button>

            <button
              onClick={() => fileRef.current?.click()}
              disabled={saving}
              style={{
                padding: "8px 12px",
                borderRadius: 10,
                border: "none",
                background: saving ? "gray" : "var(--primary)",
                color: "#04140d",
                cursor: "pointer",
                fontWeight: 800,
                flex: 1,
              }}
            >
              {saving ? "Uploading..." : "Change Photo"}
            </button>
          </div>

          {/* Remove DP */}
          <div style={{ marginTop: 10 }}>
            <button
              onClick={removeDp}
              disabled={saving}
              style={{
                padding: "8px 12px",
                borderRadius: 10,
                border: "1px solid #ff3b30",
                background: "white",
                color: "#ff3b30",
                cursor: "pointer",
                fontWeight: 800,
                width: "100%",
              }}
            >
              Remove Photo
            </button>
          </div>

          {/* hidden file input */}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) uploadDp(file);
            }}
          />
        </div>
      </div>

      {/* ✅ EDIT SECTION */}
      {editMode && (
        <div
          style={{
            marginTop: 14,
            padding: 16,
            border: "1px solid #ddd",
            borderRadius: 16,
            background: "white",
          }}
        >
          <h3 style={{ marginTop: 0, marginBottom: 10 }}>Edit Profile</h3>

          <div style={{ marginTop: 10 }}>
            <label style={{ fontSize: 13, fontWeight: 700 }}>Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              style={{
                width: "100%",
                marginTop: 6,
                padding: 10,
                border: "1px solid #ccc",
                borderRadius: 10,
                outline: "none",
              }}
            />
          </div>

          <div style={{ marginTop: 14 }}>
            <label style={{ fontSize: 13, fontWeight: 700 }}>About</label>
            <textarea
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              placeholder="Write something about you..."
              style={{
                width: "100%",
                marginTop: 6,
                padding: 10,
                border: "1px solid #ccc",
                borderRadius: 10,
                outline: "none",
                resize: "none",
                minHeight: 80,
              }}
            />
          </div>

          <button
            onClick={() => saveProfile()}
            disabled={saving}
            style={{
              marginTop: 14,
              padding: "10px 14px",
              borderRadius: 12,
              border: "none",
              background: saving ? "gray" : "var(--primary)",
              color: "#04140d",
              cursor: "pointer",
              fontWeight: 900,
              width: "100%",
              fontSize: 14,
            }}
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      )}

      {msg && (
        <div style={{ marginTop: 14, fontSize: 13, color: "#333" }}>{msg}</div>
      )}
    </div>
  );
}
