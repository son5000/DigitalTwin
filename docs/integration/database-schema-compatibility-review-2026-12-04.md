# 프론트·백엔드·DB 저장 및 복원 호환성 검토 전달서

작성일: **2026-12-04** · 대상: 백엔드·DB 담당자 및 프론트 담당자

**종합 판정: 부분 호환.** 전체 구성과 원본 파일을 보존할 DB 기반은 있다. 다만 일부 뷰어 설정은 서버로 전송되지 않으며, 화면 구성 저장과 실제 분석·장치 설정 적용은 분리돼 있다. 백엔드 처리 소스를 확보하지 못했으므로 실제 SQL 매핑·트랜잭션·운영 복원 성공은 확인 불가다.

이 문서는 확인 요청과 개선 제안이다. 새 API·DDL의 합의 또는 배포 완료를 선언하지 않는다. 아래 SQL을 포함해 실제 DB에 적용한 변경은 없다.

## 1. 기준 자료와 검토 범위

| 항목 | 기준 |
|---|---|
| 프론트 | DigitalTwin `96ce0ddcd562567d6fbfb30b08f70eaa6a83b70e` |
| 실제 DB 스키마 자료 | 사용자가 제공한 `checkD_database_schema.sql`, 103,558 bytes, PostgreSQL `public` 테이블 58개 |
| 스키마 SHA-256 | `e8e913fd71c6e6f1d0c7c08d1af44c41645ca019f150c26623487ed58541df7a` |
| 파일 위치 차이 | 요청에 언급된 저장소 최상위 `database_schema.sql`은 없어서 첨부 파일을 사용했다. 원본 DDL은 이 문서에 복제하지 않았다. |
| 확인한 범위 | FE 상태 구성·직렬화·요청·응답 파싱·자산 복원과 첨부 DDL의 타입·제약·관계 |
| 확인하지 못한 범위 | 해당 PostgreSQL BE의 라우트·서비스·SQL·트랜잭션, DB 실제 행, 파일 저장소, 운영 요청·응답 |
| 수행하지 않은 작업 | 애플리케이션 소스 수정, DB 접속·변경, 테스트 파일 생성, 브라우저 검증 |

기존 [전체 JSON·DB 계약](../viewer/viewer-json-database-contract.md)과 [viewer-configuration-schema.sql](../viewer/schema/viewer-configuration-schema.sql)은 **구현 제안**이다. 그 문서의 `digital_twin_config.dt_*` 테이블이 실제 DB에 없다는 이유만으로 운영 오류라고 판단하지 않는다. 이번 검토는 첨부된 실제 DDL을 기준으로 한다.

| 판정 | 의미 |
|---|---|
| 정상 | 확인한 코드 또는 DDL 구간에서 해당 요구를 충족. 운영 왕복 성공까지 뜻하지 않음 |
| 부분 호환 | 저장 경로·구조는 있으나 변환·연결·보존 범위에 조건이나 공백이 있음 |
| 미호환 | 지정한 요구를 현재 확인된 경로로 충족하지 못함. 특히 새 브라우저 복원 또는 직접 DB 매핑 기준 |
| 확인 불가 | BE 소스·실제 응답·데이터 등 필요한 근거가 없음 |

## 2. 전체 데이터 흐름

1. **사용자 설정 → FE 상태:** 에디터의 `layoutDocument`가 공간·설비·관제·뷰어 설정을 구성한다.
2. **상태 → 구성 JSON:** `serializeLayout`은 version 18의 전체 layout을 만들고 명시적인 임시 필드를 제거한다. 별도 ROI 원문은 `importedRois`로 보존한다.
3. **파일 분리:** 서버 전송본의 대표 이미지는 `asset-image://representative-image-<sha256>` 참조로 바꾸고, 원본 모델·MTL·텍스처·커스텀 자산과 함께 native ZIP에 담는다. 브라우저의 원본 layout은 유지한다.
4. **서버 저장:** 필요한 자산의 `POST /project-assets` → 신규 프로젝트인 경우 `POST /projects` → `PUT /projects/{id}/draft`. ZIP 가져오기 자체는 로컬 저장이며, 명시적 저장 이후에 전송한다.
5. **DB 저장:** 아래 리비전·구성·파일 연결이 첨부 DDL에 존재한다. 실제 BE가 요청을 이 구조에 어떻게 기록하는지는 확인 요청 대상이다.
6. **재조회 → 복원:** `GET /projects/{id}?mode=editor|viewer`의 layout·assetManifest를 파싱하고, 자산 다운로드·해시·의존 파일 검증 후 IndexedDB와 화면 상태를 복원한다.
7. **게시:** 초안 저장과 별개로 validate/publish를 수행한다. 최신 초안과 게시본이 다른 것은 정상이며, 뷰어가 최신 초안을 자동 사용해서는 안 된다.

