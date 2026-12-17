# Path finder

Generates running and hiking routes, loops or to an end point, from a start point and a few
criteria, so the user can pick one and export it to a GPS watch.

## Language

### Asking for routes

**Start point**:
Where every generated route begins, and ends too unless the user sets an **end point**. Set from the device
location, by searching an address or place name, or by picking a spot on the map.
_Avoid_: Origin, departure

**Criteria**:
Everything the user sets to ask for routes: start point, an optional end point, a target
distance or a target duration, an optional target elevation gain, a surface preference, up to
five optional waypoints, up to three optional avoided areas, and whether technical stretches are
allowed (set in the settings, not in the form).
_Avoid_: Filters, query, search parameters

**End point**:
Where a **point-to-point route** finishes. Optional: without one, routes are loops that end at the start point.
Set by searching an address or place name, or by picking a spot on the map; the user can go back to a loop by
clearing it.
_Avoid_: Destination, arrival

**Waypoint**:
A point a route must pass through between its start and its end, in the order of the list,
which the user can change. Up to five per set of criteria. Waypoints never replace the target distance or
target duration, but the route straight through them is offered even when longer than the target, and may go back over
its steps: only waypoints that make a route longer than the longest allowed are refused. A waypoint
off the ways a route can use is moved to the nearest one, unless it is too far from any.
_Avoid_: Stage, via, étape

**Avoided area**:
A circle (a centre and a radius) that no route goes through: the ways that touch it are left out of the
searches, not made costly. Up to three per set of criteria, kept for the visit and sent only when a route of
this length can reach them. Criteria whose start point or waypoint is inside one are refused, and the
control points and waypoints near one move to the nearest way outside it.
_Avoid_: Exclusion zone, forbidden zone, blocklist

**Target distance**:
The route length the user asks for, met within a tolerance. Given directly or derived from
a target duration and a pace.
_Avoid_: Length

**Target duration**:
How long the user wants to be out. It replaces the target distance and is never set
together with it.
_Avoid_: Time

**Target elevation gain**:
The cumulative climb (D+) the user asks for, met within a tolerance. Optional: without one,
elevation gain does not count. The user can pick a shortcut instead of a target.
_Avoid_: Elevation, denivelé, climb

**Flat** / **Hilly**:
Elevation gain shortcuts: at most (flat) or at least (hilly) a set climb per kilometre of
the route, rather than a target in metres.
_Avoid_: Easy, mountainous

**Surface preference**:
A soft preference for paved roads, unpaved paths, or no preference. It picks the **routing profile**
of the search, so it weights the generation, and the loops found are ranked on it too. It never excludes
a route outright.
_Avoid_: Road type, terrain filter

**Technical stretch**:
A way tagged as asking for the hands, ropes or chains: on foot, `sac_scale` `demanding_mountain_hiking` (T3).
T1 and T2 are ordinary hiking and trail running. The user allows them in the settings (« passages techniques
(T3) », off by default): without it the search leaves T3 ways out, and with it a route that holds one carries the
badge « passages techniques », and the elevation profile hatches where they are along the route. An untagged way is
never flagged. Ways from `alpine_hiking` (T4) up are not in the graph at all, whatever the surface preference.
_Avoid_: Dangerous, difficult, T3

**Routing profile**:
The costs of a search, one per surface preference (`any`, `paved`, `unpaved`): a multiplier per way kind and
per surface, and one climb cost for all of them. It is not an activity.
_Avoid_: Activity profile

**Error code**:
The short key the server answers with when it refuses or fails a request (`invalid-criteria`,
`rate-limited`…), never a message. For invalid criteria it also names the field. The web
app words each code in the user's language.
_Avoid_: Error message

### Pace and effort

**Activity**:
The app has none. Run, trail run and hike are told apart by what the user sets: the
length, the surface preference, the elevation gain, and the pace. Travel by bike will be a
travel mode, not an activity.
_Avoid_: Sport, mode, profile

**Trail run**:
Running on unpaved ways: the unpaved surface preference. Not a separate kind of route.

**Pace**:
The user's flat-ground pace, in minutes per km, 6 min/km until they set it. It can be written as a speed in km/h; the
stored value stays in minutes per km.
It gives the estimated duration, and turns a target duration into a distance. It is set
under the duration and in the route list, and stored in their settings.
_Avoid_: Speed, as a name for the pace (km/h is only one way to write it)

