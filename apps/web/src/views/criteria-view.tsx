import {
  Ban,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Crosshair,
  Flag,
  LoaderCircle,
  LocateFixed,
  MapPinCheck,
  MapPinPlus,
  X,
  Navigation2,
  Scan,
  Settings,
} from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';

import {
  areaContains,
  AVOIDED_AREA_RADIUS,
  MAX_AVOIDED_AREAS,
  MAX_WAYPOINTS,
  type AvoidedArea,
} from '../contract/index.ts';
import { useCoverage, useSettings } from '../state/index.ts';
import { CriteriaBar } from './criteria-bar.tsx';
import { CriteriaForm, criteriaChanged, criteriaRequest, useCriteriaDraft } from './criteria-form.tsx';
import { GpxImportButton } from './gpx-import-button.tsx';
import { RouteDock } from './route-dock.tsx';
import { RouteErrorToast } from './route-error-toast.tsx';
import { AvoidedAreaList } from './avoided-area-list.tsx';
import { WaypointList } from './waypoint-list.tsx';
import { SearchingPanel } from './searching-panel.tsx';
import { useRouteBrowser } from './use-route-browser.ts';
import { RouteSetView } from './route-set-view.tsx';
import {
  criteriaSummary,
  importGpx,
  MAX_IMPORT_FILE_BYTES,
  DEFAULT_AVOIDED_RADIUS,
  fitRadius,
  maxRadiusAround,
  formatPosition,
  isCovered,
  isPlaceQuery,
  parsePosition,
  reverseRoute,
  routeOrder,
  routesAtPace,
  searchPlaces,
  type Place,
  type Position,
  type RouteSetRequest,
  kmBetween,
  waypointPoiAt,
  waypointPoiKey,
  type WaypointPoi,
  type WaypointPois,
  shownPoiCategories,
} from '../core/index.ts';
import { commonText, criteriaText, routesText, type Language } from '../i18n/index.ts';
import {
  LazyStartPointMap,
  type MapHandle,
  type MapView,
  BottomSheet,
  FLOATING_BUTTON,
  ICON_BUTTON,
  LayersControl,
  LIST_FRAME,
  LIST_FRAME_FOLDED,
  PANEL,
  PANEL_FOLDED,
  PRIMARY_BUTTON,
  SIDE_FRAME,
  SIDE_FRAME_FOLDED,
  SubPage,
  tip,
  Toast,
  useToastTimeout,
  useDesktop,
} from '../components/index.ts';

// A route set can fold its sheet down to the handle, the sheet of the form cannot.
const SHEET_STOPS = ['folded', 'collapsed', 'expanded'] as const;

// The bottom-right buttons: the location or reframe one, the waypoint one, the avoided area one, the layers, the
// north. On phones they stack up from the bottom, over the sheet; on desktops they line up from the right, above the
// dock when it is shown (`--edge-bottom`). `--slot` counts the buttons the one stands on or beside.
const STACKED =
  'right-safe-3 bottom-[calc(var(--sheet-height,0px)+--spacing(3)+var(--slot)*(var(--spacing-touch)+--spacing(2)))] ' +
  'desktop:right-[calc(env(safe-area-inset-right)+--spacing(3)+var(--slot)*(var(--spacing-touch)+--spacing(2)))] ' +
  'desktop:bottom-(--edge-bottom) transition-[bottom] duration-250 ease-[ease] motion-reduce:transition-none';
// The corner under the settings link on phones, where the criteria bar takes the rest of the top; beside it on desktops.
const BESIDE_SETTINGS =
  'right-safe-3 top-[calc(env(safe-area-inset-top)+--spacing(3)+var(--spacing-touch)+--spacing(2))] ' +
  'desktop:top-safe-3 desktop:right-[calc(env(safe-area-inset-right)+--spacing(3)+var(--spacing-touch)+--spacing(2))]';
const slotStyle = (slot: number) => ({ '--slot': slot }) as CSSProperties;

// A folded desktop panel is gone from the map but for its tab, against the edge of the screen; an unfolded one carries
// the tab on its outer edge, in the middle. The panel is hidden, not unmounted: what is typed in the form stays.
const FOLD_TAB =
  'pointer-events-auto absolute top-1/2 grid h-12 w-6 -translate-y-1/2 place-items-center bg-surface text-ink shadow-float hover:bg-surface-2';

