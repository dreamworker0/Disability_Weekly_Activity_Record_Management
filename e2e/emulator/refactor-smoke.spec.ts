/**
 * 2026-07-02 리팩토링 스윕 런타임 스모크 — 에뮬레이터.
 *
 *  (1) superAdmin 서비스 대시보드가 마운트 후 재조회 루프에 빠지지 않는지
 *      (수정 전: loadAllStats deps에 렌더마다 새 객체가 들어가 fetch→setState→재렌더 무한 반복.
 *       에뮬레이터에서는 캐시 문서가 없어 매 반복마다 '[Dashboard] 캐시 문서가 없습니다' 로그가
 *       찍히므로, 이 로그 횟수가 안정화 후 더 늘지 않는 것으로 루프 소멸을 판정한다.)
 *  (2) 통계분석 탭이 델타 캐시 경로(getActivityRecordsByMonth)로 전환된 뒤에도
 *      활동시간 합계를 정확히 집계하는지 (전용 시드 2건 × 2h = 4h)
 *  (3) 활동기록 달력에서 셀 클릭 → 이용자 선택 팝오버 → 기록 모달까지
 *      (useCallback으로 참조 고정한 handleCellClick/openModal 경로) 동작하는지
 *
 * 전용 시드(superadmin 계정·스모크갑 이용자·활동기록 2건)는 beforeAll/afterAll에서
 * 별도 tsx 프로세스로 만들고 정리한다 — 공유 시드(홍길동/김이음) 오염 없음.
 */
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gotoWithRetry, signInAs, signInWithCredentials } from './helpers';

const SMOKE_SUPERADMIN = { email: 'superadmin@e2e.test', password: 'e2e-Super!234' };

const now = new Date();
const yearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

// firebase-admin 을 playwright 로더에서 import 하면 gaxios→uuid(ESM override) 링킹이 깨지므로,
// 시드/정리는 별도 tsx 프로세스로 실행한다.
function runAdminScript(fileName: string) {
    const script = fileURLToPath(new URL(`./${fileName}`, import.meta.url));
    execFileSync('npx', ['tsx', script], { stdio: 'inherit', shell: true });
}

// 이 파일의 세 테스트는 beforeAll 이 만든 전용 시드 하나를 공유하고 afterAll 에서 지운다.
// 프로젝트 기본값인 fullyParallel 아래서는 파일 안 테스트가 워커별로 쪼개지고 beforeAll/afterAll
// 은 **워커마다** 돌기 때문에, 먼저 끝난 워커의 afterAll 이 아직 실행 중인 다른 워커의 시드를
// 지운다. (2026-08-06: 통계분석 테스트가 삭제된 시드를 읽어 0h 로 실패. 그 전부터 '알려진
// flake'로 재시도에 흡수되고 있었다 — README '알려진 flake' 참고)
// mode 'default' 로 되돌려 파일 전체를 한 워커에서 순차 실행한다. serial 과 달리 앞 테스트가
// 실패해도 뒤 테스트를 건너뛰지 않아, 실패 하나가 나머지의 신호를 가리지 않는다.
test.describe.configure({ mode: 'default' });

test.beforeAll(() => {
    runAdminScript('refactor-smoke.setup.ts');
});

test.afterAll(() => {
    runAdminScript('refactor-smoke.teardown.ts');
});

test('superAdmin 서비스 대시보드가 재조회 루프 없이 1회 로드로 안정화된다', async ({ page }) => {
    // 대시보드 훅의 '캐시 문서 없음' 안내 로그 횟수 = loadAllStats 실행 횟수 프록시
    let seedAttempts = 0;
    page.on('console', (msg) => {
        if (msg.text().includes('캐시 문서가 없습니다')) seedAttempts++;
    });

    // signInAs 는 시드 계정(admin/employee) 전용이라 superAdmin 은 자격증명 로그인 헬퍼를 쓴다
    await signInWithCredentials(page, SMOKE_SUPERADMIN.email, SMOKE_SUPERADMIN.password);
    await page.waitForURL(/\/super-admin/, { timeout: 20000 });

    await expect(page.getByRole('heading', { name: '서비스 운영 대시보드' })).toBeVisible({ timeout: 20000 });

    // 초기 로드(+StrictMode 이중 마운트)가 끝나길 기다린 뒤 횟수를 고정하고,
    // 6초를 더 기다려도 늘지 않아야 한다 (수정 전 루프에서는 수 초에 수십 회씩 증가).
    await page.waitForTimeout(4000);
    const settled = seedAttempts;
    expect(settled).toBeGreaterThanOrEqual(1);
    expect(settled).toBeLessThanOrEqual(4);
    await page.waitForTimeout(6000);
    expect(seedAttempts).toBe(settled);
});

