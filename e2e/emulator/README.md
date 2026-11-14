# 에뮬레이터 기반 E2E (Emulator Auth)

Firebase **Auth/Firestore 에뮬레이터**로 실제 인증 파이프라인(로그인 → Custom Claims → `firestore.rules` → AuthGuard 라우팅 → 실데이터 렌더)을 통과하는 E2E 스위트.
기존 `e2e/*.spec.ts`(mock 인증, `VITE_E2E_MOCK`)와 별개이며, 그쪽은 비로그인 화면·UI 검증 전용으로 유지된다.

## 실행

```bash
npm run test:e2e:emulator
```

`firebase emulators:exec`가 에뮬레이터 수명주기를 관리한다. 요구 사항: Java(JDK), `firebase-tools`(devDependency 아님 — `npx firebase` 글로벌/캐시 사용).
`playwright test --config playwright.emulator.config.ts`를 단독 실행하면 globalSetup이 에뮬레이터 부재를 감지하고 안내 메시지와 함께 실패한다.

## 구조

| 파일 | 역할 |
|---|---|
| `constants.ts` | demo 프로젝트 ID(`demo-e2e-disability`), 포트, 시드 계정/기관/이용자 상수 |
| `seed.ts` | Admin SDK로 에뮬레이터 초기화 후 시드. **Custom Claims(role/orgId) 설정 필수** — rules가 `request.auth.token.*`로 검증 |
| `global-setup.ts` | 에뮬레이터 기동 확인 + 시드 실행 |
| `helpers.ts` | `signInAs(page, 'admin' \| 'employee')` — `window.__E2E__.signIn`으로 팝업 없이 로그인 |
| `auth-roles.spec.ts` | 역할별 로그인/라우팅 가드/로그아웃 |
| `core-data.spec.ts` | 시드 데이터가 rules를 통과해 관리자/지원사 화면에 렌더되는지 |

## 동작 원리

- `playwright.emulator.config.ts`의 webServer env가 `VITE_USE_EMULATORS=true` + **demo 프로젝트 ID로 Firebase 설정을 덮어써** 운영 백엔드 접근을 원천 차단한다 (Vite는 OS 환경변수를 `.env`보다 우선).
- `src/lib/firebase.ts` · `src/lib/firebaseAuth.ts`가 이 플래그를 보고 `connectAuthEmulator`/`connectFirestoreEmulator` 등을 호출하고 `window.__E2E__` 로그인 헬퍼를 노출한다. 프로덕션 빌드에서는 조건이 상수 false라 **전부 번들에서 제거**된다(빌드 후 grep으로 확인됨).
- 로그인은 Google 팝업 대신 에뮬레이터에 시드된 이메일/비밀번호 계정을 쓴다(에뮬레이터는 프로바이더 활성화 여부를 검증하지 않음).

## 주의 (과거에 실제로 깨졌던 지점)

1. **`firebaseAuth.ts`(경량 진입)에도 connectAuthEmulator가 필요하다.** main.tsx가 firebase.ts보다 먼저 firebaseAuth.ts를 평가하는데, 로그인된 상태로 새로고침하면 세션 복원 네트워크 호출이 즉시 나간다. 한쪽에만 연결하면 `auth/emulator-config-failed`.
2. **`window.__E2E__`는 정적 import로 등록한다.** 동적 `import('firebase/auth')`는 Vite dev 서버가 신규 의존성 재최적화로 페이지를 강제 리로드시켜 테스트가 무더기로 깨진다.
3. `signInAs`는 일시적 실패(컨텍스트 파괴, `auth/network-request-failed`)에 한해 재시도한다 — 콜드 스타트 직후 병렬 워커 때문.
4. 시드의 `yearMonth`는 실행 시점 로컬 기준 — `classMatchings`가 당월이어야 지원사 화면에 이용자가 보인다.
5. **로그인 직후 페이지가 통째로 다시 로드되면 먼저 `public/sw-purge.js`를 의심할 것.** 2026-11-14까지 이 스크립트는 `sw_purge_v`가 없는 브라우저, 즉 매 테스트의 빈 컨텍스트에서 **무조건** 1초 뒤 `location.reload()`를 불렀다. 로그인과 리다이렉트가 1초 안에 끝나면 리로드가 대시보드에서 터져, 직후의 `page.evaluate`(`readDoc`·`signOut`)가 `Execution context was destroyed`로 재시도 3회 모두 실패했다(실패 스냅샷은 main.tsx 부팅 화면 "로딩 중..."). 지금은 서비스워커가 제어하는 페이지일 때만 새로고침한다(`src/__tests__/swPurge.test.ts`). 원인을 찾을 때는 `page.addInitScript`로 `beforeunload`에서 `new Error().stack`을 찍으면 리로드를 부른 파일과 줄이 바로 나온다.

