import { snapshotUrl } from "../model/editorVisionSnapshots.js";
import { connectionFor } from "../model/sensorConnections.js";
import { textureAssetRepository } from "./textureAssetRepository.js";
import { viewerFetch } from "../../../portal/viewer/viewerCommunication.js";
import { sensorImageTransform } from "../model/sensorImageTransform.js";
import { homographyFromQuads, inverse3, projectPoint, UNIT_QUAD } from "../model/imageHomography.js";
import { getSensorFrame, monitoringApiBase } from "./monitoringClient.js";

// Keep the unprocessed reference frame as a binary asset, not base64 in layout JSON.
export async function captureObservationImage(sensor, displayedFrame = null, { live = true } = {}) {
  const vision = connectionFor(sensor, "VISION");
  let source = sensorImageTransform(sensor).source;
  if (source.textureAssetId) {
    const asset = await textureAssetRepository.get(source.textureAssetId);
    if (!asset?.blob) throw new Error("업로드한 원본 이미지를 찾지 못했습니다.");
    return { textureAssetId: asset.id, name: asset.name, width: asset.width, height: asset.height,
      sensorBindingId: sensor.id, serverSensorId: vision.serverSensorId ?? null, serialNumber: vision.serialNumber ?? "",
      sourceUrl: null, measuredAt: null, capturedAt: new Date().toISOString(), kind: "UNPROCESSED_CAMERA_FRAME" };
  }
  if (displayedFrame?.url) source = { ...source, url: displayedFrame.url, measuredAt: displayedFrame.measuredAt };
  else if (live && source.type === "SERVER" && monitoringApiBase && vision.serverSensorId) {
    const frame = await getSensorFrame(vision.serverSensorId,AbortSignal.timeout(15000),"VISION");
    source = { ...source, url:frame.url, measuredAt:frame.measuredAt };
  }
  if (!source.url) throw new Error("비전 카메라의 원본 이미지를 먼저 불러오세요.");
  const imageUrl = displayedFrame?.[snapshotUrl] ?? source.url;
  let response = await viewerFetch(imageUrl, { cache: "no-store", signal: AbortSignal.timeout(15000) });
  // Live frame URLs can expire after Three.js has already loaded the texture.
  // Keep the displayed frame first, then refresh its URL once if the original
  // image request has expired before the user saves the ROI.
  if (response.status === 404 && live && source.type === "SERVER" && monitoringApiBase && vision.serverSensorId
    && !displayedFrame?.[snapshotUrl]) {
    const currentFrame = await getSensorFrame(vision.serverSensorId, AbortSignal.timeout(15000), "VISION");
    if (currentFrame.url) {
      source = { ...source, url: currentFrame.url, measuredAt: currentFrame.measuredAt };
      response = await viewerFetch(currentFrame.url, { cache: "no-store", signal: AbortSignal.timeout(15000) });
    }
  }
  if (!response.ok) throw new Error(`원본 이미지를 가져오지 못했습니다 (${response.status}).`);
  const blob = await response.blob();
  if (blob.size > 32 * 1024 * 1024) throw new Error("관측 기준 이미지는 32MB 이하로 등록하세요.");
  const bitmap = await createImageBitmap(blob);
  const width = bitmap.width, height = bitmap.height; bitmap.close();
  const id = `vision-original-${crypto.randomUUID()}`;
  const extension = ({"image/png":"png","image/jpeg":"jpg","image/webp":"webp","image/svg+xml":"svg"})[blob.type] ?? "image";
  const name = `vision-${sensor.id}-${Date.now()}.${extension}`;
  await textureAssetRepository.put({ id, name, blob, width, height, createdAt:new Date().toISOString() });
  return { textureAssetId:id, name, width, height, sensorBindingId:sensor.id, serverSensorId:vision.serverSensorId ?? null,
    serialNumber:vision.serialNumber ?? "", sourceUrl:source.url, measuredAt:source.measuredAt, capturedAt:new Date().toISOString(), kind:"UNPROCESSED_CAMERA_FRAME" };
}

