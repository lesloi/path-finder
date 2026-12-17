import { Crosshair, Flag, X } from 'lucide-react';
import { type ReactNode } from 'react';

import { type AvoidedArea } from '../contract/index.ts';
import { type Position, type RouteSetRequest } from '../core/index.ts';
import { criteriaText, type Language } from '../i18n/index.ts';
import { ICON_BUTTON, tip } from '../components/index.ts';
import { CriteriaForm, type useCriteriaDraft } from './criteria-form.tsx';
import { LocateIcon, StartPointField } from './start-point-field.tsx';

// The start point and the criteria, in the left column of a desktop or in the layer of a phone.
export function CriteriaFields({
  start,
  place,
  desktop,
  criteriaShown,
  startUncovered,
  language,
  picking,
  end,
  endPlace,
  endOpen,
  onEndOpen,
  finishing,
  onFinishToggle,
  onEndClear,
  onEndTyped,
  onEndPlace,
  waypoints,
  avoidedAreas,
  draft,
  searched,
  waypointList,
  avoidedList,
  onStartChange,
  onPlaceChange,
  mapCenter,
  onUnreadable,
  onPick,
  locating,
  onLocate,
  onSubmit,
}: {
  start?: Position | undefined;
  place?: string | undefined;
  desktop: boolean;
  criteriaShown: boolean;
  startUncovered: boolean;
  language: Language;
  picking: boolean;
  end: Position | undefined;
  endPlace: string | undefined;
  endOpen: boolean;
  onEndOpen: () => void;
  finishing: boolean;
  onFinishToggle: () => void;
  onEndClear: () => void;
  onEndTyped: (end: Position) => void;
  onEndPlace: (end: Position, place: string) => void;
  waypoints: Position[];
  avoidedAreas: AvoidedArea[];
  draft: ReturnType<typeof useCriteriaDraft>;
  searched: boolean;
  waypointList: ReactNode;
  avoidedList: ReactNode;
  onStartChange: (start: Position) => void;
  onPlaceChange: (start: Position, place: string) => void;
  mapCenter: () => Position | undefined;
  onUnreadable: () => void;
  onPick: () => void;
  locating: boolean;
  onLocate: () => void;
  onSubmit: (request: RouteSetRequest) => void;
}) {
  const t = criteriaText[language];
  return (
    <>
      <StartPointField
        start={start}
        place={place}
        desktop={desktop}
        language={language}
        picking={picking}
        mapCenter={mapCenter}
        onStartChange={onStartChange}
        onPlaceChange={onPlaceChange}
        onUnreadable={onUnreadable}
      >
        <button
          type="button"
          data-testid="criteria-start-pick"
          className={`${ICON_BUTTON} aria-pressed:text-accent`}
          {...tip(t.chooseOnMap, 'bottom-end')}
          aria-pressed={picking}
          onClick={onPick}
        >
          <Crosshair size={20} aria-hidden />
        </button>
        <button
          type="button"
          className={ICON_BUTTON}
          data-testid="criteria-start-locate"
          {...tip(locating ? t.locating : t.myLocation, 'bottom-end')}
          aria-busy={locating}
          onClick={onLocate}
        >
          <LocateIcon locating={locating} />
        </button>
      </StartPointField>
      {criteriaShown && start && !end && !endOpen && (
        <button
          type="button"
          data-testid="criteria-end-add"
          className="-mt-1 flex items-center gap-2 self-start rounded-md py-1 text-sm font-semibold text-ink-2 hover:text-ink"
          onClick={onEndOpen}
        >
          <Flag size={16} aria-hidden />
          {t.addEnd}
        </button>
      )}
      {criteriaShown && start && (end || endOpen) && (
        <StartPointField
          kind="end"
          autoFocus={!end}
          start={end}
          place={endPlace}
          desktop={desktop}
          language={language}
          picking={finishing}
          mapCenter={mapCenter}
          onStartChange={onEndTyped}
          onPlaceChange={onEndPlace}
          onUnreadable={onUnreadable}
        >
          <button
            type="button"
            data-testid="criteria-end-pick"
            className={`${ICON_BUTTON} aria-pressed:text-accent`}
            {...tip(t.chooseEnd, 'bottom-end')}
            aria-pressed={finishing}
            onClick={onFinishToggle}
          >
            <Crosshair size={20} aria-hidden />
          </button>
          {(end || endOpen) && (
            <button
              type="button"
              data-testid="criteria-end-clear"
              className={ICON_BUTTON}
              {...tip(t.clearEnd, 'bottom-end')}
              onClick={onEndClear}
            >
              <X size={20} aria-hidden />
            </button>
          )}
        </StartPointField>
      )}
      {criteriaShown ? (
        <CriteriaForm
          language={language}
          start={start}
          end={end}
          startUncovered={startUncovered}
          waypoints={waypoints}
          avoidedAreas={avoidedAreas}
          draft={draft}
          searched={searched}
          waypointList={waypointList}
          avoidedList={avoidedList}
          onSubmit={onSubmit}
        />
      ) : (
        <p data-testid="criteria-long-press" className="text-sm text-ink-2">
          {t.longPress}
        </p>
      )}
    </>
  );
}
