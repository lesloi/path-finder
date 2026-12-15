import { useEffect, useState } from 'react';

import { parseCoverage, parseDataTime, type CoverageCell } from '../core/index.ts';
import { buildIdHeader } from './api.ts';

// The answer of our own API about what it covers, or none when it cannot be had (offline, an error). Nothing about the
// user is sent. The cells and the instant of the map are in the same answer, and asked for once for the whole session:
// the credits page does not send a second request, which the privacy policy would have to say.
let answer: Promise<unknown> | undefined;

function coverageAnswer(): Promise<unknown> {
  answer ??= fetch('/api/v1/coverage', { headers: buildIdHeader() })
    .then((response) => (response.ok ? response.json() : undefined))
    .catch(() => undefined)
    .then((body: unknown) => {
      if (body === undefined) answer = undefined; // an answer that could not be had is asked for again
      return body;
    });
  return answer;
}

/** Forgets the answer, so that the next ask goes to the API again. For the tests. */
export function forgetCoverageAnswer() {
  answer = undefined;
}

/**
 * Asks our own API where it can route: the cells of a grid that hold a way.
 * Returns none when it cannot tell (offline, an error, an answer that is not one): the map then greys nothing and
 * the API still refuses a start point it cannot serve.
 */
export async function requestCoverage(): Promise<CoverageCell[] | undefined> {
  return parseCoverage(await coverageAnswer());
}

/** Asks the same answer for the instant the map data was extracted; none when the API cannot tell. */
export async function requestDataTime(): Promise<string | undefined> {
  return parseDataTime(await coverageAnswer());
}

// The value of a request, once it is made, unless the component that asked is gone.
function useAnswer<T>(request: () => Promise<T | undefined>): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let gone = false;
    void request().then((found) => {
      if (!gone) setValue(found);
    });
    return () => {
      gone = true;
    };
  }, [request]);
  return value;
}

/** The cells where the API can route, once it has said; none until then, or if it could not. */
export function useCoverage(): CoverageCell[] | undefined {
  return useAnswer(requestCoverage);
}

/**
 * The instant (RFC 3339, UTC) of the map: when its OpenStreetMap data was extracted, or the date of the graph file when
 * the extract did not say. None until the API has said, or if it could not.
 */
export function useDataTime(): string | undefined {
  return useAnswer(requestDataTime);
}
