# 백엔드 연동 현황 (2026-11-17)

기능별 연결 여부, 프론트에만 있는 계약, 백엔드에만 있는 경로는 [프론트·백엔드 API 대응표](backend-api-coverage.md)에 정리했다.

## 2026-12-01 SDK 영상 문서 대조

근거는 전달받은 `[프론트연동] 최신_FE와_SDK_영상_연결.md`의 최상단 **현재 FE 잔여 연결 인계(2026-11-30 재판정)**다. 과거 날짜별 요청보다 이 판정을 우선한다. 필수 MTL·시계 수정은 `b02e55f`로 push됐고 독립 H57 PUT/GET 필수 추가 요청은 철회됐다. 아래 추가 보완은 로컬 코드에 적용했으며 운영 배포·실물 SDK 연결 성공을 의미하지 않는다.

| 항목 | 현재 FE 동작 | 백엔드 연동 영향 |
|---|---|---|
| 복수 MTL | 전체 문자열 exact 탐색의 basename fallback을 끄고 각 참조를 전체 목록에서 탐색. 단일/공백 파일명 유지 | 원본 OBJ·MTL·이미지와 hash 변경 없음 |
| 화면 시계 | 수신 중지와 별도 effect로 1초마다 갱신 | legacy telemetry 중지, measuredAt·freshness 기준 유지 |
| 영상 polling | `VITE_SENSOR_FRAME_POLL_MS`, 기본 2000ms, 허용 2000~60000ms. 요청 시작 기준으로 경과 시간을 제외하되 이전 요청 종료 후 예약 | 기존 frame GET의 빈도만 변경. 요청 중첩·취소 후 늦은 응답 방지. 2초 표시 지연·30fps 인수 결과는 아님 |
| 게이지 DTO | 명시 value:null은 보류, 실제 0은 숫자 0. 빈 결과에 바늘 생성 금지. GOOD·신선한 legacy 각도 전용 DTO만 선형 환산 | 서버 비선형 value 우선, state:null은 상태 미설정. 사유·실패·오래됨·촬영 시각·method/configVersion 표시. H71 직접 연결 완료는 아님 |
| 정합 저장/복원 | LOCAL calibration metadata를 전체 layout draft에 보관하고 프로젝트 GET으로 복원 | 독립 H57 자동 저장/조회나 pose 이중 역변환을 추가하지 않음 |

검증: 이전 MTL·시계 관련 21건 통과 결과를 재사용했다. 이번 변경은 게이지 null/0/사유/식별자·오래됨과 polling 주기/취소/중첩 방지 회귀 5건, 변경 파일 ESLint, 현재 작업 트리 빌드로 한정했다. 전달 문서의 개발 환경 HTTP·새 Chrome 결과는 BE 보고이며 이번에 재실행하지 않았다. 동일 실물 센서 A→B 영상, 실제 3D 열화상 지속 표시, 운영 CORS·대형 ZIP은 미검증이다.

2026-11-19 보완: 저장·게시·조회·신규 삭제는 [백엔드 전달용 통합 계약](project-save-publish-delete-handoff.md)을 먼저 본다. 삭제는 프론트 요청을 구현했으며 실제 백엔드 지원·배포는 미확인이다.

근거: 백엔드 개발자가 전달한 `[프론트전달] 백엔드_접속과_기능별_연동_안내.docx`. 아래 경로는 실제 문서 계약이다. 기존 `project-*-api.md`의 `/projects/{id}/configuration`, `/viewer`, `/assets`, `/viewer/live` 및 프로젝트 `DELETE` 설명은 이전 프론트 제안으로, 현재 백엔드 구현 경로가 아니다.

## 주소와 응답

### 운영 빌드 환경변수 보완 — 2026-12-03

