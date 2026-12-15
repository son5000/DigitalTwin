# ZIP 가져오기·명시적 서버 저장·재접속 적용 결과

기준일 **2026-11-20**. BE 전달서 `[프론트전달] 설정_ZIP_서버저장과_재접속_연동계약.md` v1.0(참조 FE ce2a99d)과 대조했다. BE 격리 시험과 이번 FE 검증은 별개다. 기존 상세 계약은 [통합 전달서](project-save-publish-delete-handoff.md)를 따른다.

## 2026-12-15 면별 기본 이미지와 원본 파일 검증

- 설비의 `metadata.faceTextures.{surfaceId}.textureAssetId`를 같은 revision의 `assets.textures[].id`와 연결한다. 업로드와 선택한 비전 샘플 모두 파일을 포함한다. [통합 전달서 18절](project-save-publish-delete-handoff.md)과 [도형 면별 기본 이미지](../viewer/project-bundle-and-scan-runtime.md)를 참고한다.
- 원본 ZIP 전송 후 HTTP 422 `ZIP member size limit`을 받으면 FE는 요청 ID와 가장 큰 첨부 파일의 경로·크기를 진단에 남긴다. 해당 파일은 조사 후보이며 실제 거절 파일은 서버에서 확인해야 한다. `error.details.max_member_bytes`가 있으면 한도를 표시한다. HTTP 413 또는 이 422를 받은 경우 구성을 유지하고 수정 후 다시 전송할 수 있다. 응답 유실 시에는 최초 요청을 유지한다.
- BE 확인 요청 — `NATIVE_BUNDLE`의 개별 파일·압축 해제 합계와 표시 자산의 제한을 구분한다. 오류에 실제 초과 파일 경로, 파일 크기, 허용 크기 및 `request_id`를 포함한다. 운영 사례 `a94a0ae0-e252-4989-b16f-a46778a14c5e`에서 반환된 `fields.path=display`의 검증 경로를 확인한다.

## 2026-12-15 원본 ZIP 전송 기준

백엔드의 운영 반영 안내를 기준으로 프론트 업로드·다운로드·압축 처리 한도를 맞췄다. 아래 과거 시험 기록과 다를 때는 이 절을 우선한다.

| 대상 | 적용 기준 |
|---|---|
| `NATIVE_BUNDLE` 원본 ZIP | 파일당 2,147,483,648바이트(2GiB) 이하. multipart 전체 2,148,532,224바이트 이하 |
| FE ZIP 처리 | 압축 해제 합계 2GiB, `project.json` 64MiB, 엔트리 10,000개 이내 |
| 별도 제한 | 표시용 자산 512MiB, draft 요청 JSON 전체 1MiB 유지 |
| 업로드 | BE 무수신 120초. FE는 업로드 진행 시마다 150초 대기를 갱신 |
| 검증·다운로드 | BE 1,800초. FE는 업로드 완료 후 응답 및 다운로드 스트림의 다음 데이터를 최대 1,860초 대기. 전체 전송 시간 상한은 두지 않음 |

1. 자산 전송은 기존 `POST /project-assets`와 `digital-twin-assets` v2를 사용한다. 파일 전체를 한 번에 복사하지 않도록 SHA-256은 1MiB씩 계산하고 다운로드 중에도 크기와 해시를 검사한다.
2. 업로드 응답이 유실되면 같은 탭의 재시도에 최초 ZIP 바이트·두 해시·요청 UUID를 유지한다. 요청 metadata에는 기존 `archive_sha256`과 `clientRequestId`를 보낸다. 응답의 `asset_id`, `archive_sha256`, `manifest_sha256`을 검증한 후 성공 manifest를 재사용한다. 탭 종료·새로고침 시 보관한 ZIP은 사라진다.
3. HTTP 413이면 현재 구성을 유지한다. FE는 서버의 제한값·오류 메시지·요청 ID를 표시하며 제한값이 없으면 계약상 상한을 안내한다. 확정 거절 후 용량을 줄인 구성은 새 요청으로 전송할 수 있다.
4. 운영 인수 시 2GiB 경계에서 저장 → 새 브라우저 복원 후 모델·텍스처·대표 이미지 해시를 대조한다. 응답 유실 재시도 시 자산 중복 여부도 확인한다. 프록시를 포함해 413의 `error.message`, `error.details.max_file_bytes`·`max_request_bytes`, `request_id` 등이 FE에 도달하는지 확인한다. 헤더로만 ID를 제공하면 CORS에서 `X-Request-ID`를 노출해야 한다.

