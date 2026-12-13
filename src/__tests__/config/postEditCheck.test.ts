/**
 * `scripts/agent-hooks/post-edit-check.mjs` 의 판정 계약 테스트.
 *
 * ## 왜 필요한가
 * 이 훅은 편집 직후 자동 검증(agents.md §2)의 in-session 배선이다. husky(커밋)·CI(푸시)와
 * 달리 세션 중 단계가 비어 있던 것을 메운다.
 *
 * 그런데 **이 게이트의 고장 방식은 "실패"가 아니라 "조용한 통과"** 다. 실제로 도입 시점에
 * 그랬다: eslint 를 `--max-warnings=0` 없이 부르고 있어서, 이 저장소의 주요 규칙
 * (`no-explicit-any` 등)이 **warning** 이라 eslint 가 exit 0 을 냈다. 훅은 초록인데
 * 커밋(lint-staged, `--max-warnings=0`)에서 막히는 — 메우려던 그 사각지대가 그대로 남았다.
 *
 * 그래서 "무엇을 어떤 엄격도로 부르는가" 를 여기서 고정한다. 실제 eslint 를 돌리지 않아
 * 빠르고, 회귀(옵션 누락·라우팅 변경)는 이 테스트가 잡는다.
 */
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { decide, toRepoRelative } from '../../../scripts/agent-hooks/post-edit-check.mjs';

const ROOT = path.resolve(__dirname, '..', '..', '..');

describe('toRepoRelative', () => {
    it('저장소 안 파일은 / 구분자 상대경로로 정규화한다', () => {
        expect(toRepoRelative(path.join(ROOT, 'src', 'lib', 'callable.ts'), ROOT))
            .toBe('src/lib/callable.ts');
    });

    it('저장소 밖 파일은 null — 훅이 손대지 않는다', () => {
        expect(toRepoRelative(path.join(ROOT, '..', 'other', 'x.ts'), ROOT)).toBeNull();
    });

    it('경로가 없으면 null (stdin 파싱 실패·비편집 도구)', () => {
        expect(toRepoRelative('', ROOT)).toBeNull();
        expect(toRepoRelative(undefined, ROOT)).toBeNull();
    });
});

describe('decide — 에이전트 문서', () => {
    it.each([
        '.agent/rules/cloud-functions.md',
        '.agent/skills/add-component/SKILL.md',
        'CLAUDE.md',
        'AGENTS_SHARED.md',
    ])('%s 는 check:agent-docs 로 검증한다', (rel) => {
        const { kind, cmd } = decide(rel);
        expect(kind).toBe('agent-docs');
        expect(cmd).toContain('check:agent-docs');
    });
});

describe('decide — 코드', () => {
    it.each(['src/lib/callable.ts', 'src/App.tsx', 'scripts/audit.ts', 'functions/src/index.ts'])(
        '%s 는 eslint 로 검증한다',
        (rel) => {
            expect(decide(rel).kind).toBe('eslint');
        },
    );

    it('⚠️ eslint 는 --max-warnings=0 으로 부른다 (커밋 게이트와 같은 엄격도)', () => {
        // 이 옵션이 빠지면 warning 규칙 위반이 훅을 통과해 in-session 사각지대가 되살아난다.
        // lint-staged 의 `eslint --fix --max-warnings=0 --no-warn-ignored` 와 짝을 맞춘 것이다.
        const { cmd } = decide('src/lib/callable.ts');
        expect(cmd).toContain('--max-warnings=0');
    });

    it('무시 대상 파일 편집이 경고로 실패하지 않게 --no-warn-ignored 를 붙인다', () => {
        expect(decide('src/lib/callable.ts').cmd).toContain('--no-warn-ignored');
    });

    it('공백이 있는 경로도 한 인수로 넘어간다', () => {
        expect(decide('src/some dir/a.ts').args?.at(-1)).toBe('src/some dir/a.ts');
    });

    // 보안 점검 20번 — 파일 이름에 든 명령이 실행되던 길
    it('파일 이름은 셸을 거치지 않고 "--" 뒤 한 인수로만 넘어간다', () => {
        const evil = 'src/a"; calc; ".ts';
        const { file, args } = decide(evil);
        expect(file).toBe(process.execPath);
        expect(args?.at(-1)).toBe(evil);
        expect(args?.at(-2)).toBe('--');
        expect(args?.[0]).toMatch(/eslint[\\/]bin[\\/]eslint\.js$/);
        expect(args).toEqual(expect.arrayContaining(['--max-warnings=0', '--no-warn-ignored']));
    });
});

describe('decide — 검증 생략', () => {
    it.each([
        'README.md',                      // 에이전트 문서가 아닌 일반 md
        'src/index.css',
        'package.json',
        'firestore.rules',
        'public/manifest.json',
    ])('%s 는 건너뛴다 (agents.md §2.2 표와 같은 구분)', (rel) => {
        const { kind, cmd } = decide(rel);
        expect(kind).toBe('skip');
        expect(cmd).toBeNull();
    });

    it('경로가 null 이면 건너뛴다 — 훅이 작업을 막아선 안 된다', () => {
        expect(decide(null).kind).toBe('skip');
    });
});
