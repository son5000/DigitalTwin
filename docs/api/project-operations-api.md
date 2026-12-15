# 자산관리·오퍼레이션 API 계약

기준일: 2026-11-30. **프론트 요청·상태 처리 구현 완료, 백엔드 엔드포인트·인증·DB 및 실서버 왕복 검증은 미확인**이다. 이 문서는 기존 전달 문서에서 확인되지 않은 운영 API의 신규 구현 계약이다. 모델·텍스처 파일을 다루는 [project-asset-api.md](project-asset-api.md)와 구분한다.

## 1. 데이터 소유와 조회 범위

| 값 | 서버 연결 프로젝트 | 순수 로컬 프로젝트 |
| --- | --- | --- |
| 월드 자산 이름·공간·배치 | 뷰어에서 연 구성 트리에서 유도. 프로젝트 저장·조회 API의 소유 | 로컬 구성 트리 |
| 자산 관리번호·모델·관리 상태·담당자·AS센터·점검/보증일·메모 | 프로젝트 공용 운영대장 API | 기존 localStorage 운영대장 |
| 담당자·AS센터 연락처·담당 대상·사용 중지 | 프로젝트 공용 운영대장 API | 로컬 운영대장 |
| 고장·정비 접수 및 상태·조치 이력 | 프로젝트 공용 운영대장 API | 로컬 운영대장 |
| 보고서 목록·불변 스냅샷 | 서버에서 기간·자산 조건으로 생성/조회 | 로컬 기록으로 생성/조회 |
| 알림과 확인·종결 이력 | 서버가 원본 이벤트에서 생성. 프론트 합성 알림은 업로드하지 않음 | 로컬 알림 수신 기록 |
| 마이페이지 이름·부서·직무·연락처 | 인증 사용자별 `/me`; 권한/인증 정보와 별도 | 로컬 표시 정보 |
| 테마·2D/3D·이동 효과 | 브라우저+프로젝트별 localStorage | 동일 |
| 검색·정렬·필터·미저장 입력 | React 메모리. 선택 자산/탭은 URL | 동일 |

`serverProjectId`가 있거나 `storageMode=SERVER`면 서버 운영 모드다. 뷰어 구성 로딩이 캐시로 대체되어 `LOCAL`이 되어도 서버 연결 식별자가 있으면 운영 데이터는 서버에 남는다. 경로에는 서버 UUID(`serverProjectId`, 없으면 SERVER 프로젝트 `id`)를 사용하고, 장치 매핑에 쓰는 `externalProjectId`를 보내지 않는다.

서버 오류·API 미설정·404·권한 오류 때 로컬 관리대장을 대신 보여주거나 저장하지 않는다. 기존 localStorage 업무 기록은 보존하되 자동 업로드/병합하지 않는다. 소유자·중복·대상 ID 검증 없는 자동 이관은 지원하지 않는다.

## 2. 경로와 요청

기본 주소는 기존 `VITE_PROJECT_API_BASE` 및 `projectRequest` 규칙을 재사용한다. 공통 접두사는 `/projects/{serverProjectId}/operations`이다. 모든 경로 ID는 URL 인코딩한다.

| Method | 접두사 뒤 경로 | 기능 |
| --- | --- | --- |
| GET | 없음 | 현재 프로젝트 공용 데이터 전체 + 현재 사용자 profile + 운영 revision 조회 |
| PUT | `/assets/{id}` | 단일 자산 관리정보 생성/수정(upsert) |
| PUT | `/people/{id}` | 담당자 또는 AS센터 생성/수정/사용 중지 |
| PUT | `/tickets/{id}` | 고장·정비 접수 생성/수정/상태 전환 |
| POST | `/reports` | 지정 기간·대상으로 서버 보고서 생성 |
| PATCH | `/notifications/{id}` | 기존 서버 알림 확인·종결·미확인 처리 |
| PUT | `/me` | 인증한 사용자의 운영 프로필 수정 |

현재 화면에 없는 물리 삭제 API는 만들지 않는다. 담당자 중지는 `archived=true`, 자산 중지는 `status="사용 중지"`, 접수 완료는 `status="완료"`를 사용하며 이력은 보존한다. 상세·목록·보고서 내려받기는 GET 스냅샷에서 조회한다. 자동 실시간 동기화는 없으며 진입, 수동 재조회, 저장 응답 시 갱신한다. 다른 사용자의 변경은 수동 재조회 또는 다음 저장의 revision 충돌로 감지한다.

모든 변경 요청 공통 필드:

```json
{ "baseRevision": 12, "clientRequestId": "UUID" }
```

