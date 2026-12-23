import { Router, type Response } from 'express';
import { db } from '../db.js';
import { NOTIFICATION_TYPES } from '../constants/notificationTypes.js';
import {
  createNotification,
  createNotifications,
  filterActiveProjectRecipients,
} from '../services/notifications.js';
import {
  publishAfterCommit,
  type PendingStreamNotification,
} from '../services/notificationStream.js';
import { resolveTaskCompletedAt } from '../services/taskCompletion.js';
import {
  requireAuth,
  requirePasswordChanged,
  type AuthRequest,
} from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { can } from '../lib/permissions.js';
import {
  createTaskSchema,
  patchTaskSchema,
  changeTaskStatusSchema,
  listTasksQuerySchema,
  createTaskDependencySchema,
  createCommentSchema,
  patchCommentSchema,
  listCommentsQuerySchema,
} from '@imac/shared';
import {
  parseDateOnlyUtc,
  getKathmanduTodayDateString,
} from '../services/workLog.js';
import {
  resolveProjectAccess,
  isValidUuid,
  canEditTask,
} from '../services/projectAccess.js';
import {
  deleteAttachmentsInTx,
  unlinkStoredAttachmentFiles,
} from '../services/attachments.js';

export const tasksRouter = Router({ mergeParams: true });

tasksRouter.use(requireAuth);
tasksRouter.use(requirePasswordChanged);

/**
 * Validates whether a user is currently an active member of this project
 * with projectRole 'manager' or 'member' (not 'viewer').
 */
async function isValidActiveAssignee(projectId: string, userId: string): Promise<boolean> {
  const member = await db.projectMember.findUnique({
    where: {
      projectId_userId: { projectId, userId },
    },
    include: { user: true },
  });
  if (!member || !member.user.isActive) {
    return false;
  }
  return member.projectRole === 'manager' || member.projectRole === 'member';
}

/**
 * Traverses the dependency graph with row locking and a visited set up to maxDepth (50).
 * Returns true if a path exists from startTaskId to targetTaskId (indicating a cycle).
 * Throws DEPTH_LIMIT_EXCEEDED if depth >= 50.
 */
async function checkDependencyCycle(
  tx: any,
  startTaskId: string,
  targetTaskId: string,
  maxDepth = 50,
): Promise<boolean> {
  const visited = new Set<string>();
  const queue: { id: string; depth: number }[] = [{ id: startTaskId, depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.id === targetTaskId) {
      return true;
    }
    if (current.depth >= maxDepth) {
      throw new Error('DEPTH_LIMIT_EXCEEDED');
    }
    if (!visited.has(current.id)) {
      visited.add(current.id);
      const outgoingDeps = await tx.taskDependency.findMany({
        where: { taskId: current.id },
        select: { dependsOnTaskId: true },
      });
      for (const d of outgoingDeps) {
        if (!visited.has(d.dependsOnTaskId)) {
          queue.push({ id: d.dependsOnTaskId, depth: current.depth + 1 });
        }
      }
    }
  }
  return false;
}

/**
 * 1. GET /api/projects/:id/tasks
 * List tasks with filters and pagination.
 */
tasksRouter.get(
  '/',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:read')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const parseQuery = listTasksQuerySchema.safeParse(req.query);
    if (!parseQuery.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid query parameters',
        details: parseQuery.error.issues,
      });
    }

    const { status, assigneeUserId, milestoneId, parentTaskId, topLevelOnly, overdue, limit, cursor } =
      parseQuery.data;

    // Validate cursor belongs to this project if provided
    if (cursor) {
      const cursorTask = await db.task.findFirst({
        where: { id: cursor, projectId },
      });
      if (!cursorTask) {
        return res.status(400).json({
          error: 'invalid_cursor',
          message: 'Cursor not found in this project',
        });
      }
    }

    const where: any = { projectId };
    if (status) where.status = status;
    if (assigneeUserId) where.assigneeUserId = assigneeUserId;
    if (milestoneId) where.milestoneId = milestoneId;
    if (topLevelOnly) {
      where.parentTaskId = null;
    } else if (parentTaskId) {
      where.parentTaskId = parentTaskId;
    }

    if (overdue) {
      const todayStr = getKathmanduTodayDateString();
      const todayUtc = parseDateOnlyUtc(todayStr);
      where.dueDate = { lt: todayUtc };
      where.status = { not: 'done' };
    }

    const takeCount = limit + 1;
    const tasks = await db.task.findMany({
      where,
      take: takeCount,
      ...(cursor
        ? {
            cursor: { id: cursor },
            skip: 1,
          }
        : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        milestone: { select: { id: true, name: true, dueDate: true, completedAt: true } },
        _count: { select: { subtasks: true, comments: true } },
      },
    });

    const hasMore = tasks.length > limit;
    const items = hasMore ? tasks.slice(0, limit) : tasks;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.id : null;

    // Fetch active project members to populate assigneeIsProjectMember
    const projectMembers = await db.projectMember.findMany({
      where: { projectId },
      select: { userId: true },
    });
    const memberIds = new Set(projectMembers.map((m) => m.userId));

    const formattedItems = items.map((t) => ({
      ...t,
      assigneeIsProjectMember: t.assigneeUserId ? memberIds.has(t.assigneeUserId) : false,
    }));

    return res.status(200).json({
      items: formattedItems,
      nextCursor,
      hasMore,
    });
  }),
);

