import { Box3, Vector3 } from "three";
import { equipmentBounds, modelToReference, resultPositionToModel, sensorEquipmentFrame } from "./equipmentCoordinateFrame.js";
import { isFreshMeasurement } from "./monitoringContract.js";
import { connectionFor, deviceCapabilities, isSyntheticUltrasonic } from "./sensorConnections.js";
import { referenceSpaces } from "./sensorReference.js";
import { ultrasonicPlacement } from "./ultrasonicPlacement.js";

const UP = new Vector3(0, 1, 0);
const SYNC_MS = 1000;
const MARGIN = .003; // Leave room for the renderer's 2 mm surface offset.

function spaceBounds(equipment, spaces, key) {
  const slot = spaces.find((item) => (item.physicalKey ?? item.id) === key);
  if (slot) {
    const { width, height, depth } = slot.dimensions;
    const origin = new Vector3().copy(slot.origin);
    const diagonal = new Vector3(width, height, -depth).applyAxisAngle(UP, slot.rotationY);
    return new Box3().setFromPoints([origin, diagonal.add(origin)]).expandByScalar(-MARGIN);
  }
  // An unassigned sensor must never span several cabinet compartments.
  if (spaces.length || key !== "EQUIPMENT" || !equipment.dimensions) return null;
  const { min, max } = equipmentBounds(equipment);
  return new Box3(new Vector3(...min), new Vector3(...max)).expandByScalar(-MARGIN);
}

// A single array supplies no range. Use the midpoint of the part of its
// bearing ray inside the cavity, leaving the unmeasured axis unchanged.
function rayMidpoint(origin, direction, bounds) {
  let near = 0, far = Infinity;
  for (const axis of ["x", "y", "z"]) {
    const delta = direction[axis];
    const lo = bounds.min[axis] - origin[axis], hi = bounds.max[axis] - origin[axis];
    if (Math.abs(delta) < 1e-8) {
      if (lo > 0 || hi < 0) return null;
      continue;
    }
    near = Math.max(near, Math.min(lo / delta, hi / delta));
    far = Math.min(far, Math.max(lo / delta, hi / delta));
  }
  return far > near ? origin.clone().addScaledVector(direction, (near + far) / 2) : null;
}

// Each signed, projected angle constrains one plane through its own sensor.
// Project the cavity center onto the planes together, retaining the bounds.
function combine(rays, bounds) {
  if (rays.length < 2) return null;
  const point = bounds.getCenter(new Vector3());
  const offset = new Vector3(), step = new Vector3();
  for (let pass = 0; pass < 32; pass++) {
    step.set(0, 0, 0);
    for (const { origin, normal } of rays) {
      step.addScaledVector(normal, offset.subVectors(origin, point).dot(normal));
    }
    point.addScaledVector(step, 1 / rays.length).clamp(bounds.min, bounds.max);
    if (step.lengthSq() < 1e-12) break;
  }
  // Disagreeing directions or a solution behind a sensor are not a common source.
  for (const { origin, forward, normal } of rays) {
    offset.subVectors(point, origin);
    if (offset.dot(forward) <= 0 || Math.abs(offset.dot(normal)) > .01) return null;
  }
  return point;
}

function bearing(equipment, placement, sample, bounds) {
  const yaw = placement.slotFrame?.rotationY ?? placement.coordinateFrame.rotation[1];
  const axis = new Vector3(...placement.channelAxis).applyAxisAngle(UP, yaw).normalize();
  const forward = new Vector3(...placement.forward).applyAxisAngle(UP, yaw).normalize();
  const angle = sample.bearingDeg * Math.PI / 180;
  const normal = axis.clone().multiplyScalar(Math.cos(angle)).addScaledVector(forward, -Math.sin(angle));
  const direction = forward.clone().multiplyScalar(Math.cos(angle)).addScaledVector(axis, Math.sin(angle));
  const origin = new Vector3(...resultPositionToModel(placement, equipment));
  const midpoint = rayMidpoint(origin, direction, bounds);
  return midpoint && { origin, forward, normal, midpoint, sample, side: placement.physicalKey };
}

