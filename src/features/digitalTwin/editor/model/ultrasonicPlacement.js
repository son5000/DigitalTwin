import { Vector3 } from "three";
import { createId, getSensorCapabilities } from "./equipmentDetailModel.js";
import { cameraReferenceFields, referencePayload, referenceSpaces, sensorReference } from "./sensorReference.js";
import { channelAxis, CHANNEL_COUNT, normalizeUltrasonicArray } from "./ultrasonicArray.js";

// Remove floating-point rotation noise and signed zeros before JSON round-trips.
const xyz = ({ x, y, z }) => [x, y, z].map((n) => Math.abs(n) < 5e-10 ? 0 : Number(n.toFixed(9)));

// A physical cavity can have several doors. Never group microphones by door ID.
export function ultrasonicPlacement(sensor, equipment, slots = referenceSpaces(equipment)) {
  const settings = normalizeUltrasonicArray(sensor.ultrasonicArray);
  const reference = sensorReference(sensor, equipment, slots);
  const { pose, physicalKey, slot, frame } = reference;
  if (!reference.position || (physicalKey !== "EQUIPMENT" && !slots.some((entry) => (entry.physicalKey ?? entry.id) === physicalKey))) return null;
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
  const groupName = checked ? normalizeUltrasonicArray(sensor.ultrasonicArray).groupName : createId("US_GROUP");
  return { ultrasonicArray: { ...normalizeUltrasonicArray(option.item.ultrasonicArray), groupName } };
}

export function serializeSensorPlacements(layout, sensors) {
  if (!sensors.length) return sensors;
  const equipment = new Map([
    ...Object.values(layout.equipmentByFloorId ?? {}).flat(),
    ...Object.values(layout.roomScenes ?? {}).flatMap((room) => room.equipment ?? []),
    ...(layout.siteObjects ?? []),
  ].filter(Boolean).map((item) => [item.id, item]));
  return sensors.map((sensor) => {
    const ultrasonic = getSensorCapabilities(sensor).includes("ULTRASONIC");
    const host = equipment.get(sensor.surfaceMount?.equipmentId ?? sensor.scanSlotMount?.equipmentId ?? sensor.equipmentIds?.[0] ?? sensor.equipmentId);
    if (!ultrasonic) return { ...sensor, ...cameraReferenceFields(sensor, host) };
    return { ...sensor, ultrasonicArray: normalizeUltrasonicArray(sensor.ultrasonicArray),
      ultrasonicPlacement: host ? ultrasonicPlacement(sensor, host) : null };
  });
}
