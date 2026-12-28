# 프론트·백엔드 API 대응표

기준: 백엔드 전달 문서 `[프론트전달] 백엔드_접속과_기능별_연동_안내.docx`와 현재 DigitalTwin 프론트 소스(2026-11-17). 이 표의 **연결**은 프론트 호출 코드가 해당 계약을 사용한다는 뜻이다. 실서버 왕복 성공을 뜻하지 않는다. [연동 흐름](backend-api-integration.md), 신규 API의 [백엔드 구현 요청](backend-viewer-asset-handoff.md)도 함께 본다.

2026-11-19 보완: 프로젝트 DELETE 프론트 요청·화면 연결을 구현했다. 서버 지원은 미확인이며 [저장·게시·삭제 통합 계약](project-save-publish-delete-handoff.md)에 신규 서버 구현 요구사항을 정의했다.

2026-11-30 검토: 최근 변경은 기존 저장 경로에서 내부 공간 `scanSlot.kind=INTERIOR`, `interiorPartition`, `doorControlMode`, `scanAppearance`, 카메라별 `projectionSample` 및 모델·재질·텍스처 전체 묶음을 보존하는 작업이다. 별도 밝기·문 제어 API는 필요 없다. [최신 변경 및 인수 조건](editor-scan-viewer-update-2026-11-25.md)을 함께 전달한다. native API의 BE 반영 보고와 실제 FE 왕복 검증을 아래에서 구분한다.

## 2026-12-21 센서 연결과 관제

고압차단기반에서 외부 프로젝트 ID를 사용한 센서 3종 조회, 비전 JPEG와 열화상 RAW의 연속 수신을 확인했다. 에디터는 최초 1회와 수동 갱신, 뷰어는 실시간 갱신을 사용한다. 초음파 슬롯은 OFFLINE이며 청취 세션의 정상 응답은 검증 전이다. [운영 확인 및 남은 요청](sensor-live-handoff-2026-12-21.md) · [P1 RAW 계약](thermal-raw-handoff-2026-12-21.md)

## 2026-12-28 ROI 판독 연결

뷰어는 함체 snapshot의 `observations`에서 `serverRoiId`, FE `measurementId`, ROI revision이 명시적으로 맞는 최신 판독만 기존 ROI 대시보드에 전달한다. 설정 원장 PUT/활성화와 기간 이력은 아직 미연결이다. `/enclosures/{uid}/observations`의 `kind` 허용값·기간 DTO와 `/slots/{slot_id}/rois` 생성·매핑 DTO 확정이 필요하다. 상세 범위는 [ROI 판독 FE 연결 현황](../monitoring/roi-reading-fe-integration-status-2026-12-28.md)을 따른다.

## 2026-12-16 단일 설비 관제 점검

조명용 변압기반 최신 저장본 한 건에서 확인했다. 이번 화면 변경은 기존 API 경로와 프로젝트 저장 형식을 유지한다.

| 화면과 요청 | 확인 결과 | 후속 확인 |
|---|---|---|
| 뷰어 상세 정보 · `GET /api/v1/equipment-mappings` | 외부 프로젝트 ID와 설비 ID로 조회했을 때 404를 받아 매핑 대기로 표시했다. | 에디터에서 지정한 센서 위치를 바탕으로 백엔드가 매핑한 뒤 같은 조합으로 함체 UID를 재조회한다. 시리얼 조회만으로 연결 완료를 판단하지 않는다. |
| 운영 관리 · `GET /api/v1/projects/{serverProjectId}/operations` | 로컬과 배포 주소를 각각 Origin으로 지정해도 404가 반환됐다. 운영대장 조회 실패 중에는 화면의 0건을 무경보로 해석할 수 없다. | 서버 프로젝트 ID로 요청한 경로와 운영대장 초기화 상태를 확인한다. |
| 알림 → 경고 확인 · `POST /api/v1/alarms/{alarmId}/ack` | 시뮬레이션으로 해당 ROI와 가상 카메라가 열리는 동작을 확인했다. 서버 ACK는 아직 연결되지 않았다. | 실제 사건의 설비와 ROI 식별자를 프론트 구성에 대응시키고 확인자·처리 시각을 재조회한다. |

센서 12개에 서버 센서 ID가 없었고 비전 2개에 샘플이 활성화된 상태였다. 실측 영상과 온도·초음파 수신은 장치 연결 후 별도로 검증한다. [가상 카메라와 경고 확인 동작](../viewer/project-bundle-and-scan-runtime.md) 참고.

