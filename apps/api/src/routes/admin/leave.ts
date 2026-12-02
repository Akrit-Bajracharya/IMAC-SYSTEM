import { Router } from 'express';
import {
  createLeaveTypeSchema,
  updateLeaveTypeSchema,
  createHolidaySchema,
  updateHolidaySchema,
  allocateLeaveBalanceSchema,
  adjustLeaveBalanceSchema,
  type CreateLeaveTypeInput,
  type UpdateLeaveTypeInput,
  type CreateHolidayInput,
  type UpdateHolidayInput,
  type AllocateLeaveBalanceInput,
  type AdjustLeaveBalanceInput,
} from '@imac/shared';
import { db } from '../../db.js';
import { createAuditEntry } from '../../services/auditLog.js';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
  type AuthRequest,
} from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { isValidUuid } from '../../services/projectAccess.js';
import {
  applyBalanceAdjustment,
  computeRemainingDays,
  formatHoliday,
  formatLeaveBalance,
  formatLeaveType,
  fromHundredths,
  getKathmanduYearDateRange,
  parseCalendarDateUtc,
  parseStrictYearQuery,
  toHundredths,
} from '../../services/leave.js';

export const adminLeaveRouter = Router();

adminLeaveRouter.use(requireAuth);
adminLeaveRouter.use(requirePasswordChanged);

function leaveTypeAuditSnapshot(lt: ReturnType<typeof formatLeaveType>) {
  return {
    code: lt.code,
    name: lt.name,
    paid: lt.paid,
    annualAllowanceDays: lt.annualAllowanceDays,
    accrualMode: lt.accrualMode,
    carryOverMaxDays: lt.carryOverMaxDays,
    requiresDocumentAfterDays: lt.requiresDocumentAfterDays,
    allowsHalfDay: lt.allowsHalfDay,
    preventNegativeBalance: lt.preventNegativeBalance,
    active: lt.active,
  };
}

// ── 1. Leave Types (system_admin & hr_admin only) ─────────────────────────────

adminLeaveRouter.get(
  '/types',
  requirePermission('leaveType:read'),
  asyncHandler(async (req: AuthRequest, res) => {
    for (const key of Object.keys(req.query)) {
      if (key !== 'active') {
        return res.status(400).json({
          error: 'validation_error',
          message: `Unsupported query parameter: ${key}`,
        });
      }
    }

    let activeFilter: boolean | undefined;
    if (req.query['active'] !== undefined) {
      const raw = req.query['active'];
      if (raw === 'true') activeFilter = true;
      else if (raw === 'false') activeFilter = false;
      else {
        return res.status(400).json({
          error: 'validation_error',
          message: 'Query parameter "active" must be "true" or "false"',
        });
      }
    }

    const rows = await db.leaveType.findMany({
      where: activeFilter !== undefined ? { active: activeFilter } : undefined,
      orderBy: [{ code: 'asc' }],
    });

    return res.status(200).json({
      items: rows.map((r) => formatLeaveType(r)),
    });
  })
);

adminLeaveRouter.post(
  '/types',
  requirePermission('leaveType:manage'),
  validate(createLeaveTypeSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const input = req.body as CreateLeaveTypeInput;

    const existing = await db.leaveType.findUnique({
      where: { code: input.code },
    });
    if (existing) {
      return res.status(409).json({
        error: 'conflict',
        message: 'A leave type with this code already exists',
      });
    }

    const created = await db.leaveType.create({
      data: {
        code: input.code,
        name: input.name,
        paid: input.paid,
        annualAllowanceDays: input.annualAllowanceDays,
        accrualMode: input.accrualMode,
        carryOverMaxDays: input.carryOverMaxDays,
        requiresDocumentAfterDays: input.requiresDocumentAfterDays ?? null,
        allowsHalfDay: input.allowsHalfDay,
        preventNegativeBalance: input.preventNegativeBalance,
        active: input.active,
      },
    });

    const formatted = formatLeaveType(created);

    await createAuditEntry({
      actorUserId: req.user?.id,
      action: 'leave_type.created',
      entityType: 'LeaveType',
      entityId: created.id,
      ipAddress: req.ip,
      afterSnapshot: leaveTypeAuditSnapshot(formatted),
    });

    return res.status(201).json({ leaveType: formatted });
  })
);