로컬 확인 범위는 정확히 2GiB인 ZIP 생성·해시 대조·multipart 구성과 응답 유실·413 모의 시험이다. 실제 운영 서버의 2GiB 전송 및 복원은 별도 확인이 필요하다.

## 적용 흐름

2026-12-08 변경: 설정 ZIP/JSON은 프론트에서 해제·검증하고 **현재 탭의 메모리에 임시 프로젝트로 등록**한다. 목록에서 바로 뷰어·에디터를 열 수 있다. 가져오기와 임시 편집 자동 보관에는 localStorage/IndexedDB 쓰기나 프로젝트 서버 검증을 요구하지 않는다. 모델·텍스처 Blob, 대표 이미지, 설정, ROI를 함께 유지하고 서버 식별자·저장 버전은 승계하지 않는다. 미완료 센서 보정값을 가져오기 중 다시 계산하지 않는다. ZIP 무결성·형식·첨부 의존성 검사는 유지한다.

구성 가져오기 직후의 **서버에 저장**, 목록의 임시 항목 메뉴, 에디터의 저장에서 사용자가 요청하면 현재 구성으로 자산 업로드 → 서버 생성 또는 기존 연결 → draft 저장 → UUID·revision 기록을 진행한다. 편집하기·건너뛰기·뷰어 미리보기·내보내기는 서버 저장을 실행하지 않는다. 목록 조회 GET은 유지한다.

목록은 `임시`와 `서버`를 구분한다. 저장하지 않고 편집을 종료하면 편집 전 구성으로 돌아간다. 작업본을 내보내면 현재까지의 변경 내용을 담는다. 임시 구성은 새 탭의 뷰어로 전달할 수 있지만 새로고침·탭 종료 후 자동 복원되지 않는다. 서버 저장 실패 시 현재 탭에서 다시 저장하거나 압축파일로 내보낼 수 있다.

**2026-12-08 검증:** 실제 `test.digital-twin (5).zip` 316,674,405바이트를 서버 통신 차단·영속 저장 쓰기 거부 상태에서 처리했다. 에디터 초기화와 로컬 뷰어 구성 조회에 성공했고 첨부 파일 3개의 SHA-256 및 대표 이미지 1개가 일치했다. 해당 처리의 HTTP 요청과 영속 저장 쓰기는 모두 0건이다. 무수정 저장·실패 보존·응답 유실 대조 후 수정본 저장은 모의 API 테스트로 확인했다. 실제 브라우저 3D 렌더링·운영 BE 저장·배포 완료를 뜻하지 않는다.

### 2026-12-08 미완성 작업본 ZIP

