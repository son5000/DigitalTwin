import { createId, getSensorCapabilities, SENSOR_DEVICE_CAPABILITIES } from "./equipmentDetailModel.js";

const identity = (value = {}) => ({
  serialNumber: value.serialNumber ?? "", serverSensorId: value.serverSensorId ?? null,
  serverKey: value.serverKey ?? "", dataSource: value.dataSource ?? null,
});

export function deviceCapabilities(sensor) {
  return getSensorCapabilities(sensor).filter((kind) => Object.hasOwn(SENSOR_DEVICE_CAPABILITIES, kind));
}

// Legacy bindings and multi-function devices with a shared serial use the root identity.
export function connectionFor(sensor, kind) {
  if (!sensor?.capabilityConnections) return sensor;
  return sensor.capabilityConnections[kind] ?? identity();
}

export function isSyntheticUltrasonic(connection) {
  return connection?.synthetic === true || connection?.dataSource === "SYNTHETIC"
    || /^SYNTHETIC-ULTRASONIC-/i.test(String(connection?.serialNumber ?? "").trim());
}

export function connectionRows(sensor) {
  if (!sensor.capabilityConnections) return [sensor];
  return deviceCapabilities(sensor).map((kind) => ({
    ...sensor, ...connectionFor(sensor, kind), deviceKind: kind, capabilities: [kind], capabilityConnections: undefined,
  }));
}

const invalidate = { calibration: null, calibrationConfirmed: false, calibrationConfirmationFrame: null, calibrationConfirmationModel: null };

export function connectionModeChanges(sensor, separate) {
  const [first, ...rest] = deviceCapabilities(sensor);
  const capabilityConnections = separate && rest.length
    ? Object.fromEntries([first, ...rest].map((kind) => [kind, identity(kind === first ? sensor : undefined)])) : null;
  return { ...invalidate, capabilityConnections };
}

export function connectionChanges(sensor, kind, changes) {
  if (!sensor.capabilityConnections?.[kind]) return {};
  const next = identity({ ...sensor.capabilityConnections[kind], ...changes });
  const first = deviceCapabilities(sensor)[0];
  return {
    ...invalidate, capabilityConnections: { ...sensor.capabilityConnections, [kind]: next },
    ...(kind === first && next),
    ...(kind === "VISION" && changes.frameUrl === "" && { frameUrl: "", frameMeasuredAt: null }),
    ...(changes.textureProjection && !sensor.textureProjection && { textureProjection: changes.textureProjection }),
  };
}

export function capabilityChanges(sensor, capabilities) {
  const kinds = deviceCapabilities({ capabilities });
  const changes = { capabilities, ...invalidate };
  if (kinds.includes("ULTRASONIC") && !getSensorCapabilities(sensor).includes("ULTRASONIC")) {
    changes.ultrasonicArray = { groupName: createId("US_GROUP") };
  }
  if (sensor.capabilityConnections) {
    const entries = kinds.map((kind) => [kind, identity(sensor.capabilityConnections[kind])]);
    Object.assign(changes, entries[0]?.[1] ?? identity(), {
      capabilityConnections: entries.length > 1 ? Object.fromEntries(entries) : null,
    });
  }
  const projection = sensor.textureProjection;
  if (!kinds.includes("VISION") && !kinds.includes("THERMAL")) {
    changes.textureProjection = undefined;
  } else if (!kinds.includes(projection?.kind)) {
    const kind = kinds.includes("VISION") ? "VISION" : "THERMAL";
    changes.textureProjection = { ...projection, kind, equipmentId: sensor.equipmentIds?.[0],
      ...(kind === "THERMAL" && { visionMapping: undefined, targetRegion: null }) };
  }
  return changes;
}

export function cameraPlacementChanges(sensor, equipment, imageOnly) {
  return {
    placementMode: imageOnly ? "IMAGE_ONLY" : "PLACED",
    textureProjection: {
      target: equipment.enclosure?.enabled ? "PROXY" : "ACTUAL", ...sensor.textureProjection,
      enabled: true, kind: "VISION", equipmentId: equipment.id,
      visionMapping: imageOnly ? "SURFACE" : "CAMERA",
    },
  };
}
