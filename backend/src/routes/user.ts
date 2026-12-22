import { Router } from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import User, { toPublicUser } from "../models/User";
import Message from "../models/Message";
import Conversation from "../models/Conversation";
import PushSubscription from "../models/PushSubscription";
import FcmToken from "../models/FcmToken";
import Report from "../models/Report";
import { updateOnlinePrivacy } from "../socket";
import { requireAuth } from "../middleware/auth";
import { authLimiter } from "../middleware/rateLimit";
import { isBusinessPlan } from "../lib/plans";
import {
  cleanString,
  isSafeMediaUrl,
  isSafeProfilePicUrl,
  LIMITS,
} from "../utils/validate";

const router = Router();

/** GET /api/user/status/:id — last seen of another user */
router.get("/status/:id", requireAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    const isSelf = req.userId === req.params.id;

    const user = await User.findById(req.params.id).select(
      "lastSeen isOnline showLastSeen"
    );

    if (!user) return res.status(404).json({ message: "User not found" });

    // Privacy: a user who hid "last seen" never exposes the timestamp.
    const hidden = !isSelf && user.showLastSeen === false;

    return res.json({
      lastSeen: hidden ? null : user.lastSeen,
      // "Hide last seen" also hides presence, like WhatsApp.
      isOnline: hidden ? false : user.isOnline,
      lastSeenHidden: hidden,
    });
  } catch (err) {
    console.error("status error:", err);
    return res.status(500).json({ message: "Could not load status" });
  }
});

/** GET /api/user/:id — public profile (view only) */
router.get("/:id", requireAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: "User not found" });

    const viewer = await User.findById(req.userId).select("blocked");

    // Never expose another account's email address.
    const isSelf = req.userId === req.params.id;
    const { email: _email, ...publicProfile } = toPublicUser(user);

    const profile = {
      ...(isSelf ? toPublicUser(user) : publicProfile),
      isBlockedByMe: (viewer?.blocked || []).some(
        (id) => id.toString() === req.params.id
      ),
      hasBlockedMe: (user.blocked || []).some(
        (id) => id.toString() === req.userId
      ),
    };
    const payload =
      req.userId !== req.params.id && user.showLastSeen === false
        ? { ...profile, lastSeen: null }
        : profile;

    return res.json({ user: payload });
  } catch (err) {
    console.error("get user error:", err);
    return res.status(500).json({ message: "Could not load user" });
  }
});

/** PUT /api/user/update/:id — self only */
router.put("/update/:id", requireAuth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    // Ownership: you may only edit your own profile.
    if (req.userId !== req.params.id) {
      return res
        .status(403)
        .json({ message: "You can only update your own profile" });
    }

    const updates: Record<string, unknown> = {};

    const owner = await User.findById(req.params.id)
      .select("plan planExpiresAt")
      .lean();
    const businessPlanActive = isBusinessPlan(owner);

    if (req.body?.name !== undefined) {
      const name = cleanString(req.body.name, LIMITS.name);
      if (!name) {
        return res.status(400).json({ message: "Name cannot be empty" });
      }
      updates.name = name;
    }

    if (req.body?.about !== undefined) {
      updates.about = cleanString(req.body.about, LIMITS.about);
    }

    if (req.body?.profilePic !== undefined) {
      const profilePic = cleanString(req.body.profilePic, LIMITS.profilePic);
      // Allows http(s), site-relative paths, or a small base64 image.
      // Blocks javascript: URLs and other types.
      if (profilePic && !isSafeProfilePicUrl(profilePic)) {
        return res.status(400).json({ message: "Invalid profile picture URL" });
      }
      updates.profilePic = profilePic;
    }

    if (req.body?.showLastSeen !== undefined) {
      // Privacy setting: only a real boolean is accepted.
      if (typeof req.body.showLastSeen !== "boolean") {
        return res.status(400).json({ message: "showLastSeen must be true or false" });
      }
      updates.showLastSeen = req.body.showLastSeen;
    }

    if (req.body?.accountType !== undefined) {
      if (
        req.body.accountType !== "personal" &&
        req.body.accountType !== "business"
      ) {
        return res
          .status(400)
          .json({ message: "accountType must be personal or business" });
      }
      // Business features need a paid, active Business plan.
      if (req.body.accountType === "business") {
        if (!businessPlanActive) {
          return res.status(403).json({
            message: "Business plan is required. Buy the Business plan in Settings.",
          });
        }
        updates.accountType = "business";
      } else {
        updates.accountType = "personal";
        updates.plan = "free";
        updates.planExpiresAt = null;
      }
    }

    const businessFields = [
      "businessName",
      "businessCategory",
      "businessDescription",
      "businessAddress",
      "businessWebsite",
      "businessHours",
    ];
    const sendsBusinessFields = businessFields.some(
      (field) => req.body?.[field] !== undefined
    );
    if (sendsBusinessFields && !businessPlanActive) {
      return res.status(403).json({
        message: "Business plan is required to edit business details.",
      });
    }

    if (req.body?.businessName !== undefined) {
      updates.businessName = cleanString(
        req.body.businessName,
        LIMITS.businessName
      );
    }
    if (req.body?.businessCategory !== undefined) {
      updates.businessCategory = cleanString(
        req.body.businessCategory,
        LIMITS.businessCategory
      );
    }
    if (req.body?.businessDescription !== undefined) {
      updates.businessDescription = cleanString(
        req.body.businessDescription,
        LIMITS.businessDescription
      );
    }
    if (req.body?.businessAddress !== undefined) {
      updates.businessAddress = cleanString(
        req.body.businessAddress,
        LIMITS.businessAddress
      );
    }
    if (req.body?.businessWebsite !== undefined) {
      const website = cleanString(
        req.body.businessWebsite,
        LIMITS.businessWebsite
      );
      if (website && !isSafeMediaUrl(website) && !/^https?:\/\//i.test(website)) {
        // Allow plain domains too; store as-is if not a URL.
      }
      updates.businessWebsite = website;
    }
    if (req.body?.businessHours !== undefined) {
      updates.businessHours = cleanString(
        req.body.businessHours,
        LIMITS.businessHours
      );
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "Nothing to update" });
    }

    const user = await User.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    });

    if (!user) return res.status(404).json({ message: "User not found" });

    if (updates.showLastSeen !== undefined) {
      updateOnlinePrivacy(req.userId, user.showLastSeen !== false);
    }

    return res.json({ user: toPublicUser(user) });
  } catch (err) {
    console.error("update user error:", err);
    return res.status(500).json({ message: "Could not update profile" });
  }
});

