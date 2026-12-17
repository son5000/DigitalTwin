# 센서 연결·영상 자산·가상 카메라와 ROI 연동 안내

작성일 **2026-12-17** · 대상 DigitalTwin 프로젝트 저장·관제·영상 분석 담당자

## 1. 서버에서 먼저 확인할 사항

기존 프로젝트 저장과 조회 경로를 유지한다. **기능별 센서 연결을 보존하고 저장본에서 삭제된 관계가 다음 조회에서 다시 생기지 않도록** 확인한다. 전체 JSON과 원본 묶음을 그대로 보관한다면 이번 변경만으로 새 API나 DB 컬럼을 추가할 필요는 없다. DTO가 허용 필드만 복사하거나 관계를 별도 테이블에 분리하는 경우 아래 항목을 대조한다.

| 처리 | 기존 경로 | 확인 기준 |
|---|---|---|
| 구성 저장 | `PUT /api/v1/projects/{id}/draft` | 동일 revision에 속한 구성과 자산 참조를 함께 반영한다. 센서 미연결과 빈 배열도 유효하다. |
| 에디터·뷰어 재조회 | `GET /api/v1/projects/{id}?mode=editor` | 최신 저장본의 센서·시점·ROI·데이터 연결을 반환한다. 이전 배열과 합쳐 삭제된 항목을 되살리지 않는다. |
| 원본 파일 | `POST /api/v1/project-assets`, `GET /api/v1/project-assets/{assetId}/file` | 기존 `NATIVE_BUNDLE`, `asset_id`, `archive_sha256`, `manifest_sha256` 계약을 유지한다. |
| 장치 확인·영상 | `GET /api/fe/v1/sensors/by-serial`, `GET /api/fe/v1/sensors/{sensorId}/frame?kind=VISION` 또는 `THERMAL` | 기능에 해당하는 서버 ID로 조회한다. 정적 이미지는 장비 측정값으로 집계하지 않는다. |

## 2. 기능별 연결과 이미지

- 한 배치의 키는 `layout.sensorBindings[].id`다. `capabilityConnections`가 없거나 null이면 기존 공통 연결을 읽는다. 객체가 있으면 `ULTRASONIC`, `THERMAL`, `VISION`별 `serialNumber`, `serverSensorId`, `serverKey`, `dataSource`를 사용한다. 루트에는 첫 기능의 호환값이 남는다. 미연결 기능에 다른 기능의 ID를 대입하지 않는다. 보정 데이터에도 기능별 연결이 포함될 수 있다.
- 도형의 `metadata.faceTextures.{surfaceId}.textureAssetId`는 업로드와 `vision_texture` 샘플 모두 원본 묶음의 파일을 참조한다. 비전 카메라의 직접 업로드는 `projectionSample.textureAssetId`로 연결한다. 이 경우 URL이 없어도 유효하다.
- 비전 카메라의 공개 샘플은 `projectionSample.url`에 `/vision_camera/…` 경로를 저장한다. 열화상 샘플은 `/vision_camera/thermal_sample.csv`로 이동했다. 이전 `/samples/` 이름은 동일 파일명이 남아 있을 때만 경로를 변환해 읽을 수 있다. 서버에서 임의로 파일명을 치환하지 않는다.
- `IMAGE_ONLY`는 비전 전용이다. 정적 이미지면 실측 위치나 시리얼 없이도 저장한다. `PLACED`는 실제 배치를 보존한다. 면 투영과 화각 투영, 전체·부분 영역, 잘라내기·원근 보정 꼭짓점, 투명도와 겹침 순서를 유지한다. 분석용 `imageProcessing` v4의 좌상단 기준 좌표와 3D UV를 구분한다.

## 3. 삭제를 저장할 때의 관계

가상 카메라는 설비별로 저장한 3D 시점이다. 센서와의 연결은 ROI가 참조한 배치 ID로 판단한다. 같은 설비에 있거나 같은 이미지가 보인다는 이유만으로 연결하지 않는다.

| 에디터 동작 | 함께 제거하는 구성 | 유지하는 구성 |
|---|---|---|
| 센서 배치 삭제 | 해당 배치를 참조하는 ROI, 그 ROI가 속한 가상 카메라와 그 안의 모든 ROI, 관련 데이터 연결 | 다른 센서 배치, 무관한 시점과 독립 ROI |
| 가상 카메라 삭제 | 같은 설비의 해당 시점에 속한 모든 ROI와 연결 | 센서 배치와 다른 시점 |
| ROI 한 건 삭제 | 해당 ROI와 데이터 연결, 센서의 역참조 | 상위 가상 카메라, 센서, 나머지 ROI |
| 기존 끊어진 연결 정리 | 4단계에서 사용자가 확인한 현재 설비의 누락된 참조와 연결 시점·하위 ROI | 정상 배치, 서버 미연결 상태, ROI가 없는 시점 |

1. `observationPoints[].imageBinding.sensorId`, `thermalBinding.sensorId`, `virtualCameraRegion.texture.sensorId`, `measurements[].sensorId` 등은 프로젝트 내 배치 ID다. 실제 장치 ID·시리얼과 혼용하지 않는다.
2. `equipmentId`와 `virtualCameraRegion.cameraId`로 `viewerPreset.virtualCameras[equipmentId][].id`를 찾는다. 여러 센서의 ROI가 같은 시점에 있을 수 있다. FE는 삭제할 시점과 ROI 수를 확인받는다.
3. `serverBindings[].sourceDeviceId`, `observationPointId`, `sensorBindings[].observationPointIds`도 함께 정리한다. 최상위와 `observationConfig`의 배열은 같은 결과를 담는다. 변경은 프로젝트를 저장할 때 반영한다. 실제 장치·함체 매핑·과거 경고·관측 이력의 삭제를 요청하지 않는다.

## 4. 서버 인수 절차

1. 한 배치에 초음파와 비전을 다른 시리얼로 연결하고 미연결 배치도 추가한다. 저장 후 재조회해 두 연결과 미연결 상태가 구분되는지 확인한다.
2. 비전 시점 A에 비전 ROI와 일반 ROI, 시점 B에 다른 ROI를 등록한다. 비전 센서 삭제를 취소하면 모두 유지되어야 한다. 승인해 저장한 뒤 새로 조회하면 A와 두 ROI만 사라지고 B와 해당 ROI는 유지되어야 한다.
3. B를 삭제하고 저장한 뒤 빈 시점·ROI 배열과 남은 센서를 대조한다. 구성 내보내기 후 다시 가져와도 삭제된 참조가 복구되지 않아야 한다.
4. 도형 샘플, 비전 샘플 URL, 비전 직접 업로드를 각각 저장하고 빈 캐시에서 파일 ID·URL·보정 좌표를 비교한다. 오류가 있으면 프로젝트 ID, revision, 배치 ID, 설비 ID, 시점 ID, ROI ID, 요청 ID를 함께 기록한다.

검증 범위는 FE 상태 전환과 직렬화 테스트다. 신규 조합의 운영 저장·재조회, 실장비 수신 및 서버의 별도 관계 테이블 처리는 인수 대상이다.

[프로젝트 저장·조회 통합 계약 20절](project-save-publish-delete-handoff.md) · [관제 데이터 계약](../monitoring/frontend-monitoring-contract.md)
