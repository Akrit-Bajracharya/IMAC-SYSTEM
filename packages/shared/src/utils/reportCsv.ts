export interface LeaveReportTypeSummary {
  leaveTypeId: string;
  code: string;
  name: string;
  paid: boolean;
  active: boolean;
  approvedDays: number;
  countsByStatus: {
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
  };
}

export interface LeaveReportEmployeeBalanceItem {
  leaveTypeId: string;
  leaveTypeCode: string;
  leaveTypeName: string;
  allocated: number;
  adjusted: number;
  used: number;
  remaining: number;
}

export interface LeaveReportEmployeeSummary {
  employeeProfileId: string;
  displayName: string;
  employeeCode: string;
  department: string | null;
  totalAllocated: number;
  totalAdjusted: number;
  totalUsed: number;
  totalRemaining: number;
  balances: LeaveReportEmployeeBalanceItem[];
}

export interface LeaveReportResponse {
  year: number;
  byLeaveType: LeaveReportTypeSummary[];
  byEmployee: LeaveReportEmployeeSummary[];
}

export interface OvertimeReportEmployeeRow {
  employeeProfileId: string;
  displayName: string;
  employeeCode: string;
  department: string | null;
  paidHours: number;
  compensatoryHours: number;
  totalHours: number;
  requestCount: number;
}

export interface OvertimeReportWeekRow {
  weekStart: string;
  weekEnd: string;
  paidHours: number;
  compensatoryHours: number;
  totalHours: number;
  requestCount: number;
}

export interface OvertimeReportResponse {
  from: string;
  to: string;
  totals: {
    paidHours: number;
    compensatoryHours: number;
    totalHours: number;
    requestCount: number;
  };
  byEmployee: OvertimeReportEmployeeRow[];
  byWeek: OvertimeReportWeekRow[];
}

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula injection
 * on text fields only: string values starting with '=', '+', '-', or '@' (including after
 * leading tabs/spaces/CR) are prefixed with a leading single quote (') before quoting.
 * Numbers (including negative numbers) and booleans are formatted directly without a prefix.
 */
export function escapeCsvCell(
  value: string | number | boolean | null | undefined
): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'boolean') {
    return String(value);
  }

  let str = String(value);
  if (/^[\t\r ]*[=+\-@]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

export function buildCsvString(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>
): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

export function buildLeaveReportTypesCsv(
  rows: readonly LeaveReportTypeSummary[],
  year: number
): string {
  const headers = [
    'Year',
    'Leave Type Code',
    'Leave Type Name',
    'Paid',
    'Active',
    'Approved Days',
    'Pending Requests',
    'Approved Requests',
    'Rejected Requests',
    'Cancelled Requests',
  ];
  const csvRows = rows.map((r) => [
    year,
    r.code,
    r.name,
    r.paid ? 'Yes' : 'No',
    r.active ? 'Yes' : 'No',
    r.approvedDays,
    r.countsByStatus.pending,
    r.countsByStatus.approved,
    r.countsByStatus.rejected,
    r.countsByStatus.cancelled,
  ]);
  return buildCsvString(headers, csvRows);
}

export function buildLeaveReportEmployeesCsv(
  rows: readonly LeaveReportEmployeeSummary[],
  year: number
): string {
  const headers = [
    'Year',
    'Employee Name',
    'Employee Code',
    'Department',
    'Leave Type Code',
    'Leave Type Name',
    'Allocated',
    'Adjusted',
    'Used',
    'Remaining',
  ];
  const csvRows: Array<Array<string | number | null>> = [];
  for (const emp of rows) {
    for (const bal of emp.balances) {
      csvRows.push([
        year,
        emp.displayName,
        emp.employeeCode,
        emp.department ?? '',
        bal.leaveTypeCode,
        bal.leaveTypeName,
        bal.allocated,
        bal.adjusted,
        bal.used,
        bal.remaining,
      ]);
    }
  }
  return buildCsvString(headers, csvRows);
}

export function buildOvertimeReportEmployeesCsv(
  rows: readonly OvertimeReportEmployeeRow[],
  from: string,
  to: string
): string {
  const headers = [
    'From',
    'To',
    'Employee Name',
    'Employee Code',
    'Department',
    'Paid Hours',
    'Compensatory Hours',
    'Total Approved Hours',
    'Approved Requests',
  ];
  const csvRows = rows.map((r) => [
    from,
    to,
    r.displayName,
    r.employeeCode,
    r.department ?? '',
    r.paidHours,
    r.compensatoryHours,
    r.totalHours,
    r.requestCount,
  ]);
  return buildCsvString(headers, csvRows);
}

export function buildOvertimeReportWeeksCsv(
  rows: readonly OvertimeReportWeekRow[],
  from: string,
  to: string
): string {
  const headers = [
    'From',
    'To',
    'Week Start',
    'Week End',
    'Paid Hours',
    'Compensatory Hours',
    'Total Approved Hours',
    'Approved Requests',
  ];
  const csvRows = rows.map((r) => [
    from,
    to,
    r.weekStart,
    r.weekEnd,
    r.paidHours,
    r.compensatoryHours,
    r.totalHours,
    r.requestCount,
  ]);
  return buildCsvString(headers, csvRows);
}
