import type { TaskStatus } from '@prisma/client';

/**
 * Resolves the `completedAt` timestamp whenever a task's status is set or changed.
 * - Transitioning into `done` sets `completedAt` to `now` (unless already `done` with a timestamp).
 * - Editing or re-saving an already `done` task preserves its existing `completedAt`.
 * - Any non-`done` status clears `completedAt` to `null`.
 */
export function resolveTaskCompletedAt(
  prevStatus: TaskStatus | null | undefined,
  nextStatus: TaskStatus,
  existingCompletedAt: Date | null | undefined,
  now: Date = new Date()
): Date | null {
  if (nextStatus === 'done') {
    if (prevStatus === 'done' && existingCompletedAt) {
      return existingCompletedAt;
    }
    return now;
  }
  return null;
}
