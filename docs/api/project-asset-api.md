# 프로젝트 파일 자산 API

기존 백엔드 계약: `POST /api/v1/display-assets`(multipart `file`), `GET /api/v1/display-assets/{asset_id}`, `GET /api/v1/display-assets/{asset_id}/files/{member_id}`. 원본 ZIP 저장을 위한 신규 요청 계약과 구현 범위는 [백엔드 전달 문서](../integration/backend-viewer-asset-handoff.md)를 참조한다.

## 현재 프론트 상태

2026-11-20: BE v1.0 전달서에서 native 경로 운영 반영을 보고했다. 아래 신규 제안은 최초 요청 당시 표현이며 최신 가져오기·명시적 서버 저장·재시도·CORS 확인은 [ZIP 적용 결과](../integration/zip-import-persistence-integration.md)를 따른다. 실제 운영 ZIP 왕복은 별도 검증 대상이다.

[projectAssetApi.js](../../src/features/portal/projects/projectAssetApi.js)는 자산이 없으면 `assetManifest: []`를 보낸다. 신규 자산이 있거나 기존 자산의 동일성을 확인하지 못하면 원본을 `digital-twin-assets` v2 ZIP으로 묶어 `POST /api/v1/project-assets`에 전송한다. 2026-12-18부터 같은 프로젝트·기준 버전에서 검증한 단일 `NATIVE_BUNDLE`이 그대로면 재압축·업로드를 생략하고 [기존 자산 참조로 구성 저장](project-configuration-api.md#기존-자산-참조와-부분-저장)을 수행한다. 요청 실패 시 원인을 표시하고 현재 탭에 작업 내용을 유지한다.

`NATIVE_BUNDLE`은 `/project-assets/{asset_id}/file`에서 ZIP을 내려받아 archive/project.json SHA-256, ZIP 목록, 자산 의존성을 검증하고 설비·텍스처·커스텀 정의를 복원한다. 기존 표시 자산은 `/display-assets` 명세·파일을 조회하고 크기·해시 검증 후 연결된 설비의 glTF/GLB를 로드한다. 목업의 누락된 layout이나 모델-설비 연결을 임의 생성하지 않는다.

## 백엔드 작업

1. 전달 문서의 원본 ZIP 업로드·다운로드 API를 연결·검증한다. OBJ/PLY를 glTF로 변환하지 않고 편집 원본을 보존한다.
2. 저장과 조회에서 `NATIVE_BUNDLE` 참조와 두 SHA-256 필드를 유지한다. 미게시 프로젝트도 읽기 권한이 있으면 최신 `revision`이 참조하는 파일을 내려받을 수 있어야 한다.
3. 실제 에디터의 전체 layout과 정확한 설비-자산 연결을 반환한다. 기존 glTF 표시 자산도 연결 설정이 있어야 렌더링할 수 있다.
4. 대표 이미지 data URL이 구성 JSON 제한을 넘으면 별도 자산으로 저장하고 참조 URL을 사용해야 한다. 프론트는 지금 큰 구성의 서버 저장을 차단한다.

기존 `PUT/GET /projects/{id}/assets`, `assetUploadId`, `digital-twin-assets` 서버 계약은 프론트 제안이었으며 전달된 백엔드 문서에는 없다. 로컬 프로젝트 ZIP 내보내기/가져오기는 별도 기능으로 유지한다.

## 2026-11-30 보완: 스캔 파일 묶음과 새 바인딩 필드

- 한 공간의 OBJ/PLY와 모든 MTL·PNG/JPG/JPEG/WebP를 동일 자산의 `files[]`로 보존한다. 파일별 이름·상대경로·바이트 및 `primaryFilePath`/`primaryFileName`을 유지한다. 주 모델만 저장하면 텍스처 복원이 실패한다.
- 보조 파일 추가·교체도 새 `assetId`의 자산 변경이다. 기존 `binding.id`, `equipmentId`, `scanSlot`, 정합값을 유지한 채 새 묶음을 업로드하고 해당 revision의 manifest를 함께 저장한다.
- `sourceKey`, `relatedSourceKey`, `textureSourceKey`를 그대로 보존한다. PLY와 단일 이미지의 이름이 달라도 프론트가 선택한 실제 이미지 경로를 사용한다. 명시적 `textureSourceKey: null`은 이미지 미사용이므로 자동 선택값으로 덮어쓰지 않는다.
- `scanSlot.kind=INTERIOR`는 문 번호가 아닌 내부 공간이다. 기존 kind 누락/DOOR를 자동 변환하지 않는다. `scanAppearance`의 밝기·어두운 부분·대비·채도는 바인딩 JSON으로 저장하며 원본 모델·이미지를 수정할 필요가 없다.
- `NATIVE_BUNDLE`은 해시 검증 후 프론트 저장소에 원본 자산을 복원한다. 이 흐름에서 서버가 바인딩을 `SERVER_KEY`나 임의 URL로 재작성하지 않는다. 기존 `DISPLAY_ASSET` 경로는 별도 유지한다.
- UV 없는 모델/점군의 이미지는 보관하되 표시하지 않을 수 있다. 복수 TextureFile PLY는 현재 첫 이미지만 표시한다. 표시 한계 때문에 나머지 원본 파일을 삭제하지 않는다.

필드 범위·기본값·호환 조건 및 인수 항목은 [스캔·캐비넷 변경 안내](../integration/editor-scan-viewer-update-2026-11-25.md)와 [좌표·스캔 계약](../monitoring/equipment-coordinate-frame.md)을 따른다. 이번 변경으로 새 업로드 API가 추가된 것은 아니다.
