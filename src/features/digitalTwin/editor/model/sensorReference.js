import { Euler, Vector3 } from "three";
import { getSensorCapabilities } from "./equipmentDetailModel.js";
import { enclosureDoorOverride, withDoorOverrides } from "./equipmentEnclosure.js";
import { enclosureSpace, exteriorSpace, interiorSpace, unknownSpace } from "./enclosureSpace.js";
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

export function mountReferenceLabel(slot, index) {
  if (!slot) return "설비기준 좌표";
  if (!slot.physicalKey) return `공간 ${index + 1}`;
  return `공간 ${slot.index + 1} · ${slot.side === "REAR" ? "뒷면" : "앞면"} 기준`;
}

export function referenceSpaceForModelPosition(equipment, position) {
  const { slot, physicalKey } = enclosureSpace(equipment, position);
  return slot ? { ...slot, physicalKey } : null;
}

function installationSpace(sensor, equipment, pose, slots, requested) {
  if (!equipment?.enclosure?.enabled || sensor.placementMode === "IMAGE_ONLY") return unknownSpace;
  if (requested === "EQUIPMENT") return { kind: "EQUIPMENT", physicalKey: "EQUIPMENT" };
  const surface = sensor.surfaceMount?.surfaceId ?? "";
  if (requested === "AUTO" && (surface.endsWith("-outside") || surface.startsWith("body-"))) return exteriorSpace;
  const door = /^(rear-)?door-\d+-inside$/.test(surface);
  // An open door changes the sensor pose, not the compartment it monitors.
  const position = door ? localPose(sensor, withDoorOverrides(equipment,
    enclosureDoorOverride(equipment, equipment, null, false, "ALL"))).position : pose.position;
  const mountSide = sensor.scanSlotMount?.side;
  const side = ["FRONT", "REAR"].includes(mountSide) ? mountSide
    : surface.startsWith("rear-door-") ? "REAR" : surface.startsWith("door-") ? "FRONT" : position.z < 0 ? "REAR" : "FRONT";
  const preferredSide = slots[0]?.physicalKey ? side : undefined;
  if (requested !== "AUTO") {
    const slot = slots.find((entry) => (entry.physicalKey ?? entry.id) === requested
      && (!preferredSide || entry.side === preferredSide));
    return slot ? interiorSpace(slot) : unknownSpace;
  }
  return enclosureSpace(equipment, position, slots, preferredSide);
}

// Explicit placement uses the chosen compartment without moving the sensor.
// Keep automatic detection for older layouts and their original scan slots.
export function sensorReference(sensor, equipment, slots = referenceSpaces(equipment)) {
  const pose = localPose(sensor, equipment);
  const ultrasonic = getSensorCapabilities(sensor).includes("ULTRASONIC");
  const assigned = sensor.referenceKey && !sensor.scanSlotMount;
  const selected = assigned && slots.find((item) => item.id === sensor.referenceKey);
  const equipmentMount = assigned && sensor.referenceKey === "EQUIPMENT" &&
    (sensor.surfaceMount || sensor.ultrasonicArray?.spaceKey === "EQUIPMENT");
  const space = selected ? interiorSpace(selected)
    : equipmentMount && slots.length ? exteriorSpace
    : installationSpace(sensor, equipment, pose, slots, ultrasonic ? sensor.ultrasonicArray?.spaceKey || "AUTO" : "AUTO");
  const physicalKey = ultrasonic ? space.physicalKey ?? "EQUIPMENT" : "EQUIPMENT";
  const defaultKey = (ultrasonic || space.slot?.physicalKey) && space.slot ? space.slot.id : "EQUIPMENT";
  const key = sensor.referenceKey || defaultKey;
  const slot = selected || slots.find((item) => item.id === key);
  const frame = slot ? scanSlotFrame(equipment, slot) : sensorEquipmentFrame(equipment);
  const valid = (key === "EQUIPMENT" || Boolean(slot)) &&
    (!(sensor.surfaceMount || sensor.scanSlotMount) || ((pose.surface || pose.slot) && !pose.adjusted)) &&
    [...pose.position, pose.rotation.x, pose.rotation.y, pose.rotation.z].every(Number.isFinite);
  const position = valid ? (slot ? modelToScanSlot(pose.position, slot) : modelToReference(pose.position, frame)) : null;
  return { key, defaultKey, physicalKey, slot, frame, pose, position, space: valid ? space : unknownSpace };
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
