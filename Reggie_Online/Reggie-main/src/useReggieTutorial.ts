import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import type { TourPanel } from "./OnboardingTour";
import { tutorialSteps, TUTORIAL_KEYS, type TutorialKind } from "./tutorials";

export type TutorialSession = { kind: TutorialKind; stepIndex: number; started: boolean; scope: string } | null;
export type TutorialAction = { type: "start"; kind: TutorialKind; scope: string }
  | { type: "activate" } | { type: "next"; count: number } | { type: "back" } | { type: "close" };

export function tutorialReducer(session: TutorialSession, action: TutorialAction): TutorialSession {
  if (action.type === "close") return null;
  if (action.type === "start") return { kind: action.kind, stepIndex: 0, started: false, scope: action.scope };
  if (!session) return null;
  if (action.type === "activate") return { ...session, started: true };
  if (action.type === "back") return { ...session, stepIndex: Math.max(0, session.stepIndex - 1) };
  return { ...session, stepIndex: Math.min(action.count - 1, session.stepIndex + 1) };
}

export function hasSeenTutorial(kind: TutorialKind) {
  try { return localStorage.getItem(TUTORIAL_KEYS[kind]) === "1"; }
  catch { return false; }
}

export function rememberTutorial(kind: TutorialKind) {
  try { localStorage.setItem(TUTORIAL_KEYS[kind], "1"); }
  catch { /* Closing remains available when browser storage is blocked. */ }
}

export default function useReggieTutorial({ enabled, ready, scope, management = true, onPanel }: {
  enabled: boolean;
  ready: boolean;
  scope: string;
  management?: boolean;
  onPanel: (panel?: TourPanel) => void;
}) {
  const [session, dispatch] = useReducer(tutorialReducer, null);
  const offeredDashboard = useRef<string>();
  const start = useCallback((kind: TutorialKind) => {
    if (kind === "experiment" && !management) return;
    dispatch({ type: "start", kind, scope });
  }, [management, scope]);
  const active = enabled && session?.scope === scope && session.started;
  const kind = session?.kind ?? "dashboard";
  const steps = useMemo(() => tutorialSteps(kind, management), [kind, management]);
  const stepIndex = session?.stepIndex ?? 0;

  useEffect(() => {
    if (!enabled) return;
    if (offeredDashboard.current === scope) return;
    offeredDashboard.current = scope;
    if (!hasSeenTutorial("dashboard")) start("dashboard");
  }, [enabled, scope, start]);
  useLayoutEffect(() => {
    if (!session) return;
    if (!enabled || session.scope !== scope) dispatch({ type: "close" });
    else if (!session.started && ready) dispatch({ type: "activate" });
  }, [enabled, ready, scope, session]);
  useLayoutEffect(() => {
    onPanel(active ? steps[stepIndex]?.panel : undefined);
  }, [active, onPanel, stepIndex, steps]);

  function finish() {
    if (session) rememberTutorial(session.kind);
    dispatch({ type: "close" });
  }
  return {
    active: Boolean(active),
    label: kind === "experiment" ? "New EXP tutorial" : "Dashboard tutorial",
    steps, stepIndex, start,
    startFirstExperiment() { if (management && !hasSeenTutorial("experiment")) start("experiment"); },
    next() { if (stepIndex === steps.length - 1) finish(); else dispatch({ type: "next", count: steps.length }); },
    back() { dispatch({ type: "back" }); },
    finish,
  };
}
