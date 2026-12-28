import test from "node:test";
import assert from "node:assert/strict";
import { Texture, SRGBColorSpace } from "three";
import { restoreEmbeddedBaseColors } from "../src/features/digitalTwin/editor/three/gltfBaseColorTextures.js";

function fixture() {
  const materials = [{ map: null }, { map: new Texture() }];
  const associations = new Map(materials.map((material, i) => [material, { materials: i }]));
  const parser = {
    associations,
    json: {
      materials: materials.map(() => ({ pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 1 } } })),
      textures: [{ source: 0 }], images: [{ bufferView: 0, mimeType: "image/png" }],
    },
    getDependency: async () => new ArrayBuffer(4),
  };
  return { materials, gltf: { parser, scene: { traverse: (visit) => materials.forEach((material) => visit({ material })) } } };
}

test("embedded base colors are restored even when the loader dropped a map", async () => {
  const { gltf, materials } = fixture();
  const image = { width: 2, height: 2 };
  let decodes = 0;
  await restoreEmbeddedBaseColors(gltf, async () => { decodes++; return image; });
  assert.equal(decodes, 1);
  assert.equal(materials[0].map.image, image);
  assert.equal(materials[0].map.source, materials[1].map.source);
  assert.equal(materials[0].map.channel, 1);
  assert.equal(materials[0].map.colorSpace, SRGBColorSpace);
  assert.equal(materials[0].map.flipY, false);
});

test("a failed embedded image rejects instead of silently showing white", async () => {
  const { gltf, materials } = fixture();
  const original = materials[1].map;
  await assert.rejects(restoreEmbeddedBaseColors(gltf, async () => { throw Error("decode"); }), /색상 텍스처/);
  assert.equal(materials[0].map, null);
  assert.equal(materials[1].map, original);
});
