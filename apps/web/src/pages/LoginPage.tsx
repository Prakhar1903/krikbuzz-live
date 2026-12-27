import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { AuthLayout, useAuthEntranceControls } from '../components/auth/AuthLayout';
import { PasswordField } from '../components/auth/PasswordField';
import { Button } from '../components/common/Button';
import { FormField } from '../components/common/FormField';
import { useAuth } from '../hooks/useAuth';
import { ApiError } from '../services/api';
import { getSafeRedirectPath } from '../utils/redirect';
import { validateLoginForm, type FieldErrors, type LoginFormValues } from '../utils/validation';

export function LoginPage() {
  const { isAuthenticated, status, login, sessionNotice, clearSessionNotice } = useAuth();
  const { setIlluminated } = useAuthEntranceControls();
  const [searchParams] = useSearchParams();
  const redirectTarget = getSafeRedirectPath(searchParams.get('next'), '/');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<LoginFormValues>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [signedInSuccess, setSignedInSuccess] = useState(false);

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIlluminated(submitting || signedInSuccess);
    return () => setIlluminated(false);
  }, [submitting, signedInSuccess, setIlluminated]);

  if (status === 'authenticated' && isAuthenticated) {
    return <Navigate to={redirectTarget} replace />;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || status === 'restoring') return;

    clearSessionNotice();
    setFormError(null);

    const errors = validateLoginForm({ email, password });
    setFieldErrors(errors);

    if (errors.email) {
      emailRef.current?.focus();
      return;
    }
    if (errors.password) {
      passwordRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      setSignedInSuccess(true);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.kind === 'rate_limited') {
          setFormError('Too many sign-in attempts. Please wait a few minutes and try again.');
        } else if (error.kind === 'invalid_credentials') {
          setFormError('Invalid email or password.');
        } else if (error.kind === 'network' || error.kind === 'timeout') {
          setFormError(error.message);
        } else if (error.kind === 'validation') {
          setFormError('Please enter a valid email address and password.');
        } else {
          setFormError('Could not sign you in right now. Please try again.');
        }
      } else {
        setFormError('Could not sign you in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      mode="login"
      title="Welcome back, skipper."
      subtitle="Your match is already underway."
      footer={
        <>
          New to Krikbuzz Live?{' '}
          <Link
            to={
              searchParams.get('next')
                ? `/signup?next=${encodeURIComponent(searchParams.get('next') ?? '')}`
                : '/signup'
            }
            className="inline-flex min-h-11 items-center font-semibold text-[var(--primary)] hover:underline"
          >
            Join the stands
          </Link>
        </>
      }
    >
      {signedInSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-start gap-2.5 rounded-[10px] border border-[var(--success-border)] bg-[var(--success-soft)] px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--success)]"
        >
          <CheckCircle2 size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>Signed in — entering Match Centre…</span>
        </div>
      )}
      {sessionNotice && !formError && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-[10px] border border-[var(--warning-border)] bg-[var(--warning-soft)] px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--warning)]"
        >
          <AlertCircle size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{sessionNotice}</span>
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

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
        <FormField id="login-email" label="Email address" error={fieldErrors.email}>
          <input
            ref={emailRef}
            id="login-email"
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
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
            placeholder="you@example.com"
            className="kb-input"
          />
        </FormField>

        <FormField id="login-password" label="Password" error={fieldErrors.password}>
          <PasswordField
            ref={passwordRef}
            id="login-password"
            name="password"
            autoComplete="current-password"
            enterKeyHint="done"
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: undefined }));
              }
            }}
            hasError={Boolean(fieldErrors.password)}
            describedBy={fieldErrors.password ? 'login-password-error' : undefined}
            placeholder="Enter your password"
          />
        </FormField>

        <Button
          type="submit"
          size="lg"
          loading={submitting || status === 'restoring'}
          className="auth-cta-lime mt-2 w-full font-bold"
        >
          <span>{submitting ? 'Entering stadium…' : 'Sign in'}</span>
          {!submitting && <ArrowRight size={17} aria-hidden="true" />}
        </Button>
      </form>
    </AuthLayout>
  );
}