```text
editor_project
  ├─ (project_id, current_revision)   → editor_project_revision
  └─ (project_id, published_revision) → editor_project_revision
                                         ├─ configuration_id → display_configuration
                                         └─ (project_id, asset_upload_id)
                                              → project_asset_upload
```

근거: [상태 구성](../../src/features/digitalTwin/editor/store/useDigitalTwinEditorState.js)의 `layoutDocument`, [직렬화](../../src/features/digitalTwin/editor/api/layoutRepository.js), [서버 저장](../../src/features/portal/projects/projectPersistence.js), [조회 파서](../../src/features/portal/projects/projectViewerApi.js), [자산 복원](../../src/features/portal/projects/projectAssetApi.js).

## 3. 설정 범위별 판정

| 설정·기능 | 판정 | 보존 위치 또는 공백 |
|---|---|---|
| 부지·건물·층·방·배치·평면도·지형·경로 | 부분 호환 | layout 전체 원문으로 저장 가능. BE의 원문 보존·GET 복원 확인 필요 |
| 설비 치수·재질·캐비넷 문·내부 분할 | 부분 호환 | `equipmentByFloorId`, `roomScenes`, `siteObjects` 등 실제 소유 경로의 JSON 보존 필요 |
| 스캔 배치·정합·외관 | 부분 호환 | `equipmentAssetBindings`와 해당 리비전의 원본 자산이 함께 필요 |
| 카메라·가상카메라·조명·배경·격자 | 부분 호환 | `viewerPreset`에 포함. 복원 정규화에 따른 변경 가능성은 R04 참조 |
| ROI·측정 항목·임계치·표시용 보정·서버 연결 | 부분 호환 | `observationConfig`, 동명 최상위 배열, `importedRois`에 보존. 실제 분석 적용과 구분 |
| 모델·MTL·텍스처·커스텀 자산 | 부분 호환 | native ZIP·자산 레코드·실제 파일 저장소의 보존과 해시 일치 필요 |
| 대표 이미지 | 부분 호환 | 참조 문자열·원본 이미지·메타데이터 복원 필요. 목록 썸네일은 별도 응답 |
| 업무용 자산 관리대장 | 부분 호환 | FE 운영 API와 `project_operations_revision` 존재. 응답 스냅샷의 내부 구조 미확인 |
| 담당자·정비 접수·보고서·알림 | 확인 불가 | FE 호출은 있음. 같은 운영 스냅샷의 수용 여부와 BE 기능 범위 미확인 |
| 사용자별 프로필·작성자 식별 | 미호환 | 현재 DDL의 사용자 기능 보류 및 `actor_id IS NULL` 정책으로 해당 요구를 충족하지 못함 |
| 뷰어 ‘설비 화면 구성’의 일시적 표시·투명도 | 미호환 | 화면 상태만 변경. 서버 저장·새 브라우저 복원 경로 없음 |
| 테마·보기 방식·이동·그림자·즐겨찾기 등 | 미호환 | 브라우저 저장 범위. 새 브라우저 동일 복원 요구에는 미충족 |
| 핵심 프로젝트·리비전 FK | 정상 | 동일 프로젝트의 리비전·업로드를 묶는 복합 FK와 삭제 제한 존재 |
| 실제 서버 저장 후 전체 동일 복원 | 확인 불가 | 이번 검토는 정적 검토이며 실제 왕복 성공을 확인하지 않음 |

## 4. 담당별 확인·개선 항목

### R01. 자산 업로드의 외부 ID와 서버 ID 혼용 — 부분 호환 / 우선

