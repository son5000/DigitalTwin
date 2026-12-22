import { BufferAttribute, BufferGeometry } from "three";

// Bound growth to one page at a time. A resizable flat array would repeatedly
// copy several hundred MB for large scans. All OBJ indices below are one-based.
const SHIFT = 16;
const PAGE = 1 << SHIFT;
const MASK = PAGE - 1;
const unsupported = Symbol("use general OBJ parser");

class Pages {
  constructor(Type, stride) {
    this.Type = Type;
    this.stride = stride;
    this.pages = [];
    this.length = 0;
  }

  append(x, y, z) {
    const i = this.length++;
    const offset = (i & MASK) * this.stride;
    if (!offset) this.pages.push(new this.Type(PAGE * this.stride));
    const page = this.pages[i >>> SHIFT];
    page[offset] = x;
    if (this.stride > 1) page[offset + 1] = y;
    if (this.stride === 3) page[offset + 2] = z;
    return i;
  }

  copy(index, target, offset) {
    const page = this.pages[index >>> SHIFT];
    const from = (index & MASK) * this.stride;
    target[offset] = page[from];
    target[offset + 1] = page[from + 1];
    if (this.stride === 3) target[offset + 2] = page[from + 2];
  }
}

function meshOutput() {
  return {
    kind: "Mesh", materials: [], groups: [], materialKeys: new Map(), offset: 0,
    refs: new Pages(Uint32Array, 3), indices: new Pages(Uint32Array, 1), cache: [],
  };
}

// Cache the last complete tuple for each UV. A seam or hard edge must never
// reuse a vertex with a different position or normal, even at the same UV.
function vertex(output, v, t, n) {
  const page = output.cache[t >>> SHIFT] ??= new Uint32Array(PAGE * 3);
  const offset = (t & MASK) * 3;
  if (page[offset] === v && page[offset + 1] === n) return page[offset + 2];
  page[offset] = v;
  page[offset + 1] = n;
  const index = output.refs.append(v - 1, t - 1, n - 1);
  page[offset + 2] = index;
  return index;
}

function finish(output, positions, uvs, normals) {
  const { refs, indices, groups, materials } = output;
  const position = new Float32Array(refs.length * 3);
  const normal = new Float32Array(refs.length * 3);
  const uv = new Float32Array(refs.length * 2);
  for (let i = 0; i < refs.length; i++) {
    const page = refs.pages[i >>> SHIFT], j = (i & MASK) * 3;
    positions.copy(page[j], position, i * 3);
    uvs.copy(page[j + 1], uv, i * 2);
    normals.copy(page[j + 2], normal, i * 3);
  }
  const index = refs.length < 65536 ? new Uint16Array(indices.length) : new Uint32Array(indices.length);
  indices.pages.forEach((page, i) => index.set(page.subarray(0, indices.length - i * PAGE), i * PAGE));
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.groups = groups;
  return { geometry, materials, kind: "Mesh" };
}

