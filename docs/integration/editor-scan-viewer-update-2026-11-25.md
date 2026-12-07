# 스캔·캐비넷·테스트 뷰어 변경 및 연동 안내

기준일: **2026-11-25**. 이번 배포의 기능, 사용 방법, 기존 프로젝트 호환 규칙과 백엔드 확인 항목을 정리한다. 기존 저장·게시·삭제 API 경로는 유지한다. 실제 서버의 새 필드 보존·파일 전달·실시간 통신은 프론트 검증과 별도로 확인한다.

연동 문서 재검토: **2026-11-30**. [통합 전달서 15절](project-save-publish-delete-handoff.md), [파일 API](../api/project-asset-api.md), [프로젝트 번들](../viewer/project-bundle-and-scan-runtime.md)에 필수 보존 규칙과 현재 native 복원 절차를 반영했다. 파일명의 11월 25일은 기능 변경 기준일이며 최종 배포 기록은 11월 30일 개발일지를 따른다.

## 한줄 요약

내부 공간별 스캔 등록과 모델·텍스처 묶음 처리를 개선하고, 스캔 화면 보정·카메라 샘플 목록·테스트 뷰어 진입을 추가했다.

## 추가된 기능

| 위치 | 기능 | 사용 방법 |
|---|---|---|
| 2단계 캐비넷 설정 | 문 배치와 독립적인 내부 칸막이 | 내부 공간을 문 배치에 맞추거나 좌우·상하·공유 공간으로 지정한다. |
| 2단계 앞면·뒷면 문 | 뷰어 문 제어 | 문이 복수일 때 개별 또는 면 전체 제어를 선택한다. 앞·뒷면은 독립적이다. |
| 3단계 스캔 파일·정합 | 공간별 등록과 파일 묶음 | 공간마다 OBJ/PLY 모델과 MTL·이미지를 함께 선택한다. 모델이 여러 개면 사용할 모델을 고른다. |
| 3단계 스캔 화면 보정 | 밝기·어두운 부분·대비·채도 | 선택된 스캔만 조정한다. 원본 파일과 정합 위치는 그대로 유지된다. |
| 비전 카메라 이미지 설정 | 샘플 목록 | 샘플을 선택하고 불러온다. 카메라마다 다른 이미지를 저장할 수 있다. |
| 프로젝트 더보기·뷰어 | 테스트 뷰어 | 로컬 개발에서는 일반 뷰어에도 시뮬레이션이 표시된다. 여러 설비가 있는 화면에서는 먼저 테스트 설비를 고른다. |

## 수정된 기능

- 문 한 짝 뒤에 내부 공간이 두 개면 스캔 등록 항목도 두 개다. 양문 뒤의 공유 공간은 한 항목이다. 좌우 문은 경첩을 따로 지정하지 않았을 때 양옆으로 열린다.
- OBJ/PLY만 등록하거나 보조 파일을 나중에 추가할 수 있다. PLY와 이미지 한 개를 함께 등록하면 헤더의 이미지 이름이 달라도 자동 적용한다. 여러 이미지가 있고 참조를 결정할 수 없을 때만 선택이 필요하다.
- face UV가 있는 PLY를 점군으로 잘못 분류하던 문제를 수정했다. WebGL 생성·컨텍스트 손실·렌더 오류를 처리하고, 복구할 때 스캔을 숨긴 상태로 다시 시작한다. 파일과 설정은 유지한다.
- 관측 판정 설정의 과도한 강조를 줄이고 삭제는 다른 패널과 같은 텍스트 버튼으로 표시한다.
- 통합 저장 함수로 변경된 뒤 남아 있던 테스트 대기 조건과 반투명 재질의 깊이 쓰기 기대값을 현재 동작에 맞게 정리했다. 저장 실패 시 로컬 보존·중복 저장 방지·취소 후 늦은 응답 무시를 계속 검증한다.

## 백엔드가 보존할 구성

프론트의 기존 전체 `layout` 저장 방식을 유지하고 아래 값을 허용 목록에서 제거하지 않는다. 최상위 구성과 `observationConfig`에 중복된 관제 데이터도 동일하게 보존한다. `null`, `false`, `0`은 누락값으로 취급하지 않는다.

