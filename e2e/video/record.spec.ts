// 소개 영상 장면 녹화 — 콘티의 S5~S11 을 실제 앱에서 순서대로 조작하며 찍는다.
// 실행: npm run video:record   (특정 장면만: npm run video:record -- -g S9)
//
// 각 장면은 로그인·페이지 이동을 마친 뒤부터 녹화한다. 산출물은 e2e/video/output/<장면>/ 에
// frames/(30fps 이미지 시퀀스) · stills/(고해상도 정지 화면) · markers.json(편집용 마커)으로 남는다.
// 장면은 앞 장면 결과를 이어받는다 (S6 에서 쓴 일지가 S7 대시보드에 뜬다). 단독 실행해도 동작한다.
//
// 마커 이름은 편집 프로젝트(D:\apps\모션이팩트모음 src/videos/weekly-activity/scenes)가 그대로 쓴다 — 바꾸면 편집도 함께 고친다.
import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { gotoWithRetry, signInWithCredentials } from '../emulator/helpers';
import { S5_FILL_PROGRAM, SCENE_CAST, VIDEO_USERS, type VideoUser } from './constants';
import { buildCalendar, buildVoucherExcelRows, videoNow, voucherExcelFileName } from './dataset';
import { runSeedCli } from './global-setup';
import { OUTPUT_DIR } from './paths';
import {
    CURSOR_INIT_SCRIPT,
    FrameRecorder,
    beat,
    clockShiftScript,
    cursorEnabled,
    hover,
    humanClick,
    humanType,
    sceneDir,
    scrollUntil,
    smoothScroll,
    still,
    useTouch,
} from './recorder';

test.describe.configure({ mode: 'serial' });

const sceneNow = videoNow();
const cal = buildCalendar(sceneNow);
/** 장면 시계가 실제 시각과 다르면 브라우저 시계를 장면 시계만큼 옮긴다 */
const fakeClock = Math.abs(sceneNow.getTime() - Date.now()) > 60_000;
if (fakeClock) {
    console.info(`[video] 장면 시계 ${sceneNow.toLocaleString('ko-KR')} 로 녹화합니다 (실제 시각 아님).`);
}

const DESKTOP = {
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
};
const MOBILE = {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
};

test.beforeEach(async ({ context }) => {
    if (cursorEnabled) await context.addInitScript(CURSOR_INIT_SCRIPT);
    if (fakeClock) await context.addInitScript(clockShiftScript(sceneNow.getTime() - Date.now()));
});

async function login(page: Page, user: VideoUser) {
    await signInWithCredentials(page, user.email, user.password);
    await page.waitForURL(user.role === 'admin' ? /\/admin/ : /\/employee/, { timeout: 30_000 });
}

/** 녹화 구간 — 시작 전에 커서를 화면 오른쪽 아래 쪽에 둔다. 끝나면 'end' 마커를 찍는다. */
async function recordScene(
    page: Page,
    id: string,
    pixelRatio: number,
    run: (dir: string, rec: FrameRecorder) => Promise<void>,
) {
    const dir = sceneDir(id);
    const viewport = page.viewportSize();
    if (viewport) await page.mouse.move(viewport.width * 0.7, viewport.height * 0.75);
    const recorder = new FrameRecorder(page, dir, pixelRatio);
    await recorder.start();
    try {
        await run(dir, recorder);
        await recorder.mark('end');
    } finally {
        const frames = await recorder.stop();
        console.info(`[video] ${id}: 프레임 ${frames}장 (${(frames / 30).toFixed(1)}초) → ${dir}`);
    }
}

/** 활동 기록지·통계 화면의 기준 월을 전월로 바꾼다 */
async function selectPrevMonth(page: Page, label: string) {
    const input = page.getByLabel(label);
    await input.fill(cal.prevYearMonth);
    await input.blur(); // 연도 칸이 선택된 채 화면에 남지 않게
}