adminLeaveRouter.patch(
  '/types/:id',
  requirePermission('leaveType:manage'),
  validate(updateLeaveTypeSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid leaveTypeId format',
      });
    }

    const input = req.body as UpdateLeaveTypeInput;
    const existing = await db.leaveType.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Leave type not found',
      });
    }

    const existingFormatted = formatLeaveType(existing);
    const mergedAnnual =
      input.annualAllowanceDays !== undefined
        ? input.annualAllowanceDays
        : existingFormatted.annualAllowanceDays;
    const mergedCarryOver =
      input.carryOverMaxDays !== undefined
        ? input.carryOverMaxDays
        : existingFormatted.carryOverMaxDays;

    if (toHundredths(mergedCarryOver) > toHundredths(mergedAnnual)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Carry-over max days cannot exceed annual allowance days',
      });
    }

    if (input.code && input.code !== existing.code) {
      const conflict = await db.leaveType.findUnique({
        where: { code: input.code },
      });
      if (conflict) {
        return res.status(409).json({
          error: 'conflict',
          message: 'A leave type with this code already exists',
        });
      }
    }

    const updated = await db.leaveType.update({
      where: { id },
      data: {
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.paid !== undefined ? { paid: input.paid } : {}),
        ...(input.annualAllowanceDays !== undefined
          ? { annualAllowanceDays: input.annualAllowanceDays }
          : {}),
        ...(input.accrualMode !== undefined ? { accrualMode: input.accrualMode } : {}),
        ...(input.carryOverMaxDays !== undefined
          ? { carryOverMaxDays: input.carryOverMaxDays }
          : {}),
        ...(input.requiresDocumentAfterDays !== undefined
          ? { requiresDocumentAfterDays: input.requiresDocumentAfterDays }
          : {}),
        ...(input.allowsHalfDay !== undefined ? { allowsHalfDay: input.allowsHalfDay } : {}),
        ...(input.preventNegativeBalance !== undefined
          ? { preventNegativeBalance: input.preventNegativeBalance }
          : {}),
        ...(input.active !== undefined ? { active: input.active } : {}),
      },
    });

    const updatedFormatted = formatLeaveType(updated);

    await createAuditEntry({
      actorUserId: req.user?.id,
      action: 'leave_type.updated',
      entityType: 'LeaveType',
      entityId: updated.id,
      ipAddress: req.ip,
      beforeSnapshot: leaveTypeAuditSnapshot(existingFormatted),
      afterSnapshot: leaveTypeAuditSnapshot(updatedFormatted),
    });

    return res.status(200).json({ leaveType: updatedFormatted });
  })
);

// ── 2. Holidays (system_admin & hr_admin only) ────────────────────────────────

adminLeaveRouter.get(
  '/holidays',
  requirePermission('holiday:manage'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseStrictYearQuery(req.query as Record<string, unknown>, ['year']);
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const { startDate, endExclusiveDate } = getKathmanduYearDateRange(parsed.year);
    const rows = await db.holiday.findMany({
      where: {
        date: {
          gte: startDate,
          lt: endExclusiveDate,
        },
      },
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });

    return res.status(200).json({
      year: parsed.year,
      items: rows.map((r) => formatHoliday(r)),
    });
  })
);

