# ROI 판독 FE 연결 현황 · 2026-12-28

## 반영

- 뷰어의 함체 snapshot `observations`에서 ROI 판독을 읽어 기존 ROI 대시보드와 판정 집계에 전달한다.
- `serverRoiId`, FE 측정 ID, 판독 종류, ROI revision이 명시적으로 맞는 행만 연결한다. 이름·배열 순서·센서 전체 최신값으로 ROI를 추정하지 않는다.
- snapshot 응답만으로 제공되는 최신 결과를 연결한다. 설정 버전이 다르거나 필수 식별값·측정시각이 없는 결과는 표시하지 않는다.

## 현재 완료로 표시할 수 없는 부분

- FE의 ROI 생성·편집은 현재 프로젝트 구성 draft에 저장된다. 이 저장 성공은 `/slots/{slot_id}/rois` 생성이나 `/rois/{roi_id}/{led-analysis|gauge-analysis}` 분석 설정 저장·활성화 성공을 뜻하지 않는다.
- 서버 ROI ID를 새 FE ROI와 생성 시 연결하는 요청·응답 DTO와 분석 설정 PUT DTO가 저장소 문서에 없다. FE ROI UUID를 서버 ID로 보내거나 임의로 설정 본문을 만들지 않았다.
- 평가 이력 UI는 연결하지 않았다. `GET /enclosures/{uid}/observations`의 필수 `kind` 허용값, 기간 파라미터, 페이지 응답 DTO가 확정되지 않았다. 로컬 확인에서 `kind=VISION`은 `Unsupported observation kind`를 반환했다.
- 알림 확인은 기존 FE 호환 경로를 사용하고 snapshot을 다시 조회한다. 확인 시각과 해제 이력을 전부 복원하는 전용 목록/페이지 계약은 아직 연결하지 않았다.

## 서버 확인

읽기 전용으로 `고압차단기반(테스트 센서 부착 모델)`의 현재 함체 snapshot과 슬롯 ROI를 확인했다. 비전 snapshot은 `NOT_CONFIGURED`, 관측 0건, 센서 슬롯 7은 `ONLINE`, 슬롯 7 ROI 목록은 0건이었다. 따라서 이 프로젝트에서는 자동 판독 결과·이력·알람의 end-to-end 동작을 검증할 데이터가 없었다.

## 백엔드가 확정해야 할 최소 계약

1. ROI POST 응답의 서버 ID와 FE `roiId`/`measurementId` 매핑 필드, PUT의 revision 규칙.
2. LED·게이지 설정 GET/PUT 본문과 저장 후 판독 활성 여부를 확인할 응답 필드.
3. `observations`의 허용 `kind`, 기간·페이지 파라미터, ROI/measurement ID·revision·quality·measuredAt을 포함한 응답 DTO.
4. 알람 ACK의 응답 및 확인·해제 상태를 재조회할 경로와 상태 필드.

이 계약과 서버에 저장된 테스트 ROI·판독 결과가 준비되면 설정 저장, 평가 이력, 알람 확인·해제 복원을 연결하고 실제 왕복을 검증한다. 프론트·문서 변경은 1.0.4 Windows 패키지에도 포함했으며 실제 서버의 자동 판독 왕복은 아직 검증되지 않았다.
