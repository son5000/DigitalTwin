# 프로젝트 뷰어 진입 API

프론트 구현: [projectViewerApi.js](../../src/features/portal/projects/projectViewerApi.js), 호출 화면: [ProjectViewerPage.jsx](../../src/features/portal/projects/ProjectViewerPage.jsx). 공통 규칙은 [API 대응표](../integration/backend-api-coverage.md)를 따른다.

2026-12-15부터 에디터와 동일하게 `GET /api/v1/projects/{서버 UUID}?mode=editor`로 최신 저장본을 조회한다. `data.project`의 `id`, `revision`, 전체 `layout`(version 18)과 `assetManifest`를 검사한다. `publishedRevision`이 없거나 이전 버전이어도 진입한다. 이전 `mode=viewer` 호출과 게시 절차는 사용하지 않는다.

프로젝트 목록과 설비 직접 링크는 서버 UUID를 `project` 매개변수로 사용한다. 명시적인 미리보기와 임시 구성은 현재 탭의 작업본을 사용할 수 있다. 서버 프로젝트의 일반 링크를 열면 서버에 마지막으로 저장한 구성을 다시 조회한다. 실시간 설비 매핑에는 `externalProjectId`를 사용한다.

자산은 `assetManifest`의 종류에 따라 기존 표시 자산 glTF/GLB 또는 `NATIVE_BUNDLE` ZIP으로 복원한다. 파일 해시·의존성을 검사하며 누락된 hierarchy나 설비-자산 매핑은 오류로 표시한다. 상세 계약은 [자산 API](project-asset-api.md), [백엔드 전달 문서](../integration/backend-viewer-asset-handoff.md)를 참조한다. 실시간 상태는 [뷰어 실시간 API](project-viewer-live-api.md)의 별도 경로다. 기존 `GET /projects/{id}/viewer`와 `GET /projects/{id}/assets?revision=...`는 현재 백엔드 경로가 아니다.
