import { Types } from "mongoose";

import { CACHE_GROUPS } from "../../infra/cache/domains.js";
import { conflict, invalidStateTransition, notFound } from "../../infra/errors/app-error.js";
import { toId } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import type { Deps } from "../module-deps.js";
import { FacultyModel, type FacultyFields } from "./faculty.model.js";

const FACULTY_RESOURCE = "faculty";

interface FacultyRow extends FacultyFields {
  _id: Types.ObjectId;
}

export interface FacultyDto {
  readonly id: string;
  readonly employeeId: string;
  readonly fullName: string;
  readonly email: string;
  readonly departmentId: string | null;
  readonly designation: string | null;
  readonly status: "active" | "archived";
  readonly archivedAt: string | null;
  readonly archivedBy: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface FacultyPage {
  readonly items: FacultyDto[];
  readonly total: number;
}

export interface FacultiesService {
  create(input: { employeeId: string; fullName: string; email: string; departmentId?: string | null; designation?: string | null }, principal: AuthenticatedPrincipal): Promise<FacultyDto>;
  update(id: string, input: Partial<{ employeeId: string; fullName: string; email: string; departmentId: string | null; designation: string | null }>, principal: AuthenticatedPrincipal): Promise<FacultyDto>;
  archive(id: string, principal: AuthenticatedPrincipal): Promise<FacultyDto>;
  list(query: { page: number; pageSize: number; search?: string }): Promise<FacultyPage>;
  get(id: string): Promise<FacultyDto>;
}

export function createFacultiesService(deps: Deps): FacultiesService {
  const { logger, audit, cache } = deps;

  function oid(value: string | null | undefined): Types.ObjectId | null {
    if (!value || !Types.ObjectId.isValid(value)) return null;
    return new Types.ObjectId(value);
  }

  function serialise(row: FacultyRow): FacultyDto {
    return {
      id: toId(row._id),
      employeeId: row.employeeId,
      fullName: row.fullName,
      email: row.email,
      departmentId: row.departmentId ? toId(row.departmentId) : null,
      designation: row.designation,
      status: row.status,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      archivedBy: row.archivedBy ? toId(row.archivedBy) : null,
      createdBy: row.createdBy ? toId(row.createdBy) : null,
      updatedBy: row.updatedBy ? toId(row.updatedBy) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function getRow(id: string): Promise<FacultyRow> {
    const objectId = oid(id);
    if (!objectId) throw notFound("Faculty", id);
    const row = await FacultyModel.findById(objectId).lean<FacultyRow | null>();
    if (!row) throw notFound("Faculty", id);
    return row;
  }
  async function create(input: { employeeId: string; fullName: string; email: string; departmentId?: string | null; designation?: string | null }, principal: AuthenticatedPrincipal): Promise<FacultyDto> {
    const existing = await FacultyModel.findOne({ $or: [{ employeeId: input.employeeId.toUpperCase() }, { email: input.email.toLowerCase().trim() }] }).lean();
    if (existing) throw conflict("A faculty member with this employee ID or email already exists");

    const created = await FacultyModel.create({
      employeeId: input.employeeId.trim().toUpperCase(),
      fullName: input.fullName,
      email: input.email.toLowerCase().trim(),
      departmentId: oid(input.departmentId ?? null),
      designation: input.designation ?? null,
      createdBy: oid(principal.userId),
      updatedBy: oid(principal.userId),
    });

    await audit.recordStandalone({
      action: "faculty.created",
      resourceType: FACULTY_RESOURCE,
      resourceId: toId(created._id),
      resourceLabel: created.fullName,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "employeeId", before: null, after: created.employeeId }, { field: "email", before: null, after: created.email }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(created.toObject());
  }

  async function update(id: string, input: Partial<{ employeeId: string; fullName: string; email: string; departmentId: string | null; designation: string | null }>, principal: AuthenticatedPrincipal): Promise<FacultyDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") throw invalidStateTransition("An archived faculty member cannot be edited");

    if (input.employeeId !== undefined || input.email !== undefined) {
      const or: Record<string, unknown>[] = [];
      if (input.employeeId !== undefined) or.push({ employeeId: input.employeeId.toUpperCase() });
      if (input.email !== undefined) or.push({ email: input.email.toLowerCase().trim() });
      const duplicate = await FacultyModel.findOne({ $or: or, _id: { $ne: existing._id } }).lean();
      if (duplicate) throw conflict("A faculty member with this employee ID or email already exists");
    }

    const patch: Record<string, unknown> = { updatedBy: oid(principal.userId) };
    if (input.employeeId !== undefined) patch["employeeId"] = input.employeeId.trim().toUpperCase();
    if (input.fullName !== undefined) patch["fullName"] = input.fullName;
    if (input.email !== undefined) patch["email"] = input.email.toLowerCase().trim();
    if (input.departmentId !== undefined) patch["departmentId"] = oid(input.departmentId);
    if (input.designation !== undefined) patch["designation"] = input.designation ?? null;

    const updated = await FacultyModel.findByIdAndUpdate(existing._id, { $set: patch }, { new: true }).lean<FacultyRow | null>();
    if (!updated) throw notFound("Faculty", id);

    await audit.recordStandalone({
      action: "faculty.updated",
      resourceType: FACULTY_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.fullName,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: Object.keys(patch).filter((field) => field !== "updatedBy").map((field) => ({ field, before: (existing as unknown as Record<string, unknown>)[field] ?? null, after: patch[field] ?? null })),
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function archive(id: string, principal: AuthenticatedPrincipal): Promise<FacultyDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") return serialise(existing);

    const updated = await FacultyModel.findByIdAndUpdate(existing._id, { $set: { status: "archived", archivedAt: new Date(), archivedBy: oid(principal.userId), updatedBy: oid(principal.userId) } }, { new: true }).lean<FacultyRow | null>();
    if (!updated) throw notFound("Faculty", id);

    await audit.recordStandalone({
      action: "faculty.archived",
      resourceType: FACULTY_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.fullName,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "status", before: existing.status, after: "archived" }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function list(query: { page: number; pageSize: number; search?: string }): Promise<FacultyPage> {
    const page = Math.max(1, query.page);
    const pageSize = Math.min(200, Math.max(1, query.pageSize));
    const filter: Record<string, unknown> = {};
    if (query.search) {
      const pattern = new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter["$or"] = [{ fullName: pattern }, { employeeId: pattern }, { email: pattern }];
    }

    const [result] = await FacultyModel.aggregate<{ rows: FacultyRow[]; total: Array<{ value: number }> }>([
      { $match: filter },
      { $sort: { fullName: 1 } },
      { $facet: { rows: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }], total: [{ $count: "value" }] } },
    ]);
    const rows = result?.rows ?? [];
    const total = result?.total?.[0]?.value ?? 0;
    return { items: rows.map(serialise), total };
  }

  async function get(id: string): Promise<FacultyDto> {
    const row = await getRow(id);
    return serialise(row);
  }

  logger.debug({ module: "faculties" }, "faculties service initialised");

  return { create, update, archive, list, get };
}