/**
 * 2. POST /api/projects/:id/tasks
 * Create task.
 */
tasksRouter.post(
  '/',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    if (!canEditTask(access.projectRole, access.isSystemAdmin!, 'create', null, req.user!.id)) {
      return res.status(403).json({ error: 'forbidden', message: 'Viewers cannot create tasks' });
    }

    const parseResult = createTaskSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid task data',
        details: parseResult.error.issues,
      });
    }

    const data = parseResult.data;

    // Validate parentTaskId belongs to this project (404 if not), then 1-level rule (400)
    if (data.parentTaskId) {
      const parentTask = await db.task.findUnique({
        where: { id: data.parentTaskId },
      });
      if (!parentTask || parentTask.projectId !== projectId) {
        return res.status(404).json({
          error: 'not_found',
          message: 'Parent task not found in this project',
        });
      }
      if (parentTask.parentTaskId !== null) {
        return res.status(400).json({
          error: 'invalid_subtask_nesting',
          message: 'Subtasks can only be one level deep',
        });
      }
    }

    // Validate milestoneId belongs to this project (400)
    if (data.milestoneId) {
      const milestone = await db.milestone.findUnique({
        where: { id: data.milestoneId },
      });
      if (!milestone || milestone.projectId !== projectId) {
        return res.status(400).json({
          error: 'invalid_milestone',
          message: 'Milestone does not belong to this project',
        });
      }
    }

    // Validate assigneeUserId is active member with manager or member role (400)
    if (data.assigneeUserId) {
      const valid = await isValidActiveAssignee(projectId, data.assigneeUserId);
      if (!valid) {
        return res.status(400).json({
          error: 'invalid_assignee',
          message: 'Assignee must be an active project member with role manager or member',
        });
      }
    }

    const pendingNotifications: PendingStreamNotification[] = [];

    const result = await db.$transaction(async (tx) => {
      const task = await tx.task.create({
        data: {
          projectId,
          title: data.title,
          description: data.description ?? null,
          dueDate: data.dueDate ? parseDateOnlyUtc(data.dueDate) : null,
          estimatedHours: data.estimatedHours ?? null,
          assigneeUserId: data.assigneeUserId ?? null,
          milestoneId: data.milestoneId ?? null,
          parentTaskId: data.parentTaskId ?? null,
          status: 'todo',
          createdByUserId: req.user!.id,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'task.created',
          entityType: 'task',
          entityId: task.id,
          afterSnapshot: {
            title: task.title,
            status: task.status,
            dueDate: task.dueDate,
            estimatedHours: task.estimatedHours,
            milestoneId: task.milestoneId,
            parentTaskId: task.parentTaskId,
          },
          ipAddress: req.ip,
        },
      });

      if (data.assigneeUserId) {
        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'task.assigned',
            entityType: 'task',
            entityId: task.id,
            afterSnapshot: {
              assigneeUserId: data.assigneeUserId,
            },
            ipAddress: req.ip,
          },
        });

        const createdNotif = await createNotification(tx, {
          userId: data.assigneeUserId,
          actorUserId: req.user!.id,
          type: NOTIFICATION_TYPES.TASK_ASSIGNED,
          entityType: 'task',
          entityId: task.id,
          projectId,
          payload: {
            taskId: task.id,
            taskTitle: task.title,
            projectId,
            actorUserId: req.user!.id,
          },
        });
        if (createdNotif) {
          pendingNotifications.push({
            userId: data.assigneeUserId,
            notificationId: createdNotif.id,
          });
        }
      }

      return task;
    });

    await publishAfterCommit(pendingNotifications);

    return res.status(201).json({
      ...result,
      assigneeIsProjectMember: result.assigneeUserId ? true : false,
    });
  }),
);

