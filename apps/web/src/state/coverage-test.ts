import { renderHook, waitFor } from '@testing-library/react';

import { requestCoverage, requestDataTime, useCoverage, useDataTime } from './coverage.ts';

const cells = [[6, 45.8, 6.1, 45.9]];

function answer(response: Response | Promise<Response>) {
  const fetchMock = vi.fn(() => Promise.resolve(response));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllEnvs());

describe('requestCoverage', () => {
  it('asks the API with the build id, and nothing else', async () => {
    vi.stubEnv('VITE_BUILD_ID', 'build-1');
    const fetchMock = answer(Response.json({ cells }));

    expect(await requestCoverage()).toEqual(cells);

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/coverage', { headers: { 'X-Api-Version': 'build-1' } });
  });

  it('says nothing when the API cannot be reached', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(await requestCoverage()).toBeUndefined();
  });

  it('says nothing of an error or of an answer that is not one', async () => {
    answer(new Response('', { status: 502 }));
    expect(await requestCoverage()).toBeUndefined();
    answer(Response.json({ cells: 'all' }));
    expect(await requestCoverage()).toBeUndefined();
  });

  it('leaves the page alone when the API runs a newer build', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    answer(Response.json({ error: 'stale-build' }, { status: 426 }));

    expect(await requestCoverage()).toBeUndefined();

    expect(reload).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('useCoverage', () => {
  it('has the cells once the API has answered', async () => {
    answer(Response.json({ cells }));

    const { result } = renderHook(() => useCoverage());

    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toEqual(cells));
  });

  it('keeps nothing from an answer that comes after the hook is gone', async () => {
    let respond: (response: Response) => void = () => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (respond = resolve)));
    const { result, unmount } = renderHook(() => useCoverage());

    unmount();
    respond(Response.json({ cells }));

    await Promise.resolve();
    expect(result.current).toBeUndefined();
  });
});

describe('requestDataTime', () => {
  it('has the instant the data was extracted, from the same answer', async () => {
    const fetchMock = answer(Response.json({ cells, dataTime: '2026-12-14T21:21:00Z' }));

    expect(await requestDataTime()).toBe('2026-12-14T21:21:00Z');

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/coverage', expect.anything());
  });

  it('says nothing when the API does not know the day, or cannot be reached', async () => {
    answer(Response.json({ cells }));
    expect(await requestDataTime()).toBeUndefined();
    answer(new Response('', { status: 502 }));
    expect(await requestDataTime()).toBeUndefined();
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(await requestDataTime()).toBeUndefined();
  });
});

describe('useDataTime', () => {
  it('has the instant once the API has answered', async () => {
    answer(Response.json({ cells, dataTime: '2026-12-14T21:21:00Z' }));

    const { result } = renderHook(() => useDataTime());

    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe('2026-12-14T21:21:00Z'));
  });
});

describe('the answer of the API', () => {
  it('is asked once for the cells and the instant, whoever asks first', async () => {
    const fetchMock = answer(Response.json({ cells, dataTime: '2026-12-14T21:21:00Z' }));

    const [found, instant] = await Promise.all([requestCoverage(), requestDataTime()]);

    expect(found).toEqual(cells);
    expect(instant).toBe('2026-12-14T21:21:00Z');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await requestDataTime()).toBe('2026-12-14T21:21:00Z');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is asked again after an answer that could not be had', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(await requestDataTime()).toBeUndefined();
    const fetchMock = answer(Response.json({ cells, dataTime: '2026-12-14T21:21:00Z' }));

    expect(await requestDataTime()).toBe('2026-12-14T21:21:00Z');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
