import { z } from 'zod';

export const LEAVE_ACCRUAL_MODES = ['annual_upfront', 'monthly', 'none'] as const;
export type LeaveAccrualMode = (typeof LEAVE_ACCRUAL_MODES)[number];

export const LEAVE_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveRequestStatus = (typeof LEAVE_REQUEST_STATUSES)[number];

export const LEAVE_CODE_REGEX = /^[A-Z0-9_]{2,30}$/;

/**
 * Checks that a number is finite, within [min, max], and an exact multiple of 0.5.
 */
export function isHalfDayStep(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const doubled = value * 2;
  return Math.abs(doubled - Math.round(doubled)) < 1e-9;
}

export function isValidCalendarDateString(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = parseInt(match[1]!, 10);
  const month = parseInt(match[2]!, 10);
  const day = parseInt(match[3]!, 10);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

const leaveDaysField = z
  .number({ invalid_type_error: 'Days must be a number' })
  .finite('Days must be a finite number')
  .min(0, 'Days must be between 0 and 366')
  .max(366, 'Days must be between 0 and 366')
  .refine(isHalfDayStep, {
    message: 'Days must be in steps of 0.5',
  });

const leavePositiveAdjustmentField = z
  .number({ invalid_type_error: 'Amount must be a number' })
  .finite('Amount must be a finite number')
  .min(0.5, 'Adjustment amount must be at least 0.5')
  .max(366, 'Adjustment amount must be at most 366')
  .refine(isHalfDayStep, {
    message: 'Adjustment amount must be in steps of 0.5',
  });

export const createLeaveTypeSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(
        LEAVE_CODE_REGEX,
        'Code must be 2-30 characters of uppercase letters, numbers, or underscores'
      ),
    name: z.string().trim().min(1, 'Name is required').max(100, 'Name must be at most 100 characters'),
    paid: z.boolean().optional().default(true),
    annualAllowanceDays: leaveDaysField,
    accrualMode: z.enum(LEAVE_ACCRUAL_MODES).optional().default('annual_upfront'),
    carryOverMaxDays: leaveDaysField.optional().default(0),
    requiresDocumentAfterDays: z
      .number()
      .int('Requires document after days must be a whole number')
      .min(0)
      .max(366)
      .nullable()
      .optional(),
    allowsHalfDay: z.boolean().optional().default(true),
    preventNegativeBalance: z.boolean().optional().default(false),
    active: z.boolean().optional().default(true),
  })
  .strict()
  .refine((data) => data.carryOverMaxDays <= data.annualAllowanceDays, {
    message: 'Carry-over max days cannot exceed annual allowance days',
    path: ['carryOverMaxDays'],
  });

export const updateLeaveTypeSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(
        LEAVE_CODE_REGEX,
        'Code must be 2-30 characters of uppercase letters, numbers, or underscores'
      )
      .optional(),
    name: z.string().trim().min(1, 'Name is required').max(100, 'Name must be at most 100 characters').optional(),
    paid: z.boolean().optional(),
    annualAllowanceDays: leaveDaysField.optional(),
    accrualMode: z.enum(LEAVE_ACCRUAL_MODES).optional(),
    carryOverMaxDays: leaveDaysField.optional(),
    requiresDocumentAfterDays: z
      .number()
      .int('Requires document after days must be a whole number')
      .min(0)
      .max(366)
      .nullable()
      .optional(),
    allowsHalfDay: z.boolean().optional(),
    preventNegativeBalance: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update',
  })
  .refine(
    (data) =>
      data.carryOverMaxDays === undefined ||
      data.annualAllowanceDays === undefined ||
      data.carryOverMaxDays <= data.annualAllowanceDays,
    {
      message: 'Carry-over max days cannot exceed annual allowance days',
      path: ['carryOverMaxDays'],
    }
  );

export const createHolidaySchema = z
  .object({
    date: z
      .string()
      .trim()
      .refine(isValidCalendarDateString, {
        message: 'Date must be a valid YYYY-MM-DD calendar date (2000-2100)',
      }),
    name: z
      .string()
      .trim()
      .min(1, 'Holiday name is required')
      .max(120, 'Holiday name must be at most 120 characters'),
    optional: z.boolean().optional().default(false),
  })
  .strict();