- 운영 `index-CbyfDF3S.js`에 아래 두 API 주소가 포함되지 않았고, 프로젝트 저장이 요청 전 주소 검증에서 중단되는 것을 확인했다. 로컬 `.env.local`은 Git에 포함되지 않아 Vercel 빌드에 전달되지 않는다.
- 저장소의 `.env.production`에 아래 공개 API 주소 두 개를 명시했다. 인증 정보는 포함하지 않는다. Vite는 빌드 시 값을 삽입하므로 변경 후 재빌드·재배포해야 한다.
- Vercel Production에 같은 이름의 환경변수가 있으면 해당 값이 파일보다 우선한다. 두 값이 비어 있으면 운영 빌드를 실패시켜 주소 없는 배포를 방지한다. Development·Preview의 기존 검증 동작은 변경하지 않는다.
- 이번 수정은 저장소의 운영 빌드 설정으로 적용한다. Vercel 대시보드 환경변수는 연결 도구·브라우저 접근 불가로 직접 조회하거나 수정하지 못했다. 배포 산출물에 실제 반영된 주소를 별도로 확인한다.
- API 경로·요청 형식·인증·CORS 정책은 변경하지 않는다. 주소 적용 및 FE 배포 확인과 실제 저장 요청/응답의 BE 호환 검증은 구분한다.

- 프로젝트·함체: `https://checklab.co.kr/api/v1` (`VITE_PROJECT_API_BASE`). 설정이 없으면 `VITE_MONITORING_API_BASE`가 `/api/fe/v1`로 끝날 때 같은 호스트의 `/api/v1`을 사용한다.
- 기존 센서 시리얼·영상: `https://checklab.co.kr/api/fe/v1` (`VITE_MONITORING_API_BASE`). 서버가 반환하는 `/api/v1/media` 주소는 백엔드 호스트로 해석한다.
- 프로젝트 REST 성공은 `{ "request_id": "...", "data": { ... } }`, 오류는 `{ "request_id": "...", "error": { "code": "...", "message": "..." } }` 형식이다. 현재 문서 기준 로그인·권한 처리는 제공되지 않는다.

## 프론트 호출 대응

| 사용자 동작 | 실제 백엔드 호출 | 프론트 코드 |
| --- | --- | --- |
| 새 프로젝트 저장 | `POST /projects` → `PUT /projects/{서버 UUID}/draft` | `projectConfigurationApi.js`, `DigitalTwinEditorPage.jsx` |
| 재저장 | `PUT /projects/{서버 UUID}/draft` | `projectPersistence.js`, `projectConfigurationApi.js` |
| 목록과 추가 페이지 | `GET /projects?limit=20&cursor=...` | `projectListApi.js`, `ProjectsPage.jsx` |
| 이어서 편집 | `GET /projects/{id}?mode=editor` | `projectEditApi.js` |
| 뷰어 및 공유 링크 | `GET /projects/{id}?mode=editor` | `projectViewerApi.js`, `ProjectViewerPage.jsx` |
| 설비와 함체 연결 | `GET /equipment-mappings?projectId={외부 프로젝트 ID}&equipmentId={프론트 설비 ID}` | `projectViewerLiveApi.js` |
| 최신 함체 상태 | `GET /enclosures/{uid}/snapshot?view_type=VISION|THERMAL|ULTRASONIC` | `projectViewerLiveApi.js`, `useViewerLiveStatus.js` |
| 변경 통지 | `wss://checklab.co.kr/api/v1/events`, 연결 후 `{"op":"SUBSCRIBE","enclosure_uid":"..."}` | `useViewerLiveStatus.js` |
| 센서 원본 영상 | `GET /api/fe/v1/sensors/{sensorId}/frame?kind=VISION|THERMAL` | `monitoringClient.js` |

프론트의 로컬 `projectId`는 `externalProjectId`로 보내고, 서버가 발급한 `data.project.id`를 이후 프로젝트 경로에 쓴다. 구성 저장 본문은 `{baseRevision,layout,assetManifest,clientRequestId}`이며 `layout.version`은 18이다. 2026-12-15부터 뷰어와 편집기는 동일한 최신 저장본을 조회한다. 별도 검증·게시 호출은 제거했다. 실시간 WebSocket은 변경 사실만 알리므로 수신 후 REST 스냅샷을 다시 조회한다. 연결이 끊기면 15초 간격 재조회로 복구한다. 서버의 관찰값과 프론트 ROI 측정값 사이에 확정된 결합 키가 없어 KPI 숫자는 임의로 만들어 표시하지 않는다.

## 현재 연동 제한

