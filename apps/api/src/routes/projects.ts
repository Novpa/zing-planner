import { Router } from "express";
import { z } from "zod";
import { createProjectSchema, updateProjectSchema, type ProjectDTO } from "@orbit/shared";
import { prisma } from "../lib/prisma";
import { HttpError, parse } from "../lib/http";
import { requireAuth, requireRole } from "../middleware/auth";

const idParams = z.object({ id: z.string().min(1) });

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

projectsRouter.get("/", async (req, res) => {
  const includeArchived = req.query.archived === "1";
  const projects = await prisma.project.findMany({
    where: includeArchived ? {} : { archived: false },
    orderBy: { name: "asc" },
    include: { _count: { select: { tasks: { where: { status: { in: ["TODO", "IN_PROGRESS"] }, parentId: null } } } } },
  });
  const dto: ProjectDTO[] = projects.map(({ _count, createdAt: _c, ...p }) => ({ ...p, openTaskCount: _count.tasks }));
  res.json({ projects: dto });
});

projectsRouter.post("/", requireRole("ADMIN", "MANAGER"), async (req, res) => {
  const data = parse(createProjectSchema, req.body);
  const project = await prisma.project.create({ data });
  res.status(201).json({ project: { ...project, openTaskCount: 0 } });
});

projectsRouter.patch("/:id", requireRole("ADMIN", "MANAGER"), async (req, res) => {
  const { id } = parse(idParams, req.params);
  const data = parse(updateProjectSchema, req.body);
  if (!(await prisma.project.findUnique({ where: { id } }))) throw new HttpError(404, "Project not found", "not_found");
  const project = await prisma.project.update({ where: { id }, data });
  res.json({ project });
});
