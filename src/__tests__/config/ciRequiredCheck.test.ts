/**
 * `ci` 를 브랜치 보호의 필수 검사로 걸 수 있는 조건을 지킨다.
 *
 * - PR 에서 워크플로가 통째로 안 돌면(`paths-ignore`) `ci` 결과가 생기지 않아 문서 PR 이 영영 막힌다.
 * - 건너뛴 잡은 필수 검사에서 **통과**로 친다. 그래서 건너뛰는 조건이 느슨해지면 검증 없이 머지된다.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const code = readFileSync(resolve(__dirname, '../../../.github/workflows/ci.yml'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');

describe('ci.yml — 필수 검사 `ci`', () => {
    it('pull_request 트리거에 경로 필터가 없다', () => {
        const start = code.indexOf('  pull_request:');
        const block = code.slice(start, code.indexOf('\npermissions:', start));
        expect(start).toBeGreaterThan(-1);
        expect(block).not.toMatch(/paths(-ignore)?:/);
    });

    it('ci 잡은 "판정 성공 + 문서만"일 때만 건너뛴다 (판정이 실패하면 돈다)', () => {
        const ci = code.slice(code.indexOf('\n  ci:\n'), code.indexOf('\n  authed-e2e-pr:'));
        expect(ci).toContain('needs: changes');
        expect(ci).toContain(
            "if: ${{ !cancelled() && !(needs.changes.result == 'success' && needs.changes.outputs.code == 'false') }}",
        );
    });

    it('판정 패턴은 .md 와 docs/ 만 문서로 본다', () => {
        const pattern = code.match(/grep -qvE '([^']+)'/)?.[1];
        expect(pattern).toBeDefined();
        const isDoc = (p: string) => new RegExp(pattern as string).test(p);
        expect(['README.md', '.agent/rules/a.md', 'docs/a.png', '구현계획서.md'].every(isDoc)).toBe(true);
        expect(['src/a.ts', 'src/docs/a.ts', 'a.md.ts', '.github/workflows/ci.yml', ''].some(isDoc)).toBe(false);
    });
});