export async function cropObservationImageToRoi(frame, sourceRect, sourceQuad = null) {
  if (!frame?.textureAssetId || !sourceRect || ![sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height].every(Number.isFinite)
    || sourceRect.width <= 0 || sourceRect.height <= 0) throw new Error("LED 관심 영역의 이미지 좌표를 확인하세요.");
  const asset = await textureAssetRepository.get(frame.textureAssetId);
  if (!asset?.blob || !frame.width || !frame.height) throw new Error("현재 카메라 기준 사진을 읽을 수 없습니다.");
  const corners = sourceQuad?.length === 4 ? sourceQuad : [
    [sourceRect.x, sourceRect.y], [sourceRect.x + sourceRect.width, sourceRect.y],
    [sourceRect.x + sourceRect.width, sourceRect.y + sourceRect.height], [sourceRect.x, sourceRect.y + sourceRect.height],
  ];
  if (corners.some((point) => point?.length !== 2 || point.some((value) => !Number.isFinite(value) || value < 0 || value > 1))) {
    throw new Error("LED 관심 영역이 원본 이미지 범위를 벗어났습니다.");
  }
  const bitmap = await createImageBitmap(asset.blob);
  try {
    const width = bitmap.width, height = bitmap.height;
    const minX = Math.max(0, Math.min(...corners.map(([x]) => x))), maxX = Math.min(1, Math.max(...corners.map(([x]) => x)));
    const minY = Math.max(0, Math.min(...corners.map(([, y]) => y))), maxY = Math.min(1, Math.max(...corners.map(([, y]) => y)));
    const left = Math.floor(minX * width), top = Math.floor(minY * height);
    const cropWidth = Math.max(1, Math.min(width - left, Math.ceil(maxX * width) - left));
    const cropHeight = Math.max(1, Math.min(height - top, Math.ceil(maxY * height) - top));
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = cropWidth; sourceCanvas.height = cropHeight;
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) throw new Error("LED 관심 영역 사진을 처리할 수 없습니다.");
    sourceContext.drawImage(bitmap, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);

    const topLeftCorners = corners.map(([x, y]) => [x, 1 - y]);
    const sourceToCrop = homographyFromQuads(topLeftCorners, UNIT_QUAD);
    const cropToSource = sourceToCrop && inverse3(sourceToCrop);
    if (!cropToSource) throw new Error("LED 관심 영역의 네 모서리를 계산할 수 없습니다.");
    const edgeLength = (a, b) => Math.hypot((b[0] - a[0]) * width, (b[1] - a[1]) * height);
    const outWidth = Math.max(1, Math.min(4096, Math.round((edgeLength(corners[0], corners[1]) + edgeLength(corners[3], corners[2])) / 2)));
    const outHeight = Math.max(1, Math.min(4096, Math.round((edgeLength(corners[0], corners[3]) + edgeLength(corners[1], corners[2])) / 2)));
    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = outWidth; outputCanvas.height = outHeight;
    const outputContext = outputCanvas.getContext("2d", { willReadFrequently: true });
    if (!outputContext) throw new Error("LED 관심 영역 사진을 처리할 수 없습니다.");

    const alignedRectangle = Math.abs(corners[0][1] - corners[1][1]) < 1e-8
      && Math.abs(corners[1][0] - corners[2][0]) < 1e-8
      && Math.abs(corners[2][1] - corners[3][1]) < 1e-8
      && Math.abs(corners[3][0] - corners[0][0]) < 1e-8;
    if (alignedRectangle) {
      outputContext.drawImage(sourceCanvas, 0, 0, cropWidth, cropHeight, 0, 0, outWidth, outHeight);
    } else {
      const input = sourceContext.getImageData(0, 0, cropWidth, cropHeight);
      const output = outputContext.createImageData(outWidth, outHeight);
      for (let y = 0; y < outHeight; y++) {
        for (let x = 0; x < outWidth; x++) {
          const sourceUv = projectPoint(cropToSource, [(x + .5) / outWidth, 1 - (y + .5) / outHeight]);
          if (!sourceUv) continue;
          const px = Math.max(0, Math.min(cropWidth - 1, sourceUv[0] * width - left - .5));
          const py = Math.max(0, Math.min(cropHeight - 1, (1 - sourceUv[1]) * height - top - .5));
          const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(cropWidth - 1, x0 + 1), y1 = Math.min(cropHeight - 1, y0 + 1);
          const dx = px - x0, dy = py - y0, target = (y * outWidth + x) * 4;
          const a = (y0 * cropWidth + x0) * 4, b = (y0 * cropWidth + x1) * 4;
          const c = (y1 * cropWidth + x0) * 4, d = (y1 * cropWidth + x1) * 4;
          for (let channel = 0; channel < 4; channel++) {
            const upper = input.data[a + channel] * (1 - dx) + input.data[b + channel] * dx;
            const lower = input.data[c + channel] * (1 - dx) + input.data[d + channel] * dx;
            output.data[target + channel] = upper * (1 - dy) + lower * dy;
          }
        }
        if (y % 64 === 63) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      outputContext.putImageData(output, 0, 0);
    }
    const blob = await new Promise((resolve) => outputCanvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("LED 관심 영역 사진을 저장할 수 없습니다.");
    const textureAssetId = `vision-led-roi-${crypto.randomUUID()}`;
    const name = `${asset.name || "LED"}-관심영역.png`;
    await textureAssetRepository.put({ id: textureAssetId, name, blob, width: outWidth, height: outHeight, createdAt: new Date().toISOString() });
    return { ...frame, textureAssetId, name, width: outWidth, height: outHeight,
      sourceRect: { x: 0, y: 0, width: 1, height: 1 }, sourceQuad: null,
      sourceRegion: { sourceRect, sourceQuad: sourceQuad ?? null }, kind: "LED_ROI_REFERENCE_CROP" };
  } finally { bitmap.close(); }
}
