import { connectionFor } from "../model/sensorConnections.js";
import { getSensorMountPose } from "./equipmentEnclosure.js";
import { normalizeSensorProjection } from "./sensorImageTransform.js";
import { imageAnalysisTransform } from "./imageAnalysisContract.js";

export const observationTextureKind = (measurements = []) => measurements.some((m) => m.metric?.startsWith("vision.") || m.metric === "VIDEO")
  ? "VISION" : measurements.some((m) => m.metric === "TEMPERATURE") ? "THERMAL" : null;

export function thermalCalibrationKey(sensor, equipment) {
  const pose = getSensorMountPose(sensor, equipment) ?? sensor;
  return JSON.stringify([connectionFor(sensor, "THERMAL").serverSensorId, pose.position, pose.rotation, sensor.mountMode,
    sensor.fieldOfView, sensor.aspectRatio, sensor.near, sensor.far, normalizeSensorProjection(sensor.textureProjection)]);
}

export function thermalObservationIssue(point, equipment, sensors) {
  if (!point.measurements?.some((m) => m.metric === "TEMPERATURE")) return "";
  const binding = point.thermalBinding;
  const sensor = sensors.find((s) => s.id === binding?.sensorId && s.equipmentIds?.includes(equipment?.id));
  if (!binding || !sensor) return "열화상 텍스처 위에 영역을 지정해 카메라를 자동 연결하세요.";
  if (!hasThermalMask(binding)) {
    return "열화상 RAW 픽셀 매핑이 없습니다. RAW 정보가 포함된 영상에서 영역을 다시 지정하세요.";
  }
  const p = normalizeSensorProjection(sensor.textureProjection);
  if (!p.enabled || p.kind !== "THERMAL" || p.opacity <= 0 || (p.equipmentId ?? sensor.equipmentIds?.[0]) !== equipment?.id)
    return "연결된 열화상 텍스처를 활성화하거나 영역을 다시 지정하세요.";
  if (binding.calibrationKey !== thermalCalibrationKey(sensor, equipment)) return "열화상 카메라 보정이 변경되었습니다. 텍스처 위에 영역을 다시 지정하세요.";
  if (!binding.anchorPosition || ["x", "y", "z"].some((axis) => Math.abs(binding.anchorPosition[axis] - point.localPosition?.[axis]) > 1e-6))
    return "열화상 텍스처 위에서 영역 위치를 다시 지정하세요.";
  if (point.measurements.some((m) => m.metric === "TEMPERATURE" && m.sensorId !== binding.sensorId)) return "온도 영역과 열화상 카메라의 연결을 확인하세요.";
  return "";
}

export function hasGeneralTemperatureRule(point) {
  return point?.measurements?.some((item) => item.metric === "GENERAL"
    && item.rules?.some((rule) => rule.metric === "TEMPERATURE"));
}

export function hasThermalMask(binding) {
  const mask = binding?.rawMask;
  return Boolean(binding?.sensorId && mask?.coordinateSpace === "NATIVE_RAW_PIXEL_EDGES"
    && createNativeRawMask({ ...mask, captureCalibrationRevision: mask.calibrationRevision }, mask.polygon));
}

export function hasConfiguredThermalMask(binding) {
  return hasThermalMask(binding) && Boolean(String(binding.rawMask.settingsId ?? "").trim());
}

export function generalThermalBinding(point, controller, activeCameraId, sources = []) {
  const current = point?.thermalBinding;
  const region = point?.virtualCameraRegion;
  if (!hasGeneralTemperatureRule(point) || !region?.rect || !activeCameraId || region.cameraId !== activeCameraId
    || hasConfiguredThermalMask(current)) return current;
  const projected = controller?.equipmentId === point.equipmentId
    ? controller?.thermalBindingForRegion?.(region.rect) : null;
  if (projected) {
    if (current?.sensorId && current.sensorId !== projected.sensorId) return current;
    if (!projected.rawMask && hasThermalMask(current)) return current;
    const binding = { ...current, ...projected };
    if (!projected.rawMask) delete binding.rawMask;
    return binding;
  }
  // A displayed frame may have expired while the operator was editing.
  // Keep its single unambiguous FE binding, never infer a mask from the screen.
  const source = sources.length === 1 && sources[0];
  return !current?.sensorId && source?.sensorId && !source.sample
    ? { kind: "THERMAL", sensorId: source.sensorId } : current;
}

