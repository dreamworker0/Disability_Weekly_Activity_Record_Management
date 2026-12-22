/**
 * 워크플로의 firebase-tools 는 **정확한 버전 하나**로 고정한다.
 *
 * `npx firebase-tools` 는 실행할 때마다 최신판을 받는다. 그래서 새 판이 나온 날 아무 변경 없이 CI 가
 * 깨질 수 있고(2026-12 Java 25 요구), 검증하지 않은 판이 운영 배포 권한으로 돈다. CI 와 배포의
 * 버전이 갈라지면 CI 통과가 배포를 보증하지 못하므로 둘이 같은지도 본다.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { resolve } from 'path';

const dir = resolve(__dirname, '../../../.github/workflows');
const uses = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((file) =>
        readFileSync(resolve(dir, file), 'utf8')
            .split(/\r?\n/)
            .filter((l) => !l.trim().startsWith('#'))
            .flatMap((l) => [...l.matchAll(/\b(?:npx|npm\s+exec|npm\s+(?:i|install))\s[^\n]*?\bfirebase(?:-tools)?(@[^\s"']+)?(?=[\s"']|$)/g)])
            .map((m) => ({ file, version: m[1] ?? '(없음)' })),
    );

describe('워크플로 — firebase-tools 버전 고정', () => {
    it('ci.yml 과 deploy.yml 의 사용처를 찾는다', () => {
        const files = new Set(uses.map((u) => u.file));
        expect(files.has('ci.yml')).toBe(true);
        expect(files.has('deploy.yml')).toBe(true);
    });

    it('모두 x.y.z 로 고정돼 있다 (범위·latest 금지)', () => {
        expect(uses.filter((u) => !/^@\d+\.\d+\.\d+$/.test(u.version))).toEqual([]);
    });

    it('버전이 하나뿐이다', () => {
        expect(new Set(uses.map((u) => u.version)).size).toBe(1);
    });
});
