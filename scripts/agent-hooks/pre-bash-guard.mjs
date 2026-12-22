#!/usr/bin/env node
/**
 * PreToolUse(Bash) 훅 — **되돌리기 어려운 명령**을 실행 전에 막는다.
 *
 * 이 저장소에서 그런 명령은 셋이다:
 *
 *  1. **master 로 직접 푸시** — master 푸시가 곧 프로덕션 배포다(`deploy.yml`). GitHub
 *     브랜치 보호(2026-12-22~)도 거부하지만, 보호가 꺼져 있어도 막히도록 여기서 먼저 막는다.
 *     `.husky/pre-push` 가 같은 것을 막지만, 훅은 `--no-verify` 로 우회된다 —
 *     그래서 아래 2번과 함께 이중으로 둔다.
 *  2. **훅 우회**(`--no-verify` / `-n`) — type-check·lint·commitlint·빌드를 전부 건너뛴다.
 *  3. **직접 배포**(`firebase deploy`) — 정식 경로는 PR → 머지 → Actions 다. 손으로 배포하면
 *     CI 가 검증하지 않은 산출물이 라이브로 나가고, 어떤 커밋이 배포됐는지 기록도 남지 않는다.
 *
 * 셋 다 **정당한 예외가 있다**(핫픽스, 자동 경로 장애). 그래서 완전 차단이 아니라
 * 환경변수로 명시하게 한다 — 우회 자체를 의도적인 행위로 만든다.
 *
 * 훅 계약: stdin 으로 tool_input JSON 을 받는다. 통과면 침묵 + exit 0,
 * 차단이면 stderr 에 이유 + exit 2. 파싱 실패는 조용히 통과한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);

/**
 * 명령 문자열을 **실행 단위 조각**으로 자른다.
 *
 * 정규식을 명령 전체에 걸면 문자열·히어독 **안의 텍스트**까지 잡는다. 실제로 이 훅을 만들면서
 * 겪었다 — 문서에 "직접 배포(`firebase deploy`)" 라고 쓰는 히어독이 배포 명령으로 오인됐다.
 * 그래서 조각의 **맨 앞**만 본다: 문서 텍스트 줄은 위험 명령으로 시작하지 않는다.
 *
 * 완벽하지는 않다(히어독 본문에 `firebase deploy` 로 시작하는 줄이 있으면 여전히 잡힌다).
 * 그런 경우를 위해 각 규칙에 우회 환경변수를 둔다.
 */
export function segments(command) {
    return command.split(/\n|&&|\|\||;|\|/).map((s) => s.trim()).filter(Boolean);
}

/**
 * 조각 앞에 붙은 `VAR=값` 프리픽스와 `npx`/`npm exec` 를 벗겨 실제 명령만 남긴다.
 *
 * PowerShell 도구도 이 훅을 탄다(settings.json matcher `Bash|PowerShell`). PowerShell 에서는
 * 호출 연산자(`& git …`)와 확장자(`git.exe`, `npx.cmd`)가 붙을 수 있어 함께 벗긴다 —
 * 안 벗기면 `& git push origin master` 가 `^git` 에 안 걸려 조용히 통과한다.
 */
function stripPrefix(segment) {
    return segment
        .replace(/^&\s*/, '')
        .replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*/, '')
        .replace(/^(npx|npm)\.(?:exe|cmd)\b/i, '$1')
        // 옵션은 종류를 가리지 않고 값까지 벗긴다(`npx --registry URL firebase deploy`). 어떤 옵션이 값을
        // 받는지는 알 수 없으므로, 뒤따르는 낱말이 검사 대상 명령(git·npm·firebase)이면 값으로 보지 않는다.
        // `-p`/`--package` 는 값이 `firebase-tools` 일 수 있어 따로 둔다.
        .replace(/^(?:npx|npm\s+exec)\s+(?:(?:(?:-p|--package)\s+\S+|-\S+(?:\s+(?!(?:git|npm|firebase|firebase-tools)(?:[@.\s]|$))[^-\s]\S*)?)\s+)*/, '')
        .replace(/^(git|firebase|firebase-tools)\.(?:exe|cmd)\b/i, '$1');
}

/**
 * 차단 규칙. `escape` 는 이 규칙을 넘기는 환경변수 이름이다.
 * 정규식은 각 조각의 **앞부분**에 앵커(`^`)로 적용된다.
 */