## 공통 규칙

2026-11-20: BE v1.0 전달서에서 native 자산 API 운영 반영을 보고했다. FE ZIP 자동 초안 저장·재시도·미지 키와 ROI 원문 보존 및 실제 GET/OPTIONS 결과는 [ZIP 적용 결과](zip-import-persistence-integration.md)를 따른다. 아래 신규 제안 표기는 당시 요청 이력이며 운영 ZIP 왕복 완료를 뜻하지 않는다.

| 항목 | 적용 규칙 |
| --- | --- |
| 기본 주소 | 프로젝트·운영 API: `VITE_PROJECT_API_BASE=https://checklab.co.kr/api/v1`; FE 센서 호환 API: `VITE_MONITORING_API_BASE=https://checklab.co.kr/api/fe/v1`. 전자가 비어 있고 후자가 `/api/fe/v1`로 끝나면 같은 호스트의 `/api/v1`을 사용한다. |
| JSON | `/api/v1` 성공 `{request_id,data}`, 실패 `{request_id,error:{code,message}}`에서 `data`와 오류를 읽는다. `/api/fe/v1`의 두 센서 GET은 `{sensor:...}`, `{sensorId,kind,measuredAt,url}` 직접 응답이다. |
| 식별자 | 브라우저의 로컬 프로젝트 ID는 `externalProjectId`, 서버 발급 UUID는 이후 `/projects/{id}` 경로에 사용한다. 실시간 매핑 조회의 `projectId`에는 저장된 외부 ID, `equipmentId`에는 프론트 설비 원문 ID를 보낸다. |
| 버전 | `PUT /draft`에 `baseRevision`과 `layout.version=18`을 전송한다. 에디터와 뷰어는 최신 저장본과 동일 버전의 자산을 읽는다. |
| 전송·갱신 | JSON 본문이 있을 때만 `Content-Type: application/json`을 지정한다. GET 프레임·스냅샷은 캐시를 쓰지 않는다. `/api/v1/events`는 변경 통지이므로 수신 뒤 REST를 재조회한다. |
| 접근 | 전달 문서상 사용자 로그인·권한 구현은 아직 없다. 프론트는 임의 토큰이나 권한을 만들어 넣지 않는다. 다른 출처 배포에서는 CORS와 향후 쿠키 정책을 백엔드와 함께 확인해야 한다. |

## 1. 프론트에서 백엔드 계약으로 호출하는 API

| 계약 | 프론트 진입·함수 | 상태·한계 |
| --- | --- | --- |
| `POST /api/v1/projects` | 에디터 저장 → `createBackendProject` | 연결. 서버 UUID를 로컬 ID와 분리해 보관. |
| `PUT /api/v1/projects/{id}/draft` | 에디터 저장 → `saveProjectConfiguration` | 연결. 업로드 manifest와 전체 layout 전달. NATIVE_BUNDLE 지원은 BE v1.0 반영 보고가 있으며 새 필드·파일의 실제 왕복 보존은 공동 검증 대상. |
| `POST /api/v1/projects/{id}/validate`, `POST .../publish` | 2026-12-15부터 호출하지 않음 | 구성 저장 성공으로 완료. 서버의 기존 경로 변경은 요구하지 않는다. |
| `GET /api/v1/projects` | 프로젝트 목록 → `listProjectConfigurations` | 연결. `nextCursor`로 추가 조회. |
| `GET /api/v1/projects/{id}?mode=editor` | 편집·뷰어·직접 링크 → `loadLatestProjectConfiguration` | 연결. 최신 저장본과 자산을 복원하며 미완성 단계도 유지한다. |
| `GET /api/v1/projects/{id}?mode=viewer` | 호출하지 않음 | 미게시 상태에서 409가 발생하는 기존 게시본 전용 경로. |
| `GET /api/v1/display-assets/{id}`, `GET .../files/{member_id}` | `loadDisplayAsset` | 연결. 실제 목업 파일 크기·해시 검증 성공. glTF/GLB와 설비 binding 복원. |
| `GET /api/v1/equipment-mappings?projectId=...&equipmentId=...` (H51) | 뷰어 → `loadEquipmentMapping` | 연결. 미등록 404는 매핑 필요로 표시. 매핑 생성/변경 UI는 없음. |
| `GET /api/v1/enclosures/{uid}/snapshot?view_type=...` (W02) | 뷰어 → `loadEnclosureSnapshot` | 연결. 함체·슬롯·최근 관찰·활성 경고로 요약 상태를 표시. ROI별 KPI와 모델 바인딩은 아직 연결 안 됨. |
| `WSS /api/v1/events` (W03) | 뷰어 → `useViewerLiveStatus` | 연결. 함체별 SUBSCRIBE, seq 중복 배제, 알림 후 W02 재조회, 폴링 복구. 브라우저 handshake/Origin 실검증 필요. |
| `GET /api/fe/v1/sensors/by-serial` (FE01) | 센서 연결 → `lookupSensor` | 외부 프로젝트 ID와 설비 ID, 시리얼을 함께 전달한다. [센서 조회 계약](../api/sensor-serial-lookup-api.md) |
| `GET /api/fe/v1/sensors/{id}/frame?kind=...` (FE02) | 영상·텍스처 → `getSensorFrame` | 연결. 서버가 주는 `/api/v1/media` 상대 경로를 백엔드 호스트로 해석. |
| `GET /api/v1/media` (W14) | FE02가 반환한 URL을 브라우저가 사용 | 간접 연결. 프레임·CSV 본문 접근과 CORS 실검증 필요. |

