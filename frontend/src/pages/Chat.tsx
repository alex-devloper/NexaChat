import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { Socket } from "socket.io-client";
import { api, mediaUrl } from "../lib/api";
import { useSocket } from "../lib/socketContext";

import VoiceHoldRecorder from "../components/chat/VoiceHoldRecorder";
import VoiceMessageBubble from "../components/chat/VoiceMessageBubble";
import CallOverlay from "../components/chat/CallOverlay";
import type { CallMode } from "../components/chat/CallOverlay";
import Navbar from "../components/Navbar";
import Icon from "../components/Icon";
import NotificationBanner from "../components/NotificationBanner";
import { disablePush, enablePush } from "../lib/push";
import { openPhotoViewer } from "../lib/photoViewer";
import { downloadMediaFile } from "../lib/download";
import SelectedFileChip from "../components/chat/SelectedFileChip";
import AttachMenu from "../components/chat/AttachMenu";
import type { AttachMode } from "../components/chat/AttachMenu";
import { compressImageFile, fileToWallpaper } from "../lib/image";
import ChatSettingsSheet from "../components/chat/ChatSettingsSheet";
import { getChatPrefs, setChatPrefs } from "../lib/chatPrefs";
import { logoutAndRedirect } from "../lib/session";
import ShareContactModal from "../components/chat/ShareContactModal";
import type { SharedContact } from "../components/chat/ShareContactModal";
import UserSearchModal from "../components/chat/UserSearchModal";
import { getSettings, saveSettings } from "../lib/settings";
import { isPaid } from "../lib/plan";

const ALERTS_KEY = "nexachat_alerts";

type ChatItem = {
  conversationId: string;
  userId: string;
  name?: string;
  username?: string;
  lastMessage: string;
  lastMessageTime: string;
  isSeen: boolean;
  unreadCount?: number;
  profilePic?: string;
  accountType?: string;
  activePlan?: string;
  businessActive?: boolean;
};

type SelectedUser = {
  conversationId?: string;
  userId: string;
  name: string;
  username?: string;
  profilePic?: string; // ✅ ADDED
  accountType?: string;
  activePlan?: string;
  businessActive?: boolean;
};

type MsgStatus = "sending" | "sent" | "delivered" | "seen" | "failed";

const CALL_MARK = "[call]";
const CONTACT_MARK = "[contact]";
const LOCATION_MARK = "[location]";
const DOC_MARK = "[file-doc]";

/** `[file-doc]mime|name|url` — photo/video/file bheja gaya original quality mein. */
function buildDocumentText(file: File, url: string): string {
  return `${DOC_MARK}${encodeURIComponent(
    file.type || "application/octet-stream"
  )}|${encodeURIComponent(file.name || "Document")}|${url}`;
}

function parseDocument(text: string) {
  const [mime, name, url] = text.slice(DOC_MARK.length).split("|");

  return {
    mime: decodeURIComponent(mime || ""),
    name: decodeURIComponent(name || "Document"),
    url: url || "",
  };
}

/** `[contact]id|name|username|pic` — safe with any characters via encoding. */
function buildContactText(contact: SharedContact): string {
  return `${CONTACT_MARK}${contact.userId}|${encodeURIComponent(
    contact.name || ""
  )}|${encodeURIComponent(contact.username || "")}|${encodeURIComponent(
    contact.profilePic || ""
  )}`;
}

function parseContact(text: string): SharedContact {
  const [userId, name, username, pic] = text
    .slice(CONTACT_MARK.length)
    .split("|");

  return {
    userId: userId || "",
    name: decodeURIComponent(name || ""),
    username: decodeURIComponent(username || ""),
    profilePic: decodeURIComponent(pic || ""),
  };
}

function buildLocationText(lat: number, lng: number): string {
  return `${LOCATION_MARK}${lat}|${lng}`;
}

function parseLocation(text: string): { lat: number; lng: number } {
  const [lat, lng] = text.slice(LOCATION_MARK.length).split("|");
  return { lat: Number(lat), lng: Number(lng) };
}

/** `[call]type|outcome|seconds` → readable call log. */
function parseCallText(text: string) {
  const [type, outcome, seconds] = text.slice(CALL_MARK.length).split("|");
  return {
    video: type === "video",
    outcome: outcome || "",
    duration: Number(seconds || 0),
  };
}

