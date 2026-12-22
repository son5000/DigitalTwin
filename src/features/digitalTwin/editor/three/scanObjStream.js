import { BufferGeometry, BufferAttribute, Color, LineBasicMaterial, MeshPhongMaterial, PointsMaterial, SRGBColorSpace, Vector3 } from "three";
import { parseIndexedObj } from "./scanIndexedObj.js";

// Scan twice: count first, then fill exact-sized typed buffers. Never retain
// the complete OBJ text, a file-wide line array, or expandable JS vertex arrays.
async function eachLine(blob, visit, objInfo) {
  const reader = blob.stream().getReader();
  const decoder = new TextDecoder();
  let pending = "", continued = "";
  const line = (raw) => {
    const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (objInfo) {
      const trimmed = text.trim();
      if (/^mtllib\s/i.test(trimmed)) objInfo.materialLines.push(trimmed);
      if (!objInfo.hasUv && /^vt\s/.test(trimmed)) objInfo.hasUv = true;
    }
    if (text.endsWith("\\")) { continued += text.slice(0, -1) + " "; return; }
    const full = continued ? continued + text : text;
    const comment = full.indexOf("#");
    visit((comment < 0 ? full : full.slice(0, comment)).trim());
    continued = "";
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let start = 0, end;
      while ((end = pending.indexOf("\n", start)) !== -1) {
        line(pending.slice(start, end)); start = end + 1;
      }
      pending = pending.slice(start);
      if (done) { if (pending || continued) line(pending); break; }
    }
  } finally { reader.releaseLock(); }
}

// OBJ permits faces, polylines and points in a single object. Keep the hot
// face path numeric, and give the other primitives their own buffers.
const primitives = {
  f: { kind: "Mesh", width: 3 },
  l: { kind: "LineSegments", width: 2 },
  p: { kind: "Points", width: 1 },
};

function primitiveKey(objectIndex, command) {
  return command === "f" ? objectIndex : command + objectIndex;
}

function beginGroup(output, key, name, smooth, vertexColors) {
  if (!output.materialKeys.has(key)) {
    const options = { name, vertexColors };
    const material = output.kind === "LineSegments" ? new LineBasicMaterial(options)
      : output.kind === "Points" ? new PointsMaterial({ ...options, size: 1, sizeAttenuation: false })
      : new MeshPhongMaterial({ ...options, flatShading: !smooth });
    output.materialKeys.set(key, output.materials.length);
    output.materials.push(material.toJSON());
    material.dispose();
  }
  const materialIndex = output.materialKeys.get(key);
  if (output.groups.at(-1)?.materialIndex !== materialIndex) output.groups.push({ start: output.offset, count: 0, materialIndex });
  return output.groups.at(-1);
}

