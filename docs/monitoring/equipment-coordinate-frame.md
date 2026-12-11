# 설비 기준좌표 계약

## 설정

### 센서 캐비넷 면 실측 좌표 추가 (2026-12-10)

- `scanSlotMount.kind=FACE`, `side=FRONT/REAR/LEFT/RIGHT/TOP/BOTTOM`, `index=0`은 캐비넷 전체 면 기준이다. 기존 DOOR·INTERIOR 공간과 스캔 자산 슬롯은 유지한다. 자세한 저장·보정 규칙은 [관제 공통 계약](frontend-monitoring-contract.md#센서-실측-위치의-캐비넷-면-기준-2026-12-10)을 따른다.
- 원점은 외부에서 해당 면을 본 왼쪽 아래, X는 오른쪽, Y는 면 위쪽, 음수 Z는 본체 안쪽이며 단위는 m이다. 윗면의 위쪽은 본체 뒤쪽, 아랫면의 위쪽은 본체 앞쪽이다. 문이 열려도 본체 기준 좌표는 변하지 않는다.
- 보정 요청의 FACE `slotFrame`은 `rotationY` 대신 모델 로컬 단위축 `basis.right/up/outward` 각 number[3]을 가진다. `modelPosition = origin + right*x + up*y + outward*z`로 복원한다. 기존 문·서랍은 rotationY를 계속 사용한다. 기존 `pose`는 변환 완료된 좌표다.
- 센서의 기본 방향은 면에 수직으로 본체 안쪽을 향하며, 면 기준 각도는 90도 단위다. 저장된 수동 각도를 로드 때 덮어쓰지 않는다. `rotation` XYZ 라디안과 면 상대 회전/설비 기준 회전의 구분은 유지한다.
- 서버의 side/kind 허용 목록, 저장·재조회 중 basis 보존, 앞뒤·좌우·위아래 좌표 재현은 실제 서버 인수 항목이다. 이번 프론트 변경에서 DB 변경 SQL을 실행하지 않는다.

### 기준좌표 설정

설비 상세 2단계에서 모델 방향·실제 크기·정렬을 맞춘 뒤 기준좌표를 적용한다.
기본 원점은 지정한 정면의 좌측 하단이다. 스캔만 사용하는 경우 정렬된 스캔의 외곽,
캐비넷 도형을 함께 쓰는 경우 도형의 고정 치수를 기준으로 산출한다.
정면은 +Z / +X / −Z / −X 또는 Y축 회전각으로 지정한다. 원점은 모델 좌표 입력 또는 표면 클릭으로 변경할 수 있다.

- 단위: m. 오른손 좌표계. +X 오른쪽, +Y 위, +Z 정면 바깥쪽. 내부 방향은 −Z.
- `equipment.metadata.coordinateFrame`에 저장하며 프로젝트 저장·복원 대상이다.
- 원점은 적용 시 고정된다. 문 열림, 표시 도형 전환, 월드 배치 변경에 따라 재계산하지 않는다.
- 기준 변경 시 센서·ROI의 실제 위치는 유지한다. 기준 버전이 바뀌면 센서 보정을 다시 확인·전송한다.
- 모델 자체의 정렬·치수를 바꾸는 작업은 기준 변경과 다르다. 센서·ROI 부착 위치를 다시 확인해야 한다.

## 기준 정보

```json
{
  "id": "equipment-frame:E1",
  "equipmentId": "E1",
  "version": 1,
  "unit": "m",
  "handedness": "RIGHT",
  "up": "+Y",
  "front": "+Z",
  "origin": [-0.5, 0, 0.3],
  "rotation": [0, 0, 0],
  "originMode": "FRONT_LOWER_LEFT"
}
```

`origin`은 모델 내부 좌표에서의 원점이며 `rotation`은 기준축 → 모델축 회전(rad, Euler XYZ)이다.
편집기 내부의 모델 좌표는 기존 위치 보존을 위해 유지한다. 화면 좌표 입력과 API 경계에서 변환한다.

`기준 좌표 = R⁻¹ × (모델 좌표 − origin)`

`모델 좌표 = R × 기준 좌표 + origin`

월드 표시는 위 모델 좌표에 기존 설비 배치 변환을 적용한다. ROI 반지름, 삼각형 인덱스, 빈 표면 제외 마스크는 기준 변환으로 바뀌지 않는다.

## 센서·ROI 전송

- 기준이 설정된 센서 보정과 ROI 요청은 `schemaVersion: 2`와 전체 `coordinateFrame`을 포함한다.
- 센서 `pose.space: EQUIPMENT_LOCAL`의 위치·회전은 새 기준 좌표계 값이다. 외부 월드 설치 센서도 전송 시 해당 설비 기준으로 변환한다.
- `equipmentTransform`은 기존 모델 루트의 월드 배치이다. `surfaceMount`의 부착면/u/v와 모델 경로는 기존 도형의 부착 정보다. 이를 기준좌표 XYZ로 해석하지 않는다.
- ROI `surface.coordinateSpace: EQUIPMENT_LOCAL`의 `center` 또는 모든 `vertices`를 같은 기준으로 변환한다.
- ROI 저장·미리보기, ROI 음원 선택, 표면 지점 음원 선택에 동일한 기준을 사용한다.
- 서버 ROI 저장 응답 및 목록은 해당 ROI를 저장한 **전체 기준 정보**를 돌려준다. 프론트는 이를 역변환해 기존 모델 위치에 표시한다. 기준 누락 저장 응답은 오류 처리한다.
- 기존 기준 미설정 프로젝트는 v1 모델 좌표를 유지한다. v1과 v2의 `EQUIPMENT_LOCAL`을 기준 정보 없이 혼용하지 않는다.

## 분석 결과 수신

좌표 기반 결과는 `equipmentId`, `position: [x,y,z]`, `coordinateFrame: {id, version}`을 포함한다.
핫스팟은 기존 `modelVersion`, `representation`, `measuredAt`, `quality` 정보도 유지한다.
현재 설비와 기준 ID·버전이 일치할 때만 위치를 역변환한다. 기준 정보 누락 또는 버전 불일치는 표시하지 않고 오류를 안내한다.
UV 열화상·비전 텍스처는 기존 UV 매핑 계약을 유지한다. 신호 발생 위치와 강도 계산은 백엔드 담당이다.

프론트 직렬화·역변환을 구현한 계약이며, 실제 서버의 v2 수용·저장·응답 처리는 별도 연동 확인이 필요하다. DB 마이그레이션은 포함하지 않는다.

## 뷰어의 문 열기·닫기 제어

- 2단계 `앞면 문`·`뒷면 문`에서 문이 두 개 이상이면 `뷰어 문 제어`를 선택한다. 기본값 `INDIVIDUAL`은 문마다 버튼을 표시하며, `GROUPED`는 해당 면의 모든 문을 하나의 버튼으로 제어한다. 앞면과 뒷면을 서로 다른 방식으로 설정할 수 있다.
- 앞면은 `enclosure.doorControlMode`, 뒷면은 `enclosure.rear.doorControlMode`에 저장한다. 누락·알 수 없는 값은 `INDIVIDUAL`로 읽어 기존 프로젝트의 개별 제어를 유지한다. 문 개수가 줄어도 선택값을 보존한다.
- 일괄 제어 버튼은 `앞문 열기`/`앞문 닫기`, `뒷문 열기`/`뒷문 닫기`로 표시한다. 해당 면의 모든 문이 열려 있을 때 닫기로 바뀐다. 일부만 열렸다면 `일부 열림` 상태를 함께 표시하며 클릭하면 나머지 문까지 모두 연다. 존재하지 않는 면에는 버튼을 만들지 않는다.
- 일괄 동작은 해당 면에서 현재 존재하는 문의 `open` 상태만 함께 바꾼다. 반대쪽 면, 개별 문의 경첩·열림 각도·열었을 때 숨김 설정은 유지한다. 가상 카메라에 저장된 개별 문 상태도 그대로 복원하며, 일괄 제어가 선택되었다고 초기 상태를 강제로 통일하지 않는다.
- 에디터의 미리보기와 고객 뷰어가 동일한 제어 컴포넌트를 사용한다. 뷰어에서 누른 열기·닫기는 실행 중 표시 상태이며 원본 설정을 덮어쓰지 않는다. 서버는 두 `doorControlMode` 값을 프로젝트 JSON/ZIP에 그대로 보존하면 되며 별도의 문 제어 API는 추가하지 않는다.

## 문 배치와 독립적인 내부 칸막이

- 좌우 문 배치에서 경첩 미지정 시 해당 면을 바라본 기준 왼쪽 절반의 문은 `LEFT`, 나머지는 `RIGHT`로 열린다. 양문은 왼쪽·오른쪽 바깥 경첩을 사용하며 앞뒤 면에 동일하게 적용한다. 단일 문·상하 문은 기존 `RIGHT` 기본값을 유지한다. 명시적으로 저장한 `doors[].hinge`는 우선 적용하고, 열림 상태·각도 편집만으로 기본 경첩을 수동값으로 고정하지 않는다.
- 2단계 캐비닛 설정의 `내부 공간` 기본값은 **문 배치에 맞춤**이다. `enclosure.interiorPartition`이 누락되거나 `null`이면 기존 `doorLayout`, `doorRatios`, `stackOrder`, `interiorLayout`으로 형상과 스캔 기준을 그대로 복원한다.
- 별도 분할은 `enclosure.interiorPartition: { "layout": "STACKED", "count": 3 }`처럼 저장한다. `SIDE_BY_SIDE`는 좌우 분할, `STACKED`는 아래에서 위로 상하 분할이며 `count`는 2~5칸이다. 내부 폭/높이를 같은 간격으로 나누고 각 경계에 판 두께만큼 칸막이를 생성한다. `SHARED`는 칸막이 없는 한 공간이며 `count`는 1이다.
- 앞면은 `enclosure.interiorPartition`, 뒷면은 `enclosure.rear.interiorPartition`을 사용한다. 문 수·문 배치·경첩·열림 상태와 별도로 저장한다. `BACK_TO_BACK`의 앞뒤 가운데 벽과 깊이 비율은 유지한다. **문 배치에 맞춤**을 다시 선택하면 해당 면의 `interiorPartition=null`, `interiorLayout=PARTITIONED`로 되돌린다.
- 신규 스캔 등록은 문 수가 아닌 **실제 내부 공간** 기준이다. 문 한 짝 뒤의 상하 두 칸은 두 등록 항목이고, 양문 뒤의 공유 공간은 한 항목이다. 각 칸은 판 두께를 제외한 사용 가능 크기와 개별 원점을 갖는다. 칸막이 설정을 바꾸면 모델 설정·스캔 정합 확인 상태를 해제하므로 다시 확인한다.
- 서버는 새 `interiorPartition` 객체를 프로젝트 JSON/ZIP 저장·조회 시 보존해야 한다. 자체 계산에서 문 배치로 내부 분할을 추정하지 않고 전달된 `slotFrame`과 `alignment`를 사용한다. 기존 API 경로 및 `scanSlot` 식별자는 변경하지 않는다. 실제 서버의 새 필드 보존 여부는 별도 연동 확인 대상이다.

## 내부 공간별 스캔 등록·저장 계약

### 모델·재질·텍스처 파일 묶음 (2026-11-25)

- 한 공간에는 OBJ 또는 PLY 모델 한 개를 등록한다. 모델만 등록하거나 MTL 및 PNG/JPG/JPEG/WebP 이미지를 함께 선택할 수 있다. 3단계에서 여러 모델을 선택하면 사용할 모델을 고르고, 선택하지 않은 모델 파일은 해당 공간에 저장하지 않는다.
- `모델·재질·텍스처 파일`을 펼쳐 관련 파일을 나중에 추가하거나 개별 파일을 교체한다. MTL·이미지만으로 새 3D 모델을 만들지는 않는다. 기존 모델이 있으면 보조 파일만 추가할 수 있고, `binding.id`, `equipmentId`, `scanSlot`, `alignmentTransform`은 유지한다. 다른 이름의 이미지로 개별 교체할 때도 원래 참조 경로를 유지한다.
- OBJ의 `mtllib`과 MTL의 이미지 참조를 우선하여 여러 재질·이미지를 연결한다. PLY는 `comment TextureFile`을 우선한다. 상대경로, 대소문자 차이, 공백 이름을 처리하고, 폴더가 사라진 파일 선택에서는 동일 basename이 유일할 때만 연결한다. 같은 이름의 후보가 여러 개이면 임의로 선택하지 않는다. 참조가 없는 단일 이미지는 자동 연결한다. PLY의 참조 이름과 업로드한 이미지 이름이 달라도 묶음에 이미지가 한 개이면 자동 연결하고 `textureSourceKey`에 실제 파일 경로를 저장한다. 함께 등록하거나 이미지를 나중에 추가할 때 모두 적용된다. 복수 이미지 중 PLY 참조와 일치하는 이미지가 없으면 파일 패널에서 사용할 이미지를 고르도록 안내한다. 사용자가 명시적으로 선택한 `이미지 미사용`(`textureSourceKey: null`)은 다시 열 때 유지한다.
- OBJ에 MTL이 없어도 UV가 있으면 직접 선택한 색상 이미지를 적용한다. PLY는 MTL을 사용하지 않는다. UV가 없는 모델이나 점군은 텍스처를 억지로 적용하지 않고 안내하며 원본 이미지는 묶음에 보관한다. 지원되는 표면 PLY는 삼각형 메시, 실제 점군은 정점 색상으로 표시한다. 다중 TextureFile PLY는 현재 첫 텍스처만 표시하며 안내한다.
- 관련 파일이 누락되면 파일명을 안내하고 기본 재질로 모델을 표시한다. 로컬 MTL의 누락 이미지를 임의의 서버 URL로 요청하지 않는다. 모델과 보조 파일은 IndexedDB의 동일 자산 `files[]`에 `{name, path, type, size, blob}`으로 저장되며 ZIP에 함께 포함된다.
- 새 API나 바인딩 필드는 추가하지 않는다. 파일 추가·교체 시 새 `assetId`를 만들고 `sourceKey`, `relatedSourceKey`, `textureSourceKey`를 갱신한다. 서버는 자산 묶음의 **모든 파일과 상대경로**, 주 파일 `primaryFilePath`/`primaryFileName`을 그대로 저장·반환해야 한다. `relatedSourceKey`는 대표 MTL이며 복수 MTL은 주 OBJ의 참조와 묶음 파일에서 복원한다. 관련 파일만 바뀌어도 새 자산 묶음을 업로드해야 한다. ZIP 왕복은 로컬 검증 대상이며 실제 서버의 파일 전달은 별도 연동 검증 대상이다.

### 스캔별 화면 보정 (2026-11-25)

- 에디터 **3단계 스캔 파일·정합 → 스캔 화면 보정**에서 현재 선택한 파일의 밝기, 어두운 부분 보정, 대비, 채도를 조절한다. 다른 공간의 파일과 외관 도형, 전체 조명은 바뀌지 않는다. `화면 보정 초기화`는 선택한 스캔의 보정만 초기화한다.
- 설정은 `equipmentAssetBindings[].scanAppearance`에 `{brightness: 1, shadowLift: 0, contrast: 1, saturation: 1}` 형태로 저장한다. 동일한 `observationConfig.equipmentAssetBindings[]`에도 보존한다. brightness 범위는 0.25~3, shadowLift는 0~1, contrast/saturation은 0~2다. UI는 각각 100배 한 백분율로 표시한다. 필드가 없는 기존 저장본은 위 기본값으로 복원되어 기존 모습이 유지된다.
- 보정은 스캔 재질의 조명·톤매핑·출력 색공간 변환 이후 RGB에만 적용한다. `d = 1 - clamp(dot(rgb, [0.2126,0.7152,0.0722]), 0, 1)`, `c = (rgb + shadowLift*d*d)*brightness`, `c = (c-0.5)*contrast+0.5`, `y = dot(c, [0.2126,0.7152,0.0722])`, `result = clamp(mix([y,y,y], c, saturation), 0, 1)` 순서다. 알파·원본 정점 색상·이미지·재질 파일·정합 좌표는 수정하지 않는다. 손실된 원본의 디테일을 복원하는 기능은 아니다.
- 메시와 점군에 적용하며 에디터, 저장된 뷰어, 화면 캡처에서도 유지한다. 보정 중에는 기존 모델·텍스처를 재사용하며 파일 재읽기나 정합 재계산이 필요하지 않다. 센서 비전·열화상 투영 및 경보 오버레이의 색상은 별도다. 기하학적 변화가 아니므로 `model.version`에는 반영하지 않는다.
- 백엔드는 기존 프로젝트 JSON/ZIP 저장·조회에서 각 바인딩의 `scanAppearance` 객체를 그대로 보존한다. 별도 API, 수정된 OBJ/PLY, 다시 만든 텍스처는 필요하지 않다. `dt_object_visual.binding_json` 또는 대응 바인딩 JSON에 함께 저장한다. 프론트의 로컬 저장·복원과 렌더링은 검증 대상이며 실제 서버의 새 필드 보존은 별도 연동 검증 대상이다.

### 공간 식별과 좌표

- 신규 연결은 `equipmentAssetBindings[].scanSlot: { "kind": "INTERIOR", "side": "FRONT", "index": 0 }`으로 저장한다. `side`는 `FRONT` 또는 `REAR`이고, `index`는 해당 면 기준 **아래에서 위, 같은 행에서는 왼쪽에서 오른쪽**으로 매긴 0부터 시작하는 공간 번호다. 문 배치·문 번호와 별개다.
- `SINGLE`은 앞뒤가 연결된 하나의 공간이므로 중복 등록하지 않는다. 기본적으로 앞면 기준이고, 앞문 없이 뒷문만 있으면 뒷면 기준이다. 앞뒤 칸막이가 교차하면 실제 교차 공간을 행·열로 나눈다. `BACK_TO_BACK`은 앞 공간과 뒤 공간을 각각 등록한다. 각 면 2~5칸 설정의 교차 분할을 포함해 `INTERIOR` 인덱스 범위는 0~24이며 현재 생성된 공간만 유효하다.
- 예: 문 1개, `interiorPartition={"layout":"STACKED","count":2}`, 가로 1.2m·높이 2m·깊이 0.8m·판 두께 0.02m이면 아래/위 공간의 크기는 각각 1.16×0.97×0.76m다. 원점은 아래 `[-0.58,0.02,0.38]`, 위 `[-0.58,1.01,0.38]`이다. 각 파일의 위치 기본값 `(0,0,0)`은 해당 공간 원점을 뜻한다.
- `model.scanAssets[].scanSlot`과 `slotFrame.kind`에 `INTERIOR`가 포함되며 `slotFrame.id`는 `equipmentId:INTERIOR:side:index`이다. `origin`·`rotationY`·`dimensions`와 `alignment`를 함께 사용한다. `alignment.originMode=DOOR_CORNER`라는 기존 열거값은 유지하지만 공간별 스캔에서는 **해당 공간의 왼쪽·바닥·정면 모서리**를 뜻한다.
- 파일 교체 키는 `(equipmentId, kind, side, index)`다. 위 칸 파일을 교체해도 아래 칸이나 기존 문 기준 파일을 덮어쓰지 않는다. 공간별 파일을 하나 이상 등록하면 뷰어는 공간별 연결을 우선 사용하며, 모든 현재 공간의 파일이 준비되어야 스캔 단계를 완료한다. 공간 수를 줄여 연결 대상이 사라진 파일은 자동 이동·삭제하지 않고 해제 안내를 표시한다.
- `kind`가 없거나 `DOOR`인 기존 연결은 문 번호 0~4와 기존 원점을 그대로 읽는다. 과거 독립 칸막이의 문별 연결은 해당 면 전체 내부 기준이므로 공간별 파일로 임의 변환하지 않는다. 기존 파일은 화면에 `기존 · 앞/뒤 문`으로 남아 편집·해제할 수 있다. 공간별 등록을 시작하기 전에는 기존 문별 또는 전체 스캔을 계속 사용할 수 있다.
- 서버는 프로젝트 JSON/ZIP 및 자산 메타데이터에서 `scanSlot.kind`를 보존해야 한다. `INTERIOR`를 삭제하거나 문 번호로 해석하면 잘못된 칸에 배치된다. 해당 슬롯 기준 결과를 반환할 때도 `scanSlot.kind=INTERIOR`, `equipmentId`, `modelVersion`, `coordinateSpace=SCAN_SLOT`, `position`을 전달한다. 기존 문 기준 센서·ROI 좌표 계약은 유지한다. 기존 API 경로는 동일하며 실제 서버의 필드 보존·응답 처리는 별도 연동 확인 대상이다.

## 기존 문별 스캔과 서랍 기준좌표 호환

- 기본 문별 분할에서 여러 층의 문은 `enclosure.doorRatios`와 캐비넷 `height`로 각각의 **실제 내부 높이**를 저장한다. 한 층의 높이를 바꾸면 다른 층 내부 높이를 유지하며 캐비넷 높이가 조정된다. 독립 분할에서는 문 자체의 높이를 편집하며 내부 칸 수·방향을 유지한다.
- 문별 파일은 `equipmentAssetBindings[].scanSlot: {side: "FRONT"|"REAR", index}`로 연결한다. `alignmentTransform`의 `position`·`rotation`·`scale`·`targetDimensions`는 해당 문 기준 스캔의 정합값이다. 프로젝트 JSON/ZIP에 이 값과 외관 구성이 함께 저장된다.
- `model.scanAssets[]`는 각 파일의 `assetId`, `scanSlot`, `slotFrame`, `alignment`, 소스 식별값을 제공한다. 기존 문 기준 `slotFrame.id`는 `equipmentId:side:index`, `origin`은 캐비넷 모델 좌표의 해당 공간 **왼쪽·바닥·정면 모서리**, `rotationY`는 앞/뒤 방향, `dimensions`는 내부 사용 가능 크기(m)이다.
- 슬롯 상대좌표는 문을 정면에서 바라본 기준 `+X` 오른쪽, `+Y` 위, `-Z` 안쪽이다. `slotFrame`과 `alignment`를 함께 사용해 스캔의 실제 모델 위치를 재현한다. 서랍 높이 또는 스캔 정합이 바뀌면 `model.version`도 바뀐다.
- 내부 일반 ROI의 저장·음원 요청에는 기존 설비 좌표의 `surface`와 함께 `scanSlot`, `slotFrame`, `slotSurface`가 붙는다. `slotSurface.center`/`vertices`는 서랍 상대좌표다. 3D 표면의 단일 지점 음원 요청에는 `scanSlot`, `slotFrame`, `slotPosition`이 붙는다. ROI가 둘 이상의 서랍에 걸치면 슬롯 좌표를 붙이지 않는다.
- 서버가 서랍 기준 초음파 위치를 반환할 때는 `equipmentId`, `modelVersion`, `coordinateSpace: "SCAN_SLOT"`, `scanSlot`, `position: [x,y,z]`를 함께 보낸다. 프론트는 이 좌표를 캐비넷 모델 좌표로 변환해 표시한다. 열화상 픽셀/텍스쳐 응답은 기존 카메라·텍스쳐 계약을 유지하며, 위치 기반 핫스팟만 동일한 슬롯 좌표 계약을 사용할 수 있다.
- 캐비넷 외관에 입히는 비전 이미지는 기존 `imageBinding`·`imageAnalysis`의 원본 이미지 좌표와 보정값을 그대로 사용한다. 비전 ROI에 슬롯 좌표를 자동으로 붙이지 않는다.
