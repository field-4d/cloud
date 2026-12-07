import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

export type TourPanel = "sort" | "activity" | "labels" | "settings";
export type TourStep = { id: string; title: string; body: string; target?: string; panel?: TourPanel; managementOnly?: boolean };

type Props = {
  active: boolean;
  label: string;
  stepIndex: number;
  steps: TourStep[];
  onNext: () => void;
  onBack: () => void;
  onClose: () => void;
};

export type Box = { top: number; left: number; width: number; height: number };

export function positionTutorialCard(rect: Box | null, card: { width: number; height: number },
  viewport: Box) {
  const width = Math.min(card.width, Math.max(0, viewport.width - 32));
  const height = Math.min(card.height, Math.max(0, viewport.height - 32));
  const minLeft = viewport.left + 16;
  const minTop = viewport.top + 16;
  const maxLeft = Math.max(minLeft, viewport.left + viewport.width - width - 16);
  const maxTop = Math.max(minTop, viewport.top + viewport.height - height - 16);
  let left = viewport.left + (viewport.width - width) / 2;
  let top = viewport.top + (viewport.height - height) / 2;
  if (rect) {
    const positions = [
      { left: rect.left, top: rect.top + rect.height + 16 },
      { left: rect.left, top: rect.top - height - 16 },
      { left: rect.left + rect.width + 16, top: rect.top },
      { left: rect.left - width - 16, top: rect.top },
    ];
    const fit = positions.find(p => p.left >= minLeft && p.left <= maxLeft && p.top >= minTop && p.top <= maxTop);
    left = fit?.left ?? left;
    top = fit?.top ?? (rect.top < viewport.top + viewport.height / 2 ? maxTop : minTop);
  }
  return { left: Math.max(minLeft, Math.min(left, maxLeft)), top: Math.max(minTop, Math.min(top, maxTop)),
    maxWidth: Math.max(0, viewport.width - 32), maxHeight: Math.max(0, viewport.height - 32) };
}

export default function OnboardingTour({ active, label, stepIndex, steps, onNext, onBack, onClose }: Props) {
  const step = steps[stepIndex];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const [highlight, setHighlight] = useState<Box | null>(null);
  const [cardPosition, setCardPosition] = useState<CSSProperties>();

  useLayoutEffect(() => {
    if (!active || !dialogRef.current) return;
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      const focusTarget = previousFocus?.isConnected && previousFocus.getClientRects().length
        ? previousFocus : document.querySelector<HTMLElement>('[data-tour="main-settings"]');
      focusTarget?.focus({ preventScroll: true });
    };
  }, [active]);

  useLayoutEffect(() => {
    if (!active || !step || !cardRef.current) return;
    const card = cardRef.current;
    let target: HTMLElement | null = null;
    let scrolled = false;
    let frame: number | undefined;
    const observer = new ResizeObserver(schedule);
    observer.observe(card);
    function schedule() {
      if (frame === undefined) frame = requestAnimationFrame(update);
    }
    function update() {
      frame = undefined;
      const element = step.target ? document.querySelector<HTMLElement>(step.target) : null;
      if (element !== target) {
        if (target) observer.unobserve(target);
        target = element;
        if (target) observer.observe(target);
      }
      if (target?.getClientRects().length && !scrolled) {
        scrolled = true;
        target.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
      const rect = target?.getClientRects().length ? target.getBoundingClientRect() : null;
      const box = rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null;
      setHighlight(previous => previous?.top === box?.top && previous?.left === box?.left
        && previous?.width === box?.width && previous?.height === box?.height ? previous : box);
      const visual = window.visualViewport;
      const viewport = { top: visual?.offsetTop ?? 0, left: visual?.offsetLeft ?? 0,
        width: visual?.width ?? window.innerWidth, height: visual?.height ?? window.innerHeight };
      const position = positionTutorialCard(box, card.getBoundingClientRect(), viewport);
      setCardPosition(previous => previous?.left === position.left && previous?.top === position.top
        && previous?.maxWidth === position.maxWidth && previous?.maxHeight === position.maxHeight ? previous : position);
    }
    // Menu changes and late-mounted targets are outside the dialog. Ignore our own style updates.
    const mutations = new MutationObserver(records => {
      if (records.some(record => {
        const element = record.target instanceof Element ? record.target : record.target.parentElement;
        return !element?.closest(".tourRoot");
      })) schedule();
    });
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ["class", "style", "hidden"] });
    update();
    schedule();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    card.focus({ preventScroll: true });
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
    };
  }, [active, step]);

  if (!active || !step) return null;

  return (
    <dialog ref={dialogRef} className="tourRoot" aria-modal="true" aria-labelledby={titleId}
      onMouseDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
      aria-describedby={bodyId} onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const controls = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === cardRef.current)) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}>
      {highlight ? <div className="tourHighlight" style={highlight} /> : <div className="tourMask" />}
      <div ref={cardRef} className="tourCard" style={cardPosition} tabIndex={-1}>
        <div className="tourHeading">
          <span className="tourKicker">{label}</span>
          <span className="tourProgress">{stepIndex + 1} / {steps.length}</span>
        </div>
        <h3 id={titleId}>{step.title}</h3>
        <p id={bodyId}>{step.body}</p>
        <div className="tourActions">
          <button type="button" className="consoleAction" onClick={onBack} disabled={stepIndex === 0}>Back</button>
          <button type="button" className="consoleAction" onClick={onClose}>Skip</button>
          <button type="button" className="consoleAction primaryAction" onClick={onNext}>
            {stepIndex === steps.length - 1 ? "Finish" : "Next"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
