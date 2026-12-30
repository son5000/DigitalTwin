import { connectionFor } from "../model/sensorConnections.js";
import { getEnclosureScanSlot, getSensorMountPose } from "./equipmentEnclosure.js";
import { getSensorCapabilities } from "./equipmentDetailModel.js";
import { normalizeUltrasonicArray } from "./ultrasonicArray.js";
import { ultrasonicPlacement } from "./ultrasonicPlacement.js";
import { cameraReferenceFields } from "./sensorReference.js";
import { getEquipmentCoordinateFrame, scanSlotFrame, sensorReferencePose, validateCoordinateFrame } from "./equipmentCoordinateFrame.js";
import { normalizeSensorProjection } from "./sensorImageTransform.js";
import { imageAnalysisTransform } from "./imageAnalysisContract.js";
import { resolveImageSurface } from "./textureSurfaceMapping.js";
import { equipmentScanBindings } from "./equipmentScanBindings.js";
import { usesVisionCamera } from "./visionSurfaceBinding.js";

export const MONITORING_MODES = { MODEL: "모델", VISION: "비전", THERMAL: "열화상" };

// Display keys, ROI IDs and client-generated events are not server ACK targets.
export function serverAlarmId(alarm) {
  if (alarm?.simulated || ["SIMULATION", "DEMO", "ROI_JUDGEMENT"].includes(alarm?.dataSource)) return null;
  const id = alarm?.alarmId ?? alarm?.alarm_id;
  if (typeof id === "string") return id.trim() || null;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function mediaUrl(value, demo = false) {
  if (typeof value !== "string") return "";
  if (value.startsWith("/") && !value.startsWith("//")) {
    const backend = import.meta.env?.VITE_MONITORING_API_BASE?.trim();
    return value.startsWith("/api/") && /^https?:\/\//i.test(backend)
      ? new URL(value, backend).href : value;
  }
  if (/^https?:\/\//i.test(value)) return value;
  if (demo && /^data:image\/svg\+xml[,;]/.test(value)) return value;
  return "";
}

export function modelReference(equipment, assets = []) {
  const scans = equipmentScanBindings(equipment, assets);
  const asset = scans.at(-1);
  const identity = { equipmentId: equipment?.id, templateId: equipment?.shapeTemplateId, customAssetId: equipment?.customAssetId,
    dimensions: equipment?.dimensions, ...(equipment?.enclosure ? { enclosure: equipment.enclosure } : {}), parts: equipment?.parts,
    scans: scans.map((scan) => ({ assetId: scan.assetId, scanSlot: scan.scanSlot,
      slotFrame: scan.scanSlot ? scanSlotFrame(equipment, getEnclosureScanSlot(equipment, scan.scanSlot.index, scan.scanSlot.side, scan.scanSlot.kind)) : null,
      alignment: scan.alignmentTransform,
      sourceType: scan.sourceType, sourceKey: scan.sourceKey, assetType: scan.assetType })), assetId: asset?.assetId ?? null, alignment: asset?.alignmentTransform ?? null,
    ...(asset?.includeProxy ? { includeProxy: true } : {}), sourceType: asset?.sourceType, sourceKey: asset?.sourceKey, assetType: asset?.assetType };
  let hash = 2166136261;
  for (const char of JSON.stringify(identity)) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return { assetId: asset?.assetId ?? null, scanAssets: identity.scans, version: `geometry-${(hash >>> 0).toString(16)}` };
}

export function calibrationPayload(projectId, equipment, sensor, assets = []) {
  const vector = (value) => ["x", "y", "z"].map((axis) => Number(value?.[axis] ?? 0));
  const mounted = getSensorMountPose(sensor, equipment);
  const coordinateFrame = getEquipmentCoordinateFrame(equipment);
  const referencePose = coordinateFrame ? sensorReferencePose(sensor, equipment, mounted) : { position: mounted?.position ?? sensor.position, rotation: mounted?.rotation ?? sensor.rotation };
  const slot = sensor.scanSlotMount ? getEnclosureScanSlot(equipment, sensor.scanSlotMount.index, sensor.scanSlotMount.side, sensor.scanSlotMount.kind) : null;
  const mountingIssue = (sensor.surfaceMount || sensor.scanSlotMount) && (!mounted || mounted.adjusted) ? "부착면·서랍과 센서 위치를 다시 확인하세요." : "";
  const payload = { schemaVersion: slot ? 3 : coordinateFrame ? 2 : 1, projectId, equipmentId: equipment.id, sensorId: sensor.serverSensorId,
    ...(sensor.referenceKey && { referenceKey: sensor.referenceKey }),
    ...(getSensorCapabilities(sensor).includes("ULTRASONIC") ? { ultrasonicArray: normalizeUltrasonicArray(sensor.ultrasonicArray),
      ultrasonicPlacement: ultrasonicPlacement(sensor, equipment) } : cameraReferenceFields(sensor, equipment)),
    ...(coordinateFrame ? { coordinateFrame } : {}),
    ...(sensor.capabilityConnections && { capabilityConnections: sensor.capabilityConnections }),
    serialNumber: sensor.serialNumber, bindingId: sensor.id, capabilities: getSensorCapabilities(sensor), model: modelReference(equipment, assets),
    coordinateSystem: { unit: "m", handedness: "RIGHT", up: "+Y", rotationUnit: "rad", rotationOrder: "XYZ", sensorForward: "-Y", sensorUp: "-Z" },
    pose: { space: coordinateFrame || sensor.mountMode === "EQUIPMENT" ? "EQUIPMENT_LOCAL" : "WORLD", position: vector(referencePose.position), rotation: vector(referencePose.rotation) },
    ...(sensor.surfaceMount ? { surfaceMount: sensor.surfaceMount, mountingIssue } : {}),
    ...(sensor.scanSlotMount ? { scanSlotMount: slot ? { coordinateSpace: "SCAN_SLOT", equipmentId: equipment.id, side: slot.side, index: slot.index, ...(slot.kind ? { kind: slot.kind } : {}),
      position: vector(sensor.scanSlotMount.position), slotFrame: scanSlotFrame(equipment, slot) } : null, mountingIssue } : {}),
    ...(sensor.textureProjection ? { textureProjection: normalizeSensorProjection(sensor.textureProjection), imageTransform: imageAnalysisTransform(sensor),
      ...(normalizeSensorProjection(sensor.textureProjection).kind === "VISION" ? { imageProcessing: imageProcessingPayload(projectId, equipment, sensor, assets) } : {}) } : {}),
    equipmentTransform: { position: vector(equipment.position), rotation: vector(equipment.rotation) },
    camera: { fieldOfView: Number(sensor.fieldOfView), aspectRatio: Number(sensor.aspectRatio), near: Number(sensor.near), far: Number(sensor.far),
      intrinsics: sensor.intrinsics ?? null, calibrationId: sensor.intrinsicCalibrationId ?? null, resolution: sensor.resolution ?? null },
    method: "MANUAL", dataSource: sensor.dataSource === "DEMO" ? "DEMO" : "SERVER" };
  return payload;
}

export function imageProcessingPayload(projectId, equipment, sensor, assets = []) {
  const p = normalizeSensorProjection(sensor.textureProjection);
  const mapping = usesVisionCamera(sensor) ? { mapping: "CAMERA_PROJECT" } : {
    surfaceId: p.surfaceId, meshPath: p.meshPath, meshName: p.meshName, mapping: "OBJECT_SURFACE_PLANAR",
    surface: resolveImageSurface(equipment, p), targetRegion: p.targetRegion,
  };
  const vision = connectionFor(sensor, "VISION");
  return { schemaVersion: 4, projectId, sensorId: vision.serverSensorId ?? null, bindingId: sensor.id, serialNumber: vision.serialNumber ?? "",
    imageTransform: imageAnalysisTransform(sensor),
    target: { equipmentId: p.equipmentId ?? equipment.id, model: modelReference(equipment, assets), representation: p.target,
      ...mapping, layerOrder: p.layerOrder, enabled: p.enabled, opacity: p.opacity },
  };
}

export function validateCalibration(payload) {
  if (payload.coordinateFrame) validateCoordinateFrame(payload.coordinateFrame, payload.equipmentId);
  if (payload.mountingIssue) throw new Error(payload.mountingIssue);
  if (payload.referenceKey && !payload.referencePose && !payload.ultrasonicPlacement) throw new Error("센서의 기준 좌표를 다시 선택하세요.");
  if (payload.ultrasonicArray && !payload.ultrasonicPlacement) throw new Error("초음파 센서의 설치 공간을 다시 선택하세요.");
  if (!payload.sensorId || !payload.serialNumber || !payload.equipmentId || !payload.projectId) throw new Error("먼저 시리얼 번호로 센서를 조회하세요.");
  if ([...payload.pose.position, ...payload.pose.rotation, ...payload.equipmentTransform.position, ...payload.equipmentTransform.rotation].some((value) => !Number.isFinite(value))) throw new Error("위치와 방향을 올바르게 입력하세요.");
  const { fieldOfView, aspectRatio, near, far } = payload.camera;
  if (![fieldOfView, aspectRatio, near, far].every(Number.isFinite) || fieldOfView < 10 || fieldOfView > 160 || aspectRatio <= 0 || near <= 0 || far <= near) throw new Error("화각은 10~160도, 관측 거리는 근거리보다 크게 입력하세요.");
  return payload;
}

export function isFreshMeasurement(record, now = Date.now()) {
  const time = Date.parse(record?.measuredAt);
  return record?.quality === "GOOD" && Number.isFinite(time) && now - time >= -5000 && now - time <= Math.min(60000, Math.max(1000, record.staleAfterMs || 15000));
}

export function validateTelemetry(input, equipmentId) {
  if (input?.equipmentId !== equipmentId) throw new Error("다른 설비의 관측 응답을 받았습니다.");
  const hotspots = Array.isArray(input.hotspots) ? input.hotspots.filter((item) =>
    Array.isArray(item?.position) && item.position.length === 3 && item.position.every(Number.isFinite)) : [];
  return { ...input, textures: Array.isArray(input.textures) ? input.textures : [], hotspots,
    readings: Array.isArray(input.readings) ? input.readings : [], alarms: Array.isArray(input.alarms) ? input.alarms : [] };
}

export function downloadMonitoringJson(filename, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
