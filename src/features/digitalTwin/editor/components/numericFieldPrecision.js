import { createContext } from "react";

export const NumericFieldPrecisionContext = createContext(null);

export function numericFieldPolicy({ displayPrecision = 4, step = .1, min, maxPrecision = null }) {
  const precision = Math.min(10, Math.max(0, Math.trunc(displayPrecision)), maxPrecision ?? 10);
  const round = (value) => maxPrecision === null ? value : Number(value.toFixed(precision));
  const factor = 10 ** precision;
  return {
    precision, round,
    step: maxPrecision === null ? step : Math.max(1 / factor, Number(step) || .1),
    min: maxPrecision === null || min === undefined ? min : Math.ceil(min * factor) / factor,
  };
}
