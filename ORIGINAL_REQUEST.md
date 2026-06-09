# Original User Request

## Initial Request — 2026-06-08T02:21:16Z

장애인활동지원앱(Disability Weekly Activity Record Management) 프로그램의 데이터 모델 일원화, UI 진입점 정합성 개선, 글로벌 상태관리 최적화 및 정적 코드 클린업을 포함한 리팩토링/최적화 작업

Working directory: d:/apps/Disability_Weekly_Activity_Record_Management
Integrity mode: development

## Requirements

### R1. activityPlans 데이터 모델 일원화 및 조회 폴백 제거 (3·4단계)
- **3단계 마이그레이션**: `scripts/migrate-activity-plans-execute.ts` 스크립트를 실행하여 데이터베이스에 남아있는 기존 반 공통 계획(beneficiaryId 없음, group 있음) 데이터를 해당 계획틀의 이용자별 계획 문서로 안전하게 펼쳐(fan-out) 저장하고 기존 반 공통 문서를 제거합니다. (단, 매칭 멤버가 없는 고아 문서는 영향 분석에 맞춰 보존)
- **4단계 폴백 로직 제거**: 데이터 마이그레이션이 보장된 후, 아래 파일들에서 불필요해진 `!beneficiaryId` 폴백 조회 분기 및 `__legacy__` 템플릿 처리 로직을 완전히 걷어내고 이용자별 일정 데이터만을 신뢰하여 동작하도록 코드를 단순화합니다.
  - src/components/employee/TodayDashboard/BeneficiaryList.tsx
  - src/components/admin/ActivityPlan/ActivityPlanCalendar.tsx
  - src/hooks/useActivityPlanManager.ts

### R2. 바우처 검증 메뉴 진입점 라벨 정합성 개선
- src/components/admin/ActivityRecordModal.tsx 파일의 "바우처 결제 메뉴로 이동" 버튼 라벨이 실제 라우팅 목적지인 "바우처 대조 검수(삭제 예정)"(/admin/voucher-verification) 화면과 일치하도록 정비합니다. (예: 라벨을 "바우처 대조 검수 메뉴로 이동" 또는 이와 유사하게 직관적으로 일치화)

### R3. Zustand 글로벌 상태 구독 최적화 검토
- Zustand 스토어(src/store/ 하위 스토어 등)를 호출하는 컴포넌트들을 조사하여, 스토어 전체를 구독하여 불필요한 리렌더링을 유발하는 대신 필요한 상태만을 셀렉터 형태(예: `useThemeStore(state => state.theme)`)로 개별 구독하고 있는지 확인 및 최적화합니다.

### R4. 정적 코드 클린업 및 검증 파이프라인 통과
- 프로젝트 전반의 미사용 코드, 타입 경고 등을 정리하고 린트 및 빌드를 완벽하게 통과하도록 보장합니다.

## Acceptance Criteria

### 1. 데이터 모델 및 폴백 제거
- `scripts/migrate-activity-plans-execute.ts` 실행을 통해 정상적으로 fan-out 마이그레이션이 완료되고 백업 JSON이 생성되어야 함.
- `BeneficiaryList.tsx`, `ActivityPlanCalendar.tsx`, `useActivityPlanManager.ts` 소스코드 내에서 `!beneficiaryId`, `!p.beneficiaryId` 등 반 공통 일정으로 폴백하여 조회하는 로직이 완전히 삭제되어야 함.

### 2. UI 정합성 및 상태 관리
- `ActivityRecordModal.tsx` 내 "바우처 결제 메뉴로 이동" 라벨이 목적지 화면을 설명하는 "바우처 대조 검수"에 맞춰 직관적으로 변경되어야 함.
- Zustand 스토어 구독부에서 셀렉터 형태를 올바르게 준수하고 있어야 함.

### 3. 빌드 및 테스트 품질
- `npm run lint` 실행 시 경고(warnings) 및 에러(errors)가 0건이어야 함.
- `npm run type-check` (`npx tsc --noEmit`) 실행 시 타입 오류가 발생하지 않아야 함.
- `npm run build` 빌드 시 번들 크기 경고나 오류 없이 성공적으로 완료되어야 함.
- `npm run test` 실행 시 모든 단위 테스트가 에러 없이 100% 통과해야 함.
