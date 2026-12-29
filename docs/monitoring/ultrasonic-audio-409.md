# 초음파 청취 API 409 확인 요청

고압차단기반(테스트 센서 부착 모델)에서 실센서 7번의 FFT·dBFS는 수신됩니다. 시험 센서 6번을 제외하고 `sensorIds: ["7"]`로 요청해도 재생 URL을 받기 전에 아래 두 오류가 발생합니다.

`POST /api/fe/v1/projects/47d6bab5-05e9-4b38-a5ae-530d6d5354d3/equipment/FLOOR_EQUIPMENT_186046e2-a376-4709-bfaf-acfd963df547/audio`

| 재현 조건 | 서버 응답 | 확인 요청 |
| --- | --- | --- |
| 3D 표면 선택, 설비 기준 좌표 `[0.49, 1.76, -0.31]` m | 409 `AUDIO_MODEL_CONTEXT_UNVERIFIED` | 현재 layout의 스캔 모델 `geometry-4a2a2cf7`과 기존 ROI의 모델 `geometry-411c4c87`이 다릅니다. 현재 설비 모델을 검증하는 기준과 모델 교체 후 필요한 재등록 절차를 확인해 주세요. |
| 기존 TEST 관심 영역을 저장 당시 모델로 요청 | 409 `AUDIO_ROI_DIRECTION_UNVERIFIED` | ROI와 7번 센서의 수음 방향 매핑 생성 여부, 생성에 필요한 입력과 API를 알려 주세요. |

- 3D 요청 ID는 `7dc65302-cdaf-4bdc-8eb2-2201241c0081`입니다.
- TEST 관심 영역 ID는 `OBSERVATION_POINT_c45806ea-74b2-4f80-8a8f-3031070975cc`입니다.
- 실센서는 `teensy-04e9e51c9ecb`, 슬롯은 `10`입니다. 관측 응답에는 `DEVICE_REPORTS_FFT_NOT_TIME_DOMAIN_PCM`이 표시됩니다. 위 매핑 확인과 함께 Edge에서 청취용 오디오를 별도로 수집·전송하는지, 해당 센서로 재생 가능한 음원 URL을 반환할 수 있는지도 확인해 주세요.