- 에디터의 ZIP 내보내기는 초기 관측 범위 선택을 마친 뒤 사용할 수 있다. 프로젝트명·설비 설정·센서 연결·ROI 이름·판정 규칙 등 필수값 완성 여부와 서버 연결 상태를 조건으로 삼지 않는다.
- ZIP을 누른 시점의 편집 layout을 복사해 보관하며, 내보내기만을 위해 현재 입력값을 완료 상태로 바꾸거나 기본값으로 치환하지 않는다. 파일 읽기는 현재 탭의 임시 자산 또는 기존 브라우저 자산 저장소를 사용하고 HTTP 요청은 하지 않는다.
- `digital-twin-project` v2의 최상위에 선택 필드 `editingSnapshot: true`를 기록한다. 이 작업본의 미완성 ROI는 원문으로 보존하고 가져오기 시 실시간 관측 유효성 검사를 강제하지 않는다. 런타임에서는 유효한 ROI만 관측에 사용한다. 식별자·배열 구조·ZIP 무결성·실제 첨부 파일 확인은 유지한다.
- 기존 v1/v2 작업본은 계속 읽는다. 새 필드는 프론트 작업본 ZIP에만 사용하며 `digital-twin-assets` 업로드 형식이나 서버 DTO·DDL을 변경하지 않는다. 구버전 FE는 미완성 ROI 작업본을 거부할 수 있으므로 동일하거나 최신 FE에서 다시 가져온다.
- 이름·센서 연결·임계치가 미완성인 작업본의 ZIP 왕복과 HTTP 요청 0건을 테스트했다. 서버 저장 검증은 기존 명시적 저장 경로에서 별도로 수행한다.

### 2026-12-08 저장·내보내기 진행 표시와 ZIP 이름

- 에디터 저장은 현재 구성 준비부터 자산 전송·서버 저장 결과 확인까지 하나의 모달과 이동 보호를 유지한다. ZIP 내보내기도 파일 수집·직렬화·ZIP 생성·다운로드 준비가 끝날 때까지 같은 보호를 적용한다. 클릭·키보드 편집·앱 내부 이동은 막고, 새로고침·탭 닫기는 브라우저 기본 경고를 표시한다. 성공·실패 모두 보호를 해제하며 중복 실행을 차단한다.
- 다운로드 이름은 `프로젝트명.zip`, 내부는 `프로젝트명/project.json`과 `프로젝트명/files/...`이다. 날짜·프로젝트 ID·`.digital-twin` 접미사를 붙이지 않는다. 파일시스템 금지 문자는 `_`로 바꾸고 이름이 없으면 `프로젝트`를 사용한다.
- JSON의 `files[].path`와 `$file`은 해당 프로젝트 폴더 기준 상대 경로다. 가져오기는 기존 루트 `project.json`과 새 단일 프로젝트 폴더를 모두 읽으며, 복수 `project.json`·경로 이탈·크기·CRC 불일치는 거부한다. 구형 FE가 새 폴더 ZIP을 지원한다고 간주하지 않는다.
- 서버 `NATIVE_BUNDLE` 자산 ZIP과 기존 단일 ZIP PUT 전송은 루트 `project.json`/`files/`를 유지한다. 새 폴더명은 사용자 다운로드에만 적용하므로 서버 ZIP 파서 변경은 필요하지 않다.

### 임시 상세 실패 진단

- 서버 저장 실패 팝업은 경로 이동에도 유지된다. 실패 단계·시간·진단 ID·HTTP 상태·요청 경로/방식·응답 request_id 또는 X-Request-ID·필드 오류·응답 본문·클라이언트 요청 ID·요청 크기·제한 시간/경과 시간·오류 원인 체인/스택을 제공한다.
- 자산 준비·업로드, 프로젝트 생성 및 이전 결과 확인, 구성 저장, 현재 탭 반영 단계별로 오류를 구분한다. 확인된 revision과 응답이 유실된 요청을 구분한다.
- 콘솔 `[PROJECT_SAVE_FAILURE]`, 탭 sessionStorage `digital-twin-save-failures-v1` 최근 10건, 팝업의 JSON 복사/다운로드로 기록한다. 로그 저장 공간 부족 시에도 팝업·다운로드는 유지한다.
- 인증 헤더·쿠키·요청 layout/파일 본문은 기록하지 않는다. 민감 키·Bearer 값은 가리고 응답 문자열은 16,000자, 배열/객체는 100항목, 깊이는 8단계로 제한한다. 네트워크 실패를 CORS로 단정하지 않는다.
- `projectSaveDiagnostics.js`의 `SHOW_SAVE_FAILURE_DETAILS=true`는 현재 개발/배포에 동일 적용한다. 추후 배포 팝업 제거는 이 표시 정책에서 별도로 변경할 수 있으며 현재 환경별 숨김은 없다. 새 서버 로그 수집 API는 추가하지 않았다.

