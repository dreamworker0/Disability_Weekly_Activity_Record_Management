/**
 * `scripts/agent-hooks/pre-edit-guard.mjs` · `pre-bash-guard.mjs` 의 판정 계약 테스트.
 *
 * ## 왜 필요한가
 *
 * 형제 훅(`post-edit-check.mjs`)과 같은 이유다 — **이 게이트들의 고장 방식은 "실패" 가 아니라
 * "조용한 통과"** 다. 정규식 하나가 어긋나거나 경로 하나를 놓치면 훅은 계속 exit 0 을 내고,
 * 아무도 그것을 알아채지 못한 채 막으려던 일이 그대로 일어난다.
 *
 * 두 훅이 막는 것은 **되돌리기 비싼 일**이다:
 *  - 빌드가 덮어쓰는 사본을 고쳐서 변경이 조용히 사라지거나 두 사본이 어긋나는 것
 *  - master 직접 푸시(= 프로덕션 배포), 훅 우회, 손 배포
 *
 * 실제 파일 시스템이나 git 을 건드리지 않고 판정 함수만 본다 — 빠르고, 회귀만 잡는다.
 */
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { check as checkEdit, toRepoRelative } from '../../../scripts/agent-hooks/pre-edit-guard.mjs';
import { check as checkBash } from '../../../scripts/agent-hooks/pre-bash-guard.mjs';

const ROOT = path.resolve(__dirname, '..', '..', '..');

const editVerdict = (rel: string) => checkEdit(rel) as { blocked: boolean; why?: string; instead?: string };

describe('pre-edit-guard — 빌드가 덮어쓰는 사본', () => {
    it.each([
        ['functions/src/utils/faqData.ts', 'src/lib/faqData.ts'],
        ['functions/src/utils/beneficiaryReferences.ts', 'src/lib/firestore/beneficiaryReferences.ts'],
    ])('%s 편집을 막고 정본(%s)을 안내한다', (copy, origin) => {
        const v = editVerdict(copy);
        expect(v.blocked).toBe(true);
        // 안내가 정본을 실제로 가리켜야 한다 — 막기만 하고 어디를 고칠지 없으면 무용하다.
        expect(v.why ?? '').toBeTruthy();
        expect(editVerdict(copy).instead).toContain(origin);
    });

    it('정본은 자유롭게 편집할 수 있다', () => {
        expect(editVerdict('src/lib/faqData.ts').blocked).toBe(false);
        expect(editVerdict('src/lib/firestore/beneficiaryReferences.ts').blocked).toBe(false);
    });
});

describe('pre-edit-guard — 생성물', () => {
    it('public/firebase-messaging-sw.js 를 막는다 (D21 — CI 가 ENV_FILE 로 채운다)', () => {
        const v = editVerdict('public/firebase-messaging-sw.js');
        expect(v.blocked).toBe(true);
        expect(v.why).toContain('D21');
    });

    it.each([
        'functions/lib/index.js',
        'functions/lib/utils/helpers.js',
        'dist/assets/index-abc123.js',
        'coverage/index.html',
    ])('%s 를 막는다', (rel) => {
        expect(editVerdict(rel).blocked).toBe(true);
    });

    it('비슷한 이름의 소스는 막지 않는다 (접두어 오탐 방지)', () => {
        for (const rel of [
            'functions/src/index.ts',
            'src/lib/dist-helpers.ts',
            'public/manifest.webmanifest',
            'public/firebase-messaging-sw.template.js',
        ]) {
            expect(editVerdict(rel).blocked).toBe(false);
        }
    });

    it('저장소 밖 경로·빈 값은 조용히 통과한다 (훅이 작업을 막아선 안 된다)', () => {
        // 플랫폼 무관하게 확실히 바깥인 경로
        expect(toRepoRelative(path.resolve(ROOT, '..', 'somewhere-else', 'x.ts'), ROOT)).toBeNull();
        expect(editVerdict('').blocked).toBe(false);
        expect(checkEdit(null).blocked).toBe(false);
    });

    // 이 저장소는 Windows 와 리눅스(클라우드 세션) 양쪽에서 작업된다. 리눅스의
    // `path.resolve` 는 `C:/x` 를 절대경로로 보지 않아 저장소 **안** 상대경로로 접어 버린다 —
    // 그러면 저장소 밖 파일이 검사 대상이 되고, 최악의 경우 엉뚱한 경로를 막는다.
    // (CI 가 리눅스라 이 차이를 잡아 줬다.)
    it('드라이브 문자 절대경로를 플랫폼 무관하게 판정한다', () => {
        expect(toRepoRelative('C:/somewhere/else/x.ts', 'D:/repo')).toBeNull();
        expect(toRepoRelative('D:\\repo\\src\\lib\\x.ts', 'D:\\repo')).toBe('src/lib/x.ts');
        // 드라이브 문자 대소문자는 무시한다(Windows 는 구분하지 않는다)
        expect(toRepoRelative('d:/repo/src/x.ts', 'D:/repo')).toBe('src/x.ts');
        // 접두어만 같고 다른 디렉터리인 경우를 저장소 안으로 오인하지 않는다
        expect(toRepoRelative('D:/repo-other/src/x.ts', 'D:/repo')).toBeNull();
    });
});

