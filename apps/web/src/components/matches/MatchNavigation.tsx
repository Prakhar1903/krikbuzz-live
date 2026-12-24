import { useRef, type KeyboardEvent } from 'react';
import { formatUnreadBadgeCount } from '../../utils/chatHelpers';

export type MatchTab = 'live' | 'scorecard' | 'predictions' | 'leaderboard' | 'chat' | 'info';

export interface MatchNavigationProps {
  readonly activeTab: MatchTab;
  readonly onSelectTab: (tab: MatchTab) => void;
  readonly chatUnreadCount?: number;
}

const TABS: ReadonlyArray<{ readonly id: MatchTab; readonly label: string }> = [
  { id: 'live', label: 'Live' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'info', label: 'Match Info' },
];

export function MatchNavigation({
  activeTab,
  onSelectTab,
  chatUnreadCount = 0,
}: MatchNavigationProps) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = TABS[nextIndex]!;
      onSelectTab(targetTab.id);
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <nav aria-label="Match sections" className="border-b border-[var(--border)]">
      <div role="tablist" className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-2">
        {TABS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
          const unreadLabel = tab.id === 'chat' ? formatUnreadBadgeCount(chatUnreadCount) : '';
          return (
            <button
              key={tab.id}
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`tabpanel-${tab.id}`}
              aria-label={
                tab.id === 'chat' && chatUnreadCount > 0
                  ? `Fan Chat, ${chatUnreadCount} unread ${chatUnreadCount === 1 ? 'message' : 'messages'}`
                  : undefined
              }
              tabIndex={isSelected ? 0 : -1}
              onKeyDown={(e) => handleKeyDown(e, index)}
              onClick={() => onSelectTab(tab.id)}
              className={`relative min-h-[44px] shrink-0 whitespace-nowrap px-3.5 py-2.5 text-[14px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:px-4 ${
                isSelected
                  ? 'text-[var(--primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{tab.label}</span>
              {unreadLabel && (
                <span
                  aria-hidden="true"
                  className="ml-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--primary)] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[var(--primary-contrast)] tabular-nums"
                >
                  {unreadLabel}
                </span>
              )}
              {isSelected && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-full bg-[var(--primary)] transition-opacity duration-200"
                />
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