## 2. 프론트에 있지만 현재 백엔드 문서와 직접 맞지 않는 계약

| 프론트 경로·기능 | 현재 처리 | 맞추기 위해 필요한 작업 |
| --- | --- | --- |
| 기존 `VITE_MONITORING_API_BASE`의 `PUT /projects/{id}/bundle` · `digital-twin-project` ZIP | 새 백엔드 설정 시 버튼을 숨기고 호출을 차단. 로컬 ZIP 내보내기는 유지 | 백엔드의 표시 자산 업로드와 프로젝트 초안 저장 절차로 변환. 기존 단일 ZIP PUT은 문서에 없음. |
| `POST /api/v1/project-assets`, `GET /api/v1/project-assets/{id}/file` | 원본 ZIP 업로드·해시 검증·복원 구현 | BE v1.0에서 경로·NATIVE_BUNDLE 반영 보고. 배포 Origin CORS와 타 브라우저 왕복 확인 필요. 이전 `/projects/{id}/assets`, `assetUploadId`는 사용하지 않음. |
| `DELETE /projects/{id}` (신규 서버 구현 요구) | 프론트 요청·확인창·서버 성공 후 로컬 정리 구현 | 통합 계약의 204/200 응답, 논리 삭제·동시성·게시본 접근 차단 정책 구현 필요. 실서버 미확인. |
| 기존 `VITE_MONITORING_API_BASE`의 `/projects/{id}/rois` 목록·저장·삭제·`/readings`·`/preview`·기준 사진 업로드 | 새 백엔드 프로젝트에서는 호출하지 않음. 로컬 ROI는 브라우저에만 남음 | 백엔드의 `slots/{slot}/rois`, `rois/{id}`, `baseline`, W02/W11 관찰을 프론트 ROI·설비 ID와 연결. 서버 ROI 삭제/미리보기/이미지 업로드는 문서상 동일 경로 없음. |
| 기존 `VITE_MONITORING_API_BASE`의 `/projects/{id}/equipment/{equipmentId}/monitoring` 및 `/events` SSE | 새 백엔드 프로젝트에서 호출 중단 | W02/W11/W12와 WSS로 설비·ROI별 데이터 모델 변환. WSS는 완전한 SSE 스냅샷이 아님. |
| 기존 `VITE_MONITORING_API_BASE`의 `/projects/{id}/sensors/{sensorId}/calibration` PUT | 새 백엔드에서는 로컬 보정 저장으로 표시 | H57 revision API의 개발 환경 구현 보고가 있다. 표시용 정합은 프로젝트 draft/GET으로 보존·복원하며 독립 원장 연결은 필수가 아니다. |
| 설비별 `/audio`, `/alarms/{id}/acknowledge` | 새 FE 경로에서는 잘못된 요청을 보내지 않고 미연동 오류 표시 | W17/W18 청취 세션 및 W13 `POST /alarms/{id}/ack`에 맞는 UI·식별자 연결. |
| `/projects/{id}/viewer/live` GET/SSE (이전 프론트 제안) | 호출 제거 | 현재 W02 + WSS 방식 사용. 별도 뷰어 SSE를 백엔드에 요구하지 않음. |

## 3. 백엔드에 있으나 현재 프론트 화면과 연결되지 않은 API

