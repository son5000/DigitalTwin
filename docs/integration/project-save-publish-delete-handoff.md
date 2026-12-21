# 프로젝트 편집 저장·뷰어 반영·삭제 연동 계약

작성일: **2026-11-19** · 대상: DigitalTwin 프론트와 `/api/v1` 백엔드 개발자

최근 보완 **2026-12-17**. 20절에 기능별 시리얼 연결, 비전 샘플과 업로드 파일 구분 및 복원 조건을 정리했다. 17~19절의 원본 자산 전송·면별 이미지·최신 저장본 조회 규칙은 유지한다.

이 문서는 **백엔드 전달용 단일 문서**다. 아래 주소, 요청·응답, 저장 규칙, 파일 계약, 삭제 정책, 오류 처리와 인수 조건을 함께 구현하면 현재 프론트의 프로젝트 생명주기와 연결된다. 다른 문서의 링크는 참고 자료이며, 연결에 필요한 핵심 계약은 이 문서 안에 포함했다.

## 1. 현재 구현 상태와 작업 범위

ZIP을 가져오면 현재 탭에 임시로 구성한다. 목록 또는 에디터에서 서버 저장을 선택하면 자산 업로드, 필요한 경우 프로젝트 생성, 구성 저장을 순서대로 실행한다. 실패 시 복구와 진단은 [ZIP 적용 결과](zip-import-persistence-integration.md)를 따른다.

| 기능 | 프론트 현재 상태 | 백엔드 확인/구현 사항 |
|---|---|---|
| 프로젝트 생성 | 구현됨: `POST /projects` | 기존 전달 계약의 API. 실제 저장·응답 확인 필요 |
| 편집 내용 저장 | 구현됨: `PUT /projects/{id}/draft` | 전체 layout을 불변 revision으로 영속 저장 |
| 뷰어 진입 | 저장된 `revision`이 1 이상이면 목록에서 진입 | `publishedRevision`이 없거나 이전 값이어도 최신 저장본을 조회할 수 있어야 한다 |
| 편집·뷰어 조회 | 두 화면과 공유 링크 모두 `GET /projects/{id}?mode=editor` | 권한 확인 후 최신 `revision`과 같은 버전의 전체 `layout`, `assetManifest` 반환 |
| 원본 자산 파일 | 프론트 ZIP 업로드·복원 구현됨 | BE v1.0에서 `/project-assets`·`NATIVE_BUNDLE` 반영 보고. 실제 FE 저장·타 브라우저 복원은 공동 인수 대상 |
| 프로젝트 삭제 | 이번 변경에서 DELETE 요청·확인창·서버 성공 후 로컬 정리 구현 | **신규 `DELETE /projects/{id}` 구현 필요**. 기존 백엔드 전달 문서에는 없었음 |
| 대표 이미지 | 이미지가 없으면 아이콘만 표시 | 기존 `thumbnailUrl` 유지 |

이 저장소는 React/Vite 프론트이며 해당 `/api/v1` 서버 구현을 포함하지 않는다. 이 문서는 **서버 코드가 배포되었다는 보고가 아니다**. 저장·게시 경로는 기존 백엔드 전달 계약이고, 삭제·원본 자산 확장은 프론트가 호출할 구체적 구현 요구사항이다. 테스트의 모의 서버 응답 통과와 운영 서버의 영속 저장 성공은 구분한다.

## 2. 주소·인증·HTTP 공통 규칙

```dotenv
VITE_PROJECT_API_BASE=https://checklab.co.kr/api/v1
```

- 값은 `/api/v1`까지 포함하고 마지막 `/`는 프론트가 제거한다. Vite 환경 변수는 빌드 시 반영한다.
- 위 값이 없고 `VITE_MONITORING_API_BASE`가 `/api/fe/v1`로 끝나면 같은 호스트의 `/api/v1`을 사용한다. 둘 다 없으면 로컬 전용이다.
- 아래 경로는 모두 기본 주소 뒤에 붙는다. `/configuration`, `/viewer`, 프로젝트 `/assets`라는 별도 경로로 바꾸지 않는다.
- JSON 쓰기: `Content-Type: application/json`. 읽기·DELETE에는 JSON 본문과 Content-Type이 없다.
- `fetch`는 `credentials: "same-origin"`, `cache: "no-store"`다. 자동 Authorization 토큰, 교차 출처 쿠키 전송은 없다. 현재 데모 로그인은 API 인증 토큰이 아니다.
- 인증을 붙일 경우 같은 출처의 `/api/v1` 리버스 프록시/세션을 사용하거나 프론트 인증 계약을 함께 변경해야 한다. 서버에서 권한 검사는 반드시 실제 인증 주체에 대해 수행한다. 프론트의 local ID만으로 접근 권한을 인정하지 않는다.
- 다른 출처에서는 배포 프론트 Origin을 CORS 허용 목록에 등록한다. OPTIONS, GET, POST, PUT, DELETE와 Content-Type을 허용한다. CORS 실패도 프론트에서는 네트워크 실패로 보인다.
- JSON 요청 제한 시간은 30초다. 원본 자산은 17절의 단계별 유휴 시간을 적용한다. 클라이언트 취소가 서버 트랜잭션의 롤백을 보장하지 않는다.
- 조회는 `Cache-Control: no-store`로 응답한다. 저장·삭제 뒤 CDN/프록시가 이전 목록·뷰어를 반환하면 안 된다.

성공 응답은 HTTP 200/201과 다음 외피를 사용한다. **`data`는 객체**여야 한다.

```json
{"request_id":"trace-uuid","data":{"projectId":"server-uuid","revision":1}}
```

실패 응답은 적절한 HTTP 오류 코드와 다음 외피를 사용한다. HTTP 200 안에 error를 넣지 않는다.

```json
{"request_id":"trace-uuid","error":{"code":"REVISION_CONFLICT","message":"다른 편집 내용이 저장되었습니다.","details":{"currentRevision":4}}}
```

삭제 성공의 **204 No Content는 예외**로 JSON을 보내지 않는다. 프론트는 오류의 `message`, `code`, HTTP status를 읽는다. `details`는 백엔드 진단을 위해 추가할 수 있으나 현재 프론트가 자동 병합에 사용하지는 않는다.

## 3. 식별자와 버전: 서로 바꾸지 않는다

| 이름 | 생성 주체 / 의미 | 사용 위치 |
|---|---|---|
| `externalProjectId` | 프론트 프로젝트 ID, text. UUID로 제한하지 않음 | 생성 요청·자산 업로드·로컬/서버 카드 연결 |
| `id`, 요청 경로의 `{id}`, 응답 `projectId` | 서버가 발급한 프로젝트 UUID | draft/GET/DELETE |
| `layout.version` | JSON 구조 버전, 현재 **18** | 스키마 호환 검사 |
| `revision` | 프로젝트별 저장 순번, 최초 저장 1 | 편집·뷰어 조회 및 저장 결과 |
| `baseRevision` | 클라이언트가 마지막으로 저장/조회한 revision | 낙관적 잠금. 최초 저장 0 |
| `publishedRevision` | 기존 게시 기능의 선택 응답 필드 | 프론트의 진입·조회 기준에서 제외 |
| `asset_id` | 서버 원본 ZIP 또는 표시 자산 ID | `assetManifest[]` |
| `equipmentId`, `binding.id`, `assetId`, 센서/ROI ID | layout 내부 원문 식별자 | 타입·접두어·대소문자·참조를 그대로 보존 |

로컬 레지스트리는 `digital-twin-projects-v1`, 현재 편집본은 `digital-twin-editor-layout`에 저장한다. `serverProjectId`로 서버 UUID를 연결한다. 프로젝트를 생성했다고 로컬 ID를 서버 UUID로 치환하거나 layout 안의 설비 ID를 재발급하면 안 된다.

## 4. 실제 프론트 호출 순서

```mermaid
sequenceDiagram
  participant E as 에디터
  participant L as 현재 탭 메모리
  participant B as 백엔드
  participant V as 뷰어
  E->>L: version 18 전체 layout 저장
  opt 원본 파일 또는 커스텀 자산 존재
    E->>B: POST /project-assets (ZIP)
    B-->>E: asset 참조와 해시
  end
  opt 서버 ID가 없는 신규 프로젝트
    E->>B: POST /projects (externalProjectId)
    B-->>E: project.id
    E->>L: serverProjectId 연결
  end
  E->>B: PUT /projects/{id}/draft (baseRevision, layout, assetManifest)
  B-->>E: revision
  E->>L: savedRevision, serverSavedAt 기록
  V->>B: GET /projects/{id}?mode=editor
  B-->>V: 최신 revision, 전체 layout, assetManifest
  V->>B: 필요한 자산 파일 GET
```

