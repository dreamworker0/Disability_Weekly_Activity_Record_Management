// 촬영 시드 CLI — Playwright 로더 밖(tsx 별도 프로세스)에서 firebase-admin 을 쓰기 위한 진입점.
// (e2e/emulator/seed-cli.ts 와 같은 이유: 로더 안에서 firebase-admin 을 import 하면 링킹이 깨진다)
//
//   npx tsx e2e/video/seed-cli.ts seed                # 전부 시드 (기본)
//   npx tsx e2e/video/seed-cli.ts seed --no-vouchers  # 전월 결제만 빼고 시드
//   npx tsx e2e/video/seed-cli.ts clear-vouchers      # 전월 결제만 삭제 (S8 직전)
//   npx tsx e2e/video/seed-cli.ts retime                # 녹화 중 쓴 일지 작성 시각을 장면 시계로 (S7 직전)
//   npx tsx e2e/video/seed-cli.ts excel               # 결제승인 엑셀만 다시 생성 (에뮬레이터 불필요)
import { clearPrevMonthVouchers, retimeFreshRecords, seedVideoData, writeVoucherExcel } from './seed';
import { buildCalendar } from './dataset';

async function main() {
    const [command = 'seed', ...flags] = process.argv.slice(2);
    switch (command) {
        case 'seed':
            await seedVideoData({ withVouchers: !flags.includes('--no-vouchers') });
            return;
        case 'clear-vouchers':
            await clearPrevMonthVouchers();
            return;
        case 'retime':
            await retimeFreshRecords();
            return;
        case 'excel':
            console.info(`[video-seed] 엑셀 생성: ${writeVoucherExcel(buildCalendar())}`);
            return;
        default:
            throw new Error(`알 수 없는 명령: ${command} (seed | clear-vouchers | retime | excel)`);
    }
}

main()
    .then(() => process.exit(0))
    .catch(err => {
        console.error('[video-seed] 실패:', err);
        process.exit(1);
    });
