#!/usr/bin/env node
/**
 * 보안 감사 스크립트 — `npm audit` 결과를 심각도별로 리포트하고 게이트 판정을 낸다.
 * 실행: `npm run audit` (pre-push 훅에서도 돈다)
 *
 * 디렉터리마다 audit 을 **두 번** 돌린다:
 *   ① `--omit=dev` → 배포물에 들어가는 의존성
 *   ② 전체        → ①을 빼면 개발 전용
 *
 * 왜 나누는지와 차단 기준은 `lib/auditPolicy.ts` 에 있다. 요약하면 **프로덕션은 High 부터
 * 차단, 개발 전용은 Critical 만 차단**이다.
 */
import { execSync } from 'child_process';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
    type AuditCounts,
    type AuditScope,
    decideAuditOutcome,
    devOnlyCounts,
    emptyCounts,
    parseAuditCounts,
} from './lib/auditPolicy';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

/**
 * `npm audit --json` 을 돌려 집계를 돌려준다. 읽지 못하면 `null`.
 *
 * npm audit 은 취약점을 찾으면 **비정상 종료 코드**를 내면서도 stdout 에는 정상적인 JSON 을
 * 쓴다. 그래서 예외 경로에서도 `err.stdout` 을 같은 방식으로 파싱한다.
 */
function auditCounts(dir: string, prodOnly: boolean): AuditCounts | null {
    const cmd = prodOnly ? 'npm audit --json --omit=dev' : 'npm audit --json';
    const opts = { cwd: dir, encoding: 'utf-8' as const, timeout: 60_000, stdio: ['pipe', 'pipe', 'ignore'] as const };
    try {
        return parseAuditCounts(execSync(cmd, opts));
    } catch (err: unknown) {
        return parseAuditCounts((err as { stdout?: string })?.stdout ?? '');
    }
}

function line(counts: AuditCounts): string {
    const parts: string[] = [];
    if (counts.critical > 0) parts.push(`🔴 Critical ${counts.critical}`);
    if (counts.high > 0) parts.push(`🟠 High ${counts.high}`);
    if (counts.moderate > 0) parts.push(`🟡 Moderate ${counts.moderate}`);
    if (counts.low > 0) parts.push(`🟢 Low ${counts.low}`);
    return parts.length > 0 ? parts.join(' · ') : '취약점 없음';
}

function runScope(dir: string, label: string): AuditScope {
    console.log(`\n🔍 ${label} (${dir})`);
    console.log('─'.repeat(50));

    const prod = auditCounts(dir, true);
    const all = auditCounts(dir, false);

    if (!prod || !all) {
        console.log('   ⚠️  audit 결과를 읽지 못했습니다 (오프라인·레지스트리 장애 등).');
        return { label, prod: emptyCounts(), dev: emptyCounts(), unreadable: true };
    }

    const dev = devOnlyCounts(all, prod);
    console.log(`   📦 프로덕션(배포물): ${line(prod)}`);
    console.log(`   🧪 개발 전용      : ${line(dev)}`);
    return { label, prod, dev };
}

console.log('🛡️  보안 감사 리포트');
console.log('═'.repeat(50));

const scopes = [
    runScope(ROOT, '프론트엔드'),
    runScope(resolve(ROOT, 'functions'), 'Cloud Functions'),
];

console.log('\n' + '═'.repeat(50));
const outcome = decideAuditOutcome(scopes);
console.log('\n' + outcome.lines.join('\n'));

if (outcome.block) process.exit(1);