- 사용자가 저장하면 미완료·완료·건너뛴 단계와 현재 배치를 함께 보낸다. 저장 성공은 `PUT /draft`의 서버 UUID와 증가한 `revision`을 확인한 시점이다.
- 같은 프로젝트에 다시 저장하면 다음 편집과 뷰어 진입은 새 버전을 읽는다. 예를 들어 기존 게시본이 5여도 최신 저장본이 6이면 두 화면 모두 6을 읽는다.
- 자산 업로드가 프로젝트 생성보다 먼저 실행될 수 있다. 업로드는 `externalProjectId`로 접수할 수 있어야 한다.
- API 주소가 없거나 서버 저장에 실패하면 현재 탭에 작업 내용을 유지한다. 목록의 `임시` 항목은 새로고침이나 탭 종료 전에 압축파일로 내보내거나 서버에 저장해야 한다.
- 자동 재시도·충돌 자동 병합·서버 강제 덮어쓰기는 하지 않는다. 쓰기 성공 응답이 유실되면 실제 서버 revision을 조회해 조정해야 한다.
- 이미 열린 뷰어는 새로고침하거나 다시 열어 변경된 구성을 조회한다. 센서 이벤트와 프로젝트 구성 변경은 별도로 처리한다.

## 5. 프로젝트 생성

`POST /projects`

```json
{
  "name":"1동 수배전반",
  "scope":"SINGLE_EQUIPMENT",
  "externalProjectId":"local-project-001",
  "clientRequestId":"ec1292ce-5e6b-4dd6-b934-80cd510e7c11"
}
```

`scope`: `SITE | BUILDING | SINGLE_EQUIPMENT | MULTI_EQUIPMENT | CUSTOM`.

```json
{
  "request_id":"trace-create",
  "data":{"project":{"id":"9543f04b-c357-4c20-919c-0fbbe1d5ff5f","externalProjectId":"local-project-001","name":"1동 수배전반","scope":"SINGLE_EQUIPMENT","revision":0,"publishedRevision":null}}
}
```

생성 요청에는 layout이 없다. 초기 revision=0, 게시본=null이다. 같은 소유권 범위의 externalProjectId로 재생성할 경우 기존 프로젝트를 반환해 중복 프로젝트를 만들지 않는다. 삭제된 ID에 대한 생성은 409 `PROJECT_DELETED`로 거절하고 새 프로젝트 ID를 사용하게 한다. 최초 draft가 아직 없는 revision 0 프로젝트는 일반 목록에서 제외하는 것을 이 계약의 기본 정책으로 한다. 현재 편집기 조회는 revision 1 이상과 layout을 필요로 한다.

## 6. 편집 내용 전체 저장

`PUT /projects/{서버 UUID}/draft`

```json
{
  "baseRevision":0,
  "layout":{
    "version":18,
    "savedAt":"2026-11-19T01:00:00.000Z",
    "name":"1동 부지",
    "projectStatus":"DRAFT",
    "hierarchy":{"rootId":"SITE_MAIN","activeRoomId":null,"selectedNodeId":"SITE_MAIN","nodes":[{"id":"SITE_MAIN","type":"SITE","name":"부지","parentId":null}]},
    "observationWorkflow":{"configured":true,"scopeType":"SITE"},
    "viewerPreset":{},
    "representativeImage":null,
    "siteEnvironment":{"width":40,"depth":40,"sizeMode":"MANUAL","groundMaterial":"CONCRETE","backgroundTheme":"LIGHT","terrain":null},
    "sitePaths":[],
    "siteObjects":[],
    "gridSettings":{},
    "roomScenes":{},
    "floorPlansById":{},
    "verticalStructuresByBuildingId":{},
    "equipmentByFloorId":{},
    "equipmentAssetBindings":[],
    "sensorBindings":[],
    "observationPoints":[],
    "serverBindings":[],
    "observationConfig":{"equipmentAssetBindings":[],"sensorBindings":[],"observationPoints":[],"serverBindings":[]}
  },
  "assetManifest":[],
  "clientRequestId":"170c2c45-693b-471e-92d3-5bf744567a11"
}
```

위 JSON은 **전송·보존 확인용 최소 예제**다. 실제 요청에서 `serializeLayout()`이 만든 전체 객체와 미등록 확장 필드를 보존한다.

```json
{"request_id":"trace-save","data":{"projectId":"9543f04b-c357-4c20-919c-0fbbe1d5ff5f","revision":1}}
```

### 저장 규칙

1. 프로젝트 권한·삭제 여부를 확인한다. 삭제와 저장은 같은 프로젝트 행 잠금으로 직렬화한다.
2. `baseRevision`은 0 이상의 정수이며 현재 초안 revision과 같아야 한다. 다르면 409 `REVISION_CONFLICT`다. 최초 초안 없음은 0으로 비교한다.
3. 새로운 revision = 기존 revision + 1. 전체 layout과 assetManifest를 동일 트랜잭션으로 저장한다. 기존 revision을 수정하지 않는다.
4. `name`, `scope`, `updatedAt` 목록 메타데이터도 최신 layout과 동기화한다. `updatedAt`은 서버 저장 시각이다. `layout.savedAt` 원문을 서버 시각으로 덮어쓰지 않는다.
5. `layout.projectStatus`가 `DRAFT`이거나 단계가 미완료여도 저장·조회할 수 있다. 단계별 진행 상태는 각 설비의 `metadata.detailSetup.steps`에 유지한다.
6. null, false, 0, 빈 배열, 배열 순서, 객체 키, 미지의 중첩 필드를 보존한다. 검색용 테이블에서 layout을 재조립하지 않는다. JSON 문자열 이스케이프/공백 변화는 허용하지만 수치·문자·구조는 동일해야 한다.
7. `clientRequestId`로 요청을 추적한다. 프로젝트 생성·저장의 멱등성을 가정하지 않는다. 응답을 받지 못하면 12절에 따라 기존 요청의 처리 결과를 먼저 대조한다.

### layout 전체 항목의 보존 위치

| JSON 경로 | 보존해야 하는 내용 |
|---|---|
| `hierarchy` | root/active/selected ID, nodes의 부모 관계·건물 층 정보 |
| `observationWorkflow` | 범위·configured·단계·viewerSettings와 중첩 옵션 |
| `siteEnvironment`, `sitePaths`, `siteObjects`, `gridSettings` | 부지·지형·재질·객체 변환·격자 |
| `roomScenes[roomId]` | 방 내부 설비·detailAssets·장면 전체 |
| `floorPlansById[floorId]`, `verticalStructuresByBuildingId[buildingId]` | 평면도·구조물 원문 |
| `equipmentByFloorId[floorId][]` | 설비 치수·변환·metadata·함체·문·슬롯·재질·커스텀 정의 |
| 설비의 `metadata.representativeImage` | 1단계 대표 사진. 프로젝트 대표 사진과 별개 |
| `representativeImage` | 프로젝트 단위 대표 이미지. 로컬 카드에서 우선 사용 |
| `viewerPreset` | 시작 시점·설비별 시점·가상 카메라·조명·표시 옵션 |
| `equipmentAssetBindings[]` | 설비-원본 자산 연결·스캔 정합·실측/외관 표시·좌표 변환 |
| `sensorBindings[]` | 센서 연결·위치·시야·이미지 변환·열화상/초음파 텍스처·보정 |
| `observationPoints[]` | ROI 형상·대상 설비·측정 항목·판정 기준·좌표계 |
| `serverBindings[]` | 서버 데이터 연결 설정 |
| `observationConfig` | 위 4개 binding/point 배열의 동일 내용 복제 |

각 중첩 객체는 JSON/JSONB 그대로 저장한다. `equipmentByFloorId`와 `roomScenes`의 서로 다른 데이터 위치를 임의 병합하거나 중복으로 판단해 삭제하지 않는다. 최상위 4개 배열과 observationConfig 안의 4개 배열은 같은 값이어야 하며, 불일치가 있으면 어느 필드가 다른지 오류에 포함한다.

단위: 일반 장면 위치·크기는 m, rotation은 rad. 카메라 fov·센서 fieldOfView·문 angle은 deg. 모델 정합의 `alignment.unit`은 원본 MM/CM/M 구분이다. 행렬의 저장 순서·벡터 규칙·UV 원점은 각 객체에 저장된 규약을 유지한다. 서버는 표시 단위 cm/mm로 역변환하지 않는다. 런타임 Three.js 객체·objectUrl·undo 기록·실시간 센서 스트림은 이 API의 저장 대상이 아니다. 저장된 미리보기 수치를 실측 데이터로 해석하지 않는다.

### 크기 제한 — 반드시 맞출 항목

