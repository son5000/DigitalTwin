import test from "node:test";
import assert from "node:assert/strict";
import { parseScan, parseScanSource } from "../src/features/digitalTwin/editor/three/scanParser.worker.js";
import { restoreScanGeometry } from "../src/features/digitalTwin/editor/three/scanWorkerClient.js";
import { parseObjStream } from "../src/features/digitalTwin/editor/three/scanObjStream.js";

const buffer = (text) => new TextEncoder().encode(text).buffer;

function largeObjSource(text) {
  const bytes = new TextEncoder().encode(text);
  return { size: 8 * 1024 * 1024, stream: () => new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += 11) controller.enqueue(bytes.slice(i, i + 11));
    controller.close();
  } }) };
}

const texturedObj = [
  "mtllib 배전반.mtl", "o panel", "v -0.5 0 0", "v 1 0 0", "v 1 1 0", "v 0 1 0",
  "vt 0 0", "vt 1 0", "vt 1 1", "vt 0 1", "vn 0 0 1", "vn 0 0 -1",
  "usemtl panel", "f 1/1/1 2/2/1 3/3/1 4/4/1",
].join("\r\n");

test("대형 OBJ 인덱싱은 UV 경계, 법선, 재질 그룹 및 삼각형 순서를 보존한다", async () => {
  const text = texturedObj + "\r\ns off\r\nusemtl edge\r\nf 1/2/1 3/3/2 4/4/1\r\ng next\r\nf 1/1/1 2/2/1 3/3/1";
  const info = { materialLines: [] };
  const indexed = await parseObjStream(largeObjSource(text), info);
  const original = await parseObjStream(new Blob([text]));
  assert.deepEqual(info, { materialLines: ["mtllib 배전반.mtl"], hasUv: true });
  assert.equal(indexed.length, 2);
  assert.equal(indexed[0].geometry.attributes.position.count, 6);
  const material = ({ name, flatShading }) => [name, flatShading];
  for (const [i, { geometry, materials }] of indexed.entries()) {
    assert.deepEqual(materials.map(material), original[i].materials.map(material));
    assert.deepEqual(geometry.groups, original[i].geometry.groups);
    for (const key of ["position", "normal", "uv"]) {
      const { array, itemSize } = geometry.attributes[key];
      const expanded = [...geometry.index.array].flatMap((id) => [...array.subarray(id * itemSize, (id + 1) * itemSize)]);
      assert.deepEqual(expanded, [...original[i].geometry.attributes[key].array]);
    }
  }
});

test("대형 혼합 OBJ는 일반 경로에서 선과 점을 유지하고 재질을 중복 등록하지 않는다", async () => {
  const info = { materialLines: [] };
  const parts = await parseObjStream(largeObjSource(texturedObj + "\nl 1 2\np 3\nf -3 -2 -1"), info);
  assert.deepEqual(parts.map(({ kind }) => kind), ["Mesh", "LineSegments", "Points"]);
  assert.equal(parts[0].geometry.attributes.position.count, 9);
  assert.deepEqual(info.materialLines, ["mtllib 배전반.mtl"]);
  await assert.rejects(parseObjStream(largeObjSource(texturedObj + "\nf 1/1/1 2/2/1 99/3/1")), /정점 참조/);
});

test("업로드 Blob은 임시 URL fetch 없이 OBJ·PLY를 해석한다", async (t) => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("업로드 파일에 네트워크 요청이 발생했습니다."); });
  const obj = new Blob(["v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"]);
  const ply = new Blob(["ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n"]);
  assert.equal((await parseScanSource({ type: "OBJ", blob: obj })).geometries[0].kind, "Mesh");
  const point = (await parseScanSource({ type: "PLY", blob: ply })).geometries[0];
  assert.equal(point.kind, "Points");
  assert.deepEqual([...point.attributes.position.array], [1, 2, 3]);
});
test("OBJ 파싱은 재질 그룹과 UV를 보존하고 전송 가능한 버퍼를 반환한다", () => {
  const result = parseScan("OBJ", buffer("v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl paint\nf 1/1 2/2 3/3\n"));
  assert.equal(result.geometries[0].materials[0].name, "paint");
  const geometry = restoreScanGeometry(result.geometries[0]);
  assert.equal(geometry.attributes.position.count, 3);
  assert.equal(geometry.attributes.uv.count, 3);
  assert.equal(geometry.boundingBox.max.x, 1);
  assert.ok(result.transfers.includes(geometry.attributes.position.array.buffer));
  geometry.dispose();
});

