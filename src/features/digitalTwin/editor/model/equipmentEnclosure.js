import * as THREE from "three";
import { objectMountSurfaces } from "./objectMountSurfaces.js";
import { EQUIPMENT_SHAPE_TEMPLATE_MAP } from "../constants/equipmentShapeTemplates.js";

const clamp = (value, min, max, fallback) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : fallback));
export const ENCLOSURE_WALLS = { front: "앞판", back: "뒷판", left: "왼쪽 벽", right: "오른쪽 벽", top: "천장", bottom: "바닥" };

function doorSet(source, width, height, defaultCount) {
  const doorCount = Number.isInteger(source.doorCount) && source.doorCount >= 0 && source.doorCount <= 5 ? source.doorCount : defaultCount;
  const doorLayout = source.doorLayout === "STACKED" || (doorCount > 1 && source.doorLayout !== "SIDE_BY_SIDE") ? "STACKED" : "SIDE_BY_SIDE";
  const legacyFirstRatio = doorLayout === "STACKED" ? source.upperDoorRatio : source.leftDoorRatio;
  const supplied = Array.isArray(source.doorRatios) && source.doorRatios.length === doorCount ? source.doorRatios : null;
  const weights = supplied ?? (doorCount === 2 ? [Number(legacyFirstRatio) || .5, 1 - (Number(legacyFirstRatio) || .5)] : Array(doorCount).fill(1));
  const safe = weights.map((value) => Number.isFinite(value) && value > 0 ? value : 1);
  const total = safe.reduce((sum, value) => sum + value, 0) || 1;
  return {
    doorCount,
    doorLayout,
    doorControlMode: source.doorControlMode === "GROUPED" ? "GROUPED" : "INDIVIDUAL",
    interiorLayout: doorLayout === "SIDE_BY_SIDE" && source.interiorLayout === "SHARED" ? "SHARED" : "PARTITIONED",
    // An absent override keeps the original door-driven partitions and scan frames.
    interiorPartition: ["SIDE_BY_SIDE", "STACKED", "SHARED"].includes(source.interiorPartition?.layout) ? {
      layout: source.interiorPartition.layout,
      count: source.interiorPartition.layout === "SHARED" ? 1 : Math.round(clamp(source.interiorPartition.count, 2, 5, Math.max(2, doorCount))),
    } : null,
    doorRatios: safe.map((value) => value / total),
    stackOrder: source.stackOrder === "TOP_DOWN" || source.stackOrder === "BOTTOM_UP" ? source.stackOrder : "BOTTOM_UP",
    upperDoorRatio: clamp(source.upperDoorRatio, .001 / height, 1 - .001 / height, .5),
    leftDoorRatio: clamp(source.leftDoorRatio, .001 / width, 1 - .001 / width, .5),
    doors: Array.from({ length: 5 }, (_, index) => ({
      hinge: ["LEFT", "RIGHT", "TOP", "BOTTOM"].includes(source.doors?.[index]?.hinge) ? source.doors[index].hinge
        : doorLayout === "SIDE_BY_SIDE" && index < Math.floor(doorCount / 2) ? "LEFT" : "RIGHT",
      swing: source.doors?.[index]?.swing === "INWARD" ? "INWARD" : "OUTWARD",
      open: source.doors?.[index]?.open === true,
      angle: clamp(source.doors?.[index]?.angle, 0, 180, 150),
      hideWhenOpen: source.doors?.[index]?.hideWhenOpen === true,
    })),
  };
}

export function getEnclosureBodyAppearance(equipment) {
  const body = equipment?.appearanceSlots?.body ?? {};
  const defaults = EQUIPMENT_SHAPE_TEMPLATE_MAP[equipment?.shapeTemplateId]?.materialSlots?.find((slot) => slot.id === "body")?.defaultAppearance ?? {};
  // Older layouts materialized every slot's defaults. An untouched slot must not
  // replace the equipment's saved paint when enabling its cabinet enclosure.
  const customized = Object.entries(body).some(([key, value]) => value !== defaults[key]);
  return { ...equipment?.appearance, ...(customized ? body : {}) };
}

