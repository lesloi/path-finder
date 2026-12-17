import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useId, useRef, type ReactNode } from 'react';

import {
  LIST_FRAME,
  LIST_FRAME_FOLDED,
  PANEL,
  PANEL_FOLDED,
  SIDE_FRAME,
  SIDE_FRAME_FOLDED,
  tip,
} from '../components/index.ts';

// A folded desktop panel is gone from the map but for its tab, against the edge of the screen; an unfolded one carries
// the tab on its outer edge, in the middle. The panel is hidden, not unmounted: what is typed in the form stays.
const FOLD_TAB =
  'pointer-events-auto absolute top-1/2 grid h-12 w-6 -translate-y-1/2 place-items-center bg-surface text-ink shadow-float hover:bg-surface-2';

export function FoldablePanel({
  testId,
  side,
  folded,
  label,
  ariaLabel,
  tabShown = true,
  onToggle,
  children,
}: {
  testId: string;
  side: 'left' | 'right';
  folded: boolean;
  label: string;
  ariaLabel?: string;
  tabShown?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const tab = useRef<HTMLButtonElement>(null);
  const left = side === 'left';
  const frame = left ? (folded ? SIDE_FRAME_FOLDED : SIDE_FRAME) : folded ? LIST_FRAME_FOLDED : LIST_FRAME;
  // The chevron points where the panel goes, or where it comes from.
  const Icon = left === folded ? ChevronRight : ChevronLeft;
  return (
    <div className={frame}>
      <aside
        id={id}
        ref={panel}
        className={folded ? `${PANEL} ${PANEL_FOLDED}` : PANEL}
        aria-label={ariaLabel}
        inert={folded}
      >
        {children}
      </aside>
      {tabShown && (
        <button
          ref={tab}
          type="button"
          data-testid={testId}
          className={`${FOLD_TAB} ${left ? 'left-full rounded-r-md' : 'right-full rounded-l-md'}`}
          aria-expanded={!folded}
          aria-controls={id}
          {...tip(label, left ? 'bottom-start' : 'bottom-end')}
          onClick={() => {
            // The panel is about to be hidden: the focus would be lost with it.
            if (panel.current?.contains(document.activeElement)) tab.current?.focus();
            onToggle();
          }}
        >
          <Icon size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}
