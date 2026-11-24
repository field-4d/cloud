import { useLayoutEffect, useRef } from "react";
import { usePiLeaseExpiry } from "../../PiLive";

const normalInterval = 185_000;
const liveInterval = 30_000;
const lastSeenInterval = 10_000;

/** One completion clock per endpoint. Scope changes replace the entire request cycle. */
export function useSensorPolling(scope: string | null, lastSeenSnapshot: boolean,
  refresh: (signal: AbortSignal) => Promise<void>) {
  const leaseUntil = usePiLeaseExpiry();
  const settings = useRef({ leaseUntil, lastSeenSnapshot, refresh });
  const reschedule = useRef<() => void>();
  useLayoutEffect(() => {
    settings.current = { leaseUntil, lastSeenSnapshot, refresh };
  });
  useLayoutEffect(() => { reschedule.current?.(); }, [leaseUntil, lastSeenSnapshot]);

  useLayoutEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let completed: number | undefined;
    let running = false;

    async function poll() {
      if (signal.aborted || running) return;
      running = true;
      try {
        await settings.current.refresh(signal);
      } catch (error) {
        if (!signal.aborted) console.warn("Sensor polling failed", error);
      } finally {
        completed = Date.now();
        running = false;
        schedule();
      }
    }

    function schedule() {
      clearTimeout(timer);
      if (signal.aborted || running) return;
      const now = Date.now();
      const { leaseUntil, lastSeenSnapshot } = settings.current;
      let interval = normalInterval;
      if (leaseUntil > now) interval = lastSeenSnapshot && !document.hidden ? lastSeenInterval : liveInterval;
      const due = completed === undefined ? now : completed + interval;
      // Re-evaluate at expiry, including when a background tab's timer ran late.
      const wake = leaseUntil > now ? Math.min(leaseUntil, due) : due;
      timer = window.setTimeout(() => {
        if (leaseUntil > now && Date.now() >= leaseUntil) schedule();
        else void poll();
      }, Math.max(0, wake - now));
    }
    function visibility() {
      // An in-flight read already supplies the returning tab's refresh.
      if (!document.hidden) completed = undefined;
      schedule();
    }
    reschedule.current = schedule;
    document.addEventListener("visibilitychange", visibility);
    schedule();
    return () => {
      reschedule.current = undefined;
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [scope]);
}
