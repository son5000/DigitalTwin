import { Euler, Vector3 } from "three";
import { getSensorCapabilities } from "./equipmentDetailModel.js";
import { enclosureDoorOverride, scanSlotModelToPosition, withDoorOverrides } from "./equipmentEnclosure.js";
import { getEquipmentCoordinateFrame, modelToReference, modelToScanSlot, referenceSpaces, referenceToModel, scanSlotFrame, scanSlotToModel, sensorEquipmentFrame } from "./equipmentCoordinateFrame.js";
import { localPose } from "./sensorAlignment.js";

export { referenceSpaces };

export function equipmentReferenceLabel(equipment) {
  const frame = getEquipmentCoordinateFrame(equipment);
  return frame ? `설비 기준좌표 v${frame.version}` : "설비 기본점";
}

export function spaceReferenceLabel(slot, index) {
  return `${slot.physicalKey ? "기준" : "공간"} ${index + 1} · ${slot.label}`;
}

function contains(slot, position, ignoreDepth = false) {
  const { x, y, z } = scanSlotModelToPosition(position, slot);
  const { width, height, depth } = slot.dimensions;
  return x >= -1e-8 && x <= width + 1e-8 && y >= -1e-8 && y <= height + 1e-8 && (ignoreDepth || (z <= 1e-8 && z >= -depth - 1e-8));
}

export function referenceSpaceForModelPosition(equipment, position) {
  if (!position || ![position.x, position.y, position.z].every(Number.isFinite)) return null;
  const match = referenceSpaces(equipment).find((slot) => contains(slot, position));
  return match ? { ...match, physicalKey: match.physicalKey ?? match.id } : null;
}

function sharedInstallation(sensor, equipment, pose, slots) {
  const surface = sensor.surfaceMount?.surfaceId ?? "";
  const door = /^(rear-)?door-\d+-(inside|outside)$/.test(surface);
  // An open door changes the sensor pose, not the compartment it monitors.
  const position = door ? localPose(sensor, withDoorOverrides(equipment,
    enclosureDoorOverride(equipment, equipment, null, false, "ALL"))).position : pose.position;
  const mountSide = sensor.scanSlotMount?.side;
  const side = ["FRONT", "REAR"].includes(mountSide) ? mountSide
    : surface.startsWith("rear-door-") || surface === "body-back" ? "REAR"
      : surface.startsWith("door-") || surface === "body-front" ? "FRONT" : position.z < 0 ? "REAR" : "FRONT";
  const space = slots.find((entry) => entry.side === side && contains(entry, position,
    door || surface === "body-back" || surface === "body-front" || Boolean(mountSide)));
  return { side, space };
}

// The physical group, measurement origin and attachment are independent.
// A reference change must never move hardware or put it into a different group.
export function sensorReference(sensor, equipment, slots = referenceSpaces(equipment)) {
  const pose = localPose(sensor, equipment);
  const ultrasonic = getSensorCapabilities(sensor).includes("ULTRASONIC");
  const space = ultrasonic ? sensor.ultrasonicArray?.spaceKey || "AUTO" : "EQUIPMENT";
  const shared = slots[0]?.physicalKey ? sharedInstallation(sensor, equipment, pose, slots) : null;
  const autoSpace = shared ? shared.space?.physicalKey : slots.find((slot) => contains(slot, pose.position))?.id;
  const physicalKey = space === "AUTO" ? autoSpace ?? "EQUIPMENT" : space;
  const defaultKey = shared && ultrasonic
    ? slots.find((entry) => entry.physicalKey === physicalKey && entry.side === shared.side)?.id ?? physicalKey
    : shared?.space?.id ?? physicalKey;
  const key = sensor.referenceKey || defaultKey;
  const slot = slots.find((item) => item.id === key);
  const frame = slot ? scanSlotFrame(equipment, slot) : sensorEquipmentFrame(equipment);
  const valid = (key === "EQUIPMENT" || Boolean(slot)) &&
    (!(sensor.surfaceMount || sensor.scanSlotMount) || ((pose.surface || pose.slot) && !pose.adjusted)) &&
    [...pose.position, pose.rotation.x, pose.rotation.y, pose.rotation.z].every(Number.isFinite);
  const position = valid ? (slot ? modelToScanSlot(pose.position, slot) : modelToReference(pose.position, frame)) : null;
  return { key, defaultKey, physicalKey, slot, frame, pose, position };
}

export function referencePositionToSensor(position, reference, sensor, equipment) {
  const local = reference.slot ? scanSlotToModel(position, reference.slot) : referenceToModel(position, reference.frame);
  if (sensor.mountMode !== "WORLD") return local;
  const r = equipment.rotation, p = equipment.position;
  const world = new Vector3(local.x, local.y, local.z).applyEuler(new Euler(r?.x ?? 0, r?.y ?? 0, r?.z ?? 0));
  return { x: world.x + (p?.x ?? 0), y: world.y + (p?.y ?? 0), z: world.z + (p?.z ?? 0) };
}

export function referencePayload(equipment, { slot, frame, position }) {
  if (!position) return null;
  return { equipmentId: equipment.id, position: [position.x, position.y, position.z].map((n) => Math.abs(n) < 5e-10 ? 0 : Number(n.toFixed(9))),
    ...(slot ? { coordinateSpace: "SCAN_SLOT", scanSlot: { kind: slot.kind, side: slot.side, index: slot.index }, slotFrame: frame }
      : { coordinateSpace: "EQUIPMENT_LOCAL", coordinateFrame: frame }) };
}

export function cameraReferenceFields(sensor, equipment) {
  if (sensor.placementMode === "IMAGE_ONLY") return {};
  if (!equipment) return sensor.referenceKey ? { referencePose: null } : {};
  if (!sensor.referenceKey && !equipment.enclosure?.rear?.doorCount) return {};
  const reference = sensorReference(sensor, equipment);
  return sensor.referenceKey || reference.slot?.physicalKey ? { referencePose: referencePayload(equipment, reference) } : {};
}
