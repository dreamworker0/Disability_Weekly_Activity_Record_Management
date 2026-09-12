/**
 * CI 의 `.env` 생성·검증 가드.
 *
 * ## 왜 테스트로 묶는가
 *
 * 2026-06-10 에 `ENV_FILE` 시크릿이 훼손된 채 빌드돼 `auth/invalid-api-key` 번들이 그대로
 * 라이브로 나간 장애가 있었다. 그 뒤 CI 에 "키가 실제로 들어 있는가" 검사가 붙었다.
 *
 * 그런데 그 검사가 **dependabot PR 을 통째로 막고 있었다.** dependabot 은 저장소 시크릿을
 * 받지 못해(러너 로그의 `Secret source: Dependabot`) `.env` 가 비고, 검증에서 멈춰
 * 빌드·테스트까지 가지도 못했다 — 의존성 올림의 안전성을 CI 가 아무것도 말해 주지 못했다.
 *
 * 그래서 dependabot 일 때만 자리표시자로 빌드하도록 열었다. 이 완화가 성립하는 이유는
 * **그 빌드 산출물이 업로드되지 않기 때문**이다(업로드는 master push 한정). 즉 자리표시자
 * 번들이 배포로 샐 경로가 없다.
 *
 * 이 파일은 그 전제들을 못 박는다. 하나라도 무너지면 2026-06-10 이 재현될 수 있다:
 *  - 판정은 **actor + 이벤트**로만 한다. 시크릿이 빈 것을 신호로 쓰면 진짜로 비었을 때
 *    조용히 통과하고, actor 만 보면 dependabot 자동 머지 시 **master push 가 자리표시자를
 *    타서** 가짜 키 번들이 배포된다.
 *  - `Validate .env` 는 **무조건** 돈다
 *  - 빌드 산출물 업로드는 **master push 한정**이다
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const ci = readFileSync(resolve(__dirname, '../../../.github/workflows/ci.yml'), 'utf8');

/** `- name: X` 로 시작해 다음 `- name:` 직전까지를 한 스텝으로 자른다. */
function step(name: string): string {
    const start = ci.indexOf(`- name: ${name}`);
    expect(start, `CI 에 '${name}' 스텝이 없다`).toBeGreaterThan(-1);
    const next = ci.indexOf('- name:', start + 1);
    return ci.slice(start, next === -1 ? undefined : next);
}

describe('CI — .env 생성 가드', () => {
    it('진짜 .env 생성은 dependabot PR 이 아닐 때 돈다', () => {
        expect(step('Create .env file')).toContain(
            "if: github.event_name != 'pull_request' || github.actor != 'dependabot[bot]'",
        );
    });

    it('자리표시자 .env 는 dependabot **PR** 에서만 돈다', () => {
        expect(step('Create placeholder .env (dependabot)')).toContain(
            "if: github.event_name == 'pull_request' && github.actor == 'dependabot[bot]'",
        );
    });

    /**
     * dependabot 자동 머지를 켜면 **master push 의 actor 도 dependabot** 이 된다. master push 는
     * 산출물을 업로드하고 deploy.yml 이 그걸 그대로 배포하므로, actor 만 보면 가짜 키 번들이
     * 라이브로 나간다. 이벤트 조건이 그 경로를 막는다 — 두 스텝 모두 이벤트를 함께 본다.
     */
    it('두 분기 모두 pull_request 이벤트를 함께 본다 (자동 머지로 master 가 자리표시자를 타지 않게)', () => {
        for (const name of ['Create .env file', 'Create placeholder .env (dependabot)']) {
            const guard = step(name).split('\n').find((l) => l.trim().startsWith('if:')) ?? '';
            expect(guard, `${name} 의 조건이 이벤트를 보지 않는다`).toContain('github.event_name');
        }
    });

    /**
     * 이 테스트가 이 파일의 핵심이다.
     *
     * "시크릿이 비었으면 자리표시자" 로 조건을 바꾸는 것이 더 간단해 보이지만, 그러면
     * **시크릿이 실수로 비었을 때 CI 가 조용히 자리표시자로 빌드해 통과시킨다.** 그게 정확히
     * 2026-06-10 장애의 모양이다. 판정 근거는 언제나 actor 여야 한다.
     */
    it('시크릿이 비었는지를 분기 조건으로 쓰지 않는다 (2026-06-10 장애 재현 방지)', () => {
        const guards = [
            step('Create .env file'),
            step('Create placeholder .env (dependabot)'),
        ].join('\n');
        const ifLines = guards.split('\n').filter((l) => l.trim().startsWith('if:'));

        expect(ifLines.length).toBe(2);
        for (const line of ifLines) {
            expect(line).not.toContain('ENV_FILE');
            expect(line).toContain('github.actor');
        }
    });

    it('Validate .env 는 조건 없이 항상 돈다 (자리표시자의 오타도 여기서 잡힌다)', () => {
        const validate = step('Validate .env');
        expect(validate.split('\n').some((l) => l.trim().startsWith('if:'))).toBe(false);
    });

    it('Validate .env 가 검사하는 키에 API 키와 reCAPTCHA 키가 들어 있다', () => {
        const validate = step('Validate .env');
        expect(validate).toContain('VITE_FIREBASE_API_KEY');
        // 없으면 App Check 가 조용히 꺼진 채 빌드가 통과한다(ADR-0008).
        expect(validate).toContain('VITE_RECAPTCHA_V3_SITE_KEY');
    });

    it('자리표시자가 Validate 의 필수 키를 모두 채운다', () => {
        const placeholder = step('Create placeholder .env (dependabot)');
        const required = step('Validate .env').match(/VITE_[A-Z0-9_]+|ALIMTALK_[A-Z0-9_]+/g) ?? [];

        expect(required.length).toBeGreaterThan(0);
        for (const key of required) {
            expect(placeholder, `자리표시자에 ${key} 가 없다`).toMatch(
                new RegExp(`^\\s*${key}=.+$`, 'm'),
            );
        }
    });

    /**
     * 이 불변식이 위 완화를 성립시킨다. 자리표시자로 만든 번들이 업로드되면
     * deploy.yml 이 그것을 내려받아 배포한다 — 가짜 키 번들이 라이브로 나간다.
     */
    it('빌드 산출물 업로드는 master push 한정이다 (자리표시자 번들이 배포로 새지 않는다)', () => {
        const upload = step('Upload build output for deploy');
        expect(upload).toContain("github.event_name == 'push'");
        expect(upload).toContain("github.ref == 'refs/heads/master'");
    });

    it('자리표시자 값은 실제 도메인이 아니다 (혹시 실행돼도 조용히 동작하지 않는다)', () => {
        const placeholder = step('Create placeholder .env (dependabot)');
        expect(placeholder).not.toContain('disability-record-app');
        expect(placeholder).toContain('.invalid');
    });
});