export function getEnclosure(equipment) {
  const source = equipment?.enclosure ?? {};
  const bodyAppearance = getEnclosureBodyAppearance(equipment);
  const defaults = EQUIPMENT_SHAPE_TEMPLATE_MAP[equipment?.shapeTemplateId]?.defaultAppearance;
  // Older equipment templates supplied 86% opacity even for opaque metals.
  // Do not inherit that preview default into an otherwise opaque cabinet.
  // Explicit enclosure/body-slot opacity and customized materials still win.
  const legacyOpacity = bodyAppearance.opacity === .86 && defaults?.opacity === 1
    && equipment?.appearanceSlots?.body?.opacity == null
    && Object.entries(defaults).every(([key, value]) => ["color", "opacity", "showEdges"].includes(key) || bodyAppearance[key] === value);
  const width = clamp(source.width ?? equipment?.dimensions?.width, .05, 100, 1);
  const height = clamp(source.height ?? equipment?.dimensions?.height, .05, 100, 2);
  const depth = clamp(source.depth ?? equipment?.dimensions?.depth, .05, 100, .8);
  const thickness = clamp(source.thickness, .001, Math.min(width, height, depth) / 4, .02);
  return {
    enabled: source.enabled === true, width, height, depth, thickness,
    bodyLayout: source.bodyLayout === "BACK_TO_BACK" ? "BACK_TO_BACK" : "SINGLE",
    frontDepthRatio: clamp(source.frontDepthRatio, .05, .95, .5),
    opacity: clamp(source.opacity ?? (legacyOpacity ? 1 : bodyAppearance.opacity), .05, 1, 1),
    color: /^#[0-9a-f]{6}$/i.test(source.color ?? "") ? source.color : bodyAppearance.color ?? "#78909c",
    walls: Object.fromEntries(Object.keys(ENCLOSURE_WALLS).map((id) => [id, id === "front" ? source.walls?.front === true : source.walls?.[id] !== false])),
    ...doorSet(source, width - 2 * thickness, height - 2 * thickness, 1),
    rear: doorSet(source.rear ?? {}, width - 2 * thickness, height - 2 * thickness, 0),
    interactive: source.interactive !== false,
  };
}

// Overview presentation only: keep the saved door state intact for equipment detail.
export function withClosedEnclosureDoors(equipment) {
  if (!equipment.enclosure?.enabled) return equipment;
  const close = (set) => ({ ...set, doors: set?.doors?.map((door) => ({ ...door, open: false })) });
  return { ...equipment, enclosure: { ...close(equipment.enclosure), rear: close(equipment.enclosure.rear) } };
}

export function getEnclosureDoorLabel(enclosure, index) {
  if (enclosure.doorCount === 1) return "문";
  if (enclosure.doorCount > 2) return enclosure.doorLayout === "STACKED"
    ? `${enclosure.stackOrder === "BOTTOM_UP" ? index + 1 : enclosure.doorCount - index}층 문`
    : `왼쪽부터 ${index + 1}번 문`;
  return enclosure.doorLayout === "STACKED"
    ? (index === (enclosure.stackOrder === "BOTTOM_UP" ? 0 : 1) ? "아래쪽 문" : "위쪽 문")
    : index === 0 ? "왼쪽 문" : "오른쪽 문";
}

export function getEnclosureDoorCell(equipment, index, side = "FRONT") {
  const c = getEnclosure(equipment), set = side === "REAR" ? c.rear : c;
  if (!Number.isInteger(index) || index < 0 || index >= set.doorCount) return null;
  return getCell(c, set.doorLayout, set.doorRatios, index, set.stackOrder);
}

function getCell(c, layout, ratios, index, stackOrder) {
  const innerWidth = c.width - 2 * c.thickness, innerHeight = c.height - 2 * c.thickness;
  if (layout === "STACKED") {
    const height = innerHeight * ratios[index];
    const before = ratios.slice(0, index).reduce((sum, value) => sum + value, 0) * innerHeight;
    const bottom = c.thickness + (stackOrder === "BOTTOM_UP" ? before : innerHeight - before - height);
    return { left: -c.width / 2 + c.thickness, bottom, width: innerWidth, height };
  }
  const before = ratios.slice(0, index).reduce((sum, value) => sum + value, 0) * innerWidth;
  return { left: -c.width / 2 + c.thickness + before, bottom: c.thickness,
    width: innerWidth * ratios[index], height: innerHeight };
}