- **확정된 위치:** [projectPersistence.js](../../src/features/portal/projects/projectPersistence.js)의 업로드 인자는 `checkpoint.serverProjectId ?? localId`다. [projectAssetTransport.js](../../src/features/portal/projects/projectAssetTransport.js)는 그 값을 `metadata.externalProjectId`로 전송한다.
- **재현 조건:** 로컬 ID가 A, 서버 UUID가 B인 프로젝트에서 최초 업로드는 externalProjectId=A, 서버 연결 후 재업로드는 externalProjectId=B가 된다.
- **DDL 근거:** `editor_project`는 서버 UUID와 외부 ID를 분리하고, `project_asset_upload.external_project_id` 주석은 최초 draft의 정확한 외부 ID 일치를 요구한다. 원본 DDL 1571행·1934행 부근.
- **영향:** BE가 외부 ID만 허용하면 재저장 자산의 소유 연결이 거부될 수 있다. 실제 거부 여부는 BE 구현 미확인으로 단정하지 않는다.
- **BE 확인 요청:** 업로드에서 두 종류의 ID를 모두 해석하는지, 최초 claim과 기존 프로젝트 업로드의 소유 검증이 어떻게 다른지 코드 근거를 회신한다.
- **개선 담당:** FE/BE 공동. 외부 ID를 일관되게 보존하거나 서버 ID용 명시적 필드를 합의한다. 문자열을 임의 UUID 변환하거나 다른 프로젝트 자산을 자동 연결하지 않는다.

### R02. 구성·파일·명세·리비전의 원자성 — 확인 불가 / 우선

- **확정된 구조:** `editor_project_revision.configuration_id`와 `asset_upload_id`에 FK가 있다. `asset_manifest_utf8`는 NULL을 허용한다. FE 조회 파서는 assetManifest 누락을 빈 배열로 처리한다.
- **영향:** 모델·대표 이미지 참조가 있는 layout에 명세가 누락되면 FE의 의존 파일 검증에서 복원이 중단된다. DB 원문만 보관하거나 최신 업로드를 임의 선택해서는 해결되지 않는다.
- **BE 확인 요청:** draft의 원문 저장·자산 claim/연결·명세 저장·리비전 증가가 같은 트랜잭션인지 확인한다. editor와 viewer GET이 각각 선택한 리비전의 동일한 구성·명세를 반환하는지 확인한다.
- **개선 담당:** BE/DB. 파일 기록 완료 후 DB 참조를 확정하고, 파일 삭제·정리 시 기존 리비전의 참조를 보호한다. 자산 없는 프로젝트의 NULL/빈 명세는 허용하되 참조가 있는 구성과 구분한다.
- **근거:** 원본 DDL 1627행·2253행 부근, [projectViewerApi.js](../../src/features/portal/projects/projectViewerApi.js), [projectAssetRestore.js](../../src/features/portal/projects/projectAssetRestore.js).

### R03. 서버에 저장되지 않는 뷰어·개인 설정 — 미호환 / 범위 결정

- **확정된 위치:** [ProjectViewerPage.jsx](../../src/features/portal/projects/ProjectViewerPage.jsx)의 `worldModelLayers`는 `useState({})`이며 ‘설비 화면 구성’ 조작이 그 상태만 수정한다.
- [operationsModel.js](../../src/features/portal/viewer/operationsModel.js)는 테마·2D/3D·이동을 localStorage에 저장한다. [useEditorPreferences.js](../../src/features/digitalTwin/editor/store/useEditorPreferences.js)의 그림자 및 에디터 즐겨찾기·최근 항목도 로컬이다.
- **영향:** 임시 상태는 화면 재진입 시, 로컬 설정은 새 브라우저에서 동일하게 복원되지 않는다. DB에 컬럼을 추가하는 것만으로 해결되지 않는다.
- **개선 담당:** FE/제품 범위 결정 후 BE 협의. 프로젝트 공용 기본값은 viewerPreset, 사용자별 선호는 별도 사용자 설정 계약, 일시 조작은 비저장으로 구분한다. BE에 모든 항목의 신규 컬럼 생성을 요구하는 사항은 아니다.

### R04. 원문 보존과 FE 재편집 후 동일성의 차이 — 부분 호환

