import * as THREE from "three";
import { getSensorMountPose, getSensorMountSurfaces, sensorRotationTowardEquipment } from "./equipmentEnclosure.js";
import { getSensorMarkerDiameter, sensorHasImaging } from "./equipmentDetailModel.js";
import { isImageOnlyBinding } from "./visionSurfaceBinding.js";

export const SENSOR_LAYOUTS = Object.freeze({ ALIGN: "묶음 중앙·가장자리 정렬", ALIGN_X: "가로 위치 맞춤", ALIGN_Y: "세로 위치 맞춤", ROW: "가로 한 줄", COLUMN: "세로 한 줄",
  GRID: "격자", DIAGONAL_DOWN: "대각선 ↘", DIAGONAL_UP: "대각선 ↗", CIRCLE: "원형·타원형" });
export const SENSOR_SPACING = Object.freeze({ EVENLY: "가장자리까지 균등", AROUND: "센서 주변 균등", BETWEEN: "양끝 맞춤", FIXED: "간격 직접 지정" });
export const DEFAULT_SENSOR_ALIGNMENT = Object.freeze({ mode: "ROW", spacing: "EVENLY", basis: "CENTERS",
  anchorX: .5, anchorY: .5, left: .05, right: .05, top: .05, bottom: .05, gap: .1,
  columns: 3, fill: "ROWS", offset: .025, direction: "AUTO", startAngle: 90,
  angleX: 0, angleY: 0, angleZ: 0, applyPosition: true, applyRotation: true, applyOptics: false, fieldOfView: 50, near: .1, far: 10 });

function distribute(sizes, start, end, settings, anchor) {
  const n = sizes.length, total = sizes.reduce((sum, value) => sum + value, 0), free = end - start - total;
  if (free < -1e-8) throw new Error("선택한 면에 센서가 모두 들어가지 않습니다. 센서 수나 여백을 줄이세요.");
  let gap = 0, cursor = start;
  if (n === 1) cursor += free * anchor;
  else if (settings.spacing === "EVENLY") { gap = free / (n + 1); cursor += gap; }
  else if (settings.spacing === "AROUND") { gap = free / n; cursor += gap / 2; }
  else if (settings.spacing === "BETWEEN") gap = free / (n - 1);
  else {
    gap = settings.gap;
    if (gap * (n - 1) > free + 1e-8) throw new Error("지정한 간격으로 배치할 공간이 부족합니다.");
    cursor += (free - gap * (n - 1)) * anchor;
  }
  return sizes.map((size) => { const center = cursor + size / 2; cursor += size + gap; return center; });
}

export function localPose(sensor, equipment) {
  const mounted = getSensorMountPose(sensor, equipment);
  if (mounted) return mounted;
  const position = new THREE.Vector3(sensor.position?.x ?? 0, sensor.position?.y ?? 0, sensor.position?.z ?? 0);
  const rotation = new THREE.Euler(sensor.rotation?.x ?? 0, sensor.rotation?.y ?? 0, sensor.rotation?.z ?? 0);
  if (sensor.mountMode !== "WORLD") return { position, rotation };
  const hostRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(equipment.rotation?.x ?? 0, equipment.rotation?.y ?? 0, equipment.rotation?.z ?? 0)).invert();
  position.sub(new THREE.Vector3(equipment.position?.x ?? 0, equipment.position?.y ?? 0, equipment.position?.z ?? 0)).applyQuaternion(hostRotation);
  rotation.setFromQuaternion(hostRotation.multiply(new THREE.Quaternion().setFromEuler(rotation)));
  return { position, rotation };
}

