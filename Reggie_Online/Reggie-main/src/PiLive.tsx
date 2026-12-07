import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { viewDuration, viewKey, type LeaseApi, type View, type Command, type Lease } from "./piLease";
import useTutorialDisplay from "./useTutorialDisplay";

const initialLeaseStatus = "Reading device lease";
const Toolbar = createContext<ReactNode>(null);
const LeaseState = createContext({ until: 0, ready: true });
export function usePiLeaseExpiry() { return useContext(LeaseState).until; }
export function usePiLiveReady() { return useContext(LeaseState).ready; }
export function PiLiveToolbar({ frozen = false }: { frozen?: boolean } = {}) {
  const controls = useContext(Toolbar);
  const display = useTutorialDisplay(controls, frozen, "pi-live-toolbar");
  return <>{display.value}</>;
}

const renewAt = 4 * 60_000;
function clock(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function StopLiveControl({ disabled, onConfirm }: { disabled: boolean; onConfirm: () => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const submitted = useRef(false);
  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    if (disabled) { setOpen(false); return; }
    function position() {
      if (!trigger.current || !panel.current) return;
      const anchor = trigger.current.getBoundingClientRect();
      const width = panel.current.offsetWidth;
      const left = Math.max(8, Math.min(anchor.right - width, document.documentElement.clientWidth - width - 8));
      panel.current.style.left = (left - anchor.left) + "px";
    }
    function outside(event: MouseEvent) {
      if (document.querySelector(".tourRoot[open]")) return;
      const target = event.target;
      if (target instanceof Node && !panel.current?.contains(target) && !trigger.current?.contains(target)) dismiss();
    }
    function escape(event: KeyboardEvent) {
      if (document.querySelector(".tourRoot[open]")) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(); }
    }
    position();
    cancel.current?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    document.addEventListener("click", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, disabled]);

  return <div className="settings-btn-wrap">
    <button ref={trigger} type="button" disabled={disabled} aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={() => { submitted.current = false; setOpen(!open); }}>Stop LIVE</button>
    {open && <div ref={panel} id={id} role="dialog" aria-label="Stop LIVE for everyone viewing this device?"
      className="settings-dropdown open pi-stop-panel">
      <button type="button" className="settings-option pi-stop-confirm" onClick={() => {
        if (submitted.current) return;
        submitted.current = true;
        setOpen(false);
        onConfirm();
      }}>Confirm Stop LIVE</button>
      <button ref={cancel} type="button" className="settings-option" onClick={dismiss}>Cancel</button>
    </div>}
  </div>;
}

export function PiLiveProvider({ initial, api, children }: { initial: View; api: LeaseApi | null; children: ReactNode }) {
  const [view, renderView] = useState(initial);
  const current = useRef(initial);
  const [now, setNow] = useState(Date.now);
  const [status, setStatus] = useState(initialLeaseStatus);
  const [lease, setLease] = useState<Lease>();
  const [busy, setBusy] = useState(false);
  const perform = useRef<(intent?: Command) => void>(() => {});
  const remaining = view.deadline - now;

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    let timer: number;
    let pending: AbortController | undefined;
    let disposed = false;
    const cancel = () => { clearTimeout(timer); pending?.abort(); };
    function save(patch: Partial<View>) {
      current.current = { ...current.current, ...patch };
      sessionStorage.setItem(viewKey, JSON.stringify(current.current));
      renderView(current.current);
    }
    async function reconcile(intent?: Command) {
      const requestedAt = Date.now();
      cancel();
      if (disposed || document.hidden || !api) return;
      const controller = new AbortController();
      pending = controller;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      setBusy(true);
      if (intent === "stop") save({ stopped: true, optedIn: false });
      try {
        if (intent === "stop") {
          const state = await api.command(0, signal);
          if (signal.aborted) return;
          save({ observedUntil: state.until });
          setLease({ until: 0 });
          setNow(Date.now());
          setStatus("Stop requested");
          return;
        }
        let state = await api.read(signal);
        if (signal.aborted || document.hidden) return;
        let message = state.until > Date.now() ? "Device lease active" : "Device lease inactive";
        // A shorter expiry can indicate another viewer's Stop. An in-flight POST
        // can still reopen the lease because ApiSync uses the last accepted write.
        if (state.until < (current.current.observedUntil ?? 0)) save({ stopped: true, optedIn: false });
        if (intent === "start" || intent === "extend") {
          save({ stopped: false, optedIn: true, deadline: requestedAt + viewDuration });
        }
        const time = Date.now();
        const seconds = Math.min(600, Math.floor((current.current.deadline - time) / 1000));
        const active = current.current.optedIn && !current.current.stopped && seconds > 0;
        if (active && state.until - time <= renewAt && state.until + 999 < time + seconds * 1000) {
          state = await api.command(seconds, signal);
          if (signal.aborted) return;
          message = "LIVE requested. Waiting for next Pi heartbeat";
        }
        save({ observedUntil: state.until });
        if (active && state.until < current.current.deadline - 999) {
          timer = window.setTimeout(() => void reconcile(), Math.max(1000, state.until - Date.now() - renewAt));
        }
        setLease(state);
        setNow(Date.now());
        setStatus(message);
      } catch (error) {
        if (!controller.signal.aborted) {
          save({ stopped: true, optedIn: false });
          // A failed Stop does not establish a change to the shared device lease.
          if (intent !== "stop") setLease(undefined);
          setStatus("Pi LIVE request failed. " + (error instanceof Error ? error.message + ". " : "")
            + "Check your connection, then retry device state.");
        }
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }
    function visibility() {
      setNow(Date.now());
      if (document.hidden) cancel();
      else void reconcile();
    }
    function pageShow(event: PageTransitionEvent) { if (event.persisted) visibility(); }
    perform.current = intent => { void reconcile(intent); };
    timer = window.setTimeout(() => void reconcile(), 0);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", cancel);
    window.addEventListener("pageshow", pageShow);
    return () => {
      disposed = true; cancel();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", cancel);
      window.removeEventListener("pageshow", pageShow);
    };
  }, [api]);

  const active = view.optedIn && !view.stopped && remaining > 0;
  const deviceActive = Boolean(lease && lease.until > now);
  const ready = !api || status !== initialLeaseStatus;
  const leaseState = useMemo(() => ({ until: lease?.until ?? 0, ready }), [lease?.until, ready]);
  const controls = <section className="pi-live" aria-label="Pi LIVE viewing">
    <strong>Pi LIVE</strong>{api ? <>
      <span role="status">{lease && lease.until > 0 && !deviceActive && status !== "Stop requested" ? "Device lease expired" : status}</span>
      {!busy && status.startsWith("Pi LIVE request failed") && <button type="button" onClick={() => perform.current()}>Retry device state</button>}
      <span>Auto-renew time left: {clock(active ? remaining : 0)}</span>
      {deviceActive ? <button type="button" disabled={busy} onClick={() => perform.current("extend")}>Extend LIVE</button>
        : <button type="button" disabled={busy || !lease} onClick={() => perform.current("start")}>Start LIVE</button>}
      <StopLiveControl disabled={!deviceActive || busy} onConfirm={() => perform.current("stop")} />
      {active && remaining <= 120_000 && <span role="status">Continue LIVE for another 30 minutes?</span>}
    </> : <span role="status">Pi LIVE needs an owner and a valid device MAC. Check this system’s Field4D registration and reopen the dashboard.</span>}
  </section>;
  return <LeaseState.Provider value={leaseState}><Toolbar.Provider value={controls}>{children}</Toolbar.Provider></LeaseState.Provider>;
}
