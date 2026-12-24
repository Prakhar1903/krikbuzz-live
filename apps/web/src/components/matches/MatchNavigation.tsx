import { useEffect, useRef, type KeyboardEvent } from 'react';
import { formatUnreadBadgeCount } from '../../utils/chatHelpers';
import { MatchIntelligenceMark } from '../ask/MatchIntelligenceMark';

export type MatchTab = 'live' | 'scorecard' | 'analytics' | 'predictions' | 'leaderboard' | 'chat' | 'ask' | 'recap' | 'info';

export interface MatchNavigationProps {
  readonly activeTab: MatchTab;
  readonly onSelectTab: (tab: MatchTab) => void;
  readonly chatUnreadCount?: number;
  readonly hasRecapIndicator?: boolean;
}

const TABS: ReadonlyArray<{ readonly id: MatchTab; readonly label: string }> = [
  { id: 'live', label: 'Live' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask the Match' },
  { id: 'recap', label: 'Recap' },
  { id: 'info', label: 'Match Info' },
];

export function MatchNavigation({
  activeTab,
  onSelectTab,
  chatUnreadCount = 0,
  hasRecapIndicator = false,
}: MatchNavigationProps) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const activeIndex = TABS.findIndex((t) => t.id === activeTab);
    if (activeIndex >= 0) {
      buttonRefs.current[activeIndex]?.scrollIntoView({
        behavior: activeTab === 'chat' || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        inline: 'nearest',
        block: 'nearest',
      });
    }
  }, [activeTab]);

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
      <div
        role="tablist"
        aria-label="Match sections"
        className="flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-2"
      >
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
              aria-controls={isSelected ? `tabpanel-${tab.id}` : undefined}
              aria-label={
                tab.id === 'chat' && chatUnreadCount > 0
                  ? `${tab.label}, ${chatUnreadCount} unread ${chatUnreadCount === 1 ? 'message' : 'messages'}`
                  : tab.id === 'recap' && hasRecapIndicator
                    ? 'Recap, new innings recap available'
                    : undefined
              }
              tabIndex={isSelected ? 0 : -1}
              onKeyDown={(e) => handleKeyDown(e, index)}
              onClick={() => onSelectTab(tab.id)}
              className={`relative inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 py-2.5 text-[12px] min-[375px]:px-2.5 min-[375px]:text-[13px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:px-4 sm:text-[14px] ${
                isSelected
                  ? 'text-[var(--primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.id === 'ask' && (
                <MatchIntelligenceMark size={14} className="text-[var(--primary)]" />
              )}
              <span>{tab.label}</span>
              {unreadLabel && (
                <span
                  aria-hidden="true"
                  className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--primary)] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[var(--primary-contrast)] tabular-nums"
                >
                  {unreadLabel}
                </span>
              )}
              {tab.id === 'recap' && hasRecapIndicator && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]"
                />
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
