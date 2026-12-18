# 프로젝트 생성·최신 구성 저장 API

현재 백엔드 계약의 기본 주소는 `/api/v1`이다. 프론트 구현: [projectConfigurationApi.js](../../src/features/portal/projects/projectConfigurationApi.js), 호출 화면: [DigitalTwinEditorPage.jsx](../../src/features/digitalTwin/editor/DigitalTwinEditorPage.jsx). 공통 주소·응답·식별자 규칙은 [API 대응표](../integration/backend-api-coverage.md)를 따른다.

2026-11-19 백엔드 전달용 단일 문서: [편집 저장·뷰어 반영·삭제 연동 계약](../integration/project-save-publish-delete-handoff.md). 기존 경로를 유지하며 전체 요청·응답·원본 자산·DB·오류·삭제 정책·인수 조건을 한 곳에 모았다.

## 호출 순서

1. 자산 등록이나 교체가 필요할 때만 `POST /project-assets`로 원본을 먼저 업로드한다. 신규 프로젝트에만 `POST /projects`로 `{name,scope,externalProjectId,clientRequestId}`를 전송한다. 생성 응답 `data.project.id`는 서버 UUID이고 초기 `revision`은 0이다.
2. `PUT /projects/{서버 UUID}/draft`로 `{baseRevision,layout,assetManifest,clientRequestId}`를 전달한다. `layout`은 미완료 단계까지 포함하는 version 18 전체 구성이다. 자산이 없으면 `assetManifest`는 빈 배열이다. 수정 시 같은 서버 UUID와 직전 저장 순번을 사용한다.
3. 응답의 `data.projectId`가 일치하고 `data.revision`이 증가하면 저장을 완료한다. 2026-12-15부터 별도 `/validate`·`/publish` 호출 없이 에디터와 뷰어에서 `GET /projects/{id}?mode=editor`로 최신 저장본을 연다.

## 기존 자산 참조와 부분 저장

2026-12-18 기준으로 저장 요청의 필드와 DB 스키마 변경은 요구하지 않는다. 아래 동작은 모의 서버로 검증했다.

| 변경 내용 | 프론트 요청 | 백엔드 확인 사항 |
|---|---|---|
| 서버 저장본을 열고 변경하지 않거나 원래 값으로 복원 | 저장 버튼을 숨기고 저장 요청 생략 | 새 revision 없음 |
| 프로젝트명·센서 위치 등 설정만 변경하고 검증된 원본 자산 유지 | 기존 프로젝트에 `PUT /projects/{id}/draft` 한 번. 전체 `layout`과 기존 `assetManifest` 전달 | 직전 업로드 없이도 같은 프로젝트에서 권한·해시가 유효한 기존 `asset_id` 참조 허용 |
| 모델·텍스처·대표 이미지 교체 또는 자산 동일성 확인 불가 | 남은 자산이 있으면 전체 원본 ZIP 등록 후 새 명세로 PUT. 모두 제거하면 빈 명세로 PUT | 최신 버전의 참조 갱신 및 과거 버전이 참조하는 자산 보존 |

운영 확인 시 `GET /projects/{id}?mode=editor`로 받은 단일 `NATIVE_BUNDLE`의 `asset_id`, `archive_sha256`, `manifest_sha256`을 기록한다. 이름만 바꿔 저장한 뒤 같은 ID를 다시 조회해 이름과 revision은 갱신되고 세 자산 값은 동일한지 확인한다. 다른 프로젝트의 자산 접근과 오래된 `baseRevision`에 대한 기존 검사는 유지한다.

### 부분 저장 도입 시 협의 사항

현재 PUT은 전체 구성을 교체하므로 일부 필드만 보내면 나머지 설정이 유실될 수 있다. 필드 단위 저장을 도입하려면 별도 부분 수정 경로와 변경·삭제 표현, 배열 항목의 ID 기준 처리, 기준 버전 충돌 응답을 먼저 합의한다. 파일 하나만 전송하려면 단일 ZIP 내부의 기존 파일을 재사용하고 교체·삭제할 파일을 식별하는 계약도 필요하다. 두 방식 모두 적용 후 전체 구성과 자산 명세를 같은 revision으로 조회할 수 있어야 한다.

## 전체 구성 저장 요청 예시

```json
{"baseRevision":2,"layout":{"version":18,"name":"펌프 관측","hierarchy":{"nodes":[]}},"assetManifest":[],"clientRequestId":"f4f03928-1eaf-46fb-ae84-596ca8ae9a04"}
```

실제 요청은 전체 구성과 [원본 자산 참조](project-asset-api.md)를 포함한다. 충돌 시 `409 REVISION_CONFLICT`를 알리고 작업 내용을 현재 탭에 유지한다. 응답 유실 시 최신 저장본과 요청 내용을 대조한다. 세부 동작은 [저장·복원 계약 19절](../integration/project-save-publish-delete-handoff.md)을 따른다.
