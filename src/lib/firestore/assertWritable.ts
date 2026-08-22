/**
 * 쓰기 직전 식별 필드 검증.
 *
 * ## 왜 필요한가
 *
 * 이 프로젝트의 Zod 스키마는 모든 필드에 `.catch()` 폴백을 둔다. 읽기 경로에서는 옳다 —
 * Firestore 의 이상한 문서 하나가 화면을 통째로 죽이면 안 되므로, 값을 기본값으로 바꿔
 * 렌더를 살린다(AI_RULES.md).
 *
 * 그런데 **같은 스키마가 쓰기 경로에도 쓰인다**(`addActivityRecord` 등의
 * `Schema.parse(data)`). 여기서는 그 폴백이 정반대로 작동한다: 잘못된 입력을 거부하는 대신
 * **빈 값으로 바꿔 저장한다.** 실측으로 확인된 동작이다 —
 * `ActivityRecordFormDataSchema.parse({ beneficiaryId: undefined, date: 12345 })` 는 던지지 않고
 * `{ beneficiaryId: '', date: '' }` 를 돌려준다.
 *
 * 그렇게 저장된 문서는 이용자에도 날짜에도 매달리지 않아 어느 화면에도 나타나지 않는다.
 * 사용자는 "저장됐다"는 토스트를 보고, 정작 기록은 조회되지 않는다. 뒤에서 고아 참조
 * 점검(`auditOrphanReferences`)이 주 1회 줍는 것이 유일한 발견 경로다.
 *
 * ## 왜 Sentry 로 보내는가
 *
 * {@link ExpectedUserError} 로 만들지 않는다. 식별 필드가 비어 도착한 것은 업무 규칙이 막은
 * 정상 경로가 아니라 **화면·훅의 결함**이므로, 추이가 보여야 고칠 수 있다. 문구에 필드
 * 이름만 담고 값은 담지 않으므로 개인정보가 나갈 여지도 없다.
 */

/** 식별 필드가 비어 저장을 거부했을 때. 앱 결함 신호이므로 Sentry 보고 대상이다. */
export class MissingRequiredFieldError extends Error {
    constructor(
        public readonly resource: string,
        public readonly fields: readonly string[]
    ) {
        super(`저장에 필요한 정보가 비어 있어 저장하지 않았습니다. (${resource}: ${fields.join(', ')})`);
        this.name = 'MissingRequiredFieldError';
    }
}

/**
 * `parsed` 에서 `required` 필드가 비었으면 던진다. 스키마 `.parse()` **직후**에 부른다 —
 * 폴백이 이미 값을 갈아치운 뒤라 원본이 아니라 결과를 봐야 한다.
 *
 * 빈 판정은 `''`·`null`·`undefined` 다. `0`·`false` 는 정상 값이므로 통과시킨다.
 */
export function assertRequiredFields<T extends Record<string, unknown>>(
    resource: string,
    parsed: T,
    required: readonly (keyof T & string)[]
): T {
    const missing = required.filter((k) => {
        const v = parsed[k];
        return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    });
    if (missing.length > 0) throw new MissingRequiredFieldError(resource, missing);
    return parsed;
}
