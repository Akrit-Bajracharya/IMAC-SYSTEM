/**
 * Canonical notification type strings for backend triggers and API routes (Step 17c).
 * Synchronized with apps/web/src/constants/notificationTypes.ts.
 */

export const NOTIFICATION_TYPES = {
  TASK_ASSIGNED: 'task.assigned',
  TASK_STATUS_CHANGED: 'task.status_changed',
  MESSAGE_CONVERTED_TO_TASK: 'message.converted_to_task',
  PROJECT_MEMBER_ADDED: 'project.member_added',
  WORK_LOG_REMINDER: 'work_log.reminder',
  LEAVE_REQUEST_SUBMITTED: 'leave_request.submitted',
  LEAVE_REQUEST_APPROVED: 'leave_request.approved',
  LEAVE_REQUEST_REJECTED: 'leave_request.rejected',
  LEAVE_REQUEST_CANCELLED: 'leave_request.cancelled',
  OVERTIME_REQUEST_SUBMITTED: 'overtime_request.submitted',
  OVERTIME_REQUEST_APPROVED: 'overtime_request.approved',
  OVERTIME_REQUEST_REJECTED: 'overtime_request.rejected',
  OVERTIME_REQUEST_CANCELLED: 'overtime_request.cancelled',
} as const;

export type KnownNotificationType =
  (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

export const ALL_NOTIFICATION_TYPES: readonly KnownNotificationType[] =
  Object.values(NOTIFICATION_TYPES);
