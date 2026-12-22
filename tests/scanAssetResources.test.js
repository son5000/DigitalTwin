import assert from "node:assert/strict";
import test from "node:test";
import { findScanFile, inspectScanResources, parseMtlTexture, prepareScanUpload } from "../src/features/digitalTwin/editor/model/scanAssetResources.js";
import { parseScanSource } from "../src/features/digitalTwin/editor/three/scanParser.worker.js";
import { saveEquipmentScanFiles } from "../src/features/digitalTwin/editor/api/equipmentScanUpload.js";
import { createEquipmentAssetBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { localMtlText } from "../src/features/digitalTwin/editor/three/scanMaterials.js";
import { encodeProjectZip, decodeProjectFile } from "../src/features/portal/projects/projectBundleFiles.js";

const obj = (mtl = "", uv = true) => `${mtl ? `mtllib ${mtl}\n` : ""}v 0 0 0\nv 1 0 0\nv 0 1 0\n${uv ? "vt 0 0\nvt 1 0\nvt 0 1\n" : ""}usemtl paint\nf ${uv ? "1/1 2/2 3/3" : "1 2 3"}\n`;
const ply = (texture = "", uv = true, faces = true) => `ply\nformat ascii 1.0\n${texture ? `comment TextureFile ${texture}\n` : ""}element vertex 3\nproperty float x\nproperty float y\nproperty float z\n${faces ? `element face 1\nproperty list uchar int vertex_indices\n${uv ? "property list uchar float texcoord\n" : ""}` : ""}end_header\n0 0 0\n1 0 0\n0 1 0\n${faces ? `3 0 1 2${uv ? " 6 0 0 1 0 0 1" : ""}\n` : ""}`;
function file(path, text = "image") {
  const value = new File([text], path.split("/").at(-1));
  Object.defineProperty(value, "webkitRelativePath", { value: path });
  return value;
}

test("OBJ·PLY 단독과 이미지 동시 등록을 구분하며 모델 파일은 항상 필수다", async () => {
  for (const [name, text] of [["model.obj", obj()], ["model.ply", ply()]]) {
    const alone = await prepareScanUpload([file(name, text)]);
    assert.equal(alone.record.files.length, 1);
    assert.equal(alone.bindingChanges.usageType, "MODEL");
    const together = await prepareScanUpload([file("ColorMapping.PNG"), file(name, text)]);
    assert.equal(together.primary.name, name);
    assert.equal(together.bindingChanges.textureSourceKey, "ColorMapping.PNG");
  }
  for (const files of [[file("color.png")], [file("model.mtl", "newmtl paint")], [file("model.mtl"), file("color.png")]]) {
    await assert.rejects(prepareScanUpload(files), /먼저 OBJ 또는 PLY/);
  }
});

test("OBJ 참조 MTL과 여러 이미지의 경로·대소문자·공백을 실제 참조로 연결한다", async () => {
  const prepared = await prepareScanUpload([
    file("scan/model.obj", obj('"../materials/Panel Paint.mtl" second.mtl')),
    file("materials/Panel Paint.mtl", "newmtl paint\nmap_Kd -s 1 1 1 ../textures/Color Map.PNG\nmap_Bump -bm 0.5 ../textures/normal.png"),
    file("scan/second.mtl", "newmtl trim\nmap_Kd ../textures/trim.png"),
    file("textures/Color Map.PNG"), file("textures/normal.png"), file("textures/trim.png"), file("wrong.mtl", "newmtl wrong"),
  ]);
  assert.deepEqual(prepared.resources.materials.map((value) => value.file.name), ["Panel Paint.mtl", "second.mtl"]);
  assert.equal(prepared.resources.usedImages.length, 3);
  assert.deepEqual(prepared.resources.warnings, []);
  assert.equal(prepared.bindingChanges.relatedSourceKey, "materials/Panel Paint.mtl");
});

test("PLY TextureFile 참조가 여러 이미지 중 같은 이름 추정보다 우선한다", async () => {
  const prepared = await prepareScanUpload([file("model.ply", ply("ColorMapping.png")), file("model.png"), file("ColorMapping.png")]);
  assert.equal(prepared.bindingChanges.textureSourceKey, "ColorMapping.png");
  assert.deepEqual(prepared.resources.warnings, []);
});

test("같은 줄의 복수 MTL 경로를 각각 탐색하고 평탄화된 파일도 모두 복원한다", async () => {
  for (const flattened of [false, true]) {
    const path = (value) => flattened ? value.split("/").at(-1) : value;
    const prepared = await prepareScanUpload([
      file("scan/model.obj", obj("../materials/paint.mtl ../materials/trim.mtl")),
      file(path("materials/paint.mtl"), "newmtl paint\nmap_Kd ../textures/paint.png"),
      file(path("materials/trim.mtl"), "newmtl trim\nmap_Kd ../textures/trim.png"),
      file(path("textures/paint.png")), file(path("textures/trim.png")),
    ]);
    const { objInfo } = await parseScanSource({ type: "OBJ", blob: prepared.primary.blob });
    const withoutRescan = { ...prepared.primary, blob: { stream: () => assert.fail("unexpected OBJ re-read") } };
    const references = {
      materialReference: prepared.bindingChanges.relatedSourceKey,
      textureReference: prepared.bindingChanges.textureSourceKey,
    };
    const scene = await inspectScanResources(prepared.record.files, withoutRescan, { ...references, objInfo });
    const panel = await inspectScanResources(prepared.record.files, { ...withoutRescan }, references);
    for (const resources of [prepared.resources, scene, panel]) {
      assert.deepEqual(resources.materials.map(({ file }) => file.name), ["paint.mtl", "trim.mtl"]);
      assert.deepEqual(resources.usedImages.map((file) => file.name), ["paint.png", "trim.png"]);
      assert.deepEqual(resources.warnings, []);
    }
  }
});

test("단일 MTL의 공백·인용부호·basename fallback을 유지한다", async () => {
  for (const reference of ["../materials/paint.mtl", "../materials/Panel Paint.mtl", '"../materials/Panel Paint.mtl"']) {
    const name = reference.includes("Panel") ? "Panel Paint.mtl" : "paint.mtl";
    const prepared = await prepareScanUpload([
      file("model.obj", obj(reference)), file(name, "newmtl paint\nmap_Kd textures/color.png"), file("color.png"),
    ]);
    assert.deepEqual(prepared.resources.materials.map(({ file }) => file.name), [name]);
    assert.deepEqual(prepared.resources.usedImages.map((file) => file.name), ["color.png"]);
    assert.deepEqual(prepared.resources.warnings, []);
  }
});

test("복수 MTL 중 basename이 중복되면 경고하고 다른 참조는 계속 연결한다", async () => {
  const prepared = await prepareScanUpload([
    file("model.obj", obj("missing/paint.mtl materials/trim.mtl")),
    file("a/paint.mtl", "newmtl wrong"), file("b/paint.mtl", "newmtl wrong"),
    file("materials/trim.mtl", "newmtl trim\nmap_Kd trim.png"), file("trim.png"),
  ]);
  assert.deepEqual(prepared.resources.materials.map(({ file }) => file.name), ["trim.mtl"]);
  assert.deepEqual(prepared.resources.usedImages.map((file) => file.name), ["trim.png"]);
  assert.deepEqual(prepared.resources.warnings, ["재질 파일 누락: missing/paint.mtl"]);
});

test("PLY 참조 이름과 달라도 함께 등록한 이미지가 한 개면 즉시 연결한다", async () => {
  const prepared = await prepareScanUpload([file("texture.png"), file("model.ply", ply("ColorMapping.png"))]);
  assert.equal(prepared.bindingChanges.textureSourceKey, "texture.png");
  assert.equal(prepared.resources.texture.name, "texture.png");
  assert.deepEqual(prepared.resources.warnings, []);
  const reopened = await inspectScanResources(prepared.record.files, prepared.primary, { textureReference: prepared.bindingChanges.textureSourceKey });
  assert.equal(reopened.texture.name, "texture.png");
  const disabled = await inspectScanResources(prepared.record.files, prepared.primary, { textureReference: null });
  assert.equal(disabled.texture, null);
});

test("PLY만 먼저 등록한 뒤 다른 이름의 이미지 한 개를 추가해도 자동 연결한다", async () => {
  const first = await prepareScanUpload([file("model.ply", ply("ColorMapping.png"))]);
  assert.equal(first.bindingChanges.textureSourceKey, null);
  assert.match(first.bindingChanges.errorMessage, /ColorMapping.png/);
  const appended = await prepareScanUpload([file("texture.png")], { previousRecord: first.record, relatedOnly: true });
  assert.equal(appended.bindingChanges.textureSourceKey, "texture.png");
  assert.deepEqual(appended.resources.warnings, []);
  assert.equal(appended.primary.blob, first.primary.blob);
});

test("PLY 참조가 누락되고 이미지가 여러 개면 임의로 선택하지 않고 선택을 안내한다", async () => {
  const missing = await prepareScanUpload([file("model.ply", ply("ColorMapping.png")), file("model.png"), file("other.png")]);
  assert.equal(missing.bindingChanges.textureSourceKey, null);
  assert.match(missing.bindingChanges.errorMessage, /ColorMapping.png/);
  assert.match(missing.bindingChanges.errorMessage, /사용할 색상 이미지/);
  const manual = await inspectScanResources(missing.record.files, missing.primary, { textureReference: "other.png" });
  assert.equal(manual.texture.name, "other.png");
});

test("MTL·이미지를 따로 추가해도 모델 원본과 기존 파일이 유지되고 새 자산으로 저장된다", async () => {
  const first = await prepareScanUpload([file("scan/model.obj", obj("../materials/paint.mtl"))]);
  const second = await prepareScanUpload([file("materials/paint.mtl", "newmtl paint\nmap_Kd ../textures/color.png")], { previousRecord: first.record, relatedOnly: true });
  const third = await prepareScanUpload([file("textures/color.png", "old")], { previousRecord: second.record });
  assert.equal(third.primary.blob, first.primary.blob);
  assert.equal(third.record.files.length, 3);
  assert.deepEqual(third.resources.warnings, []);
  const replace = await prepareScanUpload([file("color.png", "new")], { previousRecord: third.record });
  assert.equal(replace.record.files.length, 3);
  assert.equal(findScanFile(replace.record.files, "textures/color.png").path, "textures/color.png");
  assert.equal(await findScanFile(replace.record.files, "textures/color.png").blob.text(), "new");
  assert.equal(await findScanFile(third.record.files, "textures/color.png").blob.text(), "old");
  assert.notEqual(replace.record.id, third.record.id);
  assert.equal(Object.hasOwn(replace.bindingChanges, "alignmentTransform"), false);
  assert.equal(Object.hasOwn(replace.bindingChanges, "scanSlot"), false);
});

test("서로 다른 폴더의 같은 이미지 이름을 임의로 연결하지 않는다", () => {
  const files = [{ name: "color.png", path: "a/color.png" }, { name: "color.png", path: "b/color.png" }];
  assert.equal(findScanFile(files, "color.png"), null);
  assert.equal(findScanFile(files, "../a/color.png", "m/model.mtl"), files[0]);
});

test("다중 모델은 명시한 모델만 등록하고 관련 파일은 함께 보관한다", async () => {
  const files = [file("one.obj", obj()), file("two.ply", ply()), file("color.png")];
  await assert.rejects(prepareScanUpload(files), /모델을 선택/);
  const prepared = await prepareScanUpload(files, { primaryFilePath: "two.ply" });
  assert.equal(prepared.primary.name, "two.ply");
  assert.deepEqual(prepared.record.files.map((value) => value.name), ["two.ply", "color.png"]);
  await assert.rejects(prepareScanUpload([file("one.obj", obj())], { relatedOnly: true }), /모델 변경/);
});

test("누락 MTL·이미지, UV 없는 모델, 실제 점군은 파일을 보존하고 안내한다", async () => {
  const missing = await prepareScanUpload([file("model.obj", obj("absent.mtl"))]);
  assert.match(missing.bindingChanges.errorMessage, /absent.mtl/);
  const noUv = await prepareScanUpload([file("model.obj", obj("", false)), file("color.png")]);
  assert.match(noUv.bindingChanges.errorMessage, /UV/);
  const cloud = await prepareScanUpload([file("model.ply", ply("", false, false)), file("unused.mtl"), file("color.png")]);
  assert.equal(cloud.bindingChanges.usageType, "POINT_CLOUD");
  assert.match(cloud.bindingChanges.errorMessage, /PLY는 MTL/);
  assert.match(cloud.bindingChanges.errorMessage, /정점 색상/);
});

test("MTL 옵션을 보존하고 누락된 맵은 로딩 전에 제거한다", () => {
  assert.deepEqual(parseMtlTexture('-s 1 2 1 -o 0 0 0 "Color Map.png"'), { options: "-s 1 2 1 -o 0 0 0", reference: "Color Map.png" });
  const result = localMtlText("newmtl paint\nKd 1 0 0\nmap_Kd -s 1 1 1 color.png\nmap_Bump missing.png", "paint.mtl", (ref) => ref === "color.png" ? "blob:color" : null);
  assert.match(result, /Kd 1 0 0/);
  assert.match(result, /map_Kd -s 1 1 1 blob:color/);
  assert.doesNotMatch(result, /missing.png/);
});

test("저장 서비스와 ZIP 왕복에서 전체 파일 세트·연결·정합 정보를 보존한다", async () => {
  const records = new Map();
  const repository = { async get(id) { return records.get(id); }, async put(value) { records.set(value.id, value); } };
  const first = await saveEquipmentScanFiles({ equipmentId: "cabinet", files: [file("model.ply", ply("color.png"))], repository });
  const binding = createEquipmentAssetBinding("cabinet", first.bindingChanges, { ...first.bindingChanges, id: "binding", scanSlot: { side: "FRONT", index: 0, kind: "INTERIOR" }, alignmentTransform: { position: { x: 1, y: 2, z: 3 } } });
  const second = await saveEquipmentScanFiles({ equipmentId: "cabinet", files: [file("color.png")], existingBinding: binding, repository });
  const updated = { ...binding, ...second.bindingChanges };
  assert.equal(updated.id, binding.id);
  assert.deepEqual(updated.alignmentTransform, binding.alignmentTransform);
  assert.deepEqual(updated.scanSlot, binding.scanSlot);
  const payload = { format: "digital-twin-project", version: 2, project: { layout: { equipmentAssetBindings: [updated] } }, assets: { equipment: [second.record], textures: [] } };
  const decoded = await decodeProjectFile(await encodeProjectZip(payload), () => {});
  assert.deepEqual(decoded.project.layout.equipmentAssetBindings[0], updated);
  assert.equal(decoded.assets.equipment[0].files.length, 2);
  assert.equal(await decoded.assets.equipment[0].files[1].blob.text(), "image");
  await assert.rejects(saveEquipmentScanFiles({ equipmentId: "other", files: [file("color.png")], existingBinding: binding, repository }), /설비를 다시 선택/);
});