test.describe('데스크톱 (관리자)', () => {
    test.use(DESKTOP);

    test('S5 계획 — 비어 있는 오후 계획을 채우면 X 가 O 로 바뀐다', async ({ page }) => {
        await login(page, VIDEO_USERS.admin);
        await gotoWithRetry(page, '/admin/activity-plans');
        const incomplete = page.getByRole('button', { name: '햇살 반 계획 입력' }).filter({ hasText: 'X' });
        await expect(incomplete).toBeVisible({ timeout: 30_000 });

        await recordScene(page, 'S5-plan', 1, async (dir, rec) => {
            // 배지는 저장 뒤 같은 자리에서 O 로 바뀐다 — 저장 전 위치를 'saved' 마커에도 쓴다
            const badgeBox = await incomplete.boundingBox();
            await rec.mark('calendar', badgeBox);
            await beat(page, 1800);
            await still(page, dir, '01-calendar');
            await humanClick(page, incomplete);

            const modal = page.locator('.glass-card').filter({ has: page.getByRole('heading', { name: /햇살반/ }) });
            await expect(modal).toBeVisible();
            await rec.mark('open', modal);
            await beat(page, 1500);
            await still(page, dir, '02-day-before');
            await humanClick(page, modal.getByRole('button', { name: '수정', exact: true }));

            const pmRow = modal
                .locator('div')
                .filter({ has: page.getByText('13:00~14:30', { exact: true }) })
                .filter({ has: page.getByPlaceholder('프로그램명') })
                .last();
            await rec.mark('edit', pmRow);
            await humanType(page, pmRow.getByPlaceholder('프로그램명'), S5_FILL_PROGRAM);
            await rec.mark('typed', pmRow);
            await beat(page, 900);
            await humanClick(page, modal.getByRole('button', { name: '전체 저장' }));

            await expect(incomplete).toHaveCount(0, { timeout: 15_000 });
            await rec.mark('saved', badgeBox);
            await beat(page, 2000);
            await still(page, dir, '03-calendar-after');
        });
    });
});

test.describe('모바일 (활동지원사)', () => {
    test.use(MOBILE);

    test('S6 기록 — 현장에서 일지를 쓰고 이번 달 요약을 본다', async ({ page }) => {
        useTouch(page);
        await login(page, VIDEO_USERS.employee);
        await gotoWithRetry(page, '/employee/today');
        const addRecord = page.getByRole('button', { name: `${SCENE_CAST.todayRecord} 기록 추가` });
        await expect(addRecord).toBeVisible({ timeout: 30_000 });

        await recordScene(page, 'S6-record', 3, async (dir, rec) => {
            await rec.mark('list', addRecord);
            await beat(page, 1500);
            await still(page, dir, '01-today-list');
            await humanClick(page, addRecord);
            await expect(page.getByText('활동 일지 작성')).toBeVisible();
            await rec.mark('modal');
            await beat(page, 1000);

            const nowButton = page.getByRole('button', { name: '지금', exact: true }).first();
            await rec.mark('now', nowButton);
            await humanClick(page, nowButton);
            await beat(page, 700);
            const content = page.getByPlaceholder(/당일 활동에 대한/);
            await rec.mark('typing', content);
            await humanType(page, content, '오전 원예활동 참여. 모종 옮겨심기를 끝까지 함께함.', 80);
            await beat(page, 800);
            await still(page, dir, '02-record-modal');
            await humanClick(page, page.getByRole('button', { name: '일지 등록 완료' }));
            await expect(page.getByText('활동 일지 작성')).toBeHidden({ timeout: 15_000 });
            await rec.mark('saved');
            await beat(page, 1500);
            await still(page, dir, '03-saved');

            await humanClick(page, page.getByRole('link', { name: '내 기록' }));
            const summary = page.getByText(/요약 \(일지 기준\)/);
            await expect(summary).toBeVisible({ timeout: 20_000 });
            await rec.mark('summary', summary);
            await beat(page, 2500);
            await still(page, dir, '04-my-summary');
        });
    });
});

