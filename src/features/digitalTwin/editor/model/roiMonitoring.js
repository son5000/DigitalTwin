import { ULTRASOUND, ultrasoundLevel, ultrasoundUnit } from "./ultrasonicLevels.js";
import { getEquipmentCoordinateFrame, mapSurfaceCoordinates, modelToScanSlot, scanSlotForModelPosition, scanSlotFrame, validateCoordinateFrame } from "./equipmentCoordinateFrame.js";
import { observationPlane, planeFields } from "./observationGeometry.js";
import { enclosureSpace, spaceMembership } from "./enclosureSpace.js";

const usesUltrasound = (roi) => roi.measurements?.some((item) => item.metric === "GENERAL" || item.metric === ULTRASOUND);

function roiSlotReference(roi, equipment, space) {
  const { surface } = roi;
  if (!equipment || roi.imageBinding || !surface?.center) return {};
  const interior = usesUltrasound(roi);
  // Door cells and physical partitions can differ. Use the same cavity as the array.
  const slot = interior ? (space ?? enclosureSpace(equipment, roi)).slot : scanSlotForModelPosition(equipment, surface.center);
  if (!slot) return {};
  const local = (point) => Object.values(modelToScanSlot(point, slot));
  const center = local(surface.center);
  const vertices = surface.vertices?.map(local);
  const { width, height, depth } = slot.dimensions;
  if (!interior && vertices?.some(([x, y, z]) => x < -.002 || x > width + .002
    || y < -.002 || y > height + .002 || z > .002 || z < -depth - .002)) return {};
  return { ...(interior ? { physicalKey: slot.physicalKey ?? slot.id } : {}),
    scanSlot: { ...(slot.kind ? { kind: slot.kind } : {}), side: slot.side, index: slot.index }, slotFrame: scanSlotFrame(equipment, slot),
    slotSurface: { ...surface, coordinateSpace: "SCAN_SLOT",
      center, ...(vertices ? { vertices } : {}) } };
}

export function observationPointWithSlot(point, equipment, sensorBindings = []) {
  // Derived fields must be rebuilt after moving a region or changing partitions.
  const record = { ...point };
  if (record.scanSlot?.kind === "INTERIOR") {
    delete record.physicalKey;
    delete record.scanSlot;
    delete record.slotFrame;
    delete record.slotSurface;
  }
  if (!equipment?.enclosure?.enabled) {
    delete record.spaceMembership;
    return record;
  }
  const space = enclosureSpace(equipment, point);
  // Keep placement membership separate from the cameras directly bound to a texture.
  const sensorBindingIds = sensorBindings.filter(({ spaceMembership: member }) => space.physicalKey
    && member?.equipmentId === equipment.id && member.physicalKey === space.physicalKey).map((sensor) => sensor.id);
  record.spaceMembership = { ...spaceMembership(equipment, space), sensorBindingIds };
  if (!space.slot || !point.localPosition || point.imageBinding || !usesUltrasound(point)) return record;
  return { ...record, ...roiSlotReference(observationPointToRoi(point), equipment, space) };
}

export function roiToReferencePayload(roi, equipment) {
  const coordinateFrame = getEquipmentCoordinateFrame(equipment);
  const slotReference = roiSlotReference(roi, equipment);
  if (!coordinateFrame) return { ...roi, ...slotReference };
  validateCoordinateFrame(coordinateFrame, roi.equipmentId);
  const { observationPoint: _point, ...record } = roi;
  void _point;
  return { ...record, schemaVersion: 2, coordinateFrame, surface: mapSurfaceCoordinates(roi.surface, coordinateFrame), ...slotReference };
}

export function roiFromReferencePayload(roi) {
  if (!roi?.coordinateFrame) return roi;
  validateCoordinateFrame(roi.coordinateFrame, roi.equipmentId);
  const { coordinateFrame, schemaVersion: _version, ...record } = roi;
  void _version;
  return { ...record, surface: mapSurfaceCoordinates(roi.surface, coordinateFrame, false) };
}

