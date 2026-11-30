export const DEFAULT_SCAN_APPEARANCE = Object.freeze({ brightness: 1, shadowLift: 0, contrast: 1, saturation: 1 });

const bounded = (value, fallback, min, max) => value !== null && value !== "" && Number.isFinite(Number(value))
  ? Math.min(max, Math.max(min, Number(value))) : fallback;

export function normalizeScanAppearance(source = {}) {
  return {
    brightness: bounded(source?.brightness, 1, 0.25, 3),
    shadowLift: bounded(source?.shadowLift, 0, 0, 1),
    contrast: bounded(source?.contrast, 1, 0, 2),
    saturation: bounded(source?.saturation, 1, 0, 2),
  };
}
