import { forwardRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';

export interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  id: string;
  hasError?: boolean;
  describedBy?: string;
  showCapsLockWarning?: boolean;
}

export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  function PasswordField(
    {
      id,
      hasError = false,
      describedBy,
      showCapsLockWarning = true,
      className = '',
      onKeyDown,
      onKeyUp,
      onBlur,
      ...props
    },
    ref,
  ) {
    const [visible, setVisible] = useState(false);
    const [capsLockOn, setCapsLockOn] = useState(false);

    const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
      if (showCapsLockWarning && typeof event.getModifierState === 'function') {
        setCapsLockOn(event.getModifierState('CapsLock'));
      }
    };

    const capsId = capsLockOn && showCapsLockWarning ? `${id}-capslock` : undefined;
    const mergedDescribedBy = [describedBy, capsId].filter(Boolean).join(' ') || undefined;

    return (
      <div>
        <div className="relative">
          <input
            ref={ref}
            id={id}
            type={visible ? 'text' : 'password'}
            aria-invalid={hasError || undefined}
            aria-describedby={mergedDescribedBy}
            onKeyDown={(e) => {
              handleKey(e);
              onKeyDown?.(e);
            }}
            onKeyUp={(e) => {
              handleKey(e);
              onKeyUp?.(e);
            }}
            onBlur={(e) => {
              setCapsLockOn(false);
              onBlur?.(e);
            }}
            className={`kb-input pr-12 ${className}`}
            {...props}
          />
          <button
            type="button"
            onClick={() => setVisible((prev) => !prev)}
            aria-label={visible ? 'Hide password' : 'Show password'}
            aria-pressed={visible}
            className="absolute top-1/2 right-1 inline-flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-[8px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
          </button>
        </div>
        {capsLockOn && showCapsLockWarning && (
          <p
            id={capsId}
            role="status"
            className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-[var(--warning)]"
          >
            <AlertTriangle size={13} aria-hidden="true" />
            Caps Lock is on
          </p>
        )}
      </div>
    );
  },
);