test("PLY 메시 법선은 Worker에서 생성하고 점군은 Points로 유지한다", () => {
  const header = "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\n";
  const vertices = "0 0 0\n1 0 0\n0 1 0\n";
  const mesh = parseScan("PLY", buffer(header + "element face 1\nproperty list uchar int vertex_indices\nend_header\n" + vertices + "3 0 1 2\n")).geometries[0];
  assert.equal(mesh.kind, "Mesh");
  assert.equal(mesh.attributes.normal.array.length, 9);
  const points = parseScan("PLY", buffer(header + "end_header\n" + vertices)).geometries[0];
  assert.equal(points.kind, "Points");
});

test("면별 텍스처 좌표가 있는 바이너리 PLY는 인덱스가 없어도 삼각형 메시다", () => {
  const header = new TextEncoder().encode("ply\r\nformat binary_little_endian 1.0\r\ncomment TextureFile ColorMapping.png\r\nelement vertex 3\r\nproperty float x\r\nproperty float y\r\nproperty float z\r\nelement face 1\r\nproperty list uchar int32 vertex_indices\r\nproperty list uint8 float texcoord\r\nend_header\r\n");
  const bytes = new Uint8Array(header.length + 36 + 13 + 25);
  bytes.set(header);
  const view = new DataView(bytes.buffer);
  let offset = header.length;
  for (const value of [0, 0, 0, 1000, 0, 0, 0, 1000, 0]) { view.setFloat32(offset, value, true); offset += 4; }
  view.setUint8(offset++, 3);
  for (const index of [0, 1, 2]) { view.setInt32(offset, index, true); offset += 4; }
  view.setUint8(offset++, 6);
  for (const uv of [0, 0, 1, 0, 0, 1]) { view.setFloat32(offset, uv, true); offset += 4; }
  const data = parseScan("PLY", bytes.buffer).geometries[0];
  assert.equal(data.index, undefined, "Three.js expands face UVs into non-indexed triangles");
  assert.equal(data.kind, "Mesh");
  assert.deepEqual([...data.attributes.uv.array], [0, 0, 1, 0, 0, 1]);
  assert.equal(data.attributes.normal.array.length, 9);
  assert.deepEqual(data.box.max, [1000, 1000, 0]);
});

test("면별 색상 PLY는 메시를 유지하고 법선·UV만 있는 실제 점군은 Points다", () => {
  const header = "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\n";
  const mesh = parseScan("PLY", buffer(header + "element face 1\nproperty list uchar int vertex_indices\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2 255 0 0\n")).geometries[0];
  assert.equal(mesh.index, undefined);
  assert.equal(mesh.kind, "Mesh");
  assert.equal(mesh.attributes.color.array.length, 9);
  for (const faces of ["", "element face 0\nproperty list uchar int vertex_indices\n"]) {
    const points = parseScan("PLY", buffer(header + "property float nx\nproperty float ny\nproperty float nz\nproperty float s\nproperty float t\n" + faces + "end_header\n0 0 0 0 0 1 0 0\n1 0 0 0 0 1 1 0\n0 1 0 0 0 1 0 1\n")).geometries[0];
    assert.equal(points.kind, "Points");
    assert.equal(points.attributes.uv.array.length, 6);
  }
});

test("빈 OBJ는 기존 형상으로 복구할 수 있는 오류를 반환한다", () => {
  assert.throws(() => parseScan("OBJ", buffer("")), /EMPTY_MODEL/);
});

