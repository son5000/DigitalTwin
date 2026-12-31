import { getEnclosure, scanSlotModelToPosition } from "./equipmentEnclosure.js";
import { referenceSpaces } from "./equipmentCoordinateFrame.js";
import { observationPlane } from "./observationGeometry.js";

const EPSILON = 1e-8;
const xyz = (p) => Array.isArray(p) ? { x: p[0], y: p[1], z: p[2] } : p;
const valid = (p) => p && [p.x, p.y, p.z].every(Number.isFinite);
export const unknownSpace = { kind: "UNRESOLVED", physicalKey: null };
export const exteriorSpace = { kind: "EXTERIOR", physicalKey: "EXTERIOR" };

export function interiorSpace(slot) {
  return { kind: "INTERIOR", physicalKey: slot.physicalKey ?? slot.id, slot };
}

// All inputs are equipment-model coordinates, including the corners projected by
// the virtual camera. Never infer a compartment from the screen rectangle.
export function enclosureSpace(equipment, target, slots = referenceSpaces(equipment), side) {
  if (!equipment?.enclosure?.enabled || !target) return unknownSpace;
  const region = target.virtualCameraRegion;
  if (region && ((region.space && region.space !== "EQUIPMENT_MODEL_LOCAL")
    || !Array.isArray(region.vertices) || region.vertices.length !== 4)) return unknownSpace;
  const center = xyz(target.surface?.center ?? target.localPosition ?? target);
  if (!valid(center)) return unknownSpace;
  const type = target.surface?.type ?? target.geometryType;
  const radius = type === "SPHERE" ? target.surface?.radius ?? target.radius ?? .15 : 0;
  const vertices = target.surface?.vertices ?? region?.vertices
    ?? (type === "PLANE" && target.localPosition ? observationPlane(target).vertices : []);
  if (!Array.isArray(vertices) || (type === "PLANE" && vertices.length !== 4)
    || !Number.isFinite(radius) || radius < 0) return unknownSpace;
  const points = [center, ...vertices.map(xyz)];
  if (!points.every(valid)) return unknownSpace;
  const margin = radius - EPSILON;
  const slot = slots.find((entry) => (!side || entry.side === side) && points.every((point) => {
    const { x, y, z } = scanSlotModelToPosition(point, entry);
    const { width, height, depth } = entry.dimensions;
    return x >= margin && x <= width - margin && y >= margin && y <= height - margin
      && z <= -margin && z >= -depth + margin;
  }));
  if (slot) return interiorSpace(slot);
  const { width, height, depth } = getEnclosure(equipment);
  // A whole face outside the cabinet is exterior. A divider or a region spanning
  // different compartments must never fall back to the exterior sensors.
  const outside = [["x", -width / 2, width / 2], ["y", 0, height], ["z", -depth / 2, depth / 2]]
    .some(([axis, min, max]) => points.every((p) => p[axis] <= min - margin)
      || points.every((p) => p[axis] >= max + margin));
  return outside ? exteriorSpace : { kind: "BOUNDARY", physicalKey: null };
}

export function spaceLabel(space) {
  if (space.kind === "INTERIOR") {
    const label = space.slot.physicalLabel ?? space.slot.label.replace(" · 내부 공간", "쪽");
    return `내부 · ${label}`;
  }
  return { EXTERIOR: "캐비넷 외부", BOUNDARY: "공간 경계 · 위치 확인 필요", EQUIPMENT: "설비 전체" }[space.kind]
    ?? "공간 확인 필요";
}

export function spaceMembership(equipment, space) {
  return { equipmentId: equipment.id, kind: space.kind, physicalKey: space.physicalKey };
}
