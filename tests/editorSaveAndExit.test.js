import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { setImmediate } from "node:timers";
import { beginProtectedSave, getNavigationGuard, showProtectedProgress, allowAppNavigation } from "../src/navigationGuard.js";

const source = readFileSync(new URL("../src/features/digitalTwin/editor/DigitalTwinEditorPage.jsx", import.meta.url), "utf8");
function callback(name, context) {
  const start = source.indexOf("useCallback(", source.indexOf(`const ${name} =`)) + "useCallback(".length;
  const end = source.indexOf("\n  }, [", start) + 4;
  return runInNewContext(`(${source.slice(start, end)})`, context);
}

function harness(t, { failAt, pauseAt, temporary = false } = {}) {
  const calls = [];
  const previousWindow = globalThis.window;
  globalThis.window = Object.assign(new EventTarget(), {
    location: { href: "https://example.com/editor" }, history: { state: null }, localStorage: {},
  });
  t.after(() => {
    assert.equal(getNavigationGuard(), null, "Every completion path must release the navigation guard");
    globalThis.window = previousWindow;
  });
  let resume;
  let savedLayout;
  const remote = async (stage, signal, result) => {
    calls.push(stage);
    assert.ok(savedLayout, "Local save must finish before any remote work");
    assert.ok(signal instanceof AbortSignal);
    assert.ok(getNavigationGuard(), "Navigation must stay blocked until the server confirms the save");
    if (stage === pauseAt) await new Promise((resolve) => { resume = resolve; });
    if (stage === failAt) throw new Error(stage);
    return result;
  };
  const context = {
    AbortController, isSaving: false, pendingAssetUploads: 0, showProjectSave: true,
    beginProtectedSave, getNavigationGuard, showProtectedProgress,
    activeSessionProject: () => temporary ? { id: "local-id" } : null,
    projectSaveControllerRef: { current: null },
    exitSnapshotRef: { current: { values: [["layout", null]] } },
    initialSetupTouchedRef: { current: false }, leavingRef: { current: false },
    showObservationScopeSelector: false,
    restoreEditorSnapshot: () => calls.push("restore"),
    setShowExitDialog: () => calls.push("exitDialog"),
    STEP_TRANSITION_ACTION_IDS: { CANCEL: "cancel", SAVE_AND_EXIT: "save" },
    editor: { observationWorkflow: { configured: true, scopeType: "SINGLE" }, projectName: "TR-L1",
      allMonitoringEquipment: [{}], layoutDocument: { name: "TR-L1", sensorBindings: [{ id: "s1", serialNumber: "" }] } },
    saveLayout: (layout) => {
      assert.ok(getNavigationGuard(), "The guard must cover serialization as well as upload");
      calls.push("local");
      if (failAt === "local") throw new Error("QuotaExceededError");
      savedLayout = layout;
      return layout;
    },
    setSaveStatus: () => {},
    reportSaveFailure: () => {},
    setStepTransitionPrompt: (prompt) => calls.push(prompt ? "prompt" : "clearPrompt"),
    setIsSaving: (value) => { context.isSaving = value; }, setHasUnsavedChanges: () => calls.push("clean"),
    navigateToAppRoute: (route) => {
      assert.equal(allowAppNavigation(), true, "Release the guard before navigating on completion");
      calls.push(route);
    }, projectApiBase: "/api",
    readProjects: () => ({ activeId: "local-id", projects: [] }),
    persistImportedProject: async (id, dependencies, { signal, layout, navigationGuard }) => {
      assert.equal(id, "local-id");
      assert.equal(layout, savedLayout);
      assert.equal(typeof navigationGuard.release, "function");
      await remote("persist", signal);
      signal.throwIfAborted();
      return { projectId: "server-id", revision: 1 };
    },
    window: globalThis.window,
  };
  context.saveAndReturnToProjects = callback("saveAndReturnToProjects", context);
  return { calls, context, save: context.saveAndReturnToProjects,
    leave: callback("requestReturnToProjects", context),
    action: callback("handleStepTransitionAction", context),
    resume: () => resume(), layout: () => savedLayout };
}

for (const failAt of [undefined, "persist"]) {
  test(`unfinished setup exits only after confirmed server save: ${failAt ?? "server success"}`, async (t) => {
    const h = harness(t, { failAt });
    await h.save();
    assert.equal(h.layout(), h.context.editor.layoutDocument);
    assert.equal(h.calls.includes("prompt"), false);
    if (failAt) assert.equal(h.calls.includes("/projects"), false);
    else assert.deepEqual(h.calls.slice(-3), ["clean", "clearPrompt", "/projects"]);
  });
}

