export const CAMERA_SAMPLES = "vision_camera";
export const TEXTURE_SAMPLES = "vision_texture";
export const SAMPLE_DIRECTORIES = [CAMERA_SAMPLES, TEXTURE_SAMPLES];
const base = import.meta.env?.BASE_URL ?? "/";

export const visionCatalogPath = (directory) => `${directory}/vision-samples.json`;

export function isVisionSampleFile(name) {
  return typeof name === "string" && !name.includes("\0") && !/[/\\]/.test(name) && /\.(?:jpe?g|png)$/i.test(name);
}

export function visionSampleLabel(name) {
  if (!isVisionSampleFile(name)) return "";
  const stem = name.slice(0, name.lastIndexOf("."));
  return stem.replace(/^(?:sample|smaple)_/i, "").trim() || stem || name;
}

// Old /samples references prefer camera images, unless the file only exists in the texture folder.
export function resolveVisionSampleUrl(value, textureOnly = import.meta.env?.LEGACY_VISION_TEXTURE_NAMES ?? []) {
  if (typeof value !== "string" || /[?#]/.test(value)) return null;
  const folder = SAMPLE_DIRECTORIES.find((dir) => value.startsWith(`${base}${dir}/`));
  const prefix = folder ? `${base}${folder}/` : [`${base}samples/`, "/samples/"].find((path) => value.startsWith(path));
  if (!prefix) return null;
  try {
    const name = decodeURIComponent(value.slice(prefix.length));
    if (name.includes("\0") || /[/\\]/.test(name) || !/\.(jpe?g|png|webp)$/i.test(name)) return null;
    const directory = folder ?? (textureOnly.includes(name) ? TEXTURE_SAMPLES : CAMERA_SAMPLES);
    return `${base}${directory}/${encodeURIComponent(name)}`;
  } catch { return null; }
}

export async function fetchVisionSamples(signal, directory = CAMERA_SAMPLES) {
  if (!SAMPLE_DIRECTORIES.includes(directory)) throw new Error("샘플 경로를 확인하세요.");
  const response = await fetch(base + visionCatalogPath(directory), { signal, cache: "no-store" });
  if (!response.ok) throw new Error();
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error();
  return items.map((item) => {
    const label = typeof item?.name === "string" && visionSampleLabel(item.name);
    if (!label || item.url !== `${base}${directory}/${encodeURIComponent(item.name)}`) throw new Error();
    return { ...item, label };
  });
}
