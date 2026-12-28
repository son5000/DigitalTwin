# 백엔드 필수 업데이트 — ROI 판독·초음파 청취

프론트와 기존 경로를 유지하기 위한 두 가지 계약입니다. 로그인/사용자 정보는 요구하지 않습니다.

## LED 켜짐·꺼짐 판독

기존 ROI `analysisConfig`를 저장·복원할 때 아래 필드를 보존해 주세요. 기준 사진은 사용자가 그린 LED 관심 영역만 잘라낸 이미지입니다.

```json
{
  "detectionMode": "ON_OFF",
  "states": {
    "POWER_ON": { "level": "NORMAL", "referenceFrame": { "serverAssetId": "asset-on" } },
    "POWER_OFF": { "level": "NORMAL", "referenceFrame": { "serverAssetId": "asset-off" } }
  }
}
```

- `POWER_ON` 또는 `POWER_OFF` 사진 한 장만 있어도 저장·판독을 허용합니다. 미촬영 상태는 누락으로 유지하세요.
- 서버 자산 업로드는 기존 `POST /projects/:projectId/equipment/:equipmentId/roi-reference-assets` 계약을 사용합니다. 전달된 이미지는 이미 ROI 단위로 잘려 있으며 요청의 `measurementId`에 연결해야 합니다.
- 판독 결과에는 `metric: "vision.ledState"`, `stateCode: "POWER_ON" | "POWER_OFF"`, `measuredAt`, `quality`를 반환하세요. `value: 1 | 0`은 호환 대체값입니다. `level`이 미설정이면 정상 판정으로 추정하지 마세요.

## 공간에 포함된 초음파 센서 합성 청취

기존 `POST /projects/:projectId/equipment/:equipmentId/audio` 요청에 프론트가 선택 위치 또는 ROI가 속한 공간에서 찾은 센서 ID 배열을 보냅니다.

```json
{
  "selection": { "coordinateSpace": "EQUIPMENT_LOCAL", "representation": "ACTUAL", "position": [0.2, 1.1, 0.3] },
  "sensorIds": ["sensor-a", "sensor-b"]
}
```

- `sensorIds`에 든 센서만 합성에 사용하고 결과 음원 하나를 반환하세요. 빈 배열을 전체 센서로 해석하지 마세요.
- 별도 공간 ID는 필요하지 않습니다. 선택 공간과 센서 배치는 프론트가 판별해 `sensorIds`로 전달합니다.

## ROI 실시간 결과 매핑

뷰어는 저장된 `serverRoiId`와 측정 ID·종류·revision이 모두 맞는 응답만 표시합니다. snapshot observation row에 서버 ROI ID, `measurementId`, `metric`, 정수 `revision`, `measuredAt`, `quality`를 포함해 주세요. 이름이나 배열 순서로 ROI를 추정하지 않습니다.
