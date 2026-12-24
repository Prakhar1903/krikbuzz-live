import { Check, ChevronDown } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

interface Choice {
  id: string;
  label: string;
  detail: string;
  badge?: string;
  accessibleLabel?: string;
}

interface PickerProps {
  label: string;
  icon: ReactNode;
  value: string;
  options: readonly Choice[];
  onChange: (id: string) => void;
  align?: 'right' | 'center';
}

function getMenuPlacement(trigger: HTMLElement, optionCount: number) {
  const bounds = trigger.getBoundingClientRect();
  const topObstructions = Array.from(
    document.querySelectorAll<HTMLElement>('header.sticky, [aria-label="Sticky match summary"]'),
  );
  const obstructionBottom = topObstructions.reduce((bottom, obstruction) => {
    const rect = obstruction.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight
      ? Math.max(bottom, rect.bottom)
      : bottom;
  }, 0);
  const gap = 8;
  const aboveHeight = Math.max(0, bounds.top - obstructionBottom - gap);
  const belowHeight = Math.max(0, window.innerHeight - bounds.bottom - gap);
  const desiredHeight = Math.min(304, Math.max(88, optionCount * 44 + 12));
  const above = belowHeight < desiredHeight && aboveHeight > belowHeight;

  return {
    above,
    height: Math.min(304, above ? aboveHeight : belowHeight),
  };
}

export function AnalyticsPicker({
  label,
  icon,
  value,
  options,
  onChange,
  align = 'right',
}: PickerProps) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [placement, setPlacement] = useState({ above: false, height: 304 });
  const open = active !== null;
  const selected = options.find((option) => option.id === value) ?? options[0]!;
  const index = Math.max(
    0,
    options.findIndex((option) => option.id === active),
  );
  const search = useRef({ time: 0, text: '' });

  const measurePlacement = useCallback(() => {
    const element = trigger.current;
    if (element) setPlacement(getMenuPlacement(element, options.length));
  }, [options.length]);

  function show() {
    measurePlacement();
    setActive(selected.id);
    search.current.text = '';
  }

  function choose(id: string) {
    onChange(id);
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !list.current?.contains(target)) setActive(null);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener('resize', measurePlacement);
    window.addEventListener('scroll', measurePlacement, true);
    return () => {
      window.removeEventListener('resize', measurePlacement);
      window.removeEventListener('scroll', measurePlacement, true);
    };
  }, [measurePlacement, open]);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = list.current!;
    menu.focus({ preventScroll: true });
    const row = menu.children[index] as HTMLElement;
    if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
    if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight;
  }, [open, index]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
    event.stopPropagation();
    event.preventDefault();
    switch (event.key) {
      case 'Escape':
        setActive(null);
        trigger.current?.focus({ preventScroll: true });
        return;
      case 'Enter':
      case ' ':
        return choose(options[index]!.id);
      case 'Home':
        return setActive(options[0]!.id);
      case 'End':
        return setActive(options.at(-1)!.id);
      case 'ArrowUp':
        return setActive(options[Math.max(0, index - 1)]!.id);
      case 'ArrowDown':
        return setActive(options[Math.min(options.length - 1, index + 1)]!.id);
    }
    if (event.key.length !== 1) return;
    const now = Date.now();
    const text =
      (now - search.current.time < 600 ? search.current.text : '') + event.key.toLowerCase();
    search.current = { time: now, text };
    const match = options.find((option) => option.label.toLowerCase().startsWith(text));
    if (match) setActive(match.id);
  }

  return (
    <div
      className="relative min-w-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setActive(null);
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={label + ', ' + selected.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onMouseDown={(event) => {
          if (open) event.preventDefault();
        }}
        onClick={() => (open ? setActive(null) : show())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            show();
          }
        }}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--primary)] aria-expanded:border-[var(--primary)] sm:px-3.5 sm:text-[13px]"
      >
        <span aria-hidden="true" className="shrink-0 text-[var(--primary)]">
          {icon}
        </span>
        <span className="truncate">{selected.label}</span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={`ml-auto shrink-0 text-[var(--text-secondary)] ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div
          ref={list}
          role="listbox"
          id={listId}
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={listId + '-' + index}
          className={`absolute z-30 w-[min(19rem,calc(100vw-5rem))] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-1.5 shadow-[0_16px_48px_-12px_rgba(0,9,30,0.48)] outline-none ${placement.above ? 'bottom-full mb-2' : 'top-full mt-2'} ${align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2'}`}
          style={{ maxHeight: placement.height }}
          onKeyDown={navigate}
        >
          {options.map((option, i) => (
            <div
              key={option.id}
              id={listId + '-' + i}
              role="option"
              aria-label={option.accessibleLabel}
              aria-selected={option.id === value}
              onClick={() => choose(option.id)}
              className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] aria-selected:text-[var(--primary)] ${i === index ? 'bg-[var(--primary-soft)] ring-1 ring-inset ring-[var(--primary)]' : ''}`}
            >
              {option.badge && (
                <span
                  aria-hidden="true"
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[10px] font-bold text-[var(--primary)]"
                >
                  {option.badge}
                </span>
              )}
              <span className="min-w-0 font-semibold">{option.label}</span>
              <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[var(--text-secondary)]">
                {option.detail}
              </span>
              {option.id === value && <Check size={15} aria-hidden="true" className="shrink-0" />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
