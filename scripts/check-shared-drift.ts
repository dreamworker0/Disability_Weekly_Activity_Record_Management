/**
 * 공유 파일 드리프트 검사 — 원본과 `functions/` 사본이 어긋났는가.
 *
 * ## 왜 필요한가
 *
 * Cloud Functions 는 `src/` 를 import 할 수 없어(Firebase 가 `functions/` 만 업로드한다)
 * 공유 코드를 **빌드 시 복사**한다. 그 사본은 git 에 추적되므로, 다음 두 가지가
 * **아무 에러 없이** 일어난다:
 *
 *  1. 사본을 직접 고친다 → 다음 빌드가 원본으로 덮어써 **변경이 사라진다**.
 *  2. 원본만 고치고 functions 를 재빌드하지 않는다 → 어긋난 채 커밋되고 서버가
 *     **낡은 코드**로 돈다. FAQ 라면 `askAI` 가 옛 답을 내고, 청구 경계라면
 *     프론트 미리보기와 서버 청구액이 달라진다.
 *
 * 둘 다 화면상 정상이라 사람이 알아채지 못한다. 이 검사가 그 침묵을 없앤다.
 *
 * 사용법: `npm run check:shared-drift` (CI · pre-push)
 * 고치는 법: **원본을 고친 뒤** `cd functions && npm run build` 로 사본을 갱신해 함께 커밋.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
// ⚠️ banner 는 **shared-files.mjs**(부수효과 없음)에서 가져온다.
// copy-shared-to-functions.mjs 는 import 만으로 복사를 수행하므로, 거기서 가져오면
// 이 검사가 드리프트를 스스로 고쳐 **항상 통과**한다(도입 시 실제로 그랬다).
import { SHARED_FILES, banner } from './shared-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface Drift {
    source: string;
    target: string;
    why: string;
    reason: string;
}

const drifts: Drift[] = [];

for (const { source, target, why } of SHARED_FILES) {
    const sourcePath = path.resolve(root, source);
    const targetPath = path.resolve(root, target);

    if (!fs.existsSync(sourcePath)) {
        drifts.push({ source, target, why, reason: '정본이 없습니다 — 경로가 바뀌었나요?' });
        continue;
    }
    if (!fs.existsSync(targetPath)) {
        drifts.push({ source, target, why, reason: '사본이 없습니다 — functions 빌드를 실행하세요.' });
        continue;
    }

    const expected = banner(source) + fs.readFileSync(sourcePath, 'utf8');
    const actual = fs.readFileSync(targetPath, 'utf8');
    // 개행 정규화 — Windows 체크아웃에서 CRLF 로 바뀌어도 내용이 같으면 드리프트가 아니다.
    if (expected.replace(/\r\n/g, '\n') !== actual.replace(/\r\n/g, '\n')) {
        drifts.push({ source, target, why, reason: '내용이 정본과 다릅니다.' });
    }
}

console.log(`\n🔗 공유 파일 드리프트 검사 — ${SHARED_FILES.length}쌍`);

if (drifts.length > 0) {
    console.error(`\n❌ 어긋난 공유 파일 ${drifts.length}건:`);
    for (const d of drifts) {
        console.error(`\n   ${d.target}`);
        console.error(`     정본: ${d.source}`);
        console.error(`     사유: ${d.reason}`);
        console.error(`     왜 같아야 하나: ${d.why}`);
    }
    console.error(
        '\n   고치는 법: **정본을 고친 뒤** `cd functions && npm run build` 로 사본을 갱신해 함께 커밋하세요.'
        + '\n   (사본을 직접 고치면 다음 빌드가 덮어씁니다.)\n'
    );
    process.exit(1);
}

console.log('   ✅ 정본과 사본이 일치합니다.\n');