### 저장 버튼 이후 기존 API 순서

- `POST /project-assets`: digital-twin-assets v2 ZIP multipart. 신규는 로컬 ID, 연결된 프로젝트는 서버 UUID를 namespace로 사용.
- `POST /projects`: name/scope/externalProjectId/clientRequestId 전송. 응답 ID·동일 externalProjectId·revision=0 검증.
- `PUT /projects/{id}/draft`에 `baseRevision`, `layout`, `assetManifest`, `clientRequestId`를 보낸다. 목록에서 바로 저장하면 가져온 구성을, 에디터에서 저장하면 현재까지 편집한 구성을 사용한다.
- 2026-12-15부터 두 저장 경로 모두 `PUT /draft` 성공 후 별도 게시 없이 최신 저장본을 연다. 단계가 미완료여도 그대로 보존한다.
- 일반 뷰어와 에디터는 `GET /projects/{id}?mode=editor`로 같은 최신 저장본과 자산을 복원한다. 임시 프로젝트와 명시적 미리보기는 현재 탭의 구성을 사용할 수 있다.

구현: [공용 저장](../../src/features/portal/projects/projectPersistence.js), [목록](../../src/features/portal/projects/ProjectsPage.jsx), [편집기](../../src/features/digitalTwin/editor/DigitalTwinEditorPage.jsx).

2026-12-02 검증: 관련 Node 테스트 19개, 변경 코드 ESLint와 production 빌드 통과. production preview의 격리 브라우저에서 실제 PLY 첨부 ZIP을 가져오고 새로고침할 때 서버 쓰기 요청 0건, 명시 저장 시 업로드 시작, 모의 413/422의 상세 팝업·세션 로그·JSON 다운로드, 좁은 화면 표시, 재시도 후 중복 프로젝트 생성 없는 초안 저장을 확인했다. 이 검증은 모의 백엔드이며 실제 운영 서버 저장 성공이나 배포 완료를 의미하지 않는다.

## 2026-12-04 대표 이미지 자산 분리·저장 중 이동 보호

첨부 `test.digital-twin (5).zip`(316,674,405바이트)의 대표 이미지가 가져오기 후 Base64 문자열로 layout에 복원되면서 JSON이 1,397,411바이트가 됐다. 모델·텍스처가 누락된 것이 아니라 자산 업로드 이전의 1MiB 사전 검증에서 중단된 사례다.

### 전송·복원 변경

- 새 저장은 layout의 `representativeImage` Base64 이미지를 원본 바이트 그대로 `digital-twin-assets` v2의 기존 `assets.textures[]`에 포함한다. 자동 축소·재인코딩·삭제는 하지 않으며 동일 이미지는 중복 저장하지 않는다.
- 서버 layout의 해당 문자열은 `asset-image://representative-image-<sha256>`이다. `sha256`은 원래 data URL 헤더(`data:image/jpeg;base64` 등), NUL 바이트, 이미지 원본 바이트를 순서대로 연결한 SHA-256이다. 브라우저의 로컬 layout에는 기존 data URL을 유지한다.
- ZIP의 이미지 레코드는 `{id,name,type,blob,dataUrlHeader}`이며 `id`는 `representative-image-<sha256>`, `name`은 `대표 이미지`, `dataUrlHeader`는 `image/jpeg;base64`처럼 `data:` 접두사를 제외한 값이다. `blob`은 기존 ZIP codec의 `$file` 참조로 저장한다. 새로운 자산 종류나 별도 이미지 업로드 API는 없다.
- `POST /project-assets` 성공 후 `{baseRevision,layout,assetManifest,clientRequestId}`로 draft를 저장한다. JSON 전체 1MiB·원본 ZIP 2GiB 제한과 layout v18은 유지한다. 대표 이미지 이외 구성 데이터가 한도를 초과하면 기존 사전 검증에서 중단한다.
- 새 브라우저의 편집/뷰어는 manifest의 ZIP과 두 SHA-256을 검증한 뒤 이미지 참조의 원본·해시를 다시 확인하고 data URL로 복원한다. 이미지 누락·손상은 오류로 처리하며 빈 이미지로 성공 처리하지 않는다. 기존 inline 이미지·일반 URL은 그대로 읽는다.
- 새 pendingSave에 `imageAssetsVersion: 1`을 기록한다. 재시도는 같은 원본으로 생성한 서버용 layout과 원격 revision/manifest를 비교한다. 이전 버전의 진행 중 저장은 기존 inline 형식으로 대조하여 호환성을 유지한다.
- 원본 자산 전송은 2026-12-15 절의 단계별 유휴 시간 기준을 적용한다. 자동 무한 재시도는 없다.