아래는 전달 문서에 제공 경로가 명시된 API다. 프론트에는 이에 대응하는 완성된 요청·응답 모델과 사용자 흐름이 없다. **무조건 새 API를 요청할 항목이 아니라 프론트 연결 작업**이다.

| 영역 | 백엔드 경로 | 프론트에서 필요한 연결 |
| --- | --- | --- |
| 함체·설비 관리 | `GET /enclosures`; `POST/PUT /equipment-mappings`; `GET /sensors/by-serial` | 함체 선택, 명시적 매핑 생성/변경, 현재 센서 검증. H51 GET만 현재 사용. |
| 관측 영역·기준 | `GET/POST /slots/{slot}/rois`; `PUT /rois/{id}`; `POST /rois/{id}/baseline` | 프론트 ROI 좌표·측정 항목을 slot/ROI 원문 ID와 양방향 변환. 삭제·프리뷰의 백엔드 대응 여부는 별도 결정. |
| 임계치·센서 조작 | `GET/POST /enclosures/{uid}/thresholds`; `PUT /thresholds/{id}`; `POST /slots/{id}/configurations`; `POST /slots/{id}/swaps`; `GET /commands/{id}` | 편집 저장과 실제 장치 적용을 분리하고 접수된 명령의 완료 상태 표시. |
| 경고·관찰 이력 | `GET /enclosures/{uid}/alarms`; `GET /enclosures/{uid}/observations`; `POST /alarms/{id}/ack` | 목록/추이/확인 UI를 서버 alarm·observation ID에 연결. W02는 최근 스냅샷만 사용 중. |
| 표시 자산 생성·별도 표시 구성 | `POST /display-assets`; `POST/GET /display-configurations`; `POST /display-configurations/validate` | 기존 표시 ZIP 생성·업로드는 미연결. 표시 자산 GET/멤버 복원은 위 1절에 구현됨. 에디터 원본은 신규 원본 ZIP 계약을 사용. |
| 영상 변화 판독 | `GET/PUT /rois/{id}/change-analysis`; `GET/POST .../evaluations` | 분석 설정 버전·원본 JPEG·평가 결과를 서버 모델로 연결. |
| 레버·게이지 판독 | 각각 `GET/PUT /rois/{id}/lever-analysis` 및 `/gauge-analysis`, `GET/POST .../evaluations` | 각 판독 UI의 설정·평가·이력을 서버 응답으로 연결. WSS 통지로 평가 결과를 추정하지 않음. |
| 청취 | `POST /enclosures/{uid}/listen-sessions`; `DELETE /listen-sessions/{session_id}` | FE 모드에서 WebSocket PCM 재생 및 세션 정리를 구현했다. 운영 503으로 성공 응답 형식은 대조가 필요하다. |

## 2026-12-01 SDK 전달 문서 대조

근거는 `[프론트연동] 최신_FE와_SDK_영상_연결.md`의 최상단 2026-11-30 재판정과 FE `b02e55f` 및 로컬 보완이다. 과거 “H57 GET 부재 = 프로젝트 복원 실패” 판정은 철회됐다. 개발/격리 서버의 구현 보고를 운영 적용으로 확대하지 않는다.