function estimate(point, rays, bounds, equipment, modelVersion) {
  const frame = sensorEquipmentFrame(equipment);
  const position = Object.values(modelToReference(point, frame));
  const rear = rays[0].side.startsWith("INTERIOR:REAR:");
  const normal = new Vector3(0, 0, rear ? -1 : 1).applyAxisAngle(UP, -frame.rotation[1]).toArray();
  const radiusLimit = Math.min(point.x - bounds.min.x, bounds.max.x - point.x,
    point.y - bounds.min.y, bounds.max.y - point.y);
  if (!(radiusLimit > 0)) return [];
  const { sample } = rays[0];
  const record = { equipmentId: equipment.id, modelVersion, sensorId: sample.sensorId,
    coordinateSpace: "EQUIPMENT_LOCAL", coordinateFrame: frame, position, normal,
    measuredAt: sample.measuredAt, quality: "GOOD", staleAfterMs: sample.staleAfterMs,
    directionEstimate: true, oneSided: equipment.enclosure?.bodyLayout === "BACK_TO_BACK",
    radiusLimit, contributingSensorIds: rays.map((ray) => ray.sample.sensorId) };
  return ["ACTUAL", "PROXY"].map((representation) => ({ ...record, representation }));
}

// Display only. Never feed estimated positions to ROI judgements, alarms or audio.
export function viewerUltrasonicHotspots(snapshot, equipment, sensors, modelVersion, now) {
  if (!equipment) return [];
  const measured = (snapshot?.hotspots ?? []).filter((item) => item.equipmentId === equipment.id
    && item.modelVersion === modelVersion && isFreshMeasurement(item, now));
  const sources = (snapshot?.audioSources ?? []).filter((source) => source.equipmentId === equipment.id
    && !source.synthetic && source.status !== "OFFLINE" && source.directions?.length);
  if (!sources.length) return measured;
  const spaces = referenceSpaces(equipment), groups = new Map();
  for (const source of sources) {
    const sensor = sensors.find((item) => item.equipmentIds?.includes(equipment.id) && deviceCapabilities(item).includes("ULTRASONIC")
      && String(connectionFor(item, "ULTRASONIC").serverSensorId) === source.sensorId);
    if (!sensor || isSyntheticUltrasonic(connectionFor(sensor, "ULTRASONIC"))) continue;
    const placement = ultrasonicPlacement(sensor, equipment, spaces);
    if (!placement) continue;
    const bounds = spaceBounds(equipment, spaces, placement.physicalKey);
    if (!bounds || bounds.isEmpty()) continue;
    for (const sample of source.directions) {
      if (!isFreshMeasurement(sample, now)) continue;
      const ray = bearing(equipment, placement, sample, bounds);
      if (!ray) continue;
      if (!groups.has(placement.spaceId)) groups.set(placement.spaceId, { bounds, rays: [] });
      groups.get(placement.spaceId).rays.push(ray);
    }
  }
  const result = [...measured];
  for (const { bounds, rays } of groups.values()) {
    rays.sort((a, b) => Date.parse(b.sample.measuredAt) - Date.parse(a.sample.measuredAt));
    const latest = Date.parse(rays[0].sample.measuredAt);
    const synced = rays.filter(({ sample }) => latest - Date.parse(sample.measuredAt) <= SYNC_MS);
    // Multiple bearings from one array have no cross-array source association.
    // Keep them separate instead of inventing pairings or averaging the angles.
    const unambiguous = new Set(synced.map((ray) => ray.sample.sensorId)).size === synced.length;
    const common = unambiguous && combine(synced, bounds);
    const combined = common ? estimate(common, synced, bounds, equipment, modelVersion) : [];
    const estimates = combined.length ? combined : synced.flatMap((ray) =>
      estimate(ray.midpoint, [ray], bounds, equipment, modelVersion));
    for (const item of estimates) {
      if (!measured.some((m) => m.representation === item.representation
        && (m.sensorId == null || item.contributingSensorIds.includes(String(m.sensorId))))) result.push(item);
    }
  }
  return result;
}
