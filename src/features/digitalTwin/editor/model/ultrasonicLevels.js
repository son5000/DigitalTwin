import { connectionFor } from "./sensorConnections.js";

export const ULTRASOUND = "ultrasound.db";

// An ROI has a single level scale for its warning and danger limits.
export function ultrasoundUnit(item) {
  const rule = item?.rules?.find((r) => item.metric === ULTRASOUND || r.metric === ULTRASOUND);
  return rule && (rule.unit ?? item.unit) === "dBFS" ? "dBFS" : "dB";
}

export function setUltrasoundUnit(item, unit, offset) {
  const previous = ultrasoundUnit(item);
  return {
    ...(item.metric === ULTRASOUND ? { unit } : {}),
    rules: item.rules.map((rule) => {
      if (item.metric !== ULTRASOUND && rule.metric !== ULTRASOUND) return rule;
      const delta = shift(rule.unit ?? previous, unit, offset);
      // Without calibration the old threshold cannot be interpreted on the new scale.
      const threshold = delta != null && Number.isFinite(rule.threshold) ? rule.threshold + delta : "";
      return { ...rule, unit, threshold };
    }),
  };
}

// dbOffset is the calibrated dB level at 0 dBFS, for this sensor and gain/profile.
// An aggregate without a unique sensor must supply its own calibration.
export function levelOffset(reading, sensors = []) {
  const supplied = reading?.dbOffset ?? reading?.db_offset;
  if (Number.isFinite(supplied)) return supplied;
  const ids = reading?.sensorIds ?? reading?.sensor_ids;
  const id = reading?.sensorId ?? reading?.sensor_id ?? ids?.[0];
  if (id == null || ids?.length > 1 || reading.dataSource === "SIMULATION") return null;
  const sensor = sensors.find((s) => String(connectionFor(s, "ULTRASONIC")?.serverSensorId) === String(id)
    && (!reading.equipmentId || !s.equipmentIds?.length || s.equipmentIds.includes(reading.equipmentId)));
  const config = sensor?.ultrasonicArray;
  return Number.isFinite(config?.dbOffset) && String(config.calibratedSensorId) === String(id) ? config.dbOffset : null;
}

function shift(from, to, offset) {
  if (from === to) return 0;
  if (!Number.isFinite(offset)) return null;
  if (from === "dBFS" && to === "dB") return offset;
  if (from === "dB" && to === "dBFS") return -offset;
  return null;
}

export function ultrasoundLevel(reading, unit = "dB", sensors) {
  const source = reading?.unit || reading?.spectrum?.levelUnit || "dB";
  const offset = levelOffset(reading, sensors);
  const delta = shift(source, unit, offset);
  const raw = typeof reading?.value === "string" && reading.value.trim() ? Number(reading.value) : reading?.value;
  const spectrumUnit = reading?.spectrum?.levelUnit ?? reading?.spectrumUnit ?? source;
  const spectrumShift = shift(spectrumUnit, unit, offset);
  return {
    unit: delta == null ? source : unit,
    value: Number.isFinite(raw) ? raw + (delta ?? 0) : null,
    calibrationRequired: Boolean(reading?.calibrationRequired || (delta == null && Number.isFinite(raw))),
    spectrum: reading?.spectrum ?? null,
    spectrumUnit: spectrumShift == null ? spectrumUnit : unit,
    spectrumShift: spectrumShift ?? 0,
  };
}

// Convert each sample before averaging power. One sensor's calibration must not
// be used for the other sensors in a shared space.
export function spatialUltrasound(samples, unit, sensors) {
  const levels = samples.map((sample) => ultrasoundLevel({ ...sample, value: sample.db }, unit, sensors));
  const calibrationRequired = levels.some((level) => level.calibrationRequired);
  // Keep the native scale if not every source can be converted. Never mix scales.
  const nativeUnit = (sample) => sample.unit || sample.spectrum?.levelUnit || "dB";
  const scale = calibrationRequired ? nativeUnit(samples[0]) : unit;
  const values = calibrationRequired ? samples.filter((s) => nativeUnit(s) === scale).map((s) => s.db)
    : levels.map((level) => level.value);
  const averageDb = !values.length || values.length !== samples.length ? null
    : 10 * Math.log10(values.reduce((sum, value) => sum + 10 ** (value / 10), 0) / values.length);
  const latest = samples[0];
  return { unit: scale, value: averageDb, averageDb, calibrationRequired,
    dbOffset: calibrationRequired ? null : levelOffset(latest, sensors),
    spectrum: latest?.spectrum ?? null, spectrumUnit: latest?.spectrum?.levelUnit ?? latest?.unit ?? "dB" };
}