export async function parseObjStream(blob, objInfo) {
  if (blob.size >= 8 * 1024 * 1024) {
    const indexed = await parseIndexedObj(blob, objInfo, beginGroup);
    if (indexed) return indexed;
  }
  let vertexCount = 0, uvCount = 0, normalCount = 0, hasColors = false;
  let objectIndex = 0;
  const counts = new Map();
  await eachLine(blob, (line) => {
    if (!line) return;
    const parts = line.split(/\s+/), command = parts[0];
    if (command === "v") { vertexCount++; hasColors ||= parts.length >= 7; }
    else if (command === "vt") uvCount++;
    else if (command === "vn") normalCount++;
    else if (command === "o" || command === "g") objectIndex++;
    else if (command === "f" || command === "l" || command === "p") {
      if (command === "f" && parts.length < 4) throw new Error("OBJ 면의 정점 정보가 올바르지 않습니다.");
      const { kind, width } = primitives[command];
      if (parts.length <= width) return;
      const key = primitiveKey(objectIndex, command);
      const count = counts.get(key) ?? { kind, vertices: 0, uv: false };
      // N references yield N-2 triangles, N-1 segments or N points.
      count.vertices += (parts.length - width) * width;
      count.uv ||= parts.slice(1).some((part) => Boolean(part.split("/")[1]));
      counts.set(key, count);
    }
  }, objInfo);
  // Retain the existing loader for uncommon line/point-only OBJ files.
  if (![...counts.values()].some(({ kind }) => kind === "Mesh")) return null;
  const vertices = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(uvCount * 2);
  const normals = new Float32Array(normalCount * 3);
  const colors = hasColors ? new Float32Array(vertexCount * 3).fill(1) : null;
  const outputs = new Map([...counts].map(([id, count]) => [id, {
    kind: count.kind, position: new Float32Array(count.vertices * 3),
    normal: count.kind === "Mesh" ? new Float32Array(count.vertices * 3) : null,
    uv: count.uv ? new Float32Array(count.vertices * 2) : null,
    color: hasColors ? new Float32Array(count.vertices * 3) : null,
    offset: 0, groups: [], materials: [], materialKeys: new Map(),
  }]));
  let vi = 0, ti = 0, ni = 0, materialName = "", smooth = true, materialKey;
  objectIndex = 0;
  const color = new Color(), a = new Vector3(), b = new Vector3(), c = new Vector3();
  const index = (value, count) => {
    const number = Number(value), resolved = number > 0 ? number - 1 : count + number;
    if (!Number.isInteger(number) || number === 0 || resolved < 0 || resolved >= count) throw new Error("OBJ 정점 참조가 올바르지 않습니다.");
    return resolved;
  };
  await eachLine(blob, (line) => {
    if (!line) return;
    const parts = line.split(/\s+/), command = parts[0];
    if (command === "v") {
      vertices.set(parts.slice(1, 4).map(Number), vi * 3);
      if (colors && parts.length >= 7) { color.setRGB(Number(parts[4]), Number(parts[5]), Number(parts[6]), SRGBColorSpace); colors.set([color.r, color.g, color.b], vi * 3); }
      vi++;
    } else if (command === "vt") { uvs.set([Number(parts[1]), Number(parts[2] ?? 0)], ti++ * 2); }
    else if (command === "vn") { normals.set(parts.slice(1, 4).map(Number), ni++ * 3); }
    else if (command === "o" || command === "g") objectIndex++;
    else if (command === "usemtl") { materialName = line.slice(6).trim(); materialKey = undefined; }
    else if (command === "s") { smooth = parts[1] !== "0" && parts[1] !== "off"; materialKey = undefined; }
    else if (command === "f" || command === "l" || command === "p") {
      const { width } = primitives[command];
      if (parts.length <= width) return;
      const output = outputs.get(primitiveKey(objectIndex, command));
      const key = materialKey ??= JSON.stringify([materialName, smooth]);
      const group = beginGroup(output, key, materialName, smooth, hasColors);
      const refs = parts.slice(1).map((part) => {
        const [v, vt, vn] = part.split("/");
        return [index(v, vi), vt ? index(vt, ti) : null, vn ? index(vn, ni) : null];
      });
      // l A B C describes two segments AB and BC, not a single pair AB.
      const offsetStart = output.offset;
      for (let i = width - 1; i < refs.length; i++) {
        const primitive = width === 3 ? [refs[0], refs[i - 1], refs[i]]
          : width === 2 ? [refs[i - 1], refs[i]] : [refs[i]];
        if (width === 3 && (primitive[0][2] === null || primitive[1][2] === null || primitive[2][2] === null)) {
          a.fromArray(vertices, primitive[0][0] * 3); b.fromArray(vertices, primitive[1][0] * 3); c.fromArray(vertices, primitive[2][0] * 3);
          c.sub(b); a.sub(b); c.cross(a).normalize();
        }
        for (const [v, vt, vn] of primitive) {
          const offset = output.offset++;
          // Avoid allocating temporary typed-array views for every vertex.
          copyVector(vertices, v * 3, output.position, offset * 3);
          if (output.normal) {
            if (vn !== null) copyVector(normals, vn * 3, output.normal, offset * 3);
            else c.toArray(output.normal, offset * 3);
          }
          if (output.uv && vt !== null) {
            output.uv[offset * 2] = uvs[vt * 2];
            output.uv[offset * 2 + 1] = uvs[vt * 2 + 1];
          }
          if (colors) copyVector(colors, v * 3, output.color, offset * 3);
        }
      }
      group.count += output.offset - offsetStart;
    }
  });
  return [...outputs.values()].map((output) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(output.position, 3));
    if (output.normal) geometry.setAttribute("normal", new BufferAttribute(output.normal, 3));
    if (output.uv) geometry.setAttribute("uv", new BufferAttribute(output.uv, 2));
    if (output.color) geometry.setAttribute("color", new BufferAttribute(output.color, 3));
    geometry.groups = output.groups;
    return { geometry, kind: output.kind, materials: output.materials };
  });
}

function copyVector(source, from, target, to) {
  target[to] = source[from];
  target[to + 1] = source[from + 1];
  target[to + 2] = source[from + 2];
}
