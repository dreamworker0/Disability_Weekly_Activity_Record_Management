#!/usr/bin/env node
/**
 * PreToolUse 훅 — **편집하면 안 되는 파일**을 편집 전에 막는다.
 *
 * 두 종류가 있다:
 *
 *  1. **빌드가 덮어쓰는 복사본** — 여기를 고치면 그 순간에는 고쳐진 것처럼 보이지만,
 *     다음 빌드에서 원본이 그대로 덮어써 변경이 조용히 사라진다. 반대로 원본만 고치고
 *     빌드를 안 하면 두 사본이 어긋난 채로 커밋된다(`askAI` 가 낡은 FAQ 를 내는 식).
 *     정본을 고치도록 안내한다.
 *
 *  2. **빌드 산출물** — 편집할 이유가 없고, 커밋되면 D21 위반이다.
 *
 * `public/firebase-messaging-sw.js` 는 `scripts/generate-sw-config.ts` 가 prebuild 에서
 * `.env` 값으로 채워 만든다. 손으로 고치면 CI 가 `ENV_FILE` 로 채우는 전제가 깨진다(D21).
 *
 * 훅 계약: stdin 으로 tool_input JSON 을 받는다. 통과면 침묵 + exit 0,
 * 차단이면 stderr 에 이유 + exit 2(Claude 에게 피드백).
 * 파싱 실패·저장소 밖 파일은 **조용히 통과**한다 — 훅이 작업을 막아선 안 된다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..', '..');

/**
 * 차단 규칙. 정확한 경로 또는 접두어로 매칭하고, **왜** 막는지와 **대신 무엇을 할지**를 준다.
 * 메시지가 곧 이 규칙의 존재 이유이므로 짧게 줄이지 말 것.
 */
export const BLOCKED = [
    {
        match: (rel) => rel === 'functions/src/utils/faqData.ts',
        why: 'functions/prebuild 가 `src/lib/faqData.ts` 를 그대로 복사해 덮어쓰는 사본입니다.',
        instead: '정본 `src/lib/faqData.ts` 를 고치세요. 그 뒤 `cd functions && npm run build` 로 사본을 갱신합니다.',
    },
    {
        match: (rel) => rel === 'functions/src/utils/beneficiaryReferences.ts',
        why: 'functions/prebuild 가 `src/lib/firestore/beneficiaryReferences.ts` 를 복사해 덮어쓰는 사본입니다.',
        instead: '정본 `src/lib/firestore/beneficiaryReferences.ts` 를 고치세요.',
    },
    {
        match: (rel) => rel === 'public/firebase-messaging-sw.js',
        why: 'prebuild 의 `scripts/generate-sw-config.ts` 가 .env 값으로 생성하는 파일입니다. 손으로 고치면 CI 가 ENV_FILE 로 채우는 전제가 깨집니다(D21).',
        instead: '템플릿(`scripts/generate-sw-config.ts` 가 읽는 원본)이나 .env 를 고치세요.',
    },
    {
        match: (rel) => rel.startsWith('functions/lib/'),
        why: 'tsc 빌드 산출물입니다.',
        instead: '`functions/src/` 의 소스를 고치세요.',
    },
    {
        match: (rel) => rel.startsWith('dist/'),
        why: 'Vite 빌드 산출물입니다.',
        instead: '`src/` 의 소스를 고치세요.',
    },
    {
        match: (rel) => rel.startsWith('coverage/') || rel.startsWith('node_modules/'),
        why: '생성물/의존성입니다.',
        instead: '편집 대상이 아닙니다.',
    },
];

/** 저장소 루트 기준 상대경로로 정규화한다. 저장소 밖이면 null. */
export function toRepoRelative(filePath, repoRoot = root) {
    if (!filePath) return null;
    const rel = path.relative(repoRoot, path.resolve(repoRoot, filePath)).replace(/\\/g, '/');
    return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
}

/**
 * 이 경로를 편집해도 되는가.
 * @returns {{blocked: false} | {blocked: true, why: string, instead: string}}
 */
export function check(rel) {
    if (!rel) return { blocked: false };
    const hit = BLOCKED.find((rule) => rule.match(rel));
    return hit ? { blocked: true, why: hit.why, instead: hit.instead } : { blocked: false };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
    let filePath = '';
    try {
        const data = JSON.parse(fs.readFileSync(0, 'utf8'));
        filePath = data?.tool_input?.file_path || data?.file_path || '';
    } catch {
        process.exit(0);
    }

    const rel = toRepoRelative(filePath);
    const verdict = check(rel);
    if (!verdict.blocked) process.exit(0);

    process.stderr.write(
        `⛔ [pre-edit-guard] ${rel} 는 편집 대상이 아닙니다.\n` +
        `   이유: ${verdict.why}\n` +
        `   대신: ${verdict.instead}\n`
    );
    process.exit(2);
}
