# ZIP 가져오기·명시적 서버 저장·재접속 적용 결과

기준일 **2026-11-20**. BE 전달서 `[프론트전달] 설정_ZIP_서버저장과_재접속_연동계약.md` v1.0(참조 FE ce2a99d)과 대조했다. BE 격리 시험과 이번 FE 검증은 별개다. 기존 상세 계약은 [통합 전달서](project-save-publish-delete-handoff.md)를 따른다.

## 적용 흐름

2026-12-02 변경: 설정 ZIP/JSON 가져오기는 브라우저 저장까지만 수행한다. 가져오기 완료 영역 또는 로컬 프로젝트 카드의 **저장**, 편집기의 기존 저장 동작을 사용자가 실행한 뒤에만 자산 업로드 → 서버 생성 또는 명시 연결 → draft 저장 → UUID·revision 기록 → 목록 갱신을 시작한다. API 주소가 설정되어 있어도 가져오기 직후 쓰기 요청은 없다. 재접속 후에도 자동으로 저장하지 않는다. 목록 조회 GET은 기존대로 유지한다.

로컬 개발환경과 배포환경 모두 동일하다. API 미설정 상태에서 목록의 저장을 누르면 실패 진단으로 설정 누락을 알리며 가져온 브라우저 데이터는 유지한다. 신규 API·요청 DTO 변경은 없다.

### 임시 상세 실패 진단

- 서버 저장 실패 팝업은 경로 이동에도 유지된다. 실패 단계·시간·진단 ID·HTTP 상태·요청 경로/방식·응답 request_id 또는 X-Request-ID·필드 오류·응답 본문·클라이언트 요청 ID·요청 크기·제한 시간/경과 시간·오류 원인 체인/스택을 제공한다.
- 자산 준비·업로드, 프로젝트 생성/이전 결과 확인, 초안 저장, 게시 검증·게시, 브라우저 상태 반영 실패를 구분한다. 확인된 초안 revision과 미확인 저장 결과를 구분한다.
- 콘솔 `[PROJECT_SAVE_FAILURE]`, 탭 sessionStorage `digital-twin-save-failures-v1` 최근 10건, 팝업의 JSON 복사/다운로드로 기록한다. 로그 저장 공간 부족 시에도 팝업·다운로드는 유지한다.
- 인증 헤더·쿠키·요청 layout/파일 본문은 기록하지 않는다. 민감 키·Bearer 값은 가리고 응답 문자열은 16,000자, 배열/객체는 100항목, 깊이는 8단계로 제한한다. 네트워크 실패를 CORS로 단정하지 않는다.
- `projectSaveDiagnostics.js`의 `SHOW_SAVE_FAILURE_DETAILS=true`는 현재 개발/배포에 동일 적용한다. 추후 배포 팝업 제거는 이 표시 정책에서 별도로 변경할 수 있으며 현재 환경별 숨김은 없다. 새 서버 로그 수집 API는 추가하지 않았다.

### 저장 버튼 이후 기존 API 순서

- `POST /project-assets`: digital-twin-assets v2 ZIP multipart. 신규는 로컬 ID, 연결된 프로젝트는 서버 UUID를 namespace로 사용.
- `POST /projects`: name/scope/externalProjectId/clientRequestId 전송. 응답 ID·동일 externalProjectId·revision=0 검증.
- `PUT /projects/{id}/draft`: baseRevision/layout/assetManifest/clientRequestId. 가져온 layout을 재직렬화하지 않고 고정 snapshot 저장.
- 가져오기는 게시하지 않는다. 편집기에서 명시적으로 READY 저장할 때만 validate/publish를 이어간다.
- 새 브라우저에서 사용자가 서버 카드를 선택하면 editor snapshot과 해당 manifest의 자산을 조회·해시 검증·복원한다.

구현: [공용 저장](../../src/features/portal/projects/projectPersistence.js), [목록](../../src/features/portal/projects/ProjectsPage.jsx), [편집기](../../src/features/digitalTwin/editor/DigitalTwinEditorPage.jsx).