export function getEnclosureInterior(equipment, side = "FRONT") {
  const c = getEnclosure(equipment), set = side === "REAR" ? c.rear : c;
  const override = set.interiorPartition;
  const layout = override?.layout ?? (set.interiorLayout === "SHARED" ? "SHARED" : set.doorLayout);
  const count = layout === "SHARED" ? 1 : override?.count ?? set.doorCount;
  const ratios = override ? Array(count).fill(1 / count) : set.doorRatios;
  const depth = c.bodyLayout === "BACK_TO_BACK"
    ? (c.depth - 3 * c.thickness) * (side === "FRONT" ? c.frontDepthRatio : 1 - c.frontDepthRatio)
    : c.depth - 2 * c.thickness;
  return { layout, depth,
    centerZ: side === "FRONT" ? c.depth / 2 - c.thickness - depth / 2 : -c.depth / 2 + c.thickness + depth / 2,
    stackOrder: override ? "BOTTOM_UP" : set.stackOrder,
    cells: layout === "SHARED" ? [] : Array.from({ length: count }, (_, index) => getCell(c, layout, ratios, index, override ? "BOTTOM_UP" : set.stackOrder)),
  };
}

// Physical scan spaces are independent of door IDs. In a single cavity, front
// and rear dividers intersect; enumerate the resulting spaces only once.
export function getEnclosureInteriorScanEntries(equipment) {
  const c = getEnclosure(equipment);
  if (!c.enabled) return [];
  const primarySide = c.doorCount || c.interiorPartition || !c.rear.doorCount ? "FRONT" : "REAR";
  const sides = c.bodyLayout === "BACK_TO_BACK" ? ["FRONT", "REAR"] : [primarySide];
  return sides.flatMap((side) => {
    const interior = getEnclosureInterior(equipment, side);
    const left = -c.width / 2 + c.thickness, right = c.width / 2 - c.thickness;
    const bottom = c.thickness, top = c.height - c.thickness;
    const xCuts = [left, right], yCuts = [bottom, top];
    for (const sourceSide of c.bodyLayout === "BACK_TO_BACK" ? [side] : ["FRONT", "REAR"]) {
      const partitions = getEnclosureInterior(equipment, sourceSide);
      for (const cell of partitions.cells.slice(0, -1)) {
        if (partitions.layout === "STACKED") yCuts.push(partitions.stackOrder === "BOTTOM_UP" ? cell.bottom + cell.height : cell.bottom);
        else xCuts.push((sourceSide === side ? 1 : -1) * (cell.left + cell.width));
      }
    }
    const unique = (values) => values.sort((a, b) => a - b).filter((value, index, sorted) => !index || value - sorted[index - 1] > 1e-8);
    const xs = unique(xCuts), ys = unique(yCuts), columns = xs.length - 1, rows = ys.length - 1;
    return Array.from({ length: rows * columns }, (_, index) => {
      const column = index % columns, row = Math.floor(index / columns);
      const x = xs[column] + (column ? c.thickness / 2 : 0);
      const y = ys[row] + (row ? c.thickness / 2 : 0);
      const width = xs[column + 1] - x - (column < columns - 1 ? c.thickness / 2 : 0);
      const height = ys[row + 1] - y - (row < rows - 1 ? c.thickness / 2 : 0);
      const label = rows > 1 && columns > 1 ? `${row + 1}행 · ${column + 1}열 공간`
        : rows > 1 ? rows === 2 ? row ? "위 공간" : "아래 공간" : `아래에서 ${row + 1}번 공간`
          : columns > 1 ? columns === 2 ? column ? "오른쪽 공간" : "왼쪽 공간" : `왼쪽에서 ${column + 1}번 공간` : "내부 공간";
      const front = side === "FRONT";
      return { kind: "INTERIOR", side, index, id: `INTERIOR:${side}:${index}`, label: `${front ? "앞" : "뒤"} · ${label}`,
        origin: { x: front ? x : -x, y, z: front ? c.depth / 2 - c.thickness : -c.depth / 2 + c.thickness },
        dimensions: { width, height, depth: interior.depth }, centerZ: interior.centerZ, rotationY: front ? 0 : Math.PI };
    });
  });
}