/**
 * 3. GET /api/projects/:id/tasks/:taskId
 * Task detail.
 */
/**
 * 2a. GET /api/projects/:id/tasks/overdue
 * List overdue tasks (dueDate < today in Asia/Kathmandu and status != 'done').
 * Placed BEFORE /:taskId to prevent path parameter collision.
 */
tasksRouter.get(
  '/overdue',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:read')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const limitParam = req.query['limit'] ? parseInt(req.query['limit'] as string, 10) : 50;
    const limit = Number.isInteger(limitParam) && limitParam >= 1 && limitParam <= 100 ? limitParam : 50;
    const cursor = req.query['cursor'] as string | undefined;

    if (cursor && !isValidUuid(cursor)) {
      return res.status(400).json({ error: 'validation_error', message: 'Invalid cursor format' });
    }

    const todayStr = getKathmanduTodayDateString();
    const todayUtc = parseDateOnlyUtc(todayStr);

    const where: any = {
      projectId,
      status: { not: 'done' },
      dueDate: { lt: todayUtc },
    };

    if (cursor) {
      const cursorTask = await db.task.findFirst({
        where: { id: cursor, ...where },
      });
      if (!cursorTask) {
        return res.status(400).json({ error: 'invalid_cursor', message: 'Cursor not found in overdue tasks' });
      }
    }

    const takeCount = limit + 1;
    const tasks = await db.task.findMany({
      where,
      take: takeCount,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        milestone: { select: { id: true, name: true } },
        assigneeUser: { select: { id: true, displayName: true, username: true } },
      },
    });

    const hasMore = tasks.length > limit;
    const items = hasMore ? tasks.slice(0, limit) : tasks;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.id : null;

    return res.status(200).json({
      items,
      nextCursor,
      hasMore,
    });
  }),
);

/**
 * 2b. GET /api/projects/:id/tasks/blocked
 * List blocked tasks (status == 'blocked').
 * Placed BEFORE /:taskId to prevent path parameter collision.
 */
tasksRouter.get(
  '/blocked',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:read')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const limitParam = req.query['limit'] ? parseInt(req.query['limit'] as string, 10) : 50;
    const limit = Number.isInteger(limitParam) && limitParam >= 1 && limitParam <= 100 ? limitParam : 50;
    const cursor = req.query['cursor'] as string | undefined;

    if (cursor && !isValidUuid(cursor)) {
      return res.status(400).json({ error: 'validation_error', message: 'Invalid cursor format' });
    }

    const where: any = {
      projectId,
      status: 'blocked',
    };

    if (cursor) {
      const cursorTask = await db.task.findFirst({
        where: { id: cursor, ...where },
      });
      if (!cursorTask) {
        return res.status(400).json({ error: 'invalid_cursor', message: 'Cursor not found in blocked tasks' });
      }
    }

    const takeCount = limit + 1;
    const tasks = await db.task.findMany({
      where,
      take: takeCount,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        milestone: { select: { id: true, name: true } },
        assigneeUser: { select: { id: true, displayName: true, username: true } },
      },
    });

    const hasMore = tasks.length > limit;
    const items = hasMore ? tasks.slice(0, limit) : tasks;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.id : null;

    return res.status(200).json({
      items,
      nextCursor,
      hasMore,
    });
  }),
);

tasksRouter.get(
  '/:taskId',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:read')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const taskId = req.params['taskId'] as string;
    if (!isValidUuid(taskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
      include: {
        milestone: true,
        subtasks: {
          orderBy: { createdAt: 'asc' },
        },
        dependencies: {
          include: {
            dependsOnTask: {
              select: { id: true, title: true, status: true, dueDate: true },
            },
          },
        },
        dependentOnMe: {
          include: {
            task: {
              select: { id: true, title: true, status: true, dueDate: true },
            },
          },
        },
        _count: {
          select: { comments: true },
        },
      },
    });

    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    let assigneeIsProjectMember = false;
    if (task.assigneeUserId) {
      const isMember = await db.projectMember.findUnique({
        where: {
          projectId_userId: { projectId, userId: task.assigneeUserId },
        },
      });
      assigneeIsProjectMember = !!isMember;
    }

    return res.status(200).json({
      ...task,
      commentCount: task._count.comments,
      assigneeIsProjectMember,
    });
  }),
);