- 현재 프론트는 `JSON.stringify(layout)`의 UTF-8 바이트가 **1,048,576 bytes(1MiB)**를 넘으면 요청 전에 거절한다. 서버도 같은 layout 한도를 적용한다. 요청 외피·manifest를 포함한 HTTP body 한도는 이보다 충분히 크게 설정한다(예: 2MiB).
- inline data URL 대표 사진은 이 크기에 포함된다. 사진 업로드 UI의 2MB 제한은 **서버 구성 JSON 1MiB 제한과 별개**다. 사진을 포함한 구성이 1MiB를 넘으면 현재는 로컬에만 저장될 수 있다.
- 이 변경은 기존 서버의 한도를 임의로 늘리거나 사진 전용 업로드 API를 추가하지 않는다. 큰 사진의 별도 영속 참조 전송 또는 JSON 상한 확대는 프론트·백엔드 공동 변경이 필요하다. 이 조건을 해결하지 않고 모든 크기의 사진 저장이 호환된다고 승인하면 안 된다.

## 7. 저장 검증과 기존 게시 API

사용자는 목록이나 에디터에서 저장을 선택한다. FE는 별도의 `POST /projects/{id}/validate` 또는 `POST /projects/{id}/publish`를 호출하지 않는다. 다른 클라이언트가 사용하는 게시 API와 서버의 이력 보관 정책은 유지할 수 있다.

- **저장 허용** — 일부 센서 미연결, ROI 미설정, 단계 미완료. 미설정 값과 설정한 값을 구분해 보존한다.
- **계속 검사** — 권한, 구성 버전과 필수 구조, 자산 소유권·무결성, 허용 크기, `baseRevision` 일치. 다른 사용자가 먼저 저장했으면 409 충돌을 전달하고 강제 재시도하지 않는다.
- **권한** — 조회 권한과 수정 권한을 서버에서 구분한다. 뷰어 링크를 열어도 쓰기 권한을 부여하지 않는다. 조회 전용 계정에서 `mode=editor` 호출을 거절하는 정책이 있으면 같은 최신 구성을 읽을 수 있는 읽기 전용 경로를 FE와 협의한다.

## 8. 편집·뷰어 조회 및 목록

`GET /projects/{id}?mode=editor`로 최신 저장본을 읽는다. 에디터·뷰어·설비 직접 링크 모두 같은 조회 함수를 사용한다.

기존 `?mode=viewer`는 미게시 프로젝트에서 409가 발생할 수 있어 이 프론트에서 호출하지 않는다.

응답의 `layout`에는 6절의 실제 전체 저장 객체, `assetManifest`에는 그 revision과 함께 저장한 배열이 들어간다. 아래에서 layout은 구조 설명을 위해 축약했다.

```json
{
  "request_id":"trace-read",
  "data":{"project":{
    "id":"9543f04b-c357-4c20-919c-0fbbe1d5ff5f",
    "externalProjectId":"local-project-001",
    "revision":1,
    "layout":{"version":18,"hierarchy":{"nodes":[]}},
    "assetManifest":[]
  }}
}
```

`revision`은 반환한 구성과 자산의 저장 순번이다. 프론트는 `version=18`, `hierarchy.nodes`, manifest를 검사하고 파일 복원 후 화면을 연다. 권한 거부, 삭제, 필수 구조 오류나 자산 복원 실패가 발생하면 오류를 표시한다.

`GET /projects?limit=20&cursor={opaqueCursor}`

```json
{
  "request_id":"trace-list",
  "data":{
    "items":[{
      "id":"9543f04b-c357-4c20-919c-0fbbe1d5ff5f",
      "externalProjectId":"local-project-001",
      "name":"1동 수배전반",
      "scope":"SINGLE_EQUIPMENT",
      "revision":2,
      "publishedRevision":1,
      "createdAt":"2026-11-19T01:00:00Z",
      "updatedAt":"2026-11-19T02:00:00Z",
      "thumbnailUrl":"https://checklab.co.kr/project-images/example.jpg"
    }],
    "nextCursor":null
  }
}
```

- 목록은 `id`, `name`, `scope`와 0 이상의 정수 `revision`을 제공한다. `revision=0`은 생성만 된 상태다. `publishedRevision`은 생략할 수 있다. `externalProjectId`, `thumbnailUrl`, `nextCursor`는 문자열 또는 null이다.
- 날짜는 타임존이 명시된 ISO 8601. 목록은 서버에서 `(updatedAt DESC, id DESC)` 같은 안정적인 순서로 페이지를 제공한다. 프론트는 불러온 서버·로컬 목록을 합쳐 다시 정렬한다.
- 프로젝트명 검색·최근/오래된 수정순·이름순은 현재 불러온 항목에 대한 프론트 처리다. search/sort 파라미터가 서버로 전송된다고 가정하지 않는다.
- thumbnailUrl은 브라우저 `<img>`에서 직접 접근 가능한 영속 주소다. 선택 사항이다. Authorization 헤더를 필요로 하는 이미지 주소는 현재 img에서 자동 인증하지 않는다.
- 로컬 대표 이미지 우선순위: layout.representativeImage → 저장 설비 metadata.representativeImage → 이미지 없음 아이콘. 서버 전용 카드는 thumbnailUrl → 아이콘다. 서버에서도 같은 사진을 보이게 하려면 저장된 두 경로의 사진에서 썸네일을 생성하고 목록에 URL을 반환한다. 원본 layout을 URL로 임의 치환하지 않는다.

## 9. 원본 파일: 모델·텍스처가 있는 프로젝트의 필수 계약

파일이 없는 도형 기반 프로젝트는 assetManifest=[]로 저장할 수 있다. 업로드한 OBJ/PLY/MTL·이미지·커스텀 정의가 있으면 다음 두 API가 없이는 다른 브라우저에서 복원되지 않는다.

### POST /project-assets

multipart 필드:

| 필드 | 내용 |
|---|---|
| `file` | `project-assets.zip` 바이너리, 최대 2GiB |
| `metadata` | 아래 JSON을 문자열로 보낸 값 |

```json
{"externalProjectId":"local-project-001","format":"digital-twin-assets","version":2,"archive_sha256":"64자리 소문자 SHA-256","clientRequestId":"48a1f5d7-92b0-43d3-a25e-f7cec3bce811"}
```

200/201 응답:

```json
{"request_id":"trace-asset","data":{"asset":{"kind":"NATIVE_BUNDLE","asset_id":"514ac60a-a351-47bb-ad26-c6ca3a49abbb","manifest_sha256":"64자리 project.json SHA-256","archive_sha256":"64자리 ZIP SHA-256"}}}
```

해시 설명 문자열은 예시 자리표시자다. 실제 값은 `[a-f0-9]{64}`이며 서버가 실제 바이트에서 계산해야 한다. manifest_sha256은 **ZIP 안 project.json 원본 바이트**, archive_sha256은 **ZIP 전체 원본 바이트**다. 업로드 ZIP을 서버가 재직렬화/재압축하면 안 된다. 파일 영속 저장·구조 검증 후에만 성공을 반환한다.

ZIP 구조:

```text
project-assets.zip
  project.json
  files/00001-model.obj
  files/00002-material.mtl
  files/00003-front.png
```

project.json 예시(파일 크기는 설명용):

```json
{
  "format":"digital-twin-assets","version":2,"projectId":"local-project-001",
  "assets":{
    "equipment":[{"id":"frontend-asset-1","primaryFileName":"model.obj","primaryFilePath":"model.obj","files":[{"name":"model.obj","path":"model.obj","type":"","size":32,"blob":{"$file":"files/00001-model.obj"}}]}],
    "textures":[],"custom":[]
  },
  "files":[{"path":"files/00001-model.obj","name":"model.obj","size":32,"type":""}]
}
```

- assets.equipment/textures/custom의 원문 키와 내부 ID를 보존한다. layout의 assetId는 이 내부 ID이며 ZIP 전체의 서버 asset_id와 다르다.
- 중첩 Blob 참조는 `{"$file":"files/..."}`. data URL 인코딩은 `{"$file":"files/...","encoding":"data-url","header":"data:image/png;base64","base64":true}` 형식이다. 디코딩 후 같은 data URL 값을 복원한다.
- 상대경로만 허용한다. 절대경로·`..`·역슬래시·중복 경로·암호화·선언되지 않은 파일을 거절한다. project.json.files와 실제 ZIP 엔트리의 크기/CRC/개수/경로를 검증한다.
- 생성은 ZIP STORE, 읽기는 STORE/DEFLATE. 최대 압축 해제 합계 2GiB, project.json 64MiB, 엔트리 10,000개. 원본 ZIP 전송은 2GiB를 넘지 않는다.
- 이 ZIP에는 layout이 없다. 전체 프로젝트 내보내기 ZIP(`digital-twin-project`)과 혼동하지 않는다. layout의 inline 대표 사진은 이 원본 자산 ZIP으로 자동 분리되지 않는다.
- 응답 asset 객체를 **그대로** 다음 PUT draft의 assetManifest 배열에 넣는다. NATIVE_BUNDLE은 최대 1개이며 모든 asset_id는 중복이 없어야 한다.