## 시드 계정

| 역할 | 이메일 | 비밀번호 |
|---|---|---|
| admin | `admin@e2e.test` | `e2e-Admin!234` |
| employee | `employee@e2e.test` | `e2e-Employee!234` |

기관 `e2e-org`(승인됨), 이용자 홍길동·김이음(A반), 반편성은 employee에게 배정.

## 확장 가이드

- 새 플로우 스펙은 이 디렉터리에 `*.spec.ts`로 추가하면 자동 포함된다.
- **쓰기 테스트**는 시드 데이터를 변경하므로, 다른 테스트가 그 데이터에 의존하지 않게 자기 전용 문서를 만들거나 시드에 전용 데이터를 추가할 것 (워커가 병렬 실행됨).
- **공유 시드 계정의 상태(재직·역할 등)를 바꾸는 테스트를 쓰지 말 것.** 예전 `staff-handover.spec.ts` 가 지원사(박지원)를 퇴사 처리해, 그 뒤에 도는 지원사 화면 테스트(core-data · record-modal-a11y · auth-roles)가 퇴사자 상태를 보고 깨졌다. CI(워커 1개·파일 이름순)에서는 이 스펙이 맨 마지막이라 드러나지 않았고 `--repeat-each=3 --workers=2` 에서만 재현됐다(2026-11-14). 지금은 전용 직원·반 매칭을 시드한다(`staff-handover.setup.ts`).
- **`--repeat-each` 에서는 같은 파일의 사본이 다른 워커에서 동시에 돈다.** 전용 시드를 사본끼리 나눠 써야 하면 `test.info().repeatEachIndex` 를 ID 에 붙일 것(`staff-handover.fixture.ts` 참고).
- **`beforeAll` 로 전용 시드를 만드는 스펙은 파일 맨 위에 `test.describe.configure({ mode: 'default' })` 를 둘 것.** `fullyParallel: true` 아래서는 한 파일의 테스트가 워커별로 쪼개지고 `beforeAll`/`afterAll` 이 **워커마다** 실행된다 → 먼저 끝난 워커의 `afterAll` 이 아직 실행 중인 다른 워커의 시드를 지운다. `mode: 'default'` 는 그 파일만 한 워커에서 순차 실행하며, `serial` 과 달리 앞 테스트가 실패해도 뒤 테스트를 건너뛰지 않는다.
- **화면 좌표에 의존하는 클릭을 피할 것.** 기본 `click()` 은 요소 중앙을 누르는데, 달력 셀처럼 안에 버튼(이용자 칩)이 깔린 요소는 중앙이 그 버튼에 걸릴 수 있고 칩 높이는 폰트 메트릭에 따라 OS 마다 다르다. 실제로 로컬(Windows)에서는 통과하고 리눅스 CI 에서만 재시도 3회가 전부 깨진 적이 있다(2026-08-01) → `click({ position })` 으로 여백을 집거나 역할·라벨로 정확한 대상을 잡을 것.

## 알려진 flake

- ~~`refactor-smoke.spec.ts:64` 통계분석 `4h` — 워커 2개(=CI 러너와 같은 조건)에서 1차 실패 후 재시도 통과가 재현된다(2026-08-01 관측).~~ **해소(2026-08-06).** 원인은 공유 시드 경합이 아니라 **파일 전용 시드의 워커 간 경합**이었다 — `fullyParallel` 아래서 `beforeAll`/`afterAll` 이 워커마다 돌아, 먼저 끝난 워커의 `afterAll` 이 아직 실행 중인 다른 워커의 시드를 지웠다. 해당 스펙들을 `test.describe.configure({ mode: 'default' })` 로 한 워커에 묶어 해결(위 확장 가이드 참고).
- Functions까지 검증하려면 `cd functions && npm run build` 후 npm 스크립트의 `--only`에 `functions`를 추가 (현재 앱은 functions 에뮬레이터(5001)에 연결만 해두고 띄우지는 않음).