- **정상 구간:** 최상위 `sourceLayout`과 `observationConfig` 확장 키를 보존한다. `null`, `false`, `0`, 빈 배열을 일괄 기본값으로 치환하면 안 된다.
- **공백:** [viewerPreset.js](../../src/features/digitalTwin/editor/model/viewerPreset.js)의 preset, [equipmentDetailModel.js](../../src/features/digitalTwin/editor/model/equipmentDetailModel.js)의 스캔 바인딩, 활성 방의 `currentRoomScene`은 알려진 필드로 재구성한다. 확장 키가 재저장 시 사라질 수 있다. 일부 수치·카메라·ROI도 정규화된다.
- **중복 표현:** serializer는 observationConfig와 최상위의 4개 관제 배열을 동일하게 만든다. 조회 파서는 최상위, 에디터 복원은 observationConfig를 우선하는 경로가 있다. 둘이 다르면 화면 간 불일치가 발생할 수 있다.
- **개선 담당:** FE는 확장 키 보존 범위와 버전 변환을 명시한다. BE는 원문을 보존하고 중복 표현 불일치 검증을 계약한다. 현재 UI가 생성한 정상값 전체에서 손실이 재현됐다는 의미는 아니다.
- **참고:** 과거 문서의 sitePaths 누락 설명은 현 코드의 sourceLayout 보존을 반영하지 못한다. 과거 진단을 현 버그로 그대로 재사용하지 않는다.

### R05. ROI·임계치·센서 보정과 실제 분석 적용 — 부분 호환, 직접 매핑은 미호환

| FE 표현 | DB 또는 분석 적용 시 필요한 변환 |
|---|---|
| 문자열 ROI ID, SPHERE/PLANE 등 공간 형상 | `roi.roi_id int8`, `roi_version.shape RECT/POLYGON`과 별도 식별·좌표 변환 |
| `gte`, `lte` | threshold의 `GE`, `LE` |
| `temperature.max`, `ultrasound.db` 등 | `THERMAL_MAX_C`, `US_LEVEL_DB` 등 명시 매핑 |
| `DANGER` | `MAJOR` 또는 `CRITICAL` 중 업무 정책 합의 필요 |
| FE 설비·센서·ROI 연결 | 실제 enclosure/slot/sensor/ROI와 좌표·설정 버전 연결 필요 |

- **확정된 흐름:** 새 백엔드 모드에서 [roiRepository.js](../../src/features/digitalTwin/editor/api/roiRepository.js)의 legacy ROI 서버 저장은 비활성화되고, [monitoringClient.js](../../src/features/digitalTwin/editor/api/monitoringClient.js)는 legacy 보정 저장 등을 차단한다.
- **판정:** layout에 남는 표시 설정은 저장 가능하지만, threshold·sensor_config·분석 원장 적용을 의미하지 않는다. 열화상 공간 ROI의 `thermal_roi_definition`도 별도 연결 계약이 필요하다.
- **개선 담당:** FE/BE 공동. 분석을 적용하는 명시 동작, ID·단위·좌표·버전 변환, 실제 적용 결과를 연결한다. FE UUID를 정수 ROI ID로 임의 치환하지 않는다.
- **기존 합의 유지:** 표시용 보정은 draft/GET 보존으로 처리하며 독립 H57 PUT/GET을 필수 요구사항으로 되살리지 않는다. 게이지는 `lever_analysis_*`에도 저장 구조가 있으므로 별도 gauge 테이블 부재를 오류로 판단하지 않는다.

### R06. 운영 화면 전체 범위와 사용자 모델 — 부분 호환 / 확인 요청

- **FE:** [operationsApi.js](../../src/features/portal/viewer/operationsApi.js)는 assets/people/tickets/reports/notifications 및 profile을 요구하고, `operations.version=1`의 전체 응답을 검사한다.
- **DB:** `project_operations_revision`은 공유 자산 관리 스냅샷·성공 응답 재현 구조다. `actor_id IS NULL` 제약이 있으며 주석상 개인 프로필·telemetry 저장용이 아니다. 요청 64KiB, 응답 8MiB 제한도 있다.
- **판정:** 전용 담당자·접수 테이블이 없다는 이유만으로 저장 불가라고 단정하지 않는다. 원문 스냅샷에 담을 수 있으나 BE 구현은 미확인이다. 사용자별 프로필·작성자 식별 요구는 현재 사용자 기능 보류 정책과 맞지 않는다.
- **BE 확인 요청:** 지원하는 운영 API·컬렉션, 초기 빈 배열/profile 응답, layout_revision과 운영 revision 분리, 충돌 및 clientRequestId 재전송 처리를 명시한다.
- **개선 담당:** FE/BE/제품 공동. 미지원 기능 범위를 표시하고, 사용자 기능 도입은 별도 합의한다. 이번 문서로 인증·사용자 DB 구현 범위를 확대하지 않는다.