export const ROI_METRICS = Object.freeze([
  { id: "temperature.max", label: "최고 온도", unit: "℃" },
  { id: "temperature.min", label: "최저 온도", unit: "℃" },
  { id: "temperature.avg", label: "평균 온도", unit: "℃" },
  { id: "ultrasound.db", label: "초음파", unit: "dB" },
  { id: "vision.changePercent", label: "영상 변화율", unit: "%" },
  // Detection is configured per ROI, independently of device appearance/capabilities.
  { id: "vision.gaugeValue", label: "게이지 감지", unit: "" },
  { id: "vision.switchState", label: "스위치 상태 감지", unit: "" },
]);

export const ROI_STATUSES = Object.freeze({
  NORMAL: { label: "정상", color: "#438b7c" },
  WARNING: { label: "주의", color: "#bd7418" },
  DANGER: { label: "위험", color: "#d64747" },
  NO_DATA: { label: "데이터 없음", color: "#82909e" },
  IDLE: { label: "조회 전용", color: "#82909e" },
});

export function createSurfaceRoi(equipmentId, surface) {
  return { id: `ROI_${crypto.randomUUID()}`, equipmentId, name: "새 관심 영역", surface,
    ...(surface.type === "SPHERE" ? { opacity: .25, measurements: ROI_METRICS.slice(0, 2).map((metric) => ({ id: crypto.randomUUID(), name: metric.label, metric: metric.id, unit: metric.unit, sensorId: "", visible: true, rules: [] })) } : {}),
    displayMetrics: ["temperature.max", "temperature.min"], rules: [], monitoringEnabled: false, revision: 0 };
}

export const isSphereRoi = (roi) => roi?.surface?.type === "SPHERE";
export const isObservationRoi = (roi) => ["SPHERE", "PLANE"].includes(roi?.surface?.type);
export const clampRoiRadius = (radius) => Math.max(.01, Math.min(100, Math.round(radius * 1000) / 1000));

// The editor and viewer use the same equipment-local sphere and measurement IDs.
export function observationPointToRoi(point) {
  return {
    id: point.id, equipmentId: point.equipmentId, name: point.name, revision: point.revision ?? 0,
    surface: { ...(point.geometryType === "PLANE" ? observationPlane(point) : { type: "SPHERE", center: [point.localPosition.x, point.localPosition.y, point.localPosition.z], radius: point.radius ?? .15 }),
      coordinateSpace: "EQUIPMENT_LOCAL", representation: point.representation ?? "BOTH",
      ...(point.model ? { model: point.model } : {}) },
    opacity: point.opacity ?? .25, measurements: point.measurements ?? [], observationPoint: point,
    ...(point.virtualCameraRegion ? { virtualCameraRegion: point.virtualCameraRegion } : {}),
    ...(point.imageBinding ? { imageBinding:point.imageBinding, imageAnalysis:point.imageAnalysis } : {}),
    ...(point.thermalBinding ? { thermalBinding: point.thermalBinding } : {}),
    displayMetrics: [], rules: [], monitoringEnabled: false,
  };
}

export function roiToObservationPoint(roi) {
  const [x, y, z] = roi.surface.center;
  return { ...roi.observationPoint, id: roi.id, equipmentId: roi.equipmentId, name: roi.name, revision: roi.revision,
    ...(roi.virtualCameraRegion ? { virtualCameraRegion: roi.virtualCameraRegion } : {}),
    ...(roi.imageBinding ? { imageBinding:roi.imageBinding, imageAnalysis:roi.imageAnalysis } : {}),
    ...(roi.thermalBinding ? { thermalBinding: roi.thermalBinding } : {}),
    geometryType: roi.surface.type === "PLANE" ? "PLANE" : "SPHERE", localPosition: { x, y, z }, radius: roi.surface.radius, opacity: roi.opacity ?? .25,
    ...(roi.surface.type === "PLANE" ? planeFields(roi.surface) : {}),
    representation: roi.surface.representation, ...(roi.surface.model ? { model: roi.surface.model } : {}), measurements: roi.measurements ?? [],
    sensorIds: [...new Set((roi.measurements ?? []).map((item) => item.sensorId).filter(Boolean))] };
}

export function roiAudioSelection(roi, equipment) {
  const payload = roiToReferencePayload(roi, equipment);
  return { type: "ROI", roiId: roi.id, revision: roi.revision, coordinateSpace: "EQUIPMENT_LOCAL",
    ...(payload.coordinateFrame ? { coordinateFrame: payload.coordinateFrame, schemaVersion: 2 } : {}),
    ...(payload.scanSlot ? { scanSlot: payload.scanSlot, slotFrame: payload.slotFrame, slotSurface: payload.slotSurface } : {}),
    representation: roi.surface.representation, surface: payload.surface };
}