/**
 * 4. PATCH /api/projects/:id/tasks/:taskId
 * Edit task.
 */
tasksRouter.patch(
  '/:taskId',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const taskId = req.params['taskId'] as string;
    if (!isValidUuid(taskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    if (!canEditTask(access.projectRole, access.isSystemAdmin!, 'edit', task, req.user!.id)) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'You do not have permission to edit this task',
      });
    }

    const parseResult = patchTaskSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid task update data',
        details: parseResult.error.issues,
      });
    }

    const data = parseResult.data;

    // Amendment 1: Validate assigneeUserId only when present in body AND different from stored value
    if (data.assigneeUserId !== undefined && data.assigneeUserId !== null && data.assigneeUserId !== task.assigneeUserId) {
      const valid = await isValidActiveAssignee(projectId, data.assigneeUserId);
      if (!valid) {
        return res.status(400).json({
          error: 'invalid_assignee',
          message: 'Assignee must be an active project member with role manager or member',
        });
      }
    }

    // Amendment 1: Validate milestoneId only when present in body AND different from stored value
    if (data.milestoneId !== undefined && data.milestoneId !== null && data.milestoneId !== task.milestoneId) {
      const milestone = await db.milestone.findUnique({
        where: { id: data.milestoneId },
      });
      if (!milestone || milestone.projectId !== projectId) {
        return res.status(400).json({
          error: 'invalid_milestone',
          message: 'Milestone does not belong to this project',
        });
      }
    }

    const updateData: any = {};
    if (data.title !== undefined) updateData.title = data.title;
    if (data.description !== undefined) updateData.description = data.description;
    if (data.dueDate !== undefined) {
      updateData.dueDate = data.dueDate ? parseDateOnlyUtc(data.dueDate) : null;
    }
    if (data.estimatedHours !== undefined) updateData.estimatedHours = data.estimatedHours;
    if (data.assigneeUserId !== undefined) updateData.assigneeUserId = data.assigneeUserId;
    if (data.milestoneId !== undefined) updateData.milestoneId = data.milestoneId;

    const pendingNotifications: PendingStreamNotification[] = [];

    const updated = await db.$transaction(async (tx) => {
      const u = await tx.task.update({
        where: { id: taskId },
        data: updateData,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'task.updated',
          entityType: 'task',
          entityId: u.id,
          beforeSnapshot: {
            title: task.title,
            dueDate: task.dueDate,
            estimatedHours: task.estimatedHours,
            milestoneId: task.milestoneId,
          },
          afterSnapshot: {
            title: u.title,
            dueDate: u.dueDate,
            estimatedHours: u.estimatedHours,
            milestoneId: u.milestoneId,
          },
          ipAddress: req.ip,
        },
      });

      if (data.assigneeUserId !== undefined && data.assigneeUserId !== task.assigneeUserId) {
        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'task.assigned',
            entityType: 'task',
            entityId: u.id,
            beforeSnapshot: { assigneeUserId: task.assigneeUserId },
            afterSnapshot: { assigneeUserId: u.assigneeUserId },
            ipAddress: req.ip,
          },
        });

        if (data.assigneeUserId !== null) {
          const createdNotif = await createNotification(tx, {
            userId: data.assigneeUserId,
            actorUserId: req.user!.id,
            type: NOTIFICATION_TYPES.TASK_ASSIGNED,
            entityType: 'task',
            entityId: u.id,
            projectId,
            payload: {
              taskId: u.id,
              taskTitle: u.title,
              projectId,
              actorUserId: req.user!.id,
            },
          });
          if (createdNotif) {
            pendingNotifications.push({
              userId: data.assigneeUserId,
              notificationId: createdNotif.id,
            });
          }
        }
      }

      return u;
    });

    await publishAfterCommit(pendingNotifications);

    let assigneeIsProjectMember = false;
    if (updated.assigneeUserId) {
      const isMember = await db.projectMember.findUnique({
        where: {
          projectId_userId: { projectId, userId: updated.assigneeUserId },
        },
      });
      assigneeIsProjectMember = !!isMember;
    }

    return res.status(200).json({
      ...updated,
      assigneeIsProjectMember,
    });
  }),
);