export const updateHolidaySchema = z
  .object({
    date: z
      .string()
      .trim()
      .refine(isValidCalendarDateString, {
        message: 'Date must be a valid YYYY-MM-DD calendar date (2000-2100)',
      })
      .optional(),
    name: z
      .string()
      .trim()
      .min(1, 'Holiday name is required')
      .max(120, 'Holiday name must be at most 120 characters')
      .optional(),
    optional: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update',
  });

export const allocateLeaveBalanceSchema = z
  .object({
    employeeProfileId: z.string().uuid('Valid employeeProfileId is required'),
    leaveTypeId: z.string().uuid('Valid leaveTypeId is required'),
    year: z.number().int().min(2000).max(2100),
    allocated: leaveDaysField,
  })
  .strict();

export const adjustLeaveBalanceSchema = z
  .object({
    employeeProfileId: z.string().uuid('Valid employeeProfileId is required'),
    leaveTypeId: z.string().uuid('Valid leaveTypeId is required'),
    year: z.number().int().min(2000).max(2100),
    direction: z.enum(['add', 'deduct']),
    amount: leavePositiveAdjustmentField,
    reason: z
      .string()
      .trim()
      .min(1, 'Reason is required')
      .max(200, 'Reason must be at most 200 characters')
      .refine((val) => !/[\u0000-\u001F\u007F]/.test(val), {
        message: 'Reason must be single-line plain text without control characters',
      }),
  })
  .strict();

export type CreateLeaveTypeInput = z.infer<typeof createLeaveTypeSchema>;
export type UpdateLeaveTypeInput = z.infer<typeof updateLeaveTypeSchema>;
export type CreateHolidayInput = z.infer<typeof createHolidaySchema>;
export type UpdateHolidayInput = z.infer<typeof updateHolidaySchema>;
export type AllocateLeaveBalanceInput = z.infer<typeof allocateLeaveBalanceSchema>;
export type AdjustLeaveBalanceInput = z.infer<typeof adjustLeaveBalanceSchema>;

export const createLeaveRequestSchema = z
  .object({
    leaveTypeId: z.string().uuid('Valid leaveTypeId is required'),
    startDate: z
      .string()
      .trim()
      .refine(isValidCalendarDateString, {
        message: 'Start date must be a valid YYYY-MM-DD calendar date (2000-2100)',
      }),
    endDate: z
      .string()
      .trim()
      .refine(isValidCalendarDateString, {
        message: 'End date must be a valid YYYY-MM-DD calendar date (2000-2100)',
      }),
    startHalf: z.boolean().optional().default(false),
    endHalf: z.boolean().optional().default(false),
    reason: z
      .string()
      .trim()
      .min(1, 'Reason is required')
      .max(500, 'Reason must be at most 500 characters')
      .refine((val) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(val), {
        message: 'Reason must be plain text without control characters',
      }),
  })
  .strict()
  .refine((data) => data.endDate >= data.startDate, {
    message: 'End date must be on or after start date',
    path: ['endDate'],
  });

export const approveLeaveRequestSchema = z
  .object({
    decisionNote: z
      .string()
      .trim()
      .max(200, 'Decision note must be at most 200 characters')
      .refine((val) => !/[\u0000-\u001F\u007F]/.test(val), {
        message: 'Decision note must be single-line plain text without control characters',
      })
      .nullable()
      .optional(),
  })
  .strict();

export const rejectLeaveRequestSchema = z
  .object({
    decisionNote: z
      .string()
      .trim()
      .min(1, 'Rejection note is required')
      .max(200, 'Decision note must be at most 200 characters')
      .refine((val) => !/[\u0000-\u001F\u007F]/.test(val), {
        message: 'Decision note must be single-line plain text without control characters',
      }),
  })
  .strict();

export type CreateLeaveRequestInput = z.infer<typeof createLeaveRequestSchema>;
export type ApproveLeaveRequestInput = z.infer<typeof approveLeaveRequestSchema>;
export type RejectLeaveRequestInput = z.infer<typeof rejectLeaveRequestSchema>;
