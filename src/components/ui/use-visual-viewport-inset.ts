"use client";

import { useEffect, useState } from "react";

type VisualViewportGeometry = {
  innerHeight: number;
  visualViewport?: Pick<VisualViewport, "height" | "offsetTop"> | null;
};

/**
 * Height of the layout viewport hidden below the visual viewport, in whole CSS pixels. On iOS and Android the
 * on-screen keyboard shrinks only the visual viewport, so this is the keyboard height a bottom-anchored element
 * must clear. 0 when the browser has no `visualViewport`.
 */
export function readVisualViewportInset(view: VisualViewportGeometry): number {
  const viewport = view.visualViewport;
  if (!viewport) {
    return 0;
  }

  return Math.max(0, Math.round(view.innerHeight - viewport.height - viewport.offsetTop));
}

/**
 * The live visual-viewport bottom inset while `enabled`, updated once per animation frame on the viewport's
 * `resize` and `scroll` events; 0 while disabled or without `visualViewport`. Listeners are removed on disable
 * and unmount.
 */
export function useVisualViewportInset(enabled: boolean): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const viewport = enabled && typeof window !== "undefined" ? window.visualViewport : null;
    if (!viewport) {
      return;
    }

    let frame: number | null = null;
    const update = (): void => {
      frame = null;
      setInset(readVisualViewportInset(window));
    };
    const schedule = (): void => {
      if (frame === null) {
        frame = window.requestAnimationFrame(update);
      }
    };

    schedule();
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    return () => {
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
    };
  }, [enabled]);

  return enabled ? inset : 0;
}