/**
 * 4b. DELETE /api/projects/:id/tasks/:taskId
 * Delete a task.
 * Managers of this project and system_admin only.
 * Plain members and viewers get 403 forbidden.
 * Non-members get 404. Malformed UUID gets 404. Foreign task gets 404.
 * Cascade behavior:
 * - Subtasks deleted (onDelete: Cascade on parentTaskId)
 * - Time logs have taskId set to null (onDelete: SetNull on TimeLog.taskId)
 * - Comments and task dependencies cascade delete
 * Audited without description in same transaction.
 */
tasksRouter.delete(
  '/:taskId',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    if (!access.isManager && !access.isSystemAdmin) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Only project managers or system_admin can delete tasks',
      });
    }

    const taskId = req.params['taskId'] as string;
    if (!isValidUuid(taskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const removedStoredNames = await db.$transaction(async (tx) => {
      // Find subtasks to count them and their cascading comments
      const subtasks = await tx.task.findMany({
        where: { parentTaskId: taskId },
        select: { id: true },
      });
      const subtaskIds = subtasks.map((s: { id: string }) => s.id);
      const allTaskIds = [taskId, ...subtaskIds];

      const subtaskCount = subtasks.length;
      const commentCount = await tx.comment.count({
        where: { taskId: { in: allTaskIds } },
      });

      const deletedAttachmentStoredNames = await deleteAttachmentsInTx(tx, 'task', allTaskIds);

      await tx.task.delete({
        where: { id: taskId },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'task.deleted',
          entityType: 'task',
          entityId: taskId,
          ipAddress: req.ip,
          beforeSnapshot: {
            title: task.title,
            projectId,
            subtaskCount,
            commentCount,
          },
        },
      });

      return deletedAttachmentStoredNames;
    });

    await unlinkStoredAttachmentFiles(removedStoredNames);

    return res.status(200).json({ ok: true, deletedTaskId: taskId });
  }),
);

/**
 * 5. POST /api/projects/:id/tasks/:taskId/status
 * Change task status.
 */
tasksRouter.post(
  '/:taskId/status',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const taskId = req.params['taskId'] as string;
    if (!isValidUuid(taskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    if (!canEditTask(access.projectRole, access.isSystemAdmin!, 'changeStatus', task, req.user!.id)) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'You do not have permission to change status of this task',
      });
    }

    const parseResult = changeTaskStatusSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid task status data',
        details: parseResult.error.issues,
      });
    }

    const { status: toStatus } = parseResult.data;
    if (toStatus === task.status) {
      return res.status(400).json({
        error: 'same_status',
        message: 'Task is already in this status',
      });
    }

    const isManagerOrAdmin = access.isManager || access.isSystemAdmin;
    const warnings: string[] = [];
    if (toStatus === 'done') {
      // Check tasks this task depends on (Amendment 10 & Step 10f)
      const blockingDeps = await db.taskDependency.findMany({
        where: { taskId },
        include: { dependsOnTask: true },
      });
      const hasOpenDep = blockingDeps.some((d) => d.dependsOnTask.status !== 'done');
      if (hasOpenDep) {
        if (!isManagerOrAdmin) {
          return res.status(409).json({
            error: 'open_dependency',
            message: 'Cannot mark task done while prerequisite dependencies are open',
          });
        }
        warnings.push('open_dependency');
      }

      // Check unfinished subtasks
      const unfinishedSubtasks = await db.task.findMany({
        where: { parentTaskId: taskId, status: { not: 'done' } },
      });
      if (unfinishedSubtasks.length > 0) {
        warnings.push('open_subtasks');
      }
    }

    const pendingNotifications: PendingStreamNotification[] = [];

    const result = await db.$transaction(async (tx) => {
      if (toStatus === 'done') {
        const txBlockingDeps = await tx.taskDependency.findMany({
          where: { taskId },
          include: { dependsOnTask: true },
        });
        const txHasOpenDep = txBlockingDeps.some((d) => d.dependsOnTask.status !== 'done');
        if (txHasOpenDep) {
          if (!isManagerOrAdmin) {
            return { openDependency: true };
          }
          if (!warnings.includes('open_dependency')) {
            warnings.push('open_dependency');
          }
        }
      }

      const nextCompletedAt = resolveTaskCompletedAt(
        task.status,
        toStatus,
        task.completedAt
      );

      const updateRes = await tx.task.updateMany({
        where: {
          id: taskId,
          projectId,
          status: task.status,
        },
        data: {
          status: toStatus,
          completedAt: nextCompletedAt,
        },
      });

      if (updateRes.count === 0) {
        return { conflict: true };
      }

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'task.status_changed',
          entityType: 'task',
          entityId: taskId,
          beforeSnapshot: { status: task.status },
          afterSnapshot: { status: toStatus },
          ipAddress: req.ip,
        },
      });

      const eligibleRecipients = await filterActiveProjectRecipients(tx, projectId, [
        task.assigneeUserId,
        task.createdByUserId,
      ]);

      const createdNotifs = await createNotifications(
        tx,
        eligibleRecipients.map((recipientId) => ({
          userId: recipientId,
          actorUserId: req.user!.id,
          type: NOTIFICATION_TYPES.TASK_STATUS_CHANGED,
          entityType: 'task',
          entityId: taskId,
          projectId,
          payload: {
            taskId,
            taskTitle: task.title,
            projectId,
            fromStatus: task.status,
            toStatus,
            actorUserId: req.user!.id,
          },
        }))
      );
      for (const n of createdNotifs) {
        pendingNotifications.push({ userId: n.userId, notificationId: n.id });
      }

      return { success: true };
    });

    if (result.openDependency) {
      return res.status(409).json({
        error: 'open_dependency',
        message: 'Cannot mark task done while prerequisite dependencies are open',
      });
    }

    if (result.conflict) {
      return res.status(409).json({
        error: 'conflict_retry',
        message: 'Task status was modified concurrently, please retry',
      });
    }

    await publishAfterCommit(pendingNotifications);

    return res.status(200).json({
      taskId,
      status: toStatus,
      warnings,
    });
  }),
);