// Preview and apply use the same immutable plan; existing identities and sources are untouched.
export function planSensorAlignment(equipment, sensors, surfaceId, options = {}) {
  const surface = getSensorMountSurfaces(equipment).find((face) => face.id === surfaceId);
  const settings = { ...DEFAULT_SENSOR_ALIGNMENT, ...options };
  try {
    if (settings.applyPosition && !surface) throw new Error("정렬할 기준 면을 선택하세요.");
    if (!sensors.length) throw new Error("배치할 센서를 선택하세요.");
    if (sensors.some((sensor) => isImageOnlyBinding(sensor) || !sensor.equipmentIds?.includes(equipment.id))) throw new Error("현재 설비에 배치할 수 있는 센서만 선택하세요.");
    if (!SENSOR_LAYOUTS[settings.mode] || !SENSOR_SPACING[settings.spacing]) throw new Error("정렬 방식을 확인하세요.");
    if (!["CENTERS", "EDGES"].includes(settings.basis) || !["AUTO", "NORMAL", "REVERSE", "KEEP", "ABSOLUTE"].includes(settings.direction)) throw new Error("간격 기준과 방향을 확인하세요.");
    if (![settings.angleX, settings.angleY, settings.angleZ].every(Number.isFinite)) throw new Error("회전각을 확인하세요.");
    if (settings.applyOptics && (![settings.fieldOfView, settings.near, settings.far].every(Number.isFinite)
      || settings.fieldOfView < 10 || settings.fieldOfView > 160 || settings.near < .01 || settings.far < .2 || settings.far <= settings.near)) throw new Error("화각은 10~160도, 끝 거리는 시작 거리보다 크게 입력하세요.");
    if (!settings.applyPosition && !settings.applyRotation && !settings.applyOptics) throw new Error("적용할 항목을 선택하세요.");
    function settingsPatch(sensor, targetMount = null) {
      const changes = {};
      if (settings.applyRotation || targetMount) {
        const mount = targetMount ?? sensor.surfaceMount;
        let rotation = { x: settings.direction === "REVERSE" ? Math.PI : 0, y: 0, z: 0 };
        const keep = !settings.applyRotation || settings.direction === "KEEP";
        if (keep) {
          if (!targetMount) rotation = { ...sensor.rotation };
          else {
            const basis = getSensorMountPose({ surfaceMount: mount, rotation: {} }, equipment).rotation;
            const q = new THREE.Quaternion().setFromEuler(basis).invert().multiply(new THREE.Quaternion().setFromEuler(localPose(sensor, equipment).rotation));
            const e = new THREE.Euler().setFromQuaternion(q); rotation = { x: e.x, y: e.y, z: e.z };
          }
        } else if (settings.direction === "AUTO") {
          rotation = sensorRotationTowardEquipment(equipment, localPose(sensor, equipment).position, mount, targetMount ? null : sensor.scanSlotMount);
          if (!mount && !sensor.scanSlotMount && sensor.mountMode === "WORLD") {
            const host = new THREE.Quaternion().setFromEuler(new THREE.Euler(equipment.rotation?.x ?? 0, equipment.rotation?.y ?? 0, equipment.rotation?.z ?? 0));
            const e = new THREE.Euler().setFromQuaternion(host.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rotation.x, rotation.y, rotation.z))));
            rotation = { x: e.x, y: e.y, z: e.z };
          }
        }
        // Match the individual XYZ fields: set/add Euler values, without a
        // quaternion round-trip that redistributes entered angles across axes.
        changes.rotation = Object.fromEntries(["x", "y", "z"].map((axis) => [axis,
          (rotation[axis] ?? 0) + (settings.applyRotation ? THREE.MathUtils.degToRad(settings[`angle${axis.toUpperCase()}`]) : 0)]));
      }
      if (settings.applyOptics && sensorHasImaging(sensor)) Object.assign(changes, { fieldOfView: settings.fieldOfView, near: settings.near, far: settings.far });
      if (Object.keys(changes).length) changes.calibrationConfirmed = false;
      return changes;
    }
    if (!settings.applyPosition) {
      const patches = sensors.map((sensor) => ({ id: sensor.id, changes: settingsPatch(sensor) })).filter(({ changes }) => Object.keys(changes).length);
      if (!patches.length) throw new Error("화각을 적용할 비전·열화상 센서를 선택하세요.");
      return { surface: null, points: [], warnings: [], error: "", patches };
    }
    if (!["left", "right", "top", "bottom", "gap", "offset"].every((key) => Number.isFinite(settings[key]) && settings[key] >= 0)
      || settings.offset > 2 || ![settings.anchorX, settings.anchorY].every((v) => [0, .5, 1].includes(v))
      || !Number.isFinite(settings.startAngle) || !Number.isInteger(settings.columns) || settings.columns < 1) throw new Error("여백·간격·설치 거리를 확인하세요.");
    const { left, right, bottom, top, anchorX, anchorY } = settings;
    const width = surface.width - left - right, height = surface.height - top - bottom;
    if (width <= 0 || height <= 0) throw new Error("여백이 기준 면보다 큽니다.");
    const diameters = sensors.map(getSensorMarkerDiameter), sizes = diameters.map((d) => settings.basis === "EDGES" ? d : 0);
    const cx = left + width * anchorX, cy = bottom + height * anchorY;
    let points;
    if (["ALIGN", "ALIGN_X", "ALIGN_Y"].includes(settings.mode)) {
      points = sensors.map((sensor) => { const delta = localPose(sensor, equipment).position.sub(surface.origin); return { u: delta.dot(surface.right), v: delta.dot(surface.up) }; });
      if (settings.mode === "ALIGN_X") points = points.map((p, i) => ({ ...p, u: left + sizes[i] / 2 + (width - sizes[i]) * anchorX }));
      else if (settings.mode === "ALIGN_Y") points = points.map((p, i) => ({ ...p, v: bottom + sizes[i] / 2 + (height - sizes[i]) * anchorY }));
      else {
      const minU = Math.min(...points.map((p, i) => p.u - sizes[i] / 2)), maxU = Math.max(...points.map((p, i) => p.u + sizes[i] / 2));
      const minV = Math.min(...points.map((p, i) => p.v - sizes[i] / 2)), maxV = Math.max(...points.map((p, i) => p.v + sizes[i] / 2));
      if (maxU - minU > width + 1e-8 || maxV - minV > height + 1e-8) throw new Error("현재 센서 묶음이 기준 면보다 큽니다. 한 줄 또는 격자 배치를 선택하세요.");
      points = points.map((p) => ({ u: p.u - minU + left + (width - maxU + minU) * anchorX, v: p.v - minV + bottom + (height - maxV + minV) * anchorY }));
      }
    } else if (settings.mode === "GRID") {
      const columns = Math.min(sensors.length, settings.columns), rows = Math.ceil(sensors.length / columns);
      const cells = sensors.map((_, i) => settings.fill === "COLUMNS" ? [Math.floor(i / rows), i % rows] : [i % columns, Math.floor(i / columns)]);
      const colSizes = Array.from({ length: columns }, (_, c) => Math.max(0, ...sizes.filter((_, i) => cells[i][0] === c)));
      const rowSizes = Array.from({ length: rows }, (_, r) => Math.max(0, ...sizes.filter((_, i) => cells[i][1] === r)));
      const xs = distribute(colSizes, left, surface.width - right, settings, anchorX);
      const ys = distribute(rowSizes, top, surface.height - bottom, settings, 1 - anchorY);
      points = cells.map(([c, r]) => ({ u: xs[c], v: surface.height - ys[r] }));
    } else if (settings.mode === "CIRCLE") {
      const radius = Math.max(...sizes) / 2, rx = width / 2 - radius, ry = height / 2 - radius;
      if (rx < 0 || ry < 0) throw new Error("선택한 면에 센서가 들어가지 않습니다.");
      points = sensors.map((_, i) => { const angle = settings.startAngle * Math.PI / 180 - i * Math.PI * 2 / sensors.length;
        return { u: left + width / 2 + (sensors.length > 1 ? rx * Math.cos(angle) : 0), v: bottom + height / 2 + (sensors.length > 1 ? ry * Math.sin(angle) : 0) }; });
    } else {
      const xs = settings.mode === "COLUMN" ? sizes.map(() => cx) : distribute(sizes, left, surface.width - right, settings, anchorX);
      const descending = ["COLUMN", "DIAGONAL_DOWN"].includes(settings.mode);
      const ys = settings.mode === "ROW" ? sizes.map(() => cy) : descending
        ? distribute(sizes, top, surface.height - bottom, settings, 1 - anchorY) : distribute(sizes, bottom, surface.height - top, settings, anchorY);
      points = sensors.map((_, i) => ({ u: xs[i], v: descending ? surface.height - ys[i] : ys[i] }));
    }
    const warnings = [];
    if (points.some((p, i) => p.u - diameters[i] / 2 < -1e-8 || p.u + diameters[i] / 2 > surface.width + 1e-8
      || p.v - diameters[i] / 2 < -1e-8 || p.v + diameters[i] / 2 > surface.height + 1e-8)) throw new Error("센서 모형이 면 밖으로 나갑니다. 여백을 늘리거나 배치를 조정하세요.");
    if (points.some((p, i) => points.some((q, j) => j > i && Math.abs(p.u - q.u) < (diameters[i] + diameters[j]) / 2 - 1e-8
      && Math.abs(p.v - q.v) < (diameters[i] + diameters[j]) / 2 - 1e-8))) warnings.push("일부 센서 모형이 겹칩니다. 간격이나 정렬 방식을 확인하세요.");
    const patches = sensors.map((sensor, i) => {
      const surfaceMount = { equipmentId: equipment.id, surfaceId, ...points[i], offset: settings.offset };
      const changes = settingsPatch(sensor, surfaceMount);
      const pose = getSensorMountPose({ surfaceMount, rotation: changes.rotation }, equipment);
      return { id: sensor.id, changes: { ...changes, mountMode: "EQUIPMENT", surfaceMount, scanSlotMount: null,
        position: { x: pose.position.x, y: pose.position.y, z: pose.position.z }, calibrationConfirmed: false } };
    });
    return { surface, points, patches, warnings, error: "" };
  } catch (error) { return { surface, points: [], patches: [], warnings: [], error: error.message }; }
}

export function sensorPlacementSnapshot(sensor) {
  return { mountMode: sensor.mountMode, surfaceMount: sensor.surfaceMount ?? null, scanSlotMount: sensor.scanSlotMount ?? null,
    position: sensor.position, rotation: sensor.rotation, fieldOfView: sensor.fieldOfView, near: sensor.near, far: sensor.far };
}
