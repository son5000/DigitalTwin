export const VISION_SAMPLE_FILE_PATTERN = /^sample_\d+(?:_[a-z0-9]+)*\.(jpe?g|png|webp)$/i;
export const VISION_SAMPLE_CATALOG_PATH = "samples/vision-samples.json";

export function isVisionSampleUrl(value) {
  const prefix = `${import.meta.env?.BASE_URL ?? "/"}samples/`;
  return typeof value === "string" && value.startsWith(prefix)
    && VISION_SAMPLE_FILE_PATTERN.test(value.slice(prefix.length));
}

export async function fetchVisionSamples(signal) {
  const response = await fetch(`${import.meta.env.BASE_URL}${VISION_SAMPLE_CATALOG_PATH}`, { signal, cache: "no-store" });
  if (!response.ok) throw new Error();
  const items = await response.json();
  if (!Array.isArray(items) || items.some((item) => !item || typeof item.name !== "string" || !isVisionSampleUrl(item.url))) throw new Error();
  return items;
}