/**
 * 6. POST /api/projects/:id/tasks/:taskId/dependencies
 * Add dependency.
 */
tasksRouter.post(
  '/:taskId/dependencies',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const taskId = req.params['taskId'] as string;
    if (!isValidUuid(taskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    // Amendment 4: canEditTask manageDependencies
    if (!canEditTask(access.projectRole, access.isSystemAdmin!, 'manageDependencies', task, req.user!.id)) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'You do not have permission to manage dependencies on this task',
      });
    }

    const parseResult = createTaskDependencySchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid dependency data',
        details: parseResult.error.issues,
      });
    }

    const { dependsOnTaskId } = parseResult.data;

    // Self dependency
    if (taskId === dependsOnTaskId) {
      return res.status(400).json({
        error: 'self_dependency',
        message: 'A task cannot depend on itself',
      });
    }

    // Target task check
    const targetTask = await db.task.findUnique({
      where: { id: dependsOnTaskId },
    });
    if (!targetTask || targetTask.projectId !== projectId) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Dependent task not found in this project',
      });
    }

    try {
      const dep = await db.$transaction(async (tx) => {
        // Amendment 3: Project row lock before cycle check
        await tx.$queryRaw`SELECT "id" FROM "Project" WHERE "id" = ${projectId} FOR UPDATE`;

        // Check cycle: adding (taskId -> dependsOnTaskId), check if dependsOnTaskId already reaches taskId
        const isCycle = await checkDependencyCycle(tx, dependsOnTaskId, taskId, 50);
        if (isCycle) {
          throw new Error('CYCLE_DETECTED');
        }

        const created = await tx.taskDependency.create({
          data: {
            taskId,
            dependsOnTaskId,
          },
        });

        await tx.auditLog.create({
          data: {
            actorUserId: req.user!.id,
            action: 'task_dependency.added',
            entityType: 'task',
            entityId: taskId,
            afterSnapshot: { dependsOnTaskId },
            ipAddress: req.ip,
          },
        });

        return created;
      });

      return res.status(201).json(dep);
    } catch (err: any) {
      if (err.message === 'CYCLE_DETECTED' || err.message === 'DEPTH_LIMIT_EXCEEDED') {
        return res.status(400).json({
          error: 'dependency_cycle',
          message: 'Adding this dependency would create a cycle or exceed maximum graph depth',
        });
      }
      if (err?.code === 'P2002') {
        return res.status(409).json({
          error: 'duplicate_dependency',
          message: 'Dependency already exists',
        });
      }
      throw err;
    }
  }),
);