### R07. 크기 제한과 대표 이미지·목록 동기화 — 부분 호환

- FE는 layout 및 전체 draft 요청을 1MiB로 제한한다. DB `display_configuration.source_utf8`도 1MiB다. BE의 포장 구조가 추가되면 실제 경계값을 함께 확인해야 한다.
- native ZIP은 FE 업로드·다운로드 512MiB, DB `zip_size_bytes`는 1GiB다. 다른 업로드 경로가 512MiB 초과를 허용하면 해당 자산은 현재 FE에서 복원 불가다.
- native 내부 project.json은 FE·DB 모두 64MiB 제한이다. 대표 이미지 분리 후에도 대규모 지형·설비·ROI JSON 자체는 draft 한도를 넘을 수 있다.
- [projectRepresentativeImages.js](../../src/features/portal/projects/projectRepresentativeImages.js)는 참조 문자열과 원본 이미지 해시를 복원한다. BE가 URL 필터 등으로 `asset-image://`나 `dataUrlHeader`를 제거하지 않는지 확인한다.
- 목록은 [projectListApi.js](../../src/features/portal/projects/projectListApi.js)의 thumbnailUrl을 사용한다. 상세 이미지 복원 성공이 목록 썸네일 제공을 보장하지 않는다. 변경한 layout.name/scope와 프로젝트 목록 컬럼의 동기화도 BE 확인이 필요하다.
- **개선 담당:** FE/BE 공동. 전체 요청·원문·ZIP 각각의 한도를 구분하고 제한 정책을 맞춘다. 한도 완화가 필요하면 파서·프록시·메모리·DB를 함께 검토한다.

### R08. 삭제·재전송 정책 — 확인 불가

- FE에는 `DELETE /projects/{id}`가 있으나 첨부 editor_project에는 논리 삭제 컬럼이 없다. 리비전·업로드 관계는 삭제 제한 FK이며 운영 리비전에는 UPDATE/DELETE 거부 트리거가 있다.
- 현재 구조만으로 논리 삭제 지원 또는 단순 물리 삭제 가능을 확정할 수 없다. 프로젝트 숨김·게시본 차단·파일 보존 정책과 실제 BE DELETE 처리 확인이 필요하다.
- H52의 clientRequestId는 DDL 주석상 추적용이다. FE10의 configuration_request_id 및 native_request_id용 별도 구조가 있다고 해서 현재 draft 요청도 자동으로 멱등성을 갖는다고 판단하지 않는다.
- FE는 생성 응답 유실 시 externalProjectId로 조회하고, draft 응답 유실 시 리비전·layout·명세를 대조한다. 서버의 재전송 처리와 충돌 정책은 [ZIP 저장 흐름](zip-import-persistence-integration.md)을 기준으로 회신한다.

## 5. API와 DB 대응 확인표

아래 DB 위치는 DDL과 FE 의미를 대조한 대응 관계다. 실제 BE SQL 매핑을 확인했다는 뜻은 아니며, BE는 해당 서비스·쿼리 위치를 회신해야 한다.

| API/FE 항목 | 대응 DB | 변환·확인 조건 |
|---|---|---|
| project.id | editor_project.project_id | 서버 UUID |
| externalProjectId | editor_project.external_project_id | 외부 문자열 1~256자, 서버 UUID와 구분 |
| name/scope | editor_project.name/scope 및 layout 원문 | 변경 후 목록과 구성의 동기화 |
| revision | current_revision / editor_project_revision.revision | 신규 DB NULL을 API 0으로 반환. 0을 양수 제약 컬럼에 저장하지 않음 |
| publishedRevision | editor_project.published_revision | 미게시 NULL, 선택한 게시 리비전 유지 |
| layout | display_configuration.source_utf8의 구성 원문 | 전체 원문 보존·포장 해제, version 18·hierarchy.nodes 반환 |
| assetManifest | editor_project_revision.asset_manifest_utf8 및 자산 연결 | 원문과 선택 리비전의 자산 일치 |
| native asset_id | project_asset_upload.asset_upload_id | DISPLAY_ASSET의 display_asset.asset_id와 종류 구분 |
| archive_sha256 | project_asset_upload.zip_sha256 | ZIP 전체 바이트의 SHA-256 |
| native manifest_sha256 | project_asset_upload.source_sha256 대응 확인 필요 | ZIP 내부 project.json 원문 바이트의 SHA-256 |
| serverSensorId | sensor.sensor_id | int8를 API 문자열로 반환하면 JS 정밀도 손실 방지 가능 |
| enclosureUid | fe_equipment_mapping과 enclosure 조회 결과 | FE 문자열 ID와 DB 정수 ID 간 명시 매핑 |
| operations.revision | project_operations_revision.revision | layout_revision과 다른 버전 축 |