/** POST /api/user/block/:id — block or unblock another user */
router.post("/block/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    if (id === req.userId) {
      return res.status(400).json({ message: "You cannot block yourself" });
    }

    if (typeof req.body?.blocked !== "boolean") {
      return res.status(400).json({ message: "blocked must be true or false" });
    }

    const target = await User.findById(id).select("_id");
    if (!target) return res.status(404).json({ message: "User not found" });

    const update = req.body.blocked
      ? { $addToSet: { blocked: target._id } }
      : { $pull: { blocked: target._id } };

    await User.updateOne({ _id: req.userId }, update);

    return res.json({ blocked: req.body.blocked });
  } catch (err) {
    console.error("block user error:", err);
    return res.status(500).json({ message: "Could not update block status" });
  }
});

/** POST /api/user/report/:id — report another user for abuse */
router.post("/report/:id", requireAuth, authLimiter, async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid user id" });
    }

    if (id === req.userId) {
      return res.status(400).json({ message: "You cannot report yourself" });
    }

    const target = await User.findById(id).select("_id");
    if (!target) return res.status(404).json({ message: "User not found" });

    const reason = cleanString(req.body?.reason, 500);
    if (reason.length < 3) {
      return res.status(400).json({ message: "Please describe the problem" });
    }

    // One report per user per day keeps the report list clean.
    const recent = await Report.findOne({
      reporter: req.userId,
      reported: id,
      createdAt: { $gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    }).select("_id");

    if (recent) {
      return res
        .status(429)
        .json({ message: "You already reported this user today" });
    }

    await Report.create({ reporter: req.userId, reported: id, reason });

    console.log(`🚩 Report: ${req.userId} reported ${id}`);

    return res.status(201).json({ message: "Report sent. Thank you." });
  } catch (err) {
    console.error("report user error:", err);
    return res.status(500).json({ message: "Could not send the report" });
  }
});

/** DELETE /api/user/account — delete the logged-in account and its data */
router.delete("/account", requireAuth, authLimiter, async (req, res) => {
  try {
    const password =
      typeof req.body?.password === "string" ? req.body.password : "";

    if (!password) {
      return res
        .status(400)
        .json({ message: "Password is required to delete your account" });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      return res.status(401).json({ message: "Password is incorrect" });
    }

    const userId = user._id;

    // Remove the user's chats, messages, notifications and reports together.
    const conversations = await Conversation.find({
      participants: userId,
    }).select("_id");
    const conversationIds = conversations.map((c) => c._id);

    if (conversationIds.length > 0) {
      await Message.deleteMany({ conversation: { $in: conversationIds } });
      await Conversation.deleteMany({ _id: { $in: conversationIds } });
    }

    await Message.deleteMany({ $or: [{ sender: userId }, { receiver: userId }] });
    await PushSubscription.deleteMany({ user: userId });
    await FcmToken.deleteMany({ user: userId });
    await Report.deleteMany({ reporter: userId });
    await User.updateMany(
      { blocked: userId },
      { $pull: { blocked: userId } }
    );
    await User.deleteOne({ _id: userId });

    const isProduction = process.env.NODE_ENV === "production";
    res.clearCookie("nexachat_token", {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? "none" : "lax",
      path: "/",
    });

    return res.json({ message: "Account deleted" });
  } catch (err) {
    console.error("delete account error:", err);
    return res.status(500).json({ message: "Could not delete the account" });
  }
});

/** GET /api/user/ — list all users (kept out: not needed by the app) */
router.get("/", requireAuth, (_req, res) => {
  return res.status(404).json({ message: "Not found" });
});

export default router;
