// Use 8:5 for older views without a saved aspect ratio.
export const VIRTUAL_CAMERA_IMAGE_SIZE = Object.freeze({ width: 3840, height: 2400 });
export const VIRTUAL_CAMERA_SAMPLE_SIZE = Object.freeze({ width: 640, height: 400 });

export const DEFAULT_VIRTUAL_CAMERA_ASPECT = 8 / 5;

export function normalizeVirtualCameraAspect(value) {
  return Number.isFinite(value) && value >= 0.25 && value <= 8 ? value : DEFAULT_VIRTUAL_CAMERA_ASPECT;
}

export function virtualCameraImageSize(aspect, sample = false) {
  const ratio = normalizeVirtualCameraAspect(aspect);
  const base = sample ? VIRTUAL_CAMERA_SAMPLE_SIZE : VIRTUAL_CAMERA_IMAGE_SIZE;
  const max = sample ? 1600 : 4096;
  const height = Math.min(base.height, Math.round(max / ratio));
  return { width: Math.max(1, Math.round(height * ratio)), height };
}
