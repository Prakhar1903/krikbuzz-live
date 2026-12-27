import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuthLiveScore } from '../../hooks/useAuthLiveScore';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { BrandLogo } from '../brand/BrandLogo';
import { ThemeToggle } from '../common/ThemeToggle';
import { AuthLiveBanner } from './AuthLiveBanner';

interface AuthShellContextValue {
  readonly insideShell: boolean;
  readonly setIlluminated: (illuminated: boolean) => void;
}

const AuthShellContext = createContext<AuthShellContextValue>({
  insideShell: false,
  setIlluminated: () => {},
});

export function useAuthEntranceControls() {
  return useContext(AuthShellContext);
}

const STADIUM_PARTICLES: ReadonlyArray<{
  readonly left: string;
  readonly top: string;
  readonly size: string;
  readonly delay: string;
}> = [
  { left: '12%', top: '24%', size: '3px', delay: '0s' },
  { left: '24%', top: '16%', size: '2px', delay: '1.2s' },
  { left: '41%', top: '31%', size: '2.5px', delay: '2.4s' },
  { left: '56%', top: '19%', size: '2px', delay: '0.8s' },
  { left: '78%', top: '26%', size: '3px', delay: '1.9s' },
  { left: '88%', top: '44%', size: '2px', delay: '3.1s' },
];

/**
 * Persistent full-screen "Under the Floodlights" entrance shell.
 * Mounts once across Login <-> Signup transitions so stadium photography,
 * subtle zoom animation, particles, and the live WebSocket remain uninterrupted.
 */
