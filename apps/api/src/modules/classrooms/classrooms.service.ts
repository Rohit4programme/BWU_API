import { Types } from "mongoose";

import { CACHE_GROUPS } from "../../infra/cache/domains.js";
import { conflict, invalidStateTransition, notFound } from "../../infra/errors/app-error.js";
import { toId } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import type { Deps } from "../module-deps.js";
import { ClassroomModel, type ClassroomFields } from "./classroom.model.js";

const CLASSROOM_RESOURCE = "classroom";

interface ClassroomRow extends ClassroomFields {
  _id: Types.ObjectId;
}

export interface ClassroomDto {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly capacity: number;
  readonly building: string;
  readonly description: string | null;
  readonly status: "active" | "archived";
  readonly archivedAt: string | null;
  readonly archivedBy: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ClassroomPage {
  readonly items: ClassroomDto[];
  readonly total: number;
}

export interface ClassroomsService {
  create(input: { name: string; code: string; capacity: number; building: string; description?: string | null }, principal: AuthenticatedPrincipal): Promise<ClassroomDto>;
  update(id: string, input: Partial<{ name: string; code: string; capacity: number; building: string; description: string | null }>, principal: AuthenticatedPrincipal): Promise<ClassroomDto>;
  archive(id: string, principal: AuthenticatedPrincipal): Promise<ClassroomDto>;
  list(query: { page: number; pageSize: number; search?: string }): Promise<ClassroomPage>;
  get(id: string): Promise<ClassroomDto>;
}

export function createClassroomsService(deps: Deps): ClassroomsService {
  const { logger, audit, cache } = deps;

  function oid(value: string | null | undefined): Types.ObjectId | null {
    if (!value || !Types.ObjectId.isValid(value)) return null;
    return new Types.ObjectId(value);
  }

  function serialise(row: ClassroomRow): ClassroomDto {
    return {
      id: toId(row._id),
      name: row.name,
      code: row.code,
      capacity: row.capacity,
      building: row.building,
      description: row.description,
      status: row.status,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      archivedBy: row.archivedBy ? toId(row.archivedBy) : null,
      createdBy: row.createdBy ? toId(row.createdBy) : null,
      updatedBy: row.updatedBy ? toId(row.updatedBy) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function getRow(id: string): Promise<ClassroomRow> {
    const objectId = oid(id);
    if (!objectId) throw notFound("Classroom", id);
    const row = await ClassroomModel.findById(objectId).lean<ClassroomRow | null>();
    if (!row) throw notFound("Classroom", id);
    return row;
  }
  async function create(input: { name: string; code: string; capacity: number; building: string; description?: string | null }, principal: AuthenticatedPrincipal): Promise<ClassroomDto> {
    const existing = await ClassroomModel.findOne({ code: input.code.toUpperCase() }).lean();
    if (existing) throw conflict("A classroom with this code already exists");

    const created = await ClassroomModel.create({
      name: input.name,
      code: input.code.trim().toUpperCase(),
      capacity: input.capacity,
      building: input.building,
      description: input.description ?? null,
      createdBy: oid(principal.userId),
      updatedBy: oid(principal.userId),
    });

    await audit.recordStandalone({
      action: "classroom.created",
      resourceType: CLASSROOM_RESOURCE,
      resourceId: toId(created._id),
      resourceLabel: created.name,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "code", before: null, after: created.code }, { field: "capacity", before: null, after: created.capacity }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(created.toObject());
  }

  async function update(id: string, input: Partial<{ name: string; code: string; capacity: number; building: string; description: string | null }>, principal: AuthenticatedPrincipal): Promise<ClassroomDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") throw invalidStateTransition("An archived classroom cannot be edited");

    if (input.code !== undefined) {
      const code = input.code.trim().toUpperCase();
      const duplicate = await ClassroomModel.findOne({ code, _id: { $ne: existing._id } }).lean();
      if (duplicate) throw conflict("A classroom with this code already exists");
    }

    const patch: Record<string, unknown> = { updatedBy: oid(principal.userId) };
    if (input.name !== undefined) patch["name"] = input.name;
    if (input.code !== undefined) patch["code"] = input.code.trim().toUpperCase();
    if (input.capacity !== undefined) patch["capacity"] = input.capacity;
    if (input.building !== undefined) patch["building"] = input.building;
    if (input.description !== undefined) patch["description"] = input.description ?? null;

    const updated = await ClassroomModel.findByIdAndUpdate(existing._id, { $set: patch }, { new: true }).lean<ClassroomRow | null>();
    if (!updated) throw notFound("Classroom", id);

    await audit.recordStandalone({
      action: "classroom.updated",
      resourceType: CLASSROOM_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.name,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: Object.keys(patch).filter((field) => field !== "updatedBy").map((field) => ({ field, before: (existing as unknown as Record<string, unknown>)[field] ?? null, after: patch[field] ?? null })),
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function archive(id: string, principal: AuthenticatedPrincipal): Promise<ClassroomDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") return serialise(existing);

    const updated = await ClassroomModel.findByIdAndUpdate(existing._id, { $set: { status: "archived", archivedAt: new Date(), archivedBy: oid(principal.userId), updatedBy: oid(principal.userId) } }, { new: true }).lean<ClassroomRow | null>();
    if (!updated) throw notFound("Classroom", id);

    await audit.recordStandalone({
      action: "classroom.archived",
      resourceType: CLASSROOM_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.name,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "status", before: existing.status, after: "archived" }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function list(query: { page: number; pageSize: number; search?: string }): Promise<ClassroomPage> {
    const page = Math.max(1, query.page);
    const pageSize = Math.min(200, Math.max(1, query.pageSize));
    const filter: Record<string, unknown> = {};
    if (query.search) {
      const pattern = new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter["$or"] = [{ name: pattern }, { code: pattern }, { building: pattern }];
    }

    const [result] = await ClassroomModel.aggregate<{ rows: ClassroomRow[]; total: Array<{ value: number }> }>([
      { $match: filter },
      { $sort: { name: 1 } },
      { $facet: { rows: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }], total: [{ $count: "value" }] } },
    ]);
    const rows = result?.rows ?? [];
    const total = result?.total?.[0]?.value ?? 0;
    return { items: rows.map(serialise), total };
  }

  async function get(id: string): Promise<ClassroomDto> {
    const row = await getRow(id);
    return serialise(row);
  }

  logger.debug({ module: "classrooms" }, "classrooms service initialised");

  return { create, update, archive, list, get };
}

