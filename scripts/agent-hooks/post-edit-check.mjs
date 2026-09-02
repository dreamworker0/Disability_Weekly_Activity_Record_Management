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
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..', '..');

/**
 * 저장소 루트 기준 상대경로를 정규화한다. 저장소 밖이면 null.
 *
 * Claude Code 는 윈도우에서 `D:\...` 꼴 절대경로를 넘긴다. 구분자를 `/` 로 통일해
 * 아래 판정이 OS 에 무관하게 같은 답을 내게 한다.
 */
export function toRepoRelative(filePath, repoRoot = root) {
    if (!filePath) return null;
    const rel = path.relative(repoRoot, path.resolve(repoRoot, filePath)).replace(/\\/g, '/');
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
}

/**
 * 이 파일을 편집했을 때 무엇을 검증할지 정한다 (agents.md §2.2 표와 같은 구분).
 *
 * ⚠️ eslint 의 `--max-warnings=0` 을 빼지 말 것. lint-staged(커밋 게이트)와 같은 엄격도다.
 *    이 저장소의 주요 규칙(`no-explicit-any` 등)은 **warning** 이라, 이 옵션이 없으면
 *    eslint 가 exit 0 을 내고 **훅은 통과시키는데 커밋에서 막히는** 사각지대가 그대로 남는다
 *    (그게 이 훅이 메우려던 공백이다). `__tests__/postEditCheck.test.ts` 가 이걸 고정한다.
 *    `--no-warn-ignored`: 무시 대상 파일을 편집했을 때 경고로 실패하지 않게 한다.
 *
 * @returns {{kind: 'agent-docs'|'eslint'|'skip', cmd: string|null, label: string|null}}
 */
export function decide(rel) {
    if (!rel) return { kind: 'skip', cmd: null, label: null };

    const base = path.basename(rel);
    const isAgentDoc = rel.startsWith('.agent/') || base === 'CLAUDE.md' || base === 'AGENTS_SHARED.md';
    if (isAgentDoc) {
        return { kind: 'agent-docs', cmd: 'npm run check:agent-docs --silent', label: 'check:agent-docs' };
    }

    if (/\.(tsx?|jsx?)$/.test(rel)) {
        return {
            kind: 'eslint',
            cmd: `npx eslint --max-warnings=0 --no-warn-ignored "${rel}"`,
            label: 'eslint',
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
    const { cmd, label } = decide(rel);
    if (!cmd) process.exit(0);

    try {
        execSync(cmd, { cwd: root, stdio: 'pipe' });
        process.exit(0);
    } catch (e) {
        const out = `${e.stdout?.toString() || ''}${e.stderr?.toString() || ''}`.trim();
        process.stderr.write(
            `⚠️ [post-edit-check] ${label} 실패 (${rel}) — agents.md §2 자동 교정 루프:\n${out.slice(-4000)}\n`
        );
        process.exit(2); // Claude 에게 피드백 → 자동 수정 유도
    }
}
