# 초기 차량 코드베이스 이력

현재 복지서비스 앱은 초기 차량 운행일지 코드베이스에서 분기되었다.
아래 항목은 현재 기능이 아니라 저장소 계보를 설명하기 위한 기록이다.

## Phase 5 — 차량 예약 시스템 📅

### Added

- 달력 UI 예약 시스템 (`ReservationCalendar.tsx`)
- 예약 CRUD (생성/조회/수정/취소, 실시간 구독)
- 시간대 충돌 방지
- 운행 시작 워크플로우 (예약 → in_progress → 일지 작성)
- 오늘 대시보드 (`TodayDashboard.tsx`)
- 구글 캘린더 연동 (`calendarSync.ts`)

## Phase 3 — 운행일지 핵심 기능 📝

### Added

- 운행일지 작성 폼 (`DriveLogForm.tsx`)
- 출발Km 자동 입력 + 도착Km 트랜잭션 업데이트
- 내 기록 목록/수정 (`MyRecords.tsx`)
- 관리자 운행일지 조회/검색/수정 (`DriveLogList.tsx`)
- 사용목적 프리셋, 예약→운행일지 연동
- 목적지 즐겨찾기, 동승자 빠른 선택, 이어서 기록