test("local storage failure keeps the editor and releases the guard for retry", async (t) => {
  const h = harness(t, { failAt: "local" });
  await h.save();
  assert.deepEqual(h.calls, ["local", "prompt"]);
  assert.equal(h.context.isSaving, false);
});

for (const stage of ["PENDING", "DONE"]) {
  test(`save preserves ${stage} setup and blocks duplicate actions until the server responds`, async (t) => {
    const pauseAt = "persist";
    const h = harness(t, { pauseAt });
    h.context.editor.layoutDocument.equipmentSetup = { steps: { SENSOR: stage } };
    const pending = h.save();
    let finished = false;
    void pending.finally(() => { finished = true; });
    while (!h.calls.includes(pauseAt) && !finished) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(h.calls.includes(pauseAt), `Save completed without reaching ${pauseAt}`);
    await h.save();
    assert.equal(h.calls.filter((call) => call === "local").length, 1, "Repeated clicks must not start another save");
    const signal = h.context.projectSaveControllerRef.current.signal;
    const callsWhileSaving = [...h.calls];
    h.leave();
    h.action("cancel");
    assert.equal(signal.aborted, false);
    assert.equal(allowAppNavigation(), false);
    assert.deepEqual(h.calls, callsWhileSaving, "Exit and cancel must not change state during save");
    h.resume();
    await pending;
    assert.equal(h.calls.filter((call) => call === "/projects").length, 1);
    assert.equal(h.layout().equipmentSetup.steps.SENSOR, stage);
    assert.equal(h.calls.filter((call) => call === "persist").length, 1);
    assert.equal(h.context.projectSaveControllerRef.current, null);
    assert.equal(h.context.isSaving, false);
  });
}

test("temporary project remains editable after a failed server save", async (t) => {
  const h = harness(t, { failAt: "persist", temporary: true });
  await h.save();
  assert.equal(h.calls.includes("/projects"), false);
  assert.equal(h.calls.includes("clean"), false);
  assert.equal(h.context.isSaving, false);
  assert.equal(getNavigationGuard(), null);
});

test("explicit save-and-exit choice stays in editor when the server fails", async (t) => {
  const h = harness(t, { failAt: "persist" });
  await h.action("save");
  assert.equal(h.calls.includes("persist"), true);
  assert.equal(h.calls.includes("/projects"), false);
  assert.equal(h.context.isSaving, false);
  assert.equal(getNavigationGuard(), null);
});

test("review saves incomplete settings without marking the step done or redirecting to a missing setting", () => {
  const panel = readFileSync(new URL("../src/features/digitalTwin/editor/components/MonitoringSettingsPanel.jsx", import.meta.url), "utf8");
  const handler = panel.slice(panel.indexOf("function saveReview()"), panel.indexOf("function setStep("));
  let requested = 0;
  runInNewContext(handler + "\nsaveReview();", {
    getSetupStepValidation: () => ({ step: "SENSOR" }), setupContext: {},
    onUpdateEquipment: () => assert.fail("Must preserve the unfinished step"),
    onRequestSave: () => { requested++; },
  });
  assert.equal(requested, 1);
});

test("unchanged server project leaves without offering a redundant save", (t) => {
  const h = harness(t);
  h.context.showProjectSave = false;
  h.leave();
  assert.deepEqual(h.calls, ["restore", "/projects"]);
});

test("untouched new project returns directly without saving or prompting", (t) => {
  const h = harness(t);
  h.context.editor.projectName = "";
  h.context.editor.observationWorkflow.configured = false;
  h.leave();
  assert.deepEqual(h.calls, ["restore", "/projects"]);
  assert.equal(h.context.leavingRef.current, true);
});

for (const route of ["reentry", "nameEdited", "existing"]) {
  test(`scope selector keeps exit choices for ${route}`, (t) => {
    const h = harness(t);
    h.context.editor.projectName = "";
    h.context.editor.observationWorkflow.configured = false;
    if (route === "reentry") h.context.showObservationScopeSelector = true;
    if (route === "nameEdited") h.context.initialSetupTouchedRef.current = true;
    if (route === "existing") h.context.exitSnapshotRef.current.values[0][1] = "{}";
    h.leave();
    assert.deepEqual(h.calls, ["exitDialog"]);
  });
}