function FoldablePanel({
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

// Sets a custom property of the page while `shown`.
function useRootProperty(name: string, value: string, shown: boolean) {
  useLayoutEffect(() => {
    if (!shown) return;
    const root = document.documentElement.style;
    root.setProperty(name, value);
    return () => void root.removeProperty(name);
  }, [name, value, shown]);
}

// A notice over the map: on desktops at the bottom, centred between the columns and above the dock; on phones
// under the bar at the top.
const MAP_NOTICE =
  'fixed z-4 w-max -translate-x-1/2 rounded-md bg-surface text-sm text-ink-2 shadow-float ' +
  'top-[calc(var(--top-reserved)+--spacing(2))] left-1/2 max-w-[calc(100vw-2*--spacing(4))] ' +
  'desktop:top-auto desktop:bottom-[calc(var(--edge-bottom)+--spacing(8))] desktop:left-(--map-centre) ' +
  'desktop:max-w-none';

// The notices over the top of the map, one under the other, under the bar on phones; on desktops in line with the settings button, clear of
// the buttons at the bottom right.
const TOP_NOTICES =
  'fixed z-4 flex w-max -translate-x-1/2 flex-col items-center gap-2 text-sm ' +
  'top-[calc(var(--top-reserved)+--spacing(2))] left-1/2 max-w-[calc(100vw-2*--spacing(4))] ' +
  'desktop:top-safe-3 desktop:left-(--map-centre) desktop:max-w-[calc(100vw-var(--column-inset)-2*var(--spacing-touch)-(--spacing(12)))]';

// The start point of a request that is not there yet, for the summary of the criteria alone.
const NO_START: Position = [0, 0];

/**
 * The first view: where the user sets the criteria of a route set, over a full-screen map. Asking
 * for routes replaces the criteria with the route set, its routes drawn on the map.
 */
// Two readings of a point of interest this close are the same point.
const SAME_POI_KM = 0.005;
// Some browsers never call back when the permission prompt is dismissed; the 10 s timeout starts only after it is granted.
const LOCATE_GIVE_UP = 15_000;

const NO_AREAS: AvoidedArea[] = [];

/**
 * The name of the app, as the heading of the home screen. A page, or the criteria layer, opens over the map in a
 * dialog that brings the only h1 of the document, so this one steps down to h2 meanwhile.
 */
function HomeHeading({
  subPageOpen,
  className,
  children,
}: {
  subPageOpen: boolean;
  className: string;
  children: ReactNode;
}) {
  return subPageOpen ? (
    <h2 data-testid="app-title" className={className}>
      {children}
    </h2>
  ) : (
    <h1 data-testid="app-title" className={className}>
      {children}
    </h1>
  );
}

export function CriteriaView({ language, pageOpen = false }: { language: Language; pageOpen?: boolean }) {
  const t = { ...commonText[language], ...criteriaText[language], ...routesText[language] };
  const desktop = useDesktop();
  // Kept here: the form is mounted in the column or in the sheet, whichever the screen shows.
  const draft = useCriteriaDraft();
  const [start, setStart] = useState<Position>();
  // The name of the place the start point was found from, if it was: shown beside the coordinates, kept here for this
  // visit only, and dropped as soon as the start point comes from anywhere else.
  const [place, setPlace] = useState<string>();
  const [locating, setLocating] = useState(false);
  const locateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Where the server can route; unknown until it says, or if it cannot: then the server's own refusal stands.
  const coverage = useCoverage();
  const uncoveredId = useId();
  const startUncovered = useMemo(() => Boolean(start && coverage && !isCovered(coverage, start)), [start, coverage]);
  // Where the map moves to: the device location, or typed coordinates.
  const [focus, setFocus] = useState<Position>();
  // What a tap on the map is for: the start point (`pick`, from the crosshair) or a waypoint (`place`); one at a time.
  const [mode, setMode] = useState<'pick' | 'place' | 'avoid' | 'finish'>();
  const picking = mode === 'pick';
  const placing = mode === 'place';
  const avoiding = mode === 'avoid';
  const finishing = mode === 'finish';
  // Where the route finishes when it is not a loop back to the start: kept here for this visit, as the waypoints are.
  const [end, setEnd] = useState<Position>();
  // The name of the place the end point was found from, as for the start point.
  const [endPlace, setEndPlace] = useState<string>();
  // The field of the end point is asked for, not always there: a loop is the usual route.
  const [endOpen, setEndOpen] = useState(false);
  // The points the routes go through, in the order placed: kept here with the start point, not in the criteria kept.
  const [waypoints, setWaypoints] = useState<Position[]>([]);
  // The circles routes keep out of: kept here too, for this visit only, as the waypoints are.
  const [avoidedAreas, setAvoidedAreas] = useState<AvoidedArea[]>(NO_AREAS);
  // A tap on the veiled part of the map was refused: the banner says why for a while.
  const [refused, setRefused] = useState<'uncovered' | 'duplicate' | 'inside' | 'inArea'>();
  // The points of interest some waypoints were made from, by position; kept for the routes found, as for the criteria.
  const [waypointPois, setWaypointPois] = useState<WaypointPois>({});
  // On phones, the criteria are a layer over the map; the height of the sheet is what the routes are framed clear of.
  const [layerOpen, setLayerOpen] = useState(false);
  // The criteria layer and the pages are dialogs over the map: each brings the only h1 of the document while it is open.
  const inSubPage = pageOpen || layerOpen;
  // The sheet says it, and describes its button by it, only while the form does not show its own message.
  const sheetUncovered = startUncovered && !layerOpen;
  const [sheetHeight, setSheetHeight] = useState(0);
  // On desktops, each panel folds down to its button, to free the map.
  const [formFolded, setFormFolded] = useState(false);
  const [listFolded, setListFolded] = useState(false);
  // What went wrong, and the start point then: setting a new one drops the toast.
  const [toast, setToast] = useState<{ problem: 'unavailable' | 'unreadable'; start?: Position }>();
  const [importFailed, setImportFailed] = useState(false);
  useToastTimeout(importFailed || undefined, () => setImportFailed(false));
  const settingsLink = useRef<HTMLAnchorElement>(null);
  const map = useRef<MapHandle>(null);
  const [mapView, setMapView] = useState<MapView>({ bearing: 0, rotated: false, movedAway: false });
  const pageWasOpen = useRef(pageOpen);
  const [{ basemap, pace, paceUnit, poiLayers, repeats, technical }, update] = useSettings();
  const browser = useRouteBrowser();
  // Clearing leaves nothing on screen: a status says it, for those who cannot see the list go.
  const [cleared, setCleared] = useState(false);
  const { routeSet, loading } = browser;
  // Apart from the pace, so that a new pace only re-estimates the durations: by distance `routesAtPace` overrides the
  // duration estimated here, and by duration the request's pace is the one the routes were found at.
  const directed = useMemo(
    () =>
      routeSet?.routes.map((route, index) =>
        browser.reversed.has(index) ? reverseRoute(route, routeSet.request.pace) : route,
      ),
    [routeSet, browser.reversed],
  );
  const atPace = useMemo(
    () => routeSet && directed && routesAtPace(routeSet.request, directed, pace),
    [routeSet, directed, pace],
  );
  const summaries = useMemo(
    () => directed?.map(({ distance, elevationGain, laps }) => ({ distance, elevationGain, laps })),
    [directed],
  );
  // How the list shows the routes; the map keeps the order of the route set, which gives each its colour.
  const order = useMemo(
    () => (atPace ? routeOrder(atPace.routes, browser.sort, browser.descending) : []),
    [atPace, browser.sort, browser.descending],
  );
  const routesShown = Boolean(routeSet);
  const listShown = desktop && (loading || Boolean(routeSet));
  // Without a search there is nothing to look at behind the form: it cannot stay hidden.
  const [listWasShown, setListWasShown] = useState(listShown);
  if (listWasShown !== listShown) {
    setListWasShown(listShown);
    if (!listShown) setFormFolded(false);
  }
  // Nothing is selected until the user picks a route; a phone opens the first one's detail from its list.
  const selected = desktop ? browser.selected : (browser.selected ?? 0);
  const dockRoute = desktop ? atPace?.routes[selected ?? -1] : undefined;
  const dockShown = Boolean(dockRoute);
  const current = criteriaRequest(draft[0], { pace, start, end, waypoints, avoidedAreas, repeats, technical });
  // Every search keeps the criteria it was made with, whichever button asked for it.
  const search = (request: RouteSetRequest) => {
    setCleared(false);
    // The routes would be found out of sight.
    setListFolded(false);
    setMode((current) => (current === 'place' || current === 'avoid' || current === 'finish' ? undefined : current));
    draft[2]();
    browser.ask(request);
  };
  // A track loaded from a file was not asked for with criteria: they cannot make it stale, nor search it again.
  const fromFile = Boolean(routeSet?.routes[0]?.imported);
  const stale = Boolean(routeSet && !fromFile && current && criteriaChanged(current, routeSet.request));
  useRootProperty('--column-inset', '0px', formFolded);
  useRootProperty('--list-inset', listFolded ? '0px' : 'var(--list-reserved)', listShown);
  useRootProperty('--dock-inset', 'var(--dock-reserved)', dockShown);
  // The floating buttons and the map attribution sit above the sheet, whatever its height.
  useRootProperty('--sheet-height', `${sheetHeight}px`, !desktop && sheetHeight > 0);
  // The detail of a route takes more than half of a phone's screen: the buttons over the map leave it room.
  const detailOpen = !desktop && browser.detail;
  // Not on a desktop, where the form has its own button.
  const locateShown = !desktop && !routesShown && !loading && !detailOpen;
  // On phones, in the place of the location button, which the routes hide.
  const reframeShown = routesShown && mapView.movedAway && !detailOpen;

  // The round buttons of a phone that draw on the map, a waypoint and an area to avoid; a desktop has the lists.
  const drawButtonsShown = Boolean(start) && !routesShown && !loading && !desktop;

  // A track is one tap away until a search is under way or a route is shown.
  const importShown = !routesShown && !loading && !detailOpen;

  // The place of each button in the stack: the location (or reframe) button keeps the corner, within reach of the
  // thumb, then the waypoint one, then the avoided area one, then the layers, then the north.
  const stack = [locateShown || reframeShown, drawButtonsShown, drawButtonsShown, true, mapView.rotated];
  const slotOf = (button: number) => stack.slice(0, button).filter(Boolean).length;

  // A button that puts the map back goes away once it has: the focus goes on from the settings.
  function putBack(action: 'resetNorth' | 'reframe') {
    map.current?.[action]();
    settingsLink.current?.focus();
  }

  // Keyboard users go on from the button that opened the page.
  useEffect(() => {
    if (pageWasOpen.current && !pageOpen) settingsLink.current?.focus();
    pageWasOpen.current = pageOpen;
  }, [pageOpen]);

  useToastTimeout(toast, () => setToast(undefined));
  useToastTimeout(refused, () => setRefused(undefined));

  // Escape steps back on a desktop: first out of placing waypoints, then out of picking the start point on the map, then out of the route selected.
  const deselect = () => {
    browser.select(undefined);
    browser.setPreview(undefined);
    browser.setHover(undefined);
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (mode) setMode(undefined);
    else if (dockShown) deselect();
  });
  useEffect(() => {
    if (!desktop || pageOpen) return;
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [desktop, pageOpen]);

  // The routes found are not dropped when the waypoints change: they are told stale, as for any other criterion, but
  // the route selected goes, as its dock numbers the waypoints it was found with.
  function toggleMode(next: 'place' | 'avoid' | 'finish') {
    if (mode === next) return setMode(undefined);
    deselect();
    setRefused(undefined);
    setMode(next);
  }
  const togglePlacing = () => toggleMode('place');
  const toggleAvoiding = () => toggleMode('avoid');
  const toggleFinishing = () => toggleMode('finish');

  // The points no area may hold or touch.
  const points = [...(start ? [start] : []), ...waypoints, ...(end ? [end] : [])];

  function addAvoidedArea(center: Position) {
    if (avoidedAreas.length >= MAX_AVOIDED_AREAS) return;
    // A new area shrinks to stay clear of the start point and the waypoints, which the server refuses to find inside
    // one; it is refused only when there is no room left for the smallest.
    if (maxRadiusAround(center, points) < AVOIDED_AREA_RADIUS.min) return setRefused('inside');
    setRefused(undefined);
    deselect();
    setAvoidedAreas([...avoidedAreas, { center, radius: fitRadius(DEFAULT_AVOIDED_RADIUS, center, points) }]);
    if (avoidedAreas.length + 1 >= MAX_AVOIDED_AREAS) setMode(undefined);
  }

  function resizeAvoidedArea(index: number, radius: number) {
    deselect();
    // An area grows up to the nearest point, not over it.
    setAvoidedAreas(
      avoidedAreas.map((area, i) => (i === index ? { ...area, radius: fitRadius(radius, area.center, points) } : area)),
    );
  }

  function removeAvoidedArea(index: number) {
    deselect();
    setAvoidedAreas(avoidedAreas.filter((_, i) => i !== index));
  }

  function addWaypoint(position: Position, poi?: WaypointPoi) {
    if (waypoints.length >= MAX_WAYPOINTS) return;
    if (avoidedAreas.some((area) => areaContains(area, position))) return setRefused('inArea');
    // The map reads a point's position to within metres, as the zoom changes: a point of interest tapped twice is
    // the same one when the two readings are this close.
    if (
      poi &&
      waypoints.some((waypoint) => waypointPoiAt(waypointPois, waypoint) && kmBetween(waypoint, position) < SAME_POI_KM)
    ) {
      return setRefused('duplicate');
    }
    setRefused(undefined);
    if (poi) setWaypointPois({ ...waypointPois, [waypointPoiKey(position)]: poi });
    setWaypoints([...waypoints, position]);
    // The last one ends placing on its own.
    if (waypoints.length + 1 >= MAX_WAYPOINTS) setMode(undefined);
  }

  function changeEnd(position: Position) {
    if (avoidedAreas.some((area) => areaContains(area, position))) return setRefused('inArea');
    setRefused(undefined);
    deselect();
    setEnd(position);
    setEndPlace(undefined);
    setMode(undefined);
  }

  // Typed, or found by its name: the form says when the end is inside an area to avoid, as it does for the start.
  function moveEnd(position: Position, place?: string) {
    deselect();
    setRefused(undefined);
    setEnd(position);
    setEndPlace(place);
    setMode((current) => (current === 'finish' ? undefined : current));
  }

  function moveEndToPlace(position: Position, place: string) {
    setFocus(position);
    moveEnd(position, place);
  }

  function clearEnd() {
    deselect();
    setEnd(undefined);
    setEndPlace(undefined);
    setEndOpen(false);
    setMode((current) => (current === 'finish' ? undefined : current));
  }

  function removeWaypoint(index: number) {
    deselect();
    // The row under the pointer is gone, and with it the event that would clear the pin set apart.
    map.current?.highlightWaypoint(undefined);
    // Its point of interest stays in `waypointPois`: the routes found keep drawing and naming it, and a lookup is by exact position.
    setWaypoints(waypoints.filter((_, i) => i !== index));
  }

  function moveWaypoint(from: number, to: number) {
    deselect();
    const moved = [...waypoints];
    moved.splice(to, 0, moved.splice(from, 1)[0]!);
    setWaypoints(moved);
  }

  function changeStart(position: Position, place?: string) {
    // Routes from another start point would be stale.
    if (start && (start[0] !== position[0] || start[1] !== position[1])) browser.drop();
    setStart(position);
    // The name always comes from this call: a start point set anywhere but by a search has none, and clears it.
    setPlace(place);
    setMode((current) => (current === 'pick' ? undefined : current));
  }

  // The device location and typed coordinates move the map there; a pick on the map does not.
  function moveStart(position: Position) {
    setFocus(position);
    changeStart(position);
  }

  // A place found by its name moves the map there too, and its name stays beside the coordinates.
  function changePlace(position: Position, place: string) {
    setFocus(position);
    changeStart(position, place);
  }

  // The track is read here, in the browser: the file goes nowhere. It is shown as a route set of one, whose request
  // only holds what the figures need (its start and length, and the pace the durations follow).
  async function importTrack(file: File) {
    // A file the device cannot read, such as one in the cloud that is gone, is no track either.
    const text = file.size <= MAX_IMPORT_FILE_BYTES ? await file.text().catch(() => undefined) : undefined;
    const route = text === undefined ? undefined : importGpx(text, pace, file.name);
    if (!route) return setImportFailed(true);
    setImportFailed(false);
    setLayerOpen(false);
    setCleared(false);
    setListFolded(false);
    browser.showImported(
      {
        start: [route.geometry[0][0], route.geometry[0][1]],
        target: { distance: route.distance },
        surface: 'any',
        pace,
      },
      route,
    );
  }

  function warn(problem: 'unavailable' | 'unreadable') {
    setToast({ problem, start });
  }

  // Geolocation is asked for only here, when the user taps a "My location" button.
  function locate() {
    if (locateTimer.current) return;
    setToast(undefined);
    if (!navigator.geolocation) return warn('unavailable');
    setLocating(true);
    // The ref, not the state, guards: two taps can come before the next render.
    const request = setTimeout(() => settle(request), LOCATE_GIVE_UP);
    locateTimer.current = request;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        settle(request);
        moveStart([coords.longitude, coords.latitude]);
      },
      () => {
        settle(request);
        warn('unavailable');
      },
      // Without a timeout, a position that never comes would never show the toast.
      { timeout: 10_000 },
    );
  }

  // A request that was given up on must not end the one that replaced it.
  function settle(request: ReturnType<typeof setTimeout>) {
    if (locateTimer.current !== request) return;
    clearTimeout(request);
    locateTimer.current = undefined;
    setLocating(false);
  }

  const refusals = {
    uncovered: t.waypointUncovered,
    duplicate: t.waypointDuplicate,
    inside: t.avoidedAreaOnPoint,
    inArea: t.waypointInAvoidedArea,
  };

  const routeSetView =
    atPace && routeSet && routesShown ? (
      <RouteSetView
        language={language}
        paceUnit={paceUnit}
        routes={atPace.routes}
        closestElevationGain={routeSet.closestElevationGain}
        pace={atPace.pace}
        sort={browser.sort}
        onSortChange={browser.setSort}
        descending={browser.descending}
        onReverseSort={browser.reverseSort}
        snapshot={browser.snapshot}
        selected={selected}
        detail={browser.detail}
        onSelect={browser.select}
        onPreview={browser.setPreview}
        onDetailChange={browser.openDetail}
        // By duration, a new pace is another search, which the criteria ask for: the list only says the pace.
        onPaceChange={'distance' in routeSet.request.target ? (value) => update({ pace: value }) : undefined}
        onClear={() => {
          browser.drop();
          setCleared(true);
          // The button is gone: the focus goes on from the settings, as after a button that puts the map back.
          settingsLink.current?.focus();
        }}
        onReverse={browser.toggleReversed}
        reversible={!routeSet.request.end}
        onHover={browser.setHover}
        waypoints={routeSet.request.waypoints}
        waypointPois={waypointPois}
      />
    ) : undefined;
  const panel = routeSetView ?? (loading && <SearchingPanel language={language} />);
  const staleNotice = stale && (
    <div role="status" data-testid="routes-stale" className="rounded-md bg-accent-soft p-3 text-sm">
      <strong>{t.stale}.</strong> {t.staleHint}
    </div>
  );
  const cancelButton = loading && (
    <button
      type="button"
      data-testid="routes-cancel"
      className="min-h-touch rounded-full text-accent"
      onClick={browser.drop}
    >
      {t.cancelSearch}
    </button>
  );
  // A phone has the button over the map, and no pointer to highlight a pin with.
  const waypointTools = desktop && {
    add: { placing, full: waypoints.length >= MAX_WAYPOINTS, onToggle: togglePlacing },
    onCenter: (index: number) => map.current?.centerOn(waypoints[index]!),
    onPoint: (index: number | undefined) => map.current?.highlightWaypoint(index),
  };
  const criteriaFields = (
    <CriteriaFields
      start={start}
      place={place}
      desktop={desktop}
      // Nothing to set on a desktop before there is a start point to route from.
      criteriaShown={!desktop || Boolean(start)}
      startUncovered={startUncovered}
      language={language}
      picking={picking}
      end={end}
      endPlace={endPlace}
      endOpen={endOpen}
      onEndOpen={() => setEndOpen(true)}
      finishing={finishing}
      onFinishToggle={() => {
        toggleFinishing();
        // The layer covers the map the end point is tapped on, as it does for the start point.
        setLayerOpen(false);
      }}
      onEndClear={clearEnd}
      onEndTyped={(position) => {
        setFocus(position);
        moveEnd(position);
      }}
      onEndPlace={moveEndToPlace}
      waypoints={waypoints}
      avoidedAreas={avoidedAreas}
      draft={draft}
      // The button says "search again" only after a search: a loaded track was none.
      searched={routesShown && !fromFile}
      waypointList={
        start && (desktop || waypoints.length > 0) ? (
          <WaypointList
            language={language}
            waypoints={waypoints}
            waypointPois={waypointPois}
            onMove={moveWaypoint}
            onRemove={removeWaypoint}
            {...waypointTools}
          />
        ) : undefined
      }
      avoidedList={
        // A phone draws a new area from its button over the map, and sets its radius in the bubble of its badge;
        // the list there appears with the first area, to see it and to remove it.
        start && (desktop || avoidedAreas.length > 0) ? (
          <AvoidedAreaList
            language={language}
            areas={avoidedAreas}
            onRemove={removeAvoidedArea}
            {...(desktop && {
              add: { placing: avoiding, full: avoidedAreas.length >= MAX_AVOIDED_AREAS, onToggle: toggleAvoiding },
              onCenter: (index: number) => map.current?.centerOn(avoidedAreas[index]!.center),
              onPoint: (index: number | undefined) => map.current?.highlightArea(index),
            })}
          />
        ) : undefined
      }
      onStartChange={moveStart}
      onPlaceChange={changePlace}
      mapCenter={() => map.current?.center()}
      onUnreadable={() => warn('unreadable')}
      onPick={() => {
        setMode(picking ? undefined : 'pick');
        setLayerOpen(false);
      }}
      locating={locating}
      onLocate={locate}
      onSubmit={(request) => {
        setLayerOpen(false);
        search(request);
      }}
    />
  );

  return (
    <>
      {/* Always there, and empty while the search goes on, which has its own status: a region that comes with its
          text is not announced. Its text changes when the routes arrive, even for a count that did not. */}
      <p role="status" className="sr-only" data-testid="routes-announcement">
        {routeSet && !loading ? t.routeCount(routeSet.routes.length) : cleared ? t.routesCleared : ''}
      </p>
      <LazyStartPointMap
        ref={map}
        onViewChange={setMapView}
        basemap={basemap}
        start={start}
        focus={focus}
        // The start point field also arms a click, or a tap.
        pickOnClick={picking}
        routes={browser.geometries}
        summaries={summaries}
        directedRoutes={browser.directedGeometries}
        coverage={coverage}
        language={language}
        poiCategories={shownPoiCategories(poiLayers)}
        poiSeasonal={poiLayers.seasonal}
        // A desktop highlights the route it points at in the list, and marks the one selected.
        selectedRoute={desktop ? (browser.preview ?? selected) : selected}
        {...(desktop && { markedRoute: selected })}
        // A desktop never reframes on a selection: the map stays where it is as the dock opens and closes.
        // A phone's carousel moves the map to the route in the middle; its detail draws that route alone.
        framing={desktop ? 'all' : browser.detail ? 'selected' : 'follow'}
        sheetHeight={desktop ? 0 : sheetHeight}
        {...((desktop ? selected !== undefined : browser.detail) && browser.hover && { hover: browser.hover })}
        routesInteractive={routesShown}
        onRouteSelect={browser.select}
        {...(desktop && { onBackgroundClick: deselect })}
        onSnapshot={browser.setSnapshot}
        onStartChange={changeStart}
        end={end}
        finishing={finishing}
        onEndChange={changeEnd}
        waypoints={waypoints}
        avoidedAreas={avoidedAreas}
        avoiding={avoiding}
        onAvoidedAreaAdd={addAvoidedArea}
        placing={placing}
        onWaypointAdd={addWaypoint}
        onWaypointRefused={() => setRefused('uncovered')}
        onWaypointRemove={removeWaypoint}
        onAvoidedAreaResize={resizeAvoidedArea}
        onAvoidedAreaRemove={removeAvoidedArea}
        onBasemapFail={(previous) => update({ basemap: previous })}
      />
      <a
        ref={settingsLink}
        data-testid="criteria-settings"
        className={`${FLOATING_BUTTON} fixed top-safe-3 right-safe-3 z-5`}
        href="#/settings"
        {...tip(t.settings, 'bottom-end')}
        // Back from the settings, a crosshair armed before them would come as a surprise.
        onClick={() => {
          setMode(undefined);
        }}
      >
        <Settings size={20} aria-hidden />
      </a>
      {/* Never disabled: a track needs neither a start point nor the server. */}
      {importShown && <GpxImportButton language={language} onFile={importTrack} className={BESIDE_SETTINGS} />}
      {!detailOpen && (
        <>
          <LayersControl
            language={language}
            layers={poiLayers}
            onChange={(layers) => update({ poiLayers: layers })}
            className={`fixed z-5 ${STACKED}`}
            style={slotStyle(slotOf(3))}
          />
          {drawButtonsShown && (
            <button
              type="button"
              data-testid="criteria-waypoint"
              className={`${FLOATING_BUTTON} fixed z-5 aria-pressed:bg-accent! aria-pressed:text-on-accent! disabled:text-ink-2 ${STACKED}`}
              style={slotStyle(slotOf(1))}
              {...tip(t.addWaypoint, 'stack')}
              aria-pressed={placing}
              disabled={!placing && waypoints.length >= MAX_WAYPOINTS}
              onClick={togglePlacing}
            >
              {placing ? <MapPinCheck size={20} aria-hidden /> : <MapPinPlus size={20} aria-hidden />}
            </button>
          )}
          {drawButtonsShown && (
            <button
              type="button"
              data-testid="criteria-avoided"
              className={`${FLOATING_BUTTON} fixed z-5 aria-pressed:bg-accent! aria-pressed:text-on-accent! disabled:text-ink-2 ${STACKED}`}
              style={slotStyle(slotOf(2))}
              {...tip(t.addAvoidedArea, 'stack')}
              aria-pressed={avoiding}
              disabled={!avoiding && avoidedAreas.length >= MAX_AVOIDED_AREAS}
              onClick={toggleAvoiding}
            >
              {avoiding ? <CircleCheck size={20} aria-hidden /> : <Ban size={20} aria-hidden />}
            </button>
          )}
          {mapView.rotated && (
            <button
              type="button"
              data-testid="criteria-north"
              className={`${FLOATING_BUTTON} fixed z-5 ${STACKED}`}
              style={slotStyle(slotOf(4))}
              {...tip(t.resetNorth, 'stack')}
              onClick={() => putBack('resetNorth')}
            >
              {/* The arrow turns against the map, so it keeps pointing north. */}
              <Navigation2 size={20} aria-hidden style={{ transform: `rotate(${-mapView.bearing}deg)` }} />
            </button>
          )}
        </>
      )}
      {/* Above the sheet on phones, whatever its height; an expanded sheet leaves it no room. */}
      {locateShown && (
        <button
          type="button"
          data-testid="criteria-locate"
          className={`${FLOATING_BUTTON} fixed z-5 ${STACKED}`}
          style={slotStyle(0)}
          {...tip(locating ? t.locating : t.myLocation, 'stack')}
          aria-busy={locating}
          onClick={locate}
        >
          <LocateIcon locating={locating} />
        </button>
      )}
      {reframeShown && (
        <button
          type="button"
          data-testid="criteria-reframe"
          className={`${FLOATING_BUTTON} fixed z-5 ${STACKED}`}
          style={slotStyle(0)}
          {...tip(t.reframe, 'stack')}
          onClick={() => putBack('reframe')}
        >
          <Scan size={20} aria-hidden />
        </button>
      )}
      {desktop ? (
        <>
          <FoldablePanel
            testId="criteria-fold"
            side="left"
            folded={formFolded}
            tabShown={listShown}
            label={formFolded ? t.showSearch : t.hideSearch}
            onToggle={() => setFormFolded(!formFolded)}
          >
            <div data-testid="criteria-title" className="flex flex-col gap-1 px-4 pt-4">
              <HomeHeading subPageOpen={inSubPage} className="flex items-center gap-2 text-lg font-bold">
                <img className="rounded-sm" src="/favicon.svg" alt="" width="32" height="32" />
                Path finder
              </HomeHeading>
              <p className="text-sm text-ink-2">{t.description}</p>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">{criteriaFields}</div>
          </FoldablePanel>
          {listShown && (
            <FoldablePanel
              testId="routes-fold"
              side="right"
              folded={listFolded}
              label={listFolded ? t.showRoutes : t.hideRoutes}
              ariaLabel={t.routes}
              onToggle={() => setListFolded(!listFolded)}
            >
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                {staleNotice}
                {panel}
                {cancelButton}
              </div>
            </FoldablePanel>
          )}
        </>
      ) : (
        <>
          <CriteriaBar
            language={language}
            summary={criteriaSummary(
              criteriaRequest(draft[0], {
                pace,
                start: start ?? NO_START,
                end,
                waypoints,
                avoidedAreas,
                repeats,
                technical,
              })!,
              language,
            )}
            start={start && (place ?? formatPosition(start, language))}
            onClick={() => setLayerOpen(true)}
          />
          <BottomSheet
            testId="criteria-sheet"
            label={t.routes}
            state={browser.sheet}
            {...(routeSetView && {
              onStateChange: browser.changeSheet,
              stops: SHEET_STOPS,
              foldedLabel: t.routesFolded,
            })}
            onHeightChange={setSheetHeight}
          >
            {!browser.detail && staleNotice}
            {/* The name stays once the routes take the place of what the app is, so the document keeps its heading. */}
            {panel && (
              <HomeHeading subPageOpen={inSubPage} className="sr-only">
                Path finder
              </HomeHeading>
            )}
            {panel || (
              <>
                {/* What the app is, before a route exists: the only words a search engine reads on the home page,
                    the map being a canvas. */}
                <div data-testid="criteria-tagline" className="flex flex-col gap-1 text-center">
                  <HomeHeading subPageOpen={inSubPage} className="text-lg font-bold">
                    Path finder
                  </HomeHeading>
                  <p className="text-sm text-ink-2">{t.description}</p>
                </div>
                {/* Always mounted, so that a change of its text is announced. Not while the layer is open: the form shows its own message, and both would be announced. */}
                <p
                  id={uncoveredId}
                  role="status"
                  data-testid="criteria-sheet-uncovered"
                  className="text-center text-sm text-ink empty:hidden"
                >
                  {sheetUncovered ? t.uncoveredStart : ''}
                </p>
                {!start && (
                  <p data-testid="criteria-long-press" className="text-center text-sm text-ink-2">
                    {t.longPress}
                  </p>
                )}
                <button
                  type="button"
                  data-testid="criteria-open"
                  className={PRIMARY_BUTTON}
                  // Nothing to set from a start point the server cannot route from: the notice above says why.
                  disabled={startUncovered}
                  {...(sheetUncovered && { 'aria-describedby': uncoveredId })}
                  onClick={() => setLayerOpen(true)}
                >
                  {t.setCriteria}
                </button>
              </>
            )}
            {cancelButton}
          </BottomSheet>
          {layerOpen && (
            <SubPage title={t.search} back="#/" language={language} navigate={() => setLayerOpen(false)}>
              <div className="flex flex-col gap-3">{criteriaFields}</div>
            </SubPage>
          )}
        </>
      )}
      {dockRoute && atPace && selected !== undefined && (
        <RouteDock
          language={language}
          paceUnit={paceUnit}
          pace={atPace.pace}
          route={dockRoute}
          index={Math.max(0, order.indexOf(selected))}
          count={atPace.routes.length}
          onClose={deselect}
          onReverse={() => browser.toggleReversed(selected)}
          reversible={!routeSet?.request.end}
          onHover={browser.setHover}
          waypoints={routeSet?.request.waypoints}
          waypointPois={waypointPois}
        />
      )}
      {picking && (
        <div data-testid="criteria-pick-bar" className={`${MAP_NOTICE} flex items-center gap-3 py-1 pr-1 pl-4`}>
          {desktop ? t.pickStart : t.pickStartTouch}
          <button
            type="button"
            data-testid="criteria-pick-cancel"
            className="min-h-touch rounded-full px-3 font-semibold text-accent"
            onClick={() => setMode(undefined)}
          >
            {t.cancelPick}
          </button>
        </div>
      )}
      {/* Always there, so that what a refused tap says is announced: a region that comes with its text is not. */}
      <div className={TOP_NOTICES}>
        {placing && (
          <div
            data-testid="criteria-waypoint-bar"
            className="flex items-center gap-3 rounded-md bg-surface py-1 pr-1 pl-4 text-ink-2 shadow-float"
          >
            {desktop ? t.placeWaypoint : t.placeWaypointTouch}
            <button
              type="button"
              data-testid="criteria-waypoint-done"
              className="min-h-touch rounded-full px-3 font-semibold text-accent"
              onClick={() => setMode(undefined)}
            >
              {t.waypointsDone}
            </button>
          </div>
        )}
        {finishing && (
          <div
            data-testid="criteria-end-bar"
            className="flex items-center gap-3 rounded-md bg-surface py-1 pr-1 pl-4 text-ink-2 shadow-float"
          >
            {desktop ? t.placeEnd : t.placeEndTouch}
            <button
              type="button"
              data-testid="criteria-end-cancel"
              className="min-h-touch rounded-full px-3 font-semibold text-accent"
              onClick={() => setMode(undefined)}
            >
              {t.cancelPick}
            </button>
          </div>
        )}
        {avoiding && (
          <div
            data-testid="criteria-avoided-bar"
            className="flex items-center gap-3 rounded-md bg-surface py-1 pr-1 pl-4 text-ink-2 shadow-float"
          >
            {desktop ? t.placeAvoidedArea : t.placeAvoidedAreaTouch}
            <button
              type="button"
              data-testid="criteria-avoided-done"
              className="min-h-touch rounded-full px-3 font-semibold text-accent"
              onClick={() => setMode(undefined)}
            >
              {t.waypointsDone}
            </button>
          </div>
        )}
        {/* Under the banner, which keeps asking for a point. */}
        <p
          role="status"
          data-testid="criteria-waypoint-refused"
          className="m-0 rounded-md bg-surface px-4 py-2 text-ink shadow-float empty:hidden"
        >
          {mode && refused ? refusals[refused] : ''}
        </p>
      </div>
      {browser.refusal && (
        <RouteErrorToast language={language} refusal={browser.refusal} onDismiss={browser.dismissError} />
      )}
      {importFailed && (
        <Toast testId="gpx-import-toast" onDismiss={() => setImportFailed(false)}>
          {t.importFailed}
          <br />
          {t.importFailedHint}
        </Toast>
      )}
      {toast && toast.start === start && (
        <Toast testId="criteria-toast" onDismiss={() => setToast(undefined)}>
          {toast.problem === 'unavailable' ? t.unavailable : t.unreadable}
          <br />
          {toast.problem === 'unreadable' ? t.coordinatesHint : desktop ? t.pickHintDesktop : t.pickHint}
        </Toast>
      )}
    </>
  );
}

// The start point and the criteria, in the left column of a desktop or in the layer of a phone.
function CriteriaFields({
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

// How long typing pauses before the geocoder is asked: every keystroke would send a prefix, and a pause settles it.
const PLACE_SEARCH_DELAY = 250;

type SearchStatus = 'idle' | 'failed' | 'answered';

// The start point as coordinates, to copy, or to type or paste to set it; or an address or place name, which the
// Géoplateforme turns into coordinates. Coordinates are read here and never sent: they are not a search.
function StartPointField({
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

function LocateIcon({ locating }: { locating: boolean }) {
  return locating ? (
    <LoaderCircle size={20} aria-hidden className="animate-spin motion-reduce:animate-none" />
  ) : (
    <LocateFixed size={20} aria-hidden />
  );
}
