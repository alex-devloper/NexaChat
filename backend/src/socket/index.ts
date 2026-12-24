import { Server as HttpServer } from "http";
import { Server, Socket } from "socket.io";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

import { getJwtSecret } from "../config/env";
import { sendPushToUser } from "../lib/push";
import { sendFcmToUser } from "../lib/fcm";
import { cleanString, isSafeMediaUrl, LIMITS } from "../utils/validate";
import User from "../models/User";
import Conversation from "../models/Conversation";
import Message from "../models/Message";

type OnlineUser = {
  userId: string;
  name: string;
  username: string;
  profilePic: string;
  showLastSeen: boolean;
};

const onlineUsers = new Map<string, OnlineUser>();

// Tracks which sockets currently have the app in the foreground, so a
// backgrounded app still gets a system notification.
const foregroundSockets = new Map<string, Set<string>>();

const isUserForeground = (userId: string) =>
  (foregroundSockets.get(userId)?.size || 0) > 0;

const setSocketForeground = (
  userId: string,
  socketId: string,
  foreground: boolean
) => {
  const set = foregroundSockets.get(userId) || new Set<string>();
  if (foreground) set.add(socketId);
  else set.delete(socketId);
  if (set.size === 0) foregroundSockets.delete(userId);
  else foregroundSockets.set(userId, set);
};

const userRoom = (userId: string) => `user:${userId}`;

let ioInstance: Server | null = null;

const broadcastOnline = () => {
  ioInstance?.emit(
    "onlineUsers",
    Array.from(onlineUsers.values())
      // "Hide last seen" also hides presence, like WhatsApp.
      .filter((user) => user.showLastSeen !== false)
      .map((user) => ({ userId: user.userId }))
  );
};

/** Keeps the online list in sync when a user changes "Show last seen". */
export function updateOnlinePrivacy(userId: string, showLastSeen: boolean) {
  const existing = onlineUsers.get(userId);
  if (!existing) return;
  existing.showLastSeen = showLastSeen;
  broadcastOnline();
}

/** Adds the user to the online list and tells everyone right away. */
async function setUserOnline(userId: string) {
  if (onlineUsers.has(userId)) return;

  const user = await User.findById(userId).select(
    "name username profilePic showLastSeen"
  );
  if (!user) return;

  // The app may have gone to the background while the DB lookup was running.
  // Never add a hidden app to the online list.
  if (!isUserForeground(userId)) return;
  if (onlineUsers.has(userId)) return;

  onlineUsers.set(userId, {
    userId,
    name: user.name,
    username: user.username,
    profilePic: user.profilePic || "",
    showLastSeen: user.showLastSeen !== false,
  });

  await User.updateOne(
    { _id: userId },
    { $set: { isOnline: true, lastSeen: new Date() } }
  );

  broadcastOnline();
}

/** Removes the user from the online list as soon as the app is hidden. */
async function setUserOffline(userId: string) {
  const wasOnline = onlineUsers.delete(userId);

  await User.updateOne(
    { _id: userId },
    { $set: { isOnline: false, lastSeen: new Date() } }
  );

  if (wasOnline) broadcastOnline();
}

/**
 * Marks pending messages for this user as delivered and tells each sender,
 * so their "Sent" mark changes to "Delivered" even when the receiver's chat
 * is closed. Called from the receiver's socket ack or from FCM delivery.
 */
