/**
 * 공유 파일을 `functions/` 트리로 복사한다 (`functions/prebuild` 가 호출).
 *
 * 목록은 `scripts/shared-files.mjs` 하나뿐이다 — 거기에 왜 복사 방식인지도 적혀 있다.
 * 복사본 상단에 "생성된 파일" 배너를 붙여, 그 파일을 열어 본 사람이 직접 고치지 않게 한다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHARED_FILES, banner } from './shared-files.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

for (const { source, target } of SHARED_FILES) {
    const body = readFileSync(resolve(root, source), 'utf8');
    writeFileSync(resolve(root, target), banner(source) + body);
}