adminLeaveRouter.post(
  '/holidays',
  requirePermission('holiday:manage'),
  validate(createHolidaySchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const input = req.body as CreateHolidayInput;
    const dateObj = parseCalendarDateUtc(input.date);

    const existing = await db.holiday.findFirst({
      where: { date: dateObj, name: input.name },
    });
    if (existing) {
      return res.status(409).json({
        error: 'conflict',
        message: 'A holiday with this date and name already exists',
      });
    }

    const created = await db.holiday.create({
      data: {
        date: dateObj,
        name: input.name,
        optional: input.optional,
      },
    });

    const formatted = formatHoliday(created);

    await createAuditEntry({
      actorUserId: req.user?.id,
      action: 'holiday.created',
      entityType: 'Holiday',
      entityId: created.id,
      ipAddress: req.ip,
      afterSnapshot: {
        date: formatted.date,
        name: formatted.name,
        optional: formatted.optional,
      },
    });

    return res.status(201).json({ holiday: formatted });
  })
);

adminLeaveRouter.patch(
  '/holidays/:id',
  requirePermission('holiday:manage'),
  validate(updateHolidaySchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid holidayId format',
      });
    }

    const input = req.body as UpdateHolidayInput;
    const existing = await db.holiday.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Holiday not found',
      });
    }

    const nextDate = input.date !== undefined ? parseCalendarDateUtc(input.date) : existing.date;
    const nextName = input.name !== undefined ? input.name : existing.name;

    if (input.date !== undefined || input.name !== undefined) {
      const conflict = await db.holiday.findFirst({
        where: {
          date: nextDate,
          name: nextName,
          id: { not: id },
        },
      });
      if (conflict) {
        return res.status(409).json({
          error: 'conflict',
          message: 'A holiday with this date and name already exists',
        });
      }
    }

    const beforeFormatted = formatHoliday(existing);

    const updated = await db.holiday.update({
      where: { id },
      data: {
        ...(input.date !== undefined ? { date: nextDate } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.optional !== undefined ? { optional: input.optional } : {}),
      },
    });

    const afterFormatted = formatHoliday(updated);

    await createAuditEntry({
      actorUserId: req.user?.id,
      action: 'holiday.updated',
      entityType: 'Holiday',
      entityId: updated.id,
      ipAddress: req.ip,
      beforeSnapshot: {
        date: beforeFormatted.date,
        name: beforeFormatted.name,
        optional: beforeFormatted.optional,
      },
      afterSnapshot: {
        date: afterFormatted.date,
        name: afterFormatted.name,
        optional: afterFormatted.optional,
      },
    });

    return res.status(200).json({ holiday: afterFormatted });
  })
);

adminLeaveRouter.delete(
  '/holidays/:id',
  requirePermission('holiday:manage'),
  asyncHandler(async (req: AuthRequest, res) => {
    const { id } = req.params;
    if (!isValidUuid(id)) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid holidayId format',
      });
    }

    const existing = await db.holiday.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Holiday not found',
      });
    }

    const beforeFormatted = formatHoliday(existing);

    await db.holiday.delete({ where: { id } });

    await createAuditEntry({
      actorUserId: req.user?.id,
      action: 'holiday.deleted',
      entityType: 'Holiday',
      entityId: id,
      ipAddress: req.ip,
      beforeSnapshot: {
        date: beforeFormatted.date,
        name: beforeFormatted.name,
        optional: beforeFormatted.optional,
      },
    });

    return res.status(200).json({ ok: true, id });
  })
);

// ── 3. Leave Balances & Adjustments (system_admin & hr_admin only) ────────────

