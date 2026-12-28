import { Source, SRGBColorSpace, Texture, RepeatWrapping, ClampToEdgeWrapping, MirroredRepeatWrapping,
  NearestFilter, LinearFilter, NearestMipMapNearestFilter, LinearMipMapNearestFilter,
  NearestMipMapLinearFilter, LinearMipMapLinearFilter } from "three";

const wrapping = { 10497: RepeatWrapping, 33071: ClampToEdgeWrapping, 33648: MirroredRepeatWrapping };
const filtering = { 9728: NearestFilter, 9729: LinearFilter, 9984: NearestMipMapNearestFilter,
  9985: LinearMipMapNearestFilter, 9986: NearestMipMapLinearFilter, 9987: LinearMipMapLinearFilter };

// GLTFLoader can resolve a failed image load to null while still returning a
// valid scene. Decode embedded color images independently before showing it.
export async function restoreEmbeddedBaseColors(gltf, decodeImage = decodeColorImage) {
  const parser = gltf.parser;
  const json = parser.json;
  const materials = new Set();
  gltf.scene.traverse((object) => {
    for (const material of [object.material].flat()) if (material) materials.add(material);
  });
  const images = new Map();
  const replaced = new Set();
  const replacements = [];
  try {
    for (const material of materials) {
      const index = parser.associations.get(material)?.materials;
      const info = json.materials?.[index]?.pbrMetallicRoughness?.baseColorTexture;
      const definition = json.textures?.[info?.index];
      const image = json.images?.[definition?.source];
      if (image?.bufferView == null) continue;
      const imageIndex = definition.source;
      if (!images.has(imageIndex)) {
        const bytes = await parser.getDependency("bufferView", image.bufferView);
        images.set(imageIndex, new Source(await decodeImage(bytes, image.mimeType)));
      }
      const old = material.map;
      const texture = old ? old.clone() : new Texture();
      texture.source = images.get(imageIndex);
      texture.flipY = false;
      texture.colorSpace = SRGBColorSpace;
      if (!old) {
        const sampler = json.samplers?.[definition.sampler] ?? {};
        texture.wrapS = wrapping[sampler.wrapS] ?? RepeatWrapping;
        texture.wrapT = wrapping[sampler.wrapT] ?? RepeatWrapping;
        texture.magFilter = filtering[sampler.magFilter] ?? LinearFilter;
        texture.minFilter = filtering[sampler.minFilter] ?? LinearMipMapLinearFilter;
        texture.channel = info.texCoord ?? 0;
        const transform = info.extensions?.KHR_texture_transform;
        if (transform) {
          if (transform.texCoord != null) texture.channel = transform.texCoord;
          if (transform.offset) texture.offset.fromArray(transform.offset);
          if (transform.scale) texture.repeat.fromArray(transform.scale);
          if (transform.rotation != null) texture.rotation = transform.rotation;
        }
      }
      texture.needsUpdate = true;
      replacements.push({ material, texture, old });
    }
    for (const { material, texture, old } of replacements) {
      material.map = texture;
      material.needsUpdate = true;
      if (old) replaced.add(old);
    }
    // A texture may also be used by a normal map or another material.
    for (const material of materials) {
      for (const value of Object.values(material)) replaced.delete(value);
    }
    replaced.forEach((texture) => texture.dispose());
  } catch (error) {
    replacements.forEach(({ texture }) => texture.dispose());
    throw new Error("GLB 색상 텍스처를 불러오지 못했습니다.", { cause: error });
  }
}

async function decodeColorImage(bytes, mimeType) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Empty image");
    const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}
