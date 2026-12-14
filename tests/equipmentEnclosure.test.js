import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import * as THREE from "three";
import { getEnclosure, getEnclosureDoor, getEnclosureDoorControlEntries, getEnclosureInterior, getEnclosureInteriorScanEntries, getEnclosureScanSlot, resizeEnclosureDoor, enclosureDoorOverride, withDoorOverrides, captureEnclosureDoorState } from "../src/features/digitalTwin/editor/model/equipmentEnclosure.js";
import { normalizeAssetBinding, createEquipmentAssetBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { createEquipmentCoordinateFrame, modelToScanSlot, resultPositionToModel, scanSlotToModel } from "../src/features/digitalTwin/editor/model/equipmentCoordinateFrame.js";
import { equipmentScanBindings, scanBindingForSlot } from "../src/features/digitalTwin/editor/model/equipmentScanBindings.js";
import { getSetupStepValidation } from "../src/features/digitalTwin/editor/model/equipmentSetup.js";
import { modelReference } from "../src/features/digitalTwin/editor/model/monitoringContract.js";
import { encodeProjectZip, decodeProjectFile } from "../src/features/portal/projects/projectBundleFiles.js";

let server, generateEnclosure, disposeObject3D, applyAssetAlignment;
before(async () => {
  server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, watch: null },
    resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  ({ generateEnclosure } = await server.ssrLoadModule("/src/features/digitalTwin/editor/generators/EnclosureGenerator.js"));
  ({ disposeObject3D } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/disposeObject3D.js"));
  ({ applyAssetAlignment } = await server.ssrLoadModule("/src/features/digitalTwin/editor/three/EquipmentAssetViewer.jsx"));
});
after(async () => { await server?.close(); });

function cabinet(changes = {}) {
  return { id: "CABINET", dimensions: { width: 1.2, height: 2, depth: .8 },
    enclosure: { enabled: true, doorCount: 2, doorLayout: "SIDE_BY_SIDE", doorRatios: [.4, .6],
      doors: [{ hinge: "LEFT", open: true }, { hinge: "RIGHT", open: true }], ...changes } };
}
function panels(equipment) {
  const object = generateEnclosure(equipment, { edgeColor: "#000000", sceneTheme: "light" });
  const ids = [];
  object.traverse((child) => { if (child.userData.enclosurePanel) ids.push(child.userData.enclosurePanel); });
  disposeObject3D(object);
  return ids;
}

test("경첩을 지정하지 않은 좌우 양문은 앞뒤 각 면에서 바깥 양옆으로 열린다", () => {
  const doors = [{ open: true }, { open: true }];
  const equipment = cabinet({ doors, rear: { doorCount: 2, doorLayout: "SIDE_BY_SIDE", doors } });
  for (const side of ["FRONT", "REAR"]) {
    const left = getEnclosureDoor(equipment, 0, side), right = getEnclosureDoor(equipment, 1, side);
    assert.equal(left.hinge, "LEFT");
    assert.equal(right.hinge, "RIGHT");
    const direction = side === "FRONT" ? 1 : -1;
    const freeEdge = (door, offset) => new THREE.Vector3(door.leftOffset + offset, door.bottomOffset + door.height / 2, 0)
      .applyQuaternion(door.rotation).add(door.origin);
    const leftEdge = freeEdge(left, left.width), rightEdge = freeEdge(right, 0);
    assert.ok(leftEdge.x * direction < left.origin.x * direction);
    assert.ok(rightEdge.x * direction > right.origin.x * direction);
    assert.ok(leftEdge.z * direction > left.origin.z * direction);
    assert.ok(rightEdge.z * direction > right.origin.z * direction);
  }
});

test("수동 경첩은 보존하고 한 문·상하 문의 기본 경첩은 오른쪽을 유지한다", () => {
  const manual = cabinet({ doors: [{ hinge: "RIGHT", open: true, angle: 80 }, { hinge: "LEFT", swing: "INWARD" }] });
  assert.deepEqual(getEnclosure(manual).doors.slice(0, 2).map((door) => door.hinge), ["RIGHT", "LEFT"]);
  assert.equal(getEnclosure(manual).doors[0].angle, 80);
  assert.equal(getEnclosure(manual).doors[1].swing, "INWARD");
  assert.equal(getEnclosure(cabinet({ doorCount: 1, doors: [] })).doors[0].hinge, "RIGHT");
  assert.deepEqual(getEnclosure(cabinet({ doorLayout: "STACKED", doors: [] })).doors.slice(0, 2).map((door) => door.hinge), ["RIGHT", "RIGHT"]);
  assert.deepEqual(getEnclosure(cabinet({ doorCount: 4, doors: [] })).doors.slice(0, 4).map((door) => door.hinge), ["LEFT", "LEFT", "RIGHT", "RIGHT"]);
});

test("면별 일괄 제어는 앞뒤 모드를 독립적으로 적용하고 일부 열린 상태를 구분한다", () => {
  const equipment = cabinet({ doorControlMode: "GROUPED", doors: [{ open: true }, { open: false }],
    rear: { doorCount: 3, doorLayout: "STACKED", doorControlMode: "INDIVIDUAL" } });
  const controls = getEnclosureDoorControlEntries(equipment);
  assert.equal(controls.length, 4);
  assert.deepEqual(controls[0], { id: "FRONT-all", side: "FRONT", index: null, label: "앞문", grouped: true, open: false, partial: true });
  assert.deepEqual(controls.slice(1).map((door) => door.index), [0, 1, 2]);
  assert.ok(controls.slice(1).every((door) => door.side === "REAR" && !door.grouped));
  assert.equal(getEnclosure(cabinet()).doorControlMode, "INDIVIDUAL");
  assert.equal(getEnclosure(cabinet({ doorControlMode: "UNKNOWN" })).doorControlMode, "INDIVIDUAL");
});

test("전체 문을 연 뒤 뒷문 하나만 닫고 전체를 닫을 수 있다", () => {
  const item = cabinet({ doorCount: 2, doorControlMode: "GROUPED", rear: { doorCount: 2 } });
  const toggle = (current, index, open, side) => withDoorOverrides(item, enclosureDoorOverride(item, current, index, open, side));
  const opened = toggle(item, null, true, "ALL");
  assert.deepEqual(captureEnclosureDoorState(opened), { frontOpen: [true, true], rearOpen: [true, true] });
  const mixed = toggle(opened, 1, false, "REAR");
  assert.deepEqual(captureEnclosureDoorState(mixed), { frontOpen: [true, true], rearOpen: [true, false] });
  assert.deepEqual(captureEnclosureDoorState(toggle(mixed, null, false, "ALL")), { frontOpen: [false, false], rearOpen: [false, false] });
});

test("앞문 일괄 열기·닫기는 현재 앞문만 변경하고 뒷문·경첩·각도·개별 제어를 보존한다", () => {
  const equipment = cabinet({ doorControlMode: "GROUPED", doors: [{ open: true, angle: 100, hinge: "LEFT" }, { open: false, angle: 125, hinge: "RIGHT" }, { open: true }],
    rear: { doorCount: 2, doorControlMode: "GROUPED", doors: [{ open: false }, { open: true }] } });
  const snapshot = JSON.stringify(equipment);
  const opened = withDoorOverrides(equipment, enclosureDoorOverride(equipment, equipment, null, true, "FRONT"));
  assert.deepEqual(captureEnclosureDoorState(opened), { frontOpen: [true, true], rearOpen: [false, true] });
  assert.equal(getEnclosureDoorControlEntries(opened)[0].open, true);
  assert.equal(getEnclosureDoorControlEntries(opened)[0].partial, false);
  assert.deepEqual(opened.enclosure.doors.slice(0, 2).map(({ angle, hinge }) => ({ angle, hinge })), [{ angle: 100, hinge: "LEFT" }, { angle: 125, hinge: "RIGHT" }]);
  const closed = withDoorOverrides(equipment, enclosureDoorOverride(equipment, opened, null, false, "FRONT"));
  assert.deepEqual(captureEnclosureDoorState(closed), { frontOpen: [false, false], rearOpen: [false, true] });
  assert.equal(closed.enclosure.doors[2].open, true);
  const rearOpened = withDoorOverrides(equipment, enclosureDoorOverride(equipment, closed, null, true, "REAR"));
  assert.deepEqual(captureEnclosureDoorState(rearOpened), { frontOpen: [false, false], rearOpen: [true, true] });
  const single = withDoorOverrides(equipment, enclosureDoorOverride(equipment, rearOpened, 1, true, "FRONT"));
  assert.deepEqual(captureEnclosureDoorState(single), { frontOpen: [false, true], rearOpen: [true, true] });
  assert.equal(JSON.stringify(equipment), snapshot);
});

test("문 제어 모드는 ZIP 저장 후 복원되고 없는 면에는 버튼을 만들지 않는다", async () => {
  const equipment = cabinet({ doorControlMode: "GROUPED", rear: { doorCount: 0, doorControlMode: "GROUPED" } });
  const source = { format: "digital-twin-project", version: 2, project: { id: "P1", layout: {
    equipmentByFloorId: { F1: [equipment] },
  } }, assets: { equipment: [], textures: [], custom: [] } };
  const restored = await decodeProjectFile(await encodeProjectZip(source, () => {}), () => {});
  const saved = restored.project.layout.equipmentByFloorId.F1[0];
  assert.equal(getEnclosure(saved).doorControlMode, "GROUPED");
  assert.equal(getEnclosure(saved).rear.doorControlMode, "GROUPED");
  assert.deepEqual(getEnclosureDoorControlEntries(saved).map((entry) => entry.label), ["앞문"]);
});

test("뒷문 크기 편집·저장 후에도 미지정 경첩은 새 배치의 기본 방향을 따른다", async () => {
  const equipment = cabinet({ doors: [{ open: true }], rear: { doorCount: 2, doorLayout: "STACKED", doors: [{ angle: 100 }] } });
  const resized = { ...equipment, enclosure: { ...equipment.enclosure, ...resizeEnclosureDoor(equipment, "REAR", 0, .9) } };
  assert.equal(resized.enclosure.rear.doors[0].hinge, undefined);
  resized.enclosure.rear.doorLayout = "SIDE_BY_SIDE";
  const source = { format: "digital-twin-project", version: 2, project: { id: "P1", layout: {
    equipmentByFloorId: { F1: [resized] },
  } }, assets: { equipment: [], textures: [], custom: [] } };
  const restored = await decodeProjectFile(await encodeProjectZip(source, () => {}), () => {});
  const saved = getEnclosure(restored.project.layout.equipmentByFloorId.F1[0]);
  for (const set of [saved, saved.rear]) assert.deepEqual(set.doors.slice(0, 2).map((door) => door.hinge), ["LEFT", "RIGHT"]);
  assert.equal(saved.doors[0].open, true);
  assert.equal(saved.rear.doors[0].angle, 100);
});

test("좌우 양문은 내부를 한 공간으로 바꿔도 문 크기와 경첩·열림 상태를 유지한다", () => {
  const divided = cabinet(), shared = cabinet({ interiorLayout: "SHARED" });
  assert.equal(getEnclosure(divided).interiorLayout, "PARTITIONED");
  assert.ok(panels(divided).includes("front-divider-0"));
  assert.deepEqual(panels(shared), panels(divided).filter((id) => id !== "front-divider-0"));
  for (const index of [0, 1]) assert.deepEqual(getEnclosureDoor(shared, index), getEnclosureDoor(divided, index));
});

test("공유 내부는 앞뒤 모든 문에서 전체 폭을 사용하며 스캔을 반쪽 공간으로 축소하지 않는다", () => {
  const equipment = cabinet({ interiorLayout: "SHARED", rear: { doorCount: 2, doorLayout: "SIDE_BY_SIDE", interiorLayout: "SHARED" } });
  assert.ok(!panels(equipment).some((id) => id.includes("divider")));
  for (const side of ["FRONT", "REAR"]) {
    const first = getEnclosureScanSlot(equipment, 0, side);
    for (const index of [0, 1]) {
      const slot = getEnclosureScanSlot(equipment, index, side);
      assert.deepEqual(slot.origin, first.origin);
      assert.deepEqual(slot.dimensions, { width: 1.16, height: 1.96, depth: .76 });
      const local = { x: 1, y: .4, z: -.1 };
      const restored = modelToScanSlot(scanSlotToModel(local, slot), slot);
      for (const axis of ["x", "y", "z"]) assert.ok(Math.abs(restored[axis] - local[axis]) < 1e-8);
      const actualObject = new THREE.Mesh(new THREE.BoxGeometry(1000, 500, 100));
      const aligned = new THREE.Group(); aligned.add(actualObject);
      const binding = normalizeAssetBinding({ equipmentId: equipment.id, scanSlot: { side, index },
        alignmentTransform: { unit: "MM", fitToProxy: true } });
      assert.equal(applyAssetAlignment({ actualObject, aligned }, binding, equipment), true);
      const bounds = new THREE.Box3().setFromObject(aligned);
      assert.ok(Math.abs(bounds.getSize(new THREE.Vector3()).x - 1.16) < 1e-8);
      assert.ok(Math.abs((side === "FRONT" ? bounds.min.x : bounds.max.x) - slot.origin.x) < 1e-8);
      disposeObject3D(aligned);
    }
  }
});

test("좌우 칸막이를 없애도 앞뒤 가운데 칸막이와 층별 선반은 유지한다", () => {
  const equipment = cabinet({ interiorLayout: "SHARED", bodyLayout: "BACK_TO_BACK",
    rear: { doorCount: 3, doorLayout: "STACKED", interiorLayout: "SHARED" } });
  const ids = panels(equipment);
  assert.ok(!ids.includes("front-divider-0"));
  assert.ok(ids.includes("center-divider"));
  assert.ok(ids.includes("rear-shelf-0"));
  assert.ok(ids.includes("rear-shelf-1"));
  assert.equal(getEnclosure(equipment).rear.interiorLayout, "PARTITIONED");
  assert.ok(getEnclosureScanSlot(equipment, 0).dimensions.depth < .4);
});

test("한 공간 양문 구성은 저장 데이터와 ZIP 왕복 후 같은 형상으로 복원된다", async () => {
  const equipment = cabinet({ interiorLayout: "SHARED", rear: { doorCount: 2, doorLayout: "SIDE_BY_SIDE", interiorLayout: "SHARED" } });
  const source = { format: "digital-twin-project", version: 2, project: { id: "P1", layout: {
    equipmentByFloorId: { F1: [equipment] },
  } }, assets: { equipment: [], textures: [], custom: [] } };
  const restored = await decodeProjectFile(await encodeProjectZip(JSON.parse(JSON.stringify(source)), () => {}), () => {});
  const imported = restored.project.layout.equipmentByFloorId.F1[0];
  assert.deepEqual(getEnclosure(imported), getEnclosure(equipment));
  assert.deepEqual(panels(imported), panels(equipment));
  assert.ok(!panels(imported).some((id) => id.includes("divider")));
});

test("좌우 문과 상하 문 모두 내부 분할 방향·칸 수를 독립적으로 지정한다", () => {
  for (const [doorLayout, layout, panelKind] of [["SIDE_BY_SIDE", "STACKED", "shelf"], ["STACKED", "SIDE_BY_SIDE", "divider"]]) {
    const original = cabinet({ doorLayout });
    const equipment = cabinet({ doorLayout, interiorPartition: { layout, count: 3 } });
    const ids = panels(equipment).filter((id) => /shelf|divider/.test(id));
    assert.deepEqual(ids, [`front-${panelKind}-0`, `front-${panelKind}-1`]);
    for (const index of [0, 1]) assert.deepEqual(getEnclosureDoor(equipment, index), getEnclosureDoor(original, index));
    const interior = getEnclosureInterior(equipment);
    assert.equal(interior.cells.length, 3);
    for (const cell of interior.cells) {
      assert.ok(Math.abs(cell[layout === "STACKED" ? "height" : "width"] - (layout === "STACKED" ? 1.96 : 1.16) / 3) < 1e-8);
    }
    const restored = { ...equipment, enclosure: { ...equipment.enclosure, interiorPartition: null } };
    assert.deepEqual(panels(restored), panels(original));
    assert.deepEqual(getEnclosureScanSlot(restored, 1), getEnclosureScanSlot(original, 1));
  }
});

test("독립 칸막이는 문 하나에서도 작동하고 앞뒤 분할과 가운데 벽을 유지한다", () => {
  const equipment = cabinet({ doorCount: 1, bodyLayout: "BACK_TO_BACK", frontDepthRatio: .6,
    interiorPartition: { layout: "STACKED", count: 3 },
    rear: { doorCount: 2, doorLayout: "STACKED", interiorPartition: { layout: "SIDE_BY_SIDE", count: 2 } } });
  const ids = panels(equipment);
  for (const id of ["center-divider", "front-shelf-0", "front-shelf-1", "rear-divider-0"]) assert.ok(ids.includes(id));
  const object = generateEnclosure(equipment, { edgeColor: "#000000", sceneTheme: "light" });
  object.traverse((child) => {
    const id = child.userData.enclosurePanel;
    if (id === "front-shelf-0") {
      assert.ok(Math.abs(child.geometry.parameters.depth - .74 * .6) < 1e-8);
      assert.ok(Math.abs(child.position.y - (.02 + 1.96 / 3)) < 1e-8);
    }
    if (id === "rear-divider-0") {
      assert.ok(Math.abs(child.geometry.parameters.depth - .74 * .4) < 1e-8);
      assert.ok(Math.abs(child.position.x) < 1e-8);
    }
  });
  disposeObject3D(object);
  equipment.enclosure.rear.interiorPartition = { layout: "SHARED" };
  assert.ok(!panels(equipment).includes("rear-divider-0"));
  assert.ok(panels(equipment).includes("center-divider"));
});

test("독립 내부 분할의 문별 스캔은 전체 내부 좌표를 사용하며 정합·센서 좌표가 왕복된다", () => {
  const equipment = cabinet({ doorLayout: "STACKED", interiorPartition: { layout: "SIDE_BY_SIDE", count: 3 },
    rear: { doorCount: 2, doorLayout: "SIDE_BY_SIDE", interiorPartition: { layout: "STACKED", count: 2 } } });
  for (const side of ["FRONT", "REAR"]) {
    for (const index of [0, 1]) {
      const slot = getEnclosureScanSlot(equipment, index, side);
      assert.equal(slot.id, `${side}:${index}`);
      assert.deepEqual(slot.dimensions, { width: 1.16, height: 1.96, depth: .76 });
      assert.deepEqual(slot.origin, getEnclosureScanSlot(equipment, 0, side).origin);
      const local = { x: 1, y: 1.5, z: -.1 };
      const restored = modelToScanSlot(scanSlotToModel(local, slot), slot);
      for (const axis of ["x", "y", "z"]) assert.ok(Math.abs(restored[axis] - local[axis]) < 1e-8);
      const actualObject = new THREE.Mesh(new THREE.BoxGeometry(1000, 500, 100));
      const aligned = new THREE.Group(); aligned.add(actualObject);
      assert.equal(applyAssetAlignment({ actualObject, aligned }, normalizeAssetBinding({ equipmentId: equipment.id,
        scanSlot: { side, index }, alignmentTransform: { unit: "MM", fitToProxy: true } }), equipment), true);
      assert.ok(Math.abs(new THREE.Box3().setFromObject(aligned).getSize(new THREE.Vector3()).x - 1.16) < 1e-8);
      disposeObject3D(aligned);
    }
  }
});

test("독립 칸막이 설정에서 문 높이를 바꾸면 다른 문 높이와 내부 분할 선택을 유지한다", () => {
  const equipment = cabinet({ doorLayout: "STACKED", interiorPartition: { layout: "SIDE_BY_SIDE", count: 3 } });
  const previous = getEnclosureDoor(equipment, 1).height;
  const changes = resizeEnclosureDoor(equipment, "FRONT", 0, .9);
  const changed = { ...equipment, enclosure: { ...equipment.enclosure, ...changes } };
  assert.ok(Math.abs(getEnclosureDoor(changed, 0).height - .9) < 1e-8);
  assert.ok(Math.abs(getEnclosureDoor(changed, 1).height - previous) < 1e-8);
  assert.deepEqual(getEnclosure(changed).interiorPartition, { layout: "SIDE_BY_SIDE", count: 3 });
});

test("독립 내부 분할은 JSON·ZIP 왕복 후 앞뒤 형상과 스캔 기준을 복원한다", async () => {
  const equipment = cabinet({ interiorPartition: { layout: "STACKED", count: 3 },
    rear: { doorCount: 2, doorLayout: "STACKED", interiorPartition: { layout: "SIDE_BY_SIDE", count: 4 } } });
  const source = { format: "digital-twin-project", version: 2, project: { id: "P1", layout: {
    equipmentByFloorId: { F1: [equipment] },
  } }, assets: { equipment: [], textures: [], custom: [] } };
  const restored = await decodeProjectFile(await encodeProjectZip(JSON.parse(JSON.stringify(source)), () => {}), () => {});
  const imported = restored.project.layout.equipmentByFloorId.F1[0];
  assert.deepEqual(getEnclosure(imported), getEnclosure(equipment));
  assert.deepEqual(panels(imported), panels(equipment));
  assert.deepEqual(getEnclosureScanSlot(imported, 1, "REAR"), getEnclosureScanSlot(equipment, 1, "REAR"));
  assert.equal(getEnclosure(cabinet({ interiorPartition: { layout: "UNKNOWN", count: 3 } })).interiorPartition, null);
  assert.equal(getEnclosure(cabinet({ interiorPartition: { layout: "STACKED", count: 99 } })).interiorPartition.count, 5);
});

test("문 하나 뒤의 두 내부 공간은 문 수·배치와 무관한 두 스캔 기준을 갖는다", () => {
  const equipment = cabinet({ doorCount: 1, interiorPartition: { layout: "STACKED", count: 2 } });
  const spaces = getEnclosureInteriorScanEntries(equipment);
  assert.deepEqual(spaces.map((slot) => slot.label), ["앞 · 아래 공간", "앞 · 위 공간"]);
  assert.equal(getEnclosureScanSlot(equipment, 1), null);
  for (const [index, y] of [[0, .02], [1, 1.01]]) {
    const slot = getEnclosureScanSlot(equipment, index, "FRONT", "INTERIOR");
    assert.deepEqual(slot.dimensions, { width: 1.16, height: .97, depth: .76 });
    assert.ok(Math.abs(slot.origin.y - y) < 1e-8);
  }
  for (const doorCount of [1, 2, 4]) for (const doorLayout of ["STACKED", "SIDE_BY_SIDE"])
    assert.deepEqual(getEnclosureInteriorScanEntries({ ...equipment, enclosure: { ...equipment.enclosure, doorCount, doorLayout } }), spaces);
});

test("공유 공간은 중복 등록하지 않고 앞뒤 분리 공간·교차 칸막이는 실제 칸 수만큼 등록한다", () => {
  assert.equal(getEnclosureInteriorScanEntries(cabinet({ interiorLayout: "SHARED" })).length, 1);
  const both = cabinet({ bodyLayout: "BACK_TO_BACK", doorCount: 1, interiorPartition: { layout: "STACKED", count: 3 },
    rear: { doorCount: 1, interiorPartition: { layout: "SIDE_BY_SIDE", count: 2 } } });
  assert.deepEqual(getEnclosureInteriorScanEntries(both).map((slot) => slot.side), ["FRONT", "FRONT", "FRONT", "REAR", "REAR"]);
  const grid = cabinet({ interiorPartition: { layout: "STACKED", count: 2 },
    rear: { doorCount: 1, interiorPartition: { layout: "SIDE_BY_SIDE", count: 3 } } });
  const spaces = getEnclosureInteriorScanEntries(grid);
  assert.equal(spaces.length, 6);
  assert.ok(spaces.every((slot) => slot.side === "FRONT"));
  assert.equal(normalizeAssetBinding({ scanSlot: { kind: "INTERIOR", side: "FRONT", index: 5 } }).scanSlot.index, 5);
  assert.equal(normalizeAssetBinding({ scanSlot: { side: "FRONT", index: 5 } }).scanSlot, null);
  assert.equal(normalizeAssetBinding({ scanSlot: { kind: "UNKNOWN", side: "FRONT", index: 0 } }).scanSlot, null);
  assert.equal(getEnclosureScanSlot(grid, 0, "FRONT", "UNKNOWN"), null);
});

test("공간별 스캔은 각 칸 내부에 맞춰 정합되고 서버 기준좌표도 같은 위치를 복원한다", () => {
  const equipment = cabinet({ doorCount: 1, bodyLayout: "BACK_TO_BACK", interiorPartition: { layout: "STACKED", count: 2 },
    rear: { doorCount: 1, interiorPartition: { layout: "SIDE_BY_SIDE", count: 2 } } });
  const bindings = getEnclosureInteriorScanEntries(equipment).map(({ kind, side, index }) => createEquipmentAssetBinding(equipment.id,
    { name: `scan-${side}-${index}.obj`, sourceKey: `/scan-${side}-${index}.obj`, assetType: "OBJ" },
    { scanSlot: { kind, side, index }, alignmentTransform: { unit: "M", fitDimension: "EXACT" } }));
  for (const binding of bindings) {
    const { side, index, kind } = binding.scanSlot;
    const slot = getEnclosureScanSlot(equipment, index, side, kind);
    const actualObject = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    const aligned = new THREE.Group(); aligned.add(actualObject);
    assert.equal(applyAssetAlignment({ actualObject, aligned }, binding, equipment), true);
    const bounds = new THREE.Box3().setFromObject(aligned), size = bounds.getSize(new THREE.Vector3());
    for (const [axis, dimension] of [["x", "width"], ["y", "height"], ["z", "depth"]]) assert.ok(Math.abs(size[axis] - slot.dimensions[dimension]) < 1e-8);
    assert.ok(Math.abs(bounds.min.y - slot.origin.y) < 1e-8);
    const position = [.1, .1, -.1];
    const result = resultPositionToModel({ equipmentId: equipment.id, coordinateSpace: "SCAN_SLOT", scanSlot: binding.scanSlot, position }, equipment);
    assert.deepEqual(result, Object.values(scanSlotToModel(position, slot)));
    disposeObject3D(aligned);
  }
  for (const scan of modelReference(equipment, bindings).scanAssets) {
    assert.equal(scan.scanSlot.kind, "INTERIOR");
    assert.equal(scan.slotFrame.kind, "INTERIOR");
    assert.match(scan.slotFrame.id, /:INTERIOR:/);
  }
});

test("빈 공간은 스캔 없이 진행하고 등록한 스캔의 연결과 기존 파일은 보존한다", async () => {
  const equipment = { ...cabinet({ doorCount: 1, interiorPartition: { layout: "STACKED", count: 2 } }), metadata: { modelComposition: "BOTH" } };
  equipment.metadata.coordinateFrame = createEquipmentCoordinateFrame(equipment, { x: 0, y: 0, z: 0 }, 0);
  const create = (index, kind) => createEquipmentAssetBinding(equipment.id, { name: "scan.obj", sourceKey: "/scan.obj", assetType: "OBJ" },
    { scanSlot: { side: "FRONT", index, ...(kind ? { kind } : {}) } });
  const legacy = create(0), lower = create(0, "INTERIOR"), upper = create(1, "INTERIOR");
  assert.equal(getSetupStepValidation("SCAN", { equipment, assets: [] }), null);
  assert.equal(getSetupStepValidation("SCAN", { equipment, assets: [legacy] }), null);
  assert.equal(getSetupStepValidation("SCAN", { equipment, assets: [legacy, lower] }), null);
  assert.equal(getSetupStepValidation("SCAN", { equipment, assets: [{ ...lower, status: "MISSING" }] }).target, "model-files");
  const assets = [legacy, lower, upper];
  assert.equal(getSetupStepValidation("SCAN", { equipment, assets }), null);
  assert.deepEqual(equipmentScanBindings(equipment, assets).map((scan) => scan.id), [lower.id, upper.id]);
  assert.equal(scanBindingForSlot(assets, equipment.id, { side: "FRONT", index: 0 }).id, legacy.id);
  assert.equal(scanBindingForSlot(assets, equipment.id, { kind: "INTERIOR", side: "FRONT", index: 0 }).id, lower.id);
  const source = { format: "digital-twin-project", version: 2, project: { id: "P1", layout: {
    equipmentByFloorId: { F1: [equipment] }, equipmentAssetBindings: assets,
  } }, assets: { equipment: [], textures: [], custom: [] } };
  const restored = await decodeProjectFile(await encodeProjectZip(JSON.parse(JSON.stringify(source)), () => {}), () => {});
  assert.deepEqual(restored.project.layout.equipmentAssetBindings.map((scan) => normalizeAssetBinding(scan).scanSlot), assets.map((scan) => scan.scanSlot));
  for (const partial of [[], [lower]]) {
    source.project.layout.equipmentAssetBindings = partial;
    const decoded = await decodeProjectFile(await encodeProjectZip(JSON.parse(JSON.stringify(source)), () => {}), () => {});
    const layout = decoded.project.layout;
    assert.equal(layout.equipmentAssetBindings.length, partial.length, "빈 공간에 파일 연결을 만들지 않는다");
    assert.equal(getSetupStepValidation("SCAN", { equipment: layout.equipmentByFloorId.F1[0], assets: layout.equipmentAssetBindings }), null);
  }
  equipment.enclosure.interiorPartition = { layout: "SHARED", count: 1 };
  assert.match(getSetupStepValidation("SCAN", { equipment, assets }).message, /연결된 공간/);
});