### GET /project-assets/{asset_id}/file

JSON 외피 없이 업로드 ZIP 원본 바이트를 `Content-Type: application/zip`으로 반환한다. 정확한 Content-Length와 해시 기반 ETag를 권장한다. 리다이렉트/presigned URL 응답은 현재 클라이언트에서 거절한다. 동일 API 경로에서 스트리밍한다. 접근 권한·삭제 프로젝트 참조 상태를 검사한다. 프론트는 ZIP 해시, project.json 해시, CRC, 누락된 자산 의존성을 검사한 뒤 IndexedDB에 복원한다.

기존 DISPLAY_ASSET 지원을 유지하는 서버는 아래도 제공한다. 새 프론트 업로드는 위 NATIVE_BUNDLE을 사용하므로 이 경로를 새 업로드 전송 형식으로 대체할 필요는 없다.

- `GET /display-assets/{asset_id}`: data에 `asset_id`, `manifest_sha256`, `manifest`, `members[]`. manifest는 `format_version:"1.0"`, `asset_id`, `model_member`, `members`, `materials`를 포함한다.
- 각 member는 `member_id`, `kind`, `size_bytes`, `sha256`. `GET /display-assets/{asset_id}/files/{member_id}`는 해당 원본 바이트다.
- manifest 참조는 `{kind:"DISPLAY_ASSET",asset_id,manifest_sha256}`; 기존 kind 생략도 호환된다. layout.equipmentAssetBindings의 `backendAsset.asset_id` 또는 `assetId`가 해당 서버 자산과 연결되어야 한다.

## 10. 신규 프로젝트 삭제 API

`DELETE /projects/{서버 UUID}`. **본문 없음**.

권장 성공: **204 No Content**. 호환 가능한 대체 성공:

```json
{"request_id":"trace-delete","data":{"projectId":"9543f04b-c357-4c20-919c-0fbbe1d5ff5f","deleted":true}}
```

200 응답의 projectId가 요청과 다르거나 deleted가 true가 아니면 프론트는 실패로 처리한다. 202 비동기 접수만으로 삭제 완료를 표시하지 않는다.

### 서버 처리 규칙

1. 삭제 권한을 검사하고 프로젝트 행을 잠근다. 삭제 대상은 서버 프로젝트 전체이며 최신 초안과 모든 게시본의 접근을 함께 중지한다.
2. `deleted_at`을 기록하는 논리 삭제를 권장한다. 과거 revision은 감사/복구 정책에 맞춰 보존할 수 있으나 일반 조회에 노출하지 않는다.
3. 목록에서 즉시 제외하고 editor/viewer GET, draft, validate, publish는 410 PROJECT_DELETED로 거절한다. 직접 뷰어 링크도 더 이상 정상 응답하면 안 된다.
4. 동일 권한 주체의 이미 삭제된 동일 ID 재요청은 204를 반환한다. 네트워크 응답 유실 후 재시도가 안전해야 한다. 전혀 없던 ID는 404, 권한 부족은 403으로 구분한다.
5. 진행 중인 draft/publish와 동일 잠금 규칙을 사용해 삭제 후 재생성을 막는다. 삭제는 현재 서버 프로젝트 전체를 대상으로 하며 프론트가 revision 조건 헤더를 보내지는 않는다.
6. 프로젝트-설비 매핑과 뷰어 접근을 비활성화하되 **공유 센서·함체·운영 측정 이력은 삭제하지 않는다**. 프로젝트 삭제는 장치 해제/정지 명령이 아니다.
7. 자산은 다른 프로젝트/보존 정책의 참조가 없는 경우에만 비동기 GC한다. 삭제 트랜잭션 안에서 공유 Blob을 즉시 지우지 않는다. 삭제된 프로젝트에서만 참조되던 비공개 자산은 즉시 접근을 막는다.
8. 서버/프록시 캐시를 무효화한다. 이미 다운로드한 다른 브라우저의 오프라인 사본까지 서버 삭제로 회수할 수 있는 것은 아니다.

### 프론트 처리 규칙

- 서버 연결 프로젝트는 더보기 → **프로젝트 삭제** → 삭제 범위 확인 → DELETE.
- 서버 ID가 없는 로컬 프로젝트 또는 API 미설정 환경에서는 **로컬 삭제**만 수행한다. 확인창에서 브라우저 저장본만 삭제한다고 안내한다.
- 서버 성공 전에는 localStorage 프로젝트·ROI를 삭제하지 않는다. 네트워크/권한/404/409/5xx 실패 시 서버 삭제를 로컬 성공으로 대체하지 않는다.
- 서버 성공 후 서버 목록 항목을 제거하고, 같은 serverProjectId/서버 ID/선택한 로컬 ID로 연결된 이 브라우저 사본과 ROI를 정리한다. 다른 프로젝트는 유지한다. 공유 IndexedDB 모델 파일을 무조건 삭제하지 않는다.
- 서버 성공 후 로컬 정리가 실패하면 확인창에 둘을 구분해 표시한다. 같은 창에서 재시도하면 로컬 정리만 진행한다.
- 동기화된 서버 뷰어의 401/403/404/410은 캐시 뷰어로 대체하지 않는다. 네트워크 장애 시의 기존 로컬 복구는 유지한다. 사용자가 별도로 보유한 로컬 편집본은 서버 조회 실패만으로 삭제하지 않는다.

## 11. DB 구현 지침

아래는 DB 제품과 무관한 최소 논리 모델이다. 기존 테이블이 있으면 이름을 바꾸기보다 동일 제약을 적용한다. PostgreSQL JSONB 또는 MySQL JSON과 별도 원문 저장을 사용할 수 있다. 검색용 분해 테이블은 필수가 아니다.

| 테이블 | 필수 내용·제약 |
|---|---|
| projects | id PK, owner/tenant, external_project_id, name, scope, draft_revision(없음=0), published_revision(nullable), thumbnail_url, created_at, updated_at, deleted_at. `(owner,external_project_id)` 유일 |
| project_revisions | `(project_id,revision)` PK, layout_version=18, layout_json 전체, 원문/해시(감사 필요 시), asset_manifest_json 전체, validation_json, saved_at. revision 불변 |
| assets | id PK, owner, kind, archive_sha256, manifest_sha256, object_key, byte_size, READY 상태, 생성 시각. 원본 바이트 불변 |
| revision_assets | `(project_id,revision,ordinal)` PK, asset_id FK, reference_json 원문. 순서 보존 |
| api_requests | `(owner,operation,client_request_id)` 유일, request_hash, response_status/body. 같은 키 다른 본문 거절 |

프로젝트가 특정 revision을 가리키는 FK는 `(project_id,revision)` 두 값으로 연결한다. 자산 내부의 frontend ID를 전역 UUID FK로 강제하지 않는다. 기존 `docs/viewer/schema/viewer-configuration-schema.sql`을 사용하는 경우 dt_project에 `deleted_at`과 소유권 정책을 추가하고, 모든 조회에 삭제 조건을 적용해야 한다. 그 SQL은 제안 스키마이며 운영 적용 이력이 아니다.

트랜잭션 의사 코드:

```text
saveDraft:
  BEGIN
  권한 검사; 같은 clientRequestId 결과가 있으면 동일 본문 확인 후 재사용
  SELECT project FOR UPDATE; deleted_at이면 410
  baseRevision != draft_revision이면 409
  manifest 소유권/존재/해시와 JSON 형식 검사
  INSERT immutable revision (draft_revision + 1, whole layout, whole manifest)
  UPDATE project draft_revision, name, scope, updated_at
  저장 결과와 멱등성 기록을 함께 COMMIT

read latest (editor / viewer):
  접근 권한과 삭제 여부 확인
  같은 프로젝트의 draft_revision으로 전체 layout과 manifest 함께 조회

delete:
  BEGIN; SELECT project FOR UPDATE; 권한 확인
  이미 deleted_at이면 COMMIT 후 204
  UPDATE deleted_at, updated_at; 프로젝트 전용 접근/매핑 비활성화
  COMMIT; 캐시 무효화; 204
```

## 12. 오류와 재시도 정책

