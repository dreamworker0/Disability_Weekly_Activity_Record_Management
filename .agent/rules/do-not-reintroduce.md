---
description: 과거 장애·비용 사고로 제거된 것들의 재도입 금지 목록. 리팩토링·의존성 정리·"기능 복구" 요청 시 반드시 대조한다.
---

# ⛔ 재도입 금지 목록 (Do Not Reintroduce)

과거에 실제 장애·비용 폭증·보안 문제를 일으켜 **의도적으로 제거된 것들**의 목록이다.
리팩토링 중 "빠진 것 같은 코드"를 복원하거나, 라이브러리를 업그레이드·추가하거나,
사용자가 "예전의 그 기능 다시 만들어줘"라고 요청할 때 **이 표를 먼저 대조한다**.

> 실제 사례: 2026-07 광범위 리팩터 커밋이 아래 4번(`minInstances: 1`)을 "정리" 명목으로
> 재도입해 Cloud Run 상시 워밍 비용이 되살아난 적이 있다. 제거된 코드는 버그가 아니라 결정이다.

| # | 재도입 금지 항목 | 제거 시점·사유 | 대안 / 증거 위치 | 검증 |
|---|----------------|---------------|-----------------|------|
| R1 | **html2canvas / html2pdf.js 등 DOM 캡처 PDF 다운로드** | 2026-06-27 제거 — 비트맵 PDF가 수십 MB로 비대, oklch 색·rowSpan 잘림 | 네이티브 인쇄(`window.print()` + `PrintViewShell.tsx`). "PDF 다운로드" 요청은 인쇄 대화상자의 "PDF로 저장"으로 안내 → [add-print-view](../skills/add-print-view/SKILL.md) | [eslint](../../eslint.config.js) `no-restricted-imports` · [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R2 | **vite-plugin-pwa `includeAssets` 옵션** | 2026-06-12 SW 평가 실패 장애 — `globPatterns`와 중복 프리캐시 리비전 생성 | `globPatterns`가 이미 svg·png를 프리캐시함 (`vite.config.js` 주석 참고). 빌드 후처리 플러그인 추가 시 `dist/sw.js`의 중복 항목 검사 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R3 | **Firestore 강제 롱 폴링** (`experimentalForceLongPolling`) | 2026-06-11 제거 — WebChannel 정상 환경에서 불필요한 성능 저하 | 기본 자동 감지 사용. 특정 네트워크 이슈는 개별 진단 후 처리 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R4 | **`ocrDocument`의 `minInstances: 1`** | 2026-06-27 제거 — 상시 워밍 512MiB 인스턴스가 월 청구액의 87.5% 차지 | `minInstances: 0` 유지 (`functions/src/api/ocrDocument.ts` 주석). OCR 첫 호출 콜드스타트 2~4초는 허용된 트레이드오프 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R5 | **`functions/`의 firebase-admin v14 업그레이드** | firebase-functions peer가 `^11\|\|^12\|\|^13`까지만 지원 | functions는 ^13 유지. **root(devDependencies)는 14 가능** (peer 충돌 없음, 이미 14.1) | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R6 | **원본 `xlsx` 패키지** | SheetJS가 npm 발행 중단 — 보안 패치 없음 | 패치된 미러 `@e965/xlsx` 사용 (API 동일). 신규 import도 미러로 | [eslint](../../eslint.config.js) `no-restricted-imports` · [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R7 | **functions에 `googleapis` 추가** | 미사용으로 제거됨 (전이 취약점·번들 비대) | 필요한 개별 `@google-cloud/*` 클라이언트만 추가 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R8 | **`computeDashboardStats` 스케줄 빈도 상향** (시간당 등) | 시간당 대시보드 풀스캔이 Firestore 읽기 폭증 주범 → `every 6 hours`로 완화 (`computeDashboardStatsScheduler.ts`) | 현행 스케줄 유지. 실시간성이 필요하면 델타 캐시 방식으로 설계 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R9 | **자체 구현 오프라인 쓰기 큐** | 2026-06-06 죽은 큐(`offlineSync.ts` 등) 제거 — 실사용 경로 없음 | Firestore 네이티브 오프라인 퍼시스턴스 + `useRetry().runWithRetry` + `OfflineBanner` 유지 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R10 | **활동기록 시간 입력의 `<input type="time">` + onChange 직접 저장** | 2026-07-29 제거 — 시(hour)만 입력된 중간 상태에서 브라우저가 넘기는 `''`가 그대로 저장되어 기존 시간이 지워지고, 폴백 체인이 다시 걸려 키보드 입력 자체가 불가능했다(기관 제보). 키스트로크당 Firestore 쓰기 1건 + 저장 토스트도 함께 발생 | [SlotTimeInput.tsx](../../src/components/admin/ActivityRecord/Editable/SlotTimeInput.tsx) 사용 — 편집 중 draft 유지, 완전한 `HH:MM`만 커밋. 저장 가드는 `isCompleteTime`(`src/lib/activityRecordTime.ts`)로 훅에서 이중 방어 | [SlotTimeInput.test.tsx](../../src/__tests__/components/SlotTimeInput.test.tsx) |
| R11 | **`react-hot-toast`** | 2026-07-29 제거 — 앱이 `<Toaster />`를 마운트하지 않아 `toast.*` 호출이 **아무것도 렌더하지 않는 무음 no-op**이었다. 32곳이 이 상태로 방치돼 저장 성공·실패 알림이 전혀 뜨지 않았다(반별 매칭 저장에서 발견). 문서 지침 자체가 이 라이브러리를 권하고 있어 계속 재생산됐다 | 컴포넌트·훅은 `useToast()`, React 트리 밖은 [`lib/notify.ts`](../../src/lib/notify.ts)의 `toast`. 실제 렌더는 `useToastStore` + `ToastProviderWrapper` 한 쌍뿐이다. 반복 알림은 `{ key }`로 교체 → [coding-conventions §5.5](coding-conventions.md) | [eslint](../../eslint.config.js) `no-restricted-imports` · [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R12 | **`groups` 컬렉션 클라이언트 모듈** (`lib/firestore/groups.ts`, `types/group.ts`) | 2026-08-15 제거 — 호출부가 **하나도 없는** 죽은 코드였다. 실제 '반'은 `organizations.beneficiaryGroups`(이름 배열) + `classMatchings.group`(이름 문자열)으로 돌아간다. 특히 `deleteGroup`은 참조 검사 없는 맨 삭제라, 살아나면 ADR-0013이 막은 것과 같은 고아를 만든다 | 반 관련 작업은 `classMatchings`·`organizations.beneficiaryGroups` 경로를 쓴다. `firestore.rules`·인덱스·`db-export` 목록은 **과거 데이터 보호를 위해 남겨 뒀다** — 컬렉션이 비었음을 확인한 뒤 함께 정리 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R13 | **클라이언트에서 `organizations.inviteCode` 직접 쓰기** (`updateDoc(org, { inviteCode })`) | 2026-08-23 제거 — 초대코드는 "아는 사람은 누구나 그 기관 멤버가 된다"는 **단일 자격증명**이고, `joinOrganization` 의 조회가 `where inviteCode == code, status == approved, limit(1)` 이라 **같은 코드를 가진 기관이 둘이면 어느 쪽이 잡힐지 보장이 없다**. 기관 admin 이 값을 정할 수 있으면 남의 기관 코드와 같은 값으로 자기 기관을 덮어써(초대코드 스쿼팅) 그 기관에 가입하려는 직원을 자기 기관으로 끌어올 수 있었다 — 그 직원이 등록하는 이용자 민감정보가 공격자 테넌트에 쌓이고, 피해 기관에는 "직원 가입이 안 된다"로만 보인다 | 재발급은 `regenerateInviteCode` 콜러블만. 값은 서버가 `crypto.randomInt` 로 만들고 중복을 **트랜잭션 안에서** 확인한다. `firestore.rules` 의 organizations admin update 차단 목록에 `inviteCode` 가 있고, `tests/firestore-rules/organizations.test.ts` 가 admin 차단·superAdmin 허용을 고정한다. 클라이언트에는 초대코드 생성 함수가 **더 이상 없다**(R15) | [organizations.test.ts](../../tests/firestore-rules/organizations.test.ts) |
| R14 | **`joinOrganization` 의 "admin 이 없으면 admin" 자동 선출** (`hasAdmin ? 'employee' : 'admin'`) | 2026-08-23 제거 — **직원 → 관리자 권한 상승 경로**였다. 기관의 유일한 admin 이 계정을 탈퇴하면 `onUserDelete` 가 role·organizationId 를 비워 '멤버는 있는데 admin 은 없는' 상태가 생기고, 초대코드를 아는 사람이 자기 users 문서를 `{ organizationId: null, role: 'employee' }` 로 바꿨다가(rules 가 '기관 나가기'로 허용) 재가입하면 admin 이 됐다. 전직 직원·외부인도 동일 | 조건은 `membersSnap.empty`(멤버 0명인 기관의 첫 가입자) 하나다 — 가입이 한 번 일어나면 되돌릴 수 없어 승격 창이 닫힌다. **admin 이 없어진 기관이 스스로 복구하지 못하는 것은 의도된 것**이고, `superAdmin` 이 role 을 지정해 복구한다(그 가입은 WARNING + Sentry 경고로 남는다). 경계는 `functions/src/__tests__/joinOrganizationRoleElection.test.ts` 가 고정한다(실제 핸들러 호출, CI 포함). `joinOrganization.emulator.test.ts` 는 로직을 복제한 미러이므로 **조건을 바꾸면 양쪽을 같이** 고쳐야 한다 → [role-based-access §2.1](role-based-access.md) | [joinOrganizationRoleElection.test.ts](../../functions/src/__tests__/joinOrganizationRoleElection.test.ts) |
| R15 | **초대코드를 `Math.random()` 으로 만들기** / 클라이언트에서 만들기 (`generateInviteCode()`) | 2026-08-23 제거 — 초대코드는 그 기관의 이용자 민감정보 전체를 여는 단일 자격증명인데, ① `Math.random()` 은 CSPRNG 가 아니라 출력 몇 개로 V8 내부 상태를 복원해 **다른 기관에 발급될 코드를 예측**할 수 있고(Cloud Functions 인스턴스는 재사용된다), ② **중복 검사가 없어** 같은 코드가 두 기관에 발급되면 `joinOrganization` 의 `limit(1)` 이 어느 기관을 돌려줄지 보장되지 않아 공격자 없이도 직원이 남의 기관으로 가입했다 | 발급은 서버 한 곳 — [`functions/src/utils/inviteCode.ts`](../../functions/src/utils/inviteCode.ts) 의 `generateInviteCodeCandidate`(`crypto.randomInt`) + `allocateInviteCode`(**트랜잭션 안에서** 중복 확인). 호출 경로는 `approveOrganization`(수동 승인) · `autoApproveOrgApplication`(자동 승인) · `regenerateInviteCode`(재발급) 셋뿐이다. 길이 6·혼동문자 제외 알파벳은 `__tests__/inviteCode.test.ts` 가 고정한다(`Math.random` 스텁으로 CSPRNG 경로까지 확인). 발급 시 `inviteCodeFields()` 로 `inviteCode` + `inviteCodeIssuedAt` 을 **항상 함께** 쓴다 — 코드만 갱신되고 시각이 옛 값으로 남으면 직원 관리 화면이 코드 나이를 잘못 알려 준다. 두 필드 모두 `firestore.rules` 에서 테넌트 쓰기가 막혀 있다 | [inviteCode.test.ts](../../functions/src/__tests__/inviteCode.test.ts) · [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R16 | **미활성 기관 리마인드 알림톡** (`sendInactiveOrgAlimtalkScheduled` 스케줄러 · `sendBulkReminder` onCall · `sendReminderAlimtalk` 헬퍼 · `reminderDedup` 가드 · organizations `status+createdAt ASC` 인덱스) | 2026-09-02 제거 — **기능 자체를 쓰지 않기로 한 결정**이다(장애가 아니다). 승인 후 관리자 등록을 하지 않은 기관에 평일 14:00 스케줄러가 주 1회 알림톡을 보냈다. 제거 시점 실측으로 **발송량은 0건**이었다(대상이 `status==approved` + `createdAt` 이 지난주 + 멤버 0명 이라 기관당 최대 1회이고, 신규 승인 기관이 없었다 — 08-24·08-31 실행 모두 "성공 0, 실패 0"). `sendBulkReminder` 는 superAdmin onCall 로 등록만 되고 **호출하는 UI 가 없던 orphan** 이었다 | 온보딩 안내가 다시 필요해지면 **스케줄 발송이 아닌 경로**로 설계한다(승인 화면의 수동 발송 등). 미활성 기관 **목록**(슈퍼관리자 → 기관 관리)은 그대로 남아 있어 현황 파악에는 영향이 없다. 승인·반려 알림톡(`sendManualApprovalAlimtalk`·`sendManualRejectionAlimtalk`)과 신규 신청 알림(`notifyNewApplication`)은 계속 동작한다. `system/alimtalkLogs/inactiveOrg/*` 와 기관별 dedup 문서는 **지우지 않았다** — 과거 발송 이력이라 남겨 둔다 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R17 | **`storage.rules` 의 `organizations/{orgId}/**` write 를 클라이언트에 여는 것** (`isOrgMember(orgId)` 등) | 2026-09-05 닫음 — 그 경로의 파일은 superAdmin 이 승인 심사에 쓰고 `autoApproveOrgApplication` 트리거가 OCR 하는 **증빙**인데, write 가 `isOrgMember(orgId)` 여서 **같은 기관 employee 가 심사 대상 파일을 자기 파일로 교체**할 수 있었다(승인 우회는 아니다 — 트리거는 onCreate 뿐. 증빙 위조·심사자료 오염 문제다) | `allow write: if false`. 실제 쓰기는 `functions/src/api/submitOrgApplication.ts`(생성)와 `functions/src/scheduler/cleanupCertificateImages.ts`(삭제) 둘뿐이고 **양쪽 다 Admin SDK** 라 규칙을 통과하지 않는다. 프론트에서 `firebase/storage` 를 import 하는 파일은 `src/lib/firebase.ts`(초기화)와 `src/components/common/FeedbackForm.tsx`(`feedbacks/` 경로) 둘뿐이다 — 즉 클라이언트 정상 경로가 **없다**. 경계는 [`tests/firestore-rules/storage.test.ts`](../../tests/firestore-rules/storage.test.ts) 가 고정한다. 신청 화면이 다시 직접 업로드를 하게 되면 조건을 **명시적으로** 되살린다 | [storage.test.ts](../../tests/firestore-rules/storage.test.ts) · [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |
| R18 | **`functions` 의 `ts-deepmerge` override** (취약점 회피용 `"ts-deepmerge": "^8.0.0"`) | 2026-09-15 넣지 않기로 결정 — Dependabot 보안 알림(GHSA, medium: *Prototype Method Override leads to DoS*, 취약 `<8.0.0`)을 닫으려면 8.0.0 이 유일한 패치인데, **호환되는 안전 버전이 존재하지 않는다.** `ts-deepmerge` 는 3.x 에서 default export 를 없애고 named `merge` 로 바꿨고, `firebase-functions-test@3.5.0`(최신·업스트림 미대응)은 여전히 `ts_deepmerge_1.default(...)` 를 호출한다(`lib/cloudevent/generate.js:51`). override 를 넣으면 CloudEvent 생성이 `undefined is not a function` 으로 깨지는데, **현재 functions 테스트가 그 경로를 하나도 밟지 않아 초록으로 통과하며 잠복한다** — 이 저장소가 반복해 경계해 온 false-green | 위험을 수용한다. `firebase-functions-test` 는 devDependency(`scope=development`)라 프로덕션 번들에 없고, `ts-deepmerge` 입력이 개발자가 쓴 테스트 픽스처뿐이라 실제 도달 경로가 없다. Dependabot 알림 #1 은 `no_bandwidth` 로 dismiss 했다(사유 기록 포함). **업스트림이 `ts-deepmerge` 를 올리면 해제**하고 그때 override 없이 자연 해소된다 | [doNotReintroduce.test.ts](../../src/__tests__/doNotReintroduce.test.ts) |

---

## 운영 원칙

- **항목 추가**: 장애·비용·보안 사고로 무언가를 제거했다면, 같은 커밋/PR에서 이 표에 행을 추가한다.
  가능하면 제거 지점 코드에도 한 줄 주석을 남긴다 (R2·R4처럼 — 표와 코드 주석 이중 방어).
- **검증 열을 비워 두지 않는다.** 산문 규칙은 그것을 읽은 사람에게만 작동한다 — 실제로
  2026-07 리팩터가 R4 를, 문서 지침 자체가 R11 을 계속 재생산했다. 새 항목을 넣을 때
  기계로 잡을 방법을 함께 만든다:
  | 항목의 성격 | 집행 수단 |
  |---|---|
  | 특정 패키지 import | `eslint.config.js` 의 `no-restricted-imports` |
  | 의존성 존재·버전, 설정값, 파일·심볼 존재 | [`src/__tests__/doNotReintroduce.test.ts`](../../src/__tests__/doNotReintroduce.test.ts) — **단정마다 R 번호를 주석으로** 달아 표와 함께 드리프트하게 한다 |
  | rules 동작 | `tests/firestore-rules/*.test.ts` 의 허용·거부 짝 |
  | 서버 동작 | `functions/src/__tests__/*.test.ts` (emulator 아닌 것 — CI 가 emulator 를 건너뛴다) |
  정말 기계로 잡을 수 없으면 검증 열에 `⚠️ 산문만 — 자동 검증 없음` 이라고 **명시**한다.
- **이 표의 항목을 지울 때**는 대응하는 테스트 단정도 함께 지운다. 테스트만 남으면 근거 없는
  실패가 되고, 표만 남으면 다시 산문으로 돌아간다.
- **항목 해제**: 전제가 바뀌어 재도입이 정당해지면(예: 업스트림 peer 지원 추가) 행을 삭제하지 말고
  ~~취소선~~ + 해제 사유·날짜를 남긴 뒤 다음 정리 때 제거한다.
- 이 목록은 [agents.md §1 Don'ts](../agents.md)의 연장이며, 충돌 해소 시 같은 우선순위 체계를 따른다.
