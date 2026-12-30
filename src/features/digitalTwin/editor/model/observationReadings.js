import { connectionFor } from "../model/sensorConnections.js";
import { normalizeObservationPoint } from "./equipmentDetailModel.js";
import { getSensorReadingState } from "./equipmentSetup.js";
import { isFreshMeasurement } from "./monitoringContract.js";
import { isFreshFrame } from "./sensorFrameClock.js";
import { parseTemperatureCsv, temperatureSummary } from "./thermalFrame.js";
import { assessRules, generalRulesFor, LED_COLORS, ledDetectionMode, stateLabel, statePair } from "./observationProfiles.js";
import { gaugeReadingState } from "./gaugeReadingState.js";
import { ULTRASOUND, ultrasoundLevel, ultrasoundUnit } from "./ultrasonicLevels.js";

const temperatureCache = new WeakMap();
const freshReading = (reading, now) => reading.projectedTemperature ? isFreshFrame(reading, now) : isFreshMeasurement(reading, now);
export function isHeldReading(reading) {
  const status = String(reading?.resultStatus ?? reading?.result_status ?? reading?.status ?? reading?.quality ?? "").toUpperCase();
  return reading?.quality === "HELD" || ["HELD", "HOLD", "DEFERRED", "PENDING"].includes(status);
}
function heldReading(reading, now) {
  if (!isHeldReading(reading)) return false;
  const measuredAt = Date.parse(reading?.measuredAt ?? reading?.measured_at);
  const maxAge = Math.min(60000, Math.max(1000, Number(reading?.staleAfterMs ?? reading?.stale_after_ms) || 15000));
  return Number.isFinite(measuredAt) && now - measuredAt >= -5000 && now - measuredAt <= maxAge;
}
function roiTemperatures(reading) {
  if (!reading || reading.temperatureScope !== "ROI") return null;
  if (!temperatureCache.has(reading)) {
    let summary = null;
    try { summary = reading.temperatureSummary ?? temperatureSummary(reading.temperatureGrid ?? parseTemperatureCsv(reading.temperatureCsv)); }
    catch { /* Invalid matrices must remain missing data, never become zero. */ }
    temperatureCache.set(reading, summary);
  }
  return temperatureCache.get(reading);
}

function generalObservationReadings(point, item, readings, now, preview, sensors) {
  const matches = preview ? [] : readings.filter((reading) => (reading.roiId === point.id || reading.observationPointId === point.id)
    && reading.equipmentId === point.equipmentId && reading.revision === (point.revision ?? 0)
    && reading.measurementId === item.id && ["ultrasound.db", "TEMPERATURE"].includes(reading.metric)
    && Number.isFinite(Date.parse(reading.measuredAt)));
  const latest = (metric) => {
    const reading = matches.filter((entry) => entry.metric === metric)
      .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0];
    // The current server hold describes the ROI configuration and may outlast a frame.
    if (isHeldReading(reading)) return { serverHold: reading };
    return reading && freshReading(reading, now) ? reading : null;
  };
  const ultrasound = latest("ultrasound.db");
  const thermal = latest("TEMPERATURE");
  const row = (key, name, unit, value, metric, statistic = null, extra = {}) => {
    const number = value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
    const hold = (metric === "TEMPERATURE" ? thermal : ultrasound)?.serverHold;
    const reason = hold?.reason ?? hold?.holdReason ?? hold?.hold_reason;
    const reasonLabel = typeof reason === "string" ? reason : reason?.message ?? reason?.code;
    const mappingRequired = metric === "TEMPERATURE" && (hold?.geometryStatus === "MAPPING_REQUIRED"
      || (reason?.code ?? reasonLabel) === "THERMAL_ROI_MAPPING_REQUIRED");
    return { ...item, id: `${item.id}:${key}`, measurementId: item.id, metric, name, unit, statistic, value: number,
      state: hold && number == null ? { level: "EMPTY", label: "판독 보류" }
        : extra.calibrationRequired && generalRulesFor(item, metric, statistic).length ? { level: "EMPTY", label: "환산 기준 필요" } : assessRules(number, generalRulesFor(item, metric, statistic)),
      preview: false, ...extra, ...(hold ? {
        resultStatus: "HELD", quality: hold.quality, geometryStatus: hold.geometryStatus,
        reason: reasonLabel,
        serverHoldMessage: mappingRequired ? "서버 판독 보류 — 열화상 영역 매핑 필요"
          : "서버 판독 보류" + (reasonLabel ? " — " + (reasonLabel === "FRAME_UNAVAILABLE" ? "판독용 프레임 미확보" : reasonLabel) : ""),
        lastValid: hold.lastValid ?? null, lastValidMeasuredAt: hold.lastValidMeasuredAt ?? null,
        localEstimate: number != null,
      } : {}) };
  };
  const summary = roiTemperatures(thermal);
  const meanDb = Number.isFinite(ultrasound?.averageDb) ? ultrasound.averageDb : null;
  const level = ultrasoundLevel({ ...ultrasound, value: meanDb ?? ultrasound?.value }, ultrasoundUnit(item), sensors);
  return [row(ULTRASOUND, meanDb !== null || ultrasound?.aggregation === "SPATIAL_MEAN" ? "평균 초음파" : "초음파", level.unit, level.value, ULTRASOUND, null,
    { ...level, waveform: ultrasound?.waveform ?? null,
      waveformUnavailableReason: ultrasound?.waveformUnavailableReason ?? null,
      measuredAt: ultrasound?.measuredAt ?? null, sourceNames: ultrasound?.sourceNames ?? [] }),
    ...[["max", "최고 온도"], ["min", "최저 온도"], ["average", "평균 온도"]]
      .map(([statistic, name]) => row(`TEMPERATURE:${statistic}`, name, "°C",
        summary?.[statistic] ?? (statistic === "average" ? thermal?.value : null), "TEMPERATURE", statistic,
        { measuredAt: thermal?.measuredAt ?? null, sourceNames: thermal?.sourceNames ?? [],
          temperatureScale: thermal?.temperatureScale ?? null }))];
}

