import { z } from 'zod';
import { isValidCalendarDateString } from './leave.js';

export const OVERTIME_COMPENSATIONS = ['paid', 'compensatory'] as const;
export type OvertimeCompensation = (typeof OVERTIME_COMPENSATIONS)[number];

export const OVERTIME_REQUEST_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'cancelled',
] as const;
export type OvertimeRequestStatus = (typeof OVERTIME_REQUEST_STATUSES)[number];

export function isOvertimeQuarterHourStep(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  const quadrupled = value * 4;
  return Math.abs(quadrupled - Math.round(quadrupled)) < 1e-9;
}

export const createOvertimeRequestSchema = z
  .object({
    workDate: z
      .string()
      .trim()
      .refine(isValidCalendarDateString, {
        message: 'Work date must be a valid YYYY-MM-DD calendar date (2000-2100)',
      }),
    hours: z
      .number({ invalid_type_error: 'Hours must be a number' })
      .finite('Hours must be a finite number')
      .min(0.25, 'Hours must be at least 0.25')
      .max(24, 'Hours cannot exceed 24')
      .refine(isOvertimeQuarterHourStep, {
        message: 'Hours must be in 0.25-hour increments',
      }),
    compensation: z.enum(OVERTIME_COMPENSATIONS),
    reason: z
      .string()
      .trim()
      .min(1, 'Reason is required')
      .max(500, 'Reason must be at most 500 characters')
      .refine((val) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(val), {
        message: 'Reason must be plain text without control characters',
      }),
  })
  .strict();

export const approveOvertimeRequestSchema = z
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

export const rejectOvertimeRequestSchema = z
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

export type CreateOvertimeRequestInput = z.infer<typeof createOvertimeRequestSchema>;
export type ApproveOvertimeRequestInput = z.infer<typeof approveOvertimeRequestSchema>;
export type RejectOvertimeRequestInput = z.infer<typeof rejectOvertimeRequestSchema>;