**BE 확인 항목:** 위 참조 문자열과 이미지 레코드의 추가 메타데이터를 허용·원문 보존하고 동일 revision의 layout/manifest를 반환해야 한다. 참조를 HTTP 주소로 치환하거나 data URL로 다시 펼치지 않는다. 이미 layout과 ZIP을 그대로 저장한다면 신규 API·DDL은 필요하지 않다. DTO가 URL 스킴이나 texture 필드를 제한한다면 허용 여부를 확인한다. 이 참조는 업데이트된 FE가 해석하므로 구버전 FE로의 롤백 시 이미지 표시 호환성을 확인한다.

### 사용자 동작 보호

- 프로젝트 목록/편집기의 공용 서버 저장 동안 진행 단계가 있는 모달을 표시한다. 배경 조작·중복 저장·Escape 닫기를 막고, 앱 내부 링크와 브라우저의 같은 문서 뒤로/앞으로 이동은 저장 화면에 유지한다. 완료 후 이동할 수 있다는 안내를 표시한다.
- 새로고침·탭 닫기·외부 페이지 이동은 `beforeunload`의 브라우저 기본 경고를 사용한다. 사용자가 강제로 종료하거나 브라우저가 경고를 생략하는 경우 전송 완료를 보장하지 않는다. 현재 탭에서 이전 생성·초안 결과를 대조한다. 탭 종료 후에는 서버 목록과 로그를 확인한다.
- 성공과 실패 모두 이동 제한을 해제한다. 실패 상세 팝업·콘솔·세션 로그는 유지한다. 창 닫기/요청 취소를 서버 롤백으로 간주하지 않는다. 로컬 개발환경과 배포환경에 동일 적용한다.

### 검증 결과

첨부 ZIP을 실제 codec·저장 함수로 처리하고 모의 API 및 빈 자산 캐시에서 복원했다. 서버 layout은 **13,991바이트**, manifest 등을 포함한 요청 전체는 **14,316바이트**, 자산 ZIP은 **316,626,726바이트**다. 대표 이미지 문자열 및 OBJ·MTL·PNG의 SHA-256이 원본과 일치했다. 별도 production preview 브라우저에서 내부 링크/뒤로 이동/Escape 차단, 새로고침 경고, 390px 모달, 422 실패 후 제한 해제 및 업로드·생성 중복 없는 재시도 성공을 확인했다. 실제 운영 BE 저장·새 브라우저 왕복 인수는 별도다.

## 실패·재시도

`pendingSave`에 편집 상태와 서버 ID, 기준 revision, 진행 단계, manifest, 업로드 해시와 UUID를 기록한다. 인증정보와 파일 본문은 포함하지 않는다. 최초 전송 Blob은 탭 메모리에 별도 보관한다. 새로고침 뒤에는 같은 ZIP 요청을 재개할 수 없다.

