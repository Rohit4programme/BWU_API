import { Types } from "mongoose";

import { CACHE_GROUPS } from "../../infra/cache/domains.js";
import { conflict, invalidStateTransition, notFound } from "../../infra/errors/app-error.js";
import { toId } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import type { Deps } from "../module-deps.js";
import { ExamModel, type ExamFields } from "./exam.model.js";

const EXAM_RESOURCE = "exam";

interface ExamRow extends ExamFields {
  _id: Types.ObjectId;
}

export interface ExamDto {
  readonly id: string;
  readonly courseOfferingId: string;
  readonly title: string;
  readonly date: string;
  readonly durationMinutes: number;
  readonly venue: string | null;
  readonly maxMarks: number;
  readonly status: "draft" | "published" | "archived";
  readonly archivedAt: string | null;
  readonly archivedBy: string | null;
  readonly createdBy: string | null;
  readonly updatedBy: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExamPage {
  readonly items: ExamDto[];
  readonly total: number;
}

export interface ExamsService {
  create(input: { courseOfferingId: string; title: string; date: string; durationMinutes: number; venue?: string | null; maxMarks: number }, principal: AuthenticatedPrincipal): Promise<ExamDto>;
  update(id: string, input: Partial<{ courseOfferingId: string; title: string; date: string; durationMinutes: number; venue: string | null; maxMarks: number; status: "draft" | "published" | "archived" }>, principal: AuthenticatedPrincipal): Promise<ExamDto>;
  archive(id: string, principal: AuthenticatedPrincipal): Promise<ExamDto>;
  list(query: { page: number; pageSize: number; search?: string; status?: string }): Promise<ExamPage>;
  get(id: string): Promise<ExamDto>;
  publish(id: string, principal: AuthenticatedPrincipal): Promise<ExamDto>;
}

export function createExamsService(deps: Deps): ExamsService {
  const { logger, audit, cache } = deps;

  function oid(value: string | null | undefined): Types.ObjectId | null {
    if (!value || !Types.ObjectId.isValid(value)) return null;
    return new Types.ObjectId(value);
  }

  function serialise(row: ExamRow): ExamDto {
    return {
      id: toId(row._id),
      courseOfferingId: toId(row.courseOfferingId),
      title: row.title,
      date: row.date.toISOString(),
      durationMinutes: row.durationMinutes,
      venue: row.venue,
      maxMarks: row.maxMarks,
      status: row.status,
      archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
      archivedBy: row.archivedBy ? toId(row.archivedBy) : null,
      createdBy: row.createdBy ? toId(row.createdBy) : null,
      updatedBy: row.updatedBy ? toId(row.updatedBy) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async function getRow(id: string): Promise<ExamRow> {
    const objectId = oid(id);
    if (!objectId) throw notFound("Exam", id);
    const row = await ExamModel.findById(objectId).lean<ExamRow | null>();
    if (!row) throw notFound("Exam", id);
    return row;
  }
  async function create(input: { courseOfferingId: string; title: string; date: string; durationMinutes: number; venue?: string | null; maxMarks: number }, principal: AuthenticatedPrincipal): Promise<ExamDto> {
    if (!oid(input.courseOfferingId)) throw notFound("Course offering", input.courseOfferingId);

    const created = await ExamModel.create({
      courseOfferingId: oid(input.courseOfferingId)!,
      title: input.title,
      date: new Date(input.date),
      durationMinutes: input.durationMinutes,
      venue: input.venue ?? null,
      maxMarks: input.maxMarks,
      status: "draft",
      createdBy: oid(principal.userId),
      updatedBy: oid(principal.userId),
    });

    await audit.recordStandalone({
      action: "exam.created",
      resourceType: EXAM_RESOURCE,
      resourceId: toId(created._id),
      resourceLabel: created.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "title", before: null, after: created.title }, { field: "status", before: null, after: created.status }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(created.toObject());
  }

  async function update(id: string, input: Partial<{ courseOfferingId: string; title: string; date: string; durationMinutes: number; venue: string | null; maxMarks: number; status: "draft" | "published" | "archived" }>, principal: AuthenticatedPrincipal): Promise<ExamDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") throw invalidStateTransition("An archived exam cannot be edited");

    const patch: Record<string, unknown> = { updatedBy: oid(principal.userId) };
    if (input.courseOfferingId !== undefined) patch["courseOfferingId"] = oid(input.courseOfferingId);
    if (input.title !== undefined) patch["title"] = input.title;
    if (input.date !== undefined) patch["date"] = new Date(input.date);
    if (input.durationMinutes !== undefined) patch["durationMinutes"] = input.durationMinutes;
    if (input.venue !== undefined) patch["venue"] = input.venue ?? null;
    if (input.maxMarks !== undefined) patch["maxMarks"] = input.maxMarks;
    if (input.status !== undefined) patch["status"] = input.status;

    const updated = await ExamModel.findByIdAndUpdate(existing._id, { $set: patch }, { new: true }).lean<ExamRow | null>();
    if (!updated) throw notFound("Exam", id);

    await audit.recordStandalone({
      action: "exam.updated",
      resourceType: EXAM_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: Object.keys(patch).filter((field) => field !== "updatedBy").map((field) => ({ field, before: (existing as unknown as Record<string, unknown>)[field] ?? null, after: patch[field] ?? null })),
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function publish(id: string, principal: AuthenticatedPrincipal): Promise<ExamDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") throw invalidStateTransition("An archived exam cannot be published");
    if (existing.status === "published") return serialise(existing);

    const updated = await ExamModel.findByIdAndUpdate(existing._id, { $set: { status: "published", updatedBy: oid(principal.userId) } }, { new: true }).lean<ExamRow | null>();
    if (!updated) throw notFound("Exam", id);

    await audit.recordStandalone({
      action: "exam.published",
      resourceType: EXAM_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "status", before: existing.status, after: "published" }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function archive(id: string, principal: AuthenticatedPrincipal): Promise<ExamDto> {
    const existing = await getRow(id);
    if (existing.status === "archived") return serialise(existing);

    const updated = await ExamModel.findByIdAndUpdate(existing._id, { $set: { status: "archived", archivedAt: new Date(), archivedBy: oid(principal.userId), updatedBy: oid(principal.userId) } }, { new: true }).lean<ExamRow | null>();
    if (!updated) throw notFound("Exam", id);

    await audit.recordStandalone({
      action: "exam.archived",
      resourceType: EXAM_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "status", before: existing.status, after: "archived" }],
    });
    await cache.invalidate({ groups: [CACHE_GROUPS.settings] });
    return serialise(updated);
  }

  async function list(query: { page: number; pageSize: number; search?: string; status?: string }): Promise<ExamPage> {
    const page = Math.max(1, query.page);
    const pageSize = Math.min(200, Math.max(1, query.pageSize));
    const filter: Record<string, unknown> = {};
    if (query.status) filter["status"] = query.status;
    if (query.search) {
      const pattern = new RegExp(query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter["title"] = pattern;
    }

    const [result] = await ExamModel.aggregate<{ rows: ExamRow[]; total: Array<{ value: number }> }>([
      { $match: filter },
      { $sort: { date: 1 } },
      { $facet: { rows: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }], total: [{ $count: "value" }] } },
    ]);
    const rows = result?.rows ?? [];
    const total = result?.total?.[0]?.value ?? 0;
    return { items: rows.map(serialise), total };
  }

  async function get(id: string): Promise<ExamDto> {
    const row = await getRow(id);
    return serialise(row);
  }

  logger.debug({ module: "exams" }, "exams service initialised");

  return { create, update, archive, list, get, publish };
}

