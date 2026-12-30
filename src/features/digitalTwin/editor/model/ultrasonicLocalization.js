import { Vector3 } from "three";
import { modelToScanSlot, referenceSpaces, resultPositionToModel } from "./equipmentCoordinateFrame.js";
import { connectionFor, deviceCapabilities, isSyntheticUltrasonic } from "./sensorConnections.js";
import { ultrasonicPlacement } from "./ultrasonicPlacement.js";

const positions = new Set(["POSITION_3D", "PLANE_POSITION"]);
const modes = new Set([...positions, "DIRECTION", "WITHHELD"]);
const vector = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const list = (value) => Array.isArray(value) ? value : [];
const sameVector = (a, b) => vector(a) && vector(b) && a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

function installations(equipment, sensors) {
  const slots = referenceSpaces(equipment);
  const byId = new Map();
  for (const sensor of sensors) {
    if (!sensor?.equipmentIds?.includes(equipment.id) || !deviceCapabilities(sensor).includes("ULTRASONIC")) continue;
    const connection = connectionFor(sensor, "ULTRASONIC");
    if (!connection.serverSensorId || connection.dataSource === "DEMO") continue;
    const id = String(connection.serverSensorId);
    const placement = ultrasonicPlacement(sensor, equipment, slots);
    if (!placement) continue;
    // Multiple bindings of the same physical array are not independent evidence.
    if (byId.has(id)) { byId.set(id, null); continue; }
    const space = slots.find((slot) => (slot.physicalKey ?? slot.id) === placement.physicalKey);
    byId.set(id, { id, bindingId: sensor.id, name: sensor.name || id, placement, space,
      synthetic: isSyntheticUltrasonic(connection), label: space?.physicalLabel || space?.label || equipment.name || equipment.id });
  }
  return [...byId.values()].filter(Boolean);
}

function matchesFrame(item, placement) {
  if (item.coordinateSpace !== placement.coordinateSpace) return false;
  const slot = item.coordinateSpace === "SCAN_SLOT";
  const frame = slot ? item.slotFrame : item.coordinateFrame;
  const current = slot ? placement.slotFrame : placement.coordinateFrame;
  if (!frame || !current || frame.id !== current.id || frame.version !== current.version
    || (frame.unit != null && frame.unit !== "m")
    || (frame.equipmentId != null && frame.equipmentId !== placement.equipmentId)
    || (frame.origin && !sameVector(frame.origin, current.origin))
    || (frame.rotation && !sameVector(frame.rotation, current.rotation))) return false;
  if (!slot) return true;
  return item.scanSlot?.side === placement.scanSlot.side && item.scanSlot?.index === placement.scanSlot.index
    && item.scanSlot?.kind === placement.scanSlot.kind
    && (frame.rotationY == null || Math.abs(frame.rotationY - current.rotationY) < 1e-6);
}

function matches(record, context) {
  return record?.projectRevision === context.revision && record.modelVersion === context.modelVersion
    && (record.projectId == null || record.projectId === context.projectId)
    && (record.equipmentId == null || record.equipmentId === context.equipmentId)
    && (record.quality == null || record.quality === "GOOD")
    && Date.parse(record.measuredAt) <= context.now + 5000
    && Date.parse(record.validUntil) > Math.max(context.now, Date.parse(record.measuredAt));
}

function doorReason(group, contract, reasons) {
  const door = group.doorState ?? contract.doorState;
  if (door === "OPEN" || reasons.some((reason) => /DOOR.*OPEN/.test(reason))) return "DOOR_OPEN";
  if ((door != null && door !== "CLOSED") || reasons.some((reason) => /DOOR.*(UNKNOWN|STALE|UNVERIFIED|MISSING|CHANGED)/.test(reason))) return "DOOR_UNKNOWN";
  return null;
}

function candidate(item, group, members, context) {
  if (!item || item.equipmentId !== context.equipmentId || item.spaceId !== group.spaceId
    || (item.windowId != null && group.windowId != null && item.windowId !== group.windowId)
    || item.source !== group.source || !matches(item, context) || !vector(item.position)
    || !["PROXY", "ACTUAL"].includes(item.representation) || !(Number.isFinite(item.radius) && item.radius > 0)) return [];
  const reference = members.find((member) => member.bindingId === item.referenceBindingId);
  const ids = [...new Set(list(item.supportSensorIds).map(String))];
  if (ids.length < 2 || !reference || !matchesFrame(item, reference.placement)) return [];
  const support = ids.map((id) => members.find((member) => member.id === id));
  if (support.some((member) => !member)) return [];
  // This is a position in the binding's reference frame, not a sensor-relative offset.
  const modelPosition = resultPositionToModel(item, context.equipment);
  if (reference.space) {
    const { x, y, z } = modelToScanSlot(modelPosition, reference.space);
    const { width, height, depth } = reference.space.dimensions;
    if (x < -1e-6 || x > width + 1e-6 || y < -1e-6 || y > height + 1e-6 || z > 1e-6 || z < -depth - 1e-6) return [];
  }
  return [{ ...item, modelPosition, supportNames: support.map((member) => member.name),
    expiresAt: Math.min(Date.parse(item.validUntil), Date.parse(group.validUntil)) - context.offset }];
}

