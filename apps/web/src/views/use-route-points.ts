import { useState } from 'react';

import {
  areaContains,
  AVOIDED_AREA_RADIUS,
  MAX_AVOIDED_AREAS,
  MAX_WAYPOINTS,
  type AvoidedArea,
} from '../contract/index.ts';
import {
  DEFAULT_AVOIDED_RADIUS,
  fitRadius,
  kmBetween,
  maxRadiusAround,
  waypointPoiAt,
  waypointPoiKey,
  type Position,
  type WaypointPoi,
  type WaypointPois,
} from '../core/index.ts';
import { useToastTimeout } from '../components/index.ts';

// Two readings of a point of interest this close are the same point.
const SAME_POI_KM = 0.005;

const NO_AREAS: AvoidedArea[] = [];

/**
 * The points the user sets on the map for a route set (start, end, waypoints, areas to avoid), and what a tap on the
 * map is for. They are kept for this visit only.
 */
export function useRoutePoints({
  deselect,
  dropRoutes,
  unhighlightWaypoint,
}: {
  /** Lets go of the route selected. */
  deselect: () => void;
  /** Drops the routes found. */
  dropRoutes: () => void;
  unhighlightWaypoint: () => void;
}) {
  const [start, setStart] = useState<Position>();
  // The name of the place the start point was found from, if it was: shown beside the coordinates, kept here for this
  // visit only, and dropped as soon as the start point comes from anywhere else.
  const [place, setPlace] = useState<string>();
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
  useToastTimeout(refused, () => setRefused(undefined));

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
    unhighlightWaypoint();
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
    if (start && (start[0] !== position[0] || start[1] !== position[1])) dropRoutes();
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

  return {
    start,
    place,
    focus,
    setFocus,
    mode,
    setMode,
    picking,
    placing,
    avoiding,
    finishing,
    end,
    endPlace,
    endOpen,
    setEndOpen,
    waypoints,
    avoidedAreas,
    refused,
    setRefused,
    waypointPois,
    togglePlacing,
    toggleAvoiding,
    toggleFinishing,
    addAvoidedArea,
    resizeAvoidedArea,
    removeAvoidedArea,
    addWaypoint,
    changeEnd,
    moveEnd,
    moveEndToPlace,
    clearEnd,
    removeWaypoint,
    moveWaypoint,
    changeStart,
    moveStart,
    changePlace,
  };
}
