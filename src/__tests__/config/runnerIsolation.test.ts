/**
 * 배포 러너 격리 — 운영 키를 쓰는 잡과 신뢰하지 않는 코드를 돌리는 상주 러너를 섞지 않는다.
 *
 * ## 왜 테스트로 묶는가
 *
 * 한때 배포(deploy.yml)가 `vars.DEPLOY_RUNNER=self-hosted` 로 PC(WSL) 러너에서 돌았다. 그 러너는
 * PR CI 와 **같은 상주 러너**라 PR·Dependabot 코드가 `npm ci`(install 스크립트 포함)로 돌고,
 * ~/.npm·npx 캐시·러너 바이너리가 잡 사이에 남는다. 악성 패키지 하나가 그 캐시를 오염시키면
 * 다음 배포 잡의 운영 서비스 계정 키(프로젝트 전체 권한)를 가져갈 수 있었다.
 *
 * 설정 한 줄(`runs-on`)이 이 경계를 정하고, 예산 압박으로 되돌리고 싶어지기 쉬운 자리라
 * 여기서 못 박는다:
 *  - deploy.yml 의 모든 잡은 **ubuntu-latest 리터럴**이다(변수 스위치 없음)
 *  - ci.yml 의 모든 잡도 **ubuntu-latest 리터럴**이다(예전 CI_RUNNER 스위치는 없앴다)
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { resolve } from 'path';

const workflow = (name: string) =>
    readFileSync(resolve(__dirname, `../../../.github/workflows/${name}`), 'utf8');

/** 주석을 뺀 `runs-on:` 줄의 값들 */
const runsOnValues = (yml: string) =>
    yml
        .split('\n')
        .filter((l) => /^\s*runs-on:/.test(l))
        .map((l) => l.replace(/^\s*runs-on:\s*/, '').trim());

describe('deploy.yml — 호스티드 고정', () => {
    const deploy = workflow('deploy.yml');

    it('모든 잡의 runs-on 이 ubuntu-latest 리터럴이다', () => {
        const values = runsOnValues(deploy);
        expect(values.length).toBeGreaterThanOrEqual(2); // gate + deploy
        for (const v of values) expect(v).toBe('ubuntu-latest');
    });

    it('러너를 바꾸는 변수 스위치를 쓰지 않는다', () => {
        const code = deploy.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
        expect(code).not.toMatch(/vars\.DEPLOY_RUNNER/);
        expect(code).not.toMatch(/self-hosted/);
    });
});

describe('ci.yml — 호스티드 고정 (보안 점검 21번)', () => {
    const ci = workflow('ci.yml');

    // PR(외부인·Dependabot 포함)의 코드가 상주 러너에서 돌면 캐시·바이너리 오염이 다음 잡으로 번진다.
    // 예전 `vars.CI_RUNNER` 스위치는 변수 하나로 그 길을 조용히 되살릴 수 있었다.
    it('모든 잡의 runs-on 이 ubuntu-latest 리터럴이다', () => {
        const values = runsOnValues(ci);
        expect(values.length).toBeGreaterThanOrEqual(1);
        for (const v of values) expect(v).toBe('ubuntu-latest');
    });

    it('러너를 바꾸는 변수 스위치를 쓰지 않는다', () => {
        const code = ci.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
        expect(code).not.toMatch(/vars\.CI_RUNNER/);
        expect(code).not.toMatch(/self-hosted/);
    });
});

/**
 * 배포 인증은 Workload Identity Federation — 장기 JSON 키(FIREBASE_SERVICE_ACCOUNT)를 쓰지 않는다.
 * GCP 공급자 조건이 `deploy.yml@refs/heads/master` 로 묶여 있으므로, 이 파일 이름·브랜치를
 * 바꾸면 GCP 쪽 조건도 함께 바꿔야 한다.
 */
describe('deploy.yml — 키 없는 배포 인증 (WIF)', () => {
    const deploy = workflow('deploy.yml');
    const code = deploy.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');

    it('서비스 계정 JSON 키 시크릿을 읽지 않는다', () => {
        expect(code).not.toMatch(/secrets\.FIREBASE_SERVICE_ACCOUNT/);
    });

    it('google-github-actions/auth 를 SHA 로 고정해 쓰고, 공급자를 지정한다', () => {
        expect(code).toMatch(/uses: google-github-actions\/auth@[0-9a-f]{40}/);
        expect(code).toContain('workloadIdentityPools/github/providers/github-deploy');
    });

    it('id-token: write 는 deploy 잡에만 있다 (gate 잡·워크플로 전체에는 없다)', () => {
        const matches = code.match(/id-token:\s*write/g) ?? [];
        expect(matches).toHaveLength(1);
        const gateBlock = code.slice(code.indexOf('  gate:'), code.indexOf('  deploy:'));
        expect(gateBlock).not.toMatch(/id-token/);
    });
});

/**
 * 장기 서비스 계정 키(FIREBASE_SERVICE_ACCOUNT)는 **어떤 워크플로도 쓰지 않는다.**
 * 마지막 사용처였던 preview.yml(PR 코드 빌드 + 운영 키)을 2026-10-03 제거했다. 이 테스트가
 * 초록이어야 GitHub 시크릿과 GCP 키를 폐기해도 아무것도 깨지지 않는다.
 */
describe('워크플로 전체 — 서비스 계정 키 시크릿 미사용', () => {
    const dir = resolve(__dirname, '../../../.github/workflows');
    const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

    it('preview.yml 이 없다 (PR 코드가 운영 Hosting 권한에 닿던 경로)', () => {
        expect(files).not.toContain('preview.yml');
    });

    it.each(files)('%s 는 secrets.FIREBASE_SERVICE_ACCOUNT 를 읽지 않는다', (f) => {
        const code = readFileSync(resolve(dir, f), 'utf8')
            .split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
        expect(code).not.toMatch(/secrets\.FIREBASE_SERVICE_ACCOUNT/);
    });
});