`baseRevision`은 layout 저장 revision과 무관한 운영 revision이다. 한 요청은 한 항목만 변경하며 공용 기록이나 사용자 프로필 수정 모두 프로젝트 운영 revision을 원자적으로 증가시킨다. `clientRequestId`는 중복 실행 방지 키다. 서버는 인증 사용자+프로젝트+키로 동일 요청 결과를 보관하고 동일 키·다른 본문은 409로 거절한다. 같은 키 재전송은 revision 검사보다 먼저 기존 결과로 응답한다. 보관 시간은 최소 24시간이다. 클라이언트는 전송 결과가 불명확하면 자동 재전송하지 않고 재조회한다.

| 항목 | 공통 필드 외 요청 필드 |
| --- | --- |
| assets | `name, location, locationId, worldKey, code, model, status, managerId, centerId, inspectionDate, warrantyDate, note` |
| people | `kind, name, company, role, phone, email, hours, targets[], note, archived` |
| tickets | `title, assetId, locationId, priority, status, managerId, centerId, dueDate, description, resolution, notificationId` |
| reports | `id, title, from, to, assetId`(전체 보고서는 null), `timeZone="Asia/Seoul"` |
| notifications | `status, note` |
| me | `name, department, role, phone, email` |

upsert 경로 `id`는 월드 연결 자산이면 기존 복합 `worldKey` 문자열, 수동 등록은 프론트 UUID다. 서버는 UUID로만 제한하지 않는다. URL로 전달된 문자열을 저장 키로 유지한다. 클라이언트가 넣는 `history, actor, author, createdAt, updatedAt, sourceId, locationIds, missing, assetName, locationName`는 변경 요청에서 제외한다. 참조 이름과 시간·이력은 서버가 계산한다. `profile.role`은 직무 표시 문자열이지 권한 역할이 아니다.

## 3. 성공 응답

GET과 모든 변경 응답은 HTTP 200/201 + 아래 **전체 스냅샷** 형식이다. 빈 데이터도 필수 배열을 제공한다. 변경 응답은 저장된 canonical 데이터와 증가한 revision을 함께 반환한다. 204는 지원하지 않는다.

```json
{
  "request_id": "trace-id",
  "data": {
    "projectId": "server-project-uuid",
    "revision": 13,
    "operations": {
      "version": 1,
      "assets": [],
      "people": [],
      "tickets": [],
      "reports": [],
      "notifications": [],
      "profile": { "name": "김담당", "department": "설비팀", "role": "정비", "phone": "", "email": "" }
    }
  }
}
```

배열 항목은 고유한 문자열 `id`가 필수다. assets/people은 `name`, tickets/reports/notifications는 `title`을 반환한다. record는 입력 필드와 `createdAt, updatedAt, history[]`를 포함한다. history 원소는 `{at, actor, actorId, action, note}`를 권장하며 `at`은 ISO 8601, `actorId`는 인증 사용자 ID, actor는 기록 당시 표시 이름이다. 기존 이력을 클라이언트 값으로 교체하지 않는다.

보고서는 `{id,title,from,to,assetId,author,createdAt,assets:[],tickets:[],notifications:[]}`를 반환한다. 자산은 생성 시점의 전체 또는 지정 자산 현황, 접수·알림은 한국 시간 시작일 00:00:00 이상~종료일 다음 날 00:00:00 미만의 생성/수신 기록이다. 서버 저장소에서 집계하고 생성 이후 수정하지 않는다. CSV/JSON 다운로드는 조회한 스냅샷을 브라우저에서 직렬화한다.

알림은 원본 alarm/event ID를 안정적인 운영 `id`에 대응시킨다. `assetId`는 운영 자산 ID(권장), `equipmentId`는 중복 없는 프론트 설비 ID를 쓴다. 위치나 이름이 같다는 이유로 연결하지 않는다. 서버는 원본 이벤트별 중복 생성을 방지하고, 센서 알람 확인(W13)과 운영 처리 상태를 연동할 경우 한 트랜잭션 또는 명시적 비동기 상태로 일관성을 보장한다. 프론트의 합성 UUID/sourceKey를 서버 alarm ID로 해석하지 않는다.

## 4. 서버 검증·권한·충돌