2026-12-02 검증: 관련 Node 테스트 19개, 변경 코드 ESLint와 production 빌드 통과. production preview의 격리 브라우저에서 실제 PLY 첨부 ZIP을 가져오고 새로고침할 때 서버 쓰기 요청 0건, 명시 저장 시 업로드 시작, 모의 413/422의 상세 팝업·세션 로그·JSON 다운로드, 좁은 화면 표시, 재시도 후 중복 프로젝트 생성 없는 초안 저장을 확인했다. 이 검증은 모의 백엔드이며 실제 운영 서버 저장 성공이나 배포 완료를 의미하지 않는다.

## 2026-12-04 대표 이미지 자산 분리·저장 중 이동 보호

첨부 `test.digital-twin (5).zip`(316,674,405바이트)의 대표 이미지가 가져오기 후 Base64 문자열로 layout에 복원되면서 JSON이 1,397,411바이트가 됐다. 모델·텍스처가 누락된 것이 아니라 자산 업로드 이전의 1MiB 사전 검증에서 중단된 사례다.

### 전송·복원 변경

- 새 저장은 layout의 `representativeImage` Base64 이미지를 원본 바이트 그대로 `digital-twin-assets` v2의 기존 `assets.textures[]`에 포함한다. 자동 축소·재인코딩·삭제는 하지 않으며 동일 이미지는 중복 저장하지 않는다.
- 서버 layout의 해당 문자열은 `asset-image://representative-image-<sha256>`이다. `sha256`은 원래 data URL 헤더(`data:image/jpeg;base64` 등), NUL 바이트, 이미지 원본 바이트를 순서대로 연결한 SHA-256이다. 브라우저의 로컬 layout에는 기존 data URL을 유지한다.
- ZIP의 이미지 레코드는 `{id,name,type,blob,dataUrlHeader}`이며 `id`는 `representative-image-<sha256>`, `name`은 `대표 이미지`, `dataUrlHeader`는 `image/jpeg;base64`처럼 `data:` 접두사를 제외한 값이다. `blob`은 기존 ZIP codec의 `$file` 참조로 저장한다. 새로운 자산 종류나 별도 이미지 업로드 API는 없다.
- `POST /project-assets` 성공 후 `{baseRevision,layout,assetManifest,clientRequestId}`로 draft를 저장한다. JSON 전체 1MiB·원본 ZIP 512MiB 제한과 layout v18은 유지한다. 대표 이미지 이외 구성 데이터가 한도를 초과하면 기존 사전 검증에서 중단한다.
- 새 브라우저의 편집/뷰어는 manifest의 ZIP과 두 SHA-256을 검증한 뒤 이미지 참조의 원본·해시를 다시 확인하고 data URL로 복원한다. 이미지 누락·손상은 오류로 처리하며 빈 이미지로 성공 처리하지 않는다. 기존 inline 이미지·일반 URL은 그대로 읽는다.
- 새 pendingSave에 `imageAssetsVersion: 1`을 기록한다. 재시도는 같은 원본으로 생성한 서버용 layout과 원격 revision/manifest를 비교한다. 이전 버전의 진행 중 저장은 기존 inline 형식으로 대조하여 호환성을 유지한다.
- 대용량 native 업로드의 FE 요청 제한 시간을 120초에서 600초로 늘렸다. 서버·리버스 프록시의 제한 시간을 변경한 것은 아니며 실제 운영 제한은 별도 확인한다. 자동 무한 재시도는 없다.

**BE 확인 항목:** 위 참조 문자열과 이미지 레코드의 추가 메타데이터를 허용·원문 보존하고 동일 revision의 layout/manifest를 반환해야 한다. 참조를 HTTP 주소로 치환하거나 data URL로 다시 펼치지 않는다. 이미 layout과 ZIP을 그대로 저장한다면 신규 API·DDL은 필요하지 않다. DTO가 URL 스킴이나 texture 필드를 제한한다면 허용 여부를 확인한다. 이 참조는 업데이트된 FE가 해석하므로 구버전 FE로의 롤백 시 이미지 표시 호환성을 확인한다.

### 사용자 동작 보호

