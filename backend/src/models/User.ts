import mongoose, { Document, Schema, Types } from "mongoose";
import { getActivePlan, isBusinessPlan } from "../lib/plans";

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  username: string;
  email: string;
  password: string;
  about: string;
  profilePic: string;
  isOnline: boolean;
  lastSeen: Date;
  showLastSeen: boolean;
  blocked: Types.ObjectId[];
  resetTokenHash?: string | null;
  resetTokenExpiry?: Date | null;
  // OTP-based password reset (6-digit code, hashed).
  resetOtpHash?: string | null;
  resetOtpExpiry?: Date | null;
  resetOtpAttempts?: number;
  resetOtpLockedUntil?: Date | null;
  tokenVersion: number;
  // Business model: personal accounts are free; business accounts are billed.
  accountType: "personal" | "business";
  plan: "free" | "pro" | "business";
  planExpiresAt?: Date | null;
  // Last Razorpay payment applied, so a webhook retry cannot extend twice.
  planPaymentId?: string;
  businessName: string;
  businessCategory: string;
  businessDescription: string;
  businessAddress: string;
  businessWebsite: string;
  businessHours: string;
  businessVerified: boolean;
  // Prevents granting the 7-day trial more than once per account.
  businessTrialUsed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    password: { type: String, required: true },
    about: { type: String, default: "" },
    profilePic: { type: String, default: "" },
    isOnline: { type: Boolean, default: false },
    lastSeen: { type: Date, default: Date.now },
    showLastSeen: { type: Boolean, default: true },
    blocked: {
      type: [Schema.Types.ObjectId],
      ref: "User",
      default: [],
    },
    resetTokenHash: { type: String, default: null },
    resetTokenExpiry: { type: Date, default: null },
    resetOtpHash: { type: String, default: null },
    resetOtpExpiry: { type: Date, default: null },
    resetOtpAttempts: { type: Number, default: 0 },
    resetOtpLockedUntil: { type: Date, default: null },
    // Bumped on password change/reset so old JWTs stop working.
    tokenVersion: { type: Number, default: 0 },
    // Business model: personal accounts are free; business accounts are billed.
    accountType: {
      type: String,
      enum: ["personal", "business"],
      default: "personal",
    },
    plan: {
      type: String,
      enum: ["free", "pro", "business"],
      default: "free",
    },
    planExpiresAt: { type: Date, default: null },
    planPaymentId: { type: String, default: "" },
    businessName: { type: String, default: "" },
    businessCategory: { type: String, default: "" },
    businessDescription: { type: String, default: "" },
    businessAddress: { type: String, default: "" },
    businessWebsite: { type: String, default: "" },
    businessHours: { type: String, default: "" },
    businessVerified: { type: Boolean, default: false },
    businessTrialUsed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export function toPublicUser(user: IUser) {
  return {
    id: user._id.toString(),
    name: user.name,
    username: user.username,
    email: user.email,
    about: user.about || "",
    profilePic: user.profilePic || "",
    isOnline: !!user.isOnline,
    lastSeen: user.lastSeen,
    showLastSeen: user.showLastSeen !== false,
    accountType: user.accountType || "personal",
    isBusiness: user.accountType === "business",
    plan: user.plan || "free",
    planExpiresAt: user.planExpiresAt || null,
    activePlan: getActivePlan(user),
    businessName: user.businessName || "",
    businessCategory: user.businessCategory || "",
    businessDescription: user.businessDescription || "",
    businessAddress: user.businessAddress || "",
    businessWebsite: user.businessWebsite || "",
    businessHours: user.businessHours || "",
    businessVerified: !!user.businessVerified,
    businessActive: isBusinessActive(user),
  };
}

export function isBusinessActive(user: any): boolean {
  if (!user || user.accountType !== "business") return false;
  // Business features stop when the paid Business plan ends.
  return isBusinessPlan(user);
}

export default mongoose.model<IUser>("User", userSchema);