export async function markMessagesDeliveredForUser(
  userId: string,
  messageIds?: string[]
): Promise<void> {
  const filter: {
    receiver: mongoose.Types.ObjectId;
    deliveredAt: null;
    seenAt: null;
    _id?: { $in: mongoose.Types.ObjectId[] };
  } = {
    receiver: new mongoose.Types.ObjectId(userId),
    deliveredAt: null,
    seenAt: null,
  };

  if (messageIds) {
    const ids = messageIds
      .filter((id) => mongoose.isValidObjectId(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (!ids.length) return;
    filter._id = { $in: ids };
  }

  const pending = await Message.find(filter)
    .select("_id sender")
    .limit(300)
    .lean();

  if (!pending.length) return;

  await Message.updateMany(
    { _id: { $in: pending.map((m) => m._id) } },
    { $set: { deliveredAt: new Date() } }
  );

  const idsBySender = new Map<string, string[]>();
  for (const m of pending) {
    const senderId = m.sender.toString();
    const list = idsBySender.get(senderId) || [];
    list.push(m._id.toString());
    idsBySender.set(senderId, list);
  }

  if (!ioInstance) return;

  for (const [senderId, ids] of idsBySender) {
    ioInstance
      .to(userRoom(senderId))
      .emit("messagesDelivered", { messageIds: ids });
  }
}

const DELETE_FOR_EVERYONE_WINDOW_MS = 15 * 60 * 1000;
const EDIT_WINDOW_MS = 15 * 60 * 1000;

/** Attachments, calls, contact cards and locations are not editable text. */
function isSystemMessageText(text: string): boolean {
  return [
    "[file-image]",
    "[file-video]",
    "[file-pdf]",
    "[file-audio]",
    "[file-doc]",
    "[file]",
    "[call]",
    "[contact]",
    "[location]",
  ].some((marker) => text.startsWith(marker));
}

/** Quick reactions shown first; any other emoji is accepted below. */
const ALLOWED_REACTIONS = new Set(["👍", "❤️", "😂", "😮", "😢", "🙏"]);

const EMOJI_ONLY_PATTERN =
  /^[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Component}\p{Emoji_Modifier}\u200d\uFE0F]+$/u;

/**
 * A reaction may be any emoji the user picked or typed, but never plain text.
 * The string must be short and made only of emoji code points.
 */
function isReactionEmoji(value: string): boolean {
  if (!value || value.length > 16) return false;
  if (ALLOWED_REACTIONS.has(value)) return true;
  if (!/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(value)) {
    return false;
  }

  return EMOJI_ONLY_PATTERN.test(value);
}
const RING_TIMEOUT_MS = 45_000;

type ActiveCall = {
  callId: string;
  fromUserId: string;
  toUserId: string;
  callType: "audio" | "video";
  offer: unknown;
  callerName: string;
  callerPic: string;
  answered: boolean;
  answeredAt?: number;
  timeout: ReturnType<typeof setTimeout> | null;
  // Caller ICE candidates held while the receiver is still ringing.
  queuedCandidates: unknown[];
};

type CallOutcome = "answered" | "missed" | "declined" | "cancelled";

/** Human readable chat-list text for a `[call]type|outcome|seconds` entry. */
function callLabel(text: string): string {
  const [type, outcome, seconds] = text.slice(6).split("|");
  const kind = type === "video" ? "Video" : "Voice";
  const duration = Number(seconds || 0);

  if (outcome === "answered") {
    const m = Math.floor(duration / 60);
    const s = duration % 60;
    return `📞 ${kind} call · ${m}:${s.toString().padStart(2, "0")}`;
  }

  if (outcome === "declined") return `📞 ${kind} call declined`;

  return `📞 Missed ${kind.toLowerCase()} call`;
}

/** Live calls, so a reconnecting or newly opened app still gets the ring. */
const activeCalls = new Map<string, ActiveCall>();

// A brief socket drop on mobile networks must not kill a live call: WebRTC
// media keeps flowing while signaling reconnects. Calls are ended only when
// the user still has no socket after this grace period.
const callDropTimers = new Map<string, ReturnType<typeof setTimeout>>();
const CALL_DISCONNECT_GRACE_MS = 12_000;

// Set inside initSocket; lets the REST push routes end a call that the
// receiver declined from the phone notification while the app was closed.
let declineCallHandler: ((callId: string, userId: string) => boolean) | null =
  null;

/** The callee phone confirmed the call push and is ringing. */
export function markCallRinging(callId: string, userId: string): boolean {
  const call = activeCalls.get(callId);
  if (!call || call.toUserId !== userId || call.answered) return false;
  ioInstance?.to(userRoom(call.fromUserId)).emit("callRinging", {
    callId,
    ringing: true,
  });
  return true;
}

/** The callee declined from the phone notification (app closed). */
export function declineCallFromDevice(callId: string, userId: string): boolean {
  return declineCallHandler ? declineCallHandler(callId, userId) : false;
}

/**
 * Sends a plain text message for a user identified by an FCM device token.
 * Used by the phone notification's Reply action while the app is closed, so
 * the message goes through the same checks and events as the socket path.
 */
export async function sendMessageFromDevice(
  senderId: string,
  receiverId: string,
  rawText: string
): Promise<boolean> {
  try {
    const id = String(receiverId || "");
    if (
      !ioInstance ||
      !mongoose.isValidObjectId(senderId) ||
      !mongoose.isValidObjectId(id) ||
      id === senderId
    ) {
      return false;
    }

    const text = cleanString(rawText, MAX_MESSAGE_LENGTH);
    if (!text || hasUnsafeMediaLink(text)) return false;

    const receiverUser = await User.findById(id).select("_id blocked");
    if (!receiverUser) return false;

    const senderDoc = await User.findById(senderId).select("blocked");
    const iBlockedThem = (senderDoc?.blocked || []).some(
      (blockedId) => String(blockedId) === id
    );
    const theyBlockedMe = (receiverUser.blocked || []).some(
      (blockedId) => String(blockedId) === senderId
    );
    if (iBlockedThem || theyBlockedMe) return false;

    const conversation = await findOrCreateConversation(senderId, id);

    const message = await Message.create({
      conversation: conversation._id,
      sender: new mongoose.Types.ObjectId(senderId),
      receiver: new mongoose.Types.ObjectId(id),
      message: text,
      deliveredAt: null,
      replyToId: null,
      replyText: null,
      replyToSelf: false,
    });

    conversation.lastMessage = text;
    conversation.lastMessageTime = message.createdAt;
    await conversation.save();

    ioInstance.to(userRoom(senderId)).emit("messageSent", {
      tempId: null,
      messageId: message._id.toString(),
      conversationId: conversation._id.toString(),
      createdAt: message.createdAt,
    });

    const sender = await User.findById(senderId).select(
      "name username profilePic"
    );

    ioInstance.to(userRoom(id)).emit("receivePrivateMessage", {
      _id: message._id.toString(),
      conversationId: conversation._id.toString(),
      sender: senderId,
      senderName: sender?.name || "User",
      senderProfilePic: sender?.profilePic || "",
      receiver: id,
      message: text,
      createdAt: message.createdAt,
      seenAt: message.seenAt,
      deliveredAt: message.deliveredAt,
      replyText: null,
      replyToSelf: false,
    });

    const pushPayload = {
      title: sender?.name || "New message",
      body: text.slice(0, 120),
      url: `/chat?user=${senderId}`,
      tag: `chat-${senderId}`,
      icon: absoluteMediaUrl(sender?.profilePic),
      messageId: message._id.toString(),
      senderId,
    };

    if (!isUserForeground(id)) {
      void sendPushToUser(id, pushPayload).catch(() => {});
    }
    void sendFcmToUser(id, pushPayload).catch(() => {});

    return true;
  } catch (err) {
    console.error("sendMessageFromDevice error:", err);
    return false;
  }
}

const MAX_MESSAGE_LENGTH = LIMITS.message;
const MAX_SDP_JSON_LENGTH = 20_000;

/** Push notification icons must be absolute URLs. */
function absoluteMediaUrl(path?: string): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;

  const base = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
  return base ? `${base}${path}` : undefined;
}

