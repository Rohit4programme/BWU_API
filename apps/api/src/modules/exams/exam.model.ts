import { Schema, model } from "mongoose";

import {
  COLLECTIONS,
  actorFields,
  baseSchemaOptions,
  type ActorFields,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";

export interface ExamFields extends ActorFields, TimestampFields {
  courseOfferingId: Types.ObjectId;
  title: string;
  date: Date;
  durationMinutes: number;
  venue: string | null;
  maxMarks: number;
  status: "draft" | "published" | "archived";
  archivedAt: Date | null;
  archivedBy: Types.ObjectId | null;
  archiveReason: string | null;
}

const examSchema = new Schema<ExamFields>(
  {
    courseOfferingId: { type: "ObjectId", ref: "CourseOffering", required: true },
    title: { type: String, required: true, trim: true, minlength: 2, maxlength: 160 },
    date: { type: Date, required: true },
    durationMinutes: { type: Number, required: true, min: 1, max: 480 },
    venue: { type: String, default: null, trim: true, maxlength: 160 },
    maxMarks: { type: Number, required: true, min: 0 },
    status: { type: String, required: true, enum: ["draft", "published", "archived"], default: "draft" },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: "ObjectId", ref: "User", default: null },
    archiveReason: { type: String, default: null, maxlength: 500 },

    ...actorFields,
  },
  baseSchemaOptions,
);

examSchema.index({ courseOfferingId: 1, date: 1 }, { name: "exam_offering_date" });
examSchema.index({ status: 1, date: 1 }, { name: "exam_status_date" });

export const ExamModel = model<ExamFields>("Exam", examSchema, COLLECTIONS.exams);
