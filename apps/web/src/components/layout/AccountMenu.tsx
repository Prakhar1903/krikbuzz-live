import { useEffect, useRef, useState } from 'react';
import { ChevronDown, LogOut, Shield, User } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { getInitials } from '../../utils/format';

export function AccountMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!user) return null;

  const initials = getInitials(user.name);

  const handleLogout = () => {
    setOpen(false);
    logout();
    navigate('/', { replace: true });
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls="account-menu-panel"
        aria-label={`Account menu for ${user.name}`}
        className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--surface)] px-2 pr-2.5 text-[14px] font-medium text-[var(--text-primary)] transition-[background-color,border-color] duration-150 hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <span
          aria-hidden="true"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--navy)] font-display text-[13px] font-bold tracking-[0.04em] text-[#c5f64a]"
        >
          {initials}
        </span>
        <span className="hidden max-w-[120px] truncate sm:inline">{user.name}</span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={`text-[var(--text-muted)] transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          id="account-menu-panel"
          className="animate-menu-in absolute right-0 z-50 mt-2 w-60 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-[var(--shadow-md)]"
        >
          <div className="border-b border-[var(--border)] px-3 py-2.5">
            <p className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
              {user.name}
            </p>
            <p className="truncate text-[12.5px] text-[var(--text-muted)]">{user.email}</p>
          </div>

          <div className="py-1">
            <Link
              to="/account"
              onClick={() => setOpen(false)}
              className="flex min-h-[40px] items-center gap-2.5 rounded-[8px] px-3 text-[14px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              <User size={16} aria-hidden="true" className="text-[var(--text-muted)]" />
              My account
            </Link>

            {user.role === 'admin' && (
              <Link
                to="/admin"
                onClick={() => setOpen(false)}
                className="flex min-h-[40px] items-center gap-2.5 rounded-[8px] px-3 text-[14px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                <Shield size={16} aria-hidden="true" className="text-[var(--primary)]" />
                Admin panel
              </Link>
            )}
          </div>

          <div className="border-t border-[var(--border)] pt-1">
            <button
              type="button"
              onClick={handleLogout}
              className="flex min-h-[40px] w-full items-center gap-2.5 rounded-[8px] px-3 text-left text-[14px] font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-soft)] cursor-pointer"
            >
              <LogOut size={16} aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
