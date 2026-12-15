# 프로젝트 목록 조회 API

프론트 구현: [projectListApi.js](../../src/features/portal/projects/projectListApi.js), 호출 화면: [ProjectsPage.jsx](../../src/features/portal/projects/ProjectsPage.jsx). 기본 주소와 공통 응답은 [API 대응표](../integration/backend-api-coverage.md)를 따른다.

`GET /api/v1/projects?limit=20&cursor={cursor}`는 `data.items[]`와 `data.nextCursor`를 반환한다. 첫 페이지의 cursor는 생략하고, 다음 페이지 버튼은 받은 `nextCursor`를 그대로 보낸다. 백엔드 문서에는 `search`, `status`, `scope` 필터도 있지만 현재 프론트 화면은 사용하지 않는다.

프론트는 서버 `id`, `name`, `scope`, `revision`, `externalProjectId`를 읽고 ID로 중복 항목을 제외한다. `revision=0`은 생성만 된 상태다. 첫 저장 성공 후 `revision`이 1 이상이면 목록과 공유 링크에서 최신 구성을 연다. `publishedRevision` 및 단계 완료 여부는 진입 조건에서 제외한다.

서버 카드의 더보기에는 프로젝트 삭제를 제공하며, 신규 DELETE의 서버 구현은 [저장·조회·삭제 통합 계약](../integration/project-save-publish-delete-handoff.md)을 따른다. 프론트 호출은 구현했고 서버 지원은 미확인이다. 로컬 전용 프로젝트는 로컬 저장본만 삭제한다. 기존 `GET /projects` 프론트 제안에서 사용한 `schemaVersion`, `projectId`, `scopeType` 응답 계약은 현재 백엔드 원문이 아니다.
