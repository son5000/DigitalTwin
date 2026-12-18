import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { prepareRepresentativeImages, restoreRepresentativeImages } from "../src/features/portal/projects/projectRepresentativeImages.js";

test("large repeated images become one binary asset and round-trip without changing layout or bytes", async () => {
  const original = `data:image/jpeg;base64,${Buffer.alloc(1037620, 91).toString("base64")}`;
  const layout = { metadata: { representativeImage: original }, nested: [{ metadata: { representativeImage: original }, future: [0, false, null] }] };
  const prepared = await prepareRepresentativeImages(layout);
  assert.equal(prepared.textures.length, 1);
  assert.equal(prepared.textures[0].blob.size, 1037620);
  assert.ok(new Blob([JSON.stringify(prepared.layout)]).size < 1024);
  assert.equal(layout.metadata.representativeImage, original);
  assert.deepEqual(await restoreRepresentativeImages(prepared.layout, prepared.textures), layout);
  assert.deepEqual((await prepareRepresentativeImages(layout)).layout, prepared.layout);
  await assert.rejects(restoreRepresentativeImages(prepared.layout, []), /원본 자산/);
  await assert.rejects(restoreRepresentativeImages(prepared.layout, [{ ...prepared.textures[0], blob: new Blob(["altered"]) }]), /해시/);
});

test("legacy URLs and inline images restore unchanged; invalid image data and abort stop preparation", async () => {
  const layout = { children: [{ representativeImage: "https://example.com/image.jpg" }, { representativeImage: "data:image/png;base64,YQ==" }] };
  assert.deepEqual(await restoreRepresentativeImages(layout, []), layout);
  await assert.rejects(prepareRepresentativeImages({ representativeImage: "data:image/png;base64,***" }), /파일 데이터/);
  await assert.rejects(prepareRepresentativeImages(layout, AbortSignal.abort()), { name: "AbortError" });
});
