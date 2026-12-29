import { getSensorCapabilities } from "./equipmentDetailModel.js";
import { connectionFor, isSyntheticUltrasonic } from "./sensorConnections.js";
import { referenceSpaceForModelPosition, referenceSpaces } from "./sensorReference.js";
import { ultrasonicPlacement } from "./ultrasonicPlacement.js";

export function ultrasonicSensorsAtPosition(sensors = [], equipment, equipmentId, position) {
  const coordinates = Array.isArray(position)
    ? { x: position[0], y: position[1], z: position[2] }
    : position;
  const slots = referenceSpaces(equipment);
  const targetSpace = coordinates ? referenceSpaceForModelPosition(equipment, coordinates) : null;
  if (slots.length && !targetSpace) return [];

  return sensors.flatMap((sensor) => {
    if (!getSensorCapabilities(sensor).includes("ULTRASONIC")
      || !(sensor.equipmentIds?.includes(equipmentId) || sensor.equipmentId === equipmentId)) return [];
    const placement = ultrasonicPlacement(sensor, equipment, slots);
    if (!placement || (slots.length && placement.physicalKey !== targetSpace.physicalKey)) return [];
    const connection = connectionFor(sensor, "ULTRASONIC");
    const serverSensorId = String(connection?.serverSensorId ?? "").trim() || null;
    return [{ id: sensor.id, serverSensorId, synthetic: isSyntheticUltrasonic(connection) || connection?.dataSource === "DEMO",
      name: sensor.name?.trim() || "초음파 센서", position: placement.position, coordinateSpace: placement.coordinateSpace }];
  });
}

export function ultrasonicSensorsForEquipment(sensors = [], equipment, equipmentId) {
  const slots = referenceSpaces(equipment);
  return sensors.flatMap((sensor) => {
    if (!getSensorCapabilities(sensor).includes("ULTRASONIC")
      || !(sensor.equipmentIds?.includes(equipmentId) || sensor.equipmentId === equipmentId)) return [];
    const placement = ultrasonicPlacement(sensor, equipment, slots);
    if (!placement) return [];
    const connection = connectionFor(sensor, "ULTRASONIC");
    const serverSensorId = String(connection?.serverSensorId ?? "").trim() || null;
    return [{ id: sensor.id, serverSensorId, synthetic: isSyntheticUltrasonic(connection) || connection?.dataSource === "DEMO",
      name: sensor.name?.trim() || "초음파 센서", position: placement.position, coordinateSpace: placement.coordinateSpace }];
  });
}

// A synthetic trial is a separate input, never a microphone in a physical mix.
export function listeningSensorIds(placements) {
  return [...new Set(placements.filter((sensor) => !sensor.synthetic)
    .map((sensor) => sensor.serverSensorId).filter(Boolean))];
}

export function ultrasonicSensorIdsAtPosition(sensors = [], equipment, equipmentId, position) {
  return listeningSensorIds(ultrasonicSensorsAtPosition(sensors, equipment, equipmentId, position));
}
