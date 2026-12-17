// References use project placement IDs, never hardware IDs or sample file names.
export function pointSensorIds(point) {
  return new Set([
    point.imageBinding?.sensorId, point.thermalBinding?.sensorId,
    point.virtualCameraRegion?.texture?.sensorId, point.imageAnalysis?.sensorBindingId,
    point.sourceDeviceId, ...(point.sensorIds ?? []),
    ...(point.measurements ?? []).map((measurement) => measurement.sensorId),
  ].filter(Boolean));
}

export function missingPointOwner(point, sensors, cameras) {
  const cameraId = point.virtualCameraRegion?.cameraId;
  if (cameraId && !cameras.some((camera) => camera.id === cameraId)) return true;
  return [...pointSensorIds(point)].some((id) => !sensors.some((sensor) =>
    sensor.id === id && sensor.equipmentIds.includes(point.equipmentId)));
}

export function usesCapability(point, sensorId, kind) {
  const texture = point.virtualCameraRegion?.texture;
  if (texture?.sensorId === sensorId && texture.kind === kind) return true;
  if (kind === "VISION" && (point.imageBinding?.sensorId === sensorId || point.imageAnalysis?.sensorBindingId === sensorId)) return true;
  if (kind === "THERMAL" && point.thermalBinding?.sensorId === sensorId) return true;
  return point.measurements?.some((item) => item.sensorId === sensorId &&
    (kind === "VISION" ? item.metric?.startsWith("vision.") : item.metric === (kind === "THERMAL" ? "TEMPERATURE" : "ultrasound.db")));
}

export function updatedCameraRegion(point, changes) {
  if (Object.hasOwn(changes, "virtualCameraRegion")) return changes.virtualCameraRegion;
  const region = point.virtualCameraRegion;
  if (!region?.texture || !("imageBinding" in changes || "thermalBinding" in changes)) return region;
  const next = { ...point, ...changes };
  const source = region.texture.kind === "THERMAL" ? next.thermalBinding : next.imageBinding;
  // Coordinates in the old texture are no longer valid, but the view still owns this ROI.
  return source?.sensorId === region.texture.sensorId ? region : { ...region, texture: undefined };
}

// A camera is an independent view until one of its ROIs references a sensor.
// Delete down the hierarchy only. A sibling ROI never deletes its own sensor.
export function planMonitoringRemoval({ sensorBindings, observationPoints, serverBindings, virtualCameras = {} }, request) {
  const { sensorId, equipmentId, cameraId, pointId, cleanup } = request;
  const sensor = sensorId ? sensorBindings.find((item) => item.id === sensorId) : null;
  if (sensorId && !sensor) return null;
  const removedPoints = new Set();
  const removedCameras = new Map();
  const missingSensors = new Set();
  function removeCamera(host, id) {
    if (!id || !virtualCameras[host]?.some((item) => item.id === id)) return;
    if (!removedCameras.has(host)) removedCameras.set(host, new Set());
    removedCameras.get(host).add(id);
  }
  if (equipmentId && cameraId) removeCamera(equipmentId, cameraId);
  const linked = new Set(sensor?.observationPointIds);
  if (sensor) {
    for (const binding of serverBindings) {
      if (binding.sourceDeviceId === sensorId && binding.observationPointId) linked.add(binding.observationPointId);
    }
  }
  for (const point of observationPoints) {
    if (pointId && point.id === pointId) removedPoints.add(point.id);
    const dependent = sensor && (pointSensorIds(point).has(sensorId) || linked.has(point.id));
    const orphan = cleanup && point.equipmentId === equipmentId &&
      missingPointOwner(point, sensorBindings, virtualCameras[equipmentId] ?? []);
    if (dependent || orphan) {
      if (orphan) {
        for (const id of pointSensorIds(point)) {
          if (!sensorBindings.some((item) => item.id === id)) missingSensors.add(id);
        }
      }
      removedPoints.add(point.id);
      removeCamera(point.equipmentId, point.virtualCameraRegion?.cameraId);
    }
  }
  const cameras = { ...virtualCameras };
  const cameraNames = [];
  for (const [host, ids] of removedCameras) {
    cameras[host] = cameras[host].filter((camera) => {
      if (!ids.has(camera.id)) return true;
      cameraNames.push(camera.name);
      return false;
    });
  }
  const directCount = removedPoints.size;
  for (const point of observationPoints) {
    if (removedCameras.get(point.equipmentId)?.has(point.virtualCameraRegion?.cameraId)) removedPoints.add(point.id);
  }
  if (!sensor && !removedPoints.size && !cameraNames.length) return null;
  return {
    cameraNames, pointCount: removedPoints.size, siblingCount: cameraId ? 0 : removedPoints.size - directCount,
    virtualCameras: cameras,
    observationPoints: observationPoints.filter((point) => !removedPoints.has(point.id)),
    sensorBindings: sensorBindings.filter((item) => item !== sensor).map((item) =>
      item.observationPointIds?.some((id) => removedPoints.has(id))
        ? { ...item, observationPointIds: item.observationPointIds.filter((id) => !removedPoints.has(id)) } : item),
    serverBindings: serverBindings.filter((binding) => !(sensor && binding.sourceDeviceId === sensorId)
      && !(binding.equipmentId === equipmentId && missingSensors.has(binding.sourceDeviceId))
      && !removedPoints.has(binding.observationPointId)),
  };
}