export function resizeEnclosureDoor(equipment, side, index, value) {
  const enclosure = getEnclosure(equipment), set = side === "REAR" ? enclosure.rear : enclosure;
  if (!Number.isFinite(value) || value < .01 || !Number.isInteger(index) || index < 0 || index >= set.doorCount || set.doorCount < 2) return null;
  if (set.doorLayout === "STACKED") {
    const innerHeight = enclosure.height - 2 * enclosure.thickness;
    const heights = set.doorRatios.map((ratio) => ratio * innerHeight);
    const lowerNeighbor = set.stackOrder === "BOTTOM_UP" ? index > 0 : index < set.doorCount - 1;
    const upperNeighbor = set.stackOrder === "BOTTOM_UP" ? index < set.doorCount - 1 : index > 0;
    heights[index] = value + (set.interiorPartition ? 0 : (Number(lowerNeighbor) + Number(upperNeighbor)) * enclosure.thickness / 2);
    const total = heights.reduce((sum, height) => sum + height, 0);
    if (total + 2 * enclosure.thickness > 100) return null;
    const doorRatios = heights.map((height) => height / total);
    return side === "REAR" ? { height: total + 2 * enclosure.thickness, rear: { ...equipment.enclosure?.rear, doorRatios } }
      : { height: total + 2 * enclosure.thickness, doorRatios };
  }
  const span = enclosure.width - 2 * enclosure.thickness;
  const neighbor = index === set.doorCount - 1 ? index - 1 : index + 1;
  const combined = set.doorRatios[index] + set.doorRatios[neighbor];
  const ratio = Math.max(.01 / span, Math.min(combined - .01 / span, value / span));
  const doorRatios = set.doorRatios.map((entry, i) => i === index ? ratio : i === neighbor ? combined - ratio : entry);
  return side === "REAR" ? { rear: { ...equipment.enclosure?.rear, doorRatios } } : { doorRatios };
}

// The local origin is the lower-left corner of the interior seen from this side.
// Independent partitions do not redefine door-indexed scan IDs. Those scans use
// the whole side's interior frame, since a door can open onto several cells.
// +X follows the door width, +Y is up, and -Z points into that compartment.
export function getEnclosureScanSlot(equipment, index, side = "FRONT", kind = "DOOR") {
  if (kind === "FACE") {
    const c = getEnclosure(equipment);
    if (!c.enabled || index !== 0) return null;
    const faceId = { FRONT: "front", REAR: "back", LEFT: "left", RIGHT: "right", TOP: "top", BOTTOM: "bottom" }[side];
    const face = objectMountSurfaces(c).find((entry) => entry.id === `body-${faceId}`);
    if (!face) return null;
    const depth = ["FRONT", "REAR"].includes(side) ? c.depth : ["LEFT", "RIGHT"].includes(side) ? c.width : c.height;
    return { id: `FACE:${side}:0`, kind, side, index: 0, label: `캐비넷 ${face.label.split(" · ")[1]}`,
      origin: { x: face.origin.x, y: face.origin.y, z: face.origin.z },
      dimensions: { width: face.width, height: face.height, depth },
      basis: { right: face.right.toArray(), up: face.up.toArray(), outward: face.normal.toArray() } };
  }
  if (side !== "FRONT" && side !== "REAR") return null;
  if (kind === "INTERIOR") {
    const slot = getEnclosureInteriorScanEntries(equipment).find((entry) => entry.side === side && entry.index === index);
    return slot && Object.values(slot.dimensions).every((value) => value > .001) ? slot : null;
  }
  if (kind !== "DOOR") return null;
  const c = getEnclosure(equipment), doorCell = getEnclosureDoorCell(equipment, index, side);
  if (!c.enabled || !doorCell) return null;
  const set = side === "REAR" ? c.rear : c;
  const shared = set.interiorLayout === "SHARED" || set.interiorPartition !== null;
  const cell = shared ? { left: -c.width / 2 + c.thickness, bottom: c.thickness,
    width: c.width - 2 * c.thickness, height: c.height - 2 * c.thickness } : doorCell;
  const lowerNeighbor = set.stackOrder === "BOTTOM_UP" ? index > 0 : index < set.doorCount - 1;
  const upperNeighbor = set.stackOrder === "BOTTOM_UP" ? index < set.doorCount - 1 : index > 0;
  const leftInset = !shared && set.doorLayout === "SIDE_BY_SIDE" && index > 0 ? c.thickness / 2 : 0;
  const rightInset = !shared && set.doorLayout === "SIDE_BY_SIDE" && index < set.doorCount - 1 ? c.thickness / 2 : 0;
  const bottomInset = !shared && set.doorLayout === "STACKED" && lowerNeighbor ? c.thickness / 2 : 0;
  const topInset = !shared && set.doorLayout === "STACKED" && upperNeighbor ? c.thickness / 2 : 0;
  const innerDepth = c.depth - 2 * c.thickness;
  const usableDepth = c.bodyLayout === "BACK_TO_BACK" ? innerDepth - c.thickness : innerDepth;
  const depth = c.bodyLayout === "BACK_TO_BACK"
    ? usableDepth * (side === "FRONT" ? c.frontDepthRatio : 1 - c.frontDepthRatio) : usableDepth;
  if (cell.width - leftInset - rightInset <= .001 || cell.height - bottomInset - topInset <= .001 || depth <= .001) return null;
  const front = side === "FRONT";
  return { side, index, id: `${front ? "FRONT" : "REAR"}:${index}`,
    origin: { x: front ? cell.left + leftInset : -(cell.left + leftInset), y: cell.bottom + bottomInset,
      z: front ? c.depth / 2 - c.thickness : -c.depth / 2 + c.thickness },
    dimensions: { width: cell.width - leftInset - rightInset, height: cell.height - bottomInset - topInset, depth },
    centerZ: front ? c.depth / 2 - c.thickness - depth / 2 : -c.depth / 2 + c.thickness + depth / 2,
    rotationY: front ? 0 : Math.PI, cell };
}

