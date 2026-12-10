/**
 * 프론트 ↔ Cloud Functions **공유 파일 목록** — 복사와 드리프트 검사가 함께 쓰는 정본.
 *
 * ## 왜 복사인가
 *
 * Firebase 배포는 `functions/` 디렉터리만 업로드한다. 그래서 Cloud Functions 는 `src/` 를
 * import 할 수 없고, 공유해야 하는 코드는 **빌드 시 복사**로 옮긴다
 * (`functions/prebuild` → `scripts/copy-shared-to-functions.mjs`).
 *
 * ## 이 방식의 고장 방식 — 조용하다
 *
 * 복사본은 git 에 추적된다. 그래서 다음 두 가지가 **아무 에러 없이** 일어날 수 있다:
 *
 *  1. 사본을 직접 고친다 → 다음 빌드가 원본으로 덮어써 **변경이 사라진다**.
 *  2. 원본만 고치고 functions 를 재빌드하지 않는다 → 두 사본이 어긋난 채 커밋되고,
 *     서버가 **낡은 코드**로 돈다(`askAI` 가 옛 FAQ 를 내는 식).
 *
 * 그래서 세 겹으로 막는다:
 *  - `.claude` PreToolUse 훅이 사본 편집을 차단한다(에이전트 세션 한정)
 *  - `npm run check:shared-drift` 가 원본↔사본 내용을 대조한다(CI · pre-push — 모두에게 적용)
 *  - 아래 목록이 그 둘의 **단일 출처**다. 새 공유 파일은 여기만 추가하면 둘 다 따라온다.
 *
 * @typedef {{ source: string, target: string, why: string }} SharedFile
 */

/**
 * 사본 상단에 붙는 배너 — 그 파일을 열어 본 사람이 직접 고치지 않게 한다.
 *
 * ⚠️ 이 함수는 **부수효과가 없는 이 모듈**에 있어야 한다. 복사 스크립트
 * (`copy-shared-to-functions.mjs`)는 import 만으로 복사를 수행하므로, 드리프트 검사가
 * 그쪽에서 가져오면 **검사가 드리프트를 고쳐 버려 항상 통과한다**(실제로 그랬다).
 */
export function banner(source) {
    return [
        '// ⚠️ 이 파일은 생성된 사본입니다 — 직접 고치지 마세요. 다음 빌드가 덮어씁니다.',
        `// 정본: ${source}`,
        '// 복사: functions/prebuild → scripts/copy-shared-to-functions.mjs',
        '',
    ].join('\n');
}

/** @type {SharedFile[]} */
export const SHARED_FILES = [
    {
        source: 'src/lib/faqData.ts',
        target: 'functions/src/utils/faqData.ts',
        why: 'askAI·피드백 초안 생성이 FAQ 본문을 프롬프트에 싣는다 — 프론트 FAQ 화면과 같은 내용이어야 한다',
    },
    {
        source: 'src/lib/firestore/beneficiaryReferences.ts',
        target: 'functions/src/utils/beneficiaryReferences.ts',
        why: '이용자 참조 컬렉션 목록 — 삭제 가드(프론트)와 고아 감사(서버)가 같은 목록을 봐야 한다',
    },
    {
        source: 'src/lib/billingDate.ts',
        target: 'functions/src/utils/billingDate.ts',
        why: '청구 경계 판정 — 하루라도 다르게 보면 한 달치 요금이 달라진다. 프론트 미리보기와 서버 청구액이 같아야 한다',
    },
    {
        source: 'src/lib/hhmm.ts',
        target: 'functions/src/utils/hhmm.ts',
        why: 'HH:mm 구간 길이 — 프론트 기록지와 서버 대시보드가 같은 활동기록에서 다른 시간을 내면 안 된다',
    },
    {
        source: 'src/lib/miniMarkdown.ts',
        target: 'functions/src/utils/miniMarkdown.ts',
        why: '건의 답변 마크다운 해석 — 운영자 화면·알림함과 답변 푸시·이메일이 같은 글을 다르게 보여 주면 안 된다',
    },
];