export function observationReadings(point, sensors = [], readings = [], now = Date.now(), preview = false) {
  return normalizeObservationPoint(point).measurements.flatMap((item) => {
    if (item.metric === "GENERAL") return generalObservationReadings(point, item, readings, now, preview, sensors);
    const sensor = sensors.find((sensor) => sensor.id === item.sensorId);
    const connection = connectionFor(sensor, item.metric === "TEMPERATURE" ? "THERMAL" : item.metric === "ultrasound.db" ? "ULTRASONIC" : "VISION");
    const reading = readings.filter((reading) => (reading.roiId === point.id || reading.observationPointId === point.id)
      && reading.equipmentId === point.equipmentId && reading.revision === (point.revision ?? 0)
      && reading.measurementId === item.id && ((item.metric === "ultrasound.db" && (!sensor?.capabilityConnections || !reading.sensorId)) || reading.dataSource === "SIMULATION"
        || (connection?.serverSensorId && reading.sensorId === connection.serverSensorId))
      && (item.metric === "vision.gaugeValue" || freshReading(reading, now)
        || item.metric === "vision.ledState" && heldReading(reading, now))).sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0];
    if (item.metric === "vision.gaugeValue") return gaugeReadingState(item, reading, now, preview);
    if (["vision.switchState", "vision.valveState"].includes(item.metric) && !preview) {
      const profile = item.analysisConfig ?? {};
      const pair = statePair(profile.pairId ?? (item.metric === "vision.valveState" ? "OPEN_CLOSED" : "POWER"));
      const comparison = reading?.value === null || reading?.value === undefined ? null : Number(reading.value);
      const code = reading?.stateCode && [pair[1], pair[2]].includes(reading.stateCode) ? reading.stateCode
        : ![pair[1], pair[2]].includes(profile.referenceState) ? null
          : comparison === 0 ? profile.referenceState : comparison === 1 ? pair.slice(1).find((value) => value !== profile.referenceState) : null;
      const level = code ? profile.levels?.[code] ?? "NORMAL" : "EMPTY";
      return { ...item, measuredAt: reading?.measuredAt, stateCode: code, value: code ? (code === profile.referenceState ? 0 : 1) : null,
        displayValue: code ? stateLabel(code) : null, state: code ? { level, label: { NORMAL: "정상", WARNING: "주의", DANGER: "이상" }[level] } : { level: "EMPTY", label: "수신 대기" } };
    }
    if (item.metric === "vision.ledState" && !preview) {
      const profile = item.analysisConfig ?? {};
      const onHold = heldReading(reading, now);
      if (onHold || ledDetectionMode(profile) === "ON_OFF") {
        const receivedStateCode = reading?.stateCode ?? (typeof reading?.state === "string" ? reading.state : reading?.state?.code);
        const stateCode = onHold ? null : ["POWER_ON", "POWER_OFF"].includes(receivedStateCode) ? receivedStateCode
          : reading?.value === 1 || reading?.value === "1" || reading?.value === true ? "POWER_ON"
            : reading?.value === 0 || reading?.value === "0" || reading?.value === false ? "POWER_OFF" : null;
        const stateConfig = stateCode ? profile.states?.[stateCode] : null;
        const level = stateCode ? stateConfig?.level ?? "IDLE" : "EMPTY";
        return { ...item, value: stateCode === "POWER_ON" ? 1 : stateCode === "POWER_OFF" ? 0 : null,
          quality: reading?.quality ?? null,
          stateCode, displayValue: stateCode ? (stateCode === "POWER_ON" ? "켜짐" : "꺼짐") : null,
          resultStatus: reading?.resultStatus ?? reading?.result_status ?? reading?.status ?? (onHold ? reading.quality : null),
          measuredAt: reading?.measuredAt ?? reading?.measured_at ?? null,
          reason: (() => {
            const reason = reading?.reason ?? reading?.holdReason ?? reading?.hold_reason;
            return typeof reason === "string" ? reason : reason?.message ?? reason?.code ?? null;
          })(),
          lastValid: reading?.lastValid ?? reading?.last_valid ?? null,
          lastValidMeasuredAt: reading?.lastValidMeasuredAt ?? reading?.last_valid_measured_at ?? null,
          state: { level, label: onHold ? "판독 보류" : { NORMAL: "정상", WARNING: "주의", DANGER: "이상", IDLE: "기준 미설정", EMPTY: "수신 대기" }[level] ?? "기준 미설정" } };
      }
      const colorKey = reading?.colorKey ?? reading?.color?.key;
      const mapping = profile.colors?.find((entry) => entry.colorKey === colorKey);
      const color = LED_COLORS.find((entry) => entry.id === colorKey);
      const level = mapping?.level ?? "IDLE";
      return { ...item, measuredAt: reading?.measuredAt, value: mapping ? 1 : null, colorKey,
        displayValue: mapping ? `${color?.label ?? colorKey} · ${stateLabel(mapping.stateCode)}` : colorKey ? "미설정 색상" : null,
        state: { level: colorKey ? level : "EMPTY", label: colorKey ? { NORMAL: "정상", WARNING: "주의", DANGER: "이상", IDLE: "기준 미설정" }[level] : "수신 대기" } };
    }
    if (item.metric === "TEMPERATURE" && !preview) {
      const summary = roiTemperatures(reading);
      return [["max", "최고 온도"], ["min", "최저 온도"], ["average", "평균 온도"]].map(([statistic, name]) => {
        const value = summary?.[statistic] ?? null;
        const state = getSensorReadingState(item, value);
        return { ...item, id: `${item.id}:${statistic}`, measurementId: item.id, name, statistic, value, state, measuredAt: reading?.measuredAt, unit: "°C", sampleCount: summary?.count ?? 0, preview: false };
      });
    }
    const value = preview ? item.previewValue : reading?.value;
    if (item.metric === ULTRASOUND) {
      const unit = ultrasoundUnit(item);
      const level = ultrasoundLevel(preview ? { value, unit } : reading, unit, sensors);
      const state = level.calibrationRequired && item.rules.length ? { level: "EMPTY", label: "환산 기준 필요" } : assessRules(level.value, item.rules);
      return { ...item, ...level, state, measuredAt: reading?.measuredAt, preview };
    }
    const state = getSensorReadingState(item, value);
    return { ...item, measuredAt: reading?.measuredAt, value: state.level === "EMPTY" ? null : Number(value), state, preview: preview && state.level !== "EMPTY" };
  });
}

