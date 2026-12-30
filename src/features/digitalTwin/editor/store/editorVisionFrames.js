import { createContext } from "react";
import { connectionFor, deviceCapabilities } from "../model/sensorConnections.js";
import { activeThermalSample } from "../model/thermalFrame.js";
import { activeVisionSample } from "../model/sensorImageTransform.js";

export const EditorVisionFrames = createContext({ frames: [], refresh: null });

export function editorSensorSources(sensors, projectId, serverProjectId) {
  return sensors.flatMap((sensor) => deviceCapabilities(sensor).flatMap((kind) => {
    const connection = connectionFor(sensor, kind);
    if (connection.dataSource === "DEMO" || !connection.serverSensorId) return [];
    const sensorId = connection.serverSensorId;
    const equipmentId = sensor.textureProjection?.equipmentId ?? sensor.equipmentIds?.[0];
    const synthetic = kind === "ULTRASONIC" && connection.serialNumber?.startsWith("SYNTHETIC-ULTRASONIC-") === true;
    const sample = kind === "VISION" ? activeVisionSample(sensor) : kind === "THERMAL" && activeThermalSample(sensor);
    const key = JSON.stringify([kind, sensorId, projectId, equipmentId, synthetic, serverProjectId]);
    return [{ key, bindingId: sensor.id, sensorId, equipmentId, kind, sample: Boolean(sample) }];
  }));
}
