#!/usr/bin/env node
/**
 * PostToolUse 훅 — 세션 중 자동 교정 루프(agents.md §2)의 결정적 배선.
 *
 * agents.md §2 는 "편집 직후 lint → tsc → … 자동 검증"을 산문으로 선언하지만,
 * 세션 중에는 그 실행이 모델의 기억에만 의존했다. husky(커밋)·CI(푸시)와 달리
 * in-session 단계가 비어 있었다 → 이 훅이 그 빈칸을 메운다.
 *
 * 동작 (Claude Code 가 stdin 으로 tool_input JSON 을 넘긴다):
 *   - 편집 파일이 .agent/** 또는 CLAUDE.md / AGENTS_SHARED.md  → npm run check:agent-docs
 *   - 편집 파일이 .ts/.tsx/.js/.jsx                            → npx eslint <file>
 *   - 그 외(.md/.json/.css 등)                                → 검증 생략 (§2.2 표와 동일)
 *
 * 성공 시 침묵(exit 0). 실패 시에만 stderr 로 요약 + exit 2 →
 * Claude 에게 피드백되어 자동 수정을 유도한다.
 *
 * cwd 에 의존하지 않는다: 저장소 루트를 스크립트 위치(scripts/agent-hooks/)에서 역산.
 */
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot as root, toRepoRelative } from './repoPath.mjs';

const __filename = fileURLToPath(import.meta.url);

// 형제 훅(pre-edit-guard)과 **같은 판정**을 쓴다. 예전에는 각자 복사본을 갖고 있어
// 한쪽만 고쳐지면 "한 훅은 막는데 다른 훅은 통과시키는" 상태가 조용히 생겼다.
export { toRepoRelative };


/**
 * 이 파일을 편집했을 때 무엇을 검증할지 정한다 (agents.md §2.2 표와 같은 구분).
 *
 * ⚠️ eslint 의 `--max-warnings=0` 을 빼지 말 것. lint-staged(커밋 게이트)와 같은 엄격도다.
 *    이 저장소의 주요 규칙(`no-explicit-any` 등)은 **warning** 이라, 이 옵션이 없으면
 *    eslint 가 exit 0 을 내고 **훅은 통과시키는데 커밋에서 막히는** 사각지대가 그대로 남는다
 *    (그게 이 훅이 메우려던 공백이다). `__tests__/postEditCheck.test.ts` 가 이걸 고정한다.
 *    `--no-warn-ignored`: 무시 대상 파일을 편집했을 때 경고로 실패하지 않게 한다.
 *
 * ⚠️ 파일 이름을 셸 명령 문자열에 끼워 넣지 말 것. 예전에는 `npx eslint "${rel}"` 을 execSync 로
 *    돌려, 이름에 `"` 나 `$(…)` 가 든 파일을 편집하면 그 부분이 명령으로 실행됐다(보안 점검 20번).
 *    eslint 는 셸 없이 execFileSync(node, [eslint.js, …, '--', rel]) 로 부른다. `cmd` 는 표시용이다.
 *
 * @returns {{kind: 'agent-docs'|'eslint'|'skip', cmd: string|null, label: string|null, file?: string, args?: string[]}}
 */
export function decide(rel) {
    if (!rel) return { kind: 'skip', cmd: null, label: null };

    const base = path.basename(rel);
    const isAgentDoc = rel.startsWith('.agent/') || base === 'CLAUDE.md' || base === 'AGENTS_SHARED.md';
    if (isAgentDoc) {
        return { kind: 'agent-docs', cmd: 'npm run check:agent-docs --silent', label: 'check:agent-docs' };
    }

    if (/\.(tsx?|jsx?)$/.test(rel)) {
        const flags = ['--max-warnings=0', '--no-warn-ignored'];
        return {
            kind: 'eslint',
            cmd: `npx eslint ${flags.join(' ')} "${rel}"`,
            label: 'eslint',
            file: process.execPath,
            args: [path.join(root, 'node_modules', 'eslint', 'bin', 'eslint.js'), ...flags, '--', rel],
        };
    }

    return { kind: 'skip', cmd: null, label: null }; // 문서/설정 변경은 검증 생략
}

/** 훅으로 실행될 때만 검증을 돌린다 (테스트에서 import 할 때는 돌지 않는다) */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
    // stdin(JSON)에서 편집 파일 경로 추출 — 실패하면 조용히 통과(훅이 작업을 막아선 안 됨)
    let filePath = '';
    try {
        const data = JSON.parse(fs.readFileSync(0, 'utf8'));
        filePath = data?.tool_input?.file_path || data?.file_path || '';
    } catch {
        process.exit(0);
    }

    const rel = toRepoRelative(filePath);
    const { cmd, label, file, args } = decide(rel);
    if (!cmd) process.exit(0);

    try {
        // 파일 이름이 들어가는 명령은 셸을 거치지 않는다. 고정 문자열(agent-docs)만 execSync.
        if (file && args) execFileSync(file, args, { cwd: root, stdio: 'pipe' });
        else execSync(cmd, { cwd: root, stdio: 'pipe' });
        process.exit(0);
    } catch (e) {
        const out = `${e.stdout?.toString() || ''}${e.stderr?.toString() || ''}`.trim();
        process.stderr.write(
            `⚠️ [post-edit-check] ${label} 실패 (${rel}) — agents.md §2 자동 교정 루프:\n${out.slice(-4000)}\n`
        );
        process.exit(2); // Claude 에게 피드백 → 자동 수정 유도
    }
}
