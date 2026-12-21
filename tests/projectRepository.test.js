import test from "node:test";
import assert from "node:assert/strict";
import { canOpenProjectViewer, createProject, getProjectDetails, markProjectSavedRevision, openProject, openRemoteProject, readProjects, removeProject, roiStorageKey, PROJECT_STORAGE_KEY } from "../src/features/portal/projects/projectRepository.js";
import { LAYOUT_STORAGE_KEY } from "../src/features/digitalTwin/editor/model/layoutInitialization.js";

import { getSessionStorage } from "../src/features/portal/projects/projectSession.js";

function storageWith(layout) {
  const data = new Map(layout ? [[LAYOUT_STORAGE_KEY, JSON.stringify(layout)]] : []);
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
}
const world = (name) => ({ version: 18, savedAt: "2026-09-07T00:00:00.000Z", hierarchy: { nodes: [{ id: "SITE_MAIN", type: "SITE", name }] }, observationWorkflow: { configured: true, scopeType: "SITE" }, equipmentAssetBindings: [{ assetId: "keep-local-asset" }] });

test("미완성 임시 구성과 최신 저장본 모두 게시 여부와 무관하게 뷰어로 열린다", () => {
  const layout = { ...world("구성 중"), projectStatus: "DRAFT", observationWorkflow: { configured: false } };
  assert.equal(canOpenProjectViewer({ id: "temp", layout }), true);
  assert.equal(canOpenProjectViewer({ projectId: "server", savedRevision: 1, publishedRevision: null }), true);
  assert.equal(canOpenProjectViewer({ projectId: "server", savedRevision: 2, publishedRevision: 1 }), true);
  assert.equal(canOpenProjectViewer({ projectId: "server", savedRevision: 0 }), false);
  assert.equal(canOpenProjectViewer({ id: "missing" }), false);
});

test("empty and unconfigured working documents are not sample projects", () => {
  assert.equal(readProjects(storageWith()).projects.length, 0);
  assert.equal(readProjects(storageWith({ ...world("draft"), observationWorkflow: { configured: false } })).projects.length, 0);
});

test("legacy document, second world, and subsequent edits survive project switches", () => {
  const storage = storageWith(world("기존 월드"));
  const first = readProjects(storage).projects[0];
  createProject(storage);
  assert.equal(getSessionStorage(storage).getItem(LAYOUT_STORAGE_KEY), null);
  assert.deepEqual(readProjects(storage).projects[0], first);
  getSessionStorage(storage).setItem(LAYOUT_STORAGE_KEY, JSON.stringify(world("새 월드")));
  const second = readProjects(storage).projects.find((project) => project.id !== first.id);
  openProject(first.id, storage);
  assert.deepEqual(JSON.parse(getSessionStorage(storage).getItem(LAYOUT_STORAGE_KEY)), first.layout);
  getSessionStorage(storage).setItem(LAYOUT_STORAGE_KEY, JSON.stringify(world("기존 월드 수정")));
  openProject(second.id, storage);
  assert.equal(JSON.parse(getSessionStorage(storage).getItem(LAYOUT_STORAGE_KEY)).hierarchy.nodes[0].name, "새 월드");
  assert.equal(JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY)).hierarchy.nodes[0].name, "기존 월드");
  assert.equal(readProjects(storage).projects.find((project) => project.id === first.id).layout.hierarchy.nodes[0].name, "기존 월드 수정");
  assert.equal(readProjects(storage).projects.length, 2);
});

test("corrupt storage is reported without replacing it", () => {
  const storage = storageWith();
  storage.setItem(LAYOUT_STORAGE_KEY, "{broken");
  assert.throws(() => readProjects(storage));
  assert.equal(storage.getItem(LAYOUT_STORAGE_KEY), "{broken");
});

test("new projects and server edits work without writing to browser storage", () => {
  const storage = storageWith(world("이전 저장본"));
  const original = storage.getItem(LAYOUT_STORAGE_KEY);
  storage.setItem = () => { throw new Error("Unexpected persistent write"); };
  createProject(storage);
  const adapter = getSessionStorage(storage);
  adapter.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(world("새 구성")));
  assert.ok(readProjects(storage).projects.find((project) => project.sessionOnly));
  openRemoteProject("server", world("서버 원본"), 1, storage);
  adapter.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(world("서버 수정")));
  assert.equal(storage.getItem(LAYOUT_STORAGE_KEY), original);
  assert.equal(storage.getItem(PROJECT_STORAGE_KEY), null);
});

test("saved representative image replaces the project card fallback", () => {
  const fallback = getProjectDetails({ id: "fallback", layout: world("기본 이미지") });
  const captured = getProjectDetails({
    id: "captured",
    layout: { ...world("대표 이미지"), representativeImage: "data:image/png;base64,captured" },
  });
  assert.equal(fallback.thumbnail, null);
  assert.equal(captured.thumbnail, "data:image/png;base64,captured");
});