- 프로젝트 읽기 권한과 자산/연락처/접수/보고서/알림 쓰기 권한을 요청마다 확인한다. `/me`는 본인만 수정하며 요청 본문의 사용자 ID를 신뢰하지 않는다. 기존 데모 sessionStorage 로그인은 서버 인증이 아니다.
- 현재 공통 요청은 `credentials: same-origin`이다. 같은 출처 reverse proxy 또는 별도 합의된 인증 계층이 필요하다. 다른 출처 쿠키·Bearer·CSRF 처리가 완료되었다고 간주하지 않는다. 인증 방식이 확정되지 않은 운영 서버를 공개 쓰기로 열지 않는다.
- 프로젝트 잠금/조건부 UPDATE로 `baseRevision` 일치 확인 → 참조/상태 검증 → 단일 항목 및 이력 갱신 → revision 증가 → 응답 스냅샷을 한 트랜잭션으로 처리한다. 알림의 서버 수신/상태 변경도 운영 revision을 갱신한다.
- 자산 `status`: 정상/점검 필요/고장/사용 중지. 연락처 `kind`: 담당자/AS센터. 접수 `status`: 접수/처리 중/보류/완료, `priority`: 긴급/높음/보통/낮음. 알림 `status`: 미확인/확인/종결.
- 이름/제목은 공백 불가. 접수는 자산 또는 위치와 증상이 필수이고 완료에는 조치 내용이 필요하다. 알림 종결에는 사유가 필요하다. 날짜는 유효한 YYYY-MM-DD이며 보고서 시작≤종료를 검증한다. 문자열 길이는 UI 제한(자산/연락처 이름 120, 접수/보고서 제목 160, 메모/증상 4000, 알림 사유 2000)을 서버에서도 적용한다.
- managerId/centerId/targets/assetId/locationId/notificationId의 프로젝트 소속과 유형을 확인한다. 비활성 연락처는 기존 연결 보존이 가능하나 신규 할당은 거절한다. 월드 연결 자산 이름·위치는 구성에서 검증/유도하고 관리정보 수정으로 layout을 변경하지 않는다.
- 401/403 권한, 404 프로젝트/항목 없음 또는 API 미구현, 409/412 revision 충돌, 400/422 입력 오류, 5xx 서버 실패. 오류 외피는 `{request_id,error:{code,message,fields}}`다. 권한 오류·충돌·시간초과·깨진 성공 응답은 재조회 전 저장을 차단한다. 400/422는 입력을 보존하고 수정·재저장을 허용한다.
- 조회는 누락 없는 스냅샷이어야 한다. 서버가 임의로 일부 페이지만 내려주면 보고서·자산 연결·알림 수가 틀어진다. 대규모 이력 운영 전에는 목록별 페이지네이션과 상세 API를 별도 버전으로 함께 구현해야 한다. 현 계약은 전체 조회형이며 무제한 규모 성능을 검증한 것이 아니다.

## 5. 저장·이관 정책

권장 DB 분리는 `dt_project_operations(project_id,revision,operations_json)` 공용 기록과 `dt_operator_profile(project_id,user_key,profile_json)` 개인 연락처다. [SQL 제안](../viewer/schema/viewer-configuration-schema.sql)은 실제 DB 마이그레이션이 아니다. 대규모 운영에서는 자산/접수/알림/이력을 별도 테이블로 정규화하되 API 원자성·식별자를 유지한다. idempotency 결과 보관소와 인증 사용자 FK는 실제 백엔드 스키마에 맞춰 구현한다.

`digital-twin-operations-v1:<encoded localProjectId>`는 순수 로컬 관리대장 및 기존 데이터 보존용이다. `digital-twin-viewer-preferences-v1:<encoded localProjectId>`는 theme/viewMode/movementEnabled만 저장한다. 새 설정 키가 없으면 기존 대장의 preferences 세 값만 읽는다. 같은 브라우저·프로젝트 사용자가 공유하는 설정이며 계정 간 동기화 기능은 아니다. profile과 업무 데이터는 서버 모드에서 이 저장소에 쓰지 않는다.

기존 `dt_user_state.operations_json`에 모든 업무를 사용자별로 넣는 설계는 신규 서버 운영대장의 기준으로 쓰지 않는다. 로컬 자료의 서버 이관은 이번 구현에 포함하지 않는다. 프로젝트 구성 `PUT /draft`와 ZIP에는 운영대장을 넣지 않는다.

## 6. 구현 위치와 인수

- 요청/허용 필드/응답 검증: `src/features/portal/viewer/operationsApi.js`.
- 서버·로컬 분기, 요청 중복 방지, 오류·revision: `operationsStore.js`, `useViewerOperations.js`.
- 폼 비동기 저장·상태 표시: `ViewerOperationsPage.jsx`, `AssetManagementWorkspace.jsx`, `OperationsStatus.jsx`.
- 보기 설정과 로컬 호환: `operationsModel.js`.
- 서버 ID 선택: `src/features/portal/projects/ProjectViewerPage.jsx`.

