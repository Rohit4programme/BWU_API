import { Schema, model } from "mongoose";

import {
  COLLECTIONS,
  actorFields,
  archiveFields,
  baseSchemaOptions,
  type ActorFields,
  type ArchiveFields,
  type TimestampFields,
  type Types,
} from "../../infra/db/schema-conventions.js";

export interface ClassroomFields extends ActorFields, ArchiveFields, TimestampFields {
  name: string;
  code: string;
  capacity: number;
  building: string;
  description: string | null;
}

const classroomSchema = new Schema<ClassroomFields>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    code: { type: String, required: true, trim: true, uppercase: true, minlength: 2, maxlength: 20 },
    capacity: { type: Number, required: true, min: 1 },
    building: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: null, trim: true, maxlength: 1000 },

    ...actorFields,
    ...archiveFields,
  },
  baseSchemaOptions,
);

classroomSchema.index({ code: 1 }, { unique: true, name: "uniq_classroom_code" });
classroomSchema.index({ status: 1, building: 1 }, { name: "classroom_status_building" });

export const ClassroomModel = model<ClassroomFields>("Classroom", classroomSchema, COLLECTIONS.classrooms);
