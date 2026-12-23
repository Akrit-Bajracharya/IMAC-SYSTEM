export type SystemRole = 'system_admin' | 'hr_admin' | 'project_manager' | 'employee' | 'viewer';

export type AvailabilityStatusType =
  | 'available'
  | 'busy_in_meeting'
  | 'out_of_office'
  | 'on_leave'
  | 'working_remotely';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  systemRole: SystemRole;
  mustChangePassword: boolean;
  photoUrl?: string | null;
}

export interface EmployeeProfile {
  id: string;
  userId: string;
  employeeCode: string;
  department: string | null;
  jobTitle: string | null;
  phone?: string | null;
  bio?: string | null;
  emergencyContact?: string | null;
  startDate: string | null;
  standardShiftHours: number;
  workingDaysPerWeek: number;
  managerUserId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  systemRole: SystemRole;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLoginCount: number;
  lockedUntil: string | null;
  photoUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  employeeProfile?: EmployeeProfile | null;
}

export interface WorkRole {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeWorkRoleAssignment {
  id: string;
  employeeProfileId: string;
  workRoleId: string;
  createdAt: string;
  workRole: WorkRole;
}

export interface DirectoryEmployee {
  id: string; // canonical userId
  profileId?: string;
  displayName: string;
  photoUrl?: string | null;
  department: string | null;
  jobTitle: string | null;
  availability: AvailabilityStatusType | string;
  availabilityMessage?: string | null;
  // Extended fields for privileged roles (system_admin, hr_admin)
  username?: string;
  systemRole?: SystemRole;
  isActive?: boolean;
  employeeCode?: string | null;
  startDate?: string | null;
  standardShiftHours?: number;
  workingDaysPerWeek?: number;
  managerUserId?: string | null;
  createdAt?: string;
}

export interface ApiError {
  error: string;
  message: string;
  details?: unknown[];
}

export type WorkLogStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

export interface WorkLogEntry {
  id: string;
  workLogDayId: string;
  workRoleId: string;
  hours: number;
  description: string | null;
  projectId: string | null;
  taskId: string | null;
  projectName?: string | null;
  taskTitle?: string | null;
  createdAt: string;
  updatedAt: string;
  workRole?: WorkRole;
}

export interface WorkLogDay {
  id: string;
  employeeProfileId: string;
  date: string;
  status: WorkLogStatus;
  submittedAt: string | null;
  approvedAt: string | null;
  approvedByUserId: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  entries: WorkLogEntry[];
}

export interface WorkLogDayResponse {
  ok?: boolean;
  workLog: WorkLogDay | null;
  totalHours: number;
  standardShiftHours: number;
  warnings: string[];
}

export interface WorkLogsListResponse {
  workLogs: WorkLogDay[];
  standardShiftHours: number;
  warnings: string[];
}

export interface UpsertWorkLogDraftPayload {
  date: string;
  entries: {
    workRoleId: string;
    hours: number;
    description?: string | null;
    projectId?: string | null;
    taskId?: string | null;
  }[];
}

export interface PatchWorkLogPayload {
  entries: {
    workRoleId: string;
    hours: number;
    description?: string | null;
    projectId?: string | null;
    taskId?: string | null;
  }[];
}

export interface WorkLogExportParams {
  startDate: string;
  endDate: string;
  status?: string;
  employee?: string;
  team?: string;
  workRoleId?: string;
  projectId?: string;
}

export interface SystemSettingItem {
  key: string;
  value: string;
  description: string | null;
  updatedAt: string;
  updatedBy: string;
}

export type ProjectStatus = 'on_track' | 'at_risk' | 'off_track' | 'on_hold' | 'complete';
export type ProjectRole = 'manager' | 'member' | 'viewer';

export interface ProjectMemberUser {
  id: string;
  displayName: string;
  username: string;
  systemRole?: SystemRole;
  isActive?: boolean;
}

export interface ProjectMember {
  id: string;
  projectId: string;
  userId: string;
  projectRole: ProjectRole;
  addedByUserId: string;
  createdAt: string;
  updatedAt: string;
  user?: ProjectMemberUser;
}

export interface ProjectListItem {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  startDate: string | null;
  targetDate: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  memberCount: number;
}

export interface ProjectListResponse {
  items: ProjectListItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ProjectDetail {
  id: string;
  name: string;
  description: string | null;
  status: ProjectStatus;
  startDate: string | null;
  targetDate: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  members: ProjectMember[];
  memberCount: number;
}

export interface ProjectSummary {
  status: ProjectStatus;
  progress: {
    percentage: number;
    totalTasks: number;
    completedTasks: number;
    strategy: string;
  };
  taskCounts: {
    todo: number;
    in_progress: number;
    blocked: number;
    done: number;
  };
  overdueCount: number;
  blockedCount: number;
  hours: {
    estimated: number;
    logged: number;
  };
  upcomingMilestones: {
    id: string;
    name: string;
    dueDate: string | null;
  }[];
}

export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface ProjectTask {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority?: TaskPriority;
  dueDate: string | null;
  estimatedHours: number | null;
  assigneeUserId: string | null;
  milestoneId: string | null;
  parentTaskId: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  assigneeIsProjectMember?: boolean;
  milestone?: { id: string; name: string } | null;
  assigneeUser?: { id: string; displayName: string; username: string } | null;
  _count?: {
    subtasks: number;
    comments: number;
  };
}

export interface TaskDependencyItem {
  id: string;
  taskId: string;
  dependsOnTaskId: string;
  createdAt: string;
  dependsOnTask?: {
    id: string;
    title: string;
    status: TaskStatus;
    dueDate: string | null;
  };
  task?: {
    id: string;
    title: string;
    status: TaskStatus;
    dueDate: string | null;
  };
}

export interface ProjectTaskDetail extends ProjectTask {
  subtasks: ProjectTask[];
  dependencies: TaskDependencyItem[];
  dependentOnMe: TaskDependencyItem[];
  commentCount: number;
}

export interface TaskCommentUser {
  id: string;
  displayName: string;
  username: string;
  systemRole?: SystemRole;
}

export interface TaskCommentItem {
  id: string;
  taskId: string;
  authorUserId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  authorUser?: TaskCommentUser;
}

export interface TaskCommentListResponse {
  items: TaskCommentItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ProjectMilestone {
  id: string;
  projectId: string;
  name: string;
  dueDate: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface CreateMilestonePayload {
  name: string;
  dueDate?: string | null;
}

export interface PatchMilestonePayload {
  name?: string;
  dueDate?: string | null;
}

export interface CreateTaskPayload {
  title: string;
  description?: string | null;
  dueDate?: string | null;
  estimatedHours?: number | null;
  assigneeUserId?: string | null;
  milestoneId?: string | null;
  parentTaskId?: string | null;
}

export interface PatchTaskPayload {
  title?: string;
  description?: string | null;
  dueDate?: string | null;
  estimatedHours?: number | null;
  assigneeUserId?: string | null;
  milestoneId?: string | null;
}

export interface ChangeTaskStatusResponse {
  taskId: string;
  status: TaskStatus;
  warnings?: string[];
}

export interface ProjectTaskListResponse {
  items: ProjectTask[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface CreateProjectPayload {
  name: string;
  description?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
}

export interface PatchProjectPayload {
  name?: string;
  description?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
}

export interface ChangeProjectStatusPayload {
  status: ProjectStatus;
  reason: string;
}

export interface AddProjectMemberPayload {
  userId: string;
  projectRole: ProjectRole;
}


export interface ProjectTimeLogUser {
  id: string;
  displayName: string;
  username: string;
}

export interface ProjectTimeLogTask {
  id: string;
  title: string;
}

export interface ProjectTimeLog {
  id: string;
  projectId: string;
  userId: string;
  taskId: string | null;
  workDate: string;
  hours: number;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  user?: ProjectTimeLogUser;
  task?: ProjectTimeLogTask | null;
}

export interface ProjectTimeLogListResponse {
  items: ProjectTimeLog[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface CreateTimeLogPayload {
  taskId?: string | null;
  workDate: string;
  hours: number;
  note?: string | null;
}

export interface PatchTimeLogPayload {
  taskId?: string | null;
  workDate?: string;
  hours?: number;
  note?: string | null;
}

export interface ProjectWorkloadMember {
  userId: string;
  displayName: string;
  username: string;
  projectRole: ProjectRole;
  openTasksCount: number;
  estimatedHours: number;
  loggedHours: number | null;
}

export interface ProjectWorkloadResponse {
  members: ProjectWorkloadMember[];
  unassignedOrDeparted: {
    openTasksCount: number;
    estimatedHours: number;
  };
}

export type User = AuthUser;

export interface ProjectMessageUser {
  id: string;
  displayName: string;
  username: string;
}

export interface ProjectMessage {
  id: string;
  projectId: string;
  authorUserId: string;
  body: string;
  isPinned: boolean;
  createdAt: string;
  authorUser?: ProjectMessageUser;
}

export interface ProjectMessageListResponse {
  items: ProjectMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ConvertedTask {
  id: string;
  projectId: string;
  parentTaskId?: string | null;
  title: string;
  description?: string | null;
  status: TaskStatus;
  assigneeUserId?: string | null;
  dueDate?: string | null;
  estimatedHours?: number | null;
  milestoneId?: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConvertToTaskResponse {
  ok: boolean;
  task: ConvertedTask;
}

export type TodayWorkLogStatus = WorkLogStatus | 'missing';

export interface EmployeeDashboardSummary {
  role: 'employee';
  isWorkingDay: boolean;
  hasEmployeeProfile?: boolean;
  myOpenTasks: number;
  myOverdueTasks: number;
  tasksDueNext7Days: number;
  myProjects: number;
  unreadNotifications: number;
  todayWorkLogStatus: TodayWorkLogStatus;
  myPendingLeaveRequests?: number;
  myApprovedUpcomingLeaveDays?: number;
  myPendingOvertimeRequests?: number;
  leaveRequestsAwaitingMyDecision?: number;
  overtimeRequestsAwaitingMyDecision?: number;
}

export interface ProjectManagerDashboardSummary {
  role: 'project_manager';
  isWorkingDay: boolean;
  hasEmployeeProfile?: boolean;
  myOpenTasks: number;
  myOverdueTasks: number;
  tasksDueNext7Days: number;
  myProjects: number;
  unreadNotifications: number;
  todayWorkLogStatus: TodayWorkLogStatus;
  managedProjectsByStatus: Record<ProjectStatus, number>;
  overdueTasks: number;
  blockedTasks: number;
  unassignedTasks: number;
  hoursLoggedThisWeek: number;
  myPendingLeaveRequests?: number;
  myApprovedUpcomingLeaveDays?: number;
  myPendingOvertimeRequests?: number;
  leaveRequestsAwaitingMyDecision?: number;
  overtimeRequestsAwaitingMyDecision?: number;
}

export interface SystemAdminDashboardSummary {
  role: 'system_admin';
  isWorkingDay: boolean;
  hasEmployeeProfile?: boolean;
  activeUsersByRole: Record<SystemRole, number>;
  projectsByStatus: Record<ProjectStatus, number>;
  overdueTasksAllProjects: number;
  workLogsNotSubmittedToday: number;
  unreadNotifications: number;
  failedLoginsLast24h: number;
  leaveRequestsAwaitingMyDecision?: number;
  overtimeRequestsAwaitingMyDecision?: number;
  peopleOnApprovedLeaveToday?: number;
}

export interface HrAdminDashboardSummary {
  role: 'hr_admin';
  isWorkingDay: boolean;
  hasEmployeeProfile?: boolean;
  activeEmployees: number;
  submittedToday: number;
  notSubmittedToday: number;
  employeesWithoutWorkRole: number;
  leaveRequestsAwaitingMyDecision?: number;
  overtimeRequestsAwaitingMyDecision?: number;
  peopleOnApprovedLeaveToday?: number;
}

export interface ViewerDashboardSummary {
  role: 'viewer';
  myProjects: number;
  unreadNotifications: number;
}

export type DashboardSummaryResponse =
  | EmployeeDashboardSummary
  | ProjectManagerDashboardSummary
  | SystemAdminDashboardSummary
  | HrAdminDashboardSummary
  | ViewerDashboardSummary;

export type LeaveAccrualMode = 'annual_upfront' | 'monthly' | 'none';

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  paid: boolean;
  annualAllowanceDays: number;
  accrualMode: LeaveAccrualMode;
  carryOverMaxDays: number;
  requiresDocumentAfterDays: number | null;
  allowsHalfDay: boolean;
  preventNegativeBalance: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Holiday {
  id: string;
  date: string;
  name: string;
  optional: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveBalance {
  id: string;
  employeeProfileId: string;
  leaveTypeId: string;
  year: number;
  allocated: number;
  used: number;
  adjusted: number;
  remaining: number;
  createdAt: string;
  updatedAt: string;
  leaveType?: LeaveType;
}

export interface AdminLeaveBalance extends LeaveBalance {
  employeeProfile: {
    id: string;
    employeeCode: string;
    department: string | null;
    jobTitle: string | null;
    user: {
      id: string;
      username: string;
      displayName: string;
      systemRole: SystemRole;
      isActive: boolean;
    };
  };
}

export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequestItem {
  id: string;
  employeeProfileId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalf: boolean;
  endHalf: boolean;
  days: number;
  reason: string;
  status: LeaveRequestStatus;
  decidedByUserId: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  updatedAt: string;
  leaveType?: LeaveType;
  decidedByUser?: {
    id: string;
    displayName: string;
    username: string;
  } | null;
  employeeProfile?: {
    id: string;
    userId: string;
    employeeCode: string;
    department: string | null;
    jobTitle: string | null;
    user: {
      id: string;
      username: string;
      displayName: string;
      systemRole: SystemRole;
      isActive: boolean;
    };
  };
  canDecide?: boolean;
}

export type OvertimeCompensation = 'paid' | 'compensatory';
export type OvertimeRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface OvertimePolicy {
  dailyMaxHours: number;
  weeklyMaxHours: number;
  maxDaysPast: number;
  maxDaysAhead: number;
}

export interface OvertimeRequestItem {
  id: string;
  employeeProfileId: string;
  workDate: string;
  hours: number;
  reason: string;
  compensation: OvertimeCompensation;
  status: OvertimeRequestStatus;
  decidedByUserId: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  updatedAt: string;
  workLogHours?: number;
  timeLogHours?: number;
  decidedByUser?: {
    id: string;
    displayName: string;
    username: string;
  } | null;
  employeeProfile?: {
    id: string;
    userId: string;
    employeeCode: string;
    department: string | null;
    jobTitle: string | null;
    user: {
      id: string;
      username: string;
      displayName: string;
      systemRole: SystemRole;
      isActive: boolean;
    };
  };
  canDecide?: boolean;
}

export interface TeamCalendarEntry {
  employeeProfileId: string;
  displayName: string;
  isOwn: boolean;
  isHalfDay: boolean;
  leaveTypeCode?: string;
  leaveTypeName?: string;
}

export interface TeamCalendarDay {
  date: string;
  approvedCount: number;
  holidays: Array<{
    id: string;
    date: string;
    name: string;
    optional: boolean;
  }>;
  entries: TeamCalendarEntry[];
}

export interface TeamCalendarResponse {
  month: string;
  daysInMonth: number;
  holidays: Array<{
    id: string;
    date: string;
    name: string;
    optional: boolean;
  }>;
  days: TeamCalendarDay[];
}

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

export type AttachmentEntityType = 'task' | 'project' | 'leave_request';

export interface AttachmentItem {
  id: string;
  entityType: AttachmentEntityType;
  entityId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByUserId: string;
  createdAt: string;
  uploadedByUser?: {
    id: string;
    displayName: string;
    username: string;
  };
}

export interface AttachmentListResponse {
  items: AttachmentItem[];
  maxFileSizeMb: number;
  maxPerEntity: number;
}

export interface AttachmentOrphanReport {
  totalFilesOnDisk: number;
  totalRowsInDb: number;
  filesWithoutRow: string[];
  rowsWithoutFile: Array<{
    id: string;
    entityType: AttachmentEntityType;
    entityId: string;
    originalName: string;
    storedName: string;
    sizeBytes: number;
    createdAt: string;
  }>;
}



export interface WeeklyHoursPoint {
  date: string;
  label: string;
  hours: number;
  isWorkingDay: boolean;
}

export interface WeeklyTaskCompletionPoint {
  weekStart: string;
  label: string;
  count: number;
}

export interface DashboardChartsResponse {
  standardShiftHours: number;
  workingDays: WeeklyHoursPoint[];
  completedTasksByWeek: WeeklyTaskCompletionPoint[];
}