// One sequential read for dense textured scans. Only accept plain decimal
// coordinates and positive v/vt/vn faces. Other OBJ dialects restart through
// the general parser, without publishing partial geometry or library names.
export async function parseIndexedObj(blob, objInfo, beginGroup) {
  const positions = new Pages(Float32Array, 3), normals = new Pages(Float32Array, 3), uvs = new Pages(Float32Array, 2);
  const decoder = new TextDecoder(), libraries = [], meshes = [];
  let output = meshOutput(), material = "", smooth = true, group;
  let bytes, cursor, end;
  function spaces() {
    while (cursor < end && (bytes[cursor] === 32 || bytes[cursor] === 9)) cursor++;
  }
  function decimal() {
    spaces();
    const negative = bytes[cursor] === 45;
    if (negative) cursor++;
    const start = cursor;
    let value = 0, scale = 1, dot = false;
    while (cursor < end) {
      const ch = bytes[cursor];
      if (ch === 46 && !dot) dot = true;
      else if (ch >= 48 && ch <= 57) {
        value = value * 10 + ch - 48;
        if (dot) scale *= 10;
      } else break;
      cursor++;
    }
    if (cursor === start + Number(dot) || cursor - start > 15 ||
      (cursor < end && bytes[cursor] !== 32 && bytes[cursor] !== 9)) throw unsupported;
    return (negative ? -value : value) / scale;
  }
  function positive(limit) {
    let value = 0;
    while (cursor < end) {
      const digit = bytes[cursor] - 48;
      if (digit < 0 || digit > 9) break;
      value = value * 10 + digit;
      cursor++;
    }
    if (!value || value > limit) throw unsupported;
    return value;
  }
  function face() {
    group ??= beginGroup(output, JSON.stringify([material, smooth]), material, smooth, false);
    let first, previous, count = 0;
    spaces();
    while (cursor < end) {
      const v = positive(positions.length);
      if (bytes[cursor++] !== 47) throw unsupported;
      const t = positive(uvs.length);
      if (bytes[cursor++] !== 47) throw unsupported;
      const n = positive(normals.length);
      if (cursor < end && bytes[cursor] !== 32 && bytes[cursor] !== 9) throw unsupported;
      const id = vertex(output, v, t, n);
      if (count === 0) first = id;
      if (count >= 2) {
        output.indices.append(first);
        output.indices.append(previous);
        output.indices.append(id);
        group.count += 3;
      }
      previous = id;
      count++;
      spaces();
    }
    if (count < 3) throw unsupported;
    output.offset = output.indices.length;
  }
  function flush() {
    if (!output.offset) return;
    meshes.push(finish(output, positions, uvs, normals));
    output = meshOutput();
    group = null;
  }
  function line(start, stop) {
    cursor = start;
    end = bytes[stop - 1] === 13 ? stop - 1 : stop;
    spaces();
    if (cursor >= end || bytes[cursor] === 35) return;
    const command = bytes[cursor++];
    if (command === 118) { // v, vt, vn
      const target = bytes[cursor] === 116 ? uvs : bytes[cursor] === 110 ? normals : positions;
      if (target !== positions) cursor++;
      if (bytes[cursor] !== 32 && bytes[cursor] !== 9) throw unsupported;
      target.append(decimal(), decimal(), target === uvs ? 0 : decimal());
      spaces();
      if (cursor !== end) throw unsupported;
    } else if (command === 102 && (bytes[cursor] === 32 || bytes[cursor] === 9)) face();
    else {
      const text = decoder.decode(bytes.subarray(cursor - 1, end)).split("#")[0].trim();
      if (text.endsWith("\\")) throw unsupported;
      if (/^mtllib\s/i.test(text)) libraries.push(text);
      else if (/^[og](?:\s|$)/.test(text)) flush();
      else if (/^usemtl\s/.test(text)) { material = text.slice(6).trim(); group = null; }
      else if (/^s\s/.test(text)) { smooth = !/^s\s+(?:0|off)$/.test(text); group = null; }
      else throw unsupported;
    }
  }
  const reader = blob.stream().getReader();
  try {
    let carry;
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        if (carry?.length) { bytes = carry; line(0, bytes.length); }
        break;
      }
      bytes = value;
      let start = 0;
      if (carry?.length) {
        const newline = value.indexOf(10);
        const length = newline < 0 ? value.length : newline;
        if (carry.length + length > 1024 * 1024) throw unsupported;
        bytes = new Uint8Array(carry.length + length);
        bytes.set(carry); bytes.set(value.subarray(0, length), carry.length);
        if (newline < 0) { carry = bytes; continue; }
        line(0, bytes.length);
        start = newline + 1;
        bytes = value;
      }
      for (let i = start; i < bytes.length; i++) {
        if (bytes[i] === 10) { line(start, i); start = i + 1; }
      }
      carry = bytes.slice(start);
    }
    flush();
    if (!meshes.length) return null;
    if (objInfo) {
      objInfo.hasUv = true;
      for (const line of libraries) objInfo.materialLines.push(line);
    }
    return meshes;
  } catch (error) {
    if (error !== unsupported) throw error;
    await reader.cancel();
    return null;
  } finally { reader.releaseLock(); }
}
