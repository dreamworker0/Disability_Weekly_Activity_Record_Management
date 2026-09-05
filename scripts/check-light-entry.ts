/**
 * 랜딩(경량 엔트리) 정적 클로저 검사 — **비로그인 방문자가 무엇을 내려받는가.**
 *
 * ## 왜 필요한가
 *
 * `lightEntry.tsx` 는 "AuthProvider·Firestore 리스너·Sentry 같은 무거운 모듈을 제외한다" 는
 * 전제로 만들어졌다. 그런데 그 전제를 지키는 것이 **아무것도 없었다** — import 한 줄만
 * 잘못 쓰면 조용히 깨지고, 앱은 정상 동작하므로 아무도 모른다.
 *
 * 실제로 세 곳이 깨져 있었다(2026-09-05 발견):
 *   - `InstallPrompt` → `lib/firebase`(analytics 접근점)
 *   - `lib/auth`(로그인) → `lib/firebase`(googleProvider)
 *   - `lib/callable`(기관 신청) → `lib/firebase`(firebaseFunctions)
 * `lib/firebase.ts` 는 `firebase/firestore` 를 정적 import 하므로, 셋 다 **Firestore SDK
 * 전체**(537 KB raw)를 랜딩으로 끌어왔다. 클로저가 1116 KB → 573 KB 로 줄었다.
 *
 * 이 스크립트는 빌드 산출물에서 `lightEntry` 의 **정적 import 전이 폐포**를 계산해
 * 무거운 청크가 섞였는지 본다. `postbuild` 에서 돈다.
 *
 * ⚠️ 동적 import(`import('./appEntry')`)는 세지 않는다 — 그건 로그인 후에만 받으므로
 *    랜딩 비용이 아니다. 정적 `from"./x.js"` 만 따라간다.
 */
import fs from 'fs';
import path from 'path';

const ASSETS = path.resolve(process.cwd(), 'dist', 'assets');

/** 랜딩에 들어오면 안 되는 청크 — 이름 패턴과 그 이유. */
const FORBIDDEN: { pattern: RegExp; why: string }[] = [
    { pattern: /^firebase-db-/, why: 'Firestore SDK — 랜딩은 DB 를 쓰지 않는다. lib/firebase 대신 lib/firebaseAuth 를 쓰세요' },
    { pattern: /^firebase-messaging-/, why: 'FCM — 로그인 후에만 필요하다' },
    { pattern: /^recharts-/, why: '차트 — 관리자 화면 전용' },
    { pattern: /^(exceljs|xlsx)-/, why: '엑셀 — 동적 import 여야 한다' },
    { pattern: /^sentry-/, why: 'Sentry — 지연 로드여야 한다' },
    { pattern: /voucherParser\.worker-/, why: '바우처 파서 워커 — 업로드 화면 전용' },
];

/** 클로저 총 raw 크기 상한. 실측 573 KB + 여유. 늘어나면 무엇이 들어왔는지 확인할 것. */
const MAX_CLOSURE_KB = 700;

function staticImports(file: string): string[] {
    const source = fs.readFileSync(path.join(ASSETS, file), 'utf8');
    return [...source.matchAll(/from"\.\/([A-Za-z0-9_.-]+)"/g)].map((m) => m[1]);
}

function main(): void {
    if (!fs.existsSync(ASSETS)) {
        console.error('❌ dist/assets 가 없습니다 — npm run build 를 먼저 실행하세요.');
        process.exit(1);
    }

    const entry = fs.readdirSync(ASSETS).find((f) => /^lightEntry-.*\.js$/.test(f));
    if (!entry) {
        // 엔트리 이름이 바뀌면 이 검사가 조용히 통과해 버린다 — 실패시킨다.
        console.error('❌ lightEntry 청크를 찾지 못했습니다. 분할 엔트리 구성이 바뀌었나요?');
        process.exit(1);
    }

    const seen = new Set<string>();
    const walk = (file: string): void => {
        if (seen.has(file)) return;
        seen.add(file);
        for (const dep of staticImports(file)) walk(dep);
    };
    walk(entry);

    const closure = [...seen].sort();
    const bytes = closure.reduce((sum, f) => sum + fs.statSync(path.join(ASSETS, f)).size, 0);
    const kb = Math.round(bytes / 1024);

    console.log(`\n🪶 경량 엔트리(랜딩) 정적 클로저 — ${closure.length}개 청크 / ${kb} KB (raw)`);

    const violations = closure.flatMap((file) => {
        const hit = FORBIDDEN.find((rule) => rule.pattern.test(file));
        return hit ? [{ file, why: hit.why }] : [];
    });

    if (violations.length > 0) {
        console.error('\n❌ 랜딩에 무거운 청크가 들어왔습니다 — 비로그인 방문자가 이걸 내려받습니다:');
        for (const v of violations) console.error(`   - ${v.file}\n     ${v.why}`);
        console.error('\n   `lightEntry.tsx` 에서 시작하는 import 경로를 따라가 원인을 찾으세요.');
        process.exit(1);
    }

    if (kb > MAX_CLOSURE_KB) {
        console.error(`\n❌ 랜딩 클로저가 상한을 넘었습니다: ${kb} KB > ${MAX_CLOSURE_KB} KB`);
        console.error('   무엇이 새로 들어왔는지 확인하고, 정당하면 이 스크립트의 상한을 근거와 함께 올리세요.');
        process.exit(1);
    }

    console.log(`   ✅ 무거운 청크 없음 · 상한 이내 (${kb} / ${MAX_CLOSURE_KB} KB)\n`);
}

main();
