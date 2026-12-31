# 🔥 우리동네 모아 — Firebase 실시간 동기화 (v5.2)

> 2026-12-31 · 프로젝트 **`wooridongne-moa-5000d`** · 헬퍼: `assets/js/moa-firebase.js`

## 1. 지금 상태 (정확히)

| 항목 | 상태 |
| --- | --- |
| Firebase 웹 앱 설정(`firebaseConfig`) | ✅ `assets/js/moa-firebase.js` 에 반영됨 (`window.MOA_FIREBASE_CONFIG`) |
| 헬퍼 스크립트 연결 | ✅ `consumer/index.html` · `consumer/app.html` · `seller/index.html` · `admin/index.html` · `daeri/index.html` 에 `<script src="../assets/js/moa-firebase.js" defer>` |
| **Firestore Database** | ⚠️ **아직 만들어지지 않음** — REST 로 읽어 보면 `HTTP 403 · PERMISSION_DENIED · Permission denied on the service.` → 헬퍼 상태 `needs_firestore_setup` |
| 보안 규칙 | DB 를 만들 때 함께 정해야 함 (아래 3번) |
| Firebase Auth | 아직 없음 (공개 출시 전 필수 — 4번 경고) |

지금 이 상태에서도 앱은 **아무 문제 없이** 동작합니다. 헬퍼는 조용히 `needs_firestore_setup` 상태만 표시하고,
기존 `localStorage('moa_local_db_v7')` 즉시 저장을 100% 그대로 씁니다(네트워크 오류·예외 없음).

## 2. 사용자가 Firebase Console 에서 할 일 (1회)

1. <https://console.firebase.google.com/> → 프로젝트 **`wooridongne-moa-5000d`** 열기
2. 왼쪽 **빌드 → Firestore Database** → **데이터베이스 만들기**
3. 위치 **`asia-northeast3` (서울)** 선택
4. 모드: **프로덕션 모드로 시작** (규칙은 비어 있음) → 만든 뒤 **규칙(Rules)** 탭에서 아래 3번의 임시 테스트 규칙을 붙여넣고 **게시**
5. 그 다음 각 폰에서 사이트를 새로고침 → 브라우저 콘솔에서
   `window.moaFirebaseSync.status` 가 `synced` 인지 확인 (`window.moaFirebaseSync.lastError` 도 확인)

> DB 가 만들어지고 규칙이 열리면, 처음 여는 폰의 로컬 스냅샷이 자동으로 `moa_sync/live_db_v7` 문서에 올라가고
> 다른 폰은 그것을 받아갑니다. 폰/PC 어느 쪽에서 데이터를 바꾸든 1.2초 안에 올라가고, 다른 화면에 실시간 반영됩니다.

## 3. 임시 테스트 규칙 (⚠️ 테스트용 — 누구나 읽고 쓸 수 있음)

Firestore Database → **규칙** 탭에 붙여넣고 게시:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // 우리동네 모아 동기화 문서 1개만 허용 (나머지 컬렉션은 전부 차단)
    match /moa_sync/{docId} {
      allow read, write: if true;
    }
  }
}
```

- 이 규칙은 **인증 없이** 누구나 `moa_sync/live_db_v7` 문서를 읽고 덮어쓸 수 있습니다.
- 사이트 주소(`https://chanho0223-cmyk.github.io/wooridongne-moa/`)와 API 키는 공개되어 있어도,
  지금은 **주소를 아는 사람이면 누구나** 이 문서를 읽거나 바꿀 수 있는 상태입니다. → 지인 테스트·초기 검증용으로만 쓰세요.
- 앱 자체는 `moa_test_*` 저장소(테스트 미러)를 건드리지 않으며, 이 규칙은 `moa_sync` 컬렉션 하나만 엽니다.

## 4. ⚠️ 공개(고객) 출시 전에 반드시 잠글 것

지금 구조는 **Firebase Auth 없이** 동기화 문서 하나를 통째로 주고받는 임시 구조입니다. 실제 손님·사장님에게 열기 전에:

