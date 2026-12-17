// Use the same bottom-left UV transform as ProjectiveImage. Canvas pixels start at the top left.
export function correctedImageSize(width, height, { cropWidth, cropHeight }, ratio) {
  const edge = Math.min(4096, Math.max(width * cropWidth, height * cropHeight));
  return {
    width: Math.max(1, Math.round(edge * Math.min(ratio, 1))),
    height: Math.max(1, Math.round(edge / Math.max(ratio, 1))),
  };
}

function sample(data, width, height, u, v, output, index, opacity) {
  const x = Math.min(width - 1, Math.max(0, u * width - .5));
  const y = Math.min(height - 1, Math.max(0, (1 - v) * height - .5));
  const left = Math.floor(x), top = Math.floor(y), dx = x - left, dy = y - top;
  const a = (top * width + left) * 4, b = left + 1 < width ? a + 4 : a;
  const c = top + 1 < height ? a + width * 4 : a, d = c + b - a;
  // Weight by alpha so transparent PNG edges do not acquire a dark fringe.
  const wa = (1 - dx) * (1 - dy) * data[a + 3], wb = dx * (1 - dy) * data[b + 3];
  const wc = (1 - dx) * dy * data[c + 3], wd = dx * dy * data[d + 3];
  const alpha = wa + wb + wc + wd;
  if (!alpha) return;
  for (let k = 0; k < 3; k++) {
    output[index + k] = (wa * data[a + k] + wb * data[b + k] + wc * data[c + k] + wd * data[d + k]) / alpha;
  }
  output[index + 3] = alpha * opacity;
}

export async function renderCorrectedImage(input, output, transform, opacity = 1) {
  const { width, height, data } = output;
  const m = transform.targetUvToSourceUv;
  const quad = transform.perspective.finalTargetUv;
  // Determine the visible span of the transformed convex quadrilateral on each scanline.
  let start = performance.now();
  for (let y = 0; y < height; y++) {
    const v = 1 - (y + .5) / height;
    let left = 1, right = 0;
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = quad[i], [bx, by] = quad[(i + 1) % 4];
      if ((ay > v) === (by > v)) continue;
      const x = ax + (bx - ax) * (v - ay) / (by - ay);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    const end = Math.min(width, Math.ceil(right * width - .5));
    for (let x = Math.max(0, Math.ceil(left * width - .5)); x < end; x++) {
      const u = (x + .5) / width;
      const w = m[6] * u + m[7] * v + m[8];
      if (Math.abs(w) < 1e-10) continue;
      sample(input.data, input.width, input.height, (m[0] * u + m[1] * v + m[2]) / w,
        (m[3] * u + m[4] * v + m[5]) / w, data, (y * width + x) * 4, opacity);
    }
    if (performance.now() - start > 16) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      start = performance.now();
    }
  }
}

export async function downloadCorrectedImage(source, transform, ratio, opacity, name) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = source;
  try {
    await image.decode();
  } catch {
    throw new Error("원본 이미지를 읽을 수 없습니다. 이미지 주소와 서버의 외부 접근 허용 여부를 확인하세요.");
  }
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("이미지를 처리할 수 없습니다. 브라우저를 확인하세요.");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const input = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const size = correctedImageSize(input.width, input.height, transform.parameters, ratio);
  canvas.width = size.width;
  canvas.height = size.height;
  const output = ctx.createImageData(size.width, size.height);
  await renderCorrectedImage(input, output, transform, opacity);
  ctx.putImageData(output, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG 파일을 만들지 못했습니다. 다시 시도하세요.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = (name?.trim() || "카메라").replace(/[\\/:*?"<>|]/g, "_") + "_보정.png";
  try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 10000); }
}