describe('pre-bash-guard — master 직접 푸시', () => {
    it.each([
        'git push origin master',
        'git push -u origin master',
        'git push --force origin master',
        'git push origin HEAD:master',
        'git push origin main',
    ])('%s 를 막는다', (cmd) => {
        expect(checkBash(cmd, {}).blocked).toBe(true);
    });

    it('ALLOW_MASTER_PUSH 로 명시하면 통과한다 (환경변수·셸 프리픽스 둘 다)', () => {
        expect(checkBash('git push origin master', { ALLOW_MASTER_PUSH: '1' }).blocked).toBe(false);
        expect(checkBash('ALLOW_MASTER_PUSH=1 git push origin master', {}).blocked).toBe(false);
    });

    it('브랜치 푸시는 막지 않는다', () => {
        for (const cmd of [
            'git push -u origin fix/some-branch',
            'git push origin chore/master-cleanup-docs',
            'git push',
        ]) {
            expect(checkBash(cmd, {}).blocked).toBe(false);
        }
    });
});

describe('pre-bash-guard — 훅 우회', () => {
    it.each([
        'git commit --no-verify -m "x"',
        'git commit -n -m "x"',
        'git push --no-verify',
    ])('%s 를 막는다', (cmd) => {
        expect(checkBash(cmd, {}).blocked).toBe(true);
    });

    it('ALLOW_NO_VERIFY 로 명시하면 통과한다', () => {
        expect(checkBash('git commit --no-verify -m "x"', { ALLOW_NO_VERIFY: '1' }).blocked).toBe(false);
    });

    it('-n 이 다른 뜻인 명령은 막지 않는다', () => {
        // `git log -n 5` 등 — 규칙은 commit/push/merge/rebase 에만 걸린다.
        expect(checkBash('git log -n 5', {}).blocked).toBe(false);
    });
});

describe('pre-bash-guard — 직접 배포', () => {
    it.each([
        'firebase deploy',
        'firebase deploy --only hosting',
        'npx firebase-tools deploy --only functions',
        'npx firebase-tools@16.0.1 deploy --only hosting',
        'npx -y firebase-tools@latest deploy',
        'npx --yes firebase-tools deploy',
        'npx -p firebase-tools firebase deploy',
        'npx -y --package=firebase-tools@16.0.1 firebase deploy --only hosting',
        'npm exec --package firebase-tools -- firebase deploy',
        'firebase --project disability-record-app deploy',
        'npx firebase --debug -P prod deploy --only functions',
        'npm --prefix functions run deploy',
        'cd functions && npm run deploy',
        'npm run --prefix functions deploy',
        'npm run --silent deploy',
        'npm run -s --prefix functions deploy',
        'npx --registry https://registry.npmjs.org firebase deploy',
        'npx --cache /tmp/npx --yes firebase-tools@16.0.1 deploy --only hosting',
        'npx --yes firebase.cmd deploy',
        'npx -y npm run deploy',
        'npm exec -- npm run deploy',
    ])('%s 를 막는다', (cmd) => {
        expect(checkBash(cmd, {}).blocked).toBe(true);
    });

    it('ALLOW_MANUAL_DEPLOY 로 명시하면 통과한다', () => {
        expect(checkBash('firebase deploy --only hosting', { ALLOW_MANUAL_DEPLOY: '1' }).blocked).toBe(false);
    });

    it('에뮬레이터·조회 명령은 막지 않는다 (일상 개발 경로)', () => {
        for (const cmd of [
            'firebase emulators:exec --only firestore "npm run test:rules"',
            'npx firebase emulators:start',
            'npx -y firebase-tools@16.0.1 emulators:start',
            'firebase functions:log',
            'firebase projects:list',
            'firebase --project demo-project emulators:start',
            'npx -p firebase-tools firebase emulators:start',
            'npm --prefix functions run build',
            'npm run deploy-notes',
            'npm run --prefix functions build',
            'npx --registry https://registry.npmjs.org firebase emulators:start',
            'npx --yes vitest run src/deploy.test.ts',
        ]) {
            expect(checkBash(cmd, {}).blocked).toBe(false);
        }
    });
});

