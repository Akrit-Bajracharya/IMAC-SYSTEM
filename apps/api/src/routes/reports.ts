import { Router, type Response } from 'express';
import {
  requireAuth,
  requirePasswordChanged,
  requirePermission,
  type AuthRequest,
} from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  buildLeaveReport,
  buildOvertimeReport,
  formatLeaveReportCsv,
  formatOvertimeReportCsv,
  parseLeaveReportQuery,
  parseOvertimeReportQuery,
  ReportAccessError,
} from '../services/reports.js';

export const leaveReportRouter = Router();
leaveReportRouter.use(requireAuth);
leaveReportRouter.use(requirePasswordChanged);

export const overtimeReportRouter = Router();
overtimeReportRouter.use(requireAuth);
overtimeReportRouter.use(requirePasswordChanged);

export async function handleLeaveReportJson(req: AuthRequest, res: Response) {
  const parsed = parseLeaveReportQuery(req.query as Record<string, unknown>, {
    allowSection: false,
  });
  if (!parsed.ok) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.message,
    });
  }

  try {
    const report = await buildLeaveReport({
      callerUserId: req.user!.id,
      callerRole: req.user!.systemRole,
      year: parsed.year,
      employeeProfileId: parsed.employeeProfileId,
      department: parsed.department,
    });
    return res.status(200).json(report);
  } catch (err) {
    if (err instanceof ReportAccessError) {
      return res.status(err.statusCode).json({
        error: err.errorCode,
        message: err.message,
      });
    }
    throw err;
  }
}

export async function handleLeaveReportExport(req: AuthRequest, res: Response) {
  const parsed = parseLeaveReportQuery(req.query as Record<string, unknown>, {
    allowSection: true,
  });
  if (!parsed.ok) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.message,
    });
  }

  try {
    const report = await buildLeaveReport({
      callerUserId: req.user!.id,
      callerRole: req.user!.systemRole,
      year: parsed.year,
      employeeProfileId: parsed.employeeProfileId,
      department: parsed.department,
    });
    const { filename, csv } = formatLeaveReportCsv(report, parsed.section);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(csv);
  } catch (err) {
    if (err instanceof ReportAccessError) {
      return res.status(err.statusCode).json({
        error: err.errorCode,
        message: err.message,
      });
    }
    throw err;
  }
}

export async function handleOvertimeReportJson(req: AuthRequest, res: Response) {
  const parsed = parseOvertimeReportQuery(req.query as Record<string, unknown>, {
    allowSection: false,
  });
  if (!parsed.ok) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.message,
    });
  }

  try {
    const report = await buildOvertimeReport({
      callerUserId: req.user!.id,
      callerRole: req.user!.systemRole,
      from: parsed.from,
      to: parsed.to,
      fromUtc: parsed.fromUtc,
      toUtc: parsed.toUtc,
      employeeProfileId: parsed.employeeProfileId,
      department: parsed.department,
    });
    return res.status(200).json(report);
  } catch (err) {
    if (err instanceof ReportAccessError) {
      return res.status(err.statusCode).json({
        error: err.errorCode,
        message: err.message,
      });
    }
    throw err;
  }
}

export async function handleOvertimeReportExport(req: AuthRequest, res: Response) {
  const parsed = parseOvertimeReportQuery(req.query as Record<string, unknown>, {
    allowSection: true,
  });
  if (!parsed.ok) {
    return res.status(400).json({
      error: 'validation_error',
      message: parsed.message,
    });
  }

  try {
    const report = await buildOvertimeReport({
      callerUserId: req.user!.id,
      callerRole: req.user!.systemRole,
      from: parsed.from,
      to: parsed.to,
      fromUtc: parsed.fromUtc,
      toUtc: parsed.toUtc,
      employeeProfileId: parsed.employeeProfileId,
      department: parsed.department,
    });
    const { filename, csv } = formatOvertimeReportCsv(report, parsed.section);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(csv);
  } catch (err) {
    if (err instanceof ReportAccessError) {
      return res.status(err.statusCode).json({
        error: err.errorCode,
        message: err.message,
      });
    }
    throw err;
  }
}

/**
 * GET /api/leave/report?year=YYYY&employeeProfileId=&department=
 * Accessible to system_admin, hr_admin (all active staff) and project_manager (direct reports only).
 */
leaveReportRouter.get(
  '/report',
  requirePermission('leaveReport:readTeam'),
  asyncHandler(handleLeaveReportJson)
);

/**
 * GET /api/leave/report/export?year=YYYY&section=types|employees&employeeProfileId=&department=
 */
leaveReportRouter.get(
  '/report/export',
  requirePermission('leaveReport:readTeam'),
  asyncHandler(handleLeaveReportExport)
);

/**
 * GET /api/overtime/report?from=&to=&employeeProfileId=&department=
 * Accessible to system_admin, hr_admin (all active staff) and project_manager (direct reports only).
 */
overtimeReportRouter.get(
  '/report',
  requirePermission('overtimeReport:readTeam'),
  asyncHandler(handleOvertimeReportJson)
);

/**
 * GET /api/overtime/report/export?from=&to=&section=employees|weeks&employeeProfileId=&department=
 */
overtimeReportRouter.get(
  '/report/export',
  requirePermission('overtimeReport:readTeam'),
  asyncHandler(handleOvertimeReportExport)
);
