# 세 복지서비스 앱 차량 도메인 잔재 정리 설계

## 목표

장애인 주간활동, 장애인 통합돌봄, 장애 청소년 방과후 교실의 사용자 화면,
검색·PWA 메타데이터, 푸시 알림, 테스트, 운영 스크립트, 슈퍼관리자 통계에서
이전 `차량 운행일지` 제품의 흔적과 데이터 모델을 제거한다.

대상 저장소:

- `D:\apps\Disability_Weekly_Activity_Record_Management`
- `D:\apps\Disability_Integrated_Care_Program_Management`
- `D:\apps\Disability_After_School_Program_Management`

## 범위

### 1. 공개 브랜드와 검색 메타데이터

각 프로젝트의 `public/robots.txt`와 `public/sitemap.xml`은 아래 운영 도메인을
사용한다.

| 서비스 | 운영 도메인 |
|---|---|
| 장애인 주간활동 | `https://disability-record-app.web.app` |
| 장애인 통합돌봄 | `https://disability-integrated-care.web.app` |
| 장애 청소년 방과후 교실 | `https://disability-after-school.web.app` |

`public/icons/screenshot-mobile.webp`와
`public/icons/screenshot-desktop.webp`는 기존
`scripts/generate-screenshots.ts`를 사용해 각 앱의 공개 랜딩 페이지를
390×844, 1280×800 크기로 다시 생성한다. 인증 데이터나 개인정보가 보이는
화면은 사용하지 않는다.

참조되지 않는 `public/tmap_icon.webp`와
`public/icons/tmap_icon.webp`는 삭제한다.

### 2. 푸시 알림

`public/firebase-messaging-sw.template.js`의 data-only 알림 기본 제목과 태그를
서비스별로 변경한다. `scripts/generate-sw-config.ts`가 생성하는
`public/firebase-messaging-sw.js`에도 같은 값이 반영돼야 한다.

| 서비스 | 기본 제목 | 태그 |
|---|---|---|
| 장애인 주간활동 | `장애인 주간활동` | `disability-weekly-activity` |
| 장애인 통합돌봄 | `장애인 통합돌봄` | `disability-integrated-care` |
| 장애 청소년 방과후 교실 | `방과후 교실` | `disability-after-school` |

알림 통계의 레거시 타입 `drive_log_reminder`와
`reservation_cancelled_maintenance`는 새 알림을 생성하는 타입이 아니므로
사용자 화면의 고유 항목에서 제거한다. 기존 DB 문서가 남아 있어도 통계 로더는
이를 `기타 알림`으로 합산해 과거 데이터 파싱 실패를 막는다.

### 3. 테스트와 운영 스크립트

차량 경로만 검사하는 `e2e/vehicle-crud.spec.ts`는 삭제한다.
`e2e/core-workflows.spec.ts`의 차량 예약·운행기록 스켈레톤은 현재 서비스의
공개 랜딩, 로그인 보호 경로, 활동기록 진입 보호 테스트로 교체한다.

다음 스크립트는 현재 앱의 데이터 모델과 무관하고 과거 Firebase 프로젝트를
직접 가리키므로 갱신하지 않고 삭제한다.

- `functions/scripts/recalculate-stats.js`
- `scripts/restoreArchivedLogs.ts`

현재 활동기록 백업·복구는 기존 `db-export`, 운영 문서, Firebase 백업 절차를
사용한다. 차량 전용 스크립트를 일반 복구 도구로 확장하는 작업은 이 설계의
범위가 아니다.

### 4. 슈퍼관리자 대시보드 데이터 모델

현재 `activityRecords`를 읽으면서 차량용 필드 이름과 계산을 유지하는 구조를
활동기록 도메인으로 교체한다.

| 기존 | 변경 |
|---|---|
| `logs`, `totalLogs` | `records`, `totalRecords` |
| `lastDriveDate` | `lastRecordDate` |
| `dailyDriveStats` | `dailyRecordStats` |
| `totalDistance` | `totalActivityMinutes` |
| `monthlyStats.logs` | `monthlyStats.records` |
| `monthlyStats.distance` | `monthlyStats.activityMinutes` |
| `prevLogs`, `prevDistance` | `prevRecords`, `prevActivityMinutes` |

