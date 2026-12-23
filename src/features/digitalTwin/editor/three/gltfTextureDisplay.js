// Keep the original GLB intact while limiting the GPU memory used by large
// scan textures. A 4096² RGBA texture with mipmaps can exceed 85 MiB.
export function prepareGltfDisplayTextures(root, createCanvas = () => document.createElement("canvas")) {
  const seen = new Set();
  const maxEdge = 2048;
  root?.traverse((object) => {
    for (const material of [object.material].flat()) {
      if (!material) continue;
      for (const texture of Object.values(material)) {
        if (!texture?.isTexture || seen.has(texture)) continue;
        seen.add(texture);
        const image = texture.image;
        const width = image?.width, height = image?.height;
        if (texture.isCompressedTexture || !width || !height || Math.max(width, height) <= maxEdge) continue;
        // Data textures contain numeric values and must not be resampled.
        if (texture.isDataTexture || texture.isVideoTexture) continue;
        try {
          const scale = maxEdge / Math.max(width, height);
          const canvas = createCanvas();
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          const context = canvas.getContext("2d");
          if (!context) continue;
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          texture.image = canvas;
          texture.needsUpdate = true;
        } catch {
          // Retain the original texture if the browser cannot draw it.
        }
      }
    }
  });
}
