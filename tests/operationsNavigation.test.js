import test from "node:test";
import assert from "node:assert/strict";
import { getOperationsSection, getViewerServicePath } from "../src/features/portal/viewer/operationsNavigation.js";

test("운영 메뉴 왕복 시 프로젝트와 개발자 모드를 유지한다", () => {
  const service = getViewerServicePath("assets", "?project=my%20project&developer=1");
  assert.equal(service, "/viewer/operations/assets?project=my+project&developer=1");
  assert.equal(getViewerServicePath(null, service.slice(service.indexOf("?"))), "/viewer?project=my+project&developer=1");
  assert.equal(getViewerServicePath("settings", "?project=P1&developer=0"), "/viewer/operations/settings?project=P1&developer=0");
  assert.equal(getViewerServicePath("assets", "?project=P1"), "/viewer/operations/assets?project=P1");
  assert.equal(getViewerServicePath(null, "?developer=1"), "/viewer");
  assert.equal(getViewerServicePath(null, "?project=P1&developer=unexpected"), "/viewer?project=P1");
});

test("담당자·접수·보고서는 자산 관리의 하위 경로로 이동하며 기존 주소도 인식한다", () => {
  for (const tab of ["people", "tickets", "reports"]) {
    assert.equal(getOperationsSection(`/viewer/operations/${tab}`), tab);
    assert.equal(getViewerServicePath(tab, "?project=P1&developer=1&asset=equipment%3AA&tab=info&ignored=yes"), `/viewer/operations/assets?project=P1&developer=1&asset=equipment%3AA&tab=${tab}`);
  }
  assert.equal(getViewerServicePath("assets", "?project=P1&asset=A&tab=tickets", { assetId: "B", tab: "overview" }), "/viewer/operations/assets?project=P1&asset=B");
  assert.equal(getViewerServicePath("assets", "?project=P1&asset=A&tab=tickets", { assetId: "", tab: "overview" }), "/viewer/operations/assets?project=P1");
  assert.equal(getViewerServicePath("assets", "?project=P1&tab=unknown"), "/viewer/operations/assets?project=P1");
  assert.equal(getViewerServicePath(null, "?project=P1&asset=A&tab=tickets&developer=1"), "/viewer?project=P1&developer=1");
  assert.equal(getViewerServicePath("settings", "?project=P1&asset=A&tab=tickets"), "/viewer/operations/settings?project=P1");
});
