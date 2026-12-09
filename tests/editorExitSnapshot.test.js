import test from "node:test";
import assert from "node:assert/strict";
import { captureEditorSnapshot, restoreEditorSnapshot } from "../src/features/portal/projects/editorExitSnapshot.js";
import { registerSessionProject, activateSessionProject, getSessionStorage } from "../src/features/portal/projects/projectSession.js";
import { readProjects, PROJECT_STORAGE_KEY, roiStorageKey } from "../src/features/portal/projects/projectRepository.js";
import { LAYOUT_STORAGE_KEY } from "../src/features/digitalTwin/editor/model/layoutInitialization.js";

for (const temporary of [false, true]) test(`discard restores layout and ROI without changing another project: temporary=${temporary}`, () => {
  const data = new Map(), storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
  const layout = { name: "Original", hierarchy: { nodes: [] }, observationWorkflow: { configured: true } };
  storage.setItem(PROJECT_STORAGE_KEY, JSON.stringify({ version: 1, activeId: "one", projects: [{ id: "one", layout }, { id: "two", layout }] }));
  if (temporary) { registerSessionProject({ id: "temp", layout }, { equipment: [], textures: [], custom: [] }, storage); activateSessionProject("temp", storage); }
  else storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  const snapshot = captureEditorSnapshot(storage), adapter = getSessionStorage(storage);
  adapter.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({ ...layout, name: "Changed" }));
  adapter.setItem(roiStorageKey(snapshot.id), JSON.stringify([{ id: "new" }]));
  restoreEditorSnapshot(snapshot, storage);
  assert.equal(readProjects(storage).projects.find((p) => p.id === snapshot.id).layout.name, "Original");
  assert.equal(adapter.getItem(roiStorageKey(snapshot.id)), snapshot.values[1][1]);
  assert.equal(readProjects(storage).projects.find((p) => p.id === "two").layout.name, "Original");
});