describe('pre-bash-guard — 일반 명령', () => {
    it('평범한 명령은 통과한다', () => {
        for (const cmd of ['npm test', 'npm run build', 'git status', 'gh pr checks 1', '']) {
            expect(checkBash(cmd, {}).blocked).toBe(false);
        }
    });

    it('명령을 이어 붙여도 잡는다 (&& 뒤에 숨겨도)', () => {
        expect(checkBash('npm test && git push origin master', {}).blocked).toBe(true);
        expect(checkBash('npm run build; firebase deploy', {}).blocked).toBe(true);
    });

    // 이 훅을 만들면서 실제로 겪은 오탐이다 — 문서에 "직접 배포(`firebase deploy`)" 라고
    // 쓰는 히어독이 배포 명령으로 오인돼 문서 작성이 막혔다. 조각의 **맨 앞**만 보게 고쳤다.
    it('문자열·히어독 안의 텍스트를 명령으로 오인하지 않는다', () => {
        const heredoc = [
            "cat > doc.md <<'EOF'",
            '- 직접 배포(`firebase deploy`)는 정식 경로가 아니다',
            '- master 에 `git push origin master` 하지 말 것',
            '- `git commit --no-verify` 로 게이트를 건너뛰지 말 것',
            'EOF',
        ].join('\n');
        expect(checkBash(heredoc, {}).blocked).toBe(false);
    });

    it('환경변수 프리픽스와 npx 를 벗기고도 판정한다', () => {
        expect(checkBash('CI=1 firebase deploy --only hosting', {}).blocked).toBe(true);
        expect(checkBash('npx firebase deploy', {}).blocked).toBe(true);
        expect(checkBash('CI=1 npx firebase-tools deploy', {}).blocked).toBe(true);
    });
});

// `npx firebase *` 를 통째로 허용하면 firestore:delete·functions:delete 같은 운영 명령이 확인 없이 돈다.
// `emulators:exec` 도 넣지 않는다 — 뒤에 붙인 임의 명령을 실행하므로 배포를 그 안에 숨길 수 있다.
// 에뮬레이터 테스트는 이미 허용된 npm 스크립트(test:rules:ci · test:e2e:emulator)로 돌린다.
describe('settings.json — firebase 자동 허용 범위', () => {
    it('에뮬레이터 기동과 버전 확인만 확인 없이 실행된다', () => {
        const settings = JSON.parse(readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8')) as {
            permissions: { allow: string[] };
        };
        const firebaseRules = settings.permissions.allow.filter((r) => /firebase/.test(r)).sort();
        expect(firebaseRules).toEqual([
            'Bash(npx firebase --version)',
            'Bash(npx firebase emulators:start*)',
            'PowerShell(npx firebase --version)',
            'PowerShell(npx firebase emulators:start*)',
        ]);
        expect(settings.permissions.allow).not.toContain('Bash(npx *)');
        expect(settings.permissions.allow).not.toContain('PowerShell(npx *)');
    });
});

// 데스크톱 앱(윈도우)은 PowerShell 도구가 기본 셸이다. 한때 matcher 가 "Bash" 뿐이라
// PowerShell 로 친 master 푸시·손 배포가 이 훅을 아예 거치지 않았다.
describe('pre-bash-guard — PowerShell', () => {
    it.each([
        '& git push origin master',
        'git.exe push origin master',
        'npx.cmd firebase deploy',
        'npm run build; firebase.cmd deploy --only hosting',
    ])('%s 를 막는다', (cmd) => {
        expect(checkBash(cmd, {}).blocked).toBe(true);
    });

    it('$env: 로 우회 변수를 명시하면 통과한다', () => {
        expect(checkBash("$env:ALLOW_MASTER_PUSH = '1'; git push origin master", {}).blocked).toBe(false);
        expect(checkBash('$env:ALLOW_MANUAL_DEPLOY=1; npx firebase deploy', {}).blocked).toBe(false);
    });

    it('settings.json 이 Bash 가드를 PowerShell 에도 건다', () => {
        const settings = JSON.parse(readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8')) as {
            hooks: { PreToolUse: { matcher: string; hooks: { command: string }[] }[] };
        };
        const entry = settings.hooks.PreToolUse.find((e) =>
            e.hooks.some((h) => h.command.includes('pre-bash-guard.mjs')),
        );
        expect(entry?.matcher.split('|')).toEqual(expect.arrayContaining(['Bash', 'PowerShell']));
    });
});