// A failed projection must not discard the rule or change the existing ROI identity.
export function prepareGeneralThermalMapping(point, controller, activeCameraId, sources) {
  let binding = point.thermalBinding;
  const retry = "이 가상 카메라에서 열화상 영역을 다시 지정해 주세요";
  try {
    binding = generalThermalBinding(point, controller, activeCameraId, sources);
  } catch (error) {
    return { binding, message: retry + " · " + error.message };
  }
  if (hasThermalMask(binding)) return { binding, message: hasConfiguredThermalMask(binding)
    ? "열화상 픽셀 영역 확인" : "열화상 픽셀 영역 확인 · 카메라 촬영 설정 확인 대기" };
  const frame = binding?.sensorId && controller?.equipmentId === point.equipmentId
    && point.virtualCameraRegion?.cameraId === activeCameraId
    ? controller.displayedThermalFrame?.(binding.sensorId) : null;
  const waiting = frame?.raw && !String(frame.raw.settingsId ?? "").trim();
  return { binding, message: waiting ? "카메라 촬영 설정 확인 대기" : retry };
}

export function createNativeRawMask(raw, polygon) {
  const width = raw?.resolution?.width ?? raw?.width, height = raw?.resolution?.height ?? raw?.height;
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1
    || (raw.coordinateSpace && raw.coordinateSpace !== "NATIVE_RAW_PIXEL_EDGES")
    || !String(raw.captureCalibrationRevision ?? "").trim()
    || !Array.isArray(polygon) || polygon.length < 3 || polygon.some((p) => !Array.isArray(p) || p.length !== 2
      || !p.every(Number.isFinite) || p[0] < 0 || p[0] > width || p[1] < 0 || p[1] > height)) return null;
  // Pixel edges come from the projected RAW frame, even when its capture settings ID is missing.
  return { coordinateSpace: "NATIVE_RAW_PIXEL_EDGES", width, height,
    ...(String(raw.settingsId ?? "").trim() ? { settingsId: raw.settingsId } : {}),
    calibrationRevision: raw.captureCalibrationRevision, polygon };
}

export function createThermalObservationBinding(hit, equipment, position, sourcePolygon = []) {
  const { sensor, frame } = hit;
  const resolution = frame?.temperatureGrid ?? frame?.resolution ?? sensor.resolution;
  const width = resolution?.width ?? null, height = resolution?.height ?? null;
  const raw = frame?.raw;
  const rawWidth = raw?.resolution?.width ?? raw?.width;
  const rawHeight = raw?.resolution?.height ?? raw?.height;
  const rawPolygon = sourcePolygon.length >= 3 && sourcePolygon.every((point) => Array.isArray(point) && point.length === 2
    && point.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) ? sourcePolygon : null;
  const rawMask = !frame?.sample && frame?.dataSource !== "SIMULATION" && width === rawWidth && height === rawHeight
    ? createNativeRawMask(raw, rawPolygon?.map(([x, y]) => [x * rawWidth, y * rawHeight])) : null;
  return { schemaVersion: 1, kind: "THERMAL", sensorId: sensor.id, serverSensorId: connectionFor(sensor, "THERMAL").serverSensorId ?? null,
    serialNumber: connectionFor(sensor, "THERMAL").serialNumber ?? "", calibrationKey: thermalCalibrationKey(sensor, equipment),
    anchorPosition: { x: position.x, y: position.y, z: position.z }, coordinateSpace: "EQUIPMENT_MODEL_LOCAL",
    representation: hit.representation, source: { origin: "TOP_LEFT", width, height, uv: hit.sourceUv,
      pixel: width && height ? [hit.sourceUv[0] * width, hit.sourceUv[1] * height] : null, measuredAt: frame?.measuredAt ?? null },
    ...(rawMask ? { rawMask } : {}),
    projector: { matrix: hit.projectorMatrix, matrixLayout: "COLUMN_MAJOR", vectorConvention: "COLUMN_VECTOR",
      from: "EQUIPMENT_MODEL_LOCAL", to: "CLIP", homogeneousDivide: "xyz / w; uv=xy*0.5+0.5" },
    imageTransform: imageAnalysisTransform({ ...sensor, resolution: { width, height } }),
    regionPolicy: "ROI_INTERSECT_VISIBLE_THERMAL_SURFACE", missingPixels: "EXCLUDE" };
}

export function bindObservationMeasurements(measurements = [], { imageBinding, thermalBinding } = {}) {
  return measurements.map((m) => ({ ...m, sensorId: ["GENERAL", "ultrasound.db"].includes(m.metric) ? ""
    : m.metric === "TEMPERATURE" ? thermalBinding?.sensorId ?? ""
      : m.metric?.startsWith("vision.") ? imageBinding?.sensorId ?? "" : m.sensorId ?? "" }));
}
