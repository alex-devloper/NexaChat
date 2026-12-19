import mongoose, { Document, Schema, Types } from "mongoose";

export interface IFcmToken extends Document {
  _id: Types.ObjectId;
  user: Types.ObjectId;
  token: string;
  userAgent?: string;
  createdAt: Date;
  updatedAt: Date;
}

const fcmTokenSchema = new Schema<IFcmToken>(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    token: { type: String, required: true, unique: true },
    userAgent: { type: String, default: "" },
  },
  { timestamps: true }
);

export default mongoose.model<IFcmToken>("FcmToken", fcmTokenSchema);