| 경로 / 객체 | 형식·기본값 | 보존 및 호환 규칙 |
|---|---|---|
| 설비 `enclosure.interiorPartition`, `enclosure.rear.interiorPartition` | `null` 또는 `{layout,count}` | `SIDE_BY_SIDE`, `STACKED`는 2~5칸, `SHARED`는 1칸. 누락/null은 기존 문 배치·비율 기준을 유지한다. |
| 설비 `enclosure.doorControlMode`, `enclosure.rear.doorControlMode` | `INDIVIDUAL` / `GROUPED` | 누락·알 수 없는 값은 `INDIVIDUAL`. 실제 문별 상태·각도·경첩은 별도 유지한다. |
| `equipmentAssetBindings[].scanSlot` | `{kind:"INTERIOR",side:"FRONT",index:0}` | `side`는 FRONT/REAR. 공간 번호는 아래→위, 같은 행은 왼쪽→오른쪽. INTERIOR는 0~24. kind 누락/DOOR는 기존 문 슬롯 0~4 규칙이다. |
| `equipmentAssetBindings[].scanAppearance` | `{brightness:1,shadowLift:0,contrast:1,saturation:1}` | brightness 0.25~3, shadowLift 0~1, contrast/saturation 0~2. 기존 저장본 누락 시 기본값. 바인딩 JSON에 포함한다. |
| 바인딩 `assetId`, `sourceKey`, `relatedSourceKey`, `textureSourceKey` | 기존 자산·파일 참조 | 관련 파일 추가·교체 시 새 assetId를 사용한다. binding.id·공간·정합은 유지한다. textureSourceKey의 명시적 null은 이미지 미사용이다. |
| 센서 `projectionSample` | `{enabled,url,width,height,loadedAt}` | 카메라별 선택과 실제 이미지 크기를 보존한다. 샘플 활성 상태는 실제 실시간 영상으로 표시하지 않는다. |
| `scanSlotMount`, `model.scanAssets[].scanSlot`, `slotFrame` | 공간 종류·식별자·좌표 | kind를 문 번호로 바꾸지 않는다. 서버 공간 계산에는 전달된 slotFrame과 alignment를 사용한다. |

바인딩 예시(기존 바인딩의 다른 필드는 생략):

```json
{
  "id": "scan-binding-1",
  "equipmentId": "cabinet-1",
  "assetId": "scan-asset-revision-2",
  "sourceKey": "scan.ply",
  "textureSourceKey": "texture.png",
  "scanSlot": { "kind": "INTERIOR", "side": "FRONT", "index": 0 },
  "scanAppearance": { "brightness": 1.5, "shadowLift": 0.2, "contrast": 1, "saturation": 1 }
}
```

별도 문 열기 API나 밝기 API를 추가하지 않는다. 뷰어의 문 열기·닫기는 실행 중 표시 상태다. 화면 보정은 렌더 시 적용하며 수정된 OBJ/PLY나 새 텍스처를 서버에 생성하지 않는다. DB 제안 구조에서는 `dt_object_visual.binding_json`에 보정을 포함한다.

## 모델·재질·텍스처 전달

1. 모델과 보조 파일을 동일 자산 묶음의 `files[]`에 저장한다. 모든 파일의 이름·상대경로·바이트와 `primaryFilePath`/`primaryFileName`을 유지한다.
2. OBJ는 `mtllib` 및 MTL 이미지 참조, PLY는 `comment TextureFile`을 우선한다. 단일 이미지 자동 연결과 수동 선택 결과는 `textureSourceKey`로 복원한다.
3. MTL·이미지 추가만으로도 자산 묶음이 변경되므로 새 assetId의 전체 파일을 업로드한다. 주 모델만 저장하면 다른 브라우저에서 색상이 사라질 수 있다.
4. JSON 저장 → 검증/게시 → 뷰어 조회 시 동일 바인딩과 자산 manifest를 반환한다. 파일 다운로드는 기존 자산 API 계약을 따른다.
5. UV가 없는 메시나 점군에는 이미지 텍스처를 적용하지 않는다. 파일 자체는 보존한다. PLY의 다중 TextureFile은 현재 첫 이미지만 표시하며 안내한다. 누락 파일은 경고와 기본 재질로 처리한다.

세부 형식: [설비 좌표·공간·스캔 계약](../monitoring/equipment-coordinate-frame.md), [저장·게시·삭제 통합 계약](project-save-publish-delete-handoff.md), [파일 API](../api/project-asset-api.md), [프로젝트 번들](../viewer/project-bundle-and-scan-runtime.md).

## 비전 샘플 파일 운영

