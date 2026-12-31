import { Vector3 } from "three";
import { equipmentBounds, frontLowerLeft, modelToReference, modelToScanSlot, scanSlotToModel } from "./equipmentCoordinateFrame.js";
import { getEnclosure, getSensorMountSurfaces, scanSlotPositionToModel, withClosedEnclosureDoors } from "./equipmentEnclosure.js";
import { referencePositionToSensor, sensorReference } from "./sensorReference.js";

// Leave a moving surface or an old scan slot without changing the sensor's pose.
export function freePlacement({ position, rotation }) {
  const xyz = ({ x, y, z }) => ({ x, y, z });
  return { mountMode: "EQUIPMENT", surfaceMount: null, scanSlotMount: null, position: xyz(position), rotation: xyz(rotation) };
}

// Display distances from the left, bottom and front. Only the requested axes
// change, even if the sensor currently lies outside the chosen compartment.
function placement(label, point, start, end, patch) {
  const axes = Object.keys(start);
  if (axes.some((key) => !Number.isFinite(point[key]) || !(end[key] > start[key]))) return null;
  const lengths = {}, distances = {};
  for (const key of axes) {
    lengths[key] = end[key] - start[key];
    distances[key] = point[key] - start[key];
  }
  return {
    label, lengths, distances,
    move(ratios) {
      const next = { ...point };
      for (const [key, ratio] of Object.entries(ratios)) {
        if (!axes.includes(key) || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) return null;
        next[key] = ratio === 1 ? end[key] : start[key] + lengths[key] * ratio;
      }
      return patch(next);
    },
  };
}

// Closed cabinet faces and slots are axis-aligned. Intersect the selected
// compartment with the mount in its own axes, including mirrored rear faces.
function restrictToSpace(space, start, end, project) {
  const { width, height, depth } = space.dimensions;
  const a = project(new Vector3().copy(space.origin));
  const b = project(scanSlotPositionToModel({ x: width, y: height, z: -depth }, space));
  for (const key of Object.keys(start)) {
    start[key] = Math.max(start[key], Math.min(a[key], b[key]));
    end[key] = Math.min(end[key], Math.max(a[key], b[key]));
  }
}

// Scan and reference coordinates use negative Z for increasing depth.
const flipDepth = ({ x, y, z }) => ({ x, y, z: -z });

export function sensorPlacementArea(sensor, equipment, reference = sensorReference(sensor, equipment)) {
  if (!reference.position || sensor.placementMode === "IMAGE_ONLY") return null;
  const { surface, slot } = reference.pose;
  const space = reference.slot;
  if (surface) {
    const mount = sensor.surfaceMount;
    const start = { x: 0, y: 0 }, end = { x: surface.width, y: surface.height };
    if (space) {
      const face = surface.id.includes("door-")
        ? getSensorMountSurfaces(withClosedEnclosureDoors(equipment)).find((item) => item.id === surface.id)
        : surface;
      restrictToSpace(space, start, end, (point) => {
        const delta = point.sub(face.origin);
        return { x: delta.dot(face.right), y: delta.dot(face.up) };
      });
    }
    return placement(space?.label ?? surface.label, { x: mount.u, y: mount.v }, start, end,
      ({ x, y }) => ({ surfaceMount: { ...mount, u: x, v: y } }));
  }
  if (slot) {
    // The numeric fields follow an explicitly selected reference, which can
    // face the opposite direction to the drawer the sensor stays attached to.
    const basis = sensor.referenceKey && space ? space : slot;
    const limit = basis === slot ? space : slot;
    const { width, height, depth } = basis.dimensions;
    const start = { x: 0, y: 0, z: 0 }, end = { x: width, y: height, z: depth };
    if (limit) restrictToSpace(limit, start, end, (point) => flipDepth(modelToScanSlot(point, basis)));
    const current = basis === slot ? sensor.scanSlotMount.position : reference.position;
    return placement(space?.label ?? slot.label ?? "서랍 내부", flipDepth(current), start, end, (point) => {
      const position = scanSlotToModel(flipDepth(point), basis);
      const local = basis === slot ? flipDepth(point) : modelToScanSlot(position, slot);
      return { scanSlotMount: { ...sensor.scanSlotMount, position: local }, position };
    });
  }

  const patch = (point) => ({ position: referencePositionToSensor(flipDepth(point), reference, sensor, equipment) });
  if (space) {
    const { width, height, depth } = space.dimensions;
    return placement(space.label, flipDepth(reference.position), { x: 0, y: 0, z: 0 }, { x: width, y: height, z: depth }, patch);
  }
  // A custom datum can be away from the lower-left corner and facing a different side.
  const bounds = equipmentBounds(equipment.enclosure?.enabled ? { dimensions: getEnclosure(equipment) } : equipment);
  const corner = frontLowerLeft(bounds, reference.frame.rotation[1]);
  const opposite = { x: -corner.x, y: bounds.max[1], z: -corner.z };
  return placement("설비 전체", flipDepth(reference.position), flipDepth(modelToReference(corner, reference.frame)),
    flipDepth(modelToReference(opposite, reference.frame)), patch);
}
