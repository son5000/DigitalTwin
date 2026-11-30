# 프로젝트 ZIP·서버 저장 및 복수 스캔 계약

## 복원 범위

검토일: **2026-11-30**. 아래 서버 경로는 현재 `/api/v1` 연동 기준이다. 과거 단일 ZIP PUT과 현재 자산 업로드→초안 저장 흐름을 혼용하지 않는다.

에디터의 `serializeLayout()` 결과 전체를 `project.json`에 보관한다. 여기에는 설비·서랍 치수, 문별 스캔 정합, 센서·ROI, 이미지 보정, 가상 카메라, 시작 시점, 표시 설정이 포함된다. ZIP의 `files/`에는 업로드한 설비 원본 묶음(OBJ/MTL/이미지 또는 PLY), 등록한 텍스처, 커스텀 자산, 인라인 대표 이미지가 들어간다. ZIP은 파일별 크기·CRC를 검사한 뒤 새 프로젝트로 등록한다. 가져올 때 프로젝트·자산 ID를 새로 발급하고 내부 참조 및 센서 보정 서명을 갱신한다.

ZIP에 담기지 않는 것은 앱 빌드의 기본 제공 리소스, 외부 HTTP URL의 실제 내용, 실시간 측정값과 백엔드의 센서·사용자 계정이다. 따라서 동일한 앱 빌드와 외부 데이터 공급원이 있어야 실제 관측까지 재현된다. 업로드 원본이 브라우저 저장소에서 사라졌다면 내보내기를 실패시켜 불완전한 ZIP을 만들지 않는다.

## 서버 API

### 백엔드 없이 시연하기

1. 에디터에서 관측영역을 저장한다. ROI 위치·크기·측정 항목·임계치와 기준 사진 참조는 로컬 구성에 보관한다. 지원하지 않는 ROI API 또는 통신 실패 때문에 로컬 저장을 취소하지 않는다.
2. **ZIP 내보내기**는 서버 ROI 조회를 기다리지 않고 현재 에디터의 관측영역과 로컬 파일을 포함한다. 이전 v2 ZIP에 ROI가 별도 `rois`에만 있어도 가져올 때 `observationPoints`로 복원한다.
3. 배포된 프론트의 프로젝트 목록에서 **설치 구성 가져오기**로 ZIP을 등록한다. 가져온 프로젝트는 원본의 서버 식별자·버전을 승계하지 않는다. 프로젝트 API가 설정되어 있으면 공용 저장 흐름으로 자산 업로드·서버 생성·초안 저장을 자동 시도하며, 실패해도 로컬 구성으로 뷰어를 열 수 있다. 가져오기만으로 게시하지 않는다.
4. 서버 프로젝트도 이 브라우저에 저장본이 있으면 서버 조회 실패 시 로컬 뷰어로 연다. 서버에 아직 반영하지 않은 편집본은 로컬 구성을 우선한다.

관측영역·경고 확인과 뷰어 운영 설정은 localStorage에, 원본 모델·기준 사진은 IndexedDB에 남는다. 센서 보정값은 통신 실패 시 로컬 프로젝트 구성으로 보관되며 프로젝트 저장·ZIP 내보내기에 포함된다. 로컬 ROI 변경은 서버의 오래된 목록으로 덮어쓰지 않는다. 자동 서버 재동기화는 수행하지 않는다.

로컬 저장본은 해당 브라우저와 사이트 주소에 속한다. 서버에 저장되지 않은 localhost 프로젝트를 다른 주소나 PC에서 시연하려면 그 주소에서도 ZIP을 가져온다. 서버 저장에 성공한 프로젝트는 서버 카드의 editor/viewer 조회와 자산 복원으로 접근한다. 로컬 가져오기 성공과 서버 저장 성공은 별도 상태다. 실시간 센서 측정·영상·음원 수신에는 여전히 백엔드 연결이 필요하다.

### 현재 프로젝트 API 흐름

`POST /api/v1/project-assets`에 `digital-twin-assets` v2 자산 ZIP을 multipart `file`로 전송한다. 반환된 `NATIVE_BUNDLE` 참조를 전체 layout과 함께 `PUT /api/v1/projects/{id}/draft`에 전달한다. 신규 프로젝트는 자산 업로드 후 `POST /projects`로 서버 UUID를 발급받는다. 명시적 READY 저장만 validate/publish를 이어간다. 전체 프로젝트 ZIP인 `digital-twin-project`와 서버 자산 ZIP을 동일한 요청 본문으로 취급하지 않는다.

다른 PC에서는 `GET /projects/{id}?mode=editor|viewer`의 전체 layout과 assetManifest를 읽고 `GET /project-assets/{asset_id}/file`에서 자산 ZIP을 내려받는다. 프론트가 archive/project.json SHA-256과 파일·의존성을 검사한 뒤 IndexedDB에 자산을 복원한다. 서버는 native 구성의 `sourceType: UPLOAD`, `assetId`, `sourceKey`, `relatedSourceKey`, `textureSourceKey`를 임의 URL이나 `SERVER_KEY`로 재작성하지 않는다. 모든 원본 파일·상대경로와 같은 revision의 manifest를 함께 보존해야 한다. 기존 DISPLAY_ASSET의 glTF/GLB 조회는 별도 호환 경로다.

과거 `PUT /projects/{projectId}/bundle`은 이전 monitoring 연동에서 사용하던 계약이다. 현재 `/api/v1` 설정에서는 호출하지 않으므로 백엔드에 해당 경로를 새로 구현하도록 요구하지 않는다. BE v1.0의 native 경로 반영 보고와 실제 브라우저 저장·재접속 성공은 구분한다. 실패·재시도·CORS는 [ZIP 적용 결과](../integration/zip-import-persistence-integration.md), 요청·응답·인수 조건은 [통합 계약](../integration/project-save-publish-delete-handoff.md)을 따른다.

## 복수 스캔 운영

한 설비의 내부 공간 또는 기존 문 슬롯에 연결된 스캔은 선택한 설비에서만, Worker로 한 파일씩 파싱한다. 첫 파일부터 화면에 붙이고 나머지는 순차 추가하며, 숨긴 탭은 렌더링을 쉬고 복수 스캔이 보이는 동안 최대 약 30fps·최대 1.5 배 픽셀 비율로 렌더링한다. ZIP 가져오기는 STORE 파일의 CRC만 청크로 검사하고 원본 ZIP의 Blob 슬라이스를 사용한다.

신규 내부 공간은 `scanSlot.kind=INTERIOR`이며 문 개수와 독립적이다. 모델과 MTL·이미지는 동일 자산에 저장하고 보조 파일 변경 시 새 assetId를 사용한다. 스캔별 `scanAppearance`는 JSON에 보존하고 뷰어 렌더 시 적용하며 원본 파일을 변환하지 않는다. 기본 제공 비전 샘플은 앱 빌드에 포함되고 파일 바이트가 프로젝트 ZIP에 중복 저장되지는 않는다. 세부 호환 규칙은 [최근 변경 안내](../integration/editor-scan-viewer-update-2026-11-25.md)를 따른다.

스캔 개수보다 **파일별 삼각형·점 개수, 텍스처 해상도, GPU 메모리**가 실제 한계를 결정한다. 임의의 대용량 N개 파일을 모든 PC에서 보장할 수는 없다. 납품 시 대표 설비의 최대 구성으로 브라우저 메모리·프레임률을 측정하고, 필요한 경우 스캔 제작 단계에서 메시·텍스처 용량을 줄인 전시용 사본을 준비한다. 원본 파일은 ZIP에 그대로 보관한다.