test("Open3D double 좌표 PLY는 WebGL용 float32와 정규화된 정점 색상으로 복원된다", () => {
  const header = new TextEncoder().encode("ply\nformat binary_little_endian 1.0\ncomment Created by Open3D\nelement vertex 3\nproperty double x\nproperty double y\nproperty double z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face 1\nproperty list uchar uint vertex_indices\nend_header\n");
  const bytes = new Uint8Array(header.length + 3 * 27 + 13);
  bytes.set(header);
  const view = new DataView(bytes.buffer);
  let offset = header.length;
  for (const vertex of [[0.1, -1, 0, 255, 0, 0], [2, -1, 0, 0, 255, 0], [0.1, 1, 0, 0, 0, 255]]) {
    for (const coordinate of vertex.slice(0, 3)) { view.setFloat64(offset, coordinate, true); offset += 8; }
    for (const color of vertex.slice(3)) view.setUint8(offset++, color);
  }
  view.setUint8(offset++, 3);
  for (const index of [0, 1, 2]) { view.setUint32(offset, index, true); offset += 4; }
  const source = bytes.slice();
  const parsed = parseScan("PLY", bytes.buffer);
  const cloned = structuredClone(parsed.geometries, { transfer: parsed.transfers });
  const geometry = restoreScanGeometry(cloned[0]);
  assert.equal(cloned[0].kind, "Mesh");
  assert.ok(geometry.attributes.position.array instanceof Float32Array);
  assert.deepEqual([...geometry.attributes.position.array], [Math.fround(0.1), -1, 0, 2, -1, 0, Math.fround(0.1), 1, 0]);
  assert.ok(geometry.attributes.color.array instanceof Uint8Array);
  assert.equal(geometry.attributes.color.normalized, true);
  assert.deepEqual([...geometry.attributes.color.array], [255, 0, 0, 0, 255, 0, 0, 0, 255]);
  assert.deepEqual([...geometry.index.array], [0, 1, 2]);
  assert.deepEqual([...geometry.attributes.normal.array], [0, 0, 1, 0, 0, 1, 0, 0, 1]);
  assert.deepEqual(geometry.boundingBox.min.toArray(), [Math.fround(0.1), -1, 0]);
  assert.deepEqual(bytes, source, "원본 PLY 데이터는 바꾸지 않는다");
  geometry.dispose();
});

test("float64 법선·UV도 메시와 점군 모두 GPU에 올릴 수 있다", () => {
  const header = "ply\nformat ascii 1.0\nelement vertex 3\nproperty float64 x\nproperty float64 y\nproperty float64 z\nproperty double nx\nproperty double ny\nproperty double nz\nproperty double s\nproperty double t\n";
  const vertices = "0 0 0 0 0 1 0 0\n1 0 0 0 0 1 1 0\n0 1 0 0 0 1 0 1\n";
  for (const mesh of [false, true]) {
    const data = parseScan("PLY", buffer(header + (mesh ? "element face 1\nproperty list uchar uint vertex_indices\n" : "") + "end_header\n" + vertices + (mesh ? "3 0 1 2\n" : ""))).geometries[0];
    assert.equal(data.kind, mesh ? "Mesh" : "Points");
    for (const name of ["position", "normal", "uv"]) assert.ok(data.attributes[name].array instanceof Float32Array, name);
    assert.deepEqual([...data.attributes.uv.array], [0, 0, 1, 0, 0, 1]);
  }
});

test("분할 OBJ 읽기는 음수 인덱스·UV·법선·재질·다각형을 유지한다", async () => {
  const text = "o panel\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nvn 0 0 1\nusemtl paint\ns off\nf -4/1/1 -3/2/1 -2/3/1 -1/4/1\nusemtl trim\ns 1\nf 1/1 2/2 3/3\n";
  const old = parseScan("OBJ", buffer(text)).geometries[0];
  const streamed = parseScan("OBJ", null, await parseObjStream(new Blob([text]))).geometries[0];
  for (const key of ["position", "uv", "normal"]) assert.deepEqual(streamed.attributes[key].array, old.attributes[key].array);
  assert.deepEqual(streamed.groups, old.groups);
  assert.deepEqual(streamed.materials.map(({ name, flatShading }) => ({ name, flatShading })), old.materials.map(({ name, flatShading }) => ({ name, flatShading })));
  assert.deepEqual(streamed.box, old.box);
});