- 프로젝트 목록/편집기의 공용 서버 저장과 게시 검증·게시 동안 진행 단계가 있는 모달을 표시한다. 배경 조작·중복 저장·Escape 닫기를 막고, 앱 내부 링크와 브라우저의 같은 문서 뒤로/앞으로 이동은 저장 화면에 유지한다. 완료 후 이동할 수 있다는 안내를 표시한다.
- 새로고침·탭 닫기·외부 페이지 이동은 `beforeunload`의 브라우저 기본 경고를 사용한다. 사용자가 강제로 종료하거나 브라우저가 경고를 생략하는 경우 전송 완료를 보장하지 않는다. 재접속 후 **서버 저장 재시도**로 이전 생성/초안 결과를 대조하며 새 프로젝트를 임의로 중복 생성하지 않는다.
- 성공과 실패 모두 이동 제한을 해제한다. 실패 상세 팝업·콘솔·세션 로그는 유지한다. 창 닫기/요청 취소를 서버 롤백으로 간주하지 않는다. 로컬 개발환경과 배포환경에 동일 적용한다.

### 검증 결과

첨부 ZIP을 실제 codec·저장 함수로 처리하고 모의 API 및 빈 자산 캐시에서 복원했다. 서버 layout은 **13,991바이트**, manifest 등을 포함한 요청 전체는 **14,316바이트**, 자산 ZIP은 **316,626,726바이트**다. 대표 이미지 문자열 및 OBJ·MTL·PNG의 SHA-256이 원본과 일치했다. 별도 production preview 브라우저에서 내부 링크/뒤로 이동/Escape 차단, 새로고침 경고, 390px 모달, 422 실패 후 제한 해제 및 업로드·생성 중복 없는 재시도 성공을 확인했다. 실제 운영 BE 저장·새 브라우저 왕복 인수는 별도다.

## 실패·재시도

로컬 레코드의 pendingSave에 localId/layout/serverProjectId/expectedRevision/assetManifest/createAttempted/draftAttempted/saved를 보관한다. 인증정보와 Blob은 넣지 않는다. 새로고침 후 카드의 서버 저장 재시도로 이어간다.

| 상황 | 처리 |
|---|---|
| 로컬 해독 실패 | 서버 호출 없음, 기존 데이터 유지 |
| 업로드 성공 후 실패 | 성공 manifest 재사용, 재가져오기 불필요 |
| 생성 응답 유실 | 전체 목록 페이지에서 externalProjectId가 정확히 일치하는 하나만 연결. 없거나 모호하면 재생성하지 않음 |
| 생성 성공 후 로컬 연결 실패 | 알려진 서버 UUID로 연결부터 재개 |
| draft 응답 유실·409 | editor 조회 후 revision/layout/manifest 대조. 기대 revision+1과 두 원문이 같으면 기존 성공 인정 |
| 서버 revision이 기대값과 같음 | 같은 기대 revision으로 재시도, 서버 동시성 검사 유지 |
| 다른 저장본/더 높은 revision | VERSION_CONFLICT로 중단. 기준 revision 자동 교체 없음 |
| 성공 응답 후 로컬 기록 실패 | saved 응답으로 로컬 상태만 복구 |
| 목록 갱신 실패 | 저장 성공과 별도 안내 |

새 편집 snapshot을 이전 pendingSave에 섞지 않는다. 충돌 시 ZIP 내보내기로 로컬 내용을 보관한 뒤 서버본 확인으로 원격본을 연다. 로컬/서버 ID가 다르면 원래 로컬 프로젝트는 별도 유지된다. 같은 ID의 원격 캐시는 교체되므로 먼저 ZIP을 보관한다.

H52 clientRequestId는 추적용이다. 생성/draft를 멱등 API로 간주하지 않는다. 업로드 응답 유실로 manifest를 받지 못하면 업로드 재사용을 보장하지 않는다. 자동 무한 재시도는 없다. 오류 status/code/fields/requestId를 유지한다. 미게시 viewer의 409는 동기화된 초안으로 대체하지 않는다.

## 원문·ROI 보존

편집 상태에 최초 snapshot을 유지하고 known 필드만 현재 값으로 교체한다. 최상위·observationConfig 미지 키와 null/false/0을 보존한다. known 배열은 교체하며 삭제된 항목을 과거 배열 병합으로 되살리지 않는다. objectUrl/selectedSpatialEntity/storageMode 등 명시적 임시 값 제거는 유지한다.