function validPlane(surface, imageBinding, virtualCameraRegion) {
  if (!Array.isArray(surface.vertices) || surface.vertices.length !== 4 || surface.vertices.some((v) => !Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite))) return false;
  if (imageBinding) {
    const r = imageBinding.sourceRect;
    return Boolean(imageBinding.sensorId && r && [r.x,r.y,r.width,r.height].every(Number.isFinite)
      && r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 && r.x+r.width <= 1+1e-7 && r.y+r.height <= 1+1e-7
      && JSON.stringify(surface.outline) === "[0,1,2,3]" && JSON.stringify(surface.triangles) === "[0,1,2,0,2,3]");
  }
  if (virtualCameraRegion?.cameraId) {
    const rect = virtualCameraRegion.rect;
    const corners = virtualCameraRegion.vertices;
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
      || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0
      || rect.x + rect.width > 1 + 1e-7 || rect.y + rect.height > 1 + 1e-7
      || !Array.isArray(corners) || corners.length !== 4
      || !corners.every((corner, index) => Array.isArray(corner) && corner.length === 3
        && corner.every((value, axis) => Number.isFinite(value) && Math.abs(value - surface.vertices[index][axis]) < 1e-5))) return false;
    const edgeX = surface.vertices[1].map((value, axis) => value - surface.vertices[0][axis]);
    const edgeY = surface.vertices[3].map((value, axis) => value - surface.vertices[0][axis]);
    const cross = [edgeX[1] * edgeY[2] - edgeX[2] * edgeY[1], edgeX[2] * edgeY[0] - edgeX[0] * edgeY[2], edgeX[0] * edgeY[1] - edgeX[1] * edgeY[0]];
    return cross.some((value) => Math.abs(value) > 1e-10)
      && JSON.stringify(surface.outline) === "[0,1,2,3]" && JSON.stringify(surface.triangles) === "[0,1,2,0,2,3]";
  }
  const fields = planeFields(surface);
  if (![fields.planeWidth, fields.planeHeight].every((n) => Number.isFinite(n) && n >= .01 && n <= 100)) return false;
  const expected = observationPlane({ ...fields, localPosition: { x: surface.center[0], y: surface.center[1], z: surface.center[2] } });
  return surface.vertices.every((vertex, i) => vertex.every((v, axis) => Math.abs(v - expected.vertices[i][axis]) < 1e-5))
    && JSON.stringify(surface.outline) === "[0,1,2,3]" && JSON.stringify(surface.triangles) === "[0,1,2,0,2,3]";
}