- 저장소 `public/samples/` 바로 아래에 `sample_1.jpg`, `sample_1_A.jpg`, `sample_1_B.jpg`, `sample_10.webp`처럼 추가한다. 확장자는 JPG/JPEG/PNG/WebP, 번호는 숫자이며 선택적으로 `_영문·숫자구분자`를 붙일 수 있다. 숫자 순으로 목록을 구성한다.
- 2026-12-07 샘플은 sample_1_A.jpg부터 sample_4_B.jpg까지 A/B 각 4쌍이다. 기존 sample_1.jpg·sample_2.jpg·sample_3.jpg와 cabinet-vision.jpg처럼 삭제된 URL을 사용한 저장본은 목록에서 현재 샘플을 다시 선택한다.
- 개발 서버는 `/samples/vision-samples.json` 요청마다 파일 목록을 읽는다. 파일 추가 후 `목록 새로고침`을 사용한다.
- 운영에서는 빌드 시 manifest가 생성되므로 파일 추가 후 커밋·재빌드·재배포가 필요하다. 운영 서버가 사용자 PC의 public 폴더를 실시간으로 읽는 구조는 아니다.
- 카메라별 projectionSample과 기존 투영 보정은 독립적으로 유지한다. 이미지 오류 시 이전 샘플을 유지하고, 카메라 전환 시 진행 중 요청을 취소한다.

## 테스트 뷰어 진입

| 환경 | 진입과 표시 조건 |
|---|---|
| `npm run dev` | 일반 `/viewer?project=...`에서도 활성화된다. `developer=0`은 명시적 비활성화다. |
| 프로젝트 목록 | 사용 가능한 세션에서 `더보기 → 테스트 뷰어`로 진입하면 `developer=1`을 전달한다. |
| 운영 빌드·Vercel | 기존 데모 세션과 `developer=1`이 모두 있어야 표시된다. localhost에서 운영 빌드를 띄운 것만으로 활성화되지는 않는다. |
| 복수 설비·부지 개요 | `관제 시뮬레이션 · 설비 선택`에서 설비를 선택하면 상세 화면의 데이터 주입 패널로 이동한다. |

운영/뷰어 화면 이동에서도 developer 값을 유지한다. 시뮬레이션은 클라이언트의 표시 검토 기능이며 실제 센서 존재·서버 저장·WSS 수신을 증명하지 않는다.

## 검증 및 개발일지

- 프로덕션 빌드: 417개 모듈, 성공. 대형 번들 경고는 남아 있다.
- 전체 테스트 353개 통과, 전체 린트 통과. 문서 30개 목록·UTF-8·로컬 링크 검사와 필드 3,763개/DB 제안 테이블 24개의 직렬화 감사를 통과했다. 실제 DB 실행과 서버 왕복은 포함하지 않는다.
- 이번 기능 작업에서 로컬 브라우저로 실제 PLY 메시 로딩, 단일 PNG 자동 연결, 보조 파일 추가·교체, 카메라별 샘플 선택·복원, 스캔별 밝기 변경과 WebGL 오류 처리를 확인했다.
- 브라우저 GPU 픽셀 검사로 밝기·어두운 부분·대비·채도·초기화와 재질 복제 시 보정 유지, 보정 변경 시 모델 재파싱 없는 동작을 확인했다.
- 실제 App에서 로컬 일반 뷰어·설비 선택·테스트 데이터 주입을 확인했다. 운영 빌드는 비로그인 진입 제한과 데모 세션 조건을 확인했다.
- 커밋 SHA와 Vercel READY 상태·운영 응답은 노션 `개발 일지 / 2026-11-30`에 기록한다. 이 문서는 배포 완료 자체를 증명하는 자료가 아니다.

## 백엔드 인수 확인

- [ ] 문 한 짝/상하 두 공간, 양문/공유 공간의 JSON 저장·재조회 결과가 원본과 같다.
- [ ] 앞뒤 개별·일괄 문 제어, INTERIOR/기존 DOOR 슬롯을 구분해 보존한다.
- [ ] scanAppearance의 기본값·비기본값·0을 저장하고 새 브라우저의 뷰어에서도 같은 모습으로 복원한다.
- [ ] OBJ 단독, PLY 단독, OBJ+복수 MTL/이미지, PLY+단일 이미지, 나중에 보조 파일을 추가한 자산을 업로드·다운로드한다.
- [ ] 주 파일뿐 아니라 모든 파일의 상대경로와 참조, 명시적인 이미지 미사용 null이 왕복 보존된다.
- [ ] projectionSample의 카메라별 이미지·크기와 실제 센서 바인딩이 서로 덮어쓰이지 않는다.
- [ ] 게시된 revision의 자산과 JSON을 동일하게 반환하고 파일 CORS·인증·만료 정책을 확인한다.

위 항목은 서버 연동 인수 조건이다. 로컬 테스트, 빌드, Vercel 정적 배포 확인만으로 체크하지 않는다.

관련 사전: [설비 필드](../viewer/fields/viewer-json-equipment-fields.md), [관제 필드](../viewer/fields/viewer-json-monitoring-fields.md), [필드 색인](../viewer/data/viewer-json-field-index.json), [관제 공통 계약](../monitoring/frontend-monitoring-contract.md).
