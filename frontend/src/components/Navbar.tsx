import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import AdSlot from "./AdSlot";
import Icon from "./Icon";
import { mediaUrl } from "../lib/api";
import { clearSession } from "../lib/session";

type Props = {
  onLogout?: () => void;
};

export default function Navbar({ onLogout }: Props) {
  const navigate = useNavigate();

  // Show the ad inside the topbar on wide screens, and as a small banner
  // under the topbar on phones so the topbar never runs out of room.
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 768px)").matches
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  let userData: Record<string, string> = {};
  try {
    userData = JSON.parse(localStorage.getItem("user") || "{}") || {};
  } catch {
    userData = {};
  }
  const avatar = mediaUrl(userData.profilePic);
  const initial = String(userData.name || userData.username || "A")
    .trim()
    .charAt(0)
    .toUpperCase();

  const handleLogout = () => {
    onLogout?.();

    clearSession();

    navigate("/login");
  };

  return (
    <>
      <header className="topbar">
        <div
          className="topbar-brand"
          onClick={() => navigate("/chat")}
          title="Go to chats"
        >
          <img className="brand-logo" src="/nexachat-logo.svg" alt="" />
          <span className="brand-name">NexaChat</span>
        </div>

        {!narrow && <AdSlot />}

        <div className="topbar-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={() => navigate("/chat")}
            title="Chats"
            aria-label="Chats"
          >
            <Icon name="chat" />
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => navigate("/chat?find=1")}
            title="Find new users"
            aria-label="Find new users"
          >
            <Icon name="search" />
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => navigate("/settings")}
            title="Settings"
            aria-label="Settings"
          >
            <Icon name="settings" />
          </button>

          <div
            className="nav-avatar"
            onClick={() => navigate("/profile")}
            title={userData.name ? `${userData.name} · profile` : "Profile"}
          >
            {avatar ? <img src={avatar} alt="" /> : initial}
          </div>

          <button type="button" className="nav-logout" onClick={handleLogout}>
            Log out
          </button>
        </div>
      </header>

      {narrow && (
        <div className="topbar-ad-mobile">
          <AdSlot />
        </div>
      )}
    </>
  );
}