| 상황 | 처리 |
|---|---|
| 로컬 해독 실패 | 서버 호출 없음, 기존 데이터 유지 |
| 자산 업로드 응답 유실 | 최초 ZIP과 해시·요청 UUID를 그대로 사용해 같은 탭에서 재시도 |
| 자산 업로드 413 | 원본 자료와 진단 정보 유지. 크기를 줄인 구성은 새 요청으로 처리 |
| 업로드 성공 후 실패 | 성공 manifest 재사용, 재가져오기 불필요 |
| 생성 응답 유실 | 전체 목록 페이지에서 externalProjectId가 정확히 일치하는 하나만 연결. 없거나 모호하면 재생성하지 않음 |
| 생성 성공 후 로컬 연결 실패 | 알려진 서버 UUID로 연결부터 재개 |
| draft 응답 유실·409 | editor 조회 후 revision/layout/manifest 대조. 기대 revision+1과 두 원문이 같으면 기존 성공 인정 |
| 서버 revision이 기대값과 같음 | 같은 기대 revision으로 재시도, 서버 동시성 검사 유지 |
| 다른 저장본/더 높은 revision | VERSION_CONFLICT로 중단. 기준 revision 자동 교체 없음 |
| 성공 응답 후 로컬 기록 실패 | saved 응답으로 로컬 상태만 복구 |
| 목록 갱신 실패 | 저장 성공과 별도 안내 |

새 편집 snapshot을 이전 pendingSave에 섞지 않는다. 실패 후 편집한 내용을 저장하면 먼저 이전 요청 결과를 기존 revision/layout/manifest 규칙으로 확인하고, 성공한 revision을 기준으로 새 snapshot을 저장한다. 충돌이면 중단하며 기준 revision을 추측하지 않는다. 충돌 시 ZIP 내보내기로 내용을 보관한 뒤 서버본 확인으로 원격본을 연다. 로컬/서버 ID가 다르면 원래 로컬 프로젝트는 별도 유지된다. 같은 ID의 원격 캐시는 교체되므로 먼저 ZIP을 보관한다.

H52 clientRequestId는 추적용이다. 생성/draft를 멱등 API로 간주하지 않는다. 같은 자산 요청을 재전송했을 때 서버가 중복 저장을 방지하는지는 별도 확인한다. 자동 무한 재시도는 없다. 오류 status/code/fields/requestId를 유지한다. 409 저장 충돌 시 다른 사용자의 변경사항을 강제로 덮어쓰지 않는다.

## 원문·ROI 보존

편집 상태에 최초 snapshot을 유지하고 known 필드만 현재 값으로 교체한다. 최상위·observationConfig 미지 키와 null/false/0을 보존한다. known 배열은 교체하며 삭제된 항목을 과거 배열 병합으로 되살리지 않는다. objectUrl/selectedSpatialEntity/storageMode 등 명시적 임시 값 제거는 유지한다.

별도 표면 ROI는 선택형 layout.importedRois 원문 배열에 포함한다. 관측점과 동일 ID는 중복하지 않는다. 편집 저장은 현재 로컬 ROI 저장소를 반영하므로 삭제를 보존한다. editor 재조회 후 로컬 저장소에 직접 기록하며 ROI save/감시 등록 API를 호출하거나 revision·좌표·시각을 바꾸지 않는다.

**계약 상태:** importedRois는 BE 문서 8.3의 승인 대기 최소안을 FE에서 구현한 확장이다. FE 구현이 BE 공개 계약 승인을 뜻하지 않는다. BE는 기존 layout 원문 저장 경로의 선택 필드 수용·재조회 보존을 확인해야 한다. 새 테이블/API/DDL은 요구하지 않으며 원문 보존은 감시 활성화가 아니다.

구현: [serializer](../../src/features/digitalTwin/editor/api/layoutRepository.js), [ROI 원문](../../src/features/portal/projects/projectRawRois.js), [저장소](../../src/features/portal/projects/projectRepository.js).

## 한도·실접속 확인

제공 API는 https://checklab.co.kr/api/v1 이다. VITE_PROJECT_API_BASE 우선과 monitoring base 유도 규칙을 유지한다. 로컬·배포 환경변수는 임의 변경하지 않았다. native ZIP 2GiB, JSON 요청 전체 1MiB 한도를 유지한다. layout 외 manifest/baseRevision/requestId 크기도 검사한다.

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
