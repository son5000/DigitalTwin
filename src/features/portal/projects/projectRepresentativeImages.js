const REFERENCE_PREFIX = "asset-image://";
const ASSET_PREFIX = "representative-image-";

export function representativeImageAssetId(value) {
  if (typeof value !== "string" || !value.startsWith(REFERENCE_PREFIX)) return null;
  const id = value.slice(REFERENCE_PREFIX.length);
  if (!/^representative-image-[a-f0-9]{64}$/.test(id)) throw new Error("대표 이미지 자산 참조가 올바르지 않습니다.");
  return id;
}

async function imageId(header, blob) {
  const bytes = await new Blob([header, "\0", blob]).arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return ASSET_PREFIX + Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function mapImages(value, transform) {
  if (!value || typeof value !== "object" || value instanceof Blob) return;
  for (const [key, child] of Object.entries(value)) {
    if (key === "representativeImage" && typeof child === "string") value[key] = await transform(child);
    else await mapImages(child, transform);
  }
}

// Keep the browser layout intact. Only the server layout carries asset references.
export async function prepareRepresentativeImages(layout, signal) {
  const wireLayout = structuredClone(layout), textures = new Map(), cache = new Map();
  await mapImages(wireLayout, async (value) => {
    signal?.throwIfAborted();
    if (!value.startsWith("data:image/")) return value;
    if (cache.has(value)) return cache.get(value);
    const comma = value.indexOf(","), header = value.slice(0, comma);
    if (comma < 0 || !header.endsWith(";base64")) throw new Error("대표 이미지의 형식을 확인해 주세요. 이미지를 다시 선택한 뒤 저장하세요.");
    let bytes;
    try { bytes = Uint8Array.from(atob(value.slice(comma + 1)), (character) => character.charCodeAt(0)); }
    catch { throw new Error("대표 이미지의 파일 데이터를 읽을 수 없습니다. 이미지를 다시 선택한 뒤 저장하세요."); }
    const type = header.slice(5).split(";")[0];
    const blob = new Blob([bytes], { type });
    const id = await imageId(header, blob);
    signal?.throwIfAborted();
    // The ZIP codec treats every data: string as a complete embedded file.
    textures.set(id, { id, name: "대표 이미지", type, blob, dataUrlHeader: header.slice(5) });
    const reference = REFERENCE_PREFIX + id;
    cache.set(value, reference);
    return reference;
  });
  return { layout: wireLayout, textures: [...textures.values()] };
}

export async function restoreRepresentativeImages(layout, textures, signal) {
  const restored = structuredClone(layout), records = new Map(textures.map((asset) => [asset.id, asset])), cache = new Map();
  await mapImages(restored, async (value) => {
    signal?.throwIfAborted();
    const id = representativeImageAssetId(value);
    if (!id) return value; // Existing inline images and URLs remain compatible.
    if (cache.has(id)) return cache.get(id);
    const asset = records.get(id);
    if (!(asset?.blob instanceof Blob) || !/^image\/[^,]+;base64$/.test(asset.dataUrlHeader ?? "")) {
      throw new Error(`대표 이미지 원본 자산이 없거나 손상되었습니다: ${id}`);
    }
    const header = `data:${asset.dataUrlHeader}`;
    if (await imageId(header, asset.blob) !== id) throw new Error(`대표 이미지 원본의 해시가 일치하지 않습니다: ${id}`);
    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    const parts = [];
    for (let offset = 0; offset < bytes.length; offset += 32768) parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
    const dataUrl = `${header},${btoa(parts.join(""))}`;
    signal?.throwIfAborted();
    cache.set(id, dataUrl);
    return dataUrl;
  });
  return restored;
}
