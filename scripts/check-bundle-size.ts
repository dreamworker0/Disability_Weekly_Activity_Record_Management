/**
 * 번들 크기 모니터링 스크립트
 * 빌드 후 dist/assets/ 내 JS/CSS 파일의 gzip 크기를 합산하여 예산 초과 시 실패(exit 1)
 *
 * 사용법: node scripts/check-bundle-size.js (postbuild에서 자동 실행)
 *
 * 실제 전송량은 gzip(또는 brotli) 기준이므로 raw 바이트가 아닌 gzip 크기로 예산을 강제한다.
 * 예산을 초과하면 process.exit(1) 로 빌드/CI 를 실패시킨다.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist', 'assets');

// 예산 설정 (gzip 바이트). **실측치에 여유를 조금만** 둔다 —
// 여유가 지나치게 크면(예전 JS 1800 vs 실측 1468) 회귀가 예산 안에서 조용히 누적된다.
// 실측이 상한에 가까워지면 무엇이 늘었는지 확인한 뒤 근거와 함께 올린다.
// 2026-09-17 상향: 기관 위치 지도(Leaflet)를 붙이며 JS +55.8KB · CSS +6.3KB.
// 지연 로드라 슈퍼관리자 대시보드를 열 때만 내려가지만, 이 게이트는 dist 전체를 합산하므로
// 총량에 그대로 잡힌다. 여유 비율은 이전과 같은 수준(약 5%)으로 맞췄다.
const BUDGETS = {
    js: 1600 * 1024,  // JS 전체 gzip (2026-09-17 실측 1523.8KB)
    css: 40 * 1024,   // CSS 전체 gzip (2026-09-17 실측 32.2KB)
};

// 청크별 개별 예산 (gzip 바이트). 총량만 보면 특정 대형 청크가 슬금슬금 커져도
// 다른 청크 감소분에 가려 안 잡힌다. 무거운 청크는 개별 상한으로 회귀를 조기 포착한다.
// 키는 청크 파일명 접두사(`<prefix>-<hash>.js`). 접두사가 바뀌면 아래 경고로 드러난다.
const CHUNK_BUDGETS: Record<string, number> = {
    'excel': 270 * 1024,                 // 현재 ~250.7KB
    'firebase-db': 175 * 1024,           // 현재 ~156.8KB
    'xlsx': 165 * 1024,                  // 현재 ~155.5KB
    'voucherParser.worker': 130 * 1024,  // 현재 ~119.3KB
    'recharts': 135 * 1024,              // 현재 ~120KB — 관리자 차트 전용, 지연 로드
    'sentry': 60 * 1024,                 // 현재 ~50KB — 지연 로드 유지 확인용
    'firebase-auth': 60 * 1024,          // 현재 ~50KB — 랜딩 클로저에 들어가는 유일한 firebase 청크
    'OrgMapView': 60 * 1024,             // 현재 ~49.5KB — Leaflet 동봉, 슈퍼관리자 전용 지연 로드.
                                         // 이 상한을 넘으면 지도 청크가 다른 화면과 섞였는지 먼저 의심한다.
};

interface FileInfo {
    name: string;
    size: number;     // raw
    gzipSize: number; // gzip
    sizeKB: string;   // gzip 표시용
}

function gzipSizeOf(filePath: string): number {
    return zlib.gzipSync(fs.readFileSync(filePath)).length;
}

function getFileSizes(dir: string): { js: FileInfo[]; css: FileInfo[] } {
    const result: { js: FileInfo[]; css: FileInfo[] } = { js: [], css: [] };

    if (!fs.existsSync(dir)) {
        console.warn('⚠️  dist/assets 디렉터리가 없습니다. 먼저 빌드를 실행하세요.');
        process.exit(0);
    }

    const files = fs.readdirSync(dir);
    for (const file of files) {
        const filePath = path.join(dir, file);
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) continue;

        const ext = path.extname(file).toLowerCase();
        if (ext !== '.js' && ext !== '.css') continue;

        const gzipSize = gzipSizeOf(filePath);
        const info: FileInfo = {
            name: file,
            size: stat.size,
            gzipSize,
            sizeKB: (gzipSize / 1024).toFixed(1),
        };
        if (ext === '.js') result.js.push(info);
        else result.css.push(info);
    }

    return result;
}

function formatSize(bytes: number): string {
    return (bytes / 1024).toFixed(1) + ' KB';
}

function main(): void {
    console.log('\n📦 번들 크기 리포트 (gzip 기준)');
    console.log('─'.repeat(60));

    const files = getFileSizes(DIST_DIR);
    let overBudget = false;

    // JS 리포트
    const jsTotal = files.js.reduce((sum, f) => sum + f.gzipSize, 0);
    console.log(`\n📄 JavaScript (${files.js.length}개 파일, gzip)`);
    files.js
        .sort((a, b) => b.gzipSize - a.gzipSize)
        .forEach(f => console.log(`   ${f.sizeKB.padStart(8)} KB  ${f.name}`));
    console.log(`   ${'─'.repeat(10)}`);
    console.log(`   ${formatSize(jsTotal).padStart(8)}     Total JS (gzip)`);

    if (jsTotal > BUDGETS.js) {
        console.log(`   ❌ JS gzip 예산 초과! (${formatSize(jsTotal)} / ${formatSize(BUDGETS.js)})`);
        overBudget = true;
    } else {
        console.log(`   ✅ JS gzip 예산 이내 (${formatSize(jsTotal)} / ${formatSize(BUDGETS.js)})`);
    }

    // 청크별 개별 예산 검사
    console.log(`\n   · 대형 청크 개별 예산`);
    for (const [prefix, budget] of Object.entries(CHUNK_BUDGETS)) {
        const chunk = files.js.find(f => f.name.startsWith(prefix + '-'));
        if (!chunk) {
            // 추적 대상 청크가 사라지면(이름 변경·제거) 경고만 하고 통과시키면 예산 검사가
            // 조용히 무력화된다. 빌드를 실패시켜 CHUNK_BUDGETS 갱신을 강제한다.
            console.log(`     ❌ 청크 '${prefix}' 를 찾지 못함 — 청크명 변경 시 CHUNK_BUDGETS 갱신 필요`);
            overBudget = true;
            continue;
        }
        if (chunk.gzipSize > budget) {
            console.log(`     ❌ '${prefix}' 예산 초과! (${formatSize(chunk.gzipSize)} / ${formatSize(budget)})`);
            overBudget = true;
        } else {
            console.log(`     ✅ '${prefix}' (${formatSize(chunk.gzipSize)} / ${formatSize(budget)})`);
        }
    }

    // CSS 리포트
    const cssTotal = files.css.reduce((sum, f) => sum + f.gzipSize, 0);
    console.log(`\n🎨 CSS (${files.css.length}개 파일, gzip)`);
    files.css
        .sort((a, b) => b.gzipSize - a.gzipSize)
        .forEach(f => console.log(`   ${f.sizeKB.padStart(8)} KB  ${f.name}`));
    console.log(`   ${'─'.repeat(10)}`);
    console.log(`   ${formatSize(cssTotal).padStart(8)}     Total CSS (gzip)`);

    if (cssTotal > BUDGETS.css) {
        console.log(`   ❌ CSS gzip 예산 초과! (${formatSize(cssTotal)} / ${formatSize(BUDGETS.css)})`);
        overBudget = true;
    } else {
        console.log(`   ✅ CSS gzip 예산 이내 (${formatSize(cssTotal)} / ${formatSize(BUDGETS.css)})`);
    }

    // 합계
    const total = jsTotal + cssTotal;
    console.log(`\n📊 총 번들 크기(gzip): ${formatSize(total)}`);
    console.log('─'.repeat(60));

    if (!checkServiceWorkerPrecache()) overBudget = true;

    if (overBudget) {
        console.error('❌ 번들 검사에 실패했습니다. 위 항목을 확인하세요.\n');
        process.exit(1);
    }
    console.log('✅ 모든 번들 크기가 gzip 예산 이내입니다.\n');
}

/**
 * SW 프리캐시 매니페스트 검사 — **중복 항목이 있으면 SW 가 아예 뜨지 않는다.**
 *
 * 2026-06-12 에 실제로 그랬다(R2): `includeAssets` 와 `globPatterns` 가 같은 파일을 서로
 * 다른 리비전으로 이중 등록해 `add-to-cache-list-conflicting-entries` 로 SW 평가가 실패했고,
 * 앱 전체가 뜨지 않았다. **빌드는 초록이었다** — 런타임에만 드러난다.
 *
 * 그래서 빌드 후처리 플러그인을 추가하거나 프리캐시 설정을 바꾼 뒤에는 반드시 확인해야
 * 하는데, 그걸 사람 기억에 맡기고 있었다(do-not-reintroduce R2 의 "빌드 후 dist/sw.js
 * 중복 검사"). 여기서 자동으로 본다.
 */
