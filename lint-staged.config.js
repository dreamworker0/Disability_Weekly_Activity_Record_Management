/**
 * lint-staged 설정 (pre-commit 3단계).
 *
 * 함수형인 이유: 윈도우에서 npx 는 cmd.exe 를 거치고 cmd 의 명령줄 한도는 8191자다.
 * 파일 140개를 스테이징한 일괄 변경(색상 토큰 치환, 2026-09)이 eslint 단계에서
 * "명령줄이 너무 깁니다" 로 실패해 커밋 자체가 막혔다.
 * 목록이 길면 파일 목록 대신 전체를 대상으로 돌린다 — 느리지만 검증 범위는 더 넓다.
 */
import path from 'node:path';

// cmd 한도(8191) 에서 명령 이름·옵션 몫을 넉넉히 뺀 값
const MAX_ARGS_LENGTH = 6000;

const quote = (files) => files.map((f) => `"${path.relative(process.cwd(), f)}"`).join(' ');

export default {
    '*.{ts,tsx,js,jsx}': (files) => {
        const args = quote(files);
        if (args.length > MAX_ARGS_LENGTH) {
            return ['eslint --fix --max-warnings=0 --no-warn-ignored .', 'vitest run'];
        }
        return [
            `eslint --fix --max-warnings=0 --no-warn-ignored ${args}`,
            `vitest related --run ${args}`,
        ];
    },
    'functions/src/**/*.ts': [
        // 테스트 파일까지 타입 검사한다(tsconfig.typecheck.json) — 빌드용 tsconfig 는 __tests__ 를 뺀다.
        "bash -c 'cd functions && npm run typecheck'",
        "bash -c 'cd functions && npx jest --passWithNoTests --testPathIgnorePatterns=emulator --findRelatedTests \"$@\"' --",
    ],
};