| HTTP | error.code 예시 | 의미 / 프론트 기대 |
|---|---|---|
| 400 | INVALID_REQUEST, INVALID_LAYOUT | 잘못된 JSON/형식/ID. 로컬 유지 |
| 401 / 403 | UNAUTHENTICATED, FORBIDDEN | 인증/권한 필요. 로컬 캐시로 서버 뷰어 권한을 우회하지 않음 |
| 404 | PROJECT_NOT_FOUND, ASSET_NOT_FOUND | 없는 프로젝트 또는 자산. 삭제 완료로 추정하지 않는다. |
| 405 / 501 | METHOD_NOT_ALLOWED, NOT_IMPLEMENTED | 신규 API 미지원. 서버에서 구현 후 재시도 |
| 409 / 412 | REVISION_CONFLICT, IDEMPOTENCY_CONFLICT | 저장 충돌. 자동 강제 덮어쓰기 없음 |
| 410 | PROJECT_DELETED | 삭제된 프로젝트. 조회·쓰기 금지 |
| 413 | PAYLOAD_TOO_LARGE | JSON/ZIP 상한 초과 |
| 422 | VALIDATION_FAILED, ASSET_HASH_MISMATCH | 참조/기하/파일 검증 실패 |
| 5xx | INTERNAL_ERROR, STORAGE_UNAVAILABLE | 영속 저장 미확정. 성공 응답을 보내지 않음 |

네트워크 오류·응답 지연·브라우저 취소 후에는 서버 반영 여부가 불확실하다. 프로젝트는 먼저 revision과 삭제 상태를 조회한다. 원본 ZIP 수신 결과가 불확실하면 17절에 따라 같은 업로드 요청을 재사용한다.

## 13. 프론트 연결 위치와 검증 방법

| 위치 | 담당 |
|---|---|
| `src/features/digitalTwin/editor/api/layoutRepository.js` | serializeLayout, 편집 layout 직렬화 |
| `src/features/digitalTwin/editor/DigitalTwinEditorPage.jsx`의 saveAndReturnToProjects | 자산 → 생성 → draft → 저장 응답 확인 |
| `src/features/portal/projects/projectConfigurationApi.js` | API base, 공통 HTTP/오류, 생성·저장 |
| `projectAssetApi.js`, `projectAssetTransport.js` | ZIP 업로드, manifest 전달, 해시 검사·파일 복원 |
| `projectEditApi.js`, `projectViewerApi.js`, `projectViewerLoader.js` | 최신 저장본 공통 조회, 자산 복원 및 오프라인 처리 |
| `projectDeleteApi.js`, `ProjectsPage.jsx`, `ProjectDeleteDialog.jsx` | DELETE 요청·성공 검증·확인창·성공 후 로컬 정리 |
| `projectRepository.js` | 로컬 ID ↔ 서버 ID, revision, 프로젝트별 저장본 |
| `ProjectThumbnail.jsx`, `ProjectsPage.module.css` | 112px 리스트 행, 확대 미리보기. 저장 데이터는 변경하지 않음 |

로컬 검증 명령:

```sh
node --test tests/projectConfigurationApi.test.js tests/projectDeleteApi.test.js tests/projectLifecycleApi.test.js tests/projectAssetsIntegration.test.js tests/localViewerPersistence.test.js tests/projectRepository.test.js tests/projectListView.test.js
npm run build
```

`projectLifecycleApi`는 모의 서버로 미게시 저장본과 이전 게시본이 있는 프로젝트의 최신 버전 조회, JSON 보존, 충돌, 삭제 후 조회 실패를 검사한다. `projectAssetsIntegration`은 모의 서버로 원본 파일·대표 이미지·텍스처 복원을 검사한다.

## 14. 백엔드 인수 체크리스트

1. 신규 프로젝트를 실제 에디터에서 저장하고 네트워크의 externalProjectId와 반환된 서버 UUID를 기록한다. DB의 이름/범위/revision과 일치한다.
2. 위치·치수·문 설정·시작 카메라·대표 사진·센서/ROI/이미지 보정을 포함한 **실제 전체 layout**을 저장한다. editor GET과 구조적으로 비교해 필드 손실이 없다.
3. 게시 이력이 없는 revision 1을 두 화면에서 연다. 미완성 상태로 다시 저장한 뒤 두 화면과 공유 링크에서 revision 2를 확인한다. 이전 `publishedRevision` 유무에 따라 결과가 달라지지 않아야 한다.
4. 같은 baseRevision의 상이한 요청은 하나만 성공하고 나머지는 409가 된다. 저장 응답 유실 시 최신 revision과 원문·manifest를 대조한다. `clientRequestId`만으로 중복 방지를 가정하지 않는다.
5. 파일이 있는 프로젝트는 ZIP 원본 바이트와 두 해시를 비교한다. **빈 캐시의 다른 브라우저**에서 뷰어와 편집 화면을 열어 OBJ/PLY/MTL/텍스처/커스텀 모델을 확인한다.
6. 대표 사진은 16절에 따라 원본 자산으로 분리한다. 분리 후에도 1MiB 초과 layout은 명확한 오류, 현재 탭의 구성 유지. 2GiB 초과 ZIP·해시 불일치·경로 탈출·누락 파일은 거절된다. 대표 사진의 2MB UI 제한과 별도 JSON 제한을 실제 사례로 확인한다.
7. 프로젝트 삭제 확인창 → DELETE → 목록 제거 → 새 브라우저의 직접 링크 410 확인. 기존 게시본/자산 URL 권한과 프로젝트 전용 매핑도 검사한다.
8. 삭제 403/500/네트워크 실패 시 브라우저 사본이 유지된다. 동일 삭제 재요청은 204다. 서버 삭제 성공 후 로컬 저장소 오류를 유발하면 서버/로컬 결과가 구분된다.
9. 공유 자산/함체/센서를 사용하는 다른 프로젝트는 삭제 뒤에도 정상이다. 동시에 들어오는 save/publish가 삭제 프로젝트를 되살리지 않는다.
10. 배포 Origin의 CORS·세션·HTTPS·프록시 body limit·타임아웃을 실제 브라우저에서 확인한다. 목록/뷰어 캐시 때문에 삭제·저장 결과가 지연되지 않는다.

위 확인을 완료한 환경과 서버 배포 버전을 기록해야 운영 호환 검증 완료로 볼 수 있다. 문서 작성·프론트 빌드·모의 테스트만으로 운영 API 구현 완료라고 판단하지 않는다.

## 15. 2026-11-30 필수 보완: 내부 공간·스캔·샘플 보존

최근 프론트 변경은 기존 전체 layout/자산 저장 계약 안에서 처리한다. 별도 문 열기·밝기 API나 layout 버전 변경을 요구하지 않는다. 아래 필드가 서버의 DTO 허용 목록이나 DB 분해·재조립 과정에서 누락되지 않아야 한다.

| 저장 위치 | 허용 값·기본값 | 서버가 지킬 규칙 |
|---|---|---|
| 설비 `enclosure.interiorPartition`, `enclosure.rear.interiorPartition` | null 또는 `{layout,count}`. SIDE_BY_SIDE/STACKED는 2~5, SHARED는 1 | null/누락은 기존 문 배치·비율을 따른다. 문 개수와 공간 개수를 같은 값으로 강제하지 않는다. |
| 설비 `enclosure.doorControlMode`, `enclosure.rear.doorControlMode` | INDIVIDUAL(기본)/GROUPED | 앞뒤 선택을 독립 보존한다. 문별 open·hinge·angle은 기존대로 유지하며 GROUPED라고 초기 open을 통일하지 않는다. |
| `equipmentAssetBindings[].scanSlot` | `{kind:"INTERIOR",side:"FRONT" 또는 "REAR",index:0..24}` | INTERIOR는 문 번호가 아닌 공간 번호다. 아래→위, 같은 행 왼쪽→오른쪽 순서. 기존 kind 누락/DOOR의 문 슬롯 0..4는 그대로 보존한다. |
| `equipmentAssetBindings[].scanAppearance` | `{brightness:1,shadowLift:0,contrast:1,saturation:1}` | 범위는 각각 0.25~3, 0~1, 0~2, 0~2. 누락은 기본값이며 0은 유효하다. binding_json에 포함한다. |
| 자산 `files[]`, `primaryFilePath`/`primaryFileName` | 모델 한 개와 모든 MTL·이미지, 원본 이름·상대경로·바이트 | OBJ/PLY 단독도 허용한다. 보조 파일이 있어도 주 모델만 추출하지 않는다. 원본을 서버에서 강제 변환하지 않는다. |
| 바인딩 `assetId`, `sourceKey`, `relatedSourceKey`, `textureSourceKey` | 기존 자산 참조 형식 | 보조 파일 추가·교체는 새 assetId의 묶음이다. binding.id·공간·정합은 유지한다. textureSourceKey=null은 이미지 미사용이다. |
| 센서 `projectionSample` | `{enabled,url,width,height,loadedAt}` | 카메라별 선택과 실제 크기를 보존한다. 샘플을 실제 측정 영상으로 간주하거나 서버의 센서 조회값으로 덮어쓰지 않는다. |

