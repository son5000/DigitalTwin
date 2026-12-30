import { connectionFor } from "./sensorConnections.js";
import { thermalObservationIssue } from "./observationSource.js";
import { observationContainsPosition } from "./observationGeometry.js";
import { isFreshMeasurement } from "./monitoringContract.js";
import { isHeldReading } from "./observationReadings.js";
import { isFreshFrame } from "./sensorFrameClock.js";
import { cameraRegionTemperature } from "./thermalFrame.js";

export function sampleRegionTemperature(point, camera, controller) {
  const region = point.virtualCameraRegion;
  if (region?.cameraId && region.cameraId === camera?.cameraId && camera.temperature?.pixels) {
    return cameraRegionTemperature(camera.temperature.pixels, region.rect, point.thermalBinding?.sensorId);
  }
  return controller?.temperatureForObservation?.(point);
}

// Use only the part of the live frame or measured sound samples that intersects this ROI.
export function regionReadings(point, sample, sensors, equipment, hotspots, modelVersion, now) {
  const measurement = point.measurements.find((item) => item.metric === "GENERAL")
    ?? point.measurements.find((item) => item.metric === "TEMPERATURE");
  if (!measurement) return [];
  const sensor = sensors.find((item) => item.id === point.thermalBinding?.sensorId);
  if (measurement.metric === "TEMPERATURE" && (!sensor || thermalObservationIssue(point, equipment, sensors))) return [];
  const common = { equipmentId: point.equipmentId, roiId: point.id, revision: point.revision ?? 0,
    measurementId: measurement.id, quality: "GOOD" };
  const rows = [];
  if (sample?.summary) {
    const temperature = { ...common, metric: "TEMPERATURE", projectedTemperature: true,
      sensorId: connectionFor(sensor, "THERMAL")?.serverSensorId, temperatureScope: "ROI",
      temperatureSummary: sample.summary, temperatureScale: sample.temperatureScale,
      value: sample.summary.average, sourceNames: sample.sources.map((source) => source.name),
      measuredAt: sample.sample ? new Date(now).toISOString() : sample.measuredAt,
      staleAfterMs: 60000, dataSource: sample.sample ? "SAMPLE" : "SERVER" };
    if (isFreshFrame(temperature, now)) rows.push(temperature);
  }
  if (measurement.metric !== "GENERAL") return rows;
  // A scan direction or a sensor-wide FFT is not an equipment-local dB measurement.
  const nearby = hotspots.filter((item) => !item.directionEstimate && !item.supportSensorIds && item.confidence !== "PROVISIONAL"
    && item.equipmentId === point.equipmentId
    && (!item.modelVersion || item.modelVersion === modelVersion)
    && Number.isFinite(item.db) && isFreshMeasurement(item, now)
    && observationContainsPosition(point, item.position, item.radius));
  const unique = [...new Map(nearby.map((item) => [item.id ?? JSON.stringify([item.position, item.db, item.measuredAt]), item])).values()];
  const latest = unique.sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0];
  if (latest) {
    const averageDb = 10 * Math.log10(unique.reduce((sum, item) => sum + 10 ** (item.db / 10), 0) / unique.length);
    rows.push({ ...common, metric: "ultrasound.db", value: averageDb, averageDb, aggregation: "SPATIAL_MEAN",
      sampleCount: unique.length, spectrum: latest.spectrum ?? null, waveform: latest.waveform ?? null,
      measuredAt: latest.measuredAt, staleAfterMs: latest.staleAfterMs, dataSource: latest.dataSource ?? "SERVER" });
  }
  return rows;
}

export function mergeRegionReadings(readings, derived, now) {
  if (!derived.length) return readings;
  const same = (a, b) => a.equipmentId === b.equipmentId && (a.roiId ?? a.observationPointId) === b.roiId
    && a.revision === b.revision && a.measurementId === b.measurementId && a.metric === b.metric;
  const selected = derived.filter((row) => row.metric === "TEMPERATURE"
    ? isFreshFrame(row, now) : !readings.some((item) => same(item, row) && isFreshMeasurement(item, now)));
  const replacements = selected.map((row) => {
    if (row.dataSource === "SIMULATION") return row;
    const latest = readings.filter((item) => same(item, row))
      .sort((a, b) => Date.parse(b.measuredAt) - Date.parse(a.measuredAt))[0];
    return isHeldReading(latest) ? { ...row, serverHold: latest } : row;
  });
  return [...readings.filter((item) => !selected.some((row) => same(item, row))), ...replacements];
}