export function scanSlotPositionToModel(position, slot) {
  if (slot.basis) return new THREE.Vector3(slot.origin.x, slot.origin.y, slot.origin.z)
    .addScaledVector(new THREE.Vector3(...slot.basis.right), position.x)
    .addScaledVector(new THREE.Vector3(...slot.basis.up), position.y)
    .addScaledVector(new THREE.Vector3(...slot.basis.outward), position.z);
  const direction = slot.side === "REAR" ? -1 : 1;
  return new THREE.Vector3(slot.origin.x + position.x * direction, slot.origin.y + position.y, slot.origin.z + position.z * direction);
}

export function scanSlotModelToPosition(position, slot) {
  const delta = new THREE.Vector3(position.x - slot.origin.x, position.y - slot.origin.y, position.z - slot.origin.z);
  if (slot.basis) return new THREE.Vector3(delta.dot(new THREE.Vector3(...slot.basis.right)),
    delta.dot(new THREE.Vector3(...slot.basis.up)), delta.dot(new THREE.Vector3(...slot.basis.outward)));
  const direction = slot.side === "REAR" ? -1 : 1;
  return delta.multiply(new THREE.Vector3(direction, 1, direction));
}

export function getEnclosureDoor(equipment, index, side = "FRONT") {
  const c = getEnclosure(equipment), set = side === "REAR" ? c.rear : c, door = set.doors[index];
  const { left, bottom, width, height } = getEnclosureDoorCell(equipment, index, side);
  const hingeX = door.hinge === "RIGHT" ? left + width : left;
  const hingeY = door.hinge === "TOP" ? bottom + height : bottom;
  const horizontalHinge = door.hinge === "TOP" || door.hinge === "BOTTOM";
  const angle = (door.open ? door.angle * Math.PI / 180 : 0) * (["LEFT", "TOP"].includes(door.hinge) ? -1 : 1) * (door.swing === "INWARD" ? -1 : 1);
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(horizontalHinge ? 1 : 0, horizontalHinge ? 0 : 1, 0), angle);
  const origin = new THREE.Vector3(hingeX, hingeY, c.depth / 2 - c.thickness / 2);
  if (side === "REAR") {
    const rearRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    origin.applyQuaternion(rearRotation); rotation.premultiply(rearRotation);
  }
  return { ...door, width, height, origin, rotation, leftOffset: left - hingeX, bottomOffset: bottom - hingeY, thickness: c.thickness };
}

export function getEnclosureDoorEntries(equipment) {
  const c = getEnclosure(equipment);
  return ["FRONT", "REAR"].flatMap((side) => {
    const set = side === "REAR" ? c.rear : c;
    return set.doors.slice(0, set.doorCount).map((door, index) => ({ ...door, index, side,
      id: `${side === "REAR" ? "rear-door" : "door"}-${index}`,
      label: `${side === "REAR" ? "뒤" : "앞"} · ${getEnclosureDoorLabel(set, index)}`,
    }));
  });
}