export function validateRoi(roi) {
  if (!roi?.id || !roi.equipmentId || !roi.name?.trim()) throw new Error("관심 영역 이름과 대상 설비를 확인하세요.");
  if (!Number.isInteger(roi.revision) || roi.revision < 0) throw new Error("관심 영역 변경 버전을 확인하세요.");
  const surface = roi.surface;
  if (isObservationRoi(roi)) {
    if (surface.coordinateSpace !== "EQUIPMENT_LOCAL" || !["ACTUAL", "PROXY", "BOTH"].includes(surface.representation)
      || !Array.isArray(surface.center) || surface.center.length !== 3 || !surface.center.every(Number.isFinite)
      || (isSphereRoi(roi) && (!Number.isFinite(surface.radius) || surface.radius < .01 || surface.radius > 100))
      || (surface.type === "PLANE" && !validPlane(surface, roi.imageBinding, roi.virtualCameraRegion ?? roi.observationPoint?.virtualCameraRegion))
      || !Array.isArray(roi.measurements) || roi.measurements.some((item) => !item.id || !item.metric || !Array.isArray(item.rules)
        || item.rules.some((rule) => !["gt", "gte", "lt", "lte"].includes(rule.operator) || !Number.isFinite(rule.threshold) || !["WARNING", "DANGER"].includes(rule.severity)))) {
      throw new Error("관심 영역의 위치, 크기와 측정 항목을 확인하세요.");
    }
    return { ...roi, name: roi.name.trim() };
  }
  if (surface?.coordinateSpace !== "EQUIPMENT_LOCAL" || !["PROXY", "ACTUAL"].includes(surface.representation)
    || !Array.isArray(surface.vertices) || surface.vertices.length < 4 || surface.vertices.length > 1024
    || surface.vertices.some((point) => !Array.isArray(point) || point.length !== 3 || point.some((value) => !Number.isFinite(value)))
    || !Array.isArray(surface.outline) || surface.outline.length < 4 || surface.outline.some((index) => !Number.isInteger(index) || !surface.vertices[index])
    || !Array.isArray(surface.triangles) || !surface.triangles.length || surface.triangles.length % 3
    || surface.triangles.some((index) => !Number.isInteger(index) || !surface.vertices[index])) {
    throw new Error("유효한 설비 표면 위에 관심 영역을 다시 그려주세요.");
  }
  if (surface.sampleMask !== undefined && (!Array.isArray(surface.sampleMask)
    || surface.sampleMask.length !== surface.vertices.length || surface.sampleMask.some((value) => typeof value !== "boolean")
    || surface.triangles.some((index) => !surface.sampleMask[index]) || surface.missingSurfacePolicy !== "EXCLUDE")) {
    throw new Error("관심 영역의 빈 공간 제외 정보를 확인하세요.");
  }
  const metricIds = ROI_METRICS.map((metric) => metric.id);
  if (!Array.isArray(roi.displayMetrics) || !roi.displayMetrics.length || roi.displayMetrics.some((id) => !metricIds.includes(id))) {
    throw new Error("표시할 측정값을 하나 이상 선택하세요.");
  }
  if (!Array.isArray(roi.rules) || roi.rules.some((rule) => !metricIds.includes(rule.metric)
    || !["gt", "gte", "lt"].includes(rule.operator) || !["WARNING", "DANGER"].includes(rule.severity)
    || !Number.isFinite(rule.threshold) || !Number.isFinite(rule.durationSeconds) || rule.durationSeconds < 0)) {
    throw new Error("임계치와 지속 시간을 올바르게 입력하세요.");
  }
  if (roi.monitoringEnabled && !roi.rules.length) throw new Error("감시를 사용하려면 임계치를 하나 이상 설정하세요.");
  return { ...roi, name: roi.name.trim(), displayMetrics: [...new Set(roi.displayMetrics)] };
}

// Only timestamped ROI-specific server measurements are accepted. Sensor-wide
// latestValue and editor preview values cannot stand in for a surface reading.
export function getRoiReading(roi, reading, now = Date.now(), sensors) {
  const receivedAt = Date.parse(reading?.measuredAt);
  const maxAge = Math.min(300000, Math.max(1000, Number(reading?.staleAfterMs) || 15000));
  const valid = reading?.roiId === roi.id && reading?.equipmentId === roi.equipmentId
    && reading?.revision === roi.revision && Number.isFinite(receivedAt)
    && now - receivedAt >= -5000 && now - receivedAt <= maxAge && reading?.quality === "GOOD";
  const values = Object.fromEntries(ROI_METRICS.map(({ id }) => [id, valid && Number.isFinite(reading?.values?.[id]) ? reading.values[id] : null]));
  let level;
  if (values[ULTRASOUND] != null) {
    level = ultrasoundLevel({ ...reading, value: values[ULTRASOUND],
      unit: reading.units?.[ULTRASOUND] ?? reading.unit }, ultrasoundUnit(roi), sensors);
    values[ULTRASOUND] = level.value;
  }
  const hasData = Object.values(values).some((value) => value !== null);
  const hasRuleData = (roi.rules ?? []).every((rule) => values[rule.metric] != null && !(rule.metric === ULTRASOUND && level?.calibrationRequired));
  const status = !hasData ? "NO_DATA" : !roi.monitoringEnabled ? "IDLE"
    : hasRuleData && ["NORMAL", "WARNING", "DANGER"].includes(reading?.status) ? reading.status : "NO_DATA";
  return { values, status, ...(level && { ultrasoundUnit: level.unit, calibrationRequired: level.calibrationRequired }), measuredAt: valid ? reading.measuredAt : null, alarm: valid ? reading.alarm ?? null : null };
}

export function viewerLink(projectId, equipmentId, base = window.location.href) {
  const url = new URL("/viewer", base);
  url.searchParams.set("project", projectId);
  if (equipmentId) url.searchParams.set("equipment", equipmentId);
  return url.href;
}
