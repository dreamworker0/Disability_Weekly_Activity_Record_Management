/**
 * `.husky/pre-push` 의 master 푸시 판정 계약 테스트.
 *
 * ## 왜 필요한가
 *
 * master 푸시는 곧 프로덕션 배포다. GitHub 브랜치 보호(2026-12-22~)가 서버에서 거부하지만,
 * 이 훅이 그 전에 막는 로컬 그물이고 보호가 꺼지면 마지막 그물이 된다. 판정이 어긋나면 두 방향으로 조용히 고장 난다:
 *  - 막아야 할 `git push origin HEAD:master` 를 통과시키거나,
 *  - 막을 이유가 없는 브랜치 삭제를 막는다(2026-09-24 — 판정이 체크아웃된 브랜치 기준이었다).
 *
 * 훅을 실제 `sh` 로 돌리되, **판정만으로 끝나는 입력**(차단 · 삭제 전용)만 넣는다 —
 * 그 뒤의 빌드 게이트는 돌지 않아 빠르다.
 */
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const HOOK = path.join(ROOT, '.husky', 'pre-push');

const ZERO = '0'.repeat(40);
const SHA = 'a'.repeat(40);

const hasSh = !spawnSync('sh', ['-c', 'exit 0']).error;

/** git 이 pre-push 에 넘기는 stdin 한 줄: `<local ref> <local sha> <remote ref> <remote sha>` */
const line = (localRef: string, localSha: string, remoteRef: string, remoteSha = SHA) =>
    `${localRef} ${localSha} ${remoteRef} ${remoteSha}\n`;

function runHook(stdin: string, env: Record<string, string> = {}) {
    const { ALLOW_MASTER_PUSH: _drop, ...base } = process.env;
    const r = spawnSync('sh', ['-e', HOOK], {
        input: stdin,
        env: { ...base, ...env },
        encoding: 'utf8',
        cwd: ROOT,
        timeout: 10_000,
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

describe.skipIf(!hasSh)('.husky/pre-push — master 푸시 판정', () => {
    it('master 로 가는 푸시를 막는다', () => {
        const r = runHook(line('refs/heads/master', SHA, 'refs/heads/master'));
        expect(r.code).toBe(1);
        expect(r.out).toContain('ALLOW_MASTER_PUSH');
    });

    it('기능 브랜치에서 HEAD:master 로 올리는 것도 막는다 (체크아웃된 브랜치가 아니라 대상 ref 로 본다)', () => {
        expect(runHook(line('HEAD', SHA, 'refs/heads/master')).code).toBe(1);
    });

    it('여러 ref 중 하나라도 master 면 막는다', () => {
        const stdin = line('refs/heads/feat/x', SHA, 'refs/heads/feat/x') + line('refs/heads/master', SHA, 'refs/heads/master');
        expect(runHook(stdin).code).toBe(1);
    });

    it('master 삭제도 막는다', () => {
        expect(runHook(line('(delete)', ZERO, 'refs/heads/master')).code).toBe(1);
    });

    it('다른 브랜치 삭제만 하는 푸시는 통과시키고 빌드 게이트를 건너뛴다', () => {
        const stdin = line('(delete)', ZERO, 'refs/heads/feat/x') + line('(delete)', ZERO, 'refs/heads/docs/y');
        const r = runHook(stdin);
        expect(r.code).toBe(0);
        expect(r.out).not.toContain('type-check');
    });

    it('SHA-256 저장소의 삭제(0 이 64자)도 삭제로 본다', () => {
        expect(runHook(line('(delete)', '0'.repeat(64), 'refs/heads/feat/x')).code).toBe(0);
    });

    it('ALLOW_MASTER_PUSH 로 명시하면 master 판정을 넘긴다', () => {
        // 삭제 전용 입력이라 판정을 넘긴 뒤 빌드 게이트 없이 끝난다.
        const r = runHook(line('(delete)', ZERO, 'refs/heads/master'), { ALLOW_MASTER_PUSH: '1' });
        expect(r.code).toBe(0);
    });
});