function callDurationLabel(total: number) {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function callMessageLabel(text: string) {
  const { video, outcome, duration } = parseCallText(text);
  const kind = video ? "Video" : "Voice";

  if (outcome === "answered") {
    return `${kind} call · ${callDurationLabel(duration)}`;
  }

  if (outcome === "declined") return `${kind} call declined`;

  return `Missed ${kind.toLowerCase()} call`;
}

const REACTION_OPTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

/** Emojis shown behind the "+" button, so any mood has a choice. */
const MORE_REACTIONS = [
  "😀",
  "😁",
  "😃",
  "😄",
  "😅",
  "😆",
  "😉",
  "😊",
  "😋",
  "😎",
  "😍",
  "😘",
  "🥰",
  "🤗",
  "🤔",
  "😐",
  "🙄",
  "😏",
  "😴",
  "😌",
  "😜",
  "🤩",
  "🥳",
  "😔",
  "😢",
  "😭",
  "😤",
  "😡",
  "😱",
  "😳",
  "🤯",
  "😷",
  "🥺",
  "👌",
  "👏",
  "🙌",
  "🤝",
  "💪",
  "👋",
  "✌️",
  "🧡",
  "💛",
  "💚",
  "💙",
  "💜",
  "🖤",
  "💯",
  "🔥",
  "🎉",
  "✅",
  "❌",
  "⭐",
  "✨",
  "💔",
  "🫶",
  "🤌",
];

/** Quick reactions plus a "+" that opens a bigger emoji picker. */
function ReactionBar({ onPick }: { onPick: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");

  const submitCustom = () => {
    const emoji = custom.trim();
    if (!emoji) return;

    onPick(emoji);
    setCustom("");
  };

  return (
    <div className="msg-react-picker" onClick={(e) => e.stopPropagation()}>
      <div className="msg-react-row">
        {REACTION_OPTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="msg-react-btn"
            title={`React ${emoji}`}
            aria-label={`React ${emoji}`}
            onClick={() => onPick(emoji)}
          >
            {emoji}
          </button>
        ))}

        <button
          type="button"
          className="msg-react-btn msg-react-more"
          title="More emojis"
          aria-label="More emojis"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          +
        </button>
      </div>

      {open && (
        <div className="msg-react-grid">
          <div className="msg-react-grid-scroll">
            {MORE_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className="msg-react-cell"
                title={`React ${emoji}`}
                aria-label={`React ${emoji}`}
                onClick={() => onPick(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>

          <div className="msg-react-custom">
            <input
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                submitCustom();
              }}
              placeholder="Apna emoji type karo…"
              maxLength={16}
              aria-label="Type your emoji"
            />

            <button
              type="button"
              onClick={submitCustom}
              disabled={!custom.trim()}
            >
              Add
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Groups [{userId, emoji}] into [emoji, userIds] pairs for display. */
function groupReactions(list: { userId: string; emoji: string }[]) {
  const groups = new Map<string, string[]>();

  for (const reaction of list) {
    if (!reaction?.emoji) continue;

    const users = groups.get(reaction.emoji) || [];
    users.push(reaction.userId);
    groups.set(reaction.emoji, users);
  }

  return [...groups.entries()];
}

type Msg = {
  _id?: string;
  tempId?: string;
  text: string;
  self: boolean;
  timestamp?: string;

  status?: MsgStatus;

  isDelivered?: boolean;
  isSeen: boolean;
  seenAt?: string | null;
  editedAt?: string | null;

  // ✅ reply UI info
  replyToText?: string | null;
  replyToSelf?: boolean;

  // ✅ DELETE SYSTEM
  isDeletedForEveryone?: boolean;
  deletedFor?: string[];

  // ✅ REACTIONS (one per user per message)
  reactions?: { userId: string; emoji: string }[];
};

export default function Chat() {
  // A corrupted session value must not crash the whole chat page.
  const userData = (() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "{}");
    } catch {
      return {};
    }
  })();

  const CHATS_CACHE_KEY = `nexachat_chats_${userData?.id || "guest"}`;

const getFullDP = (dp: string) => mediaUrl(dp);
  const socketRef = useRef<Socket | null>(null);
  const sharedSocket = useSocket();

  const navigate = useNavigate();

  const [onlineUsers, setOnlineUsers] = useState<any[]>([]);
  // Show the last saved chat list at once, then refresh it from the server.
  const [chatList, setChatList] = useState<ChatItem[]>(() => {
    try {
      const raw = localStorage.getItem(`nexachat_chats_${userData?.id || "guest"}`);
      const cached = raw ? JSON.parse(raw) : [];
      return Array.isArray(cached) ? cached : [];
    } catch {
      return [];
    }
  });
  const UNREAD_KEY = "unread_counts";
  const [selectedUser, setSelectedUser] = useState<SelectedUser | null>(null);

  // Tell the native app which chat is open, so the message notification card
  // is still shown for every other chat (like Instagram/WhatsApp).
  useEffect(() => {
    const id = selectedUser?.userId || "";
    try {
      const native = (window as any).NexaChatNative;
      if (native && typeof native.setActiveChat === "function") {
        native.setActiveChat(id);
      }
    } catch {
      // ignore
    }
    return () => {
      try {
        const native = (window as any).NexaChatNative;
        if (native && typeof native.setActiveChat === "function") {
          native.setActiveChat("");
        }
      } catch {
        // ignore
      }
    };
  }, [selectedUser?.userId]);

  const [message, setMessage] = useState("");
  const [chatMessages, setChatMessages] = useState<Msg[]>([]);
  const [notifications, setNotifications] = useState<
    {
      id: number;
      text: string;
      name?: string;
      avatar?: string;
      userId?: string;
      time?: string;
    }[]
  >([]);

  // ✅ ONLINE / LAST SEEN STATES
  const [lastSeen, setLastSeen] = useState<string | null>(null);

  // ✅ TYPING INDICATOR STATES
  const [typingUserId, setTypingUserId] = useState<string | null>(null);
  const typingTimeoutRef = useRef<any>(null);
  const remoteTypingTimerRef = useRef<number | null>(null);

  // ✅ TEXTAREA AUTO GROW REF
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);

  // ✅ FILE UPLOAD STATES
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // ✅ CHAT LIST FILTER (existing chats only)
  const [chatFilter, setChatFilter] = useState("");
  // ✅ GLOBAL USER SEARCH MODAL (new users)
  const [findOpen, setFindOpen] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const selectedUserRef = useRef<SelectedUser | null>(null);

  // Socket handlers need the current unread counts but must not re-subscribe
  // on every list change, so they read the list from this mirror.
  const chatListRef = useRef<ChatItem[]>([]);
  useEffect(() => {
    chatListRef.current = chatList;
  }, [chatList]);

  // Older-page loading (long chats) and typing throttle.
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const skipScrollRef = useRef(false);
  // Drops a slow message response when the user switched to another chat.
  const loadSeqRef = useRef(0);
  const lastTypingEmitRef = useRef(0);

  // ✅✅✅ force rerender so "Seen X minutes ago" updates realtime
  const [, forceSeenRender] = useState(0);

  /**
   * =============================================
   * ✅ REPLY SYSTEM (Swipe + Desktop Button)
   * =============================================
   */
  const [replyingTo, setReplyingTo] = useState<Msg | null>(null);

  // ✅ message edit state (sender only, within 15 minutes)
  const [editingMsg, setEditingMsg] = useState<Msg | null>(null);
  const editBackupRef = useRef<{
    messageId: string;
    text: string;
    editedAt?: string | null;
  } | null>(null);
  const chatMessagesRef = useRef<Msg[]>([]);

  // ✅ delete menu popup state
  const [deleteMenuMsg, setDeleteMenuMsg] = useState<Msg | null>(null);

  // ✅ confirm modal state
  const [deleteConfirm, setDeleteConfirm] = useState<{
    open: boolean;
    msg: Msg | null;
    // Which action the user picked in the menu, so the modal cannot run
    // the other (more destructive) delete by mistake.
    mode: "me" | "everyone" | null;
  }>({
    open: false,
    msg: null,
    mode: null,
  });

  // ✅ CALL STATE (incoming rings are shown globally by AlertsHost)
  const [activeCall, setActiveCall] = useState<{
    callId: string;
    peerId: string;
    peerName: string;
    peerPic?: string;
    mode: CallMode;
    direction: "outgoing" | "incoming";
    offer?: RTCSessionDescriptionInit | null;
  } | null>(null);

  // ✅ BROWSER NOTIFICATIONS
  const [notifEnabled, setNotifEnabled] = useState(
    () => localStorage.getItem(ALERTS_KEY) === "1"
  );

  const [showContactPicker, setShowContactPicker] = useState(false);
  const [contactSuggestions, setContactSuggestions] = useState<SharedContact[]>(
    []
  );
  // "document" sends the original file (high quality), "media" compresses photos.
  const [selectedFileMode, setSelectedFileMode] = useState<AttachMode>("media");

  // Per-chat settings (mute, wallpaper, block).
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false);
  const [chatMuted, setChatMuted] = useState(false);
  const [chatWallpaper, setChatWallpaper] = useState<string | undefined>();
  const [iBlockedThem, setIBlockedThem] = useState(false);
  const [theyBlockedMe, setTheyBlockedMe] = useState(false);

  const swipeStartXRef = useRef<number | null>(null);
  const swipeLastXRef = useRef<number | null>(null);
  const SWIPE_THRESHOLD = 65;
  const LONG_PRESS_MS = 500;
  const longPressTimerRef = useRef<number | null>(null);

  // Optimistic messages still waiting for the server. If no "messageSent"
  // arrives in time, the bubble changes from "Sending…" to "Not sent".
  const pendingSendTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = pendingSendTimersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);
  const longPressedRef = useRef(false);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  // Hold a message to open its actions; a quick swipe replies instead, so the
  // bubble needs no icon buttons at all.
  const startLongPress = (msg: Msg) => {
    cancelLongPress();
    longPressedRef.current = false;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressedRef.current = true;
      setDeleteMenuMsg(msg);
      // A phone also starts text selection under the finger.
      window.getSelection()?.removeAllRanges();
    }, LONG_PRESS_MS);
  };

  const openDeleteConfirm = (msg: Msg, mode: "me" | "everyone") => {
    setDeleteConfirm({ open: true, msg, mode });
  };

  const closeDeleteConfirm = () => {
    setDeleteConfirm({ open: false, msg: null, mode: null });
  };

  // ✅ 15 minutes rule
  const isDeleteForEveryoneAllowed = (createdAt: string) => {
    const created = new Date(createdAt).getTime();
    const now = Date.now();
    return now - created <= 15 * 60 * 1000;
  };

  const isPlainTextMessage = (text: string) =>
    !text.startsWith(CALL_MARK) &&
    !text.startsWith(CONTACT_MARK) &&
    !text.startsWith(LOCATION_MARK) &&
    !text.startsWith(DOC_MARK) &&
    !text.startsWith("[file-image]") &&
    !text.startsWith("[file-video]") &&
    !text.startsWith("[file-pdf]") &&
    !text.startsWith("[file-audio]") &&
    !text.startsWith("[file]");

  // Only your own text messages, within 15 minutes, can be edited.
  const isEditAllowed = (m: Msg) => {
    if (!m.self || !m._id || !m.timestamp) return false;
    if (String(m._id).startsWith("temp-")) return false;
    if (m.isDeletedForEveryone) return false;
    if (!isPlainTextMessage(m.text)) return false;
    return (
      Date.now() - new Date(m.timestamp).getTime() <= 15 * 60 * 1000
    );
  };

  const startEditing = (msg: Msg) => {
    if (!isEditAllowed(msg)) {
      pushToast("Messages can only be edited within 15 minutes");
      return;
    }

    setEditingMsg(msg);
    setReplyingTo(null);
    setDeleteMenuMsg(null);
    setSelectedFile(null);
    setMessage(msg.text);

    setTimeout(() => {
      textAreaRef.current?.focus();
      autoResizeTextarea();
    }, 50);
  };

  const cancelEditing = () => {
    setEditingMsg(null);
    setMessage("");
    setTimeout(() => resetTextareaHeight(), 0);
  };

  const onMsgTouchStart = (e: React.TouchEvent, msg: Msg) => {
    swipeStartXRef.current = e.touches[0].clientX;
    swipeLastXRef.current = e.touches[0].clientX;
    startLongPress(msg);
  };

  const onMsgTouchMove = (e: React.TouchEvent) => {
    const x = e.touches[0].clientX;
    swipeLastXRef.current = x;

    // A scroll or a swipe is not a hold.
    if (swipeStartXRef.current !== null && Math.abs(x - swipeStartXRef.current) > 12) {
      cancelLongPress();
    }
  };

  const onMsgTouchEnd = (msg: Msg) => {
    cancelLongPress();

    const startX = swipeStartXRef.current;
    const endX = swipeLastXRef.current;

    swipeStartXRef.current = null;
    swipeLastXRef.current = null;

    if (longPressedRef.current) {
      longPressedRef.current = false;
      return;
    }

    if (startX === null || endX === null) return;

    const diff = endX - startX;

    if (diff > SWIPE_THRESHOLD) {
      if (editingMsg) {
        setEditingMsg(null);
        setMessage("");
        resetTextareaHeight();
      }
      setReplyingTo(msg);
      setTimeout(() => textAreaRef.current?.focus(), 50);
    }
  };

  const cancelReply = () => setReplyingTo(null);

  const setReplyFromDesktop = (msg: Msg) => {
    if (editingMsg) {
      setEditingMsg(null);
      setMessage("");
      resetTextareaHeight();
    }
    setReplyingTo(msg);
    setTimeout(() => textAreaRef.current?.focus(), 50);
  };

  const getReplyPreview = (text: string) => {
    if (text.startsWith(CALL_MARK)) return callMessageLabel(text);
    if (text.startsWith(CONTACT_MARK)) return "Contact";
    if (text.startsWith(LOCATION_MARK)) return "Location";
    if (text.startsWith("[file-image]")) return "Photo";
    if (text.startsWith("[file-video]")) return "Video";
    if (text.startsWith("[file-pdf]")) return "Document";
    if (text.startsWith("[file-audio]")) return "Voice note";
    if (text.startsWith(DOC_MARK)) return "Document";
    if (text.startsWith("[file]")) return "File";
    return text.length > 70 ? text.slice(0, 70) + "..." : text;
  };

  useEffect(() => {
    selectedUserRef.current = selectedUser;
  }, [selectedUser]);

  useEffect(() => {
    chatMessagesRef.current = chatMessages;
  }, [chatMessages]);

  useEffect(() => {
    // Loading an older page must not yank the view to the bottom.
    if (skipScrollRef.current) {
      skipScrollRef.current = false;
      return;
    }

    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  // ✅ realtime update every 30 sec
  useEffect(() => {
    const t = setInterval(() => {
      forceSeenRender((x) => x + 1);
    }, 30000);
    return () => clearInterval(t);
  }, []);

  const INPUT_HEIGHT = 38;
  const INPUT_MAX_HEIGHT = 110;

  const autoResizeTextarea = () => {
    const el = textAreaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, INPUT_MAX_HEIGHT) + "px";
  };

  const resetTextareaHeight = () => {
    if (textAreaRef.current) {
      textAreaRef.current.style.height = INPUT_HEIGHT + "px";
    }
  };

  const formatTime = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const formatSeenAgo = (seenISO?: string) => {
    if (!seenISO) return "";
    const now = Date.now();
    const seenTime = new Date(seenISO).getTime();
    let diffSec = Math.floor((now - seenTime) / 1000);
    if (diffSec < 0) diffSec = 0;
    if (diffSec < 60) return "Seen just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60)
      return `Seen ${diffMin} minute${diffMin === 1 ? "" : "s"} ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24)
      return `Seen ${diffHr} hour${diffHr === 1 ? "" : "s"} ago`;
    const diffDay = Math.floor(diffHr / 24);
    return `Seen ${diffDay} day${diffDay === 1 ? "" : "s"} ago`;
  };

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

  const getLastMessageLabel = (text: string) => {
    if (text.startsWith(CALL_MARK)) return callMessageLabel(text);
    if (text.startsWith(CONTACT_MARK)) return "Contact";
    if (text.startsWith(LOCATION_MARK)) return "Location";
    if (text.startsWith("[file-image]")) return "Photo";
    if (text.startsWith("[file-video]")) return "Video";
    if (text.startsWith("[file-pdf]")) return "Document";
    if (text.startsWith("[file-audio]")) return "Voice note";
    if (text.startsWith(DOC_MARK)) return "Document";
    if (text.startsWith("[file]")) return "File";
    return text;
  };

  const bumpChatToTop = (
    otherUserId: string,
    text: string,
    meta?: {
      conversationId?: string;
      name?: string;
      username?: string;
      profilePic?: string;
    }
  ) => {
    if (!otherUserId) return;

    setChatList((prev) => {
      const nowISO = new Date().toISOString();
      const idx = prev.findIndex((c) => c.userId === otherUserId);
      const label = getLastMessageLabel(text);

      if (idx !== -1) {
        const updatedChat: ChatItem = {
          ...prev[idx],
          lastMessage: label,
          lastMessageTime: nowISO,
        };

        // A chat opened from search has no id until the first message.
        if (meta?.conversationId) {
          updatedChat.conversationId = meta.conversationId;
        }

        const newList = [...prev];
        newList.splice(idx, 1);
        return [updatedChat, ...newList];
      }

      // First message with this person: add the chat instead of dropping it.
      const open = selectedUserRef.current;
      const same = open && String(open.userId) === String(otherUserId) ? open : null;

      const created: ChatItem = {
        conversationId: meta?.conversationId || same?.conversationId || "",
        userId: otherUserId,
        name: meta?.name || same?.name || "User",
        username: meta?.username || same?.username || "",
        profilePic: meta?.profilePic || same?.profilePic || "",
        lastMessage: label,
        lastMessageTime: nowISO,
        unreadCount: 0,
        isSeen: true,
      };

      return [created, ...prev];
    });
  };

  const loadChatList = async () => {
    try {
      const res = await api.get(`/api/conversations/${userData.id}`);
      const savedUnread = JSON.parse(localStorage.getItem(UNREAD_KEY) || "{}");
      const chats = (res.data.chats || []).map((chat: any) => ({
  ...chat,
  unreadCount: savedUnread[chat.userId] || 0,
}));

      setChatList(chats);
      try {
        localStorage.setItem(CHATS_CACHE_KEY, JSON.stringify(chats));
      } catch {
        /* cache is best-effort */
      }
    } catch (err) {
      // A network blip must not wipe the visible chat list.
      console.log("Chat list load error:", err);
    }
  };

  // Keep the cache fresh when chats change in realtime.
  useEffect(() => {
    if (!userData?.id) return;
    try {
      localStorage.setItem(CHATS_CACHE_KEY, JSON.stringify(chatList));
    } catch {
      /* cache is best-effort */
    }
  }, [chatList, userData?.id, CHATS_CACHE_KEY]);

  const loadMessages = async (conversationId: string, before?: string) => {
    const seq = before ? loadSeqRef.current : ++loadSeqRef.current;
    try {
      if (before) setLoadingOlder(true);

      const res = await api.get(
        `/api/messages/conversation/${conversationId}`,
        { params: before ? { before, limit: 50 } : { limit: 50 } }
      );

      // The chat changed while this page was loading: ignore the old answer.
      if (!before && seq !== loadSeqRef.current) return;

      const formatted: Msg[] = (res.data.messages || []).map((m: any) => {
        const sender = m.sender?.toString?.() ?? m.sender ?? "";
        const isSelf = sender === userData.id;

        const delivered = m.deliveredAt ? true : false;
        const seen = m.seenAt ? true : false;

        let status: MsgStatus = "sent";
        if (seen) status = "seen";
        else if (delivered) status = "delivered";

        const textToShow = m.isDeletedForEveryone
          ? "🚫 This message was deleted"
          : m.message;

        return {
          _id: m._id,
          text: textToShow,
          self: isSelf,
          timestamp: m.createdAt,
          isDelivered: delivered,
          isSeen: seen,
          seenAt: m.seenAt || null,
          editedAt: m.editedAt || null,
          status,

          replyToText: m.replyText || null,
          replyToSelf: m.replyToSelf || false,

          isDeletedForEveryone: m.isDeletedForEveryone || false,
          deletedFor: m.deletedFor || [],

          reactions: (m.reactions || []).map((reaction: any) => ({
            userId: String(reaction.userId),
            emoji: String(reaction.emoji || ""),
          })),
        };
      });

      const filtered = formatted.filter(
        (m) => !(m.deletedFor || []).includes(userData.id)
      );

      setHasOlderMessages(!!res.data?.hasMore);

      if (before) {
        skipScrollRef.current = true;

        setChatMessages((prev) => {
          const known = new Set(prev.map((m) => String(m._id)));
          const older = filtered.filter((m) => !known.has(String(m._id)));
          return [...older, ...prev];
        });
      } else {
        setChatMessages(filtered);
      }
    } catch (err) {
      console.log("Load messages error:", err);

      // Keep whatever is already on screen when an older page fails.
      if (!before && seq === loadSeqRef.current) setChatMessages([]);
    } finally {
      if (before) setLoadingOlder(false);
    }
  };

  const loadOlderMessages = () => {
    if (!selectedUser?.conversationId || loadingOlder || !hasOlderMessages) {
      return;
    }

    const first = chatMessages[0]?.timestamp;
    if (!first) return;

    void loadMessages(selectedUser.conversationId, first);
  };

  const closeChat = () => {
    const socket = socketRef.current;
    socket?.emit("chatClose", { viewerId: userData.id });

    loadSeqRef.current += 1;
    setSelectedUser(null);
    selectedUserRef.current = null;
    setChatMessages([]);

    setChatFilter("");

    setSelectedFile(null);

    setTypingUserId(null);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (remoteTypingTimerRef.current !== null) {
      window.clearTimeout(remoteTypingTimerRef.current);
      remoteTypingTimerRef.current = null;
    }

    setLastSeen(null);
    setReplyingTo(null);
    setEditingMsg(null);
    setMessage("");
    setDeleteMenuMsg(null);
    closeDeleteConfirm();

    setHasOlderMessages(false);
    setLoadingOlder(false);
    skipScrollRef.current = false;

    resetTextareaHeight();
   
  };

  const handleTyping = () => {
    if (!selectedUser) return;
    const socket = socketRef.current;
    if (!socket) return;

    // The server rate-limits typing events; send at most one per 1.2s.
    const now = Date.now();
    if (now - lastTypingEmitRef.current > 1200) {
      lastTypingEmitRef.current = now;
      socket.emit("typing", {
        fromUserId: userData.id,
        toUserId: selectedUser.userId,
      });
    }

    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

    typingTimeoutRef.current = setTimeout(() => {
      socket.emit("stopTyping", {
        fromUserId: userData.id,
        toUserId: selectedUser.userId,
      });
    }, 1600);
  };

  const forceStopTyping = () => {
    if (!selectedUser) return;
    const socket = socketRef.current;
    if (!socket) return;

    socket.emit("stopTyping", {
      fromUserId: userData.id,
      toUserId: selectedUser.userId,
    });
  };

  useEffect(() => {
    if (!userData?.id) return;

    loadChatList();

    if (!sharedSocket) return;

    socketRef.current = sharedSocket;
    const socket = sharedSocket;
    // Do NOT clear every listener here: AlertsHost shares this socket and its
    // handlers would be removed too, so alerts would stop after opening chat.
    // The cleanup below removes only the handlers this component adds.

    const handleOnlineUsers = (users: any[]) => {
      const unique = Array.from(
        new Map(users.map((u: any) => [u.userId, u])).values()
      );
      setOnlineUsers(unique);
    };

    const handleReceiveMessage = (data: any) => {
      const current = selectedUserRef.current;
      const senderId = data.sender?.toString?.() ?? data.sender ?? "";
      const isCurrentChat = current?.userId === senderId;

      bumpChatToTop(senderId, data.message, {
        conversationId: data.conversationId,
        name: data.senderName,
        profilePic: data.senderProfilePic,
      });

if (!isCurrentChat) {
        // Count first, then write storage. Doing it inside the setChatList
        // updater saved the same count twice when React ran it twice.
        const known = chatListRef.current.find((c) => c.userId === senderId);
        const newCount = (known?.unreadCount || 0) + 1;

        const saved = JSON.parse(localStorage.getItem(UNREAD_KEY) || "{}");
        saved[senderId] = newCount;
        localStorage.setItem(UNREAD_KEY, JSON.stringify(saved));

        setChatList((prev) =>
          prev.map((chat) =>
            chat.userId === senderId ? { ...chat, unreadCount: newCount } : chat
          )
        );

      }

      // Also show the banner during a call (even for the open chat), so a new
      // message is never missed while the call screen covers the app.
      const callVisible = !!document.querySelector(".nx-call-screen");
      if (!isCurrentChat || callVisible) {
        // pushToast removes the card after a few seconds; a raw entry would stay
        // on screen forever.
        const raw = String(data.message || "");
        const preview = raw.startsWith("[file-")
          ? "Sent you an attachment"
          : raw.startsWith("[contact]")
          ? "Shared a contact"
          : raw.startsWith("[location]")
          ? "Shared a location"
          : raw.slice(0, 120);
        pushToast({
          name: data.senderName || "User",
          text: preview,
          avatar: getFullDP(data.senderProfilePic),
          userId: senderId,
        });
      }

      if (isCurrentChat) {
        setChatMessages((prev) => [
          ...prev,
          {
            _id: data._id,
            text: data.message,
            self: false,
            timestamp: data.createdAt,
            isDelivered: true,
            isSeen: data.seenAt ? true : false,
            seenAt: data.seenAt || null,
            status: "delivered",

            replyToText: data.replyText || null,
            replyToSelf: data.replyToSelf || false,
            editedAt: null,
            reactions: [],
          },
        ]);

        socket.emit("markSeen", {
          senderId,
          receiverId: userData.id,
        });
      }

    };

    const handleMessageSent = ({
      tempId,
      messageId,
      createdAt,
      conversationId,
    }: any) => {
      if (tempId) clearSendTimer(String(tempId));

      setChatMessages((prev) =>
        prev.map((m) =>
          m.tempId === tempId
            ? {
                ...m,
                _id: messageId,
                timestamp: createdAt || m.timestamp,
                // Never step back from a status that is already further ahead.
                status:
                  m.status === "delivered" || m.status === "seen"
                    ? m.status
                    : "sent",
              }
            : m
        )
      );

      if (!conversationId) return;

      const current = selectedUserRef.current;

      // A chat started from search learns its conversation id here.
      if (current) {
        setSelectedUser((prev) =>
          prev && String(prev.userId) === String(current.userId) && !prev.conversationId
            ? { ...prev, conversationId }
            : prev
        );
      }

      setChatList((prev) =>
        prev.map((chat) =>
          chat.conversationId === conversationId ||
          (current && String(chat.userId) === String(current.userId))
            ? { ...chat, conversationId }
            : chat
        )
      );
    };

    const handleDelivered = ({ messageId }: any) => {
      if (!messageId) return;

      setChatMessages((prev) =>
        prev.map((m) =>
          String(m._id) === String(messageId) && m.status !== "seen"
            ? { ...m, isDelivered: true, status: "delivered" }
            : m
        )
      );
    };

    // The receiver came online later: messages that were waiting for delivery
    // now show "Delivered" on the sender's screen.
    const handleMessagesDelivered = (data: any) => {
      const ids: string[] = Array.isArray(data?.messageIds)
        ? data.messageIds.map(String)
        : [];
      if (!ids.length) return;

      const set = new Set(ids);

      setChatMessages((prev) =>
        prev.map((m) =>
          set.has(String(m._id)) && m.self && m.status !== "seen"
            ? { ...m, isDelivered: true, status: "delivered" }
            : m
        )
      );
    };

    const handleMessagesSeen = ({ senderId, receiverId, seenAt }: any) => {
      if (senderId !== userData.id) return;

      const current = selectedUserRef.current;
      if (!current || current.userId !== receiverId) return;

      const t = seenAt || new Date().toISOString();

      setChatMessages((prev) =>
        prev.map((m) =>
          m.self ? { ...m, isSeen: true, seenAt: t, status: "seen" } : m
        )
      );

    };

    const handleTypingEvent = ({ fromUserId }: any) => {
      const current = selectedUserRef.current;
      if (!current) return;
      if (String(current.userId) === String(fromUserId)) {
        setTypingUserId(String(fromUserId));

        // The other side may close the app without sending "stopTyping".
        if (remoteTypingTimerRef.current !== null) {
          window.clearTimeout(remoteTypingTimerRef.current);
        }
        remoteTypingTimerRef.current = window.setTimeout(() => {
          remoteTypingTimerRef.current = null;
          setTypingUserId(null);
        }, 3500);
      }
    };

    const handleStopTypingEvent = ({ fromUserId }: any) => {
      if (remoteTypingTimerRef.current !== null) {
        window.clearTimeout(remoteTypingTimerRef.current);
        remoteTypingTimerRef.current = null;
      }
      const current = selectedUserRef.current;
      if (!current) return;
      if (String(current.userId) === String(fromUserId)) {
        setTypingUserId(null);
      }
    };

    const handleMessageDeleted = ({ messageId, deleteForEveryone }: any) => {
      if (!messageId) return;

      if (deleteForEveryone) {
        setChatMessages((prev) =>
          prev.map((m) =>
            String(m._id) === String(messageId)
              ? {
                  ...m,
                  text: "🚫 This message was deleted",
                  isDeletedForEveryone: true,
                }
              : m
          )
        );
      } else {
        setChatMessages((prev) =>
          prev.filter((m) => String(m._id) !== String(messageId))
        );
      }
    };

    const handleMessageEdited = (data: any) => {
      const messageId = String(data?.messageId || "");
      if (!messageId) return;

      const text = typeof data?.text === "string" ? data.text : "";

      // Keep the chat-list preview correct when the latest message changes.
      const currentMsgs = chatMessagesRef.current;
      const last = currentMsgs[currentMsgs.length - 1];
      const current = selectedUserRef.current;

      if (text && last && String(last._id) === messageId && current) {
        setChatList((prev) =>
          prev.map((chat) =>
            String(chat.userId) === String(current.userId)
              ? { ...chat, lastMessage: getLastMessageLabel(text) }
              : chat
          )
        );
      }

      setChatMessages((prev) =>
        prev.map((m) =>
          String(m._id) === messageId
            ? {
                ...m,
                text: text || m.text,
                editedAt: data?.editedAt || new Date().toISOString(),
              }
            : m
        )
      );

      if (editBackupRef.current?.messageId === messageId) {
        editBackupRef.current = null;
      }
    };

    const handleMessageEditError = (data: any) => {
      const messageId = String(data?.messageId || "");
      pushToast(data?.message || "Could not edit this message");

      const backup = editBackupRef.current;
      if (!backup || backup.messageId !== messageId) return;
      editBackupRef.current = null;

      setChatMessages((prev) =>
        prev.map((m) =>
          String(m._id) === messageId
            ? { ...m, text: backup.text, editedAt: backup.editedAt ?? null }
            : m
        )
      );
    };

    const handleMessageReaction = (data: any) => {
      const messageId = String(data?.messageId || "");
      if (!messageId) return;

      const list = Array.isArray(data?.reactions)
        ? data.reactions
            .filter((reaction: any) => reaction && reaction.emoji)
            .map((reaction: any) => ({
              userId: String(reaction.userId || ""),
              emoji: String(reaction.emoji),
            }))
        : [];

      setChatMessages((prev) =>
        prev.map((m) =>
          String(m._id) === messageId ? { ...m, reactions: list } : m
        )
      );
    };

    socket.on("onlineUsers", handleOnlineUsers);
    socket.on("receivePrivateMessage", handleReceiveMessage);
    socket.on("messageReaction", handleMessageReaction);

    socket.on("messageSent", handleMessageSent);
    socket.on("messageDelivered", handleDelivered);
    socket.on("messagesDelivered", handleMessagesDelivered);
    socket.on("messagesSeen", handleMessagesSeen);

    socket.on("typing", handleTypingEvent);
    socket.on("stopTyping", handleStopTypingEvent);

    socket.on("messageDeleted", handleMessageDeleted);
    socket.on("messageEdited", handleMessageEdited);
    socket.on("messageEditError", handleMessageEditError);

    // WhatsApp-style call entries saved by the server.
    const handleCallLogged = (data: any) => {
      const senderId = String(data?.sender ?? "");
      const otherId =
        senderId === String(userData.id)
          ? String(data?.receiver ?? "")
          : senderId;

      bumpChatToTop(otherId, data.message);

      const current = selectedUserRef.current;
      // Chats opened from search have no conversationId yet, so match on the
      // other participant and adopt the id the server just gave us.
      if (!current || String(current.userId) !== String(otherId)) return;

      if (!current.conversationId && data.conversationId) {
        setSelectedUser((prev) =>
          prev && !prev.conversationId
            ? { ...prev, conversationId: data.conversationId }
            : prev
        );
      }

      setChatMessages((prev) => {
        if (data._id && prev.some((m) => m._id === data._id)) return prev;

        return [
          ...prev,
          {
            _id: data._id,
            text: data.message,
            self: senderId === String(userData.id),
            timestamp: data.createdAt,
            isDelivered: true,
            isSeen: true,
            status: "seen",
          },
        ];
      });
    };

    const handleMessageBlocked = (data: any) => {
      pushToast(data?.reason || "Message not delivered");

      if (data?.tempId) {
        clearSendTimer(String(data.tempId));

        setChatMessages((prev) =>
          prev.map((m) =>
            String(m._id) === String(data.tempId)
              ? { ...m, status: "failed" }
              : m
          )
        );
      }
    };

    socket.on("messageBlocked", handleMessageBlocked);
    socket.on("callLogged", handleCallLogged);

    return () => {
      socket.off("onlineUsers", handleOnlineUsers);
      socket.off("receivePrivateMessage", handleReceiveMessage);
      socket.off("messageSent", handleMessageSent);
      socket.off("messageDelivered", handleDelivered);
      socket.off("messagesDelivered", handleMessagesDelivered);
      socket.off("messagesSeen", handleMessagesSeen);
      socket.off("typing", handleTypingEvent);
      socket.off("stopTyping", handleStopTypingEvent);
      socket.off("messageDeleted", handleMessageDeleted);
      socket.off("messageEdited", handleMessageEdited);
      socket.off("messageEditError", handleMessageEditError);
      socket.off("messageReaction", handleMessageReaction);
      socket.off("messageBlocked", handleMessageBlocked);
      socket.off("callLogged", handleCallLogged);
    };

    // Re-subscribing when these callbacks change would drop listeners that
    // arrive between renders, so the first set is kept on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userData?.id, sharedSocket]);

  const selectedIsOnline =
    !!selectedUser &&
    onlineUsers.some((u) => String(u.userId) === String(selectedUser.userId));

  useEffect(() => {
    if (!selectedUser?.userId) return;

    if (selectedIsOnline) {
      setLastSeen(null);
      return;
    }

    api
      .get(`/api/user/status/${selectedUser.userId}`)
      .then((res) => setLastSeen(res.data.lastSeen || null))
      .catch(() => setLastSeen(null));
  }, [selectedUser?.userId, selectedIsOnline]);

  const openChatByUser = async (user: SelectedUser) => {
    const socket = socketRef.current;

    // The chat still opens while the socket is (re)connecting; sends are
    // guarded separately, so nothing is lost silently.
    socket?.emit("chatClose", { viewerId: userData.id });

    // Opening someone from search has no conversationId: look the existing
    // conversation up so the history loads instead of showing an empty chat.
    let conversationId = user.conversationId;

    if (!conversationId) {
      const known = chatList.find((c) => String(c.userId) === String(user.userId));
      if (known?.conversationId) conversationId = known.conversationId;
    }

    if (!conversationId) {
      try {
        const res = await api.get(`/api/conversations/${userData.id}`);
        const chats = (res.data.chats || []) as ChatItem[];
        const match = chats.find(
          (c) => String(c.userId) === String(user.userId)
        );

        if (match) {
          conversationId = match.conversationId;
          setChatList((prev) =>
            prev.some((c) => String(c.userId) === String(user.userId))
              ? prev
              : [{ ...match, unreadCount: 0 }, ...prev]
          );
        }
      } catch {
        /* the chat still opens; the first message will create it */
      }
    }

    setSelectedUser({
      ...user,
      conversationId,
      profilePic: user.profilePic || "",
    });
    // 🔥 RESET UNREAD (UI + LOCAL)
setChatList((prev) =>
  prev.map((chat) =>
    chat.userId === user.userId
      ? { ...chat, unreadCount: 0 }
      : chat
  )
);

// 💾 remove from localStorage
const saved = JSON.parse(localStorage.getItem(UNREAD_KEY) || "{}");
delete saved[user.userId];
localStorage.setItem(UNREAD_KEY, JSON.stringify(saved));

    setTypingUserId(null);
    setLastSeen(null);
    setReplyingTo(null);
    setEditingMsg(null);
    setMessage("");
    setDeleteMenuMsg(null);
    closeDeleteConfirm();

    setHasOlderMessages(false);
    setLoadingOlder(false);
    skipScrollRef.current = false;

    if (conversationId) await loadMessages(conversationId);
    else setChatMessages([]);

    socket?.emit("chatOpen", { viewerId: userData.id, otherId: user.userId });

    socket?.emit("markSeen", {
      senderId: user.userId,
      receiverId: userData.id,
    });

    

    setChatFilter("");
    setSelectedFile(null);

    resetTextareaHeight();
  };

  // Notification / push deep link: /chat?user=<id> opens that conversation.
  const [searchParams, setSearchParams] = useSearchParams();

  // Topbar search icon: /chat?find=1 opens the find-new-users modal.
  useEffect(() => {
    if (!searchParams.get("find")) return;
    setFindOpen(true);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  // Android back button: close the top overlay, or leave the open chat.
  useEffect(() => {
    const onBackRequest = (event: Event) => {
      if (findOpen) {
        event.preventDefault();
        setFindOpen(false);
        return;
      }
      if (deleteMenuMsg) {
        event.preventDefault();
        setDeleteMenuMsg(null);
        return;
      }
      if (deleteConfirm.open) {
        event.preventDefault();
        closeDeleteConfirm();
        return;
      }
      if (showContactPicker) {
        event.preventDefault();
        setShowContactPicker(false);
        return;
      }
      if (chatSettingsOpen) {
        event.preventDefault();
        setChatSettingsOpen(false);
        return;
      }
      if (selectedUser) {
        event.preventDefault();
        closeChat();
      }
    };

    window.addEventListener("nexa:back-request", onBackRequest);
    return () => window.removeEventListener("nexa:back-request", onBackRequest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    findOpen,
    deleteMenuMsg,
    deleteConfirm.open,
    showContactPicker,
    chatSettingsOpen,
    selectedUser,
  ]);

  useEffect(() => {
    const targetId = searchParams.get("user");
    if (!targetId || !userData?.id) return;

    let cancelled = false;

    const open = async () => {
      const existing = chatList.find((c) => c.userId === targetId);

      if (existing) {
        await openChatByUser({
          conversationId: existing.conversationId,
          userId: existing.userId,
          name: existing.name || existing.username || "User",
          username: existing.username,
          profilePic: existing.profilePic || "",
        });
      } else {
        try {
          const res = await api.get(`/api/user/${targetId}`);
          if (cancelled) return;

          await openChatByUser({
            userId: targetId,
            name: res.data.user.name,
            username: res.data.user.username,
            profilePic: res.data.user.profilePic || "",
          });
        } catch {
          /* the user may no longer exist */
        }
      }

      if (!cancelled) setSearchParams({}, { replace: true });
    };

    void open();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, chatList.length]);

  // Load this contact's per-chat settings whenever the chat changes.
  useEffect(() => {
    const otherId = selectedUser?.userId;

    if (!otherId) {
      setChatMuted(false);
      setChatWallpaper(undefined);
      setIBlockedThem(false);
      setTheyBlockedMe(false);
      return;
    }

    const prefs = getChatPrefs(otherId);
    setChatMuted(!!prefs.muted);
    setChatWallpaper(prefs.wallpaper);
    setIBlockedThem(false);
    setTheyBlockedMe(false);

    api
      .get(`/api/user/${otherId}`)
      .then((res) => {
        setIBlockedThem(!!res.data?.user?.isBlockedByMe);
        setTheyBlockedMe(!!res.data?.user?.hasBlockedMe);
      })
      .catch(() => {
        /* block state is best-effort */
      });
  }, [selectedUser?.userId]);

  const uploadFile = async (file: File): Promise<string | null> => {
    try {
      setUploading(true);
      const formData = new FormData();
      formData.append("file", file);

      const res = await api.post("/api/upload", formData);

      return res.data?.file?.url || null;
    } catch (err) {
      console.log("Upload failed:", err);
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message;
      pushToast(message || "Upload failed — check your connection and try again");
      return null;
    } finally {
      setUploading(false);
    }
  };

  const getFileTag = (file: File) => {
    if (file.type.startsWith("image/")) return "[file-image]";
    if (file.type.startsWith("video/")) return "[file-video]";
    if (file.type === "application/pdf") return "[file-pdf]";
    if (file.type.startsWith("audio/")) return "[file-audio]";
    return "[file]";
  };

  const clearSendTimer = (tempId: string) => {
    const timer = pendingSendTimersRef.current.get(tempId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pendingSendTimersRef.current.delete(tempId);
    }
  };

  /** Marks a message "Not sent" when the server never confirms it. */
  const watchSend = (tempId: string) => {
    clearSendTimer(tempId);
    pendingSendTimersRef.current.set(
      tempId,
      window.setTimeout(() => {
        pendingSendTimersRef.current.delete(tempId);
        setChatMessages((prev) =>
          prev.map((m) =>
            m.tempId === tempId && m.status === "sending"
              ? { ...m, status: "failed" }
              : m
          )
        );
      }, 15000)
    );
  };

  /** Sends a reply typed in the message banner (works for any sender). */
  const sendBannerReply = (receiverId: string, text: string): boolean => {
    const body = text.trim();
    if (!body) return false;

    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      pushToast("Not connected — try again in a moment");
      return false;
    }

    const tempId = `temp-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    socket.emit("privateMessage", {
      senderId: userData.id,
      receiverId,
      message: body,
      tempId,
      replyToId: null,
      replyText: null,
      replyToSelf: false,
    });

    bumpChatToTop(receiverId, body);
    watchSend(tempId);

    if (selectedUserRef.current?.userId === receiverId) {
      setChatMessages((prev) => [
        ...prev,
        {
          tempId,
          _id: tempId,
          text: body,
          self: true,
          isSeen: false,
          isDelivered: false,
          seenAt: null,
          timestamp: new Date().toISOString(),
          status: "sending",
          replyToText: null,
          replyToSelf: false,
        },
      ]);
    }

    return true;
  };

  const sendMessage = async () => {
    const socket = socketRef.current;
    if (!selectedUser) return;

    if (!socket || !socket.connected) {
      pushToast("Not connected — try again in a moment");
      return;
    }

    forceStopTyping();

    // Editing an existing message instead of sending a new one.
    if (editingMsg) {
      const messageId = String(editingMsg._id || "");
      const text = message.trim();

      if (!messageId) return;
      if (!text) {
        pushToast("Message cannot be empty");
        return;
      }

      editBackupRef.current = {
        messageId,
        text: editingMsg.text,
        editedAt: editingMsg.editedAt ?? null,
      };

      socket.emit("editMessage", { messageId, message: text });

      setChatMessages((prev) =>
        prev.map((m) =>
          String(m._id) === messageId
            ? { ...m, text, editedAt: new Date().toISOString() }
            : m
        )
      );

      setEditingMsg(null);
      setMessage("");
      setTimeout(() => resetTextareaHeight(), 0);
      return;
    }

    const tempId = `temp-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    if (selectedFile) {
      const asDocument = selectedFileMode === "document";

      // WhatsApp style: normal quality for photos, original file for documents.
      let outgoing = selectedFile;
      if (!asDocument) {
        try {
          outgoing = await compressImageFile(selectedFile, isPaid());
        } catch {
          outgoing = selectedFile;
        }
      }

      const fileUrl = await uploadFile(outgoing);
      if (!fileUrl) return;

      const fileMsg = asDocument
        ? buildDocumentText(selectedFile, fileUrl)
        : `${getFileTag(outgoing)}${fileUrl}`;

      socket.emit("privateMessage", {
        senderId: userData.id,
        receiverId: selectedUser.userId,
        message: fileMsg,
        tempId,
        replyToId: replyingTo?._id || null,
        replyText: replyingTo?.text || null,
        replyToSelf: replyingTo?.self || false,
      });

      bumpChatToTop(selectedUser.userId, fileMsg);
      watchSend(tempId);

      setChatMessages((prev) => [
        ...prev,
        {
          tempId,
          _id: tempId,
          text: fileMsg,
          self: true,
          isSeen: false,
          isDelivered: false,
          seenAt: null,
          timestamp: new Date().toISOString(),
          status: "sending",

          replyToText: replyingTo?.text || null,
          replyToSelf: replyingTo?.self || false,
        },
      ]);

      setSelectedFile(null);
      setSelectedFileMode("media");
      setReplyingTo(null);

      return;
    }

    if (!message.trim()) return;

    socket.emit("privateMessage", {
      senderId: userData.id,
      receiverId: selectedUser.userId,
      message,
      tempId,
      replyToId: replyingTo?._id || null,
      replyText: replyingTo?.text || null,
      replyToSelf: replyingTo?.self || false,
    });

    bumpChatToTop(selectedUser.userId, message);
    watchSend(tempId);

    setChatMessages((prev) => [
      ...prev,
      {
        tempId,
        _id: tempId,
        text: message,
        self: true,
        isSeen: false,
        isDelivered: false,
        seenAt: null,
        timestamp: new Date().toISOString(),
        status: "sending",

        replyToText: replyingTo?.text || null,
        replyToSelf: replyingTo?.self || false,
      },
    ]);

    setMessage("");
    setReplyingTo(null);

    setTimeout(() => resetTextareaHeight(), 0);
  };

  /** Sends a card message (contact / location) through the same socket flow. */
  const sendMarker = (text: string) => {
    if (!selectedUser) return;

    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      pushToast("Not connected — try again in a moment");
      return;
    }

    const tempId = `temp-${Date.now()}-${Math.random()
      .toString(16)
      .slice(2)}`;

    socket.emit("privateMessage", {
      senderId: userData.id,
      receiverId: selectedUser.userId,
      message: text,
      tempId,
      replyToId: replyingTo?._id || null,
      replyText: replyingTo?.text || null,
      replyToSelf: replyingTo?.self || false,
    });

    bumpChatToTop(selectedUser.userId, text);
    watchSend(tempId);

    setChatMessages((prev) => [
      ...prev,
      {
        tempId,
        _id: tempId,
        text,
        self: true,
        isSeen: false,
        isDelivered: false,
        seenAt: null,
        timestamp: new Date().toISOString(),
        status: "sending",

        replyToText: replyingTo?.text || null,
        replyToSelf: replyingTo?.self || false,
      },
    ]);

    setReplyingTo(null);
  };

  const shareLocation = () => {
    if (!selectedUser) return;

    if (!("geolocation" in navigator)) {
      pushToast("This browser cannot share location");
      return;
    }

    pushToast("Getting your location…");

    navigator.geolocation.getCurrentPosition(
      (position) =>
        sendMarker(
          buildLocationText(
            position.coords.latitude,
            position.coords.longitude
          )
        ),
      () => pushToast("Location permission denied"),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  };

  const shareContact = (contact: SharedContact) => {
    sendMarker(buildContactText(contact));
    setShowContactPicker(false);
  };

  // ---- Per-chat settings actions ----
  const toggleChatMute = (value: boolean) => {
    if (!selectedUser) return;
    const next = setChatPrefs(selectedUser.userId, { muted: value });
    setChatMuted(!!next.muted);
  };

  const pickChatWallpaper = async (file: File) => {
    if (!selectedUser) return;

    if (!file.type.startsWith("image/")) {
      pushToast("Please choose an image");
      return;
    }

    if (!isPaid()) {
      pushToast("Custom wallpaper is a Pro feature");
      return;
    }

    try {
      const dataUrl = await fileToWallpaper(file);
      const next = setChatPrefs(selectedUser.userId, { wallpaper: dataUrl });
      setChatWallpaper(next.wallpaper);
      pushToast("Chat wallpaper updated");
    } catch {
      pushToast("Could not use this photo");
    }
  };

  const resetChatWallpaper = () => {
    if (!selectedUser) return;
    setChatPrefs(selectedUser.userId, { wallpaper: undefined });
    setChatWallpaper(undefined);
  };

  const clearThisChat = async () => {
    if (!selectedUser) return;

    try {
      await api.post(`/api/messages/clear/${selectedUser.userId}`);
      setChatMessages([]);
      setChatList((prev) =>
        prev.map((chat) =>
          chat.userId === selectedUser.userId
            ? { ...chat, lastMessage: "" }
            : chat
        )
      );
      pushToast("Chat cleared");
    } catch {
      pushToast("Could not clear this chat");
    }
  };

  const toggleBlockContact = async (blocked: boolean) => {
    if (!selectedUser) return;

    try {
      await api.post(`/api/user/block/${selectedUser.userId}`, { blocked });
      setIBlockedThem(blocked);
      pushToast(blocked ? "Contact blocked" : "Contact unblocked");
    } catch {
      pushToast("Could not update block status");
    }
  };

  /** Opens the picker with "Your chats" so a contact can be sent in one tap. */
  const openContactPicker = async () => {
    setShowContactPicker(true);

    try {
      const res = await api.get(`/api/conversations/${userData.id}`);
      const chats = Array.isArray(res.data?.chats) ? res.data.chats : [];

      setContactSuggestions(
        chats.map((chat: any) => ({
          userId: String(chat.userId),
          name: chat.name || chat.username || "User",
          username: chat.username || "",
          profilePic: chat.profilePic || "",
        }))
      );
    } catch {
      /* suggestions are a convenience only */
    }
  };

  const deleteForMe = (msg: Msg) => {
    if (!msg._id || !selectedUser) return;

    const id = String(msg._id);

    // A message that never reached the server only exists on this screen.
    if (!id.startsWith("temp-")) {
      socketRef.current?.emit("deleteMessage", {
        messageId: id,
        userId: userData.id,
        otherUserId: selectedUser.userId,
        deleteForEveryone: false,
      });
    }

    setChatMessages((prev) =>
      prev.filter((m) => String(m._id) !== id)
    );
  };

  const deleteForEveryone = (msg: Msg) => {
    if (!msg._id || !selectedUser) return;

    socketRef.current?.emit("deleteMessage", {
      messageId: msg._id,
      userId: userData.id,
      otherUserId: selectedUser.userId,
      deleteForEveryone: true,
    });

    setChatMessages((prev) =>
      prev.map((m) =>
        String(m._id) === String(msg._id)
          ? {
              ...m,
              text: "🚫 This message was deleted",
              isDeletedForEveryone: true,
            }
          : m
      )
    );
  };

  /** One reaction per user: the server swaps or removes the old one. */
  const sendReaction = (msg: Msg, emoji: string) => {
    const id = String(msg._id || "");

    if (!id || id.startsWith("temp-")) {
      pushToast("Wait for the message to send");
      return;
    }

    socketRef.current?.emit("reactMessage", { messageId: id, emoji });
  };

  const renderMessage = (m: Msg) => {
    if (m.text.startsWith(CALL_MARK)) {
      const { video, outcome } = parseCallText(m.text);
      const missed = outcome !== "answered";

      return (
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              width: 28,
              height: 28,
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: missed ? "rgba(255,59,48,0.18)" : "rgba(37,211,102,0.18)",
              fontSize: 14,
              flexShrink: 0,
            }}
          >
            <Icon name={outcome === "answered" ? (video ? "video" : "phone") : "ban"} size={15} />
          </span>

          <span
            style={{
              fontSize: 13,
              fontWeight: 500,
              color: missed ? "#ff8a80" : "#e9edef",
            }}
          >
            {callMessageLabel(m.text)}
          </span>
        </div>
      );
    }

    if (m.text.startsWith("[file-image]")) {
      const url = m.text.replace("[file-image]", "");
      return (
        <div className="media-msg">
          <img
            src={mediaUrl(url)}
            alt="img"
            style={{
              maxWidth: 230,
              borderRadius: 10,
              cursor: "pointer",
              display: "block",
            }}
            onClick={() => openPhotoViewer(mediaUrl(url), "Photo")}
          />

          <button
            type="button"
            className="media-dl"
            title="Download photo"
            aria-label="Download photo"
            onClick={(e) => {
              e.stopPropagation();
              void downloadMediaFile(url, "photo.jpg");
            }}
          >
            <Icon name="download" size={15} />
          </button>
        </div>
      );
    }

    if (m.text.startsWith("[file-video]")) {
      const url = m.text.replace("[file-video]", "");
      return (
        <div className="media-msg">
          <video
            src={mediaUrl(url)}
            controls
            style={{ maxWidth: 260, borderRadius: 10, display: "block" }}
          />

          <button
            type="button"
            className="media-dl"
            title="Download video"
            aria-label="Download video"
            onClick={(e) => {
              e.stopPropagation();
              void downloadMediaFile(url, "video.mp4");
            }}
          >
            <Icon name="download" size={15} />
          </button>
        </div>
      );
    }

    if (m.text.startsWith(DOC_MARK)) {
      const doc = parseDocument(m.text);

      return (
        <a
          className="doc-card"
          href={doc.url}
          target="_blank"
          rel="noreferrer"
        >
                      <span className="doc-card-icon">
              <Icon name="doc" size={18} />
            </span>

          <span className="doc-card-info">
            <span className="doc-card-name">{doc.name}</span>
            <span className="doc-card-hint">Original quality · Tap to open</span>
          </span>

          <span className="doc-card-dl">
            <Icon name="download" size={16} />
          </span>
        </a>
      );
    }

    if (m.text.startsWith("[file-pdf]")) {
      const url = m.text.replace("[file-pdf]", "");
      return (
        <a className="inline-file-link" href={url} target="_blank" rel="noreferrer">
          <Icon name="doc" size={15} />
          Open document
        </a>
      );
    }

    if (m.text.startsWith("[file-audio]")) {
      const url = m.text.replace("[file-audio]", "");
      return <VoiceMessageBubble url={url} self={m.self} />;
    }

    if (m.text.startsWith("[file]")) {
      const url = m.text.replace("[file]", "");
      return (
        <a className="inline-file-link" href={url} target="_blank" rel="noreferrer">
          <Icon name="download" size={15} />
          Download file
        </a>
      );
    }

    if (m.text.startsWith(CONTACT_MARK)) {
      const contact = parseContact(m.text);
      const pic = mediaUrl(contact.profilePic);

      return (
        <div className="contact-card">
          <div className="contact-card-avatar">
            {pic ? <img src={pic} alt="" /> : <Icon name="user" size={18} />}
          </div>

          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="contact-card-name">
              {contact.name || "Contact"}
            </div>
            <div className="contact-card-username">@{contact.username}</div>
          </div>

          <button
            type="button"
            className="contact-card-btn"
            onClick={() => navigate(`/chat?user=${contact.userId}`)}
          >
            Message
          </button>
        </div>
      );
    }

    if (m.text.startsWith(LOCATION_MARK)) {
      const { lat, lng } = parseLocation(m.text);
      const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;

      return (
        <div className="location-card">
          <div className="location-card-head">
            <span className="location-pin">
              <Icon name="pin" size={18} />
            </span>
            <div>
              <div className="location-card-title">Location</div>
              <div className="location-card-coords">
                {lat.toFixed(5)}, {lng.toFixed(5)}
              </div>
            </div>
          </div>

          <a
            className="location-card-btn"
            href={mapsUrl}
            target="_blank"
            rel="noreferrer"
          >
            Open in Maps
          </a>
        </div>
      );
    }

    return <div>{m.text}</div>;
  };

  const getStatusLabel = (m: Msg) => {
    if (!m.self) return "";
    if (m.status === "sending") return "Sending…";
    if (m.status === "sent") return "Sent";
    if (m.status === "delivered") return "Delivered";
    if (m.status === "failed") return "Not sent";
    if (m.status === "seen") return "";
    return "";
  };

  const toastTimersRef = useRef<Map<number, number>>(new Map());

  const dismissToast = (id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  const holdToast = (id: number, hold: boolean) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    if (!hold) {
      const next = window.setTimeout(() => dismissToast(id), 6000);
      toastTimersRef.current.set(id, next);
    }
  };

  const pushToast = (
    input: string | { name?: string; text: string; avatar?: string; userId?: string }
  ) => {
    const id = Date.now() + Math.random();
    const time = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    const data = typeof input === "string" ? { text: input } : input;
    setNotifications((prev) => [...prev, { id, time, ...data }]);
    const timer = window.setTimeout(() => dismissToast(id), 6000);
    toastTimersRef.current.set(id, timer);
  };

  const toggleNotifications = async () => {
    if (notifEnabled) {
      await disablePush();
      setNotifEnabled(false);
      saveSettings({ messageTone: false });
      pushToast("Alerts turned off");
      return;
    }

    const result = await enablePush();
    if (!result.ok) {
      pushToast(result.message);
      return;
    }

    setNotifEnabled(true);
    localStorage.setItem(ALERTS_KEY, "1");
    saveSettings({ messageTone: true });
    pushToast(result.message);
  };

  const startCall = (callMode: CallMode) => {
    if (!selectedUser) return;

    // Without a live socket the ring can never reach the other user.
    if (!socketRef.current?.connected) {
      pushToast("Server se connection nahi hai — thoda wait karke try karo");
      return;
    }

    // Offline users can still be called: the FCM push rings their phone even
    // when the app is closed. With no data the caller stays on "Calling…".
    const callId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `call-${Date.now()}-${Math.random().toString(16).slice(2)}`;

    setActiveCall({
      callId,
      peerId: selectedUser.userId,
      peerName: selectedUser.name,
      peerPic: selectedUser.profilePic,
      mode: callMode,
      direction: "outgoing",
    });
  };

  const filterQuery = chatFilter.trim().toLowerCase();
  const filteredChats = filterQuery
    ? chatList.filter((chat) =>
        `${chat.name || ""} ${chat.username || ""}`
          .toLowerCase()
          .includes(filterQuery)
      )
    : chatList;

  return (
    <>
      {/* In-app alerts */}
      <div className="nx-notice-stack">
        {notifications.map((n) =>
          n.name ? (
            <NotificationBanner
              key={n.id}
              name={n.name}
              text={n.text}
              avatar={n.avatar}
              time={n.time || ""}
              onClick={() => {
                dismissToast(n.id);
                if (n.userId) navigate(`/chat?user=${n.userId}`);
              }}
              onReply={
                n.userId
                  ? (text) => sendBannerReply(n.userId as string, text)
                  : undefined
              }
              onHold={(hold) => holdToast(n.id, hold)}
              onClose={() => dismissToast(n.id)}
            />
          ) : (
            <div key={n.id} className="nx-status-toast">
              {n.text}
            </div>
          )
        )}
      </div>
      {/* ✅✅✅ NAVBAR ADDED (only change) */}
     <Navbar
  onLogout={() => {
    socketRef.current?.disconnect();
    socketRef.current = null;

    // ✅ logout = clear session + this account's local data
    logoutAndRedirect();
  }}
/>
      {findOpen && (
        <UserSearchModal
          onClose={() => setFindOpen(false)}
          onPick={(picked) => {
            setFindOpen(false);
            void openChatByUser(picked);
          }}
        />
      )}
      <div
        className={`chat-layout${selectedUser ? " chat-open" : ""}`}
        onClick={() => setDeleteMenuMsg(null)}
      >
        {/* LEFT */}
        <div className="chat-list">
          <div className="side-head">
            <h3 className="side-title">Chats</h3>

            <button
              type="button"
              onClick={toggleNotifications}
              className="bell"
              data-on={notifEnabled}
              title={
                notifEnabled
                  ? "Turn off alerts"
                  : "Turn on alerts"
              }
            >
              <Icon name={notifEnabled ? "bell" : "bellOff"} size={14} />
              {notifEnabled ? "On" : "Off"}
            </button>
          </div>

          {/* SEARCH CHATS (existing chat list only) */}
          <div className="search-row">
            <input
              className="search-input"
              value={chatFilter}
              onChange={(e) => setChatFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setChatFilter("");
              }}
              placeholder="Search chats…"
              autoComplete="off"
            />

            {chatFilter && (
              <button
                type="button"
                className="btn-search"
                onClick={() => setChatFilter("")}
                aria-label="Clear search"
              >
                Clear
              </button>
            )}
          </div>

          <div className="chat-list-scroll">
            {chatList.length === 0 && (
              <p style={{ color: "var(--text-muted)" }}>No chats yet...</p>
            )}

            {chatList.length > 0 && filteredChats.length === 0 && (
              <p style={{ color: "var(--text-muted)" }}>No matching chats</p>
            )}

            {filteredChats.map((chat) => {
              const isOnline = onlineUsers.some((u) => u.userId === chat.userId);

              return (
                <div
                  key={chat.conversationId || chat.userId}
                  onClick={() =>
                    openChatByUser({
                      conversationId: chat.conversationId,
                      userId: chat.userId,
                      name: chat.name || chat.username || "User",
                      username: chat.username,
                      profilePic: chat.profilePic || "",
                      accountType: chat.accountType,
                      activePlan: chat.activePlan,
                      businessActive: chat.businessActive,
                    })
                  }
                  className="chat-item"
                  data-active={selectedUser?.userId === chat.userId}
                >
                  <div className="chat-item-top">
                    {/* ✅✅✅ PROFILE CLICK ADDED HERE */}
                    <div className="chat-item-main">
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          if (chat.profilePic) {
                            openPhotoViewer(
                              mediaUrl(chat.profilePic),
                              chat.name || chat.username || "User"
                            );
                          } else {
                            navigate(`/user/${chat.userId}`);
                          }
                        }}
                        title={chat.profilePic ? "View photo" : "View Profile"}
                        className="chat-avatar"
                      >
                        {chat.profilePic ? (
                          <img
  src={mediaUrl(chat.profilePic)}
  alt="dp"
  style={{
    width: "100%",
    height: "100%",
    objectFit: "cover",
  }}
/>
                        ) : (
                          <Icon name="user" size={16} />
                        )}
                      </div>

                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/user/${chat.userId}`);
                        }}
                        title="View Profile"
                        className="chat-name"
                      >
                        {chat.name || chat.username || "User"}
                        {chat.accountType === "business" && chat.businessActive ? (
                          <span className="business-badge">Business</span>
                        ) : chat.activePlan === "pro" ? (
                          <span className="business-badge">Pro</span>
                        ) : null}
                        {isOnline && <span className="online-dot" />}
                      </div>
                    </div>

                    <div className="chat-time">
                      {formatTime(chat.lastMessageTime)}
                    </div>
                  </div>

                  <div className="chat-preview">
                    <div className="chat-preview-text">
                      {chat.lastMessage
                        ? getLastMessageLabel(chat.lastMessage)
                        : "No messages yet"}
                    </div>

                    {!!chat.unreadCount && chat.unreadCount > 0 && (
                                            <span className="unread-badge">
                        {chat.unreadCount}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT */}
        <div className="chat-panel">
          {!selectedUser && (
            <div className="chat-empty">
              <Icon name="chat" size={26} />
              <h2>Select a chat</h2>
              <p>Pick a conversation from the list to start messaging.</p>
            </div>
          )}

          {selectedUser && (
            <>
              {/* Header */}
              <div className="chat-header">
                <button
                  type="button"
                  onClick={closeChat}
                  className="chat-head-btn"
                  title="Back to chats"
                  aria-label="Back to chats"
                >
                  <Icon name="back" />
                </button>

                {/* ✅✅✅ DP ADDED IN HEADER (ONLY CHANGE) */}
                <div
                  onClick={() => {
                    if (selectedUser.profilePic) {
                      openPhotoViewer(
                        mediaUrl(selectedUser.profilePic),
                        selectedUser.name
                      );
                    } else {
                      navigate(`/user/${selectedUser.userId}`);
                    }
                  }}
                  title={
                    selectedUser.profilePic ? "View photo" : "View Profile"
                  }
                  className="chat-avatar"
                >
                 {selectedUser.profilePic ? (
  <img
    src={mediaUrl(selectedUser.profilePic)}
                      alt="dp"
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                      }}
                    />
                  ) : (
                    <Icon name="user" size={18} />
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                  <h2
                    className="chat-head-name"
                    title="View Profile"
                    onClick={() => navigate(`/user/${selectedUser.userId}`)}
                  >
                    {selectedUser.name}
                    {selectedUser.accountType === "business" && selectedUser.businessActive ? (
                      <span className="business-badge business-badge--header">
                        Business
                      </span>
                    ) : selectedUser.activePlan === "pro" ? (
                      <span className="business-badge business-badge--header">
                        Pro
                      </span>
                    ) : null}
                  </h2>

                  {typingUserId === selectedUser.userId ? (
                    <span className="chat-head-status" data-typing="true">
                      typing…
                    </span>
                  ) : (
                    <span className="chat-head-status">
                      {selectedIsOnline
                        ? "Online"
                        : lastSeen
                        ? `Active ${formatLastSeen(lastSeen)}`
                        : ""}
                    </span>
                  )}
                </div>

                <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => startCall("audio")}
                    title="Audio call"
                    aria-label="Audio call"
                    className="chat-head-btn"
                  >
                    <Icon name="phone" />
                  </button>

                  <button
                    type="button"
                    onClick={() => startCall("video")}
                    title="Video call"
                    aria-label="Video call"
                    className="chat-head-btn"
                  >
                    <Icon name="video" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setChatSettingsOpen(true)}
                    title="Chat settings"
                    aria-label="Chat settings"
                    className="chat-head-btn"
                  >
                    <Icon name="more" />
                  </button>
                </div>
              </div>

              {iBlockedThem && (
                <div className="blocked-banner">
                  <span>
                    You blocked this contact. Unblock to send messages or call.
                  </span>

                  <button
                    type="button"
                    className="sheet-btn"
                    onClick={() => void toggleBlockContact(false)}
                  >
                    Unblock
                  </button>
                </div>
              )}

              {/* Messages */}
              <div
                className="chat-messages"
                style={
                  chatWallpaper
                    ? {
                        backgroundImage: `url(${chatWallpaper})`,
                        backgroundSize: "cover",
                        backgroundPosition: "center",
                      }
                    : undefined
                }
              >
                {hasOlderMessages && (
                  <button
                    type="button"
                    className="load-older"
                    onClick={loadOlderMessages}
                    disabled={loadingOlder}
                  >
                    {loadingOlder ? "Loading…" : "Load earlier messages"}
                  </button>
                )}

                {chatMessages.map((m, i) => {
                  const isLast = i === chatMessages.length - 1;

                  // WhatsApp style: a small pill on the bubble's bottom border.
                  const reactionGroups = m.isDeletedForEveryone
                    ? []
                    : groupReactions(m.reactions || []);
                  const shownReactions = reactionGroups.slice(0, 3);
                  const extraReactions =
                    reactionGroups.length - shownReactions.length;

                  return (
                    <div
                      key={m._id || i}
                      onTouchStart={(e) => onMsgTouchStart(e, m)}
                      onTouchMove={onMsgTouchMove}
                      onTouchEnd={() => onMsgTouchEnd(m)}
                      onMouseDown={() => startLongPress(m)}
                      onMouseUp={cancelLongPress}
                      onMouseLeave={cancelLongPress}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setDeleteMenuMsg(m);
                      }}
                     className={`msg${m.self ? " msg-self" : ""}${
                       shownReactions.length ? " has-reactions" : ""
                     }`}
                     style={{ alignSelf: m.self ? "flex-end" : "flex-start", maxWidth: "75%" }}
                    >
                      {/* ✅ Reply bubble shown inside message */}
                      {m.replyToText && (
                        <div className="msg-quote">
                          <div className="msg-quote-name">
                            {m.replyToSelf ? "You" : selectedUser?.name}
                          </div>
                          <div className="msg-quote-text">
                            {getReplyPreview(m.replyToText)}
                          </div>
                        </div>
                      )}

                      {renderMessage(m)}

                      {/* ✅ Reactions sit on the bubble's bottom border */}
                      {shownReactions.length > 0 && (
                        <div className="msg-reactions">
                          {shownReactions.map(([emoji, users]) => (
                            <button
                              key={emoji}
                              type="button"
                              className={`msg-reaction${
                                users.includes(String(userData.id))
                                  ? " mine"
                                  : ""
                              }`}
                              title={
                                users.includes(String(userData.id))
                                  ? "Remove your reaction"
                                  : "React"
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                sendReaction(m, emoji);
                              }}
                            >
                              {emoji}
                              {users.length > 1 && (
                                <span className="msg-reaction-count">
                                  {users.length}
                                </span>
                              )}
                            </button>
                          ))}

                          {extraReactions > 0 && (
                            <span className="msg-reaction-count">
                              +{extraReactions}
                            </span>
                          )}
                        </div>
                      )}

                      {/* ✅ Delete menu popup */}
                      {deleteMenuMsg?._id === m._id && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            position: "absolute",
                            top: 22,
                            right: 5,
                            background: "var(--bg-card)",
                            border: "1px solid var(--border)",
                            borderRadius: 10,
                            padding: 8,
                            boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
                            zIndex: 50,
                            minWidth: 180,
                          }}
                        >
                          <ReactionBar
                            onPick={(emoji) => {
                              sendReaction(m, emoji);
                              setDeleteMenuMsg(null);
                            }}
                          />

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setReplyFromDesktop(m);
                              setDeleteMenuMsg(null);
                            }}
                            style={{
                              width: "100%",
                              textAlign: "left",
                              border: "none",
                              background: "transparent",
                              padding: "6px 8px",
                              cursor: "pointer",
                            }}
                          >
                            Reply
                          </button>

                          {isEditAllowed(m) && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                startEditing(m);
                              }}
                              style={{
                                width: "100%",
                                textAlign: "left",
                                border: "none",
                                background: "transparent",
                                padding: "6px 8px",
                                cursor: "pointer",
                              }}
                            >
                              Edit
                            </button>
                          )}

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              openDeleteConfirm(m, "me");
                              setDeleteMenuMsg(null);
                            }}
                            style={{
                              width: "100%",
                              textAlign: "left",
                              border: "none",
                              background: "transparent",
                              padding: "6px 8px",
                              cursor: "pointer",
                            }}
                          >
                            Delete for me
                          </button>

                          {m.self &&
                            m.timestamp &&
                            isDeleteForEveryoneAllowed(m.timestamp) && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDeleteConfirm(m, "everyone");
                                  setDeleteMenuMsg(null);
                                }}
                                style={{
                                  width: "100%",
                                  textAlign: "left",
                                  border: "none",
                                  background: "transparent",
                                  padding: "6px 8px",
                                  cursor: "pointer",
                                  color: "red",
                                }}
                              >
                                Delete for everyone
                              </button>
                            )}

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteMenuMsg(null);
                            }}
                            style={{
                              width: "100%",
                              textAlign: "left",
                              border: "none",
                              background: "transparent",
                              padding: "6px 8px",
                              cursor: "pointer",
                              color: "var(--text-muted)",
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      <div
                        style={{
                          fontSize: 10,
                          marginTop: 3,
                          color: "var(--text-muted)",
                          display: "flex",
                          justifyContent: "flex-end",
                          gap: 6,
                        }}
                      >
                        {m.editedAt && !m.isDeletedForEveryone && (
                          <span style={{ fontStyle: "italic" }}>edited</span>
                        )}

                        <span>{formatTime(m.timestamp)}</span>

                        {m.self && !m.isSeen && (
                          <span style={{ fontSize: 10, color: "#888" }}>
                            {getStatusLabel(m)}
                          </span>
                        )}
                      </div>

                      {isLast &&
                        m.self &&
                        m.isSeen &&
                        !m.text.startsWith(CALL_MARK) && (
                        <div
                          style={{
                            fontSize: 11,
                            color: "var(--text-muted)",
                            marginTop: 4,
                            textAlign: "right",
                          }}
                        >
                          {formatSeenAgo(m.seenAt || m.timestamp)}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Reply Preview */}
              {replyingTo && (
                <div
                  style={{
                    marginTop: 10,
                    padding: "10px 12px",
                    borderRadius: 12,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, color: "var(--primary)" }}>
                      Replying to {replyingTo.self ? "You" : selectedUser?.name}
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text-muted)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {getReplyPreview(replyingTo.text)}
                    </div>
                  </div>

                  <button
                    onClick={cancelReply}
                    style={{
                      border: "none",
                      background: "transparent",
                      fontSize: 18,
                      cursor: "pointer",
                      color: "var(--text-muted)",
                    }}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              )}

              {/* Editing Preview */}
              {editingMsg && (
                <div
                  style={{
                    marginTop: 10,
                    padding: "10px 12px",
                    borderRadius: 12,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, color: "var(--primary)" }}>
                      Editing message
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text-muted)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {getReplyPreview(editingMsg.text)}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={cancelEditing}
                    title="Cancel edit"
                    aria-label="Cancel edit"
                    style={{
                      border: "none",
                      background: "transparent",
                      cursor: "pointer",
                      color: "var(--text-muted)",
                      display: "inline-flex",
                    }}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              )}

             {/* Input Row */}
<div
  className="chat-input-row"
  style={{
    display: "flex",
    gap: 10,
    marginTop: 12,
    alignItems: "flex-end",
    position: "sticky",
    bottom: 0,
  
    paddingTop: 10,
  }}
>
                {!editingMsg && (
                  <AttachMenu
                    disabled={uploading || iBlockedThem}
                    onFile={(file, mode) => {
                      setSelectedFile(file);
                      setSelectedFileMode(mode);
                    }}
                    onContact={() => void openContactPicker()}
                    onLocation={shareLocation}
                  />
                )}

                {/* Voice recorder: mic sits in the row, panel floats above it */}
                {!editingMsg && (
                <VoiceHoldRecorder
                  onSendUrl={(url: string) => {
                    if (!selectedUser) return;

                    const socket = socketRef.current;
                    if (!socket || !socket.connected) {
                      pushToast("Not connected — try again in a moment");
                      return;
                    }

                    const tempId = `temp-${Date.now()}-${Math.random()
                      .toString(16)
                      .slice(2)}`;
                    const audioMsg = `[file-audio]${url}`;

                    socket.emit("privateMessage", {
                      senderId: userData.id,
                      receiverId: selectedUser.userId,
                      message: audioMsg,
                      tempId,
                      replyToId: replyingTo?._id || null,
                      replyText: replyingTo?.text || null,
                      replyToSelf: replyingTo?.self || false,
                    });

                    bumpChatToTop(selectedUser.userId, audioMsg);
                    watchSend(tempId);

                    setChatMessages((prev) => [
                      ...prev,
                      {
                        tempId,
                        _id: tempId,
                        text: audioMsg,
                        self: true,
                        isSeen: false,
                        isDelivered: false,
                        seenAt: null,
                        timestamp: new Date().toISOString(),
                        status: "sending",

                        replyToText: replyingTo?.text || null,
                        replyToSelf: replyingTo?.self || false,
                      },
                    ]);

                    setReplyingTo(null);
                  }}
                />
                )}

                <textarea
                  ref={textAreaRef}
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    autoResizeTextarea();
                    handleTyping();
                  }}
                  onBlur={() => forceStopTyping()}
                  placeholder={editingMsg ? "Edit message…" : "Type a message…"}
                  className="composer-input"
                  style={{
                    minHeight: INPUT_HEIGHT,
                    maxHeight: INPUT_MAX_HEIGHT,
                    lineHeight: "18px",
                    overflow: "hidden",
                  }}
                  rows={1}
                  disabled={uploading || iBlockedThem}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.shiftKey) return;

                    // Settings → "Send with Enter" (off = only the button sends).
                    if (!getSettings().enterToSend) return;

                    e.preventDefault();
                    sendMessage();
                  }}
                />

                <button
                  type="button"
                  onClick={sendMessage}
                  disabled={uploading || iBlockedThem}
                  className="send-btn"
                  style={{ height: INPUT_HEIGHT, alignSelf: "flex-end" }}
                  title={editingMsg ? "Save changes" : "Send message"}
                  aria-label={editingMsg ? "Save changes" : "Send message"}
                >
                  {uploading ? (
                    <span className="send-btn-text">Sending…</span>
                  ) : (
                    <Icon name={editingMsg ? "check" : "send"} size={17} />
                  )}
                </button>
              </div>

              {selectedFile && (
                <SelectedFileChip
                  file={selectedFile}
                  as={selectedFileMode}
                  onRemove={() => {
                    setSelectedFile(null);
                    setSelectedFileMode("media");
                  }}
                />
              )}
            </>
          )}
        </div>

        {chatSettingsOpen && selectedUser && (
          <ChatSettingsSheet
            user={selectedUser}
            muted={chatMuted}
            wallpaper={chatWallpaper}
            blocked={iBlockedThem}
            blockedByThem={theyBlockedMe}
            onClose={() => setChatSettingsOpen(false)}
            onViewProfile={() => navigate(`/user/${selectedUser.userId}`)}
            onToggleMute={toggleChatMute}
            onPickWallpaper={pickChatWallpaper}
            onResetWallpaper={resetChatWallpaper}
            onClearChat={clearThisChat}
            onToggleBlock={toggleBlockContact}
          />
        )}

        {showContactPicker && (
          <ShareContactModal
            suggestions={
              contactSuggestions.length
                ? contactSuggestions
                : chatList.map((chat) => ({
                    userId: chat.userId,
                    name: chat.name || chat.username || "User",
                    username: chat.username || "",
                    profilePic: chat.profilePic || "",
                  }))
            }
            onClose={() => setShowContactPicker(false)}
            onShare={shareContact}
          />
        )}

        {/* ✅ DELETE CONFIRM MODAL (Final) */}
        {deleteConfirm.open && deleteConfirm.msg && (
          <div
            onClick={closeDeleteConfirm}
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(0,0,0,0.4)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 9999,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 320,
                
                borderRadius: 12,
                padding: 16,
                background: "var(--bg-card)",
                border: "1px solid var(--border)",
                color: "var(--text-main)",
                boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
              }}
            >
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
                Delete message?
              </h3>

              <p
                style={{
                  margin: "10px 0 14px",
                  fontSize: 13,
                  color: "var(--text-muted)",
                }}
              >
                Are you sure you want to delete this message?
              </p>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {deleteConfirm.mode === "everyone"
                  ? deleteConfirm.msg.self &&
                    deleteConfirm.msg.timestamp &&
                    isDeleteForEveryoneAllowed(deleteConfirm.msg.timestamp) && (
                      <button
                        style={{
                          padding: "10px 12px",
                          borderRadius: 10,
                          border: "none",
                          background: "#ff3b30",
                          color: "#fff",
                          cursor: "pointer",
                          fontWeight: 700,
                        }}
                        onClick={() => {
                          const msgObj = deleteConfirm.msg;
                          if (!msgObj) return;
                          deleteForEveryone(msgObj);
                          closeDeleteConfirm();
                        }}
                      >
                        Delete for everyone
                      </button>
                    )
                  : (
                      <button
                        style={{
                          padding: "10px 12px",
                          borderRadius: 10,
                          border: "1px solid var(--border)",
                          background: "var(--bg-card)",
                          cursor: "pointer",
                          fontWeight: 600,
                        }}
                        onClick={() => {
                          const msgObj = deleteConfirm.msg;
                          if (!msgObj) return;
                          deleteForMe(msgObj);
                          closeDeleteConfirm();
                        }}
                      >
                        Delete for me
                      </button>
                    )}

                <button
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    color: "var(--text-main)",
                    cursor: "pointer",
                    fontWeight: 600,
                  }}
                  onClick={closeDeleteConfirm}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Active call */}
      {activeCall && socketRef.current && (
        <CallOverlay
          socket={socketRef.current}
          callId={activeCall.callId}
          peerId={activeCall.peerId}
          peerName={activeCall.peerName}
          peerProfilePic={
            activeCall.peerPic ? getFullDP(activeCall.peerPic) : ""
          }
          mode={activeCall.mode}
          direction={activeCall.direction}
          incomingOffer={activeCall.offer ?? null}
          onClose={() => setActiveCall(null)}
        />
      )}
    </>
  );
}