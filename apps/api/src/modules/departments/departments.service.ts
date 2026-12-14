import { Types } from "mongoose";

import { CACHE_GROUPS } from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import {
  conflict,
  invalidStateTransition,
  notFound,
} from "../../infra/errors/app-error.js";
import { toId } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import type { Deps } from "../module-deps.js";
import { DepartmentModel, type DepartmentFields } from "./department.model.js";

const DEPARTMENT_RESOURCE = "department";

interface DepartmentRow extends DepartmentFields {
  _id: Types.ObjectId;
}

export interface DepartmentDto {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly headOfDepartment: string | null;
  readonly description: string | null;
  readonly status: "active" | "archived";
  readonly archivedAt: string | null;
  readonly archivedBy: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DepartmentPage {
  readonly items: DepartmentDto[];
  readonly total: number;
}

export interface DepartmentsService {
  create(input: { name: string; code: string; headOfDepartment?: string | null; description?: string | null }, principal: AuthenticatedPrincipal): Promise<DepartmentDto>;
  update(id: string, input: Partial<{ name: string; code: string; headOfDepartment: string | null; description: string | null }>, principal: AuthenticatedPrincipal): Promise<DepartmentDto>;
  archive(id: string, principal: AuthenticatedPrincipal): Promise<DepartmentDto>;
  list(query: { page: number; pageSize: number; search?: string }): Promise<DepartmentPage>;
  get(id: string): Promise<DepartmentDto>;
}

export function createDepartmentsService(deps: Deps): DepartmentsService {
  const { logger, audit, cache } = deps;

  function oid(value: string | null | undefined): Types.ObjectId | null {
    if (!value || !Types.ObjectId.isValid(value)) return null;
    return new Types.ObjectId(value);
  }

  function serialise(row: DepartmentRow): DepartmentDto {
    return {
      id: toId(row._id),
      name: row.name,
      code: row.code,
      headOfDepartment: row.headOfDepartment ? toId(row.headOfDepartment) : null,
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

  async function getRow(id: string): Promise<DepartmentRow> {
    const objectId = oid(id);
    if (!objectId) throw notFound("Department", id);
    const row = await DepartmentModel.findById(objectId).lean<DepartmentRow | null>();
    if (!row) throw notFound("Department", id);
    return row;
  }
  async function create(
    input: { name: string; code: string; headOfDepartment?: string | null; description?: string | null },
    principal: AuthenticatedPrincipal,
  ): Promise<DepartmentDto> {
    const existing = await DepartmentModel.findOne({ code: input.code.toUpperCase() }).lean();
    if (existing) throw conflict("A department with this code already exists");

    const created = await DepartmentModel.create({
      name: input.name,
      code: input.code.trim().toUpperCase(),
      headOfDepartment: oid(input.headOfDepartment ?? null),
      description: input.description ?? null,
      createdBy: oid(principal.userId),
      updatedBy: oid(principal.userId),
    });

    await audit.recordStandalone({
      action: "department.created",
      resourceType: DEPARTMENT_RESOURCE,
      resourceId: toId(created._id),
      resourceLabel: created.name,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [
        { field: "name", before: null, after: created.name },
        { field: "code", before: null, after: created.code },
      ],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(created.toObject());
  }

  async function update(
    id: string,
    input: Partial<{ name: string; code: string; headOfDepartment: string | null; description: string | null }>,
    principal: AuthenticatedPrincipal,
  ): Promise<DepartmentDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") {
      throw invalidStateTransition("An archived department cannot be edited");
    }

    if (input.code !== undefined) {
      const code = input.code.trim().toUpperCase();
      const duplicate = await DepartmentModel.findOne({ code, _id: { $ne: existing._id } }).lean();
      if (duplicate) throw conflict("A department with this code already exists");
    }

    const patch: Record<string, unknown> = { updatedBy: oid(principal.userId) };
    if (input.name !== undefined) patch["name"] = input.name;
    if (input.code !== undefined) patch["code"] = input.code.trim().toUpperCase();
    if (input.headOfDepartment !== undefined) patch["headOfDepartment"] = oid(input.headOfDepartment);
    if (input.description !== undefined) patch["description"] = input.description ?? null;

    const updated = await DepartmentModel.findByIdAndUpdate(existing._id, { $set: patch }, {
      new: true,
    }).lean<DepartmentRow | null>();
    if (!updated) throw notFound("Department", id);

    await audit.recordStandalone({
      action: "department.updated",
      resourceType: DEPARTMENT_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.name,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: Object.keys(patch)
        .filter((field) => field !== "updatedBy")
        .map((field) => ({
          field,
          before: (existing as unknown as Record<string, unknown>)[field] ?? null,
          after: patch[field] ?? null,
        })),
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function archive(id: string, principal: AuthenticatedPrincipal): Promise<DepartmentDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") return serialise(existing);

    const updated = await DepartmentModel.findByIdAndUpdate(
      existing._id,
      {
        $set: {
          status: "archived",
          archivedAt: new Date(),
          archivedBy: oid(principal.userId),
          updatedBy: oid(principal.userId),
        },
      },
      { new: true },
    ).lean<DepartmentRow | null>();
    if (!updated) throw notFound("Department", id);

    await audit.recordStandalone({
      action: "department.archived",
      resourceType: DEPARTMENT_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.name,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "status", before: existing.status, after: "archived" }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function list(
    query: { page: number; pageSize: number; search?: string },
  ): Promise<DepartmentPage> {
    const page = Math.max(1, query.page);
    const pageSize = Math.min(200, Math.max(1, query.pageSize));

    const filter: Record<string, unknown> = {};
    if (query.search) {
      const pattern = new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter["$or"] = [{ name: pattern }, { code: pattern }];
    }

    const [result] = await DepartmentModel.aggregate<{
      rows: DepartmentRow[];
      total: Array<{ value: number }>;
    }>([
      { $match: filter },
      { $sort: { name: 1 } },
      {
        $facet: {
          rows: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }],
          total: [{ $count: "value" }],
        },
      },
    ]);

    const rows = result?.rows ?? [];
    const total = result?.total?.[0]?.value ?? 0;
    return { items: rows.map(serialise), total };
  }

  async function get(id: string): Promise<DepartmentDto> {
    const row = await getRow(id);
    return serialise(row);
  }

  logger.debug({ module: "departments" }, "departments service initialised");

  return {
    create,
    update,
    archive,
    list,
    get,
  };
}

