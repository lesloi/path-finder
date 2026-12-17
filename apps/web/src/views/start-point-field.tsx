import { Flag, LoaderCircle, LocateFixed } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';

import { formatPosition, isPlaceQuery, parsePosition, searchPlaces, type Place, type Position } from '../core/index.ts';
import { criteriaText, type Language } from '../i18n/index.ts';

// How long typing pauses before the geocoder is asked: every keystroke would send a prefix, and a pause settles it.
const PLACE_SEARCH_DELAY = 250;

type SearchStatus = 'idle' | 'failed' | 'answered';

// The start point as coordinates, to copy, or to type or paste to set it; or an address or place name, which the
// Géoplateforme turns into coordinates. Coordinates are read here and never sent: they are not a search.
export function StartPointField({
  kind = 'start',
  autoFocus = false,
  start,
  place,
  desktop,
  language,
  picking = false,
  mapCenter,
  onStartChange,
  onPlaceChange,
  onUnreadable,
  children,
}: {
  /** The end point is a field of its own, with the same ways to set it. */
  kind?: 'start' | 'end';
  /** The field takes the focus as it appears: it was asked for. */
  autoFocus?: boolean;
  start?: Position;
  place?: string;
  desktop: boolean;
  language: Language;
  picking?: boolean;
  /** Where the map looks, so that the nearest place comes first; absent before it loads. */
  mapCenter?: () => Position | undefined;
  onStartChange: (start: Position) => void;
  onPlaceChange: (start: Position, place: string) => void;
  /** Coordinates that cannot be read were typed: the view says so in a toast. */
  onUnreadable: () => void;
  /** Buttons at the end of the field. */
  children?: ReactNode;
}) {
  const t = criteriaText[language];
  const id = `criteria-${kind}`;
  const coordinates = start ? formatPosition(start, language) : '';
  // A phone shows the name typed when the start point came from one, where a narrow field has room for either that or
  // the coordinates. A desktop keeps the coordinates, to copy, and names the place beside them.
  const shown = place !== undefined && !desktop ? place : coordinates;
  const [draft, setDraft] = useState(shown);
  const [unreadable, setUnreadable] = useState(false);
  const [places, setPlaces] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [shownBefore, setShownBefore] = useState(shown);
  // The search the field is on: an answer older than the last change of text, or a closing list, is dropped.
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  // A new start point, from the map, the location or a place, replaces what is typed and closes the list.
  if (shown !== shownBefore) {
    setShownBefore(shown);
    setDraft(shown);
    setUnreadable(false);
    setOpen(false);
    setPlaces([]);
    setStatus('idle');
  }
  const inputId = useId();
  const noteId = useId();
  const listId = useId();
  const placeId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const describedBy = [place && desktop && placeId, picking && noteId]
    .filter((id): id is string => Boolean(id))
    .join(' ');

  function cancel() {
    generation.current += 1;
    clearTimeout(timer.current);
    request.current?.abort();
  }

  // Gone with the field: its answer has no one left to reach.
  useEffect(
    () => () => {
      generation.current += 1;
      clearTimeout(timer.current);
      request.current?.abort();
    },
    [],
  );

  function reset() {
    cancel();
    setDraft(shown);
    setUnreadable(false);
    setOpen(false);
    setPlaces([]);
    setStatus('idle');
  }

  function close() {
    cancel();
    setOpen(false);
    setPlaces([]);
    setStatus('idle');
  }

  async function lookup(text: string) {
    const token = ++generation.current;
    clearTimeout(timer.current);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const found = await searchPlaces(text, { signal: controller.signal, near: mapCenter?.() });
    // Another request replaced this one, or the list was closed: its answer is stale.
    if (generation.current !== token) return;
    setStatus(found === undefined ? 'failed' : 'answered');
    setPlaces(found ?? []);
    setActive(0);
    setOpen(true);
  }

  function accept(position: Position, found?: string) {
    cancel();
    setDraft(found !== undefined && !desktop ? found : formatPosition(position, language));
    setUnreadable(false);
    setOpen(false);
    setPlaces([]);
    setStatus('idle');
    if (found === undefined) onStartChange(position);
    else onPlaceChange(position, found);
  }

  function change(value: string) {
    setDraft(value);
    setUnreadable(false);
    setOpen(false);
    setPlaces([]);
    setStatus('idle');
    cancel();
    const text = value.trim();
    if (isPlaceQuery(text)) timer.current = setTimeout(() => void lookup(text), PLACE_SEARCH_DELAY);
  }

  // Enter picks the place under the arrows, searches, or reads coordinates; a blur only sets what it can read.
  function submit() {
    const text = draft.trim();
    if (text === '' || text === shown) return reset();
    if (open) {
      if (places.length > 0) accept(places[active]!.position, places[active]!.label);
      return;
    }
    if (!isPlaceQuery(text)) {
      const position = parsePosition(text);
      if (position) return accept(position);
      setUnreadable(true);
      return onUnreadable();
    }
    void lookup(text);
  }

  function commit() {
    // Enter already said it cannot be read, and a blur would say it twice.
    if (unreadable) return;
    cancel();
    const text = draft.trim();
    if (text === '' || text === shown) return reset();
    if (!isPlaceQuery(text)) {
      const position = parsePosition(text);
      if (position) return accept(position);
      setUnreadable(true);
      return onUnreadable();
    }
    // An address left without a pick was only a search.
    reset();
  }

  function keyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      return submit();
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      return open ? close() : reset();
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        if (places.length > 0) setOpen(true);
        return;
      }
      if (places.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => Math.min(Math.max(current + step, 0), places.length - 1));
      return;
    }
    if (open && (event.key === 'Home' || event.key === 'End')) {
      event.preventDefault();
      if (places.length > 0) setActive(event.key === 'Home' ? 0 : places.length - 1);
    }
  }

  return (
    <div className="relative">
      <div
        className={
          'flex items-center gap-1 rounded-md bg-surface-2 pr-1 focus-within:ring-2 focus-within:ring-accent ' +
          `focus-within:ring-inset ${picking ? 'ring-2 ring-accent ring-inset' : ''}`
        }
      >
        {kind === 'end' ? (
          <Flag size={16} aria-hidden className="ml-3 flex-none text-ink" />
        ) : (
          <span className="ml-3 size-4 flex-none rounded-full border-4 border-start bg-white" />
        )}
        <div className="flex min-h-14 min-w-0 flex-1 flex-col justify-center px-3 py-2">
          <div className="flex min-w-0 items-baseline gap-1">
            <label className="flex-none text-sm text-ink-2" htmlFor={inputId}>
              {kind === 'end' ? t.endPoint : t.startPoint}
            </label>
            {place && desktop && (
              <span className="flex min-w-0 items-baseline gap-1 text-sm text-ink-2">
                <span aria-hidden>·</span>
                <span id={placeId} data-testid={`${id}-place`} className="truncate">
                  {place}
                </span>
              </span>
            )}
          </div>
          <input
            id={inputId}
            data-testid={id}
            autoFocus={autoFocus}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && places.length > 0 ? optionId(active) : undefined}
            aria-describedby={describedBy === '' ? undefined : describedBy}
            className="w-full bg-transparent outline-none placeholder:text-ink-2"
            value={draft}
            placeholder={t.startPlaceholder}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={unreadable}
            onChange={(event) => change(event.target.value)}
            // Selected at once, to copy or to replace.
            onFocus={(event) => event.target.select()}
            onBlur={commit}
            onKeyDown={keyDown}
          />
        </div>
        {children}
      </div>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t.placeResults}
          className={
            // In the flow, not floating: the panel already scrolls, and an inner scroll hides that there are more results.
            'mt-1 rounded-lg border border-border bg-surface p-2'
          }
        >
          {places.length === 0 ? (
            <li role="presentation" data-testid={`${id}-no-place`} className="px-3 py-2 text-sm text-ink-2">
              {status === 'failed' ? t.placeSearchFailed : t.noPlace}
            </li>
          ) : (
            places.map((option, index) => (
              <li
                key={`${option.position[0]},${option.position[1]},${index}`}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                data-testid={`${id}-place-${index}`}
                // The input keeps the focus: a click on an option must not blur it, which would close the list first.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                onClick={() => accept(option.position, option.label)}
                className={
                  'flex min-h-touch cursor-pointer flex-col justify-center rounded-md px-3 py-1.5 ' +
                  (index === active ? 'bg-surface-2' : '')
                }
              >
                <span className="truncate text-sm font-medium text-ink">{option.label}</span>
                {option.context && <span className="truncate text-xs text-ink-2">{option.context}</span>}
              </li>
            ))
          )}
        </ul>
      )}
      <p role="status" data-testid={`${id}-status`} className="sr-only">
        {open &&
          (places.length > 0 ? t.placeCount(places.length) : status === 'failed' ? t.placeSearchFailed : t.noPlace)}
      </p>
      {picking && (
        <p id={noteId} data-testid="criteria-pick-note" className="mt-1 px-3 text-sm text-ink-2">
          {t.clickMap}
        </p>
      )}
    </div>
  );
}

export function LocateIcon({ locating }: { locating: boolean }) {
  return locating ? (
    <LoaderCircle size={20} aria-hidden className="animate-spin motion-reduce:animate-none" />
  ) : (
    <LocateFixed size={20} aria-hidden />
  );
}
