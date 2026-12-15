import { supportsUserTextureFile } from "../model/userTexture.js";
import { textureAssetRepository } from "./textureAssetRepository.js";

const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_TEXTURE_EDGE = 4096;

async function decodeAndResize(file) {
  if (!supportsUserTextureFile(file)) throw new Error("JPG, PNG, WebP 이미지 파일만 업로드할 수 있습니다");
  if (file.size > MAX_SOURCE_BYTES) throw new Error("이미지 용량은 20MB 이하여야 합니다");
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("손상되었거나 읽을 수 없는 이미지입니다"); }
  const ratio = Math.min(1, MAX_TEXTURE_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * ratio));
  const height = Math.max(1, Math.round(bitmap.height * ratio));
  if (ratio === 1) return { blob: file, width, height, resized: false, close: () => bitmap.close() };
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  canvas.getContext("2d", { alpha: true }).drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, file.type === "image/png" ? "image/png" : "image/webp", 0.9));
  if (!blob) throw new Error("이미지를 안전한 크기로 변환하지 못했습니다");
  return { blob, width, height, resized: true, close: () => {} };
}

export async function storeTextureImage(file) {
  const decoded = await decodeAndResize(file);
  const textureAssetId = `TEXTURE_${crypto.randomUUID()}`;
  const nextAsset = {
    id: textureAssetId, type: decoded.blob.type || file.type,
    name: decoded.resized && decoded.blob.type === "image/webp" ? file.name.replace(/\.[^.]+$/, ".webp") : file.name,
    size: decoded.blob.size, width: decoded.width, height: decoded.height,
    resized: decoded.resized, createdAt: new Date().toISOString(), blob: decoded.blob,
  };
  decoded.close();
  await textureAssetRepository.put(nextAsset);
  return nextAsset;
}
