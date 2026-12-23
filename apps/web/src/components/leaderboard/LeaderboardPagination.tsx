import { ChevronLeft, ChevronRight } from 'lucide-react';
import { computePaginationSummary } from '../../utils/leaderboardHelpers';
import { Button } from '../common/Button';

export interface LeaderboardPaginationProps {
  readonly limit: number;
  readonly offset: number;
  readonly rowCount: number;
  readonly totalParticipants: number;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly onPageChange: (nextPage: number) => void;
}

export function LeaderboardPagination({
  limit,
  offset,
  rowCount,
  totalParticipants,
  hasMore,
  loading,
  onPageChange,
}: LeaderboardPaginationProps) {
  const summary = computePaginationSummary({
    limit,
    offset,
    rowCount,
    totalParticipants,
    hasMore,
  });

  if (totalParticipants === 0 || (summary.totalPages <= 1 && !summary.canPrevious && !summary.canNext)) {
    return null;
  }

  return (
    <nav
      aria-label="Leaderboard pagination"
      className="flex flex-wrap items-center justify-between gap-3 px-1 pt-1"
    >
      <p className="text-[12.5px] font-medium text-[var(--text-secondary)] tabular-nums">
        Showing {summary.startRow}–{summary.endRow} of {totalParticipants}
      </p>

      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!summary.canPrevious || loading}
          onClick={() => onPageChange(summary.currentPage - 2)}
          aria-label="Previous leaderboard page"
        >
          <ChevronLeft size={14} aria-hidden="true" />
          <span>Previous</span>
        </Button>

        <span className="px-2 text-[12.5px] font-semibold text-[var(--text-secondary)] tabular-nums">
          Page {summary.currentPage} of {summary.totalPages}
        </span>

        <Button
          variant="secondary"
          size="sm"
          disabled={!summary.canNext || loading}
          onClick={() => onPageChange(summary.currentPage)}
          aria-label="Next leaderboard page"
        >
          <span>Next</span>
          <ChevronRight size={14} aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
