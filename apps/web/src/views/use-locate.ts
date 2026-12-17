import { useRef, useState } from 'react';

import { type Position } from '../core/index.ts';

// Some browsers never call back when the permission prompt is dismissed; the 10 s timeout starts only after it is granted.
const LOCATE_GIVE_UP = 15_000;

/** The device location, asked for when the user taps a "My location" button. */
export function useLocate({
  onStart,
  onPosition,
  onUnavailable,
}: {
  onStart: () => void;
  onPosition: (position: Position) => void;
  onUnavailable: () => void;
}) {
  const [locating, setLocating] = useState(false);
  const locateTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Geolocation is asked for only here, when the user taps a "My location" button.
  function locate() {
    if (locateTimer.current) return;
    onStart();
    if (!navigator.geolocation) return onUnavailable();
    setLocating(true);
    // The ref, not the state, guards: two taps can come before the next render.
    const request = setTimeout(() => settle(request), LOCATE_GIVE_UP);
    locateTimer.current = request;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        settle(request);
        onPosition([coords.longitude, coords.latitude]);
      },
      () => {
        settle(request);
        onUnavailable();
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

  return { locating, locate };
}