function checkServiceWorkerPrecache(): boolean {
    const swPath = path.resolve(DIST_DIR, '..', 'sw.js');
    if (!fs.existsSync(swPath)) {
        console.log('\n🧩 SW 프리캐시: dist/sw.js 없음 — 검사 생략');
        return true;
    }

    const source = fs.readFileSync(swPath, 'utf8');
    const urls = [...source.matchAll(/"([^"]*\.(?:js|css|html|png|svg|woff2|webp))"/g)].map(m => m[1]);
    const duplicates = [...new Set(urls.filter((u, i) => urls.indexOf(u) !== i))];

    let bytes = 0;
    for (const url of urls) {
        const file = path.resolve(DIST_DIR, '..', url);
        if (fs.existsSync(file)) bytes += fs.statSync(file).size;
    }
    console.log(`\n🧩 SW 프리캐시: ${urls.length}개 항목 / ${(bytes / 1024 / 1024).toFixed(2)} MB (raw)`);

    if (duplicates.length > 0) {
        console.error('   ❌ 중복 프리캐시 항목 — SW 가 뜨지 않습니다 (R2, 2026-06-12 장애):');
        for (const dup of duplicates.slice(0, 10)) console.error(`      - ${dup}`);
        console.error('   vite.config.js 의 globPatterns/globIgnores 와 빌드 후처리 플러그인을 확인하세요.');
        return false;
    }
    console.log('   ✅ 중복 항목 없음');
    return true;
}

main();
