import { z } from 'zod';

function isValidCalendarDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m! - 1 &&
    dt.getUTCDate() === d
  );
}

const optionalDateOrEmpty = z
  .union([
    z.literal(''),
    z.string().datetime({ offset: true }),
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(isValidCalendarDateString, 'Invalid calendar date'),
  ])
  .transform((v) => (v === '' ? undefined : v))
  .optional();

const nullableOptionalDate = z
  .union([
    z.null(),
    z.literal(''),
    z.string().datetime({ offset: true }),
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .refine(isValidCalendarDateString, 'Invalid calendar date'),
  ])
  .transform((v) => (v === '' ? null : v))
  .optional();

const optionalManagerUuid = z
  .union([z.literal(''), z.string().uuid()])
  .transform((v) => (v === '' ? undefined : v))
  .optional();

const nullableOptionalManagerUuid = z
  .union([z.null(), z.literal(''), z.string().uuid()])
  .transform((v) => (v === '' ? null : v))
  .optional();

export const createUserSchema = z
  .object({
    username: z.string().min(3).max(64).regex(/^[a-zA-Z0-9_.\-]+$/).trim(),
    displayName: z.string().min(1).max(128).trim(),
    systemRole: z.enum([
      'system_admin',
      'hr_admin',
      'project_manager',
      'employee',
      'viewer',
    ] as const),
    // Optional initial employee profile details
    employeeCode: z.string().max(50).trim().optional(),
    department: z.string().max(100).trim().optional(),
    jobTitle: z.string().max(100).trim().optional(),
    startDate: optionalDateOrEmpty,
    standardShiftHours: z.number().min(1).max(24).optional(),
    workingDaysPerWeek: z.number().int().min(1).max(7).optional(),
    managerUserId: optionalManagerUuid,
  })
  .strict();

export const updateUserRoleSchema = z
  .object({
    systemRole: z.enum([
      'system_admin',
      'hr_admin',
      'project_manager',
      'employee',
      'viewer',
    ] as const),
  })
  .strict();

export const updateEmployeeProfileSchema = z
  .object({
    department: z
      .string()
      .max(100)
      .trim()
      .nullable()
      .transform((v) => (v === '' ? null : v))
      .optional(),
    jobTitle: z
      .string()
      .max(100)
      .trim()
      .nullable()
      .transform((v) => (v === '' ? null : v))
      .optional(),
    startDate: nullableOptionalDate,
    standardShiftHours: z.number().min(1).max(24).optional(),
    workingDaysPerWeek: z.number().int().min(1).max(7).optional(),
    employeeCode: z.string().min(1).max(50).trim().optional(),
    managerUserId: nullableOptionalManagerUuid,
  })
  .strict();

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserRoleInput = z.infer<typeof updateUserRoleSchema>;
export type UpdateEmployeeProfileInput = z.infer<typeof updateEmployeeProfileSchema>;
