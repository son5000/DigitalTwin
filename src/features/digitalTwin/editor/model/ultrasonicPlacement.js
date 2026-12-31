import { Vector3 } from "three";
import { createId, getSensorCapabilities } from "./equipmentDetailModel.js";
import { cameraReferenceFields, referencePayload, referenceSpaces, sensorReference } from "./sensorReference.js";
import { channelAxis, CHANNEL_COUNT, normalizeUltrasonicArray, placementArray } from "./ultrasonicArray.js";
import { spaceMembership } from "./enclosureSpace.js";

// Remove floating-point rotation noise and signed zeros before JSON round-trips.
const xyz = ({ x, y, z }) => [x, y, z].map((n) => Math.abs(n) < 5e-10 ? 0 : Number(n.toFixed(9)));

// A physical cavity can have several doors. Never group microphones by door ID.
export function ultrasonicPlacement(sensor, equipment, slots = referenceSpaces(equipment), reference = sensorReference(sensor, equipment, slots)) {
  const settings = placementArray(sensor);
  const { pose, physicalKey, slot, frame } = reference;
  if (!reference.position || (equipment?.enclosure?.enabled && !reference.space.physicalKey)) return null;
  const yaw = slot ? slot.rotationY : frame.rotation[1];
  const direction = (axis) => xyz(new Vector3(...axis).applyEuler(pose.rotation).applyAxisAngle(new Vector3(0, 1, 0), -yaw));
  const group = settings.groupName.trim().normalize("NFC");
  const base = `${equipment.id}:${physicalKey}`;
  return {
    ...referencePayload(equipment, reference), physicalKey, spaceId: group ? `${base}:GROUP:${group}` : base,
    channelCount: CHANNEL_COUNT, channelAxis: direction(channelAxis(settings)), forward: direction([0, -1, 0]),
  };
}

export function ultrasonicGroupOptions(sensor, sensors, equipment, slots, placement) {
  return sensors.filter((item) => item.id !== sensor.id && item.equipmentIds?.includes(equipment.id)
    && getSensorCapabilities(item).includes("ULTRASONIC")).map((item) => {
    const other = ultrasonicPlacement(item, equipment, slots);
    const sameSpace = placement && other && placement.physicalKey === other.physicalKey;
    return { item, checked: Boolean(sameSpace && other.spaceId === placement.spaceId),
      reason: !placement || !other ? "위치 확인 필요" : sameSpace ? "" : "다른 설치 공간" };
  });
}

export function ultrasonicGroupChange(sensor, option, checked) {
  if (option.reason || option.checked === checked) return null;
  const groupName = checked ? placementArray(sensor).groupName : createId("US_GROUP");
  return { ultrasonicArray: { ...normalizeUltrasonicArray(option.item.ultrasonicArray), groupName } };
}

export function placementEquipmentById(layout) {
  return new Map([
    ...Object.values(layout.equipmentByFloorId ?? {}).flat(),
    ...Object.values(layout.roomScenes ?? {}).flatMap((room) => room.equipment ?? []),
    ...(layout.siteObjects ?? []),
  ].filter(Boolean).map((item) => [item.id, item]));
}

export function sensorHostId(sensor) {
  return sensor.surfaceMount?.equipmentId ?? sensor.scanSlotMount?.equipmentId ?? sensor.equipmentIds?.[0] ?? sensor.equipmentId;
}

export function sensorsInSpace(sensors, equipment, space) {
  if (!space.physicalKey) return [];
  const slots = referenceSpaces(equipment);
  return sensors.filter((sensor) => sensorHostId(sensor) === equipment.id
    && sensorReference(sensor, equipment, slots).space.physicalKey === space.physicalKey);
}

export function serializeSensorPlacements(layout, sensors, equipment = placementEquipmentById(layout)) {
  return sensors.map((sensor) => {
    const ultrasonic = getSensorCapabilities(sensor).includes("ULTRASONIC");
    const host = equipment.get(sensorHostId(sensor));
    const record = { ...sensor };
    const slots = host ? referenceSpaces(host) : [];
    const reference = host && sensorReference(sensor, host, slots);
    if (host?.enclosure?.enabled) record.spaceMembership = spaceMembership(host, reference.space);
    else delete record.spaceMembership;
    if (!ultrasonic) return { ...record, ...cameraReferenceFields(sensor, host) };
    return { ...record, ultrasonicArray: placementArray(sensor),
      ultrasonicPlacement: host ? ultrasonicPlacement(sensor, host, slots, reference) : null };
  });
}
