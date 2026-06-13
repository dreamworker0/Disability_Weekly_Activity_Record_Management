// Chromium 인쇄 렌더링으로 PrintViewShell 인쇄 CSS를 검증한다 (배경 그래픽 ON = 사용자 '컬러' 설정 근사)
import { chromium } from 'playwright';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const dir = dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('file://' + join(dir, 'repro.html').replace(/\\/g, '/'));
await page.pdf({ path: join(dir, 'out.pdf'), format: 'A4', printBackground: true });
await browser.close();
console.log('PDF 생성 완료: scripts/print-css-repro/out.pdf');
