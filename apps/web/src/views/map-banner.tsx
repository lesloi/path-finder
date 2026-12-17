import { type ReactNode } from 'react';

// A notice over the map that says what a tap does, with the button that ends it.
export function MapBanner({
  testId,
  actionTestId,
  className = 'rounded-md bg-surface text-ink-2 shadow-float',
  action,
  onAction,
  children,
}: {
  testId: string;
  actionTestId: string;
  /** The box and where it stands: without it, one of the notices stacked at the top. */
  className?: string;
  action: string;
  onAction: () => void;
  children: ReactNode;
}) {
  return (
    <div data-testid={testId} className={`${className} flex items-center gap-3 py-1 pr-1 pl-4`}>
      {children}
      <button
        type="button"
        data-testid={actionTestId}
        className="min-h-touch rounded-full px-3 font-semibold text-accent"
        onClick={onAction}
      >
        {action}
      </button>
    </div>
  );
}
