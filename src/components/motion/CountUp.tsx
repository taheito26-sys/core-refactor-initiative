import { useEffect, useState } from 'react';

const DURATION = 600;

/** The same text with its first number scaled by `progress`, keeping decimals and thousands separators. */
export function scaledText(text: string, progress: number): string {
  if (progress >= 1) return text;
  return text.replace(/\d[\d,]*(\.\d+)?/, (found, decimals: string | undefined) => {
    const places = decimals ? decimals.length - 1 : 0;
    const value = Number(found.replace(/,/g, '')) * progress;
    return value.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: found.includes(',') });
  });
}

const motionAllowed = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches;

/** Counts a figure up when it appears or changes, and always ends on the exact text it was given. */
export function CountUp({ value }: { value: string }) {
  const [progress, setProgress] = useState(() => (motionAllowed() ? 0 : 1));

  useEffect(() => {
    if (!motionAllowed()) { setProgress(1); return; }
    let frame = 0;
    let began: number | undefined;
    const step = (now: number) => {
      began ??= now;
      const x = Math.min(1, (now - began) / DURATION);
      setProgress(1 - (1 - x) ** 3);
      if (x < 1) frame = requestAnimationFrame(step);
    };
    setProgress(0);
    frame = requestAnimationFrame(step);
    // A hidden tab pauses animation frames; the real figure must still appear.
    const settle = window.setTimeout(() => setProgress(1), DURATION + 200);
    return () => { cancelAnimationFrame(frame); window.clearTimeout(settle); };
  }, [value]);

  return <>{scaledText(value, progress)}</>;
}
