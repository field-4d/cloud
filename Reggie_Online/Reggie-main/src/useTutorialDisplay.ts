import { useLayoutEffect, useRef } from "react";

export type TutorialDisplay<T> = { scope: string; value: T; now: number };

export function selectTutorialDisplay<T>(previous: TutorialDisplay<T> | undefined,
  value: T, frozen: boolean, scope: string, now = Date.now()): TutorialDisplay<T> {
  return frozen && previous?.scope === scope ? previous : { scope, value, now };
}

// Live application state keeps updating; this ref holds only the committed presentation.
export default function useTutorialDisplay<T>(value: T, frozen: boolean, scope: string) {
  const captured = useRef<TutorialDisplay<T>>();
  const display = selectTutorialDisplay(captured.current, value, frozen, scope);
  useLayoutEffect(() => { captured.current = frozen ? display : undefined; }, [display, frozen]);
  return display;
}
