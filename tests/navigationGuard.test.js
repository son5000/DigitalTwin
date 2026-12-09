import test from "node:test";
import assert from "node:assert/strict";
import { beginProtectedSave, getNavigationGuard, allowHistoryNavigation } from "../src/navigationGuard.js";
import { navigateTo } from "../src/features/customAssets/core/customAssetNavigation.js";

test("saving blocks links, restores the route on back and warns before unload; release restores navigation", () => {
  const previous = globalThis.window, target = new EventTarget(), calls = [];
  globalThis.window = Object.assign(target, {
    location: { href: "https://example.com/projects", pathname: "/projects" },
    history: { state: { retained: 1 }, pushState(state, title, url) { calls.push(url); target.location.href = url; } },
  });
  const guard = beginProtectedSave("uploading", { title: "프로젝트 ZIP을 만들고 있습니다", help: "다운로드 준비 중" });
  try {
    assert.equal(getNavigationGuard().title, "프로젝트 ZIP을 만들고 있습니다");
    navigateTo("/editor");
    assert.deepEqual(calls, []);
    assert.equal(getNavigationGuard().navigationBlocked, true);
    assert.throws(() => beginProtectedSave("duplicate"), /다른 서버 저장/);
    target.location.href = "https://example.com/";
    assert.equal(allowHistoryNavigation(), false);
    assert.deepEqual(calls, ["https://example.com/projects"]);
    const unload = new Event("beforeunload", { cancelable: true });
    Object.defineProperty(unload, "returnValue", { writable: true, value: true });
    target.dispatchEvent(unload);
    assert.equal(unload.defaultPrevented, true);
    guard.update("draft");
    assert.equal(getNavigationGuard().message, "draft");
    guard.release();
    guard.release();
    assert.equal(getNavigationGuard(), null);
    assert.equal(allowHistoryNavigation(), true);
    const after = new Event("beforeunload", { cancelable: true });
    target.dispatchEvent(after);
    assert.equal(after.defaultPrevented, false);
  } finally { guard.release(); globalThis.window = previous; }
});
