# 운영대장 백엔드 구현 요청

프론트 운영대장 화면은 아래 API를 호출합니다. 서버 프로젝트에서 조회 시 404가 발생하면 기능 비활성화 안내가 표시됩니다. 아래 API를 제공하고 기존 프론트와 연결해 주세요.

현장용 프론트는 로그인 없이 사용합니다. 사용자 프로필은 수정하지 않으며 응답에 profile이 없어도 운영대장을 표시합니다.

## API

공통 경로는 `/projects/{serverProjectId}/operations`입니다. 기존 프로젝트 API 기본 주소를 사용합니다.

| 메서드 | 뒤에 붙는 경로 | 기능 |
| --- | --- | --- |
| GET | 없음 | 운영대장 전체 조회 |
| PUT | `/assets/{id}` | 자산 관리정보 생성·수정 |
| PUT | `/people/{id}` | 담당자·AS센터 생성·수정·사용 중지 |
| PUT | `/tickets/{id}` | 고장·정비 접수 생성·상태 변경 |
| POST | `/reports` | 기간별 보고서 생성 |
| PATCH | `/notifications/{id}` | 운영 알림 상태·메모 변경 |

## 요청

모든 변경 요청에 `baseRevision`, `clientRequestId`가 포함됩니다. 아래는 추가 필드입니다.

| 항목 | 필드 |
| --- | --- |
| assets | name, location, locationId, worldKey, code, model, status, managerId, centerId, inspectionDate, warrantyDate, note |
| people | kind, name, company, role, phone, email, hours, targets, note, archived |
| tickets | title, assetId, locationId, priority, status, managerId, centerId, dueDate, description, resolution, notificationId |
| reports | id, title, from, to, assetId, timeZone |
| notifications | status, note |

자산 ID는 월드 연결 시 복합 문자열일 수 있습니다. UUID로 제한하지 마세요.

## 응답

GET과 변경 요청 모두 아래 전체 스냅샷을 반환합니다. 빈 배열도 포함하며 변경 후 revision을 증가시킵니다.

```json
{
  "request_id": "trace-id",
  "data": {
    "projectId": "server-project-id",
    "revision": 13,
    "operations": {
      "version": 1,
      "assets": [],
      "people": [],
      "tickets": [],
      "reports": [],
      "notifications": [],
      "profile": { "name": "", "department": "", "role": "", "phone": "", "email": "" }
    }
  }
}
```

각 항목은 문자열 id가 필요합니다. assets와 people은 name, 나머지는 title을 포함합니다. 보고서는 생성 시점의 assets, tickets, notifications 배열을 포함합니다.

## 저장 규칙

- 프로젝트별 운영대장을 저장합니다. 사용자 프로필은 현장용 연동의 필수 항목이 아닙니다.
- baseRevision이 다르면 409 또는 412를 반환합니다. 동일 clientRequestId의 재요청은 기존 결과를 반환합니다.
- 변경 이력과 작성 시각은 서버에서 기록합니다. 보고서는 생성 후 변경하지 않습니다.
- 운영 알림은 서버 원본 이벤트로 생성하고 상태 변경 이력을 보존합니다.
- 입력 오류는 400 또는 422를 반환합니다. 항목 삭제 대신 사용 중지 또는 완료 상태를 사용합니다.