export const RULES = [
    {
        name: 'master 직접 푸시',
        // `git push origin master`, `git push -u origin master`, `git push origin HEAD:master`.
        // 뒤쪽 `[\s:](?:master|main)(?=\s|$)` — `\b` 만으로는 `chore/master-cleanup-docs` 같은
        // **브랜치 이름 안의 master** 까지 잡는다. 인자 하나가 통째로 master/main 일 때만 막는다.
        // (master 를 체크아웃한 채 인자 없는 `git push` 는 알 수 없다 — .husky/pre-push 가 맡는다.)
        re: /^git\s+push\b[^\n]*[\s:](?:master|main)(?=\s|$)/,
        escape: 'ALLOW_MASTER_PUSH',
        why: 'master 푸시는 곧 프로덕션 배포입니다(deploy.yml). GitHub 브랜치 보호도 직접 푸시를 거부합니다.',
        instead: '브랜치 → PR → CI 통과 → 머지. 핫픽스와 롤백도 PR 로 올립니다(`ALLOW_MASTER_PUSH=1` 은 로컬 훅만 통과시킵니다).',
    },
    {
        name: '훅 우회',
        re: /^git\s+(?:commit|push|merge|rebase)\b[^\n]*(?:--no-verify|\s-n(?=\s|$))/,
        escape: 'ALLOW_NO_VERIFY',
        why: '--no-verify 는 type-check·lint·commitlint·빌드 게이트를 전부 건너뜁니다.',
        instead: '실패한 게이트를 고치세요. 정말 우회해야 하면 `ALLOW_NO_VERIFY=1` 을 붙이고 PR 본문에 사유를 남깁니다.',
    },
    {
        name: '직접 배포',
        // `firebase deploy`, `npx -y firebase-tools@16.0.1 deploy`, `firebase --project X deploy`(전역 옵션이
        // 앞에 오는 꼴), `npm --prefix functions run deploy`·`npm run --prefix functions deploy`
        // (functions/package.json 의 배포 스크립트).
        // 에뮬레이터·조회 명령은 잡지 않는다.
        re: /^(?:(?:firebase|firebase-tools)(?:@\S+)?(?:\s+-\S+(?:\s+(?!deploy\b)[^-\s]\S*)?)*\s+deploy\b|npm(?:\s+-\S+(?:\s+(?!run\b)[^-\s]\S*)?)*\s+run(?:-script)?\s+(?:-\S+\s+(?:(?!deploy(?:\s|$))[^-\s]\S*\s+)?)*deploy(?=\s|$))/,
        escape: 'ALLOW_MANUAL_DEPLOY',
        why: '정식 배포 경로는 PR → master 머지 → GitHub Actions 입니다. 손으로 배포하면 CI 가 검증하지 않은 산출물이 라이브로 나가고, 무엇이 배포됐는지 기록도 남지 않습니다.',
        instead: '자동 경로가 막혔을 때만 `ALLOW_MANUAL_DEPLOY=1` 로 명시하고, OPERATIONS.md 의 수동 배포 절차를 따르세요.',
    },
];

/**
 * 이 명령을 실행해도 되는가.
 * @param {string} command 실행하려는 셸 명령 전체
 * @param {Record<string,string|undefined>} env 우회 환경변수 조회용
 * @returns {{blocked: false} | {blocked: true, name: string, why: string, instead: string}}
 */
export function check(command, env = process.env) {
    if (!command) return { blocked: false };
    const parts = segments(command).map(stripPrefix);
    for (const rule of RULES) {
        if (!parts.some((p) => rule.re.test(p))) continue;
        // 환경변수는 셸 프리픽스(`VAR=1 git push`)나 PowerShell(`$env:VAR = '1'; git push`)로도
        // 올 수 있으므로 명령 문자열도 본다.
        const inEnv = Boolean(env[rule.escape]);
        const inCommand = new RegExp(`\\b${rule.escape}\\s*=`).test(command);
        if (inEnv || inCommand) continue;
        return { blocked: true, name: rule.name, why: rule.why, instead: rule.instead };
    }
    return { blocked: false };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
    let command = '';
    try {
        const data = JSON.parse(fs.readFileSync(0, 'utf8'));
        command = data?.tool_input?.command || data?.command || '';
    } catch {
        process.exit(0);
    }

    const verdict = check(command);
    if (!verdict.blocked) process.exit(0);

    process.stderr.write(
        `⛔ [pre-bash-guard] ${verdict.name} — 실행하지 않았습니다.\n` +
        `   이유: ${verdict.why}\n` +
        `   대신: ${verdict.instead}\n`
    );
    process.exit(2);
}
