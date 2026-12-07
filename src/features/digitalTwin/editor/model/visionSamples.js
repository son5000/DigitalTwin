export const VISION_SAMPLE_FILE_PATTERN = /^sample_\d+(?:_[a-z0-9]+)*\.(jpe?g|png|webp)$/i;
export const VISION_SAMPLE_CATALOG_PATH = "samples/vision-samples.json";

export function isVisionSampleUrl(value) {
  const prefix = `${import.meta.env?.BASE_URL ?? "/"}samples/`;
  return typeof value === "string" && value.startsWith(prefix)
    && VISION_SAMPLE_FILE_PATTERN.test(value.slice(prefix.length));
}
