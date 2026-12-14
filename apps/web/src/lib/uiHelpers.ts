export type NormalizedRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/**
 * Computes up to 2 uppercase initials from a display name or username.
 */
export function getInitials(name: string | null | undefined): string {
  if (!name || typeof name !== 'string') return '?';
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) {
    return words[0]!.slice(0, 2).toUpperCase();
  }
  return `${words[0]![0] ?? ''}${words[1]![0] ?? ''}`.toUpperCase();
}

/**
 * Clamps a percentage value to [0, 100] for StatRing rendering.
 */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Normalizes request status strings to one of the 4 StatusChip variants.
 */
export function normalizeRequestStatus(status: string | null | undefined): NormalizedRequestStatus {
  const normalized = (status ?? '').trim().toLowerCase();
  if (
    normalized === 'pending' ||
    normalized === 'approved' ||
    normalized === 'rejected' ||
    normalized === 'cancelled'
  ) {
    return normalized;
  }
  return 'pending';
}

export interface PaginatedSlice<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startItem: number;
  endItem: number;
}

/**
 * Computes a clamped 1-indexed page slice for DataTable client-side pagination.
 */
export function paginateItems<T>(
  allItems: readonly T[],
  requestedPage: number,
  requestedPageSize: number
): PaginatedSlice<T> {
  const pageSize =
    Number.isInteger(requestedPageSize) && requestedPageSize > 0 ? requestedPageSize : 10;
  const totalItems = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const rawPage = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const page = Math.min(rawPage, totalPages);

  if (totalItems === 0) {
    return {
      items: [],
      page: 1,
      pageSize,
      totalItems: 0,
      totalPages: 1,
      startItem: 0,
      endItem: 0,
    };
  }

  const startIdx = (page - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalItems);
  return {
    items: allItems.slice(startIdx, endIdx),
    page,
    pageSize,
    totalItems,
    totalPages,
    startItem: startIdx + 1,
    endItem: endIdx,
  };
}