test("OBJ 본체 끝의 선분은 본체·상단 장치의 재질과 UV를 바꾸지 않는다", async () => {
  const body = [
    "mtllib 22.mtl", "o cabinet", "v 0 0 0", "v 1 0 0", "v 0 1 0",
    "vt 0 0", "vt 1 0", "vt 0 1", "vn 0 0 1", "usemtl Material.001", "f 1/1/1 2/2/1 3/3/1",
  ].join("\n");
  const top = "o top\nusemtl Material.004\nf 1 2 3\nusemtl Material.003\nf 1/1 2/2 3/3";
  const original = body + "\n" + "l 1 2\n".repeat(25) + top;
  const { geometries, objInfo, transfers } = await parseScanSource({ type: "OBJ", blob: new Blob([original]) });
  assert.deepEqual(objInfo, { materialLines: ["mtllib 22.mtl"], hasUv: true });
  assert.deepEqual(geometries.map((g) => g.kind), ["Mesh", "LineSegments", "Mesh"]);
  const [cabinet, lines, device] = structuredClone(geometries, { transfer: transfers });
  assert.equal(lines.attributes.position.array.length, 25 * 2 * 3);
  assert.equal(lines.attributes.normal, undefined);
  assert.equal(lines.materials[0].type, "LineBasicMaterial");
  assert.equal(cabinet.materials[0].name, "Material.001");
  assert.deepEqual(device.materials.map((m) => m.name), ["Material.004", "Material.003"]);
  const baseline = await parseScanSource({ type: "OBJ", blob: new Blob([body, "\n", top]) });
  for (const [i, mesh] of [cabinet, device].entries()) {
    assert.deepEqual(mesh.attributes, baseline.geometries[i].attributes);
    assert.deepEqual(mesh.groups, baseline.geometries[i].groups);
    assert.deepEqual(mesh.box, baseline.geometries[i].box);
  }
});

test("OBJ 연속 선분과 점이 면 사이에 있어도 인덱스·재질 그룹을 독립적으로 유지한다", async () => {
  const text = [
    "v 0 0 0", "v 1 0 0", "v 1 1 0", "vt 0 0", "vt 1 0", "vt 1 1",
    "usemtl panel", "f 1/1 2/2 3/3", "usemtl edge", "l -3/1 -2/2 -1/3", "p 2",
    "usemtl trim", "f 3 2 1", "l 3 1",
  ].join("\n");
  const { geometries: [mesh, lines, points] } = await parseScanSource({ type: "OBJ", buffer: buffer(text) });
  assert.deepEqual(mesh.materials.map((m) => m.name), ["panel", "trim"]);
  assert.deepEqual(mesh.groups.map((g) => g.count), [3, 3]);
  assert.deepEqual(lines.materials.map((m) => m.name), ["edge", "trim"]);
  assert.deepEqual(lines.groups.map((g) => [g.start, g.count]), [[0, 4], [4, 2]]);
  assert.deepEqual([...lines.attributes.position.array], [0,0,0, 1,0,0, 1,0,0, 1,1,0, 1,1,0, 0,0,0]);
  assert.deepEqual([...lines.attributes.uv.array], [0,0, 1,0, 1,0, 1,1, 0,0, 0,0]);
  assert.equal(points.kind, "Points");
  assert.deepEqual([...points.attributes.position.array], [1, 0, 0]);
  assert.equal(await parseObjStream(new Blob(["v 0 0 0\nv 1 0 0\nl 1 2"])), null);
});

test("OBJ 청크 경계·CRLF·연속 행과 정점 색상을 보존한다", async () => {
  const text = "o 색상\r\nv 0 0 0 1 0 0\r\nv 1 0 0 0 1 0\r\nv 0 1 0 0 0 1\r\nf 1 2 \\\r\n3\r\n";
  const bytes = new TextEncoder().encode(text);
  const source = { stream: () => new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
    controller.close();
  } }) };
  const [result] = await parseObjStream(source);
  assert.equal(result.geometry.attributes.position.count, 3);
  assert.deepEqual([...result.geometry.attributes.color.array], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual([...result.geometry.attributes.normal.array], [0, 0, 1, 0, 0, 1, 0, 0, 1]);
  assert.equal(await parseObjStream(new Blob(["v 0 0 0\np 1\n"])), null);
  await assert.rejects(parseObjStream(new Blob(["v 0 0 0\nf 1 2 3\n"])), /정점 참조/);
});
