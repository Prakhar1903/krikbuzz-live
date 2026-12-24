import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}

export function InstallPrompt() {
  const [offer, setOffer] = useState<InstallEvent | null>(null);
  useEffect(() => {
    function capture(event: Event) {
      event.preventDefault();
      setOffer(event as InstallEvent);
    }
    const clear = () => setOffer(null);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', clear);
    return () => {
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', clear);
    };
  }, []);
  if (!offer) return null;
  return (
    <div className="flex items-center rounded-xl border border-[var(--border)] text-xs font-semibold">
      <button className="flex min-h-11 items-center gap-2 px-3 text-[var(--primary)]"
        onClick={() => { setOffer(null); void offer.prompt().catch(() => undefined); }}>
        <Download size={15} aria-hidden="true" /> Install Krikbuzz
      </button>
      <button className="grid size-11 place-items-center" aria-label="Dismiss install suggestion"
        onClick={() => setOffer(null)}><X size={15} aria-hidden="true" /></button>
    </div>
  );
}