export function AuthEntranceShell({ children }: { children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const live = useAuthLiveScore(reducedMotion);
  const [illuminated, setIlluminated] = useState(false);

  const ctxValue = useMemo<AuthShellContextValue>(
    () => ({
      insideShell: true,
      setIlluminated,
    }),
    [],
  );

  return (
    <AuthShellContext.Provider value={ctxValue}>
      <div className="relative flex min-h-dvh flex-col bg-[#040b1b] text-white">
        {/* Full-bleed responsive night stadium backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#040b1b] select-none"
        >
          <picture className="block h-full w-full">
            <source
              media="(max-width: 1023px) and (orientation: portrait)"
              type="image/avif"
              srcSet="/images/auth-floodlights-mobile-sm.avif 480w, /images/auth-floodlights-mobile.avif 756w"
              sizes="100vw"
            />
            <source
              media="(max-width: 1023px) and (orientation: portrait)"
              type="image/webp"
              srcSet="/images/auth-floodlights-mobile-sm.webp 480w, /images/auth-floodlights-mobile.webp 756w"
              sizes="100vw"
            />
            <source
              type="image/avif"
              srcSet="/images/auth-floodlights-wide-md.avif 960w, /images/auth-floodlights-wide.avif 1344w"
              sizes="100vw"
            />
            <source
              type="image/webp"
              srcSet="/images/auth-floodlights-wide-md.webp 960w, /images/auth-floodlights-wide.webp 1344w"
              sizes="100vw"
            />
            <img
              src="/images/auth-floodlights-wide-md.webp"
              alt=""
              width={1344}
              height={756}
              fetchPriority="high"
              decoding="async"
              className="auth-stadium-zoom h-full w-full object-cover object-top lg:object-[38%_52%]"
            />
          </picture>

          {/* Subtle navy broadcast scrim keeping crowd, floodlights, and pitch clearly visible */}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_75%_50%_at_34%_12%,rgba(74,134,255,0.22),transparent_68%),linear-gradient(90deg,rgba(4,11,27,0.68)_0%,rgba(4,11,27,0.12)_48%,rgba(4,11,27,0.58)_100%),linear-gradient(180deg,rgba(4,11,27,0.52)_0%,rgba(4,11,27,0.04)_44%,rgba(4,11,27,0.82)_100%)]" />

          {/* Floodlight bloom intensified subtly when user authenticates */}
          <div
            className={`absolute inset-0 bg-[radial-gradient(ellipse_60%_45%_at_32%_8%,rgba(197,246,74,0.22),transparent_65%),radial-gradient(ellipse_45%_35%_at_75%_14%,rgba(147,197,253,0.22),transparent_68%)] transition-opacity duration-300 ${
              illuminated ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Atmospheric floodlight particles (omitted under prefers-reduced-motion) */}
          {!reducedMotion && (
            <div className="absolute inset-0">
              {STADIUM_PARTICLES.map((p, idx) => (
                <span
                  key={idx}
                  className="auth-particle absolute rounded-full bg-[#c5f64a]"
                  style={{
                    left: p.left,
                    top: p.top,
                    width: p.size,
                    height: p.size,
                    animationDelay: p.delay,
                  }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Minimal transparent broadcast top bar */}
        <header className="relative z-20 flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5 safe-pad-top min-[360px]:px-4 sm:px-6 lg:mx-auto lg:w-full lg:max-w-[1440px] lg:gap-3 lg:px-10 lg:pt-5 lg:pb-2 xl:px-14">
          <Link
            to="/"
            aria-label="Krikbuzz Live home"
            className="inline-flex min-h-11 min-w-0 items-center rounded-[10px] max-[359px]:origin-left max-[359px]:scale-[0.88]"
          >
            <BrandLogo tone="light" />
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 min-[360px]:gap-2">
            <ThemeToggle className="min-h-11 min-w-11 !border-white/20 !bg-[#050f24]/65 !text-white backdrop-blur-md hover:!bg-[#050f24]/88" />
            <Link
              to="/"
              aria-label="Continue as guest"
              className="inline-flex min-h-11 items-center gap-1 rounded-full border border-white/20 bg-[#050f24]/65 px-2.5 text-[12.5px] font-semibold text-white whitespace-nowrap backdrop-blur-md transition-colors hover:border-white/40 hover:bg-[#050f24]/90 min-[360px]:gap-1.5 min-[360px]:px-3.5 min-[360px]:text-[13.5px] sm:px-4"
            >
              <span className="hidden min-[420px]:inline">Continue as guest</span>
              <span className="min-[420px]:hidden">Guest</span>
              <ArrowRight size={14} aria-hidden="true" className="shrink-0" />
            </Link>
          </div>
        </header>

        {/* Main Under-the-Floodlights stage */}
        <main className="relative z-10 flex flex-1 flex-col lg:mx-auto lg:grid lg:w-full lg:max-w-[1440px] lg:grid-cols-[minmax(0,1fr)_minmax(420px,456px)] lg:items-center lg:gap-10 lg:px-10 lg:pt-2 lg:pb-8 xl:gap-14 xl:px-14">
          {/* Desktop Left Editorial Hero + Live Scoreboard */}
          <section
            aria-label="Krikbuzz Live stadium entrance"
            className="hidden lg:flex lg:flex-col lg:justify-center lg:py-4"
          >
            <p className="inline-flex w-fit items-center gap-2 rounded-full border border-white/15 bg-[#050e22]/65 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-200 backdrop-blur-md">
              <span className="size-1.5 rounded-full bg-[#c5f64a]" aria-hidden="true" />
              Under the Floodlights · Live Match Centre
            </p>

            <h2 className="mt-5 font-display text-[clamp(50px,5.1vw,74px)] leading-[0.9] font-extrabold tracking-[0.005em] text-white uppercase drop-shadow-[0_6px_24px_rgba(3,8,22,0.75)]">
              Every ball.
              <br />
              Every emotion.
              <br />
              <span className="text-[#c5f64a]">One game.</span>
            </h2>

            <div className="mt-7">
              <AuthLiveBanner live={live} variant="desktop" />
            </div>
          </section>

          {/* Mobile & Tablet Top Compact Live Scoreboard + Visible Pitch/Floodlights Window */}
          <div className="flex flex-1 flex-col justify-between px-3 pt-1 pb-2 min-[360px]:px-4 sm:px-6 lg:hidden">
            <div className="mx-auto w-full max-w-[456px]">
              <AuthLiveBanner live={live} variant="mobile" />
            </div>
            <div
              className="min-h-[96px] sm:min-h-[24px] [@media(max-height:600px)]:min-h-[48px] [@media(max-height:520px)]:min-h-[12px]"
              aria-hidden="true"
            />
          </div>

          {/* Right Floating Midnight Glass Card (Desktop/Tablet) / Bottom Sheet (Mobile < 640px) */}
          <div className="w-full sm:mx-auto sm:my-auto sm:max-w-[456px] sm:px-4 sm:pb-6 lg:mx-0 lg:max-w-none lg:px-0 lg:pb-0">
            <section
              aria-label="Account access"
              className="auth-surface w-full rounded-t-[28px] border-b-0 px-4 pt-5 pb-[calc(1.1rem+env(safe-area-inset-bottom,0px))] text-[var(--text-primary)] sm:rounded-[24px] sm:border-b sm:p-7 xl:p-8"
            >
              {children}
            </section>
          </div>
        </main>
      </div>
    </AuthShellContext.Provider>
  );
}

export interface AuthLayoutProps {
  mode: 'login' | 'signup';
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}

export function AuthLayout({ mode, title, subtitle, children, footer }: AuthLayoutProps) {
  const { insideShell } = useAuthEntranceControls();

  const cardBody = (
    <div key={mode} className="auth-panel-enter">
      <div className="mb-2.5 flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-2 w-2 rounded-full bg-[#c5f64a] ring-4 ring-[#c5f64a]/20"
        />
        <span className="text-[11px] font-bold uppercase tracking-[0.13em] text-[var(--text-muted)]">
          {mode === 'login' ? 'Member Entrance' : 'Fan Pass'}
        </span>
      </div>

      <div className="mb-3.5 sm:mb-4">
        <h1 className="font-display text-[30px] leading-[1.02] font-extrabold tracking-[0.005em] text-[var(--text-primary)] uppercase sm:text-[34px]">
          {title}
        </h1>
        <p className="mt-1 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          {subtitle}
        </p>
      </div>

      {children}

      <div className="mt-4 flex flex-col items-center gap-1 border-t border-[var(--border)] pt-3.5 text-center text-[14px] text-[var(--text-secondary)]">
        <div>{footer}</div>
        <Link
          to="/"
          className="inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] min-[420px]:hidden"
        >
          Continue as guest
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );

  if (insideShell) {
    return cardBody;
  }

  // Fallback wrapper when rendered directly outside <AuthEntranceShell> (e.g. unit/SSR tests)
  return <AuthEntranceShell>{cardBody}</AuthEntranceShell>;
}
