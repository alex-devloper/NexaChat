import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import CallOverlay from "./chat/CallOverlay";
import Icon from "./Icon";
import NotificationBanner from "./NotificationBanner";
import type { CallMode } from "./chat/CallOverlay";
import { useSocket } from "../lib/socketContext";
import { notificationsAllowed } from "../lib/push";
import { isNativeApp } from "../lib/nativePush";
import { getSettings } from "../lib/settings";
import { getChatPrefs } from "../lib/chatPrefs";
import { mediaUrl } from "../lib/api";
import { prefetchIceServers } from "../lib/ice";
import { getNative } from "../lib/nativeBridge";

/** Payload of "receivePrivateMessage". */
type PrivateMessageEvent = {
  _id?: string;
  sender?: string;
  senderName?: string;
  message?: string;
  senderProfilePic?: string;
};

/** Payload of "incomingCall". */
type IncomingCallEvent = {
  fromUserId?: string;
  fromName?: string;
  fromProfilePic?: string;
  callId?: string;
  callType?: CallMode;
  offer?: RTCSessionDescriptionInit;
};

function fullPic(url?: string) {
  return mediaUrl(url);
}

function timeLabel() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Unique id for a locally created message or toast. */
function makeTempId(): string {
  return `temp-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Short beep for a new message; works even when OS notifications are blocked. */
function playBeep(frequency = 680) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.value = 0.06;

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);

    window.setTimeout(() => void ctx.close().catch(() => {}), 400);
  } catch {
    /* audio is blocked until the first user gesture */
  }
}

/** Looping two-note ringtone (WhatsApp style) + vibration. */
function startRingtone(): () => void {
  let ctx: AudioContext | null = null;
  let timer = 0;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return () => {};

    ctx = new AudioCtx();

    const pattern = () => {
      if (!ctx) return;

      [0, 0.3].forEach((offset, i) => {
        const osc = ctx!.createOscillator();
        const gain = ctx!.createGain();
        const start = ctx!.currentTime + offset;

        osc.type = "sine";
        osc.frequency.value = i === 0 ? 720 : 940;
        gain.gain.value = 0.08;

        osc.connect(gain);
        gain.connect(ctx!.destination);
        osc.start(start);
        osc.stop(start + 0.24);
      });
    };

    pattern();
    timer = window.setInterval(pattern, 1700);

    if ("vibrate" in navigator) {
      navigator.vibrate([500, 250, 500, 250, 900]);
    }
  } catch {
    /* ignore */
  }

  return () => {
    window.clearInterval(timer);
    if ("vibrate" in navigator) navigator.vibrate(0);
    void ctx?.close().catch(() => {});
  };
}

function osNotify(
  title: string,
  body: string,
  tag: string,
  icon?: string,
  onClick?: () => void,
  url?: string
) {
  if (!document.hidden || !notificationsAllowed()) return;

  // Mobile browsers (and newer Chrome) only allow notifications from the
  // service worker, so try that first. The worker opens `url` on tap.
  const showViaWorker = async () => {
    try {
      if (!("serviceWorker" in navigator)) return false;
      const reg = await navigator.serviceWorker.getRegistration("/");
      if (!reg) return false;

      await reg.showNotification(title, {
        body,
        tag,
        icon,
        data: { url: url || "/chat" },
      } as NotificationOptions);
      return true;
    } catch {
      return false;
    }
  };

  try {
    if (("serviceWorker" in navigator) && navigator.serviceWorker.controller) {
      void showViaWorker();
      return;
    }

    const notification = new Notification(title, { body, tag, icon });

    // Tap on the notification opens that sender's chat directly.
    notification.onclick = () => {
      window.focus();
      notification.close();
      onClick?.();
    };
  } catch {
    void showViaWorker();
  }
}

type Toast = {
  id: number;
  name: string;
  text: string;
  avatar: string;
  userId: string;
  time: string;
};

type IncomingCall = {
  callId: string;
  fromUserId: string;
  fromName: string;
  fromProfilePic: string;
  callType: CallMode;
  offer: RTCSessionDescriptionInit;
};

type ActiveCall = {
  callId: string;
  peerId: string;
  peerName: string;
  peerPic: string;
  mode: CallMode;
  offer: RTCSessionDescriptionInit;
};

/**
 * WhatsApp-style alerts that live above the routes:
 * - message cards with avatar (click to open that chat)
 * - full screen incoming call screen with ringtone
 * - unread count in the tab title
 */
export default function AlertsHost() {
  const socket = useSocket();
  const location = useLocation();
  const navigate = useNavigate();

  const [toasts, setToasts] = useState<Toast[]>([]);
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const [active, setActive] = useState<ActiveCall | null>(null);
  const ringtoneStopRef = useRef<(() => void) | null>(null);

  const pathRef = useRef(location.pathname);
  const unreadRef = useRef(0);

  // Show the network banner only after a longer outage, so a short blip or
  // the normal connect on app start never flashes "Reconnecting" at the user.
  const OFFLINE_GRACE_MS = 9000;
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!socket) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOffline(false);
      return;
    }

    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const hide = () => {
      clearTimer();
      setOffline(false);
    };

    const scheduleShow = () => {
      clearTimer();
      timer = window.setTimeout(() => {
        timer = null;
        // Never show it while the app is in the background (Android keeps
        // the socket alive in the background, and resuming reconnects fast).
        if (document.visibilityState === "visible") setOffline(true);
      }, OFFLINE_GRACE_MS);
    };

    const onConnect = () => {
      hide();
      // Warm the relay list early so accepting a call does not wait for it.
      prefetchIceServers();
    };
    const onDisconnect = () => scheduleShow();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (socket.connected) hide();
        else scheduleShow();
      } else {
        hide();
      }
    };

    if (socket.connected) hide();
    else scheduleShow();

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearTimer();
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [socket]);

  useEffect(() => {
    pathRef.current = location.pathname;
  }, [location.pathname]);

  // Open the right chat when the user taps a phone notification.
  useEffect(() => {
    const openPending = () => {
      try {
        const native = getNative();
        if (!native || typeof native.consumePendingUrl !== "function") return;
        const url = String(native.consumePendingUrl() || "");
        if (!url) return;
        if (/^https?:\/\//i.test(url)) {
          window.location.href = url;
        } else {
          navigate(url);
        }
      } catch {
        // ignore
      }
    };

    openPending();
    window.addEventListener("nexa:open-url", openPending);
    window.addEventListener("focus", openPending);
    document.addEventListener("visibilitychange", openPending);
    document.addEventListener("resume", openPending);
    return () => {
      window.removeEventListener("nexa:open-url", openPending);
      window.removeEventListener("focus", openPending);
      document.removeEventListener("visibilitychange", openPending);
      document.removeEventListener("resume", openPending);
    };
  }, [navigate]);

  const toastTimersRef = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const holdToast = useCallback(
    (id: number, hold: boolean) => {
      const timer = toastTimersRef.current.get(id);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        toastTimersRef.current.delete(id);
      }
      if (!hold) {
        const next = window.setTimeout(() => dismiss(id), 6000);
        toastTimersRef.current.set(id, next);
      }
    },
    [dismiss]
  );

  const pushToast = useCallback(
    (toast: Omit<Toast, "id" | "time">) => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev.slice(-2), { ...toast, id, time: timeLabel() }]);
      const timer = window.setTimeout(() => dismiss(id), 6000);
      toastTimersRef.current.set(id, timer);
    },
    [dismiss]
  );

  /** Sends a reply typed directly in the in-app message banner. */
  const sendBannerReply = (receiverId: string, text: string): boolean => {
    const body = text.trim();
    if (!body) return false;
    if (!socket || !socket.connected) return false;

    const tempId = makeTempId();
    socket.emit("privateMessage", {
      receiverId,
      message: body,
      tempId,
      replyToId: null,
      replyText: null,
      replyToSelf: false,
    });
    return true;
  };

  // Clear the title badge when the window is focused again.
  useEffect(() => {
    const onFocus = () => {
      unreadRef.current = 0;
      document.title = "NexaChat";
    };

    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // ---- New message alerts ----
  useEffect(() => {
    if (!socket) return;

    const onMessage = (data: PrivateMessageEvent) => {
      // Confirm receipt so the sender's tick changes to "Delivered" only
      // after the message really reached this device.
      const messageId = String(data?._id || "");
      if (messageId) {
        socket.emit("ackDelivered", { messageIds: [messageId] });
      }

      const senderId = String(data?.sender ?? "");
      const senderName = String(data?.senderName || "New message");
      const raw = String(data?.message || "");
      const preview = raw.startsWith("[file-")
        ? "Sent you an attachment"
        : raw.startsWith("[contact]")
        ? "Shared a contact"
        : raw.startsWith("[location]")
        ? "Shared a location"
        : raw.startsWith("[call]")
        ? "Call"
        : raw.slice(0, 120);
      const avatar = fullPic(data?.senderProfilePic);

      // User preferences from Settings, plus this chat's own mute switch.
      const prefs = getSettings();
      const muted = !!getChatPrefs(senderId).muted;
      const body = prefs.messagePreview ? preview : "New message";

      // On the native APK, FCM plays the system tone while the app is hidden,
      // so skip the WebView beep there to avoid a double sound.
      if (prefs.messageTone && !muted && !(document.hidden && isNativeApp())) {
        playBeep();
      }

      if (!muted) {
        osNotify(
          senderName,
          body,
          `chat-${senderId}`,
          avatar || undefined,
          () => navigate(`/chat?user=${senderId}`),
          `/chat?user=${senderId}`
        );
      }

      // The chat screen shows its own popup, so no duplicate card there.
      if (pathRef.current !== "/chat") {
        unreadRef.current += 1;
        document.title = `(${unreadRef.current}) NexaChat`;

        if (prefs.notificationPopups && !muted) {
          pushToast({
            name: senderName,
            text: body,
            avatar,
            userId: senderId,
          });
        }
      }
    };

    socket.on("receivePrivateMessage", onMessage);
    return () => {
      socket.off("receivePrivateMessage", onMessage);
    };
  }, [socket, pushToast, navigate]);

  // ---- Incoming call ----
  useEffect(() => {
    if (!socket) return;

    const onIncoming = (data: IncomingCallEvent) => {
      const from = String(data?.fromUserId || "");
      const callId = String(data?.callId || "");
      const offer = data?.offer;
      if (!from || !callId || !offer) return;

      const callType: CallMode = data.callType === "video" ? "video" : "audio";

      // Fetch relay credentials while the phone rings.
      prefetchIceServers();

      setIncoming((prev) =>
        prev
          ? prev
          : {
              callId,
              fromUserId: from,
              fromName: data.fromName || "User",
              fromProfilePic: data.fromProfilePic || "",
              callType,
              offer,
            }
      );

      osNotify(
        `Incoming ${callType} call`,
        `${data.fromName || "Someone"} is calling you`,
        `call-${from}`,
        fullPic(data?.fromProfilePic) || undefined,
        () => navigate(`/chat?user=${from}`),
        `/chat?user=${from}`
      );
    };

    const clearIfSame = (data: { callId?: string }) => {
      const endedId = String(data?.callId || "");
      if (!endedId) return;

      setIncoming((prev) =>
        prev && prev.callId === endedId ? null : prev
      );
    };

    socket.on("incomingCall", onIncoming);
    socket.on("callEnded", clearIfSame);
    socket.on("callRejected", clearIfSame);

    return () => {
      socket.off("incomingCall", onIncoming);
      socket.off("callEnded", clearIfSame);
      socket.off("callRejected", clearIfSame);
    };
  }, [socket, navigate]);

  // Ringtone while the call screen is open. Also clears the native incoming
  // call notification once the call is accepted, declined or ended.
  useEffect(() => {
    if (!incoming) return;

    const stop = startRingtone();
    ringtoneStopRef.current = stop;
    return () => {
      stop();
      ringtoneStopRef.current = null;
      try {
        getNative()?.cancelIncomingCall?.();
      } catch {
        // ignore
      }
    };
  }, [incoming]);

  // Auto-decline if nobody picks up within 45 seconds.
  useEffect(() => {
    if (!incoming || !socket) return;

    const id = window.setTimeout(() => {
      socket.emit("callRejected", {
        callId: incoming.callId,
        reason: "no-answer",
      });
      setIncoming(null);
    }, 45000);

    return () => window.clearTimeout(id);
  }, [incoming, socket]);

  const acceptCall = () => {
    if (!incoming) return;

    ringtoneStopRef.current?.();
    ringtoneStopRef.current = null;
    if ("vibrate" in navigator) navigator.vibrate(0);

    setActive({
      callId: incoming.callId,
      peerId: incoming.fromUserId,
      peerName: incoming.fromName,
      peerPic: incoming.fromProfilePic,
      mode: incoming.callType,
      offer: incoming.offer,
    });
    setIncoming(null);
  };

  const declineCall = () => {
    if (!incoming) return;

    ringtoneStopRef.current?.();
    ringtoneStopRef.current = null;
    if ("vibrate" in navigator) navigator.vibrate(0);

    socket?.emit("callRejected", {
      callId: incoming.callId,
      reason: "declined",
    });
    setIncoming(null);
  };

  if (!socket) return null;

  const incomingAvatar = incoming ? fullPic(incoming.fromProfilePic) : "";

  return (
    <>
      {offline && (
        <div className="net-banner">
          <span className="net-dot" /> Reconnecting… calls and messages will
          resume automatically
        </div>
      )}

      {/* In-app message banners */}
      <div className="nx-notice-stack">
        {toasts.map((t) => (
          <NotificationBanner
            key={t.id}
            name={t.name}
            text={t.text}
            avatar={t.avatar}
            time={t.time}
            onClick={() => {
              dismiss(t.id);
              navigate(`/chat?user=${t.userId}`);
            }}
            onReply={(text) => sendBannerReply(t.userId, text)}
            onHold={(hold) => holdToast(t.id, hold)}
            onClose={() => dismiss(t.id)}
          />
        ))}
      </div>

      {/* Incoming call screen */}
      {incoming && !active && (
        <div className="nx-call-screen nx-incoming">
          <div style={{ textAlign: "center" }}>
            <div className="nx-call-audio-visual" style={{ margin: "0 auto 16px" }}>
              <span className="nx-call-pulse" />
              <span className="nx-call-pulse nx-call-pulse-2" />
              <div className="nx-call-audio-avatar">
                {incomingAvatar ? (
                  <img src={incomingAvatar} alt="" />
                ) : (
                  <Icon
                    name={incoming.callType === "video" ? "video" : "user"}
                    size={56}
                    strokeWidth={1.2}
                  />
                )}
              </div>
            </div>

            <h2 className="nx-call-name">{incoming.fromName}</h2>
            <p className="nx-call-status">
              Incoming {incoming.callType} call…
            </p>
            <p className="nx-call-type">
              {incoming.callType === "video"
                ? "Camera will turn on when you accept"
                : "Tap Accept to answer"}
            </p>
          </div>

          <div className="nx-call-controls">
            <div className="nx-call-control">
              <button
                className="nx-call-btn nx-call-btn-end"
                onClick={declineCall}
                aria-label="Decline call"
              >
                <Icon name="close" size={24} />
              </button>
              <span className="nx-call-btn-label">Decline</span>
            </div>

            <div className="nx-call-control">
              <button
                className="nx-call-btn active-success"
                onClick={acceptCall}
                aria-label="Accept call"
              >
                <Icon
                  name={incoming.callType === "video" ? "video" : "phone"}
                  size={24}
                />
              </button>
              <span className="nx-call-btn-label">Accept</span>
            </div>
          </div>
        </div>
      )}

      {/* Accepted call */}
      {active && (
        <CallOverlay
          socket={socket}
          callId={active.callId}
          peerId={active.peerId}
          peerName={active.peerName}
          peerProfilePic={fullPic(active.peerPic)}
          mode={active.mode}
          direction="incoming"
          incomingOffer={active.offer}
          onClose={() => setActive(null)}
        />
      )}
    </>
  );
}
