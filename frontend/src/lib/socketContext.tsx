/* eslint-disable react-refresh/only-export-components -- the provider and its
   hook belong together, and splitting them would only serve fast refresh. */
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import io, { Socket } from "socket.io-client";

import { API_URL } from "./api";

/**
 * One socket per browser tab, shared by every page.
 * It re-reads the token when auth changes, so logging in on /login connects
 * immediately instead of waiting for a page reload.
 */
const SocketContext = createContext<Socket | null>(null);

function readUser(): {
  id?: string;
  name?: string;
  username?: string;
  profilePic?: string;
} {
  try {
    const raw = localStorage.getItem("user") || "{}";
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function SocketProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string>(() => localStorage.getItem("user") || "");
  const [socket, setSocket] = useState<Socket | null>(null);

  // Keep the token in sync with login/logout (and with other tabs).
  useEffect(() => {
    const refresh = () => setToken(localStorage.getItem("user") || "");

    window.addEventListener("nexa:auth", refresh);
    window.addEventListener("storage", refresh);

    return () => {
      window.removeEventListener("nexa:auth", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  useEffect(() => {
    if (!token) {
      // Logged out: drop the connection so the tab stops showing as online.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSocket(null);
      return;
    }

    // Try WebSocket first (one fast connection on phones) and fall back to
    // HTTP polling on networks that block WebSocket. Short reconnect delays
    // make a dropped connection come back almost at once.
    const s = io(API_URL, {
      withCredentials: true,
      auth: {},
      transports: ["websocket", "polling"],
      tryAllTransports: true,
      timeout: 15000,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
    });

    // Android WebView keeps the page "visible" while the app is in the
    // background, so the native side also sends nexa:app-pause/resume.
    // Minimizing the app must show the user offline at once.
    let paused = false;
    const sendAppState = () => {
      s.emit("setAppState", {
        foreground: !paused && document.visibilityState === "visible",
      });
    };

    const onVisibility = () => sendAppState();
    const onPause = () => {
      paused = true;
      sendAppState();
    };
    const onResume = () => {
      paused = false;
      sendAppState();
    };

    const announce = () => {
      const user = readUser();
      if (!user?.id) return;

      // Send the app state first so the server knows whether this connection
      // is in the foreground before it decides to mark the user online.
      sendAppState();
      s.emit("joinUser", {
        userId: user.id,
        name: user.name,
        username: user.username,
        profilePic: user.profilePic,
      });
    };

    // Re-announce on every reconnect so the user does not stay "offline".
    s.on("connect", announce);
    if (s.connected) announce();

    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("pause", onPause);
    document.addEventListener("resume", onResume);
    window.addEventListener("nexa:app-pause", onPause);
    window.addEventListener("nexa:app-resume", onResume);

    if (import.meta.env.DEV) {
      // Handy for debugging a bad connection from the console.
      (window as unknown as { __nexaSocket?: Socket }).__nexaSocket = s;
      s.on("connect_error", (err) =>
        console.error("Socket connection error:", err.message)
      );
    }

    setSocket(s);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("pause", onPause);
      document.removeEventListener("resume", onResume);
      window.removeEventListener("nexa:app-pause", onPause);
      window.removeEventListener("nexa:app-resume", onResume);
      s.off("connect", announce);
      setSocket(null);
      s.disconnect();
    };
  }, [token]);

  return (
    <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>
  );
}

export function useSocket(): Socket | null {
  return useContext(SocketContext);
}