export function getEnclosureDoorControlEntries(equipment) {
  const c = getEnclosure(equipment), doors = getEnclosureDoorEntries(equipment);
  return ["FRONT", "REAR"].flatMap((side) => {
    const set = side === "REAR" ? c.rear : c, entries = doors.filter((door) => door.side === side);
    if (!entries.length) return [];
    if (set.doorControlMode !== "GROUPED") return entries;
    const open = entries.every((door) => door.open);
    return [{ id: `${side}-all`, side, index: null, label: side === "FRONT" ? "앞문" : "뒷문", grouped: true,
      open, partial: !open && entries.some((door) => door.open) }];
  });
}

export function isCombinedDoorSurface(surfaceId, panelId) {
  if (surfaceId === "front-doors-outside") return /^door-\d+$/.test(panelId ?? "");
  if (surfaceId === "rear-doors-outside") return /^rear-door-\d+$/.test(panelId ?? "");
  return false;
}

// One image spans the closed door opening. Each moving door uses its own
// transformed face with the same opening-wide UV coordinates.
export function getCombinedDoorPanelSurface(equipment, surfaceId, panelId) {
  if (!isCombinedDoorSurface(surfaceId, panelId)) return null;
  const side = surfaceId === "front-doors-outside" ? "FRONT" : "REAR";
  const index = Number(panelId.match(/\d+$/)?.[0]);
  const cell = getEnclosureDoorCell(equipment, index, side);
  const c = getEnclosure(equipment);
  const door = getEnclosureSurfaces(equipment).find((surface) => surface.id === `${panelId}-outside`);
  if (!cell || !door) return null;
  return { ...door, origin: door.origin.clone().addScaledVector(door.right, -(cell.left + c.width / 2 - c.thickness))
    .addScaledVector(door.up, -(cell.bottom - c.thickness)), width: c.width - 2 * c.thickness, height: c.height - 2 * c.thickness };
}

// Surface axes are metres from the face's lower-left corner, viewed head-on.
// A hidden door keeps its physical transform so its sensors never detach.
export function getEnclosureSurfaces(equipment) {
  const c = getEnclosure(equipment);
  if (!c.enabled) return [];
  const { width: w, height: h, depth: d, thickness: t } = c;
  const surfaces = [];
  const add = (id, label, origin, right, up, normal, width, height, visible = true) => surfaces.push({ id, label, origin: new THREE.Vector3(...origin), right: new THREE.Vector3(...right), up: new THREE.Vector3(...up), normal: new THREE.Vector3(...normal), width, height, visible });
  if (c.walls.back && !c.rear.doorCount) add("back", "뒷벽 안쪽", [-w / 2 + t, t, -d / 2 + t], [1, 0, 0], [0, 1, 0], [0, 0, 1], w - 2 * t, h - 2 * t);
  if (c.walls.front && !c.doorCount) add("front", "앞판 안쪽", [w / 2 - t, t, d / 2 - t], [-1, 0, 0], [0, 1, 0], [0, 0, -1], w - 2 * t, h - 2 * t);
  if (c.walls.left) add("left", "왼쪽 내벽", [-w / 2 + t, t, d / 2 - t], [0, 0, -1], [0, 1, 0], [1, 0, 0], d - 2 * t, h - 2 * t);
  if (c.walls.right) add("right", "오른쪽 내벽", [w / 2 - t, t, -d / 2 + t], [0, 0, 1], [0, 1, 0], [-1, 0, 0], d - 2 * t, h - 2 * t);
  if (c.walls.top) add("top", "천장 안쪽", [-w / 2 + t, h - t, -d / 2 + t], [1, 0, 0], [0, 0, 1], [0, -1, 0], w - 2 * t, d - 2 * t);
  if (c.walls.bottom) add("bottom", "바닥 안쪽", [-w / 2 + t, t, d / 2 - t], [1, 0, 0], [0, 0, -1], [0, 1, 0], w - 2 * t, d - 2 * t);
  for (const surface of [...surfaces]) {
    const origin = surface.origin.clone().addScaledVector(surface.right, surface.width).addScaledVector(surface.normal, -t);
    add(`${surface.id}-outside`, surface.label.replace(/안쪽|내벽/, "바깥쪽"), origin.toArray(), surface.right.clone().negate().toArray(), surface.up.toArray(), surface.normal.clone().negate().toArray(), surface.width, surface.height);
  }
  for (const [side, set] of [["FRONT", c], ["REAR", c.rear]]) {
    if (!set.doorCount) continue;
    const front = side === "FRONT";
    add(front ? "front-doors-outside" : "rear-doors-outside", `${front ? "앞" : "뒤"} · 전체 문 바깥쪽`,
      [front ? -w / 2 + t : w / 2 - t, t, front ? d / 2 : -d / 2],
      [front ? 1 : -1, 0, 0], [0, 1, 0], [0, 0, front ? 1 : -1], w - 2 * t, h - 2 * t);
  }
  for (const { index, side, id, label } of getEnclosureDoorEntries(equipment)) {
    const door = getEnclosureDoor(equipment, index, side);
    for (const inside of [true, false]) {
      const origin = new THREE.Vector3(door.leftOffset + (inside ? door.width : 0), door.bottomOffset, inside ? -t / 2 : t / 2).applyQuaternion(door.rotation).add(door.origin);
      const right = new THREE.Vector3(inside ? -1 : 1, 0, 0).applyQuaternion(door.rotation);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(door.rotation);
      const normal = new THREE.Vector3(0, 0, inside ? -1 : 1).applyQuaternion(door.rotation);
      add(`${id}-${inside ? "inside" : "outside"}`, `${label} ${inside ? "안쪽" : "바깥쪽"}`, origin.toArray(), right.toArray(), up.toArray(), normal.toArray(), door.width, door.height, !(door.open && door.hideWhenOpen));
    }
  }
  return surfaces;
}

