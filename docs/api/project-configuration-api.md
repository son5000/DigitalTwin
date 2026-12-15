# 프로젝트 생성·최신 구성 저장 API

현재 백엔드 계약의 기본 주소는 `/api/v1`이다. 프론트 구현: [projectConfigurationApi.js](../../src/features/portal/projects/projectConfigurationApi.js), 호출 화면: [DigitalTwinEditorPage.jsx](../../src/features/digitalTwin/editor/DigitalTwinEditorPage.jsx). 공통 주소·응답·식별자 규칙은 [API 대응표](../integration/backend-api-coverage.md)를 따른다.

2026-11-19 백엔드 전달용 단일 문서: [편집 저장·뷰어 반영·삭제 연동 계약](../integration/project-save-publish-delete-handoff.md). 기존 경로를 유지하며 전체 요청·응답·원본 자산·DB·오류·삭제 정책·인수 조건을 한 곳에 모았다.

## 호출 순서

1. 저장을 선택하면 자산이 있는 경우 `POST /project-assets`로 원본을 먼저 업로드한다. 신규 프로젝트에만 `POST /projects`로 `{name,scope,externalProjectId,clientRequestId}`를 전송한다. 생성 응답 `data.project.id`는 서버 UUID이고 초기 `revision`은 0이다.
2. `PUT /projects/{서버 UUID}/draft`로 `{baseRevision,layout,assetManifest,clientRequestId}`를 전달한다. `layout`은 미완료 단계까지 포함하는 version 18 전체 구성이다. 자산이 없으면 `assetManifest`는 빈 배열이다. 수정 시 같은 서버 UUID와 직전 저장 순번을 사용한다.
3. 응답의 `data.projectId`가 일치하고 `data.revision`이 증가하면 저장을 완료한다. 2026-12-15부터 별도 `/validate`·`/publish` 호출 없이 에디터와 뷰어에서 `GET /projects/{id}?mode=editor`로 최신 저장본을 연다.

요청 예시

```json
{"baseRevision":2,"layout":{"version":18,"name":"펌프 관측","hierarchy":{"nodes":[]}},"assetManifest":[],"clientRequestId":"f4f03928-1eaf-46fb-ae84-596ca8ae9a04"}
```

실제 요청은 전체 구성과 [원본 자산 참조](project-asset-api.md)를 포함한다. 충돌 시 `409 REVISION_CONFLICT`를 알리고 작업 내용을 현재 탭에 유지한다. 응답 유실 시 최신 저장본과 요청 내용을 대조한다. 세부 동작은 [저장·복원 계약 19절](../integration/project-save-publish-delete-handoff.md)을 따른다.