| 항목 | 대조 결과 | 남은 연결 또는 인수 조건 |
|---|---|---|
| MTL·독립 시계 | b02e55f에 반영·push | BE가 보관한 같은 실패 원본의 hot/cold 두 map과 동일 게시 프로젝트 후속 영상만 변경 영향 확인. 이전 전체 저장 시험 반복 불필요 |
| polling·게이지 소비 | 기본 2초 설정과 명시 null/0/사유·오래됨 처리 로컬 보완 | API 형태·freshness 유지. H71 어댑터나 실물 성능 인수와 구분 |
| H57 | draft/GET으로 calibration 원문 보존·복원됐다는 BE 보고. 독립 호출 필수 요청 철회 | 표시용 보정과 H58 분석 원장의 우선순위·revision 연결은 별도 결정. schema3 pose 이중 역변환 금지 |
| H71 게이지 | GET/PUT `/api/v1/rois/{roiId}/gauge-analysis`, POST/GET `.../evaluations`는 BE 개발 지원, FE 버튼 연결 없음 | slotId의 실제 서버 2D ROI ID/좌표 version 명시 선택, 픽셀 중심/반지름·방향·다중 눈금·method/confidence, 고정 SDK frame_key/hash/sensor/config_version 검증 필요. 설정 예제 모듈은 첨부의 상대 링크로만 제공되어 로컬에 없음. FE UUID 치환·첫 ROI 자동 선택 금지 |
| H58/H72 열화상 | BE preview/readings·sourceFrame/calculationContext 지원 보고, FE 서버 분석/원본 선택 미연결 | H49 불투명 glTF/GLB·독립 H57 정합·서버 ROI 문맥 선행. OBJ/PLY 표시와 공간 분석은 별개. 고정 frameKey/sensorId, null/빈 readings의 issues 보존, 최신 원본 묵시 대체 금지 |
| H66 ACK | BE 지원 보고. FE legacy guard·LOCAL 확인 경로 남음 | 실제 사건 ID와 ACK·후속 조회를 명시 연결. LOCAL 시각은 DB ACK가 아님. POST 성공/재조회 실패/POST 실패 구분 |
| 시청 임대 | 시작/유지/종료 연결이 잔여로 언급됨 | 첨부에 구체 요청·응답 계약이 없어 경로를 추정하지 않음. 후속 lease 계약 필요 |
| 저장 정책 | H52 clientRequestId trace-only, DELETE 미구현, 미게시 viewer 409 보고 | FE 제안의 멱등성·삭제·미게시 404·externalProjectId 재사용·미소속 자동 배정과 별개. 정책/마이그레이션 합의 없이 서버 의미 변경 금지 |
| 운영 | SDK 개발·격리 검증과 운영 H68 native 상태 구분 | 실물 식별/촬영 근거, 배포 Origin CORS, [원본 ZIP 2GiB](zip-import-persistence-integration.md) 운영 왕복·응답 유실 시 중복 여부, 동일 센서 A→B 표시 미검증 |

새 API·DDL·장치 설정은 추가·변경하지 않았다. 미연결 분석 기능은 표시 오류 수정의 완료 범위에 포함하지 않는다. 요청 빈도·DTO 소비 변화와 검증 범위는 [연동 현황](backend-api-integration.md)을 따른다.

## 우선 결정할 계약

1. **자산·구성 보존**: [원본 ZIP 계약](backend-viewer-asset-handoff.md) 및 [최근 필드 변경](editor-scan-viewer-update-2026-11-25.md)의 전체 파일·상대경로·새 구성 필드를 저장한다. native API의 BE 반영 보고는 있으나 실서버의 타 브라우저 저장·조회는 공동 검증이 필요하다.
2. **ROI/실측**: 프론트 설비·센서·ROI ID와 백엔드 enclosure/slot/ROI ID의 매핑, 측정값의 시각·품질·구성 버전을 합의한다. 연결 전에는 KPI 숫자를 실제 측정값처럼 만들지 않는다.
3. **삭제·보정·프리뷰**: 삭제의 미구현 보고와 H57/H58의 FE 미연결을 구분한다. 표시용 정합은 기존 프로젝트 저장·복원을 유지하며 분석 원장·ROI 매핑은 별도 연결 계약으로 결정한다.
4. **운영 환경**: 브라우저에서 `/api/v1/events` WSS handshake/Origin, `/api/v1/media` CORS, 프로젝트 저장→조회, FE01/FE02를 실제 서버로 확인한다. 코드 검사·빌드는 이 검증을 대신하지 않는다.

## 2026-11-30 자산관리·오퍼레이션 보완

기존 운영 화면은 모든 업무를 localStorage에 저장했고 서버 연동이 없었다. 이제 서버 연결 프로젝트에 대해 [운영 API 계약](../api/project-operations-api.md)의 GET 스냅샷, 자산/담당자/접수 PUT, 보고서 POST, 알림 PATCH, 사용자 /me PUT을 프론트에서 호출한다. 이 경로들은 기존 백엔드 전달 문서에서 제공 여부를 확인하지 못한 신규 계약이다. **BE 엔드포인트·인증·DB·실서버 인수는 미확인**이며 연동 완료로 판정하지 않는다.

보기 설정만 브라우저에 저장하고 서버 오류 때 로컬 업무 대장으로 대체하지 않는다. 서버 작성자·이력, 보고서 서버 집계, baseRevision 충돌, idempotency, 프로젝트별 권한 검증이 BE 필수 구현이다. 상세 필드와 인수 절차는 위 API 문서를 따른다. 원본 모델 파일 자산 API와 업무용 자산 관리대장 API는 별개다.