adminLeaveRouter.get(
  '/balances',
  requirePermission('leaveBalance:readAll'),
  asyncHandler(async (req: AuthRequest, res) => {
    const parsed = parseStrictYearQuery(
      req.query as Record<string, unknown>,
      ['year', 'employeeProfileId', 'leaveTypeId']
    );
    if (!parsed.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: parsed.message,
      });
    }

    const rawEmpId = req.query['employeeProfileId'];
    const rawTypeId = req.query['leaveTypeId'];

    if (rawEmpId !== undefined && (typeof rawEmpId !== 'string' || !isValidUuid(rawEmpId))) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid employeeProfileId query parameter',
      });
    }

    if (rawTypeId !== undefined && (typeof rawTypeId !== 'string' || !isValidUuid(rawTypeId))) {
      return res.status(400).json({
        error: 'validation_error',
        message: 'Invalid leaveTypeId query parameter',
      });
    }

    const rows = await db.leaveBalance.findMany({
      where: {
        year: parsed.year,
        ...(rawEmpId ? { employeeProfileId: rawEmpId } : {}),
        ...(rawTypeId ? { leaveTypeId: rawTypeId } : {}),
      },
      include: {
        leaveType: true,
        employeeProfile: {
          select: {
            id: true,
            employeeCode: true,
            department: true,
            jobTitle: true,
            user: {
              select: {
                id: true,
                username: true,
                displayName: true,
                systemRole: true,
                isActive: true,
              },
            },
          },
        },
      },
      orderBy: [{ employeeProfileId: 'asc' }, { leaveType: { code: 'asc' } }],
    });

    return res.status(200).json({
      year: parsed.year,
      items: rows.map((r) => ({
        ...formatLeaveBalance(r),
        employeeProfile: r.employeeProfile,
      })),
    });
  })
);

adminLeaveRouter.post(
  '/balances/allocate',
  requirePermission('leaveBalance:adjust'),
  validate(allocateLeaveBalanceSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const input = req.body as AllocateLeaveBalanceInput;

    const [profile, leaveType] = await Promise.all([
      db.employeeProfile.findUnique({ where: { id: input.employeeProfileId } }),
      db.leaveType.findUnique({ where: { id: input.leaveTypeId } }),
    ]);

    if (!profile) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Employee profile not found',
      });
    }
    if (!leaveType) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Leave type not found',
      });
    }

    const result = await db.$transaction(async (tx) => {
      const existing = await tx.leaveBalance.findUnique({
        where: {
          employeeProfileId_leaveTypeId_year: {
            employeeProfileId: input.employeeProfileId,
            leaveTypeId: input.leaveTypeId,
            year: input.year,
          },
        },
      });

      const oldAllocated = existing ? fromHundredths(toHundredths(existing.allocated)) : 0;
      const oldAdjusted = existing ? fromHundredths(toHundredths(existing.adjusted)) : 0;
      const oldUsed = existing ? fromHundredths(toHundredths(existing.used)) : 0;
      const newRemaining = computeRemainingDays(input.allocated, oldAdjusted, oldUsed);

      if (leaveType.preventNegativeBalance && toHundredths(newRemaining) < 0) {
        return { error: 'negative_balance_not_allowed' as const };
      }

      const saved = await tx.leaveBalance.upsert({
        where: {
          employeeProfileId_leaveTypeId_year: {
            employeeProfileId: input.employeeProfileId,
            leaveTypeId: input.leaveTypeId,
            year: input.year,
          },
        },
        create: {
          employeeProfileId: input.employeeProfileId,
          leaveTypeId: input.leaveTypeId,
          year: input.year,
          allocated: input.allocated,
          used: 0,
          adjusted: 0,
        },
        update: {
          allocated: input.allocated,
        },
        include: { leaveType: true },
      });

      return { saved, oldAllocated, existing: Boolean(existing) };
    });

    if ('error' in result) {
      return res.status(400).json({
        error: 'negative_balance_not_allowed',
        message: 'This leave type does not allow a negative remaining balance',
      });
    }

    const formatted = formatLeaveBalance(result.saved);

    await createAuditEntry({
      actorUserId: req.user?.id,
      action: 'leave_balance.allocated',
      entityType: 'LeaveBalance',
      entityId: result.saved.id,
      ipAddress: req.ip,
      beforeSnapshot: result.existing
        ? {
            employeeProfileId: profile.id,
            employeeCode: profile.employeeCode,
            leaveTypeId: leaveType.id,
            leaveTypeCode: leaveType.code,
            leaveTypeName: leaveType.name,
            year: input.year,
            allocated: result.oldAllocated,
          }
        : null,
      afterSnapshot: {
        employeeProfileId: profile.id,
        employeeCode: profile.employeeCode,
        leaveTypeId: leaveType.id,
        leaveTypeCode: leaveType.code,
        leaveTypeName: leaveType.name,
        year: input.year,
        allocated: formatted.allocated,
        used: formatted.used,
        adjusted: formatted.adjusted,
        remaining: formatted.remaining,
      },
    });

    return res.status(200).json({ balance: formatted });
  })
);

