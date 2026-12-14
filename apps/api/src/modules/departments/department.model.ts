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

export interface DepartmentFields extends ActorFields, ArchiveFields, TimestampFields {
  name: string;
  code: string;
  headOfDepartment: Types.ObjectId | null;
  description: string | null;
}

const departmentSchema = new Schema<DepartmentFields>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    code: { type: String, required: true, trim: true, uppercase: true, minlength: 2, maxlength: 20 },
    headOfDepartment: { type: "ObjectId", ref: "User", default: null },
    description: { type: String, default: null, trim: true, maxlength: 1000 },

    ...actorFields,
    ...archiveFields,
  },
  baseSchemaOptions,
);

departmentSchema.index({ code: 1 }, { unique: true, name: "uniq_department_code" });
departmentSchema.index({ status: 1, name: 1 }, { name: "department_status_name" });

export const DepartmentModel = model<DepartmentFields>("Department", departmentSchema, COLLECTIONS.departments);