주요 타입은 문자열에 text, 서버 식별자에 uuid, 센서·ROI에 int8, 시각에 timestamptz를 사용한다. FE 이름을 좁은 varchar로 잘라야 할 구조는 아니다. 다만 ID 길이, enum, 비어 있는 초안 값의 허용 범위는 API 검증과 맞춰야 한다. 실측 nullable 값은 0으로 대체하지 않으며, 원문에 있는 빈 문자열·NULL·누락은 구분한다.

## 6. DB 관계·중복·스키마 자료의 공백

| 항목 | 판정 및 조치 |
|---|---|
| 프로젝트·리비전·업로드 FK | 정상: 같은 프로젝트 범위의 연결 보호. 애플리케이션 원자성까지 FK만으로 보장되지는 않음 |
| 활성 센서·활성 설정 부분 UNIQUE | 정상: 슬롯당 활성 항목의 중복 방지에 적합 |
| 선언된 public 참조 컬럼 | 첨부 파일 내 참조 대상 테이블에서 없는 참조 컬럼은 발견하지 못함 |
| ingest.media_receipt | 분석 결과 FK 3곳에서 참조하지만 테이블 정의가 첨부에 없음. 실제 DB 부재가 아니라 추출 범위 확인 대상 |
| 트리거 함수 | set_updated_at(), reject_project_operations_change() 호출은 있으나 정의가 없음. 함수·타 스키마 등을 포함한 자료가 있어야 전체 검증 가능 |
| roi.current_version | 실제 roi_version 행을 가리키는 FK가 없음. 양쪽 버전 양수 제약도 보완 후보 |
| threshold.scope_id | 여러 종류를 가리켜 단일 FK가 없음. BE의 실제 대상·소속 검증 필요 |
| audit_log/device_state_event | PK 없음. 개별 식별·중복 방지 요구 및 시계열 정책 확인 후 보완 여부 결정 |
| 추가 인덱스 | 실제 조회 SQL·실행계획·데이터량 없이 일괄 추가하거나 기존 인덱스 삭제하지 않음 |
| 원문 + JSONB | 원문 보존·해시와 검색 목적이 달라 불필요한 중복으로 보지 않음 |
| display_asset / project_asset_upload | 표시 자산과 편집 원본의 역할이 달라 통합·삭제 근거 없음 |
| 표시용 보정 / 실제 센서 보정 | 목적·적용 효과가 달라 하나로 합치지 않음 |
| 문서의 dt_* 테이블 | 제안용 이름. 현 FE는 직접 SQL을 실행하지 않음. BE의 존재하지 않는 테이블·컬럼 참조는 BE 소스 미확보로 확인 불가 |

첨부 파일만으로 전체 DB 재생성·백업 복원 가능을 보장하지 않는다. 실제 DB 객체가 없다고 추정해 테이블을 새로 만드는 것도 금지한다. DDL의 “immutable” 설명은 정책 근거이며, 모든 테이블에서 수정 방지 권한·트리거가 확인됐다는 뜻은 아니다.

## 7. SQL 보완 후보 — 미실행

주요 FE 누락·API 매핑 문제는 아래 SQL만으로 해결되지 않는다. 기존 데이터·BE 쓰기 순서·운영 잠금을 확인한 후 DB 담당자가 별도로 결정한다. 자동 마이그레이션 파일이나 실행 스크립트로 추가하지 않았다.

### 7.1 양수 버전·해시 형식

```sql
-- 검토용 제안. 이번 작업에서 실행하지 않음.
ALTER TABLE public.roi
  ADD CONSTRAINT roi_current_version_positive_ck
  CHECK (current_version > 0) NOT VALID;

ALTER TABLE public.roi_version
  ADD CONSTRAINT roi_version_positive_ck
  CHECK (version > 0) NOT VALID;

ALTER TABLE public.project_asset_upload
  ADD CONSTRAINT project_asset_native_request_sha256_ck
  CHECK (
    native_request_sha256 IS NULL
    OR native_request_sha256 ~ '^[0-9a-f]{64}$'
  ) NOT VALID;
```