화면에는 활동시간을 `분 ÷ 60`으로 환산해 소수점 첫째 자리까지 표시한다.
기관별 최근 기록일과 활동기록 수 정렬은 새 필드명을 사용한다.

다음 차량 전용 통계는 캐시 생성, Zod 스키마, React 상태와 타입에서 모두
삭제한다.

- 하이패스 보유율과 기관 순위
- 즐겨찾기 사용자·기록 비율
- 빠른 예약 비율
- 추천 예약 비율
- 단일·다일·반복 예약 비율
- 거리, 목적지, OCR 운행 입력 방식 기반 통계

`computeDashboardStats.ts`는 `favorites`와 `reservations` 컬렉션을 더 이상
조회하지 않는다. `activityRecords`, `organizations`, `users`,
`beneficiaries`, `orgApplications`만 사용한다.

### 5. 캐시 전환과 오류 처리

새 캐시 문서에는 `schemaVersion: 2`를 저장한다. 클라이언트 Zod 스키마는
버전 2 필드에 안전한 기본값을 제공한다. 배포 직후 기존 버전 1 캐시를 읽는
동안에는 화면이 0 또는 빈 배열로 안전하게 렌더되고, 새 Cloud Function 집계가
완료되면 버전 2 데이터로 갱신된다.

차량용 필드를 새 필드로 자동 변환하지 않는다. `totalDistance`는 실제 활동시간이
아니므로 이를 `totalActivityMinutes`로 재사용하면 잘못된 통계가 된다.

### 6. 저장소 이력

현재 실행·배포·검증에 사용되는 파일에서는 차량 제품명과 도메인을 제거한다.
`CHANGELOG.md`의 과거 차량 기능 항목은 현재 제품 변경 이력에서 제거하고,
주간활동 저장소의
`docs/archive/vehicle-codebase-lineage.md` 한 곳에만 “초기 코드베이스 이력”으로
보존한다. 통합돌봄과 방과후 교실 저장소에는 동일한 차량 이력을 복제하지 않는다.

브랜드 작업 당시 문제를 설명하는 기존 설계 문서의
`vehicle-drive-log.web.app` 언급은 역사적 검증 근거이므로 유지한다. 해당 문서는
실행 코드나 사용자 공개 자산이 아니다.

## 테스트 전략

1. 각 저장소에 브랜드 위생 테스트를 추가해 다음을 실패 조건으로 둔다.
   - 공개·실행 파일에서 `vehicle-drive-log`, `차량운행일지`,
     `차량 운행일지` 발견
   - robots/sitemap 운영 도메인 불일치
   - PWA 스크린샷 누락 또는 잘못된 크기
   - 서비스워커 기본 제목·태그 불일치
2. Functions 단위 테스트는 버전 2 캐시가 차량 필드를 포함하지 않고,
   활동기록 수·활동시간·최근 기록일을 정확히 계산하는지 검증한다.
3. 프런트 단위 테스트는 활동시간 환산과 새 통계 필드 렌더링을 검증한다.
4. E2E는 공개 랜딩과 현재 보호 경로만 검사하며 차량 경로를 사용하지 않는다.
5. 각 프로젝트에서 lint, type-check, 전체 프런트 테스트, Functions 테스트,
   프로덕션 빌드를 통과해야 한다.

## 배포

1. 프런트와 Functions를 같은 릴리스 단위로 검증한다.
2. 캐시 생성 함수 변경이 있으므로 Hosting만 배포하지 않는다.
3. 사용자 승인 후 프로젝트 ID를 명시해 Functions와 Hosting을 수동 배포한다.
4. 배포 후 공개 robots/sitemap/PWA 자산과 캐시 `schemaVersion: 2`를 확인한다.

## 비범위

- 직원 개인정보 접근권한 변경
- 통합돌봄·방과후 교실 고유 업무 기능 추가
- 세 저장소를 하나의 모노레포 또는 공통 패키지로 통합
- 기존 Firestore 컬렉션의 실제 데이터 삭제

위 항목은 차량 도메인 잔재 정리가 완료된 후 별도의 설계와 배포로 진행한다.
