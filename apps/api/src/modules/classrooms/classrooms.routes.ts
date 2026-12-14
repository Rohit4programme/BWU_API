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
import { createClassroomsService } from "./classrooms.service.js";

const createClassroomBodySchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(20).toUpperCase(),
  capacity: z.number().int().min(1),
  building: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
});

const updateClassroomBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    code: z.string().trim().min(2).max(20).toUpperCase().optional(),
    capacity: z.number().int().min(1).optional(),
    building: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });

const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export function createClassroomsRouter(deps: Deps): Router {
  const router = Router();
  const service = createClassroomsService(deps);

  const canRead = deps.requirePermission("classroom:read");
  const canManage = deps.requirePermission("classroom:manage");

  router.get(
    "/classrooms",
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
    "/classrooms/:id",
    deps.authenticate,
    canRead,
    validateParams(idParamSchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.get(id));
    }),
  );

  router.post(
    "/classrooms",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateBody(createClassroomBodySchema),
    handle(async (req, res) => {
      sendCreated(res, await service.create(bodyOf(req), principalOf(req)));
    }),
  );

  router.patch(
    "/classrooms/:id",
    deps.requireCsrf,
    deps.authenticate,
    canManage,
    validateParams(idParamSchema),
    validateBody(updateClassroomBodySchema),
    handle(async (req, res) => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.update(id, bodyOf(req), principalOf(req)));
    }),
  );

  router.post(
    "/classrooms/:id/archive",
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