`NOT VALID`도 추가 후 신규·변경 데이터에는 적용된다. 기존 행을 사전 확인하고 별도 VALIDATE를 계획해야 한다. 이 제안은 해시와 실제 원문 바이트의 일치까지 보장하지 않는다.

### 7.2 현재 ROI 버전 FK — 트랜잭션 확인 후 선택

```sql
-- roi와 최초 roi_version을 같은 트랜잭션에서 생성하는지 먼저 확인한다.
ALTER TABLE public.roi
  ADD CONSTRAINT roi_current_version_fk
  FOREIGN KEY (roi_id, current_version)
  REFERENCES public.roi_version (roi_id, version)
  DEFERRABLE INITIALLY DEFERRED
  NOT VALID;
```

양방향 참조가 생기므로 생성·좌표 갱신·삭제 순서를 확인해야 한다. 현재 BE가 별도 트랜잭션으로 최초 버전을 생성한다면 먼저 처리 흐름을 조정해야 하며, 이 SQL만 단독 적용하면 안 된다.

## 8. 담당자 회신 및 후속 인수 기준

같은 전체 시험을 반복하기보다 미확인 구간에 대한 기존 증거를 우선 회신한다. 다음은 **앞으로 확인할 기준**이며 이번 작업에서 수행한 시험 결과가 아니다.

| 확인 항목 | 필요한 회신·증거 | 담당 |
|---|---|---|
| 최초 저장/기존 프로젝트 재저장 | externalProjectId 처리 규칙, 자산 claim SQL, 리비전별 assetManifest | BE/FE |
| 구성 원문·명세 원자 저장 | draft 서비스·트랜잭션 경계·GET 변환 코드 위치 | BE |
| 동일 리비전 복원 | editor/viewer 요청·응답, 해당 구성·자산 레코드와 실제 파일 해시 | BE/DB |
| 원문 확장값 보존 | 미지 키, null/false/0/빈 배열, importedRois, 이미지 참조 보존 여부 | BE/FE |
| FE 재편집 후 보존 | 허용된 정규화와 손실을 구분한 비교, 삭제한 항목이 되살아나지 않음 | FE |
| 프로젝트 목록 | 이름·범위 변경 반영, thumbnailUrl 생성·접근 정책 | BE |
| 운영 범위 | 지원 컬렉션·프로필 정책·초기 응답·revision 충돌·요청 크기 제한 | BE |
| 실제 분석 적용 | FE ID ↔ 서버 ID, 좌표·단위·심각도·설정 버전의 매핑표 | BE/FE |
| 스키마 완결성 | ingest 스키마, 참조 함수, 필요한 권한·트리거 및 실제 처리 근거 | DB |
| 삭제·재전송 | 논리/물리 삭제 정책, 게시본 접근 차단, 파일 보존, H52/FE10 멱등성 구분 | BE/DB |

실제 새 브라우저 검증이 필요할 때는 이미 전달한 `test.digital-twin (5).zip`의 저장 리비전과 게시 리비전을 고정해 모델·MTL·텍스처·대표 이미지·정합·가상카메라·ROI를 확인한다. IndexedDB가 비어 있는 환경에서 파일 복원을 확인하고, 다시 저장한 원문도 비교한다. 전체 byte 동일성 대신 명시된 시간·정규화 필드를 제외한 값 동일성과 원본 파일 해시를 구분해 평가한다.

회신에는 각 R번호별로 **확인 결과 / 근거 코드·쿼리 / 현재 지원 범위 / 필요한 FE 변경 / 필요한 BE·DB 변경 / 적용 버전 / 남은 확인**을 포함한다. 원문 보존 완료를 분석 활성화 완료로, 정적 검사 통과를 운영 복원 완료로 보고하지 않는다.

관련 계약: [ZIP 저장·재시도](zip-import-persistence-integration.md), [저장·게시·삭제](project-save-publish-delete-handoff.md), [원본 자산](backend-viewer-asset-handoff.md), [운영 API](../api/project-operations-api.md), [API 대응 현황](backend-api-coverage.md).
