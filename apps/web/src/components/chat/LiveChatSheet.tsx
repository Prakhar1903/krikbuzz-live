import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function LiveChatSheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const previous = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    desktop.addEventListener('change', onClose);
    return () => {
      desktop.removeEventListener('change', onClose);
      document.body.style.overflow = previous;
      dialog.close();
    };
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-label="Fan chat"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 w-full max-w-xl rounded-t-3xl bg-[var(--background)] text-[var(--text-primary)] backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="safe-pad-bottom px-2">
        <button
          type="button"
          onClick={onClose}
          className="ml-auto flex min-h-11 items-center gap-1 px-3 text-sm font-semibold"
        >
          Close chat <X size={16} aria-hidden />
        </button>
        {children}
      </div>
    </dialog>
  );
}
