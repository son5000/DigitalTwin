# 고압차단기반 센서 연동 확인 결과

작성일 **2026-12-21** · 대상 관제·센서 API 담당자 · 로컬 FE에서 운영 API 호출

## 1. 연동 체크리스트

서버 프로젝트 `6cafa113-4de9-402c-85ce-5bf162a58538`의 저장본 7을 조회했다. 시리얼 조회와 함체 매핑에는 저장본의 외부 프로젝트 ID `47d6bab5-05e9-4b38-a5ae-530d6d5354d3`와 설비 ID `FLOOR_EQUIPMENT_186046e2-a376-4709-bfaf-acfd963df547`를 사용했다.

| 항목 | 운영 응답 | 화면·검증 결과 |
|---|---|---|
| 매핑·시리얼 | `GET /api/v1/equipment-mappings`, `GET /api/fe/v1/sensors/by-serial?projectId=…&equipmentId=…&serialNumber=…` 모두 200 | 비전 4, 열화상 5, 초음파 6 모두 ACTIVE |
| 비전 | `GET /api/fe/v1/sensors/4/frame?kind=VISION` 200 | 응답 URL의 JPEG와 촬영 시각 변경 확인. 뷰어 함체 전면에 표시 |
| 열화상 | `GET /api/fe/v1/sensors/5/frame?kind=THERMAL` 및 `rawUrl` 200 | 운영 RAW 두 건에서 각각 19,200픽셀과 평균 25.49°C, 25.51°C 확인. 내부 스캔 투영과 관심 영역별 통계는 첨부 캡처 기반 Three.js 테스트로 확인했다. [RAW 계약](thermal-raw-handoff-2026-12-21.md) |
| 초음파 | `GET /api/v1/enclosures/ba58a47e-050d-4ae4-a5c6-346c597fc1bd/snapshot?view_type=ULTRASONIC` 200 | 센서 6, 슬롯 9는 OFFLINE, 뷰 NOT_CONFIGURED, 관측값 없음. 합성 시험 데이터로 표시 |
| 청취 | 세션 생성 503 | WebSocket PCM 재생·중지·재시작과 `DELETE /api/v1/listen-sessions/{sessionId}` 정리는 모의 테스트만 통과 |

에디터에서는 최초 1회와 ‘최신 데이터 불러오기’로만 갱신한다. 배치·화각·색상 변경과 설비 재선택으로 다시 요청하지 않는다. 초음파는 측정값만 조회한다. 뷰어에서는 영상과 관측값을 자동 갱신하며 청취는 사용자가 시작한다. 프로젝트 저장 구조는 유지한다.

## 2. 백엔드 확인 요청

**청취 런타임과 시험 데이터 공급 상태를 확인해 주세요.** 센서 조회는 ACTIVE이지만 슬롯은 OFFLINE입니다. 런타임 복구 후 성공한 세션 요청·응답, WebSocket 접속 방식과 PCM 형식, 종료 조건 및 초음파 관측값 예시 1건이 필요합니다. 현재 FE의 요청 본문과 헤더 없는 PCM S16LE 처리는 임시 구현입니다. 503 응답만으로 요청 형식의 적합성을 확인할 수 없습니다.

```http
POST https://checklab.co.kr/api/v1/enclosures/ba58a47e-050d-4ae4-a5c6-346c597fc1bd/listen-sessions
Content-Type: application/json

{"sensor_id":"6","slot_id":"9"}
```

HTTP 503 · 뷰어 재현 요청 ID `3e36b683-6d2e-4672-a7b5-c7bf4cca3543`

```json
{"error":{"fields":[{"path":"listen","message":"Listen runtime is not ready"}],"code":"DEPENDENCY_UNAVAILABLE","message":"Listen runtime is not ready"},"request_id":"4b5e12c6-42a0-41a0-930e-0e0224a83579"}
```

**현재 프로젝트 목록에 있는 ‘고압차단기반’을 시험 대상으로 지정해 주세요.** 해당 프로젝트의 외부 프로젝트 ID와 설비 ID를 기준으로 기존 시험 함체 매핑을 확인하고, 비전(4)·열화상(5)·합성 초음파(6)를 함께 테스트할 수 있도록 누락된 연결을 다시 구성해 주세요. 정상적으로 연결된 항목은 그대로 유지해 주세요.
