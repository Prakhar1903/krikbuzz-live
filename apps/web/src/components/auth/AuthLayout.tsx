import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../brand/BrandLogo';
import { ThemeToggle } from '../common/ThemeToggle';

export interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}

export function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div className="min-h-dvh bg-[var(--background)] text-[var(--text-primary)] lg:grid lg:grid-cols-[48%_52%]">
      {/* Desktop artwork panel */}
      <aside
        aria-label="Krikbuzz Live branding"
        className="relative hidden overflow-hidden bg-[#050d20] text-white lg:flex lg:flex-col lg:justify-between lg:p-10 xl:p-14"
      >
        <img
          src="/images/auth-stadium.webp"
          alt=""
          aria-hidden="true"
          width={864}
          height={1152}
          fetchPriority="high"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-80"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(5,13,32,0.88)_0%,rgba(5,13,32,0.45)_52%,rgba(5,13,32,0.9)_100%)]"
        />
        <svg
          aria-hidden="true"
          viewBox="0 0 600 800"
          fill="none"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.18]"
        >
          <path
            d="M-40 620 C160 440 340 280 640 120"
            stroke="#C5F64A"
            strokeWidth="2"
            strokeDasharray="6 7"
          />
          <path
            d="M-20 690 C210 520 390 360 660 220"
            stroke="#FFFFFF"
            strokeWidth="1.2"
            opacity="0.45"
          />
        </svg>

        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" aria-label="Back to Match Centre" className="rounded-[8px]">
            <BrandLogo tone="light" />
          </Link>
        </div>

        <div className="relative z-10 max-w-[420px]">
          <p className="font-display text-[clamp(44px,4.6vw,64px)] leading-[0.94] font-extrabold tracking-[0.005em] text-white uppercase">
            Every ball.
            <br />
            <span className="text-[#c5f64a]">Every moment.</span>
          </p>
          <p className="mt-4 text-[15px] leading-relaxed text-slate-300">
            Follow international cricket under the floodlights with a fast, distraction-free match
            centre.
          </p>
        </div>

        <div className="relative z-10 flex items-center gap-3 text-[12.5px] text-slate-400">
          <span>Krikbuzz Live</span>
          <span aria-hidden="true">·</span>
          <span>Match Centre</span>
        </div>
      </aside>

      {/* Form side */}
      <div className="flex min-h-dvh flex-col bg-[var(--surface)] lg:bg-[var(--background)]">
        {/* Mobile & top utility header */}
        <header className="safe-pad-top flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:px-6 lg:border-b-0 lg:bg-transparent lg:px-10 lg:pt-8">
          <Link to="/" aria-label="Krikbuzz Live home" className="lg:hidden">
            <BrandLogo />
          </Link>

          <Link
            to="/"
            className="hidden items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-[14px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] lg:inline-flex"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Back to Match Centre
          </Link>

          <ThemeToggle />
        </header>

        <main className="flex flex-1 flex-col justify-start px-4 pt-6 pb-10 sm:px-6 lg:justify-center lg:px-12 lg:py-10">
          <div className="mx-auto w-full max-w-[420px]">
            <Link
              to="/"
              className="mb-4 inline-flex min-h-[28px] items-center gap-1.5 text-[13.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] lg:hidden"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Back to Match Centre
            </Link>

            <div className="lg:surface-card lg:p-8">
              <div className="mb-6">
                <h1 className="font-display text-[32px] leading-[1.05] font-extrabold tracking-[0.005em] text-[var(--text-primary)] uppercase sm:text-[34px]">
                  {title}
                </h1>
                <p className="mt-1.5 text-[15px] text-[var(--text-secondary)]">{subtitle}</p>
              </div>

              {children}
            </div>

            <div className="mt-6 text-center text-[14px] text-[var(--text-secondary)]">
              {footer}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