자동 검증은 `tests/operationsApi.test.js`와 기존 operationsModel/assetOperations/operationsNavigation 테스트에서 요청·응답, 로컬 격리, 서버 실패, 중복 제출, 충돌, 서버 canonical 이력, 보고서 조건을 확인한다. 실제 배포/DB/권한/CORS/브라우저 왕복 인수를 대신하지 않는다.

실서버 인수 순서: 인증된 두 사용자로 같은 프로젝트 조회 → 자산 생성/수정 → 연락처 연결/중지 → 정비 접수/완료 → 알림 확인/종결 → 자산별 보고서 생성/새 브라우저 다운로드 → 사용자 프로필 분리 → 동시 revision 충돌 → 네트워크 중단 후 중복 저장 여부 → localStorage 삭제 후 업무 기록 복원. 다른 프로젝트·권한 없는 사용자에 대한 403과 업무 데이터 비노출도 확인한다.

## 설비별 알림 및 뷰어 연동 점검 (2026-12-14)

자산 관리의 알림 탭은 선택한 자산의 운영 기록을 표시한다. 프로젝트 알림 센터는 전체 운영 기록을 미확인·확인·종결로 집계하며, 연결된 설비가 없는 기록도 조회한다. 두 화면은 같은 프로젝트 운영 스냅샷과 상태 변경 API를 사용한다.

프로젝트 센터는 최근 24시간, 자산별 탭은 최근 30일을 기본으로 조회한다. 두 화면 모두 최근 7일·30일·6개월, 전체 기간, 기간 지정과 전체 기간 미종결 조회를 지원한다. 기간 지정은 한국시간 시작일 00:00 이상부터 종료일 다음 날 00:00 미만까지 적용한다. 발생 시각은 `occurredAt`, `time`, `createdAt` 순서로 사용한다. 기간 조건은 프론트가 수신한 운영 스냅샷에 적용한다. 서버가 이력을 잘라 반환하면 이전 기간의 건수와 목록도 누락되므로, 대용량 이력을 별도로 페이징할 때는 기간별 집계와 목록 계약을 함께 정의해야 한다.

| 화면 기능 | 현재 프론트 연결 | 남은 연동 사항 |
| --- | --- | --- |
| 운영 알림 목록·상태·메모·이력 | `GET /projects/{id}/operations`, `PATCH /projects/{id}/operations/notifications/{id}`. 고장 접수에는 원본 운영 알림 ID를 전달 | 설비별 화면을 위해 추가 API는 필요하지 않다. 서버 응답에 안정적인 자산 또는 설비 식별자가 있어야 한다. |
| 새 운영 알림 자동 반영 | 진입·수동 재조회·저장 응답으로 갱신. 서버 프로젝트에서 프론트가 운영 알림을 생성하지 않는다. | 다른 운영자나 장치가 만든 변경을 즉시 표시하려면 프로젝트 운영 revision 변경 통지 또는 주기적 재조회가 필요하다. 현재 함체 이벤트 수신만으로 운영 원장을 갱신하지 않는다. |
| 개인별 열람 여부 | 뷰어 알림 버튼은 화면에서 열람한 경고를 기억한다. 운영 알림의 확인·종결은 공용 처리 이력이다. | 사용자·기기 간 읽음 상태를 동기화하는 계약과 FE 호출이 없다. 운영 이력 삭제는 기존 계약에서 지원하지 않는다. |
| 장치 경고 이력·확인 | 함체 스냅샷의 활성 경고와 기존 설비별 확인 경로가 있다. | `GET /enclosures/{uid}/alarms`, `POST /alarms/{id}/ack`를 원본 장치 ID에 연결해야 한다. 운영 알림 PATCH 성공만으로 장치 확인을 보장할 수 없다. |
| 관측 이력·청취 | 최근 스냅샷·센서 프레임 및 레거시 위치별 음원 요청 경로가 있다. | `GET /enclosures/{uid}/observations` 기간 조회, `POST /enclosures/{uid}/listen-sessions` 및 `DELETE /listen-sessions/{session_id}`의 시작·종료 흐름이 FE에 없다. |

점검 범위는 FE 호출 코드와 저장소의 백엔드 전달 계약이다. 실제 서버 제공 여부와 사용자별 권한은 운영 환경 검증 대상이다. ROI·임계치·장치 명령에 대한 기존 계약은 [프론트·백엔드 API 대응표](../integration/backend-api-coverage.md)를 참고한다.