export function observationStatus(rows) {
  const hasUltrasound = rows.some((row) => row.metric === "ultrasound.db");
  const hasThermal = rows.some((row) => row.metric === "TEMPERATURE");
  if (hasUltrasound && hasThermal) {
    const categoryState = (metric) => {
      const states = rows.filter((row) => row.metric === metric).map((row) => row.state);
      return states.find((state) => state.level === "DANGER")
        ?? states.find((state) => state.level === "WARNING")
        ?? states.find((state) => state.level === "NORMAL")
        ?? states.find((state) => state.level === "IDLE")
        ?? states.find((state) => state.level === "EMPTY")
        ?? { level: "EMPTY", label: "수신 대기" };
    };
    const ultrasound = categoryState("ultrasound.db");
    const thermal = categoryState("TEMPERATURE");
    if (ultrasound.level === "DANGER" || thermal.level === "DANGER") return { level: "DANGER", label: "이상" };
    if (ultrasound.level === "WARNING" || thermal.level === "WARNING") return { level: "WARNING", label: "요주의" };
    if (rows.some((row) => row.calibrationRequired && generalRulesFor(row, ULTRASOUND).length)) return ultrasound;
    if (ultrasound.level === "NORMAL" && thermal.level === "NORMAL") return { level: "NORMAL", label: "정상" };
    if (ultrasound.level === "IDLE" || thermal.level === "IDLE") return { level: "IDLE", label: "기준 미설정" };
    return { level: "EMPTY", label: "수신 대기" };
  }
  return rows.find((row) => row.state.level === "DANGER")?.state
    ?? rows.find((row) => row.state.level === "WARNING")?.state
    ?? rows.find((row) => row.state.level === "NORMAL")?.state
    ?? rows.find((row) => row.state.level === "IDLE")?.state
    ?? rows.find((row) => row.state.level === "EMPTY")?.state
    ?? rows[0]?.state ?? { level: "EMPTY", label: "데이터 없음" };
}