function bearing(row, members, group, context, blocked, spatial = false) {
  const member = members.find((entry) => entry.id === String(row?.sensorId));
  const time = Date.parse(row?.measuredAt ?? group.measuredAt);
  if (!member || !(time <= context.now + 5000 && time < Date.parse(group.validUntil))
    || (row.windowId != null && group.windowId != null && row.windowId !== group.windowId)
    || (row.quality != null && row.quality !== "GOOD")
    || (row.validUntil != null && !(Date.parse(row.validUntil) > context.now))) return [];
  const angle = Number.isFinite(row.localAzimuthDeg) ? row.localAzimuthDeg : null;
  const { placement } = member;
  // A local azimuth alone cannot determine elevation. Only rotate an explicit unit vector.
  let direction = null;
  if (spatial && !blocked && row.directionVerified !== false && vector(row.direction) && Math.abs(Math.hypot(...row.direction) - 1) < 1e-4
    && row.coordinateSpace === placement.coordinateSpace && row.referenceBindingId === member.bindingId) {
    const yaw = placement.slotFrame?.rotationY ?? placement.coordinateFrame.rotation[1];
    direction = new Vector3(...row.direction).applyAxisAngle(new Vector3(0, 1, 0), yaw).toArray();
  }
  if (angle === null && !direction) return [];
  return [{ sensorId: member.id, name: member.name, angle, direction, measuredAt: row.measuredAt ?? group.measuredAt,
    installation: blocked ? null : resultPositionToModel(placement, context.equipment) }];
}

export function resolveUltrasonicLocalization(snapshot, equipment, sensors, modelVersion, now) {
  const empty = (message) => ({ groups: [], hotspots: [], message });
  if (!snapshot || !equipment) return empty("위치 판정 수신 대기");
  const summary = snapshot.equipment?.find?.((item) => item.equipmentId === equipment.id);
  const contract = summary?.ultrasonicLocalization ?? snapshot.ultrasonicLocalization;
  if (contract?.version !== 1) return empty("서버 위치 판정 미지원");
  const revision = snapshot.revision ?? snapshot.projectRevision;
  const offset = summary?.ultrasonicClockOffset ?? snapshot.ultrasonicClockOffset ?? 0;
  const context = { revision, projectId: snapshot.projectId, modelVersion, equipmentId: equipment.id, equipment, offset, now: now + offset };
  if (!Number.isInteger(revision) || (summary?.ultrasonicRevision != null && summary.ultrasonicRevision !== revision)
    || (snapshot.projectRevision != null && snapshot.projectRevision !== revision)
    || (snapshot.equipmentId != null && snapshot.equipmentId !== equipment.id)
    || (contract.projectId != null && contract.projectId !== context.projectId)
    || (contract.equipmentId != null && contract.equipmentId !== equipment.id)) return empty("현재 배치의 위치 판정 대기");

  const mounts = installations(equipment, sensors);
  const groups = [];
  for (const group of list(contract.groups)) {
    if (!matches(group, context) || !modes.has(group.mode) || !["SYNTHETIC", "PHYSICAL_NORMALIZED"].includes(group.source)) continue;
    const members = mounts.filter((m) => m.placement.spaceId === group.spaceId
      && (group.source === "SYNTHETIC" || !m.synthetic));
    if (!members.length) continue;
    const reasons = list(group.reasons).filter((value) => typeof value === "string");
    const door = doorReason(group, contract, reasons);
    const blocked = Boolean(door) || group.mode === "WITHHELD";
    const bearings = [
      ...list(group.unresolvedAzimuths).flatMap((row) => bearing(row, members, group, context, blocked)),
      ...list(group.directions).flatMap((row) => bearing(row, members, group, context, blocked, true)),
    ];
    const candidates = !blocked && positions.has(group.mode) ? list(snapshot.hotspots)
      .flatMap((item) => candidate(item, group, members, context)) : [];
    const groupName = group.spaceId.split(":GROUP:")[1];
    groups.push({ spaceId: group.spaceId, label: [members[0].label, groupName].filter(Boolean).join(" · "),
      bindingIds: members.map((m) => m.bindingId), sensorIds: members.map((m) => m.id), mode: door ? "WITHHELD" : group.mode,
      source: group.source, measuredAt: group.measuredAt, expiresAt: Date.parse(group.validUntil) - offset,
      reasons: [...new Set([door, ...reasons].filter(Boolean))], bearings, candidates,
      obstacleIds: list(group.blockedObstacleIds).filter((id) => typeof id === "string") });
  }
  if (!groups.length) return empty(list(contract.groups).length ? "현재 배치의 유효한 위치 판정 없음" : "측정 방향 없음");
  return { groups, hotspots: groups.flatMap((group) => group.candidates), message: "" };
}