test('통계분석 탭이 월 활동시간을 기록지 기준으로 집계한다 (전용 시드 2건×2h)', async ({ page }) => {
    await signInAs(page, 'admin');
    await gotoWithRetry(page, '/admin/analytics');

    // 라벨 문구 대신 testId 로 값 요소를 집는다 — 문구는 바뀌고(2026-08 '총 기록된 활동 시간'
    // → '총 활동시간'), 같은 문구가 아래 안내문에도 들어가 strict mode 충돌이 날 수 있다.
    const valueEl = page.getByTestId('stat-total-activity-hours');
    await expect(valueEl).toBeVisible({ timeout: 20000 });

    // 2026-08: 통계 활동시간이 월간 활동 기록지와 같은 계산기를 쓰도록 통일됐다
    // (활동기록이 없는 날은 계획으로 대체, 결석일은 0). 그래서 이 화면의 합계에는 전용 시드
    // 4h 외에 **다른 스펙이 만든 계획**도 들어올 수 있어 정확히 4h 로 고정할 수 없다.
    // 집계가 죽지 않았다는 신호로 '4h 이상'만 본다(0h 회귀는 그대로 잡힌다).
    const valueText = await valueEl.textContent({ timeout: 20000 });
    const hours = Number.parseFloat((valueText ?? '').replace(/[^\d.]/g, ''));
    expect(hours).toBeGreaterThanOrEqual(4);
});

test('활동기록 달력: 셀 클릭 → 이용자 선택 팝오버 → 기록 모달이 열린다', async ({ page }) => {
    await signInAs(page, 'admin');
    await gotoWithRetry(page, '/admin/activity-records');

    // 시드 기록이 없는 빈 날짜 셀(당월 10일 이후 첫 평일)을 클릭해 팝오버를 연다.
    // 달력은 평일만 그리므로 10일을 고정하면 10일이 주말인 달(예: 2026-10)엔 셀이 없어
    // 결정적으로 실패한다. 전용 시드 기록은 5·6일이라 10~12일과 겹치지 않는다.
    // 셀 여백(좌상단 패딩)을 콕 집어 누른다 — 셀 안에는 이용자 칩(button)이 깔리고
    // handleCellClick 은 버튼 위 클릭이면 팝오버를 열지 않고 반환한다(칩은 곧바로 그 사람의
    // 기록 모달을 연다). 기본 click() 은 셀 중앙을 누르므로, 칩 높이가 폰트 메트릭에 따라
    // 달라지는 리눅스 CI 에서는 중앙이 칩에 걸려 팝오버가 열리지 않았다.
    let day = 10;
    while ([0, 6].includes(new Date(now.getFullYear(), now.getMonth(), day).getDay())) day++;
    const cell = page.getByLabel(`${yearMonth}-${String(day).padStart(2, '0')} 활동 기록 추가`);
    await expect(cell).toBeVisible({ timeout: 20000 });
    await cell.click({ position: { x: 3, y: 3 } });

    await expect(page.getByText('이용자 선택')).toBeVisible({ timeout: 10000 });

    // 반편성된 공유 시드 이용자(홍길동)로 기록 모달 진입
    await page.getByRole('button', { name: /홍길동/ }).first().click();
    await expect(page.getByText('활동 기록 정보')).toBeVisible({ timeout: 10000 });
});
