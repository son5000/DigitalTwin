import { createContext } from "react";

export const EditorVisionFrames = createContext([]);

export function editorVisionSensors(sensors, equipmentId) {
  return equipmentId ? sensors.filter((sensor) =>
    sensor.textureProjection?.enabled && sensor.textureProjection.kind !== "THERMAL" &&
    (sensor.textureProjection.equipmentId ?? sensor.equipmentIds?.[0]) === equipmentId) : [];
}