/**
 * Tiny per-socket rate limiter. Protects the server from one client spamming
 * messages, typing events or call signals.
 */
function createLimiter(limit: number, windowMs: number) {
  let windowStart = Date.now();
  let count = 0;

  return () => {
    const now = Date.now();
    if (now - windowStart > windowMs) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= limit;
  };
}

function isSdpPayload(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  try {
    return JSON.stringify(value).length < MAX_SDP_JSON_LENGTH;
  } catch {
    return false;
  }
}

function extractToken(socket: Socket): string | null {
  const fromAuth = socket.handshake.auth?.token;
  if (typeof fromAuth === "string" && fromAuth.trim()) {
    return fromAuth.replace(/^Bearer\s+/i, "").trim();
  }

  const cookieHeader = socket.handshake.headers.cookie;
  if (typeof cookieHeader === "string") {
    const match = cookieHeader.match(/(?:^|;\s*)nexachat_token=([^;]+)/);
    if (match) {
      try {
        return decodeURIComponent(match[1]).trim();
      } catch {
        return match[1].trim();
      }
    }
  }

  const header = socket.handshake.headers.authorization;
  if (typeof header === "string") {
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() === "bearer" && token) return token.trim();
  }

  return null;
}

const conversationKey = (a: string, b: string) => [a, b].sort().join("_");

/** Validate any media URL embedded in a file marker message. */
function hasUnsafeMediaLink(text: string): boolean {
  const markers = [
    "[file-image]",
    "[file-video]",
    "[file-pdf]",
    "[file-audio]",
    "[file]",
  ];
  for (const marker of markers) {
    if (text.startsWith(marker)) {
      const url = text.slice(marker.length);
      return !isSafeMediaUrl(url);
    }
  }
  if (text.startsWith("[file-doc]")) {
    const parts = text.slice("[file-doc]".length).split("|");
    const url = parts[2] || "";
    return !isSafeMediaUrl(url);
  }
  return false;
}

async function findOrCreateConversation(a: string, b: string) {
  const pairKey = conversationKey(a, b);

  const byKey = await Conversation.findOne({ pairKey });
  if (byKey) return byKey;

  // Older conversations may predate pairKey: adopt one instead of duplicating.
  const legacy = await Conversation.findOne({
    participants: {
      $all: [
        new mongoose.Types.ObjectId(a),
        new mongoose.Types.ObjectId(b),
      ],
      $size: 2,
    },
  });

  if (legacy) {
    if (!legacy.pairKey) {
      legacy.pairKey = pairKey;
      await legacy.save().catch(() => {});
    }
    return legacy;
  }

  try {
    return await Conversation.create({
      participants: [
        new mongoose.Types.ObjectId(a),
        new mongoose.Types.ObjectId(b),
      ],
      pairKey,
      lastMessage: "",
      lastMessageTime: new Date(),
    });
  } catch (err) {
    // Two first messages at the same instant: the unique index picks one.
    if ((err as { code?: number }).code === 11000) {
      const found = await Conversation.findOne({ pairKey });
      if (found) return found;
    }
    throw err;
  }
}

