import { useEffect, useMemo, useState } from "react";

export type TourStep = {
  id: string;
  title: string;
  body: string;
  target?: string;
  requireClick?: boolean;
  nextLabel?: string;
  hideBack?: boolean;
};

type Props = {
  active: boolean;
  stepIndex: number;
  steps: TourStep[];
  onNext: () => void;
  onBack: () => void;
  onClose: () => void;
  setAllowedSelector: (selector: string | null) => void;
};

type Rect = { top: number; left: number; width: number; height: number } | null;

export default function OnboardingTour({
  active,
  stepIndex,
  steps,
  onNext,
  onBack,
  onClose,
  setAllowedSelector,
}: Props) {
  const step = steps[stepIndex];
  const [rect, setRect] = useState<Rect>(null);

  useEffect(() => {
    if (!active || !step?.target) {
      setAllowedSelector(null);
      setRect(null);
      return;
    }

    setAllowedSelector(step.target);

    const update = () => {
      const element = document.querySelector(step.target!);
      if (!element) {
        setRect(null);
        return;
      }
      const box = element.getBoundingClientRect();
      setRect({
        top: box.top,
        left: box.left,
        width: box.width,
        height: box.height,
      });
    };

    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [active, step?.target, setAllowedSelector]);

  const cardStyle = useMemo(() => {
    if (!rect) {
      return undefined;
    }

    const belowTop = rect.top + rect.height + 16;
    const canFitBelow = belowTop + 220 < window.innerHeight;

    return {
      top: canFitBelow ? belowTop : Math.max(16, rect.top - 230),
      left: Math.min(rect.left, window.innerWidth - 360),
    };
  }, [rect]);

  if (!active || !step) {
    return null;
  }

  return (
    <div className="tourRoot" role="dialog" aria-modal="true">
      <div className="tourMask" />
      {rect && (
        <div
          className="tourHighlight"
          style={{
            top: rect.top - 8,
            left: rect.left - 8,
            width: rect.width + 16,
            height: rect.height + 16,
          }}
        />
      )}

      <div className="tourCard" style={cardStyle}>
        <div className="tourKicker">Onboarding</div>
        <h3>{step.title}</h3>
        <p>{step.body}</p>

        {step.requireClick && step.target && (
          <div className="tourHint">Select the highlighted control to continue.</div>
        )}

        <div className="tourActions">
          {!step.hideBack && (
            <button type="button" className="consoleAction" onClick={onBack}>
              Back
            </button>
          )}
          <button type="button" className="consoleAction" onClick={onClose}>
            Skip
          </button>
          {!step.requireClick && (
            <button type="button" className="consoleAction primaryAction" onClick={onNext}>
              {step.nextLabel ?? "Next"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