1. 위 관제 필드는 최상위 layout 및 `observationConfig`에 들어 있는 동일 데이터 모두 보존한다. null/false/0과 미지 키를 임의 기본값으로 대체하지 않는다.
2. 공간 기반 `scanSlotMount`, `model.scanAssets[].scanSlot`, `slotFrame.kind`에도 INTERIOR를 보존한다. 공간 원점·rotationY·dimensions 및 alignment로 해석하며 문 배치만으로 재계산하지 않는다. 기존 `alignment.originMode=DOOR_CORNER`는 내부 공간에서 해당 공간의 왼쪽·바닥·정면 모서리를 뜻한다.
3. PLY+단일 PNG는 이름이 다르더라도 프론트가 선택한 실제 이미지 참조를 사용한다. 여러 MTL·텍스처의 상대경로를 유지한다. UV 없는 모델/점군과 복수 TextureFile PLY의 표시 한계는 원본 파일 삭제 근거가 아니다.
4. native 복원은 `/project-assets/{asset_id}/file` 다운로드→해시 검증→브라우저 자산 복원 순서다. 서버가 sourceType을 SERVER_KEY로 바꾸거나 sourceKey를 임의 서버 URL로 치환하지 않는다. 동일 revision의 layout과 manifest를 반환한다.
5. `scanAppearance`는 프론트 렌더 보정이므로 서버는 원본 파일을 다시 만들지 않는다. 기본 제공 `sample_N.jpg/png/webp` 파일은 프론트 빌드에 포함되며 projectionSample URL만 저장한다. 운영 샘플 추가는 프론트 재배포가 필요하다.
6. 에디터 센서 조회는 시리얼의 존재·소속 확인이다. 실시간 측정값은 뷰어에서 별도 수신한다. 테스트 뷰어·시뮬레이션은 클라이언트 표시 검토 기능이며 실제 센서나 API 인증을 대체하지 않는다.

추가 인수: 문 한 짝/상하 두 공간, 양문/공유 공간, 앞뒤 서로 다른 제어 방식, 밝기 비기본값·0, textureSourceKey=null, OBJ 단독·복수 MTL·PLY+PNG·나중에 보조 파일 추가, 서로 다른 카메라 샘플을 저장한다. editor GET과 원본 JSON·파일을 비교한 뒤 **빈 캐시의 다른 브라우저**에서 같은 모습으로 열어 확인한다. DELETE·CORS·revision 인수는 14절을 유지한다. 이 항목들은 실서버에서 확인되기 전까지 미검증이다.

## 16. 2026-12-04 대표 사진 원본 자산·전송 중 이동 보호

1. 새 저장의 `representativeImage` Base64 값은 `asset-image://representative-image-<sha256>` 문자열로 전송한다. 원본 이미지는 기존 native ZIP `assets.textures[]`의 `{id,name,type,blob,dataUrlHeader}`로 보존한다. 필드·해시 정의와 실제 재현 수치는 [ZIP 저장 적용 결과](zip-import-persistence-integration.md)의 2026-12-04 절을 따른다. 새 API·DDL이나 layout 버전 변경은 없으며 JSON 전체 1MiB 제한을 유지한다.
2. BE는 참조 문자열·자산 메타데이터와 원본 파일을 그대로 보존해야 한다. URL 허용 목록·DTO 필드 필터가 있다면 이 형식을 수용하는지 확인한다. 두 화면의 `mode=editor` 조회은 같은 revision의 layout/manifest를 반환한다. FE가 다운로드·해시 검증 후 원래 이미지로 복원한다. 실제 서버 저장·복원 검증은 아직 미확인이다.
3. 현재 native 전송 대기 기준은 17절을 따른다. 요청 응답 유실 시 성공 manifest와 pendingSave를 재사용하고, draft 응답 유실은 revision 및 서버용 layout/manifest 비교 후 재시도한다. 기존 진행 중 저장 형식도 유지한다.
4. 서버 저장 동안 모달로 중복 실행과 화면 이동을 막고, 새로고침/창 닫기에는 브라우저 기본 경고를 표시한다. 강제 종료 시 서버 롤백이나 업로드 지속을 보장하지 않는다. 탭을 닫았다면 서버 조회와 로그로 이전 결과를 확인한다. 성공/실패 시 보호를 해제하고 기존 상세 실패 진단을 유지한다.
5. 인수: 1MiB를 넘는 대표 사진 포함 layout으로 자산 저장→draft→빈 캐시의 새 브라우저에서 편집/뷰어 복원을 확인한다. 대표 이미지·모델·텍스처 원본 해시가 일치하고 JSON은 1MiB 이하이며, 저장 중 뒤로 이동/새로고침 경고 및 응답 유실 재시도가 중복 생성·revision 증가 없이 처리되어야 한다. FE 모의 API/브라우저 검증은 완료했지만 실제 BE 왕복 완료를 의미하지 않는다.

## 17. 2026-12-15 원본 자산 ZIP 전송 및 응답 유실 대응

- `POST /project-assets`의 `NATIVE_BUNDLE` 파일과 `GET /project-assets/{asset_id}/file`의 원본 ZIP은 최대 2,147,483,648바이트다. multipart 요청 전체는 2,148,532,224바이트까지다. 표시 자산 512MiB와 draft JSON 전체 1MiB 제한은 유지한다.
- 서버는 업로드 무수신 120초, 검증 대기·다운로드 스트림 읽기 1,800초를 적용한다. FE는 전송이 멈춘 뒤 150초, 검증 응답 또는 다음 다운로드 데이터까지 1,860초를 기다린다. 전송이 진행되면 해당 유휴 시간을 갱신한다.
- 응답 유실 후 같은 탭에서 재시도하면 최초 ZIP 바이트와 `metadata.archive_sha256`, `metadata.clientRequestId`를 재사용한다. FE는 응답의 `asset_id`와 두 해시를 확인한다. `manifest_sha256`은 ZIP 내부 `project.json`의 SHA-256이며 새 요청 필드를 추가하지 않는다.
- 운영 인수 시 동일 요청 재전송으로 자산이 중복 생성되는지 확인한다. 크기 초과 시 HTTP 413 응답에 제한값·사유·요청 ID가 브라우저까지 전달되는지 확인한다. 세부 절차는 [ZIP 적용 결과](zip-import-persistence-integration.md)를 따른다.

## 18. 2026-12-15 도형 면별 기본 이미지 저장·재접속

- **요청 변경 범위** — 설비 객체의 선택 필드 `metadata.faceTextures`를 허용한다. 예를 들어 `{"FRONT":{"textureAssetId":"TEXTURE_a"}}`는 정면 기본 이미지 한 장이다. 캐비닛의 벽·문 ID와 표시 우선순위는 [면별 기본 이미지 계약](../viewer/project-bundle-and-scan-runtime.md)을 따른다. 과거 구성에서 누락되거나 전체 해제 후 빈 객체여도 유효하다.
- **자산 검증** — `POST /project-assets`의 `NATIVE_BUNDLE`에 업로드 이미지와 선택한 샘플을 같은 방식으로 넣는다. 모델 없이 텍스처만 있는 묶음도 허용한다. 각 참조가 ZIP 내 `project.json`의 `assets.textures[].id` 및 `blob.$file`과 연결되는지 확인한다. 동일 이미지의 여러 참조를 허용한다.
- **저장·조회** — `PUT /projects/{id}/draft`부터 재조회까지 같은 revision의 layout과 assetManifest를 보존한다. 엄격한 스키마나 DTO를 사용하면 면 ID를 키로 갖는 객체를 통과시키고 직렬화 시 누락되지 않게 한다. 기존 JSON·파일 저장 경로를 유지할 수 있으면 신규 API와 DB 컬럼은 필요 없다. 이미지 바이너리와 실시간 프레임을 draft에 추가하지 않는다.
- **운영 인수** — 업로드와 샘플을 다른 두 면에 적용해 저장한 후 새 브라우저의 에디터·뷰어에서 두 이미지와 문 안팎 방향을 확인한다. 부분 영상이 들어올 때는 지정 영역만 덮고 만료되면 기본 이미지가 다시 보여야 한다. 한쪽 면을 해제하고 저장하면 다른 면만 복원되어야 한다. 서버 왕복과 별도로 오프라인 내보내기·가져오기도 확인한다.

## 19. 2026-12-15 에디터·뷰어 최신 저장본 통일

