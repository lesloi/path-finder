import { isValidElement, useEffect, useEffectEvent, useRef, type ReactNode } from 'react';

import { SHEET_BLEED } from '../components/index.ts';
import { centredCard } from '../core/index.ts';

// The user asked the system for less motion: the carousel then jumps to a card.
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
// Milliseconds a scroll has to rest before the card it stopped on is selected.
const SETTLE_MS = 90;
// Milliseconds after the carousel moved by itself, at most, during which the cards it passes are not selected: the
// end of its scroll or a touch ends it sooner.
const MOVE_MS = 1_100;

/**
 * A row of cards that snaps one at a time to the middle, such as the routes of a phone. The card the user settles
 * on is selected (`onSelect`); a selection made elsewhere, such as a tap on the map, moves the carousel to its card.
 */
export function RouteCarousel({
  selected,
  onSelect,
  testId,
  children,
}: {
  selected?: number | undefined;
  onSelect: (index: number) => void;
  testId?: string;
  children: ReactNode[];
}) {
  const list = useRef<HTMLUListElement>(null);
  const settling = useRef<ReturnType<typeof setTimeout>>(undefined);
  const movingUntil = useRef(0);

  const cards = () => [...list.current!.children] as HTMLElement[];
  const centred = () => {
    const box = list.current!.getBoundingClientRect();
    return centredCard(
      { left: box.left, width: box.width },
      cards().map((card) => {
        const { left, width } = card.getBoundingClientRect();
        return { left, width };
      }),
    );
  };

  const follow = useEffectEvent((index: number) => {
    const card = cards()[index];
    if (!card || centred() === index) return;
    movingUntil.current = Date.now() + MOVE_MS;
    list.current!.scrollTo({
      left: card.offsetLeft - (list.current!.clientWidth - card.offsetWidth) / 2,
      behavior: matchMedia(REDUCED_MOTION_QUERY).matches ? 'auto' : 'smooth',
    });
  });
  useEffect(() => {
    if (selected !== undefined) follow(selected);
  }, [selected]);
  useEffect(() => () => clearTimeout(settling.current), []);

  // What the timer of a scroll reads when it rests: the selection and listener as of then, not as of the scroll.
  const latest = useRef({ selected, onSelect });
  useEffect(() => {
    latest.current = { selected, onSelect };
  });
  const settle = () => {
    if (Date.now() < movingUntil.current) return;
    const index = centred();
    if (index !== undefined && index !== latest.current.selected) latest.current.onSelect(index);
  };

  return (
    <ul
      ref={list}
      data-testid={testId}
      // Vertical moves stay the sheet's own; the next card shows at the edge.
      className={
        `${SHEET_BLEED} relative flex list-none snap-x snap-mandatory gap-2 overflow-x-auto pb-1 ` +
        '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
      }
      // The user takes over from a move the carousel made by itself, or the move is over.
      onPointerDown={() => (movingUntil.current = 0)}
      onScrollEnd={() => (movingUntil.current = 0)}
      onScroll={() => {
        clearTimeout(settling.current);
        settling.current = setTimeout(settle, SETTLE_MS);
      }}
    >
      {children.map((card, index) => (
        // The child's key follows the route when the list is sorted: its DOM node moves rather than remounts.
        <li key={(isValidElement(card) && card.key) || index} className="w-[88%] flex-none snap-center">
          {card}
        </li>
      ))}
    </ul>
  );
}