adminLeaveRouter.post(
  '/balances/adjust',
  requirePermission('leaveBalance:adjust'),
  validate(adjustLeaveBalanceSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const input = req.body as AdjustLeaveBalanceInput;

    const [profile, leaveType] = await Promise.all([
      db.employeeProfile.findUnique({ where: { id: input.employeeProfileId } }),
      db.leaveType.findUnique({ where: { id: input.leaveTypeId } }),
    ]);

    if (!profile) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Employee profile not found',
      });
    }
    if (!leaveType) {
      return res.status(404).json({
        error: 'not_found',
        message: 'Leave type not found',
      });
    }

    const txResult = await db.$transaction(async (tx) => {
      const existing = await tx.leaveBalance.findUnique({
        where: {
          employeeProfileId_leaveTypeId_year: {
            employeeProfileId: input.employeeProfileId,
            leaveTypeId: input.leaveTypeId,
            year: input.year,
          },
        },
      });

      const oldAllocated = existing ? existing.allocated : 0;
      const oldAdjusted = existing ? existing.adjusted : 0;
      const oldUsed = existing ? existing.used : 0;

      const calc = applyBalanceAdjustment({
        allocated: oldAllocated,
        adjusted: oldAdjusted,
        used: oldUsed,
        direction: input.direction,
        amount: input.amount,
      });

      // Amendment C: Refuse negative remaining balance ONLY if the leave type flag says so
      if (leaveType.preventNegativeBalance && toHundredths(calc.newRemaining) < 0) {
        return { error: 'negative_balance_not_allowed' as const };
      }

      // Amendment C: Adjust endpoint changes ONLY "adjusted" (never "used" or "allocated")
      const saved = await tx.leaveBalance.upsert({
        where: {
          employeeProfileId_leaveTypeId_year: {
            employeeProfileId: input.employeeProfileId,
            leaveTypeId: input.leaveTypeId,
            year: input.year,
          },
        },
        create: {
          employeeProfileId: input.employeeProfileId,
          leaveTypeId: input.leaveTypeId,
          year: input.year,
          allocated: 0,
          used: 0,
          adjusted: calc.newAdjusted,
        },
        update: {
          adjusted: calc.newAdjusted,
        },
        include: { leaveType: true },
      });

      return { saved, calc };
    });

    if ('error' in txResult) {
      return res.status(400).json({
        error: 'negative_balance_not_allowed',
        message: 'Adjustment would result in a negative remaining balance for this leave type',
      });
    }

    const formatted = formatLeaveBalance(txResult.saved);

    await createAuditEntry({
      actorUserId: req.user?.id,
      action: 'leave_balance.adjusted',
      entityType: 'LeaveBalance',
      entityId: txResult.saved.id,
      ipAddress: req.ip,
      beforeSnapshot: {
        employeeProfileId: profile.id,
        employeeCode: profile.employeeCode,
        leaveTypeId: leaveType.id,
        leaveTypeCode: leaveType.code,
        leaveTypeName: leaveType.name,
        year: input.year,
        adjusted: txResult.calc.oldAdjusted,
        remaining: txResult.calc.oldRemaining,
      },
      afterSnapshot: {
        employeeProfileId: profile.id,
        employeeCode: profile.employeeCode,
        leaveTypeId: leaveType.id,
        leaveTypeCode: leaveType.code,
        leaveTypeName: leaveType.name,
        year: input.year,
        adjusted: txResult.calc.newAdjusted,
        delta: txResult.calc.delta,
        remaining: txResult.calc.newRemaining,
        adjustmentReason: input.reason,
      },
    });

    return res.status(200).json({ balance: formatted });
  })
);
