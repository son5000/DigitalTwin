import { fileExtension, SCAN_EXTENSIONS, SCAN_IMAGE_EXTENSIONS, SCAN_MODEL_EXTENSIONS } from "./equipmentAssetFiles.js";

export { SCAN_MODEL_EXTENSIONS, SCAN_IMAGE_EXTENSIONS };
const unquote = (value) => value.trim().replace(/^(["'])(.*)\1$/, "$2");
export function scanFilePath(file) { return file.path || file.webkitRelativePath || file.name; }
function pathKey(value) {
  let path = unquote(value ?? "").replaceAll("\\", "/");
  try { path = decodeURIComponent(path); } catch { /* A literal percent is a valid filename. */ }
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/").toLowerCase();
}

// Prefer the referenced relative path; a flattened picker may resolve a unique
// basename, but must never choose arbitrarily between identically named files.
export function findScanFile(files, reference, owner = "", { basenameFallback = true } = {}) {
  if (!reference) return null;
  const directory = scanFilePath({ name: owner }).replaceAll("\\", "/").split("/").slice(0, -1).join("/");
  for (const candidate of [directory ? `${directory}/${unquote(reference)}` : reference, reference]) {
    const matches = files.filter((file) => pathKey(scanFilePath(file)) === pathKey(candidate));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return null;
  }
  if (!basenameFallback) return null;
  const name = pathKey(reference).split("/").at(-1);
  const matches = files.filter((file) => pathKey(file.name) === name);
  return matches.length === 1 ? matches[0] : null;
}

async function visitLines(blob, visit) {
  const reader = blob.stream().getReader(), decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let start = 0, end;
      while ((end = pending.indexOf("\n", start)) !== -1) {
        if (visit(pending.slice(start, end).replace(/\r$/, "").trim()) === false) return;
        start = end + 1;
      }
      pending = pending.slice(start);
      if (done) { if (pending) visit(pending.trim()); return; }
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
}

export function parseMtlTexture(value) {
  const tokens = value.split(/\s+#/)[0].match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const options = [];
  while (tokens[0]?.startsWith("-")) {
    const flag = tokens.shift(), args = [];
    const count = ["-s", "-o", "-t"].includes(flag) ? 3 : flag === "-mm" ? 2 : 1;
    for (let i = 0; i < count && tokens.length; i++) {
      if (["-s", "-o", "-t", "-mm"].includes(flag) && !Number.isFinite(Number(tokens[0]))) break;
      args.push(tokens.shift());
    }
    if (["-s", "-o"].includes(flag)) { while (args.length < 3) args.push(flag === "-s" ? "1" : "0"); options.push(flag, ...args); }
    else if (["-bm", "-mm"].includes(flag)) options.push(flag, ...args);
  }
  return { reference: unquote(tokens.join(" ")), options: options.join(" ") };
}

export const isMtlTextureKey = (key) => /^(map_\w+|bump|norm|disp|decal)$/i.test(key);

// Reuse only the worker's facts about the immutable OBJ. Resolve companion
// files each time so replacing a material or texture takes effect immediately.
const parsedObjInfo = new WeakMap();

export async function inspectScanResources(files, primary, { materialReference, textureReference, objInfo } = {}) {
  const warnings = [], materialNames = [], textureNames = [];
  const type = fileExtension(primary.name);
  if (type === "GLB") {
    const header = new DataView(await primary.blob.slice(0, 20).arrayBuffer());
    if (header.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67
      || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== primary.blob.size
      || header.getUint32(16, true) !== 0x4e4f534a || header.getUint32(12, true) > primary.blob.size - 20) {
      throw new Error("올바른 GLB 2.0 모델을 선택하세요.");
    }
    return { type, materials: [], texture: null, usedImages: [], warnings: [] };
  }
  let hasUv = false, hasFaces = false, element = "";
  function inspectLine(line) {
    if (type === "OBJ") {
      if (/^vt\s/.test(line)) hasUv = true;
      if (/^mtllib\s/i.test(line)) {
        const value = line.replace(/^mtllib\s+/i, "").split(" #")[0].trim();
        // A whole mtllib line may contain several paths. Basename fallback here
        // would match only the final path and silently discard earlier MTLs.
        const exact = findScanFile(files, value, scanFilePath(primary), { basenameFallback: false });
        const references = (value.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(unquote);
        // Preserve flattened, unquoted single filenames containing spaces.
        const single = references.filter((reference) => fileExtension(reference) === "MTL").length === 1
          && findScanFile(files, value, scanFilePath(primary));
        materialNames.push(...(exact || single ? [value] : references));
      }
    } else {
      if (line === "end_header") return false;
      const match = /^element\s+(\S+)\s+(\d+)/.exec(line);
      if (match) { element = match[1]; if (element === "face") hasFaces = Number(match[2]) > 0; }
      if (/^comment\s+TextureFile\s+/i.test(line)) textureNames.push(unquote(line.replace(/^comment\s+TextureFile\s+/i, "")));
      if (element === "face" && /^property\s+list\s+\S+\s+\S+\s+texcoord$/.test(line)
        || element === "vertex" && /^property\s+\S+\s+(s|u|texture_u|tx)$/.test(line)) hasUv = true;
    }
  }
  if (type === "OBJ" && objInfo) parsedObjInfo.set(primary.blob, objInfo);
  const parsed = type === "OBJ" && parsedObjInfo.get(primary.blob);
  if (parsed) {
    hasUv = parsed.hasUv;
    parsed.materialLines.forEach(inspectLine);
  } else await visitLines(primary.blob, inspectLine);
  const materials = [], images = files.filter((file) => SCAN_IMAGE_EXTENSIONS.has(fileExtension(file.name)));
  const mtls = files.filter((file) => fileExtension(file.name) === "MTL");
  const chooseOptional = (candidates, reference) => {
    const explicit = findScanFile(candidates, reference, scanFilePath(primary));
    if (explicit) return explicit;
    const stem = pathKey(primary.name).replace(/\.[^.]+$/, "");
    const matches = candidates.filter((file) => pathKey(file.name).replace(/\.[^.]+$/, "") === stem);
    return matches.length === 1 ? matches[0] : candidates.length === 1 ? candidates[0] : null;
  };
  if (type === "OBJ" && materialReference !== null) {
    const override = findScanFile(mtls, materialReference, scanFilePath(primary));
    if (materialNames.length) {
      for (const reference of new Set(materialNames)) {
        const file = findScanFile(mtls, reference, scanFilePath(primary));
        if (file) materials.push(file); else warnings.push(`재질 파일 누락: ${reference}`);
      }
      if (override && !materials.includes(override)) materials.push(override);
    } else {
      const selected = chooseOptional(mtls, materialReference);
      if (selected) materials.push(selected);
      else if (mtls.length > 1) warnings.push("MTL을 결정할 수 없습니다. 모델에서 참조하는 MTL만 함께 등록하세요.");
    }
  } else if (type === "PLY" && mtls.length) warnings.push("PLY는 MTL을 사용하지 않습니다. 색상 이미지를 직접 연결합니다.");
  const materialTexts = [], usedImages = new Set();
  for (const file of new Set(materials)) {
    const text = await file.blob.text();
    materialTexts.push({ file, text });
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*(\S+)\s+(.*)$/.exec(line);
      if (!match || !isMtlTextureKey(match[1])) continue;
      const { reference } = parseMtlTexture(match[2]);
      const image = findScanFile(images, reference, scanFilePath(file));
      if (image) usedImages.add(image); else warnings.push(`텍스처 파일 누락: ${reference}`);
    }
  }
  let texture;
  if (textureReference !== undefined) {
    texture = findScanFile(images, textureReference, scanFilePath(primary));
    if (textureReference && !texture) warnings.push(`텍스처 파일 누락: ${textureReference}`);
  } else if (type === "PLY" && textureNames.length) {
    if (textureNames.length > 1) warnings.push("여러 텍스처를 사용하는 PLY입니다. 현재 첫 번째 텍스처만 표시합니다.");
    // Exported PLY headers can retain an old image name after the image is renamed.
    texture = findScanFile(images, textureNames[0], scanFilePath(primary)) || (images.length === 1 ? images[0] : null);
    if (!texture) warnings.push(images.length > 1
      ? `참조 이미지(${textureNames[0]})를 찾지 못했습니다. ‘사용할 색상 이미지’에서 이미지를 선택하세요.`
      : `텍스처 파일 누락: ${textureNames[0]}`);
  } else {
    texture = chooseOptional(images, textureReference);
    if (!texture && images.length > 1 && !materials.length) warnings.push("색상 이미지를 결정할 수 없습니다. 사용할 이미지 한 개를 추가하세요.");
  }
  if ((texture || usedImages.size) && !hasUv) warnings.push("모델에 텍스처 좌표(UV)가 없어 이미지를 표시할 수 없습니다. 파일은 함께 보관합니다.");
  if (type === "PLY" && !hasFaces && images.length) warnings.push("점군은 정점 색상으로 표시합니다. 이미지는 함께 보관합니다.");
  return { type, materials: materialTexts, texture, usedImages: [...usedImages], hasUv, hasFaces, warnings: [...new Set(warnings)] };
}

export async function prepareScanUpload(files, { previousRecord = null, primaryFilePath = null, relatedOnly = false } = {}) {
  const incoming = Array.from(files).map((file) => ({ name: file.name, path: scanFilePath(file), type: file.type, size: file.size, blob: file }));
  if (!incoming.length) throw new Error("등록할 파일을 선택하세요.");
  const unsupported = incoming.find((file) => !SCAN_EXTENSIONS.has(fileExtension(file.name)));
  if (unsupported) throw new Error(`${unsupported.name}은 지원하지 않습니다. OBJ·PLY·GLB·MTL·PNG·JPG·WEBP를 선택하세요.`);
  if (new Set(incoming.map((file) => pathKey(file.path))).size !== incoming.length) throw new Error("같은 경로의 파일이 중복되었습니다. 파일 이름을 확인하세요.");
  const models = incoming.filter((file) => SCAN_MODEL_EXTENSIONS.has(fileExtension(file.name)));
  if (relatedOnly && models.length) throw new Error("관련 파일에는 MTL과 이미지를 선택하세요. 모델 변경은 ‘교체’를 사용하세요.");
  if (models.length > 1 && !primaryFilePath) throw new Error("한 공간에 표시할 OBJ, PLY 또는 GLB 모델을 선택하세요.");
  let primary = primaryFilePath ? findScanFile(models, primaryFilePath) : models[0];
  if (models.length && !primary) throw new Error("선택한 모델 파일을 찾을 수 없습니다.");
  const append = !models.length;
  let members;
  if (append) {
    if (!previousRecord?.files?.length) throw new Error("먼저 OBJ 또는 PLY 모델을 등록하세요. MTL·이미지는 모델과 함께 또는 등록 후 추가할 수 있습니다.");
    primary = findScanFile(previousRecord.files, previousRecord.primaryFilePath ?? previousRecord.primaryFileName);
    if (!primary || !SCAN_MODEL_EXTENSIONS.has(fileExtension(primary.name))) throw new Error("기존 스캔 원본을 찾을 수 없습니다. 모델과 관련 파일을 함께 등록하세요.");
    const merged = new Map(previousRecord.files.map((file) => [pathKey(scanFilePath(file)), file]));
    for (const file of incoming) {
      const existing = findScanFile(previousRecord.files, scanFilePath(file));
      const destination = existing ? { ...file, path: scanFilePath(existing) } : file;
      merged.set(pathKey(scanFilePath(destination)), destination);
    }
    members = [...merged.values()];
  } else members = incoming.filter((file) => !SCAN_MODEL_EXTENSIONS.has(fileExtension(file.name)) || file === primary);
  if (fileExtension(primary.name) === "GLB") {
    if (append) throw new Error("재질과 텍스처를 포함한 GLB 파일로 교체하세요.");
    members = [primary];
  }
  const resources = await inspectScanResources(members, primary);
  const record = { id: `EQUIPMENT_ASSET_${crypto.randomUUID()}`, primaryFileName: primary.name, primaryFilePath: scanFilePath(primary), files: members, createdAt: new Date().toISOString() };
  return { record, primary, append, resources, bindingChanges: {
    assetId: record.id, sourceKey: scanFilePath(primary), assetType: resources.type, sourceType: "UPLOAD",
    relatedSourceKey: resources.materials[0] ? scanFilePath(resources.materials[0].file) : null,
    textureSourceKey: resources.texture ? scanFilePath(resources.texture) : null,
    usageType: resources.type === "PLY" && !resources.hasFaces ? "POINT_CLOUD" : "MODEL",
    status: "READY", errorMessage: resources.warnings.join(" · "),
  } };
}
