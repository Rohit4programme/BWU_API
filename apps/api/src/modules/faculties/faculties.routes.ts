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
import { createFacultiesService } from "./faculties.service.js";

const createFacultyBodySchema = z.object({
  employeeId: z.string().trim().min(2).max(40).toUpperCase(),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().email().trim().toLowerCase().max(254),
  departmentId: z.string().nullable().optional(),
  designation: z.string().trim().max(120).nullable().optional(),
});

const updateFacultyBodySchema = z
  .object({
    employeeId: z.string().trim().min(2).max(40).toUpperCase().optional(),
    fullName: z.string().trim().min(2).max(120).optional(),
    email: z.string().email().trim().toLowerCase().max(254).optional(),
    departmentId: z.string().nullable().optional(),
    designation: z.string().trim().max(120).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createFacultiesRouter(deps: Deps): Router {
  const router = Router();
  const service = createFacultiesService(deps);

  const canRead = deps.requirePermission("faculty:read");
  const canManage = deps.requirePermission("faculty:manage");

  router.get(
    "/faculties",
    deps.authenticate,
    canRead,
    handle(async (req, res) => {
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 25)));
      const search = typeof req.query.search === "string" ? req.query.search : undefined;
      const result = await service.list({ page, pageSize, search });
      sendPaginated(
        res,
        result.items,
        { page, pageSize, total: result.total, totalPages: Math.ceil(result.total / pageSize), hasNextPage: page * pageSize < result.total, hasPreviousPage: page > 1 },
        { search },
      );
    }),
  );

  router.get(
    "/faculties/:id",
    deps.authenticate,
    canRead,
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.get(id));
    }),
  );

  router.post(
    "/faculties",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateBody(createFacultyBodySchema),
    handle(async (req, res) => {
      sendCreated(res, await service.create(bodyOf(req), principalOf(req)));
    }),
  );

  router.patch(
    "/faculties/:id",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    validateBody(updateFacultyBodySchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.update(id, bodyOf(req), principalOf(req)));
    }),
  );

  router.post(
    "/faculties/:id/archive",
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
