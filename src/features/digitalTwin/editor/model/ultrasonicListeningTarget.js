import { getSensorCapabilities } from "./equipmentDetailModel.js";
import { connectionFor, isSyntheticUltrasonic } from "./sensorConnections.js";
import { referenceSpaces } from "./sensorReference.js";
import { enclosureSpace } from "./enclosureSpace.js";
import { sensorHostId, ultrasonicPlacement } from "./ultrasonicPlacement.js";

// For an ROI, use the entire shape. Its center alone can be in a different
// compartment from some corners, even when the microphone is online.
export function ultrasonicSensorsAtPosition(sensors = [], equipment, equipmentId, target) {
  const slots = referenceSpaces(equipment);
  const cabinet = equipment?.enclosure?.enabled;
  const space = enclosureSpace(equipment, target, slots);
  if (cabinet && (!space.physicalKey || equipment.id !== equipmentId)) return [];

  return sensors.flatMap((sensor) => {
    if (!getSensorCapabilities(sensor).includes("ULTRASONIC")
      || (cabinet ? sensorHostId(sensor) !== equipmentId
        : !(sensor.equipmentIds?.includes(equipmentId) || sensor.equipmentId === equipmentId))) return [];
    const placement = ultrasonicPlacement(sensor, equipment, slots);
    if (!placement || (cabinet && placement.physicalKey !== space.physicalKey)) return [];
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