- 표시 자산 조회·해시 검사·glTF/GLB 복원과 native 원본 ZIP의 `/project-assets` 업로드·다운로드를 구현했다. 전달 문서 H73은 개발 환경의 복수 MTL/PLY 저장·새 브라우저 복원을 보고한다. 이 경로를 일괄 미구현으로 분류하지 않는다. 2026-12-15 현재 BE 운영 반영 안내에 맞춰 FE 원본 ZIP 한도를 2GiB로 조정했다. 표시 자산은 512MiB를 유지한다. [전송 한도·재시도](zip-import-persistence-integration.md)의 운영 왕복은 별도 인수 대상이다.
- 현재 SYNTHETIC 목업은 `layout.hierarchy.nodes` 및 설비/모델 연결 정보가 없다. 실제 에디터 전체 저장본으로 다시 저장해야 하며 프론트는 누락된 구성을 임의 생성하지 않는다.
- 기존 백엔드 문서에 프로젝트 삭제 API가 없었다. 현재 목록은 신규 DELETE를 호출하고 서버 성공 후 로컬 사본을 정리한다. 서버의 논리 삭제·게시본 접근 차단·자산 정책은 통합 계약에 따라 구현해야 한다.
- 서버 프로젝트의 legacy ROI·설비 telemetry는 중지 상태를 유지한다. 전달 문서는 H57 정합 v1/v2/v3, H58/H72 온도 preview/readings, H66 ACK, H71 gauge-analysis의 개발 환경 구현을 보고한다. API 부재와 FE 미연결을 구분하며 표시용 draft 보존을 분석 원장 활성화로 취급하지 않는다. 선행 조건은 [대응표](backend-api-coverage.md)의 잔여 항목을 따른다.
- `WSS /events`의 실제 브라우저 handshake·Origin 허용 여부와 서버 저장·뷰어 전체 흐름은 백엔드 환경에서 아직 검증되지 않았다. 로컬 검증은 요청 형식과 빌드에 한정된다.

## 2026-11-30 운영 데이터 통신

[자산관리·오퍼레이션 API](../api/project-operations-api.md)는 기존 projectRequest와 VITE_PROJECT_API_BASE를 재사용한다. 서버 연결 프로젝트는 serverProjectId로 /projects/{id}/operations를 조회하고 항목별로 저장한다. localStorage에는 보기 설정만 저장하며 업무 데이터의 오류 대체 저장은 없다. 순수 로컬 프로젝트의 기존 대장은 유지한다. 신규 API의 실제 BE 지원·인증은 미확인이다. credentials는 same-origin이며 기존 데모 로그인은 서버 인증을 제공하지 않는다. 운영 전 동일 출처 프록시/인증 및 프로젝트 권한 계약을 검증해야 한다.


## 설치형 웹앱(PWA) — 2026-12-03

- 앱 이름은 `Check Guard 디지털트윈`, 시작 경로는 `/projects`, 실행 방식은 `standalone`이다. 프로젝트 목록 상단의 **앱 설치**에서 브라우저 설치 창 또는 기기별 설치 안내를 연다. HTTPS 운영 주소 또는 localhost에서 사용한다.
- `/manifest.webmanifest`, `/sw.js`, `/offline.html`, `/icons/check-guard-48.png`, `check-guard-180.png`, `check-guard-192.png`, `check-guard-512.png`를 정적 파일로 제공한다. 다른 호스팅 환경에서도 이 파일들이 SPA index.html로 치환되지 않아야 한다. manifest는 `application/manifest+json`, 서비스 워커는 JavaScript MIME을 사용한다.
- 서비스 워커는 production 빌드에서만 등록한다. 앱 화면의 네트워크 탐색 실패에는 오프라인 안내를 표시한다. 관제 API·프로젝트 JSON·영상·음원·모델 파일·POST/PUT/DELETE 요청은 서비스 워커가 가로채거나 캐시하지 않는다. 새 API·로그인 흐름·freshness 기준 변경은 없다.
- 캐시는 `check-guard-offline-v1`의 공개 오프라인 페이지와 설치 아이콘만 포함한다. 버전 변경 시 해당 접두사의 이전 캐시만 제거한다. 자동 새로고침이나 프로젝트 로컬 저장소 삭제는 하지 않는다. 앱 본체의 오프라인 편집·관제는 이번 범위에 포함하지 않는다.
- `sw.js`와 manifest는 재검증하도록 Vercel 헤더를 설정했다. 기존 Git 배포로 업데이트하며 별도 앱스토어 배포는 필요하지 않다. 실제 OS 설치 완료는 사용자가 브라우저 설치 확인을 눌러야 한다.
- 설치 규격 참고: [MDN PWA 설치 요건](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable).