/**
 * 7. DELETE /api/projects/:id/tasks/:taskId/dependencies/:dependsOnTaskId
 * Remove dependency.
 */
tasksRouter.delete(
  '/:taskId/dependencies/:dependsOnTaskId',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const taskId = req.params['taskId'] as string;
    const dependsOnTaskId = req.params['dependsOnTaskId'] as string;

    if (!isValidUuid(taskId) || !isValidUuid(dependsOnTaskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    if (!canEditTask(access.projectRole, access.isSystemAdmin!, 'manageDependencies', task, req.user!.id)) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'You do not have permission to manage dependencies on this task',
      });
    }

    const targetTask = await db.task.findUnique({
      where: { id: dependsOnTaskId },
    });
    if (!targetTask || targetTask.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Dependent task not found' });
    }

    const dep = await db.taskDependency.findUnique({
      where: {
        taskId_dependsOnTaskId: { taskId, dependsOnTaskId },
      },
    });
    if (!dep) {
      return res.status(404).json({ error: 'not_found', message: 'Dependency not found' });
    }

    await db.$transaction(async (tx) => {
      await tx.taskDependency.delete({
        where: {
          taskId_dependsOnTaskId: { taskId, dependsOnTaskId },
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'task_dependency.removed',
          entityType: 'task',
          entityId: taskId,
          beforeSnapshot: { dependsOnTaskId },
          ipAddress: req.ip,
        },
      });
    });

    return res.status(200).json({ success: true });
  }),
);

/**
 * 8. GET /api/projects/:id/tasks/:taskId/comments
 * List comments.
 */
tasksRouter.get(
  '/:taskId/comments',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'task:read')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const taskId = req.params['taskId'] as string;
    if (!isValidUuid(taskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const parseQuery = listCommentsQuerySchema.safeParse(req.query);
    if (!parseQuery.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid comment query parameters',
        details: parseQuery.error.issues,
      });
    }

    const { limit, cursor } = parseQuery.data;

    // Amendment 11: Cursor belongs to this taskId check
    if (cursor) {
      const cursorComment = await db.comment.findFirst({
        where: { id: cursor, taskId },
      });
      if (!cursorComment) {
        return res.status(400).json({
          error: 'invalid_cursor',
          message: 'Cursor not found in this task',
        });
      }
    }

    const takeCount = limit + 1;
    const isSystemAdmin = req.user!.systemRole === 'system_admin';

    const comments = await db.comment.findMany({
      where: { taskId },
      take: takeCount,
      ...(cursor
        ? {
            cursor: { id: cursor },
            skip: 1,
          }
        : {}),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        authorUser: {
          select: {
            id: true,
            displayName: true,
            username: true,
            systemRole: isSystemAdmin,
          },
        },
      },
    });

    const hasMore = comments.length > limit;
    const items = hasMore ? comments.slice(0, limit) : comments;
    const nextCursor = hasMore && items.length > 0 ? items[items.length - 1]!.id : null;

    return res.status(200).json({
      items,
      nextCursor,
      hasMore,
    });
  }),
);

/**
 * 9. POST /api/projects/:id/tasks/:taskId/comments
 * Add comment. Project members and managers (not viewers).
 */
tasksRouter.post(
  '/:taskId/comments',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'comment:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    if (access.projectRole === 'viewer') {
      return res.status(403).json({ error: 'forbidden', message: 'Project viewers cannot comment' });
    }

    const taskId = req.params['taskId'] as string;
    if (!isValidUuid(taskId)) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const parseResult = createCommentSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid comment data',
        details: parseResult.error.issues,
      });
    }

    const { body } = parseResult.data;
    const isSystemAdmin = req.user!.systemRole === 'system_admin';

    const comment = await db.$transaction(async (tx) => {
      const c = await tx.comment.create({
        data: {
          taskId,
          authorUserId: req.user!.id,
          body,
        },
        include: {
          authorUser: {
            select: {
              id: true,
              displayName: true,
              username: true,
              systemRole: isSystemAdmin,
            },
          },
        },
      });

      // No comment body in audit snapshots
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'comment.created',
          entityType: 'comment',
          entityId: c.id,
          afterSnapshot: { taskId },
          ipAddress: req.ip,
        },
      });

      return c;
    });

    return res.status(201).json(comment);
  }),
);

