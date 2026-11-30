import test from "node:test";
import assert from "node:assert/strict";
import { getViewerServicePath } from "../src/features/portal/viewer/operationsNavigation.js";

test("운영 메뉴 왕복 시 프로젝트와 개발자 모드를 유지한다", () => {
  const service = getViewerServicePath("assets", "?project=my%20project&developer=1");
  assert.equal(service, "/viewer/operations/assets?project=my+project&developer=1");
  assert.equal(getViewerServicePath(null, service.slice(service.indexOf("?"))), "/viewer?project=my+project&developer=1");
  assert.equal(getViewerServicePath("settings", "?project=P1&developer=0"), "/viewer/operations/settings?project=P1&developer=0");
  assert.equal(getViewerServicePath("assets", "?project=P1"), "/viewer/operations/assets?project=P1");
  assert.equal(getViewerServicePath(null, "?developer=1"), "/viewer");
  assert.equal(getViewerServicePath(null, "?project=P1&developer=unexpected"), "/viewer?project=P1");
});