| 시점 | 프론트 동작 | 백엔드 확인 사항 |
|---|---|---|
| 최초 저장 | 자산이 있으면 업로드하고 프로젝트를 생성한 뒤 `baseRevision=0`으로 전체 구성 저장 | 생성 직후 revision 0과 첫 저장 성공 revision 1 구분 |
| 수정 후 저장 | 같은 서버 UUID와 마지막으로 읽은 `baseRevision`으로 전체 구성 갱신 | 동시 수정 충돌 보호 유지. 이전 버전 이력을 삭제할 필요 없음 |
| 목록·직접 링크·공유 링크 | `GET /projects/{id}?mode=editor`로 최신 저장본 조회 | 조회 전용 권한, 미게시 자산 다운로드, 동일 revision의 구성·파일 반환 확인 |
| 센서 일부 연결 | 배치된 센서와 실제 연결 정보를 분리해 복원 | 미연결 센서 때문에 다른 센서의 매핑 또는 실시간 수신이 차단되지 않는지 확인 |
| 미저장 편집 | 명시적인 미리보기와 압축파일 내보내기에 현재 작업 내용을 사용 | 일반 뷰어에서는 서버 저장 성공 전 편집 내용이 노출되지 않아야 함 |

**연동 범위** — 기존 전체 저장·조회 계약을 지원하면 추가 API·DB 컬럼이나 서버 자동 게시가 필요 없다. 조회 모드 변경으로 공유 링크에서도 최신 미완성 구성이 보이므로 프로젝트 읽기 권한과 반환 가능한 필드를 확인한다. 초음파 차트와 대표 이미지 대체 아이콘은 화면 표시 변경이다.

**확인 범위** — 운영 프로젝트의 미게시 revision 1을 읽어 설비 1대와 센서 12개의 구성을 확인했다. 센서 12개 중 1개만 연결한 구성의 두 번째 저장과 재조회는 모의 서버에서 확인했다. 실제 서버 쓰기, 새 브라우저의 파일 복원 및 측정값 수신은 추가 인수 대상이다.

## 20. 2026-12-17 센서 연결·비전 이미지 저장과 복원

**우선 확인할 사항** — 기존 `PUT /api/v1/projects/{id}/draft`와 `GET /api/v1/projects/{id}?mode=editor`에서 아래 선택 필드와 동일 revision의 `assetManifest`를 보존한다. 프로젝트의 `layout`을 그대로 저장하고 원본 파일을 `NATIVE_BUNDLE`로 복원할 수 있으면 신규 테이블·컬럼·API 추가는 요구하지 않는다. 필드별 DTO나 별도 센서 분석 서비스가 있다면 아래 항목을 확인한다. 센서 삭제 시 연결된 가상 카메라와 그 안의 ROI가 함께 제거된다. 서버 재조회와 검증 방법은 [센서·카메라·ROI 별도 전달서](sensor-camera-roi-handoff-2026-12-17.md)에 정리했다.

### 20.1. 한 배치의 여러 기능과 시리얼 번호

| 구분 | FE 저장값 | BE 확인 사항 |
|---|---|---|
| 공통 번호 | `layout.sensorBindings[].capabilities[]`와 기존 `serialNumber`, `serverSensorId`, `serverKey`, `dataSource` | `capabilityConnections`가 없거나 null이면 기존 필드 사용 |
| 기능별 번호 | 같은 배치에 `capabilityConnections.{ULTRASONIC,THERMAL,VISION}` 중 선택한 기능만 저장 | 기능별 객체 안의 번호와 ID를 우선한다. 배치 ID와 위치·회전은 하나이며 루트 ID는 첫 기능을 위한 호환값이다. |
| 연결 대기 | 빈 시리얼, null 서버 ID 또는 미확정 기능 | 미완성 상태도 저장·조회 가능해야 한다. 다른 기능의 서버 ID를 대입하거나 장치를 생성하지 않는다. |

예를 들어 한 배치에 초음파와 비전 기능을 따로 연결하면 다음과 같다. 식별자는 예시다.

```json
{
  "id": "SENSOR_BINDING_example",
  "capabilities": ["ULTRASONIC", "VISION"],
  "serialNumber": "US-example",
  "serverSensorId": "101",
  "serverKey": "101",
  "dataSource": "SERVER",
  "capabilityConnections": {
    "ULTRASONIC": { "serialNumber": "US-example", "serverSensorId": "101", "serverKey": "101", "dataSource": "SERVER" },
    "VISION": { "serialNumber": "CAM-example", "serverSensorId": "102", "serverKey": "102", "dataSource": "SERVER" }
  }
}
```

- 기존 `GET /api/fe/v1/sensors/by-serial?serialNumber=…&equipmentId=…`로 개별 조회한다. `sensor.id`, `serialNumber`, `equipmentId`로 대상 일치 여부를 검사한다. 조회 시 표시하는 `status`, `edgeNodeId`, `slotId`는 선택 응답값이다.
- 영상 조회는 `GET /api/fe/v1/sensors/{sensorId}/frame?kind=VISION` 또는 `kind=THERMAL`을 사용한다. 위 예시의 비전 요청 ID는 `102`이다. ROI의 `imageBinding.sensorId`는 프로젝트 내 배치 ID이고, 프레임 요청에는 연결된 서버 센서 ID를 사용한다. 서버에서 배치별 연결을 한 건만 저장하는 경우 기능별 연결 유실 여부를 확인한다.

### 20.2. 이미지 출처와 배치

| 설정 | 구성 JSON | 원본과 복원 기준 |
|---|---|---|
| 도형 기본 이미지 | 설비의 `metadata.faceTextures.{surfaceId}.textureAssetId` | 18절과 동일하다. `public/vision_texture` 샘플과 업로드 파일 모두 서버 원본 묶음의 `assets.textures[].id` → `blob.$file`로 복원한다. |
| 비전 카메라 샘플 | `projectionSample.{enabled,url,width,height,loadedAt}` | `/vision_camera/…`는 FE 정적 URL이다. 한글·괄호·공백의 URL 인코딩과 원래 파일명을 유지한다. 이 선택만으로 샘플 파일이 서버 묶음에 추가되지는 않는다. |
| 비전 카메라 직접 업로드 | `projectionSample.{enabled,textureAssetId,name,width,height,loadedAt}` | 기존 원본 묶음에 파일을 포함한다. 이 경우 URL 없이도 유효하다. 보정 정보의 `source.type`은 `UPLOAD`, `source.url`은 null이며 `source.textureAssetId`로 연결한다. `blob:` 주소는 저장하지 않는다. |
| 실시간 비전 | 서버 센서 ID와 `textureProjection` | 정적 이미지 사용 중 해당 비전 프레임 폴링을 중지한다. 이미지 해제 후 유효한 서버 연결과 활성화된 투영 설정이 있으면 재개한다. 정적 이미지를 측정값으로 해석하지 않는다. |
| 열화상 샘플 | `thermalSample.url` | 현재 `/vision_camera/thermal_sample.csv`이며 기존 `/samples/thermal_sample.csv`도 읽는다. |

- `placementMode: "IMAGE_ONLY"`는 비전 단독 배치에서 실측 위치·화각·수동 보정 확인을 생략한다. 정적 이미지 사용 시 시리얼과 서버 ID가 없어도 유효하다. `PLACED`는 월드 배치를 유지한다.
- `textureProjection.visionMapping: "CAMERA"`는 카메라 투영이다. 비전에서 이 값이 없거나 영상만 연결한 경우 면 기준으로 해석한다. `targetRegion`, `surfaceId`, `surfaceMapping`, `meshPath`, `layerOrder`, `opacity`, 잘라내기·원근 보정의 원본과 결과 네 점을 유지한다. 보정값을 서버에서 재계산해 덮어쓰지 않는다. 분석용 `imageProcessing` v4는 좌상단 원점이며, 투영 설정의 내부 UV와 좌표계가 다르다.
- 샘플 목록의 표시 이름, 월드 센서 모형, 편집 창과 PNG 다운로드는 FE에서 처리한다. PNG 다운로드가 프로젝트 원본이나 서버 저장본을 변경하지 않는다.

### 20.3. 인수 기준

1. 기존 단일 번호와 기능별 번호를 각각 저장한 뒤 빈 캐시에서 재조회한다. 배치 수와 기능별 시리얼·ID를 비교하고 미연결 기능이 있는 경우도 포함한다.
2. 같은 설비에서 도형 기본 이미지, 카메라 샘플 URL, 카메라 업로드 자산을 구분한다. 업로드만으로 구성한 `IMAGE_ONLY`와 실제 연결 배치 각각에 대해 저장 후 URL 또는 파일 ID가 원래 출처와 일치하는지 확인한다.
3. 원본 묶음의 ID는 가져오기 전 로컬 ID와 다를 수 있다. 반드시 **같은 서버 revision의 layout과 원본 묶음**을 비교한다. 실장비 연결과 신규 필드의 운영 쓰기·재조회는 이번 읽기 전용 점검 범위에 포함되지 않았다.

