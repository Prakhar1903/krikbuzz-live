import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { AuthLayout, useAuthEntranceControls } from '../components/auth/AuthLayout';
import { evaluatePasswordStrength } from '../components/auth/authStrength';
import { PasswordField } from '../components/auth/PasswordField';
import { Button } from '../components/common/Button';
import { FormField } from '../components/common/FormField';
import { useAuth } from '../hooks/useAuth';
import { ApiError } from '../services/api';
import { getSafeRedirectPath } from '../utils/redirect';
import { validateSignupForm, type FieldErrors, type SignupFormValues } from '../utils/validation';

export function SignupPage() {
  const { isAuthenticated, status, signup } = useAuth();
  const { setIlluminated } = useAuthEntranceControls();
  const [searchParams] = useSearchParams();
  const redirectTarget = getSafeRedirectPath(searchParams.get('next'), '/');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<SignupFormValues>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdSuccess, setCreatedSuccess] = useState(false);
  const strength = evaluatePasswordStrength(password);

  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIlluminated(submitting || createdSuccess);
    return () => setIlluminated(false);
  }, [submitting, createdSuccess, setIlluminated]);

  if (status === 'authenticated' && isAuthenticated) {
    return <Navigate to={redirectTarget} replace />;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || status === 'restoring') return;

    setFormError(null);
    const errors = validateSignupForm({ name, email, password, confirmPassword });
    setFieldErrors(errors);

    if (errors.name) {
      nameRef.current?.focus();
      return;
    }
    if (errors.email) {
      emailRef.current?.focus();
      return;
    }
    if (errors.password) {
      passwordRef.current?.focus();
      return;
    }
    if (errors.confirmPassword) {
      confirmRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      // Never submit confirmPassword or role to the backend; never trim passwords.
      await signup({
        name: name.trim(),
        email: email.trim(),
        password,
      });
      setCreatedSuccess(true);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.kind === 'conflict') {
          setFieldErrors((prev) => ({
            ...prev,
            email: 'An account with this email already exists.',
          }));
          setFormError('An account with this email already exists. Try signing in instead.');
          emailRef.current?.focus();
        } else if (error.kind === 'rate_limited') {
          setFormError('Too many account attempts. Please wait a few minutes and try again.');
        } else if (error.kind === 'validation') {
          const nextFieldErrors: FieldErrors<SignupFormValues> = {};
          for (const detail of error.details) {
            if (detail.path === 'name') nextFieldErrors.name = detail.message;
            if (detail.path === 'email') nextFieldErrors.email = detail.message;
            if (detail.path === 'password') nextFieldErrors.password = detail.message;
          }
          if (Object.keys(nextFieldErrors).length > 0) {
            setFieldErrors(nextFieldErrors);
          }
          setFormError(error.message);
        } else if (error.kind === 'network' || error.kind === 'timeout') {
          setFormError(error.message);
        } else {
          setFormError('Could not create your account right now. Please try again.');
        }
      } else {
        setFormError('Could not create your account right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      mode="signup"
      title="Join the stands."
      subtitle="Predict every over. Climb the leaderboard. Be part of the action."
      footer={
        <>
          Already have an account?{' '}
          <Link
            to={
              searchParams.get('next')
                ? `/login?next=${encodeURIComponent(searchParams.get('next') ?? '')}`
                : '/login'
            }
            className="inline-flex min-h-11 items-center font-semibold text-[var(--primary)] hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      {createdSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-start gap-2.5 rounded-[10px] border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--success)]"
        >
          <CheckCircle2 size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>Account created — taking your seat…</span>
        </div>
      )}
      {formError && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-[10px] border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--danger)]"
        >
          <AlertCircle size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
        <FormField id="signup-name" label="Full name" error={fieldErrors.name}>
          <input
            ref={nameRef}
            id="signup-name"
            name="name"
            type="text"
            autoComplete="name"
            enterKeyHint="next"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) {
                setFieldErrors((prev) => ({ ...prev, name: undefined }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.name) || undefined}
            aria-describedby={fieldErrors.name ? 'signup-name-error' : undefined}
            placeholder="Aarav Sharma"
            className="kb-input"
          />
        </FormField>

        <FormField id="signup-email" label="Email address" error={fieldErrors.email}>
          <input
            ref={emailRef}
            id="signup-email"
            name="email"
            type="email"
            autoComplete="username"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) {
                setFieldErrors((prev) => ({ ...prev, email: undefined }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.email) || undefined}
            aria-describedby={fieldErrors.email ? 'signup-email-error' : undefined}
            placeholder="you@example.com"
            className="kb-input"
          />
        </FormField>

        <FormField
          id="signup-password"
          label="Password"
          hint="Use 8 to 128 characters."
          error={fieldErrors.password}
        >
          <PasswordField
            ref={passwordRef}
            id="signup-password"
            name="new-password"
            autoComplete="new-password"
            enterKeyHint="next"
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }
            }}
            hasError={Boolean(fieldErrors.password)}
            describedBy={
              [
                fieldErrors.password ? 'signup-password-error' : 'signup-password-hint',
                password.length > 0 ? 'signup-password-strength' : undefined,
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
            placeholder="Create a password"
          />
          {password.length > 0 && (
            <div id="signup-password-strength" className="mt-2 space-y-1" aria-live="polite">
              <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
                {[1, 2, 3, 4].map((step) => {
                  const filled = strength.score >= step;
                  const barTone =
                    strength.score >= 4
                      ? 'bg-[#c5f64a]'
                      : strength.score === 3
                        ? 'bg-emerald-400'
                        : strength.score === 2
                          ? 'bg-amber-400'
                          : 'bg-rose-400';
                  return (
                    <span
                      key={step}
                      className={`h-1.5 rounded-full transition-colors ${
                        filled ? barTone : 'bg-[var(--border-strong)]'
                      }`}
                    />
                  );
                })}
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Guard:{' '}
                <strong className="font-semibold text-[var(--text-primary)]">{strength.label}</strong>
                {' · '}
                {strength.hint}
              </p>
            </div>
          )}
        </FormField>

        <FormField
          id="signup-confirm-password"
          label="Confirm password"
          error={fieldErrors.confirmPassword}
        >
          <PasswordField
            ref={confirmRef}
            id="signup-confirm-password"
            name="confirm-password"
            autoComplete="new-password"
            enterKeyHint="done"
            required
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (fieldErrors.confirmPassword) {
                setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
              }
            }}
            hasError={Boolean(fieldErrors.confirmPassword)}
            describedBy={fieldErrors.confirmPassword ? 'signup-confirm-password-error' : undefined}
            placeholder="Re-enter your password"
          />
        </FormField>

        <Button
          type="submit"
          size="lg"
          loading={submitting || status === 'restoring'}
          className="auth-cta-lime mt-2 w-full font-bold"
        >
          <span>{submitting ? 'Taking your seat…' : 'Create account'}</span>
          {!submitting && <ArrowRight size={17} aria-hidden="true" />}
        </Button>
      </form>
    </AuthLayout>
  );
}