export function getSensorMountSurfaces(equipment) {
  const enclosure = getEnclosure(equipment);
  return [...getEnclosureSurfaces(equipment).filter((face) => !face.id.endsWith("-doors-outside")),
    ...objectMountSurfaces(enclosure.enabled ? enclosure : equipment?.dimensions)];
}

export function getSensorMountPose(sensor, equipment) {
  const slotMount = sensor?.scanSlotMount;
  if (slotMount) {
    if (slotMount.equipmentId && slotMount.equipmentId !== equipment?.id) return null;
    const slot = getEnclosureScanSlot(equipment, slotMount.index, slotMount.side, slotMount.kind);
    if (!slot) return null;
    const local = slotMount.position;
    if (!local || ![local.x, local.y, local.z].every(Number.isFinite)) return null;
    const adjusted = local.x < 0 || local.x > slot.dimensions.width || local.y < 0 || local.y > slot.dimensions.height
      || local.z > 0 || local.z < -slot.dimensions.depth;
    const position = scanSlotPositionToModel(local, slot);
    const rotation = new THREE.Euler(sensor.rotation?.x ?? 0, sensor.rotation?.y ?? 0, sensor.rotation?.z ?? 0);
    return { position, rotation, slot, adjusted };
  }
  const mount = sensor?.surfaceMount;
  const surface = mount?.equipmentId === equipment?.id ? getSensorMountSurfaces(equipment).find((item) => item.id === mount.surfaceId) : null;
  if (!surface) return null;
  const u = clamp(mount.u, 0, surface.width, surface.width / 2);
  const v = clamp(mount.v, 0, surface.height, surface.height / 2);
  const offset = clamp(mount.offset, 0, 2, .025);
  const position = surface.origin.clone().addScaledVector(surface.right, u).addScaledVector(surface.up, v).addScaledVector(surface.normal, offset);
  // Sensor forward = -Y, sensor image up = -Z.
  const frame = new THREE.Matrix4().makeBasis(surface.right.clone().negate(), surface.normal.clone().negate(), surface.up.clone().negate());
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(frame).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(sensor.rotation?.x ?? 0, sensor.rotation?.y ?? 0, sensor.rotation?.z ?? 0)));
  const rotation = new THREE.Euler().setFromQuaternion(quaternion, "XYZ");
  return { position, rotation, surface, adjusted: u !== Number(mount.u) || v !== Number(mount.v) };
}

export function projectSensorMount(surface, point, offset = .025) {
  const delta = point.clone().sub(surface.origin);
  return { u: clamp(delta.dot(surface.right), 0, surface.width, 0), v: clamp(delta.dot(surface.up), 0, surface.height, 0), offset };
}

