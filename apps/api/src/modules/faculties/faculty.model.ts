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

export interface FacultyFields extends ActorFields, ArchiveFields, TimestampFields {
  employeeId: string;
  fullName: string;
  email: string;
  departmentId: Types.ObjectId | null;
  designation: string | null;
}

const facultySchema = new Schema<FacultyFields>(
  {
    employeeId: { type: String, required: true, trim: true, uppercase: true, minlength: 2, maxlength: 40 },
    fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
    departmentId: { type: "ObjectId", ref: "Department", default: null },
    designation: { type: String, default: null, trim: true, maxlength: 120 },

    ...actorFields,
    ...archiveFields,
  },
  baseSchemaOptions,
);

facultySchema.index({ employeeId: 1 }, { unique: true, name: "uniq_faculty_employee_id" });
facultySchema.index({ email: 1 }, { unique: true, name: "uniq_faculty_email" });
facultySchema.index({ status: 1, departmentId: 1 }, { name: "faculty_status_department" });

export const FacultyModel = model<FacultyFields>("Faculty", facultySchema, COLLECTIONS.faculties);
