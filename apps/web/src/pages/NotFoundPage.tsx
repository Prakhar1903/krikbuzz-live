import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppLayout } from '../components/layout/AppLayout';

export function NotFoundPage() {
  return (
    <AppLayout>
      <div className="container-shell max-w-[560px] py-16 sm:py-24">
        <section className="surface-card animate-page-enter flex flex-col items-center px-6 py-12 text-center">
          <p className="font-display text-[64px] leading-none font-extrabold text-[var(--primary)]">
            404
          </p>
          <h1 className="mt-3 text-[22px] font-semibold text-[var(--text-primary)]">
            Page not found
          </h1>
          <p className="mt-2 max-w-[38ch] text-[14.5px] text-[var(--text-secondary)]">
            That link doesn&apos;t lead anywhere on Krikbuzz Live. Head back to the Match Centre.
          </p>
          <Link
            to="/"
            className="mt-6 inline-flex min-h-[42px] items-center justify-center gap-2 rounded-[var(--radius-control)] bg-[var(--primary)] px-5 text-[14px] font-semibold text-[var(--primary-contrast)] transition-colors hover:bg-[var(--primary-hover)]"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Go to Match Centre
          </Link>
        </section>
      </div>
    </AppLayout>
  );
}
