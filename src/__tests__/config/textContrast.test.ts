import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, relative } from 'path';

/**
 * 라이트 모드 텍스트 대비 가드 — WCAG AA(본문 4.5:1).
 *
 * `surface-400`(#8FA5B5) 은 흰 배경에서 2.56:1 이라 텍스트로 쓰면 AA 에 못 미친다.
 * 한때 466곳이 보조 텍스트로 이걸 썼다. 라이트 모드 보조 텍스트는 `text-surface-500`
 * (흰 배경 5.0:1) + `dark:text-surface-400` 이다 (.agent/rules/design-system.md §1).
 *
 * 예외: 라이트 모드에서도 어두운 배경(`bg-surface-700~900`) 위라면 400 이 오히려 맞다.
 */
const SRC = join(__dirname, '..', '..');
const LIGHT_400 = /(?<![\w:-])(?:placeholder:)?text-surface-400(?![\w-])/;
const DARK_BG = /(?<![\w:-])bg-surface-[789]00(?![\w-])/;
const STR = /"[^"\n]*"|'[^'\n]*'|`[^`]*`/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' ? [] : sourceFiles(p);
    return /\.(tsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
}

describe('텍스트 대비', () => {
  it('라이트 모드 텍스트에 text-surface-400 을 쓰지 않는다', () => {
    const files = sourceFiles(SRC);
    // 경로가 어긋나 아무것도 안 훑으면 조용히 통과해 버린다
    expect(files.length).toBeGreaterThan(100);
    const offenders: string[] = [];
    for (const file of files) {
      const isCss = file.endsWith('.css');
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        const groups = isCss ? (/@apply/.test(line) ? [line] : []) : (line.match(STR) ?? []);
        for (const g of groups) {
          if (LIGHT_400.test(g) && !DARK_BG.test(g)) {
            offenders.push(`${relative(SRC, file).replace(/\\/g, '/')}:${i + 1}`);
          }
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
