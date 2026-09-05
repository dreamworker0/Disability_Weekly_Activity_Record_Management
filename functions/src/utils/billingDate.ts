// ⚠️ 이 파일은 생성된 사본입니다 — 직접 고치지 마세요. 다음 빌드가 덮어씁니다.
// 정본: src/lib/billingDate.ts
// 복사: functions/prebuild → scripts/copy-shared-to-functions.mjs
/**
 * billingDate — 청구 경계 판정의 **단일 정본**. 프론트와 Cloud Functions 가 공유한다.
 *
 * ## 왜 이 파일이 따로 있는가
 *
 * Cloud Functions 는 `src/` 를 import 할 수 없다 — Firebase 배포는 `functions/` 디렉터리만
 * 업로드한다. 그래서 예전에는 이 로직이 `src/lib/billingPolicy.ts` 와
 * `functions/src/utils/payment.ts` 에 **30줄 그대로**(주석까지) 복제돼 있었다.
 *
 * 이 코드가 정하는 것은 **한 달치 요금이 청구되는지 여부**다. 등록·종결 경계를 하루라도
 * 다르게 보면 금액이 달라진다. 그런 로직을 두 곳에 두면 과금 버그를 두 번 고쳐야 하고,
 * 한쪽만 고치면 프론트 미리보기와 서버 청구액이 어긋난다.
 *
 * 그래서 정본을 여기 하나로 두고, `functions/prebuild` 가 이 파일을
 * `functions/src/utils/billingDate.ts` 로 **복사**한다(`faqData.ts` 와 같은 방식).
 *
 * ## 이 파일을 고칠 때
 *
 * - **`functions/src/utils/billingDate.ts` 를 직접 고치지 말 것.** 다음 빌드가 덮어쓴다.
 *   (`.claude` PreToolUse 훅이 막고, `npm run check:shared-drift` 가 CI·pre-push 에서 잡는다.)
 * - 고친 뒤 `cd functions && npm run build` 로 사본을 갱신해 함께 커밋한다.
 * - **브라우저·Node 양쪽에서 도는 코드다.** DOM·Node 전용 API 를 쓰지 말 것.
 */

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** epoch ms → KST 기준 'YYYY-MM-DD'. 실행 환경 타임존에 영향받지 않는다. */
export function epochToKstDateKey(epochMs: number): string {
    return new Date(epochMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** epoch ms → KST 기준 청구월 'YYYY-MM'. */
export function toKstYearMonth(epochMs: number = Date.now()): string {
    return epochToKstDateKey(epochMs).slice(0, 7);
}

/** 청구월('YYYY-MM')의 과금 기준일('YYYY-MM-01'). */
export function billingBasisDate(billingMonth: string): string {
    return `${billingMonth}-01`;
}

/**
 * 날짜 값을 비교 가능한 'YYYY-MM-DD' 로 정규화한다. 판정 불가면 null.
 *
 * Firestore 문서의 날짜는 세 가지 모양으로 들어온다 — 폼이 저장한 'YYYY-MM-DD' 문자열,
 * Zod(`dateStringOrTimestamp`)가 Timestamp 를 변환한 ISO 문자열, 그리고 서버가 직접 읽은
 * Firestore Timestamp 객체.
 *
 * ISO 문자열·Timestamp 는 **UTC 기준**이라 그대로 앞 10자를 자르면 KST 자정 저장분이
 * **하루 앞으로 밀린다**(2026-08-10 00:00 KST = 2026-08-09T15:00Z).
 * 청구 경계가 하루 밀리면 한 달치 요금이 달라지므로 여기서 KST 로 되돌린다.
 */
export function toDateKey(value: unknown): string | null {
    if (!value) return null;

    if (typeof value === 'string') {
        const head = value.slice(0, 10);
        if (!DATE_KEY_PATTERN.test(head)) return null;
        // 'YYYY-MM-DD' 는 타임존 없는 로컬 날짜 — 이미 우리가 원하는 값이다.
        if (!value.includes('T')) return head;
        const ms = Date.parse(value);
        return Number.isNaN(ms) ? head : epochToKstDateKey(ms);
    }

    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : epochToKstDateKey(value.getTime());
    }

    // Firestore Timestamp (Admin/Web SDK 공통 — toDate() 보유 여부로 판별)
    const maybeTimestamp = value as { toDate?: () => Date };
    if (typeof maybeTimestamp.toDate === 'function') {
        const date = maybeTimestamp.toDate();
        return date instanceof Date && !Number.isNaN(date.getTime())
            ? epochToKstDateKey(date.getTime())
            : null;
    }

    return null;
}

// ─── 재적 판정 ────────────────────────────────────────────────

/** 재적 판정에 필요한 최소 필드 — Beneficiary 전체를 요구하지 않아 부분 객체·서버 raw 문서에도 쓸 수 있다. */
export interface BillingEnrollmentFields {
    registrationDate?: unknown;
    terminationDate?: unknown;
    isActive?: boolean;
    createdAt?: unknown;
}

/**
 * 기준일(`basisDate`, 'YYYY-MM-DD') 시점에 재적 중인 당사자인지 판정한다.
 *
 * - 등록일자가 기준일보다 **뒤**면 아직 미재적. 등록일자가 없으면 생성일시로 대체하고,
 *   둘 다 없는 레거시 문서는 "이미 등록됨"으로 본다(과거 문서 수백 건이 등록일자 없이 존재).
 * - 종결일자가 있으면 **종결일 당일까지 재적**(끝 경계 포함). 9/9 종결 → 9/1 기준 재적.
 * - 종결일자가 없을 때만 `isActive` 가 이용 여부의 진실이 된다(스키마 주석과 동일한 규칙).
 *   이 경우 언제 종결했는지 알 수 없으므로 과거 청구월을 소급 재계산하지 않는다.
 */
export function isEnrolledOn(beneficiary: BillingEnrollmentFields, basisDate: string): boolean {
    const start = toDateKey(beneficiary.registrationDate) ?? toDateKey(beneficiary.createdAt);
    if (start && start > basisDate) return false;

    const end = toDateKey(beneficiary.terminationDate);
    if (!end) return beneficiary.isActive !== false;
    return end >= basisDate;
}

/** 기준일 시점 재적 인원 수. 청구 금액의 유일한 근거다. */
export function countEnrolledOn(
    beneficiaries: readonly BillingEnrollmentFields[],
    basisDate: string,
): number {
    return beneficiaries.reduce((count, b) => (isEnrolledOn(b, basisDate) ? count + 1 : count), 0);
}