**Effort distance**:
Distance weighted by the slope of each stretch: climbs and steep descents count for more than flat ground, gentle
descents for less. Without heights, the distance alone. Estimated duration is effort distance times pace. Turning a
target duration into a distance, before any route exists, stands in for the slope with a flat rate of climb per km.
_Avoid_: Kilomètre-effort, adjusted distance

### Results

**Route**:
One generated loop or point-to-point route, with its geometry, distance, elevation gain, surface breakdown,
and estimated duration. An **imported track** is shown like one.
_Avoid_: Trace, track, itinerary, path

**Route name**:
The label of a route in its GPX export: a word, the distance, and, when the route repeats its loop,
the lap count, then the day of the export, such as "Itinéraire · 16,2 km · 3 tours · 28/09/2026", in
the user's language: the day first in French, the month first in English. It never names where the
route starts.
_Avoid_: Title

**Loop**:
A route that ends at its start point, run once. A **repeated route** runs the same loop several
times.
_Avoid_: Round trip, circuit

**Lap**:
One circuit of a repeated route, from the start point back to it. The route says how many laps it
runs (`3 laps`); the repeat is explicit, never a loop that goes back over its steps without saying so.
_Avoid_: Repeat

**Repeated route**:
A route that runs the same loop a number of times, so a small area can still give a long or hilly
outing. The user allows multiple laps in the settings and the engine picks their number; the
distance and the elevation gain are those of all the laps together.
_Avoid_: Multi-loop, circuit repeat

**Point-to-point route**:
A route that ends at the **end point** instead of its start point. It is generated like a loop: it detours to
reach the target distance, elevation gain and duration, and the shortest way to the end point is always offered.
It never repeats laps.
_Avoid_: One-way, parcours, traversée

**Route set**:
The routes generated for one set of criteria, up to eight: matches first, then
suggestions. A route runs its loop once or, when the engine repeats it, several times; each says
its lap count. Routes are never saved, so a route set is gone when the user asks again or
leaves the app.
_Avoid_: Results, search results

**Match**:
A route whose distance (or estimated duration, when the user asked for a target duration)
and elevation gain (when known) are within the tolerances of the criteria. Surface
preference only affects ranking, never whether a route is a match.
_Avoid_: Good route, result

**Suggestion**:
A route outside the tolerances, even beyond the wider margin. Suggestions fill a route set
that has fewer than three routes: first within a wider margin, then, when the set is still
short, routes that meet the distance or duration but not the elevation gain. When no route
shown meets the elevation gain, the route set reports the gain of the closest one.
_Avoid_: Alternative, fallback

**Imported track**:
The track of a GPX file the user opens, read on the device and never sent. It has a distance, an estimated
duration and, when every point has a height, an elevation gain, but no surfaces or technical stretches.
_Avoid_: Imported route

**GPX export**:
A GPX file for one route, sent to the device share sheet when the browser supports it,
otherwise downloaded, so the user can open it in their watch vendor's app.
_Avoid_: Sync, upload

**Settings**:
The user's preferences kept on the device: pace, language (English or French, the browser's until the user picks
one), the unit of the pace (minutes per km until the user picks km/h), the theme (the system's until the user
picks light or dark), the basemap (minimal until the user picks Plan IGN or aerial photos), the last criteria
(surface preference, elevation gain, whether the length is a distance or a duration, and that distance and
duration), whether the engine may run a loop several times, whether routes may take technical stretches, and
which POI categories the map shows. Lost if the user clears the site's data.
_Avoid_: Profile, account

### On the map

**Point of interest** (POI):
A useful place shown on the map wherever the user looks, whether or not a route passes
by it. A POI changes no search by itself: it matters only once the user makes it a waypoint
(the server never knows it is one). Each belongs to one POI category, which the user can show or hide.
_Avoid_: Marker, place, amenity

**Water point**:
A POI with drinking water. Seasonal ones are shown and marked as seasonal. Shown by default.
_Avoid_: Fountain (not every fountain has drinking water)

**Viewpoint**:
A POI with a view worth stopping for. Hidden by default.
_Avoid_: Panorama, summit

**Toilets**:
A POI with public toilets, fee-paying ones included. Hidden by default.
_Avoid_: WC, restroom