별도 표면 ROI는 선택형 layout.importedRois 원문 배열에 포함한다. 관측점과 동일 ID는 중복하지 않는다. 편집 저장은 현재 로컬 ROI 저장소를 반영하므로 삭제를 보존한다. editor 재조회 후 로컬 저장소에 직접 기록하며 ROI save/감시 등록 API를 호출하거나 revision·좌표·시각을 바꾸지 않는다.

**계약 상태:** importedRois는 BE 문서 8.3의 승인 대기 최소안을 FE에서 구현한 확장이다. FE 구현이 BE 공개 계약 승인을 뜻하지 않는다. BE는 기존 layout 원문 저장 경로의 선택 필드 수용·재조회 보존을 확인해야 한다. 새 테이블/API/DDL은 요구하지 않으며 원문 보존은 감시 활성화가 아니다.

구현: [serializer](../../src/features/digitalTwin/editor/api/layoutRepository.js), [ROI 원문](../../src/features/portal/projects/projectRawRois.js), [저장소](../../src/features/portal/projects/projectRepository.js).

## 한도·실접속 확인

제공 API는 https://checklab.co.kr/api/v1 이다. VITE_PROJECT_API_BASE 우선과 monitoring base 유도 규칙을 유지한다. 로컬·배포 환경변수는 임의 변경하지 않았다. native ZIP 512MiB, JSON 요청 전체 1MiB 한도를 유지한다. layout 외 manifest/baseRevision/requestId 크기도 검사한다. 804MiB 원본은 native 한도 밖이며 자동 축소·변환하지 않는다.

| 2026-11-20 읽기 전용 확인 | 결과 |
|---|---|
| GET /projects?limit=1, localhost:3000 Origin | 200, data.items 배열, 허용 Origin localhost:3000 |
| POST 사전 요청 OPTIONS /projects, localhost:3000 Origin | 204, 허용 Origin localhost:3000 |
| 같은 OPTIONS, https://digitaltwin-beige.vercel.app Origin | 204이나 허용 Origin이 localhost:3000. 배포 FE와 불일치 |

**BE 조치:** https://digitaltwin-beige.vercel.app 을 허용 목록에 포함하고 요청 Origin에 맞는 Access-Control-Allow-Origin 및 Vary: Origin을 반환한다. OPTIONS뿐 아니라 실제 JSON·ZIP·오류 응답에도 적용한다. localhost와 127.0.0.1은 별개다. FE no-cors나 임의 프록시로 우회하지 않는다.

## 검증과 인수

FE 검증 결과: 회귀 테스트 38개, 변경 파일 ESLint, Vite 프로덕션 빌드(406 모듈) 통과. 격리 브라우저의 실제 ZIP 파일 선택 → 자산 upload/create/draft → 저장 응답 유실 → 새로고침·재시도에서 각 변경 요청은 한 번만 실행됐고 게시 요청은 없었다. 로컬 저장소가 비어 있는 새 브라우저에서 서버 카드를 선택해 모델과 원문 ROI를 복원했다. 모바일 375px 가로 넘침과 페이지 오류도 없었다. 이 브라우저 시험은 격리 HTTP 응답을 사용했으며 운영 백엔드 성공을 뜻하지 않는다.

[회귀 테스트](../../tests/projectPersistence.test.js)는 고정 snapshot, checkpoint 복구, 생성 응답 유실과 ID 대조, draft 응답 유실, 충돌 방지, 로컬 기록 실패, 서버 UUID 업로드, 미지 값·배열 삭제·임시 URL 제거, 표면 ROI 원문 복원을 다룬다. 기존 모델 바이트 복원 테스트도 유지한다.

운영 ZIP 저장·새 브라우저 복원·importedRois echo는 GET/OPTIONS 성공만으로 입증되지 않는다. 작은 ZIP의 실제 upload/create/draft 성공 revision, FE Origin/commit, 새 브라우저의 같은 서버 ID 및 layout/manifest/모델/texture/ROI 대조, 충돌 검증이 필요하다. importedRois 수용과 배포 CORS를 BE와 확인해야 한다.

원본 ZIP 컨테이너 다운로드, H64 If-Match, Pi/Edge 명령은 이번 변경 범위가 아니다.