// Mount-relative defaults are orthogonal to the face, independent of position.
// Free/measurement placements use equipment axes; saved manual angles stay intact.
export function sensorRotationTowardEquipment(equipment, position, surfaceMount = null, scanSlotMount = null) {
  if (surfaceMount) return { x: 0, y: 0, z: surfaceMount.surfaceId.startsWith("body-") || surfaceMount.surfaceId.endsWith("-outside") ? Math.PI : 0 };
  const enclosure = getEnclosure(equipment);
  const height = enclosure.enabled ? enclosure.height : Number(equipment?.dimensions?.height) || 1;
  const directions = { FRONT: [0, 0, -1], REAR: [0, 0, 1], LEFT: [1, 0, 0], RIGHT: [-1, 0, 0], TOP: [0, -1, 0], BOTTOM: [0, 1, 0] };
  let direction = directions[scanSlotMount?.side];
  if (!direction) {
    const c = enclosure.enabled ? enclosure : equipment?.dimensions;
    const delta = [(position?.x ?? 0) / (c?.width || 1), ((position?.y ?? height / 2) - height / 2) / height, (position?.z ?? 0) / (c?.depth || 1)];
    const axis = delta.reduce((best, value, i) => Math.abs(value) > Math.abs(delta[best]) ? i : best, 2);
    direction = [0, 0, 0]; direction[axis] = delta[axis] < 0 ? 1 : -1;
  }
  direction = new THREE.Vector3(...direction);
  const up = Math.abs(direction.y) > .999 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const facing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), direction, up))
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
  const rotation = new THREE.Euler().setFromQuaternion(facing, "XYZ");
  return Object.fromEntries(["x", "y", "z"].map((axis) => [axis, Math.round(rotation[axis] / (Math.PI / 2)) * (Math.PI / 2) || 0]));
}

export function withDoorOverrides(equipment, override) {
  if (!override || override.key !== JSON.stringify(equipment.enclosure)) return equipment;
  const enclosure = getEnclosure(equipment);
  return { ...equipment, enclosure: { ...enclosure,
    doors: enclosure.doors.map((door, index) => ({ ...door, open: override.open?.[index] ?? door.open })),
    rear: { ...enclosure.rear, doors: enclosure.rear.doors.map((door, index) => ({ ...door, open: override.rearOpen?.[index] ?? door.open })) },
  } };
}

export function enclosureDoorOverride(original, displayed, index, open, side = "FRONT") {
  const c = getEnclosure(displayed);
  return { key: JSON.stringify(original.enclosure),
    open: c.doors.map((door, i) => (side === "FRONT" || side === "ALL") && (i === index || index === null && i < c.doorCount) ? open : door.open),
    rearOpen: c.rear.doors.map((door, i) => (side === "REAR" || side === "ALL") && (i === index || index === null && i < c.rear.doorCount) ? open : door.open),
  };
}

export function captureEnclosureDoorState(equipment) {
  const enclosure = getEnclosure(equipment);
  if (!enclosure.enabled || (!enclosure.doorCount && !enclosure.rear.doorCount)) return null;
  return {
    frontOpen: enclosure.doors.slice(0, enclosure.doorCount).map((door) => door.open),
    rearOpen: enclosure.rear.doors.slice(0, enclosure.rear.doorCount).map((door) => door.open),
  };
}

export function enclosureDoorOverrideFromState(equipment, state) {
  const enclosure = getEnclosure(equipment);
  if (!enclosure.enabled || !state) return null;
  return {
    key: JSON.stringify(equipment.enclosure),
    open: enclosure.doors.map((door, index) => index < enclosure.doorCount && typeof state.frontOpen?.[index] === "boolean" ? state.frontOpen[index] : door.open),
    rearOpen: enclosure.rear.doors.map((door, index) => index < enclosure.rear.doorCount && typeof state.rearOpen?.[index] === "boolean" ? state.rearOpen[index] : door.open),
  };
}

export function advanceEnclosureDoors(current, target, delta, reducedMotion = false) {
  if (reducedMotion || current === target) return target;
  const previous = getEnclosure(current), next = getEnclosure(target);
  let moving = false;
  function advance(from, to) {
    return to.map((door, index) => {
      const start = from[index].open ? from[index].angle : 0, end = door.open ? door.angle : 0;
      if (Math.abs(end - start) < .05) return door;
      moving = true;
      return { ...door, open: true, hideWhenOpen: false, angle: start + (end - start) * (1 - Math.exp(-18 * Math.min(.1, delta))) };
    });
  }
  const doors = advance(previous.doors, next.doors), rearDoors = advance(previous.rear.doors, next.rear.doors);
  return moving ? { ...target, enclosure: { ...next, doors, rear: { ...next.rear, doors: rearDoors } } } : target;
}