test.describe('데스크톱 (관리자) — 확인·결제·정산', () => {
    test.use(DESKTOP);

    test('S7 연결 — 관리자 대시보드에 방금 쓴 일지가 뜬다', async ({ page }) => {
        if (fakeClock) runSeedCli('retime');
        await login(page, VIDEO_USERS.admin);
        await gotoWithRetry(page, '/admin/dashboard');
        const pending = page.getByRole('button').filter({ hasText: '검토 대기' }).first();
        await expect(pending).toBeVisible({ timeout: 30_000 });

        await recordScene(page, 'S7-dashboard', 1, async (dir, rec) => {
            await rec.mark('dashboard', page.getByText('검토 대기 기록', { exact: true }).first());
            await beat(page, 1800);
            await still(page, dir, '01-dashboard');
            // 맨 위 검토 대기 = 방금 S6 에서 쓴 일지. 모달은 열지 않는다(시간대별 화면이라 하루 일지가 비어 보인다).
            await hover(page, pending);
            await rec.mark('pending', pending);
            await beat(page, 2500);
            await still(page, dir, '02-new-record');
        });
    });

    test('S8 결제 — 결제승인 엑셀을 올린다', async ({ page }) => {
        // 업로드 전 상태로 되돌린다 (시드는 결제를 미리 넣어 두므로)
        runSeedCli('clear-vouchers');
        const excel = join(OUTPUT_DIR, voucherExcelFileName(cal.prevYearMonth));
        const rowCount = buildVoucherExcelRows(cal).length;

        await login(page, VIDEO_USERS.admin);
        await gotoWithRetry(page, '/admin/vouchers');
        const openUpload = page.getByRole('button', { name: /데이터 일괄 업로드/ });
        await expect(openUpload).toBeVisible({ timeout: 30_000 });

        await recordScene(page, 'S8-upload', 1, async (dir, rec) => {
            await rec.mark('page', openUpload);
            await beat(page, 1500);
            await still(page, dir, '01-before');
            await humanClick(page, openUpload);
            const dialogTitle = page.getByText('바우처 엑셀 데이터 일괄 업로드');
            await expect(dialogTitle).toBeVisible();
            const dropZone = page.getByText('클릭하여 파일 선택');
            await rec.mark('modal', dropZone);
            await beat(page, 900);
            await hover(page, dropZone);
            await beat(page, 500);
            await rec.mark('file', dropZone);
            await page.locator('#voucher-file-input').setInputFiles(excel);
            const total = page.getByText(`총 ${rowCount.toLocaleString()}건`);
            await expect(total).toBeVisible({ timeout: 20_000 });
            await rec.mark('preview', total);
            await beat(page, 1800);
            await still(page, dir, '02-preview');
            const save = page.getByRole('button', { name: '데이터 저장하기' });
            await rec.mark('save', save);
            await humanClick(page, save);
            await expect(dialogTitle).toBeHidden({ timeout: 60_000 });

            // 조회 월이 전월이 아니면 전월로 맞춘다
            const monthSelect = page.locator('select').filter({ has: page.locator(`option[value="${cal.prevYearMonth}"]`) }).first();
            if ((await monthSelect.count()) > 0 && (await monthSelect.inputValue()) !== cal.prevYearMonth) {
                await monthSelect.selectOption(cal.prevYearMonth);
            }
            const cards = page.getByText('결제 승인 건수');
            await expect(cards).toBeVisible({ timeout: 20_000 });
            await rec.mark('summary', cards);
            await beat(page, 2500);
            await still(page, dir, '03-summary');
        });
    });

    test('S9 대조 — 다른 곳 한 건만 짚어 준다', async ({ page }) => {
        await login(page, VIDEO_USERS.admin);
        await gotoWithRetry(page, '/admin/monthly-activity-report');
        await selectPrevMonth(page, '조회할 월 선택');
        const mismatchChip = page.getByRole('button', { name: /시간다름/ }).filter({ visible: true });
        await expect(mismatchChip).toBeVisible({ timeout: 30_000 });
        // 시드 계획대로 '검수 필요'는 한 명뿐이어야 한다 (좁은 화면용 목록이 숨은 채로 함께 렌더링된다)
        await expect(page.getByText(/검수 필요 \(/).filter({ visible: true })).toHaveCount(1);

        await recordScene(page, 'S9-reconcile', 1, async (dir, rec) => {
            await rec.mark('list', page.getByText(/모두 일치 \(/).filter({ visible: true }).first());
            await beat(page, 1800);
            await still(page, dir, '01-client-list');
            await scrollUntil(page, mismatchChip, { ratio: 0.5 });
            await rec.mark('chip', mismatchChip);
            await beat(page, 600);
            await hover(page, mismatchChip);
            await beat(page, 700);
            await humanClick(page, mismatchChip);
            const compare = page.getByText('활동 시간 ↔ 바우처 결제 비교');
            await expect(compare).toBeVisible({ timeout: 20_000 });
            await compare.scrollIntoViewIfNeeded();
            await rec.mark('compare', page.getByText(/결제 많음|활동 많음/).first());
            await beat(page, 2800);
            await still(page, dir, '02-compare');
        });
    });

    test('S10 정산 — 당사자별 누적 현황', async ({ page }) => {
        await login(page, VIDEO_USERS.admin);
        await gotoWithRetry(page, '/admin/analytics');
        await page.getByRole('tab', { name: /활동 분석/ }).click();
        await selectPrevMonth(page, '분석 기준 월 선택');
        const table = page.getByRole('table', { name: '당사자별 누적 환산시간 및 인정결제 기준 달성' });
        await expect(table).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => window.scrollTo(0, 0));

        await recordScene(page, 'S10-settlement', 1, async (dir, rec) => {
            await rec.mark('cards');
            await beat(page, 1800);
            await still(page, dir, '01-cards');
            const box = await table.boundingBox();
            await smoothScroll(page, Math.max(0, (box?.y ?? 0) - 160), 30);
            await rec.mark('table', table);
            await rec.mark('below', table.getByRole('row', { name: new RegExp(SCENE_CAST.belowThreshold) }));
            await rec.mark('total', table.getByRole('row', { name: /합계/ }).first());
            await beat(page, 2800);
            await still(page, dir, '02-table');
        });
    });

    test('S11 출력 — 점검 통과 후 직인 찍힌 기록지', async ({ page }) => {
        await login(page, VIDEO_USERS.admin);
        await gotoWithRetry(page, '/admin/monthly-activity-report');
        await selectPrevMonth(page, '조회할 월 선택');
        const openPrint = page
            .getByRole('row', { name: new RegExp(SCENE_CAST.todayRecord) })
            .getByRole('button', { name: '출력 화면' });
        await expect(openPrint).toBeVisible({ timeout: 30_000 });

        await recordScene(page, 'S11-print', 1, async (dir, rec) => {
            await rec.mark('ready', page.getByText(/출력 점검 통과/).first());
            await beat(page, 1500);
            await still(page, dir, '01-readiness');
            await humanClick(page, openPrint);
            const sheetTitle = page.getByText(/월별 활동계획 및 기록지/).first();
            await expect(page.getByText('활동 기록지 미리보기')).toBeVisible({ timeout: 20_000 });
            await rec.mark('preview', sheetTitle);
            await beat(page, 1500);
            await still(page, dir, '02-preview');

            // 직인은 A4 맨 아래 확인 문구 옆에 찍힌다 — 거기까지 내려간 뒤 껐다 켜서 찍히는 순간을 만든다
            const footer = page.getByText(/서비스를 제공하였음을 확인합니다/).first();
            await rec.mark('scroll');
            await scrollUntil(page, footer, { over: sheetTitle, ratio: 0.6 });
            await rec.mark('footer', footer);
            await beat(page, 1200);
            const seal = page.getByLabel('출력물에 기관 직인 포함');
            await humanClick(page, seal); // 끄고
            await rec.mark('seal-off');
            await beat(page, 1000);
            await humanClick(page, seal); // 다시 켠다
            await rec.mark('seal-on', footer);
            await beat(page, 2500);
            await still(page, dir, '03-seal');
        });
    });
});