1. **Firebase Authentication** 도입 (사장님/관리자 계정, 필요하면 손님은 익명 인증)
2. 규칙을 예:
   ```
   match /moa_sync/{docId} {
     allow read: if request.auth != null;
     allow write: if request.auth != null && request.auth.token.admin == true;
   }
   ```
   처럼 인증된 사용자/관리자만 쓰게 제한
3. 손님 개인정보(주문·전화번호·주소)가 한 문서에 다 들어 있는 **스냅샷 동기화** → 손님에게 문서 전체를 공개하면 안 됩니다.
   고객 공개 전에는 **사용자별/매장별 문서 분리 + 본인 데이터만 읽기**로 구조를 바꿔야 합니다.
   (지금 `moa_local_db_v7` 문서에는 매장·회원·주문·포인트·정산 등 전부가 한 덩어리로 들어 있습니다.)

## 5. 동작 방식 메모

- **저장 위치**: `localStorage['moa_local_db_v7']` (그대로 1차 캐시, 즉시 저장) ↔ Firestore `moa_sync/live_db_v7`
- **문서 모양**: `{ payload: "<moa_local_db_v7 원문 JSON 문자열>", updatedAt: <ms 타임스탬프>, source: "<바꾼 화면 경로>" }`
- **로컬 쓰기 감지**: `Storage.prototype.setItem` 을 `moa_local_db_v7` 키 하나만 감싸서(에코·같은 내용 재저장은 해시로 걸러) 1.2초 디바운스 후 푸시
- **충돌 규칙**: 마지막 쓰기 우선(last-write-wins). 더 최신(`updatedAt`)인 쪽으로 맞춥니다. 원격으로 덮어쓰기 직전 로컬 값은 `moa_fb_pre_sync_backup_v1` 에 1개 백업됩니다.
- **안전장치**: 로컬에 사용자 데이터(매장·회원·주문 등)가 있는데 원격이 '빈 정식 시드' 뿐이면 덮어쓰지 않고 로컬을 올립니다.
- **용량**: `payload` 가 **900KB** 이상이면 푸시하지 않고 상태 `offline` + `lastError: payload_too_large` (Firestore 문서 1MiB 한도 보호)
- **연결 순서**: ① Firestore REST 로 문서 1개 GET(판별 + 초기 원격 fetch) → ② DB 가 살아 있을 때만 Firebase JS SDK **13.5.1**(`https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js` · `firebase-firestore.js`, HTTP 200 확인) 로 `onSnapshot` 실시간 구독 → ③ SDK 가 12초 안에 스냅샷을 못 주거나 CDN 을 못 불러오면 6초 간격 REST 폴링으로 자동 대체 → ④ 푸시는 SDK `setDoc` 우선, 10초 내 끝나지 않으면 REST `PATCH` 로 대체
- **상태값** (`window.moaFirebaseSync.status`):
  - `connecting` — 첫 확인 중
  - `synced` — 동기화 정상
  - `offline` — 네트워크 문제(또는 900KB 초과)
  - `needs_firestore_setup` — Firestore DB 미생성 · 규칙 차단 · API 비활성
- **이벤트**: 원격 최신 스냅샷을 로컬에 적용하면 `window` 에 `moa:db-synced` (`detail: { updatedAt, source, page }`), 상태가 바뀌면 `moa:firebase-status`
- **참고**: `moa:db-synced` 는 데이터(localStorage)를 최신으로 바꾸고 이벤트를 알릴 뿐, 화면을 자동 새로고침하지는 않습니다(기존 UI·로직 무변경 원칙). 화면에 바로 반영하고 싶으면 각 앱에서 `window.addEventListener('moa:db-synced', ...)` 로 새로고침/재렌더를 붙이면 됩니다.
- **서비스워커**: `daeri/` 의 `sw.js` 캐시 목록에는 이 헬퍼 파일이 아직 없습니다(오프라인일 때는 헬퍼만 로드되지 않고 앱은 정상).