## 21. 2026-12-21 센서 조회와 편집 중 데이터 유지

- 프로젝트 조회·저장에는 서버 프로젝트 ID를 사용한다. FE01 시리얼 조회와 H51 함체 매핑의 `projectId`에는 프로젝트 응답의 `externalProjectId`를 전달한다. 저장 후에도 이 값과 설비 ID, 기능별 센서 연결을 유지한다.
- 에디터의 최초 조회 및 수동 갱신 결과는 편집 중에만 유지한다. 영상 임시 주소, RAW 온도 배열, 초음파 측정값과 청취 세션은 프로젝트 저장·내보내기 대상에 추가하지 않는다. 사용자가 지정한 기준 이미지의 기존 자산 저장 방식은 유지한다.
- [센서별 운영 확인과 초음파 요청](sensor-live-handoff-2026-12-21.md) · [열화상 RAW 계약](thermal-raw-handoff-2026-12-21.md). 이번 변경에 따른 프로젝트 저장 API나 DB 컬럼 추가 요청은 없다.

## 22. 초음파 8채널 배열 및 설치 공간

### 22.1. 저장·조회

- 기존 `PUT /api/v1/projects/{projectId}/draft`의 `layout.sensorBindings[]`와 `layout.observationConfig.sensorBindings[]`에 동일한 값을 담는다. 두 배열을 중복 집계하지 않는다. 프로젝트 조회 시 아래 필드를 원형대로 반환한다.
- `ultrasonicArray`는 편집 설정이다. `orientation`은 `HORIZONTAL` 또는 `VERTICAL`이며 센서 정면 기준 `firstChannelSide`는 가로에서 `LEFT/RIGHT`, 세로에서 `TOP/BOTTOM`이다. 기존 데이터는 가로, 1번 왼쪽, 공간 자동 판정으로 연다.
- `ultrasonicPlacement`는 저장 시 부착 위치와 기준좌표로 다시 계산한 값이다. 설치 기준이 사라졌거나 부착 위치가 유효하지 않으면 `null`이다. 이때는 위치 계산 대상에서 제외하고 편집 설정을 보존한다.
- 물리 센서 하나를 배치 한 건으로 저장한다. 8개 채널을 별도 센서로 등록하지 않는다. 기능별 연결이 있으면 `capabilityConnections.ULTRASONIC.serverSensorId`를, 공통 연결이면 `serverSensorId`를 사용한다.

### 22.2. 그룹과 좌표

- 같은 프로젝트의 같은 저장본에서 `equipmentId`와 `spaceId` 모두 일치하는 센서끼리 묶는다. `spaceId`는 문자열 전체로 비교한다. 문이 여러 개여도 내부가 하나면 같은 공간이다. `spaceKey`는 `AUTO`, `EQUIPMENT` 또는 실제 내부 구획 ID다. 자동 판정은 센서 중심이 속한 구획을 사용하고 구획 밖에서는 설비 기준을 사용한다.
- 새 초음파 센서는 개별 그룹으로 시작한다. 같은 설치 공간의 센서 목록에서 선택한 센서만 현재 그룹에 합류하고, 선택 해제 시 해당 센서는 독립 그룹으로 분리된다. `groupName`은 FE가 발급한 그룹 식별자다. 기존 이름과 빈 값도 유지하며 서버에서는 표시 이름이나 센서 순번으로 그룹을 추정하지 않는다.
- `position`은 센서 본체 중심의 [x, y, z] 미터 좌표다. 오른쪽 +X, 위 +Y, 안쪽 −Z다. `channelAxis`는 1번에서 8번 방향, `forward`는 센서 정면 방향의 단위벡터다. 두 벡터 모두 position과 같은 좌표계를 사용한다. `markerDiameter`는 화면 모형 크기다. 실측 채널 간격이 필요한 분석에는 장치 규격을 사용한다.
- `SCAN_SLOT`은 해당 구획 정면에서 본 왼쪽 아래 앞 모서리가 원점이다. `scanSlot`에 `kind: "INTERIOR"`, `side`, `index`를 담고 `slotFrame`에 원점·방향·크기를 담는다. `EQUIPMENT_LOCAL`은 설비에서 지정한 `coordinateFrame`을 사용한다. 미설정 시 설비 왼쪽 아래 앞 모서리가 기본 원점이다.
- 예시로 설비 `cab`의 첫 앞 구획 A그룹에 세로로 설치하고 1번이 아래인 경우 다음 값을 보낸다. 공통 필드와 `slotFrame`은 생략했다.

```json
{
  "ultrasonicArray": {
    "orientation": "VERTICAL", "firstChannelSide": "BOTTOM",
    "spaceKey": "INTERIOR:FRONT:0", "groupName": "A"
  },
  "ultrasonicPlacement": {
    "equipmentId": "cab", "spaceId": "cab:INTERIOR:FRONT:0:GROUP:A",
    "coordinateSpace": "SCAN_SLOT", "scanSlot": { "kind": "INTERIOR", "side": "FRONT", "index": 0 },
    "position": [0.25, 1, -0.1], "channelCount": 8,
    "channelAxis": [0, 1, 0], "forward": [0, 0, -1]
  }
}
```

### 22.3. 발생 위치 반환

기존 관측 응답의 `hotspots[]`에 센서 식별자와 `equipmentId`, `coordinateSpace`, 해당 `scanSlot` 또는 `coordinateFrame`을 유지한다. `position`에는 같은 기준점에서 계산한 **소음 발생 위치**를 담는다. 센서 중심을 다시 더하지 않는다. 기존 모델 버전·표시 대상·측정 시각·유효시간 검증을 유지한다.

### 22.4. 센서별 기준 좌표 선택

- `sensorBindings[].referenceKey`가 없으면 기존 기본값을 사용한다. 초음파는 설치 공간, 나머지 센서의 기준점 표시는 설비 기준을 따른다. `EQUIPMENT`는 설비 원점, `INTERIOR:FRONT:0` 등은 내부 구획의 원점을 고정 선택한 값이다. 화면의 공간 번호와 설비 좌표 버전은 식별자로 사용하지 않는다.
- 기준 좌표 변경은 부착 위치나 설치 공간을 바꾸지 않는다. 초음파의 `ultrasonicPlacement.physicalKey`와 `spaceId`는 실제 설치 공간과 그룹을 나타낸다. `position`, `channelAxis`, `forward`는 선택한 기준에 맞추어 변환된다. 같은 그룹에 다른 기준을 사용하는 센서가 있으면 각 기준의 원점과 회전을 적용해 공통 좌표계로 환산한 뒤 계산한다.
- 비전·열화상에서 기준을 직접 선택하면 `referencePose`에 `equipmentId`, `position`, `coordinateSpace`와 해당 `coordinateFrame` 또는 `scanSlot`·`slotFrame`을 담는다. 기존 보정용 `pose`, `surfaceMount`, `scanSlotMount`는 유지한다. 선택한 구획이 사라지면 환산값은 `null`이며 재선택이 필요하다.

### 22.5. 앞뒤 문으로 접근하는 공용 공간

- `SINGLE` 구조에 앞문과 뒷문이 모두 있으면 물리 구획마다 앞·뒤 기준을 제공한다. 스캔 등록과 초음파 그룹은 물리 구획 단위로 유지한다. 앞뒤가 분리된 `BACK_TO_BACK` 구조의 기존 공간 구분은 유지한다.
- 공용 구획의 앞·뒤 기준은 각각 `INTERIOR:FRONT:{index}`, `INTERIOR:REAR:{index}`다. 같은 구획의 `physicalKey`는 두 기준 모두 기존 앞면 구획 ID다. `scanSlot.side`는 좌표 계산 방향이며 같은 공간 여부는 `physicalKey`, 같은 그룹 여부는 `spaceId`로 판단한다.
- 양쪽에서 정면으로 본 내부 왼쪽 아래가 각각의 원점이다. 뒷면 기준은 앞면 기준에서 Y축으로 180° 회전한다. 내부 폭 W와 깊이 D를 미터로 두면 앞면 좌표 (x, y, z)의 뒷면 좌표는 (W − x, y, −D − z)다. 방향 벡터는 X·Z 부호만 반전한다.
- 기본값은 설치 면을 따라가며 뒷문 센서도 앞 기준을 명시할 수 있다. 이때 부착 위치는 유지된다. 비전·열화상도 공용 공간에서는 자동 선택된 기준의 `referencePose`를 전송한다. 관측 결과는 실제 계산에 사용한 `scanSlot.side`와 `index`, `kind: "INTERIOR"`를 함께 반환한다.