test("step 1 photos from each saved equipment collection appear on local project cards", () => {
  const photo = "data:image/jpeg;base64,step-one-photo";
  const equipment = { id: "pump", metadata: { representativeImage: photo } };
  for (const collection of [
    { equipmentByFloorId: { floor: [equipment] } },
    { roomScenes: { room: { equipment: [equipment] } } },
    { equipment: [equipment] },
    { siteObjects: [equipment] },
  ]) {
    const storage = storageWith({ ...world("사진 프로젝트"), ...collection });
    const project = readProjects(storage).projects[0];
    assert.equal(getProjectDetails(project).thumbnail, photo);
    createProject(storage);
    getSessionStorage(storage).setItem(LAYOUT_STORAGE_KEY, JSON.stringify(world("다른 프로젝트")));
    const projects = readProjects(storage).projects;
    assert.equal(getProjectDetails(projects.find((item) => item.id === project.id)).thumbnail, photo);
    assert.equal(getProjectDetails(projects.find((item) => item.id !== project.id)).thumbnail, null);
  }
});

test("project snapshots keep priority and equipment photo updates and removal use the current saved instance", () => {
  const photo = "data:image/png;base64,current-photo";
  const oldPhoto = "data:image/png;base64,old-photo";
  const layout = {
    ...world("대표 사진 변경"),
    equipmentByFloorId: { floor: [{ id: "pump", metadata: { representativeImage: photo } }] },
    roomScenes: { room: { equipment: [{ id: "pump", metadata: { representativeImage: oldPhoto } }] } },
  };
  const storage = storageWith(layout);
  assert.equal(getProjectDetails(readProjects(storage).projects[0]).thumbnail, photo);
  assert.equal(getProjectDetails({ layout: { ...layout, representativeImage: oldPhoto } }).thumbnail, oldPhoto);
  layout.equipmentByFloorId.floor[0].metadata.representativeImage = null;
  storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  assert.equal(getProjectDetails(readProjects(storage).projects[0]).thumbnail, null);
});

test("equipment without a persistent photo is skipped when resolving the card image", () => {
  const photo = "data:image/webp;base64,saved-photo";
  const layout = { ...world("다중 설비"), equipmentByFloorId: { floor: [
    { id: "empty" },
    { id: "temporary", metadata: { representativeImage: "blob:expired" } },
    { id: "photo", metadata: { representativeImage: photo } },
  ] } };
  assert.equal(getProjectDetails({ layout }).thumbnail, photo);
});

test("remote draft activation preserves the previous working world and revision", () => {
  const storage = storageWith(world("기존 월드"));
  const firstId = readProjects(storage).activeId;
  openRemoteProject("server-id", world("서버 초안"), 3, storage, "server-id", {}, "external-id");
  assert.equal(readProjects(storage).activeId, "server-id");
  assert.equal(readProjects(storage).projects.find((project) => project.id === firstId).layout.hierarchy.nodes[0].name, "기존 월드");
  assert.equal(readProjects(storage).projects.find((project) => project.id === "server-id").savedRevision, 3);
  markProjectSavedRevision("server-id", world("서버 초안"), 4, storage);
  assert.equal(readProjects(storage).projects.find((project) => project.id === "server-id").externalProjectId, "external-id");
  assert.equal(readProjects(storage).projects.find((project) => project.id === "server-id").savedRevision, 4);
});

test("deleting the active project removes its layout and ROI but keeps other projects", () => {
  const storage = storageWith(world("첫 월드"));
  const firstId = readProjects(storage).activeId;
  createProject(storage);
  getSessionStorage(storage).setItem(LAYOUT_STORAGE_KEY, JSON.stringify(world("삭제할 월드")));
  const deletedId = readProjects(storage).activeId;
  getSessionStorage(storage).setItem(roiStorageKey(deletedId), "[]");
  removeProject(deletedId, storage);
  assert.equal(JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY)).hierarchy.nodes[0].name, "첫 월드");
  assert.equal(storage.getItem(roiStorageKey(deletedId)), null);
  assert.equal(readProjects(storage).projects.length, 1);
  openProject(firstId, storage);
  assert.equal(readProjects(storage).projects[0].layout.hierarchy.nodes[0].name, "첫 월드");
});

test("deleting an inactive project leaves the active world untouched", () => {
  const storage = storageWith(world("첫 월드"));
  const firstId = readProjects(storage).activeId;
  createProject(storage);
  getSessionStorage(storage).setItem(LAYOUT_STORAGE_KEY, JSON.stringify(world("현재 월드")));
  removeProject(firstId, storage);
  assert.equal(readProjects(storage).projects.length, 1);
  assert.equal(JSON.parse(getSessionStorage(storage).getItem(LAYOUT_STORAGE_KEY)).hierarchy.nodes[0].name, "현재 월드");
});

test("failed local deletion restores the active layout and ROI", () => {
  const storage = storageWith(world("보존"));
  const id = readProjects(storage).activeId;
  storage.setItem(roiStorageKey(id), "[]");
  const write = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === PROJECT_STORAGE_KEY) throw new Error("QuotaExceededError");
    write(key, value);
  };
  assert.throws(() => removeProject(id, storage));
  assert.equal(JSON.parse(storage.getItem(LAYOUT_STORAGE_KEY)).hierarchy.nodes[0].name, "보존");
  assert.equal(storage.getItem(roiStorageKey(id)), "[]");
});