export function initSocket(server: HttpServer) {
  const io = new Server(server, {
    cors: {
      origin: (() => {
        const origins = (process.env.CORS_ORIGIN || "")
          .split(",")
          .map((o) => o.trim().replace(/^["']|["']$/g, "").replace(/\/+$/, ""))
          .filter(Boolean);
        if (
          origins.length === 0 &&
          (process.env.NODE_ENV || "development") !== "production"
        ) {
          origins.push("http://localhost:5173");
        }
        return origins.length ? origins : false;
      })(),
      credentials: true,
    },
  });

  ioInstance = io;

  // ---- Handshake authentication ----
  io.use(async (socket, next) => {
    const token = extractToken(socket);

    if (!token) {
      return next(new Error("Authentication required"));
    }

    try {
      const payload = jwt.verify(token, getJwtSecret()) as {
        userId?: string;
        tv?: number;
      };

      if (!payload?.userId) {
        return next(new Error("Invalid token"));
      }

      // Reject tokens issued before a password change/reset.
      const user = await User.findById(payload.userId).select("tokenVersion");
      if (!user) return next(new Error("Invalid token"));
      if ((user.tokenVersion ?? 0) !== (payload.tv ?? 0)) {
        return next(new Error("Invalid or expired token"));
      }

      // Identity comes from the verified token only.
      socket.data.userId = String(payload.userId);
      return next();
    } catch {
      return next(new Error("Invalid or expired token"));
    }
  });

  io.on("connection", (socket) => {
    const userId: string = socket.data.userId;

    socket.join(userRoom(userId));

    console.log(`🔌 socket connected user=${userId} id=${socket.id}`);

    // Reachable again: cancel any call drop that was waiting for this
    // reconnect.
    for (const call of activeCalls.values()) {
      if (call.fromUserId !== userId && call.toUserId !== userId) continue;
      const timer = callDropTimers.get(call.callId);
      if (timer) {
        clearTimeout(timer);
        callDropTimers.delete(call.callId);
      }
    }

    // Abuse protection per connection.
    const messageLimiter = createLimiter(30, 10_000);
    const editLimiter = createLimiter(20, 10_000);
    const reactionLimiter = createLimiter(60, 10_000);
    const typingLimiter = createLimiter(25, 10_000);
    const callLimiter = createLimiter(40, 60_000);
    // ICE trickles after the ring: host, then STUN, then TURN/relay
    // candidates. Sharing the small call budget dropped the relay candidates
    // on longer calls, so one side ended up with unreachable candidates and
    // the media path failed.
    const iceLimiter = createLimiter(400, 60_000);

    socket.on("joinUser", async (payload: unknown) => {
      try {
        // Any client-sent userId is ignored; only cosmetic data is read.
        void payload;

        const userExists = await User.findById(userId).select("_id");
        if (!userExists) return;

        // Presence is foreground-only: a minimized app stays connected for
        // delivery, but it must not look "Online" to other users.
        if (isUserForeground(userId)) {
          await setUserOnline(userId);
          await markMessagesDeliveredForUser(userId);
        }

        // Re-deliver a ring that started while this client was connecting.
        for (const call of activeCalls.values()) {
          if (call.toUserId === userId && !call.answered) {
            socket.emit("incomingCall", {
              callId: call.callId,
              fromUserId: call.fromUserId,
              fromName: call.callerName,
              fromProfilePic: call.callerPic,
              callType: call.callType,
              offer: call.offer,
            });
          }
        }
      } catch (err) {
        console.error("joinUser error:", err);
      }
    });

    socket.on("setAppState", async (payload: { foreground?: boolean }) => {
      const foreground = !!payload?.foreground;
      setSocketForeground(userId, socket.id, foreground);

      try {
        if (foreground) {
          if (isUserForeground(userId)) {
            await setUserOnline(userId);
            await markMessagesDeliveredForUser(userId);
          }
        } else if (!isUserForeground(userId)) {
          // Last visible screen went to background: go offline at once.
          await setUserOffline(userId);
        }
      } catch (err) {
        console.error("setAppState error:", err);
      }
    });

    socket.on(
      "privateMessage",
      async (payload: {
        receiverId?: string;
        message?: string;
        tempId?: string;
        replyToId?: string | null;
        replyText?: string | null;
        replyToSelf?: boolean;
      }) => {
        try {
          if (!messageLimiter()) return;

          const senderId = userId; // never trust payload.senderId
          const receiverId = String(payload?.receiverId || "");
          const rawText =
            typeof payload?.message === "string" ? payload.message : "";

          if (
            !mongoose.isValidObjectId(receiverId) ||
            receiverId === senderId ||
            !rawText.trim() ||
            rawText.length > MAX_MESSAGE_LENGTH
          ) {
            return;
          }

          const text = cleanString(rawText, MAX_MESSAGE_LENGTH);
          if (!text) return;

          if (hasUnsafeMediaLink(text)) {
            socket.emit("messageBlocked", {
              tempId: payload?.tempId || null,
              reason: "Invalid attachment link",
            });
            return;
          }

          // Never create conversations with user ids that do not exist.
          const receiverUser = await User.findById(receiverId).select(
            "_id blocked"
          );
          if (!receiverUser) return;

          // Blocking: nothing is delivered in either direction.
          const senderDoc = await User.findById(senderId).select("blocked");
          const blocked = (list?: unknown[]) =>
            (list || []).some((id) => String(id) === receiverId);
          const iBlockedThem = blocked(senderDoc?.blocked);
          const theyBlockedMe = (receiverUser.blocked || []).some(
            (id) => String(id) === senderId
          );

          if (iBlockedThem || theyBlockedMe) {
            socket.emit("messageBlocked", {
              tempId: payload?.tempId || null,
              reason: iBlockedThem
                ? "You blocked this user. Unblock to send messages."
                : "This message could not be delivered.",
            });
            return;
          }

          const conversation = await findOrCreateConversation(
            senderId,
            receiverId
          );

          // Delivered is set only when the receiver's app confirms receipt
          // ("ackDelivered"). Being in onlineUsers is not proof: a phone with
          // mobile data off stays in the list until the ping times out.
          const message = await Message.create({
            conversation: conversation._id,
            sender: new mongoose.Types.ObjectId(senderId),
            receiver: new mongoose.Types.ObjectId(receiverId),
            message: text,
            deliveredAt: null,
            replyToId:
              payload?.replyToId &&
              mongoose.isValidObjectId(payload.replyToId)
                ? new mongoose.Types.ObjectId(payload.replyToId)
                : null,
            replyText: cleanString(payload?.replyText, LIMITS.replyText) || null,
            replyToSelf: !!payload?.replyToSelf,
          });

          conversation.lastMessage = text;
          conversation.lastMessageTime = message.createdAt;
          await conversation.save();

          io.to(userRoom(senderId)).emit("messageSent", {
            tempId: payload?.tempId,
            messageId: message._id.toString(),
            conversationId: conversation._id.toString(),
            createdAt: message.createdAt,
          });

          const sender = await User.findById(senderId).select(
            "name username profilePic"
          );

          io.to(userRoom(receiverId)).emit("receivePrivateMessage", {
            _id: message._id.toString(),
            conversationId: conversation._id.toString(),
            sender: senderId,
            senderName: sender?.name || "User",
            senderProfilePic: sender?.profilePic || "",
            receiver: receiverId,
            message: text,
            createdAt: message.createdAt,
            seenAt: message.seenAt,
            deliveredAt: message.deliveredAt,
            replyText: message.replyText,
            replyToSelf: message.replyToSelf,
          });

          const pushPayload = {
            title: sender?.name || "New message",
            body: text.startsWith("[file-")
              ? "Sent you an attachment"
              : text.startsWith("[contact]")
              ? "Shared a contact"
              : text.startsWith("[location]")
              ? "Shared a location"
              : text.slice(0, 120),
            url: `/chat?user=${senderId}`,
            tag: `chat-${senderId}`,
            icon: absoluteMediaUrl(sender?.profilePic),
            messageId: message._id.toString(),
            senderId,
          };

          // Browser tabs get web push only when they are not in the foreground.
          if (!isUserForeground(receiverId)) {
            void sendPushToUser(receiverId, pushPayload).catch(() => {});
          }

          // Always send FCM to phones (WhatsApp-style). The app shows the
          // notification only when it is in the background, and shows the
          // in-app banner when it is open. This no longer depends on how fast
          // the phone reports its background state to the server.
          void sendFcmToUser(receiverId, pushPayload).catch(() => {});
        } catch (err) {
          console.error("privateMessage error:", err);
        }
      }
    );

    // The receiver's app confirms that a message reached the device. Only
    // this confirmation marks a message "Delivered".
    socket.on("ackDelivered", async (payload: { messageIds?: unknown }) => {
      try {
        const ids = Array.isArray(payload?.messageIds)
          ? payload.messageIds
              .map(String)
              .filter((id) => mongoose.isValidObjectId(id))
          : [];
        if (!ids.length) return;

        await markMessagesDeliveredForUser(userId, ids);
      } catch (err) {
        console.error("ackDelivered error:", err);
      }
    });

    socket.on(
      "markSeen",
      async (payload: { senderId?: string; receiverId?: string }) => {
        try {
          // The viewer is always the authenticated socket user.
          const receiverId = userId;
          const senderId = String(payload?.senderId || "");

          if (!mongoose.isValidObjectId(senderId)) return;

          const seenAt = new Date();

          await Message.updateMany(
            {
              sender: new mongoose.Types.ObjectId(senderId),
              receiver: new mongoose.Types.ObjectId(receiverId),
              seenAt: null,
            },
            { $set: { seenAt, deliveredAt: seenAt } }
          );

          io.to(userRoom(senderId)).emit("messagesSeen", {
            senderId,
            receiverId,
            seenAt,
          });
        } catch (err) {
          console.error("markSeen error:", err);
        }
      }
    );

    socket.on(
      "reactMessage",
      async (payload: { messageId?: string; emoji?: string }) => {
        try {
          if (!reactionLimiter()) return;

          const messageId = String(payload?.messageId || "");
          const emoji =
            typeof payload?.emoji === "string" ? payload.emoji.trim() : "";

          if (!mongoose.isValidObjectId(messageId)) return;
          if (!isReactionEmoji(emoji)) return;

          const message = await Message.findById(messageId);
          if (!message) return;

          // Only the two people in this chat may react to the message.
          if (
            message.sender.toString() !== userId &&
            message.receiver.toString() !== userId
          ) {
            return;
          }

          const reactions = [...(message.reactions || [])];
          const index = reactions.findIndex(
            (reaction) => reaction.userId.toString() === userId
          );

          if (index === -1) {
            reactions.push({
              userId: new mongoose.Types.ObjectId(userId),
              emoji,
            });
          } else if (reactions[index].emoji === emoji) {
            // Tapping the same emoji again removes the reaction.
            reactions.splice(index, 1);
          } else {
            reactions[index] = {
              userId: new mongoose.Types.ObjectId(userId),
              emoji,
            };
          }

          message.reactions = reactions;
          await message.save();

          const out = {
            messageId: message._id.toString(),
            reactions: reactions.map((reaction) => ({
              userId: reaction.userId.toString(),
              emoji: reaction.emoji,
            })),
          };

          io.to(userRoom(message.sender.toString())).emit(
            "messageReaction",
            out
          );
          io.to(userRoom(message.receiver.toString())).emit(
            "messageReaction",
            out
          );
        } catch (err) {
          console.error("reactMessage error:", err);
        }
      }
    );

    socket.on(
      "chatOpen",
      async (payload: { otherId?: string }) => {
        try {
          const viewerId = userId;
          const otherId = String(payload?.otherId || "");

          if (!mongoose.isValidObjectId(otherId)) return;

          const seenAt = new Date();

          await Message.updateMany(
            {
              sender: new mongoose.Types.ObjectId(otherId),
              receiver: new mongoose.Types.ObjectId(viewerId),
              seenAt: null,
            },
            { $set: { seenAt, deliveredAt: seenAt } }
          );

          io.to(userRoom(otherId)).emit("messagesSeen", {
            senderId: otherId,
            receiverId: viewerId,
            seenAt,
          });
        } catch (err) {
          console.error("chatOpen error:", err);
        }
      }
    );

    socket.on("chatClose", () => {
      // Nothing to clean up server-side; kept for client compatibility.
    });

    socket.on(
      "typing",
      async (payload: { toUserId?: string }) => {
        if (!typingLimiter()) return;

        const toUserId = String(payload?.toUserId || "");
        if (!mongoose.isValidObjectId(toUserId)) return;

        // Do not leak typing to blocked users.
        const [me, them] = await Promise.all([
          User.findById(userId).select("blocked"),
          User.findById(toUserId).select("blocked"),
        ]);
        const blocked =
          (me?.blocked || []).some((id) => String(id) === toUserId) ||
          (them?.blocked || []).some((id) => String(id) === userId);
        if (blocked) return;

        io.to(userRoom(toUserId)).emit("typing", {
          fromUserId: userId, // never trust payload.fromUserId
        });
      }
    );

    socket.on(
      "stopTyping",
      (payload: { toUserId?: string }) => {
        const toUserId = String(payload?.toUserId || "");
        if (!mongoose.isValidObjectId(toUserId)) return;

        io.to(userRoom(toUserId)).emit("stopTyping", {
          fromUserId: userId,
        });
      }
    );

    socket.on(
      "editMessage",
      async (payload: { messageId?: string; message?: string }) => {
        try {
          if (!editLimiter()) return;

          const messageId = String(payload?.messageId || "");
          const rawText =
            typeof payload?.message === "string" ? payload.message : "";

          if (!mongoose.isValidObjectId(messageId)) return;

          const message = await Message.findById(messageId);
          if (!message) return;

          // Only the sender may edit their own message.
          if (message.sender.toString() !== userId) {
            socket.emit("messageEditError", {
              messageId,
              message: "Only the sender can edit this message",
            });
            return;
          }

          if (message.isDeletedForEveryone) {
            socket.emit("messageEditError", {
              messageId,
              message: "This message was deleted",
            });
            return;
          }

          // 15-minute window is enforced on the server, not just the UI.
          const ageMs = Date.now() - message.createdAt.getTime();
          if (ageMs > EDIT_WINDOW_MS) {
            socket.emit("messageEditError", {
              messageId,
              message: "Messages can only be edited within 15 minutes",
            });
            return;
          }

          if (isSystemMessageText(message.message)) {
            socket.emit("messageEditError", {
              messageId,
              message: "This message cannot be edited",
            });
            return;
          }

          const text = cleanString(rawText, MAX_MESSAGE_LENGTH);
          if (!text) {
            socket.emit("messageEditError", {
              messageId,
              message: "Message cannot be empty",
            });
            return;
          }

          if (hasUnsafeMediaLink(text) || isSystemMessageText(text)) {
            socket.emit("messageEditError", {
              messageId,
              message: "Invalid message content",
            });
            return;
          }

          const editedAt = new Date();
          message.message = text;
          message.editedAt = editedAt;
          await message.save();

          // Keep the chat-list preview correct when the latest message changes.
          const latest = await Message.findOne({
            conversation: message.conversation,
          })
            .sort({ createdAt: -1, _id: -1 })
            .select("_id")
            .lean();

          if (latest && String(latest._id) === String(message._id)) {
            await Conversation.updateOne(
              { _id: message.conversation },
              { $set: { lastMessage: text } }
            );
          }

          const out = {
            messageId: message._id.toString(),
            conversationId: message.conversation.toString(),
            text,
            editedAt,
          };

          io.to(userRoom(message.sender.toString())).emit(
            "messageEdited",
            out
          );
          io.to(userRoom(message.receiver.toString())).emit(
            "messageEdited",
            out
          );
        } catch (err) {
          console.error("editMessage error:", err);
        }
      }
    );

    socket.on(
      "deleteMessage",
      async (payload: {
        messageId?: string;
        otherUserId?: string;
        deleteForEveryone?: boolean;
      }) => {
        try {
          const messageId = String(payload?.messageId || "");
          if (!mongoose.isValidObjectId(messageId)) return;

          const message = await Message.findById(messageId);
          if (!message) return;

          // Only the two people in this chat may touch the message.
          if (
            message.sender.toString() !== userId &&
            message.receiver.toString() !== userId
          ) {
            return;
          }

          const isSender = message.sender.toString() === userId;

          if (payload?.deleteForEveryone) {
            // Only the sender may delete for everyone.
            if (!isSender) {
              socket.emit("messageDeleteError", {
                messageId,
                message: "Only the sender can delete this message for everyone",
              });
              return;
            }

            // 15-minute window is enforced on the server, not just the UI.
            const ageMs = Date.now() - message.createdAt.getTime();
            if (ageMs > DELETE_FOR_EVERYONE_WINDOW_MS) {
              socket.emit("messageDeleteError", {
                messageId,
                message:
                  "Delete for everyone is only possible within 15 minutes",
              });
              return;
            }

            message.isDeletedForEveryone = true;
            await message.save();

            const participants = [message.sender, message.receiver];
            participants.forEach((participantId) => {
              io.to(userRoom(participantId.toString())).emit(
                "messageDeleted",
                {
                  messageId: message._id.toString(),
                  deleteForEveryone: true,
                }
              );
            });
            return;
          }

          // "Delete for me" is always allowed, but only for yourself.
          if (
            message.deletedFor.some((id) => id.toString() === userId)
          ) {
            return;
          }

          message.deletedFor.push(new mongoose.Types.ObjectId(userId));
          await message.save();

          io.to(userRoom(userId)).emit("messageDeleted", {
            messageId: message._id.toString(),
            deleteForEveryone: false,
          });
        } catch (err) {
          console.error("deleteMessage error:", err);
        }
      }
    );

    // ---- Audio / video call signaling (WebRTC) ----
    // The server keeps a small registry of live calls. It relays SDP/ICE,
    // re-delivers the ring to a reconnecting client, always sends a push so a
    // backgrounded app still notifies, and cleans up after a timeout.
    // Media itself stays peer-to-peer.
    const callTypeOf = (value: unknown): "audio" | "video" =>
      value === "video" ? "video" : "audio";

    const otherSideOf = (call: ActiveCall, sideUserId: string) =>
      call.fromUserId === sideUserId ? call.toUserId : call.fromUserId;

    const ringPayload = (call: ActiveCall) => ({
      callId: call.callId,
      fromUserId: call.fromUserId,
      fromName: call.callerName,
      fromProfilePic: call.callerPic,
      callType: call.callType,
      offer: call.offer,
    });

    /** Saves a WhatsApp-style call entry in the conversation history. */
    const saveCallLog = async (call: ActiveCall, outcome: CallOutcome) => {
      try {
        const duration = call.answeredAt
          ? Math.max(0, Math.round((Date.now() - call.answeredAt) / 1000))
          : 0;

        const conversation = await findOrCreateConversation(
          call.fromUserId,
          call.toUserId
        );

        const text = `[call]${call.callType}|${outcome}|${duration}`;

        const message = await Message.create({
          conversation: conversation._id,
          sender: new mongoose.Types.ObjectId(call.fromUserId),
          receiver: new mongoose.Types.ObjectId(call.toUserId),
          message: text,
          deliveredAt: new Date(),
          seenAt: new Date(),
        });

        conversation.lastMessage = callLabel(text);
        conversation.lastMessageTime = message.createdAt;
        await conversation.save();

        const payload = {
          _id: message._id.toString(),
          conversationId: conversation._id.toString(),
          sender: call.fromUserId,
          receiver: call.toUserId,
          message: text,
          createdAt: message.createdAt,
        };

        io.to(userRoom(call.fromUserId)).emit("callLogged", payload);
        io.to(userRoom(call.toUserId)).emit("callLogged", payload);
      } catch (err) {
        console.error("call log error:", err);
      }
    };

    const endActiveCall = (call: ActiveCall, reason: string) => {
      if (call.timeout) clearTimeout(call.timeout);
      const dropTimer = callDropTimers.get(call.callId);
      if (dropTimer) {
        clearTimeout(dropTimer);
        callDropTimers.delete(call.callId);
      }
      activeCalls.delete(call.callId);

      const outcome: CallOutcome = call.answered
        ? "answered"
        : reason === "declined"
        ? "declined"
        : reason === "no-answer" || reason === "disconnected"
        ? "missed"
        : "cancelled";

      void saveCallLog(call, outcome);

      io.to(userRoom(call.fromUserId)).emit("callEnded", {
        callId: call.callId,
        reason,
      });
      io.to(userRoom(call.toUserId)).emit("callEnded", {
        callId: call.callId,
        reason,
      });
    };

    declineCallHandler = (callId, calleeId) => {
      const call = activeCalls.get(callId);
      if (!call || call.toUserId !== calleeId || call.answered) return false;
      if (call.timeout) clearTimeout(call.timeout);
      io.to(userRoom(call.fromUserId)).emit("callRejected", {
        callId: call.callId,
        fromUserId: calleeId,
        reason: "declined",
      });
      endActiveCall(call, "declined");
      return true;
    };

    socket.on(
      "callUser",
      async (payload: {
        callId?: string;
        toUserId?: string;
        callType?: string;
        offer?: unknown;
      }) => {
        const callId = String(payload?.callId || "").trim();

        console.log(
          `📨 callUser received from=${userId} to=${payload?.toUserId} callId=${callId} offer=${!!payload?.offer}`
        );

        try {
          if (!callLimiter()) {
            console.warn("callUser blocked by rate limiter");
            return;
          }

          const toUserId = String(payload?.toUserId || "");
          if (!callId || callId.length > 64) return;
          if (!mongoose.isValidObjectId(toUserId) || toUserId === userId) {
            return;
          }
          if (!isSdpPayload(payload?.offer)) return;
          if (activeCalls.has(callId)) return;

          // Busy check: don't let a third person overwrite a live call.
          for (const call of Array.from(activeCalls.values())) {
            const conflicts =
              call.toUserId === toUserId ||
              (call.fromUserId === toUserId && call.answered) ||
              call.fromUserId === userId;

            if (!conflicts) continue;

            // A call stranded by a closed tab, reload or lost network has no
            // live socket on one side. Dropping it here keeps "user is on
            // another call" from sticking after every interrupted call.
            const [callerSockets, receiverSockets] = await Promise.all([
              io.in(userRoom(call.fromUserId)).fetchSockets(),
              io.in(userRoom(call.toUserId)).fetchSockets(),
            ]);

            if (!callerSockets.length || !receiverSockets.length) {
              endActiveCall(call, "disconnected");
              continue;
            }

            socket.emit("callBusy", { callId });
            return;
          }

          const receiver = await User.findById(toUserId).select("_id blocked");
          if (!receiver) {
            socket.emit("callFailed", { callId, reason: "User not found" });
            return;
          }

          const callerDoc = await User.findById(userId).select("blocked");
          const callBlocked =
            (callerDoc?.blocked || []).some(
              (id) => String(id) === toUserId
            ) ||
            (receiver.blocked || []).some((id) => String(id) === userId);

          if (callBlocked) {
            socket.emit("callFailed", {
              callId,
              reason: "This contact is unavailable",
            });
            return;
          }

          const caller = await User.findById(userId).select(
            "name username profilePic"
          );

          const call: ActiveCall = {
            callId,
            fromUserId: userId,
            toUserId,
            callType: callTypeOf(payload?.callType),
            offer: payload.offer,
            callerName: caller?.name || caller?.username || "User",
            callerPic: caller?.profilePic || "",
            answered: false,
            timeout: null,
            queuedCandidates: [],
          };

          activeCalls.set(callId, call);

          call.timeout = setTimeout(() => {
            const live = activeCalls.get(callId);
            if (!live || live.answered) return;

            socket.emit("callRejected", {
              callId,
              fromUserId: toUserId,
              reason: "no-answer",
            });

            endActiveCall(live, "no-answer");
          }, RING_TIMEOUT_MS);

          // "Ringing" only when the receiver device can actually be reached.
          // A live socket means the phone is connected; a closed app confirms
          // ringing through the FCM receipt (POST /api/push/call-ringing).
          // With no data the caller stays on "Calling…" until the timeout.
          const receiverSockets = await io
            .in(userRoom(toUserId))
            .fetchSockets();
          socket.emit("callRinging", {
            callId,
            ringing: receiverSockets.length > 0,
          });
          io.to(userRoom(toUserId)).emit("incomingCall", ringPayload(call));

          console.log(
            `📞 call ${callId} ${userId} -> ${toUserId} (online: ${onlineUsers.has(
              toUserId
            )})`
          );

          // Always push: the receiver may be backgrounded, on another page,
          // or on a device whose socket dropped. A short TTL stops a stale
          // call from ringing after it has already timed out.
          const callPush = {
            title: `Incoming ${call.callType} call`,
            body: `${call.callerName} is calling you`,
            url: `/chat?user=${userId}`,
            tag: `call-${callId}`,
            icon: absoluteMediaUrl(call.callerPic),
            type: "call",
            callId,
            callType: call.callType,
            fromUserId: userId,
            fromName: call.callerName,
            ttlMs: RING_TIMEOUT_MS,
          };
          if (!isUserForeground(toUserId)) {
            void sendPushToUser(toUserId, callPush).catch(() => {});
          }
          void sendFcmToUser(toUserId, callPush).catch(() => {});
        } catch (err) {
          console.error("callUser error:", err);
          socket.emit("callFailed", {
            callId,
            reason: "Could not start the call",
          });
        }
      }
    );

    socket.on(
      "callAnswer",
      (payload: { callId?: string; answer?: unknown }) => {
        const call = activeCalls.get(String(payload?.callId || ""));
        if (!call || call.toUserId !== userId) return;
        if (!isSdpPayload(payload?.answer)) return;

        call.answered = true;
        call.answeredAt = Date.now();
        if (call.timeout) clearTimeout(call.timeout);
        call.timeout = null;

        io.to(userRoom(call.fromUserId)).emit("callAnswered", {
          callId: call.callId,
          fromUserId: userId,
          answer: payload.answer,
        });

        // The receiver's call screen only exists after this answer, so the
        // caller's ICE candidates from the ring time were held back. Send
        // them now, otherwise the receiver has the offer but none of the
        // caller's network paths.
        const queued = call.queuedCandidates;
        call.queuedCandidates = [];
        for (const candidate of queued) {
          io.to(userRoom(call.toUserId)).emit("iceCandidate", {
            callId: call.callId,
            fromUserId: call.fromUserId,
            candidate,
          });
        }

        console.log(`✅ call ${call.callId} answered`);
      }
    );

    // ICE restart: when the network path breaks mid-call, one side sends a
    // fresh offer and the other side answers. The server only relays.
    const renegotiateLimiter = createLimiter(20, 60_000);

    socket.on(
      "callRenegotiate",
      (payload: { callId?: string; offer?: unknown }) => {
        if (!renegotiateLimiter()) return;
        const call = activeCalls.get(String(payload?.callId || ""));
        if (!call || !call.answered) return;
        if (userId !== call.fromUserId && userId !== call.toUserId) return;
        if (!isSdpPayload(payload?.offer)) return;

        io.to(userRoom(otherSideOf(call, userId))).emit("callRenegotiated", {
          callId: call.callId,
          fromUserId: userId,
          offer: payload.offer,
        });
      }
    );

    socket.on(
      "callRenegotiateAnswer",
      (payload: { callId?: string; answer?: unknown }) => {
        if (!renegotiateLimiter()) return;
        const call = activeCalls.get(String(payload?.callId || ""));
        if (!call || !call.answered) return;
        if (userId !== call.fromUserId && userId !== call.toUserId) return;
        if (!isSdpPayload(payload?.answer)) return;

        io.to(userRoom(otherSideOf(call, userId))).emit(
          "callRenegotiatedAnswer",
          {
            callId: call.callId,
            fromUserId: userId,
            answer: payload.answer,
          }
        );
      }
    );

    socket.on(
      "iceCandidate",
      (payload: { callId?: string; candidate?: unknown }) => {
        if (!iceLimiter()) return;

        const call = activeCalls.get(String(payload?.callId || ""));
        if (!call || !payload?.candidate) return;
        if (userId !== call.fromUserId && userId !== call.toUserId) return;

        // Before the receiver accepts there is no call screen yet to listen
        // for candidates, so hold the caller's candidates here. They are
        // flushed when callAnswer arrives.
        if (!call.answered && userId === call.fromUserId) {
          if (call.queuedCandidates.length < 200) {
            call.queuedCandidates.push(payload.candidate);
          }
          return;
        }

        io.to(userRoom(otherSideOf(call, userId))).emit("iceCandidate", {
          callId: call.callId,
          fromUserId: userId,
          candidate: payload.candidate,
        });
      }
    );

    socket.on(
      "callRejected",
      (payload: { callId?: string; reason?: string }) => {
        const call = activeCalls.get(String(payload?.callId || ""));
        if (!call || call.toUserId !== userId) return;

        // Keep the real reason so the log says "missed" (no answer) instead of
        // always "declined".
        const reason = cleanString(payload?.reason, 80) || "declined";

        io.to(userRoom(call.fromUserId)).emit("callRejected", {
          callId: call.callId,
          fromUserId: userId,
          reason,
        });

        endActiveCall(call, reason);
      }
    );

    socket.on("callEnded", (payload: { callId?: string }) => {
      const call = activeCalls.get(String(payload?.callId || ""));
      if (!call) return;
      if (userId !== call.fromUserId && userId !== call.toUserId) return;

      endActiveCall(call, call.answered ? "ended" : "cancelled");
    });

    socket.on("disconnect", async () => {
      try {
        // This socket is gone, so it can no longer be in the foreground.
        setSocketForeground(userId, socket.id, false);

        // Multiple tabs/devices share one user room. Presence goes offline as
        // soon as no visible screen is left, but calls get a short grace
        // period: a phone switching networks reconnects within seconds while
        // the media path can keep flowing. A new socket cancels the timer.
        const remaining = await io.in(userRoom(userId)).fetchSockets();

        if (remaining.length === 0) {
          for (const call of Array.from(activeCalls.values())) {
            if (call.fromUserId !== userId && call.toUserId !== userId) continue;
            if (callDropTimers.has(call.callId)) continue;

            const callId = call.callId;
            const timer = setTimeout(() => {
              callDropTimers.delete(callId);
              const live = activeCalls.get(callId);
              if (!live) return;

              const sockets = io.sockets.adapter.rooms.get(userRoom(userId));
              if (sockets && sockets.size > 0) return;

              endActiveCall(live, "disconnected");
            }, CALL_DISCONNECT_GRACE_MS);

            callDropTimers.set(callId, timer);
          }
        }

        if (!isUserForeground(userId)) {
          await setUserOffline(userId);
        }
      } catch (err) {
        console.error("disconnect error:", err);
      }
    });
  });

  return io;
}
