import mongoose, { Document, Schema, Types } from "mongoose";

export interface IReport extends Document {
  _id: Types.ObjectId;
  reporter: Types.ObjectId;
  reported: Types.ObjectId;
  reason: string;
  createdAt: Date;
  updatedAt: Date;
}

const reportSchema = new Schema<IReport>(
  {
    reporter: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    reported: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    reason: { type: String, required: true },
  },
  { timestamps: true }
);

export default mongoose.model<IReport>("Report", reportSchema);
