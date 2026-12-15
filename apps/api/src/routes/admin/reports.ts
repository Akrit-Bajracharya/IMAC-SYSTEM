import { Router } from 'express';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
} from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import {
  handleLeaveReportExport,
  handleLeaveReportJson,
  handleOvertimeReportExport,
  handleOvertimeReportJson,
} from '../reports.js';

export { parseStrictOvertimeReportRange } from '../../services/reports.js';

export const adminLeaveReportRouter = Router();
adminLeaveReportRouter.use(requireAuth);
adminLeaveReportRouter.use(requirePasswordChanged);

export const adminOvertimeReportRouter = Router();
adminOvertimeReportRouter.use(requireAuth);
adminOvertimeReportRouter.use(requirePasswordChanged);

/**
 * GET /api/admin/leave/report?year=YYYY
 * HR/System Admin report returning per-leave-type approved days & status counts,
 * and per-employee allocated vs used leave balances. Never selects or returns reason text.
 */
adminLeaveReportRouter.get(
  '/report',
  requirePermission('leaveReport:read'),
  asyncHandler(handleLeaveReportJson)
);

/**
 * GET /api/admin/leave/report/export?year=YYYY&section=types|employees
 * HR/System Admin CSV export for leave reports.
 */
adminLeaveReportRouter.get(
  '/report/export',
  requirePermission('leaveReport:read'),
  asyncHandler(handleLeaveReportExport)
);

/**
 * GET /api/admin/overtime/report?from=&to=
 * HR/System Admin report returning approved overtime hours per employee and per week,
 * split by compensation (paid vs compensatory). Max 366 days. Never returns reason text.
 */
adminOvertimeReportRouter.get(
  '/report',
  requirePermission('overtimeReport:read'),
  asyncHandler(handleOvertimeReportJson)
);

/**
 * GET /api/admin/overtime/report/export?from=&to=&section=employees|weeks
 * HR/System Admin CSV export for overtime reports.
 */
adminOvertimeReportRouter.get(
  '/report/export',
  requirePermission('overtimeReport:read'),
  asyncHandler(handleOvertimeReportExport)
);
