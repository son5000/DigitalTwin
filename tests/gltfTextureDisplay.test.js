import test from "node:test";
import assert from "node:assert/strict";
import { prepareGltfDisplayTextures } from "../src/features/digitalTwin/editor/three/gltfTextureDisplay.js";

test("large display textures are resized once without changing texture settings", () => {
  const texture = { isTexture: true, image: { width: 4096, height: 2048 }, flipY: false, colorSpace: "srgb" };
  const material = { map: texture };
  const root = { traverse: (visit) => { visit({ material }); visit({ material }); } };
  let draws = 0;
  prepareGltfDisplayTextures(root, () => ({ getContext: () => ({ drawImage: () => { draws++; } }) }));
  assert.equal(draws, 1);
  assert.equal(texture.image.width, 2048);
  assert.equal(texture.image.height, 1024);
  assert.equal(texture.flipY, false);
  assert.equal(texture.colorSpace, "srgb");
  assert.equal(texture.needsUpdate, true);
});

test("numeric and compressed textures and failed canvas draws retain the original", () => {
  const image = { width: 4096, height: 4096 };
  const textures = [
    { isTexture: true, isDataTexture: true, image },
    { isTexture: true, isCompressedTexture: true, image },
    { isTexture: true, image },
  ];
  prepareGltfDisplayTextures({ traverse: (visit) => visit({ material: textures.map((map) => ({ map })) }) },
    () => ({ getContext: () => ({ drawImage: () => { throw new Error("unsupported"); } }) }));
  assert.ok(textures.every((texture) => texture.image === image));
});
