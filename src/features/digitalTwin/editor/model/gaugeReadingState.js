import { isFreshMeasurement } from "./monitoringContract.js";
import { assessRules, gaugeAngleForValue, gaugeValueForAngle } from "./observationProfiles.js";

const numeric = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;

export function gaugeReadingState(item, reading, now, preview = false) {
  const reason = typeof reading?.reason === "string" ? reading.reason : reading?.reason?.message ?? reading?.reason?.code ?? null;
  let resultStatus = "WAITING", value = null, needleAngleDeg = null;
  if (preview) {
    value = numeric(item.previewValue);
    if (value !== null) { resultStatus = "READABLE"; needleAngleDeg = gaugeAngleForValue(item.analysisConfig?.scale, value); }
  } else if (reading) {
    // Inspect age separately so invalid quality can retain its failure reason,
    // without treating that result as a valid measurement.
    const fresh = isFreshMeasurement({ ...reading, quality: "GOOD" }, now);
    resultStatus = !fresh || reading.is_current === false ? "STALE"
      : reading.quality === "ERROR" || reading.status === "FAILED" ? "FAILED" : "HELD";
    if (fresh && reading.is_current !== false && reading.quality === "GOOD" && !["HELD", "FAILED", "STALE"].includes(reading.status)) {
      value = numeric(reading.value);
      // Only legacy angle-only DTOs may use the two-point scale. An explicit
      // null is a server decision; multi-point H71 values must not be rebuilt.
      if (!Object.hasOwn(reading, "value") && !reason) value = gaugeValueForAngle(item.analysisConfig?.scale, reading.needleAngleDeg);
      if (value !== null) {
        resultStatus = "READABLE";
        needleAngleDeg = Number.isFinite(reading.needleAngleDeg) ? reading.needleAngleDeg : null;
      }
    }
  }
  const label = { WAITING: "수신 대기", HELD: "판독 보류", FAILED: "판독 실패", STALE: "오래된 결과" }[resultStatus];
  const state = value === null ? { level: "EMPTY", label }
    : !preview && Object.hasOwn(reading, "state") && reading.state === null
      ? { level: "IDLE", label: "상태 미설정" } : assessRules(value, item.rules);
  return { ...item, value, needleAngleDeg, state, resultStatus, reason: preview ? null : reason,
    displayValue: value === null ? label : undefined, preview: preview && value !== null,
    measuredAt: preview ? null : reading?.measuredAt ?? null,
    method: reading?.method ?? null, configVersion: reading?.configVersion ?? reading?.config_version ?? null };
}
