import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  ChevronDown,
  Activity,
  BarChart3,
  ClipboardList,
  FileText,
  Info,
  MessageSquare,
  Target,
  Trophy,
} from 'lucide-react';
import { formatUnreadBadgeCount } from '../../utils/chatHelpers';
import { MatchIntelligenceMark } from '../ask/MatchIntelligenceMark';

export type MatchTab =
  'live' | 'scorecard' | 'analytics' | 'predictions' | 'leaderboard' | 'chat' | 'ask' | 'recap' | 'info';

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
  { id: 'chat', label: 'Fan Chat' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'ask', label: 'Ask the Match' },
  { id: 'recap', label: 'Recap' },
  { id: 'info', label: 'Match Info' },
];

function TabIcon({ id, active }: { id: MatchTab; active: boolean }) {
  const cls = active ? 'text-[var(--primary)]' : 'text-[var(--text-muted)]';
  switch (id) {
    case 'live':
      return <Activity size={14} aria-hidden="true" className={cls} />;
    case 'scorecard':
      return <ClipboardList size={14} aria-hidden="true" className={cls} />;
    case 'analytics':
      return <BarChart3 size={14} aria-hidden="true" className={cls} />;
    case 'predictions':
      return <Target size={14} aria-hidden="true" className={cls} />;
    case 'leaderboard':
      return <Trophy size={14} aria-hidden="true" className={cls} />;
    case 'chat':
      return <MessageSquare size={14} aria-hidden="true" className={cls} />;
    case 'ask':
      return <MatchIntelligenceMark size={14} className={cls} />;
    case 'recap':
      return <FileText size={14} aria-hidden="true" className={cls} />;
    case 'info':
      return <Info size={14} aria-hidden="true" className={cls} />;
  }
}

const primary = TABS.slice(0, 5);
const extras = TABS.slice(5);
const shortLabels = ['Live', 'Card', 'Stats', 'Predict', 'Chat'];
export function isPrimaryTab(tab: MatchTab) {
  return primary.some((item) => item.id === tab);
}

export const MatchNavigation = memo(function MatchNavigation({
  activeTab,
  onSelectTab,
  chatUnreadCount = 0,
  hasRecapIndicator = false,
}: MatchNavigationProps) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [open, setOpen] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const secondary = extras.find((item) => item.id === activeTab);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !more.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  useEffect(() => {
    setOpen(false);
  }, [activeTab]);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIndex = (index + 1) % primary.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (index - 1 + primary.length) % primary.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = primary.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const targetTab = primary[nextIndex]!;
      onSelectTab(targetTab.id);
      buttonRefs.current[nextIndex]?.focus({ preventScroll: true });
    }
  };

  return (
    <nav aria-label="Match sections" className="kb-sections surface-card">
      <div role="tablist" aria-label="Match sections" className="kb-primary-tabs">
        {primary.map((tab, index) => {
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
                  : tab.label
              }
              tabIndex={isSelected || (secondary && index === 0) ? 0 : -1}
              onKeyDown={(e) => handleKeyDown(e, index)}
              onClick={() => onSelectTab(tab.id)}
              className="kb-section"
            >
              <TabIcon id={tab.id} active={isSelected} />
              <span className="hidden md:inline">{tab.label}</span>
              <span className="md:hidden">{shortLabels[index]}</span>
              {unreadLabel && (
                <span aria-hidden className="kb-unread">
                  {unreadLabel}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div ref={more} className="kb-more relative">
        <button
          ref={trigger}
          type="button"
          className="kb-section"
          aria-expanded={open}
          data-current={!!secondary}
          aria-label={secondary ? 'More, ' + secondary.label : 'More'}
          onClick={() => setOpen((value) => !value)}
        >
          {secondary ? <TabIcon id={secondary.id} active /> : <ChevronDown size={16} aria-hidden />}
          <span className="hidden md:inline">{secondary?.label ?? 'More'}</span>
          <span className="md:hidden">
            {secondary
              ? (
                  { leaderboard: 'Ranks', ask: 'Ask', recap: 'Recap', info: 'Info' } as Record<
                    string,
                    string
                  >
                )[secondary.id]
              : 'More'}
          </span>
          {hasRecapIndicator && <span className="kb-unread" aria-label="New recap available" />}
        </button>
        <div hidden={!open} className="kb-more-panel surface-card">
          {extras.map((item) => (
            <button
              key={item.id}
              id={'tab-' + item.id}
              type="button"
              aria-current={item.id === activeTab ? 'page' : undefined}
              aria-controls={item.id === activeTab ? 'tabpanel-' + item.id : undefined}
              aria-label={
                item.id === 'recap' && hasRecapIndicator
                  ? 'Recap, new innings recap available'
                  : item.label
              }
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
                onSelectTab(item.id);
              }}
            >
              <TabIcon id={item.id} active={item.id === activeTab} />
              {item.label}
              {item.id === 'recap' && hasRecapIndicator && <small>New</small>}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="kb-ask-link"
        aria-label="Ask the Match shortcut"
        onClick={() => onSelectTab('ask')}
      >
        <MatchIntelligenceMark size={18} /> <span>Ask AI</span>
      </button>
    </nav>
  );
});
