import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { parseObjStream } from "./scanObjStream.js";
import { prepareScanGeometry } from "./scanGeometry.js";

function plyHasFaces(buffer) {
  // Read only the ASCII header, never decode the binary body into a second copy.
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder();
  let start = 0, hasFaces = false;
  for (let end = 0; end < bytes.length; end++) {
    if (bytes[end] !== 10 && bytes[end] !== 13) continue;
    const line = decoder.decode(bytes.subarray(start, end)).trim();
    start = end + 1;
    if (line === "end_header") return hasFaces;
    const face = /^element\s+face\s+(\d+)\s*$/.exec(line);
    if (face) hasFaces = Number(face[1]) > 0;
  }
  return false;
}

// Only typed buffers cross the worker boundary; no large JSON geometry copies.
export function parseScan(type, buffer, streamed = null) {
  const geometries = [];
  const transfers = new Set();
  function pack(geometry, kind, materials = []) {
    prepareScanGeometry(geometry);
    if (kind === "Mesh" && !geometry.hasAttribute("normal")) geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const attributes = {};
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      attributes[name] = { array: attribute.array, itemSize: attribute.itemSize, normalized: attribute.normalized };
      transfers.add(attribute.array.buffer);
    }
    const index = geometry.index?.array;
    if (index) transfers.add(index.buffer);
    geometries.push({ kind, attributes, index, groups: geometry.groups, materials,
      box: { min: geometry.boundingBox.min.toArray(), max: geometry.boundingBox.max.toArray() },
      sphere: { center: geometry.boundingSphere.center.toArray(), radius: geometry.boundingSphere.radius } });
  }
  if (streamed) {
    streamed.forEach(({ geometry, kind, materials }) => pack(geometry, kind, materials));
  } else if (type === "OBJ") {
    const root = new OBJLoader().parse(new TextDecoder().decode(buffer));
    root.traverse((object) => {
      if (!object.geometry) return;
      pack(object.geometry, object.type, (Array.isArray(object.material) ? object.material : [object.material]).map((m) => m.toJSON()));
    });
  } else if (type === "PLY") {
    const geometry = new PLYLoader().parse(buffer);
    // Face UVs/colors make PLYLoader expand triangles and remove the index.
    // An absent index therefore does not mean that a PLY is a point cloud.
    pack(geometry, geometry.index?.count || plyHasFaces(buffer) ? "Mesh" : "Points");
  } else throw new Error("UNSUPPORTED");
  if (!geometries.some((g) => g.attributes.position?.array.length)) throw new Error("EMPTY_MODEL");
  return { geometries, transfers: [...transfers] };
}

export async function parseScanSource(data) {
  let blob = data.blob;
  if (!blob && data.source) {
    try {
      const response = await fetch(data.source);
      if (!response.ok) throw new Error("MODEL_DOWNLOAD_FAILED");
      blob = await response.blob();
    } catch { throw new Error("MODEL_DOWNLOAD_FAILED"); }
  }
  if (data.type === "OBJ" && !blob && data.buffer) blob = new Blob([data.buffer]);
  const objInfo = data.type === "OBJ" && blob ? { materialLines: [], hasUv: false } : null;
  const streamed = objInfo ? await parseObjStream(blob, objInfo) : null;
  return { ...parseScan(data.type, streamed ? null : data.buffer ?? await blob.arrayBuffer(), streamed), objInfo };
}

if (typeof self !== "undefined") self.onmessage = async ({ data }) => {
  try {
    const result = await parseScanSource(data);
    self.postMessage({ geometries: result.geometries, objInfo: result.objInfo }, result.transfers);
  } catch (error) { self.postMessage({ error: error.message }); }
};
