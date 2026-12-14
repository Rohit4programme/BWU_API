import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";

import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import {
  bodyOf,
  idParamSchema,
  paramsOf,
  validateBody,
  validateParams,
} from "../../infra/http/validate.js";
import { principalOf, type Deps } from "../module-deps.js";
import { createExamsService } from "./exams.service.js";

const createExamBodySchema = z.object({
  courseOfferingId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Not a valid identifier"),
  title: z.string().trim().min(2).max(160),
  date: z.string().datetime({ offset: true }),
  durationMinutes: z.number().int().min(1).max(480),
  venue: z.string().trim().max(160).nullable().optional(),
  maxMarks: z.number().int().min(0),
});

const updateExamBodySchema = z
  .object({
    courseOfferingId: z.string().regex(/^[0-9a-fA-F]{24}$/, "Not a valid identifier").optional(),
    title: z.string().trim().min(2).max(160).optional(),
    date: z.string().datetime({ offset: true }).optional(),
    durationMinutes: z.number().int().min(1).max(480).optional(),
    venue: z.string().trim().max(160).nullable().optional(),
    maxMarks: z.number().int().min(0).optional(),
    status: z.enum(["draft", "published", "archived"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createExamsRouter(deps: Deps): Router {
  const router = Router();
  const service = createExamsService(deps);

  const canRead = deps.requirePermission("exam:read");
  const canManage = deps.requirePermission("exam:manage");

  router.get(
    "/exams",
    deps.authenticate,
    canRead,
    handle(async (req, res) => {
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 25)));
      const search = typeof req.query.search === "string" ? req.query.search : undefined;
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const result = await service.list({ page, pageSize, search, status });
      sendPaginated(
        res,
        result.items,
        { page, pageSize, total: result.total, totalPages: Math.ceil(result.total / pageSize), hasNextPage: page * pageSize < result.total, hasPreviousPage: page > 1 },
        { search, status },
      );
    }),
  );

  router.get(
    "/exams/:id",
    deps.authenticate,
    canRead,
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.get(id));
    }),
  );

  router.post(
    "/exams",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateBody(createExamBodySchema),
    handle(async (req, res) => {
      sendCreated(res, await service.create(bodyOf(req), principalOf(req)));
    }),
  );

  router.patch(
    "/exams/:id",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    validateBody(updateExamBodySchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.update(id, bodyOf(req), principalOf(req)));
    }),
  );

  router.post(
    "/exams/:id/publish",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.publish(id, principalOf(req)));
    }),
  );

  router.post(
    "/exams/:id/archive",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.archive(id, principalOf(req)));
    }),
  );

  return router;
}
