import { useEffect, useMemo, useRef } from "react";
import { trackCapture } from "./capture-tracking.mjs";

export function useCaptureTracking(surface: "quiz" | "diagnostico" | "calculadora") {
  const ref = useRef<HTMLDivElement>(null);
  const tracking = useMemo(
    () => trackCapture(import.meta.env.PUBLIC_CAPTURE_TRACKING_ENDPOINT || "", surface),
    [surface],
  );
  useEffect(() => tracking.observe(ref.current), [tracking]);
  return { ref, start: tracking.start, finish: tracking.finish };
}
