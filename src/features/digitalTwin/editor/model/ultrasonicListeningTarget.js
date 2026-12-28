import { getSensorCapabilities } from "./equipmentDetailModel.js";
import { connectionFor } from "./sensorConnections.js";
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
    const serverSensorId = connectionFor(sensor, "ULTRASONIC")?.serverSensorId;
    return [{ id: sensor.id, serverSensorId: serverSensorId == null || String(serverSensorId).trim() === "" ? null : String(serverSensorId),
      name: sensor.name?.trim() || "초음파 센서", position: placement.position, coordinateSpace: placement.coordinateSpace }];
  });
}

export function ultrasonicSensorIdsAtPosition(sensors = [], equipment, equipmentId, position) {
  return [...new Set(ultrasonicSensorsAtPosition(sensors, equipment, equipmentId, position)
    .map((sensor) => sensor.serverSensorId).filter(Boolean))];
}
