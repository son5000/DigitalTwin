import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import * as THREE from "three";
import { equipmentTextureFaces, setFaceTexture } from "../src/features/digitalTwin/editor/model/equipmentFaceTextures.js";

const box = { id: "box", dimensions: { width: 2, height: 2, depth: 1 }, metadata: {} };
const withImage = (item, face, id) => ({ ...item, ...setFaceTexture(item, face, id) });

test("shape and cabinet surfaces use separate keys, setting and clearing only the chosen face", () => {
  assert.deepEqual(equipmentTextureFaces(box).map((f) => f.id), ["FRONT", "BACK", "LEFT", "RIGHT", "TOP", "BOTTOM"]);
  const first = withImage(box, "FRONT", "one");
  const second = withImage(first, "RIGHT", "two");
  assert.deepEqual(withImage(second, "RIGHT", null), first);
  assert.deepEqual(first.metadata.faceTextures, { FRONT: { textureAssetId: "one" } });
  const cabinet = { ...box, enclosure: { enabled: true, doorCount: 2 } };
  const ids = equipmentTextureFaces(cabinet).map((f) => f.id);
  for (const face of ["door-0-inside", "door-1-outside", "front-doors-outside", "left-outside", "right"]) assert.ok(ids.includes(face), face);
  assert.ok(!ids.includes("FRONT"));
});

test("defaults stay below partial live frames, survive expiry, and follow moving cabinet doors", async () => {
  const vite = await createServer({ configFile: false, envDir: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } } });
  const load = (path) => vite.ssrLoadModule("/src/features/digitalTwin/editor/" + path + ".js");
  const prev = THREE.TextureLoader.prototype.load;
  const host = new THREE.Group();
  let projection, dispose;
  try {
    const { textureAssetRepository } = await load("api/textureAssetRepository");
    const { applyEquipmentFaceTextures } = await load("three/equipmentFaceTextures");
    const { applyUserTextureToObject } = await load("three/userTextureRuntime");
    const { createPresetMaterial, getPresetMaterialCacheStats } = await load("three/presetMaterial");
    const { bindSensorProjectionLayer, projectionMeshes } = await load("three/sensorProjectionLayer");
    const { generateEnclosure, updateEnclosureDoors } = await load("generators/EnclosureGenerator");
    dispose = (await load("three/disposeObject3D")).disposeObject3D;
    textureAssetRepository.get = async (id) => ({ id, blob: new Blob(["image"]) });
    THREE.TextureLoader.prototype.load = (url, accept) => accept(new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1));
    const item = withImage(box, "FRONT", "front-image");
    const proxy = new THREE.Group(), mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), new THREE.MeshBasicMaterial());
    mesh.position.y = 1; proxy.add(mesh); host.add(proxy);
    await applyEquipmentFaceTextures(proxy, item);
    const base = mesh.children[0];
    assert.equal(base.visible, true);
    assert.equal(projectionMeshes(proxy).length, 1);
    const uv = new THREE.Vector3(0, 0, 0.5).applyMatrix4(base.material.uniforms.uvMatrix.value);
    assert.deepEqual(uv.toArray(), [.5, .5, 0]);
    const sensor = { id: "camera", name: "test", equipmentIds: ["box"], placementMode: "IMAGE_ONLY",
      textureProjection: { enabled: true, target: "PROXY", kind: "VISION", imagePlane: "FRONT",
        targetRegion: { x: .25, y: .25, width: .5, height: .5 } } };
    const now = Date.now();
    const options = { now, continuousVision: true, textures: [{ bindingId: "camera", kind: "VISION",
      measuredAt: new Date(now).toISOString(), quality: "GOOD", url: "https://example.com/live.jpg" }] };
    projection = bindSensorProjectionLayer({ renderer: {}, renderedEquipment: new Map([["box", { object: host, proxy, item }]]),
      markers: new Map(), getOptions: () => options, getSensors: () => [sensor] });
    projection.update();
    const live = mesh.children[1];
    assert.ok(live.visible && base.visible && live.renderOrder > base.renderOrder);
    for (const layer of [base, live]) {
      assert.equal(layer.material.lights, false);
      assert.equal(layer.material.toneMapped, false);
      assert.equal(layer.material.fog, false);
      assert.equal(layer.material.depthTest, true);
      assert.equal(layer.material.depthWrite, false);
      assert.match(layer.material.vertexShader, /#include <project_vertex>/);
    }
    assert.ok(new THREE.Vector3(-.9, 1, .5).applyMatrix4(live.material.uniforms.projectorMatrix.value).x < 0);
    options.now += 86400000;
    projection.update();
    assert.ok(!live.visible && base.visible);
    const cabinet = withImage(withImage({ ...box, enclosure: { enabled: true, doorCount: 2 } },
      "front-doors-outside", "overall"), "door-0-outside", "panel");
    const doors = generateEnclosure(cabinet, { edgeColor: "#555555" });
    host.add(doors);
    await applyEquipmentFaceTextures(doors, cabinet);
    const panels = projectionMeshes(doors).map(({ object }) => object).filter((obj) => /^door-/.test(obj.userData.enclosurePanel));
    const layers = (panel) => panel.children.filter((o) => o.userData.faceTexture);
    assert.deepEqual(panels.map((p) => layers(p).length), [2, 1]);
    const [whole, individual] = layers(panels[0]);
    assert.ok(whole.renderOrder < individual.renderOrder && individual.visible);
    assert.ok(panels[0].material.isMeshPhysicalMaterial);
    assert.ok(individual.material.uniforms.imageMap.value.isTexture);
    const before = individual.matrixWorld.clone();
    updateEnclosureDoors(doors, { ...cabinet, enclosure: { ...cabinet.enclosure, doors: [{ open: true, angle: 90 }] } });
    assert.ok(!before.equals(individual.matrixWorld));
    assert.equal(individual.parent, panels[0]);

    const refs = getPresetMaterialCacheStats().activeReferences;
    const equipment = new THREE.Group();
    equipment.userData.domain = "EQUIPMENT";
    for (const slot of ["body", "handle"]) {
      const part = new THREE.Mesh(new THREE.BoxGeometry(), createPresetMaterial({ metalness: 1, opacity: 0.7 }));
      part.userData.materialSlot = slot;
      equipment.add(part);
    }
    const [body, handle] = equipment.children;
    const original = handle.material;
    assert.equal(body.material, original);
    await applyUserTextureToObject(equipment, { textureAssetId: "front-image", target: "SLOT:body" });
    assert.ok(body.material.isMeshBasicMaterial && body.material.map.isTexture);
    assert.equal(body.material.envMap, null);
    assert.equal(body.material.toneMapped, false);
    assert.equal(body.material.opacity, original.opacity);
    assert.equal(handle.material, original);
    assert.ok(original.isMeshPhysicalMaterial && original.envMap);
    dispose(equipment);
    assert.equal(getPresetMaterialCacheStats().activeReferences, refs);
  } finally {
    projection?.dispose(); dispose?.(host); THREE.TextureLoader.prototype.load = prev; await vite.close();
  }
});