/**
 * 10. PATCH /api/projects/:id/tasks/:taskId/comments/:commentId
 * Edit comment. Author only.
 */
tasksRouter.patch(
  '/:taskId/comments/:commentId',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'comment:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    const taskId = req.params['taskId'] as string;
    const commentId = req.params['commentId'] as string;

    if (!isValidUuid(taskId) || !isValidUuid(commentId)) {
      return res.status(404).json({ error: 'not_found', message: 'Comment not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const comment = await db.comment.findUnique({
      where: { id: commentId },
    });
    if (!comment || comment.taskId !== taskId) {
      return res.status(404).json({ error: 'not_found', message: 'Comment not found' });
    }

    if (access.projectRole === 'viewer') {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Viewers cannot edit comments',
      });
    }

    // Author check
    if (comment.authorUserId !== req.user!.id) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Only the author may edit this comment',
      });
    }

    const parseResult = patchCommentSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid comment update data',
        details: parseResult.error.issues,
      });
    }

    const { body } = parseResult.data;
    const isSystemAdmin = req.user!.systemRole === 'system_admin';

    const updated = await db.$transaction(async (tx) => {
      const u = await tx.comment.update({
        where: { id: commentId },
        data: { body },
        include: {
          authorUser: {
            select: {
              id: true,
              displayName: true,
              username: true,
              systemRole: isSystemAdmin,
            },
          },
        },
      });

      // Amendment 8: Audit comment edits as comment.edited without the body
      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'comment.edited',
          entityType: 'comment',
          entityId: commentId,
          afterSnapshot: { taskId },
          ipAddress: req.ip,
        },
      });

      return u;
    });

    return res.status(200).json(updated);
  }),
);


/**
 * 11. DELETE /api/projects/:id/tasks/:taskId/comments/:commentId
 * Delete comment.
 * Comment author, project manager of this project, or system_admin.
 * Viewers refused (403). Non-author member without manager role refused (403).
 * Non-members get 404. Malformed UUID gets 404. Foreign comment/task gets 404.
 * Audited without comment body in same transaction.
 */
tasksRouter.delete(
  '/:taskId/comments/:commentId',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    if (!can(req.user!, 'comment:write')) {
      return res.status(403).json({ error: 'forbidden', message: 'Insufficient permissions' });
    }

    const projectId = req.params['id'] as string;
    const access = await resolveProjectAccess(projectId, req.user!);
    if (access.notFound) {
      return res.status(404).json({ error: 'not_found', message: access.message ?? 'Project not found' });
    }

    if (access.projectRole === 'viewer') {
      return res.status(403).json({ error: 'forbidden', message: 'Viewers cannot delete comments' });
    }

    const taskId = req.params['taskId'] as string;
    const commentId = req.params['commentId'] as string;

    if (!isValidUuid(taskId) || !isValidUuid(commentId)) {
      return res.status(404).json({ error: 'not_found', message: 'Comment not found' });
    }

    const task = await db.task.findUnique({
      where: { id: taskId },
    });
    if (!task || task.projectId !== projectId) {
      return res.status(404).json({ error: 'not_found', message: 'Task not found' });
    }

    const comment = await db.comment.findUnique({
      where: { id: commentId },
    });
    if (!comment || comment.taskId !== taskId) {
      return res.status(404).json({ error: 'not_found', message: 'Comment not found' });
    }

    const isAuthor = comment.authorUserId === req.user!.id;
    const isManager = access.isManager;
    const isSystemAdmin = access.isSystemAdmin;

    if (!isAuthor && !isManager && !isSystemAdmin) {
      return res.status(403).json({
        error: 'forbidden',
        message: 'Only the comment author, project manager, or system admin can delete this comment',
      });
    }

    await db.$transaction(async (tx) => {
      await tx.comment.delete({
        where: { id: commentId },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: req.user!.id,
          action: 'comment.deleted',
          entityType: 'comment',
          entityId: commentId,
          ipAddress: req.ip,
          beforeSnapshot: {
            taskId,
            projectId,
          },
        },
      });
    });

    return res.status(200).json({ ok: true, deletedCommentId: commentId });
  }),
);
