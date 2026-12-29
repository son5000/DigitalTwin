# 초음파 다중 센서 음원 API 요청

## 목적

3D 지점 또는 관심영역이 속한 공간의 초음파 센서 여러 대를 사용해 서버가 음원 하나를 합성합니다. 예를 들어 앞 공간의 센서 A·B를 지정하면 A·B만 사용하고, 뒤 공간 센서 C는 포함하지 않습니다.

## 요청

`POST /projects/{projectId}/equipment/{equipmentId}/audio`

```json
{
  "selection": {
    "coordinateSpace": "EQUIPMENT_LOCAL",
    "representation": "ACTUAL",
    "position": [0.2, 1.1, 0.3],
    "equipmentId": "equipment-1",
    "modelVersion": "geometry-abc123",
    "model": { "assetId": "asset-1", "version": "1" }
  },
  "sensorIds": ["sensor-a", "sensor-b"]
}
```

`selection`에는 기존 3D 지점 또는 ROI 선택 계약을 사용합니다. `sensorIds`에는 선택 공간에 연결된 실물 초음파 센서 ID를 중복 없이 전달합니다. 시험용 SYNTHETIC 센서와 데모 센서는 제외합니다. 별도 공간 ID는 요청에 필요하지 않습니다. 센서 위치·보정 정보는 서버에 저장된 센서 배치 정보를 사용합니다.

## 처리 및 응답

- 서버는 지정된 `sensorIds`만 사용해 선택 좌표 또는 ROI에 해당하는 신호를 합성하고 단일 재생 음원을 반환합니다.
- 빈 `sensorIds`를 전체 센서 사용으로 해석하지 말고 요청을 거부합니다.
- 응답: `{ "equipmentId": "equipment-1", "url": "/media/audio-123.wav", "measuredAt": "2026-12-24T03:00:00Z", "expiresAt": "2026-12-24T03:05:00Z" }`. `expiresAt`은 선택입니다. URL은 브라우저에서 재생 가능해야 합니다.
- 같은 요청을 다시 처리한 새 음원은 새 URL을 반환합니다.
