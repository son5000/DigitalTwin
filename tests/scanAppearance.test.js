import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { DEFAULT_SCAN_APPEARANCE, normalizeScanAppearance } from "../src/features/digitalTwin/editor/model/scanAppearance.js";
import { applyScanAppearance, copyScanAppearance } from "../src/features/digitalTwin/editor/three/scanAppearance.js";
import { createEquipmentAssetBinding, normalizeAssetBinding } from "../src/features/digitalTwin/editor/model/equipmentDetailModel.js";
import { encodeProjectZip, decodeProjectFile } from "../src/features/portal/projects/projectBundleFiles.js";

test("이전 스캔은 원래 표시를 유지하고 화면 보정 값은 허용 범위로 정규화된다", () => {
  assert.deepEqual(normalizeScanAppearance(), DEFAULT_SCAN_APPEARANCE);
  assert.deepEqual(normalizeScanAppearance(null), DEFAULT_SCAN_APPEARANCE);
  assert.deepEqual(normalizeScanAppearance({ brightness: Infinity, shadowLift: -1, contrast: null, saturation: "" }), DEFAULT_SCAN_APPEARANCE);
  assert.deepEqual(normalizeScanAppearance({ brightness: 5, shadowLift: 2, contrast: -1, saturation: "1.4" }), { brightness: 3, shadowLift: 1, contrast: 0, saturation: 1.4 });
  assert.deepEqual(normalizeAssetBinding({ id: "legacy" }).scanAppearance, DEFAULT_SCAN_APPEARANCE);
});

test("스캔별 보정과 정합값은 JSON 정규화와 ZIP 저장·복원 후 유지된다", async () => {
  const bindings = [1, 2].map((index) => createEquipmentAssetBinding("equipment", {}, {
    id: `scan-${index}`, assetId: `asset-${index}`, assetType: "PLY", sourceKey: `part-${index}.ply`,
    scanAppearance: { brightness: index * 1.2, shadowLift: .2, contrast: .8, saturation: 1.1 },
    scanSlot: { side: "FRONT", index: index - 1, kind: "INTERIOR" },
    alignmentTransform: { position: { x: .2, y: .3, z: .4 } },
  }));
  const archive = await encodeProjectZip({ format: "digital-twin-project", version: 2,
    project: { id: "P1", layout: { equipmentAssetBindings: bindings } }, assets: { equipment: [], textures: [], custom: [] }, rois: [] }, () => {});
  const decoded = await decodeProjectFile(archive, () => {});
  assert.deepEqual(decoded.project.layout.equipmentAssetBindings.map(normalizeAssetBinding), bindings);
});

test("메시·점군 보정은 원본 색상·텍스처·투명도를 보존하고 재컴파일 없이 갱신된다", () => {
  for (const [Constructor, shaderName] of [[THREE.MeshStandardMaterial, "standard"], [THREE.MeshPhongMaterial, "phong"], [THREE.MeshBasicMaterial, "basic"], [THREE.PointsMaterial, "points"]]) {
    const texture = new THREE.Texture();
    const material = new Constructor({ map: texture, color: 0x345678, opacity: .7, transparent: true });
    const color = material.color.clone();
    const geometry = new THREE.BufferGeometry();
    const root = new THREE.Group();
    root.add(shaderName === "points" ? new THREE.Points(geometry, material) : new THREE.Mesh(geometry, [material]));
    applyScanAppearance(root, { brightness: 1.5 });
    const version = material.version, key = material.customProgramCacheKey();
    const shader = { fragmentShader: THREE.ShaderLib[shaderName].fragmentShader, uniforms: {} };
    material.onBeforeCompile(shader, {});
    assert.equal(shader.uniforms.scanBrightness.value, 1.5);
    assert.ok(shader.fragmentShader.indexOf("gl_FragColor.rgb = clamp(mix") > shader.fragmentShader.indexOf("#include <colorspace_fragment>"));
    applyScanAppearance(root, { brightness: 2, saturation: 0, shadowLift: .3 });
    assert.equal(shader.uniforms.scanBrightness.value, 2);
    assert.equal(shader.uniforms.scanShadowLift.value, .3);
    assert.equal(shader.uniforms.scanSaturation.value, 0);
    assert.equal(material.version, version);
    assert.equal(material.customProgramCacheKey(), key);
    assert.equal(material.map, texture);
    assert.ok(material.color.equals(color));
    assert.equal(material.opacity, .7);
    assert.equal(root.children[0].geometry, geometry);
    applyScanAppearance(root, DEFAULT_SCAN_APPEARANCE);
    assert.equal(shader.uniforms.scanBrightness.value, 1);
    assert.equal(shader.uniforms.scanShadowLift.value, 0);
  }
});

test("화면 캡처용 재질 복사에도 보정이 유지되고 이후 변경은 원본과 독립적이다", () => {
  const source = new THREE.MeshBasicMaterial();
  applyScanAppearance(new THREE.Mesh(new THREE.BufferGeometry(), source), { brightness: 1.6, contrast: .9 });
  const copy = copyScanAppearance(source, source.clone());
  const shader = { fragmentShader: THREE.ShaderLib.basic.fragmentShader, uniforms: {} };
  copy.onBeforeCompile(shader, {});
  assert.equal(shader.uniforms.scanBrightness.value, 1.6);
  applyScanAppearance(new THREE.Mesh(new THREE.BufferGeometry(), source), { brightness: 2.8 });
  assert.equal(shader.uniforms.scanBrightness.value, 1.6);
});
