import { lazy, type ReactNode, type FunctionComponent } from 'react';

function PanelUnavailable() {
  return (
    <div role="alert" className="mx-auto max-w-md px-4 py-8 text-center text-sm">
      <p>This view couldn’t load. Check your connection and refresh for the latest version.</p>
      <button
        type="button"
        className="mt-3 min-h-11 rounded-lg border border-current px-4 font-semibold"
        onClick={() => window.location.reload()}
      >
        Refresh page
      </button>
    </div>
  );
}

// A stale deployment hash or an uncached offline chunk should only replace
// the requested view. Never force a reload while a fan is offline.
export function lazyPanel<T extends (props: never) => ReactNode>(
  load: () => Promise<{ default: T }>,
) {
  type Props = Parameters<T> extends [] ? object : Parameters<T>[0];
  return lazy<FunctionComponent<Props>>(async () => {
    try {
      const { default: View } = await load();
      return { default: View as FunctionComponent<Props> };
    } catch {
      return { default: PanelUnavailable };
    }
  });
}
