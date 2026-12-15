import { getEnclosureSurfaces } from "./equipmentEnclosure.js";
import { IMAGE_PLANES } from "./textureSurfaceMapping.js";

// Reuse the vision projection IDs for walls, individual doors and whole openings.
export function equipmentTextureFaces(equipment) {
  if (!equipment?.enclosure?.enabled) {
    return Object.entries(IMAGE_PLANES).map(([id, label]) => ({ id, label }));
  }
  return getEnclosureSurfaces(equipment).map(({ id, label }) => ({ id, label }));
}

export function setFaceTexture(equipment, face, textureAssetId) {
  const next = { ...equipment.metadata?.faceTextures };
  if (textureAssetId) next[face] = { textureAssetId };
  else delete next[face];
  return { metadata: { faceTextures: next } };
}
