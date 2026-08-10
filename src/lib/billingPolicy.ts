/**
 * billingPolicy — 서비스 이용료 정책 (프론트 정본)
 *
 * 2026년 12월 31일까지 전면 무료, 2027년 1월부터 당사자 1인당 월 5,000원.
 * 랜딩·FAQ 문구와 결제 화면이 모두 이 상수를 참조한다.
 *
 * ## 과금 기준 — 매월 1일 재적 인원
 *
 * 청구월 1일에 **재적 중인** 당사자 수 × 단가로 계산한다. 일할 계산은 하지 않는다.
 * 사회복지기관이 이미 쓰는 "현원(現員)" 개념과 같아서 별도 설명이 필요 없고,
 * 청구액이 5,000원 단위로 떨어져 기관 회계·세금계산서가 단순해진다.
 *
 * 경계 판정은 등록일자·종결일자를 **양끝 포함**으로 본다 (`isEnrolledOn`):
 * - 8/10 등록 → 8/1 시점 미재적 → 8월 청구 없음, 9/1 시점 재적 → 9월부터 청구
 * - 9/9 종결 → 9/1 시점 재적(종결일 당일까지 이용) → 9월 청구, 10/1 시점 미재적 → 10월부터 없음
 * 이 "끝 경계 포함" 규칙은 `beneficiaryUtils.isTerminatedBeforeMonth` 의 월 단위 판정과
 * 같은 사고방식이다 — 종결한 달에도 그 달의 기록을 관리하므로 이용한 것으로 본다.
 *
 * ⚠️ Cloud Functions 는 `src/` 를 import 할 수 없어 같은 값·같은 판정을
 *    `functions/src/utils/payment.ts` 에 미러링해 두었다. 한쪽만 바꾸면
 *    화면 안내와 서버 청구액이 어긋나므로 **반드시 함께** 수정한다.
 */

/** 당사자(이용자) 1인당 월 이용료 (원). */
export const UNIT_PRICE_PER_BENEFICIARY = 5000;

/** 무료 이용 기간 종료일 (안내 문구용). */
export const FREE_PERIOD_END_LABEL = '2026년 12월 31일';

/** 유료 전환 시점 (안내 문구용). */
export const BILLING_START_LABEL = '2027년 1월';

/** 과금 기준 (안내 문구용). 화면·FAQ 가 이 문구를 그대로 쓴다. */
export const BILLING_BASIS_LABEL = '매월 1일 재적 인원';

/**
 * 유료 전환 시각 (epoch ms).
 * 2027-01-01 00:00 KST = 2026-12-31 15:00 UTC — 실행 환경 타임존과 무관하게 비교된다.
 */
export const BILLING_START_EPOCH_MS = Date.UTC(2026, 11, 31, 15, 0, 0);

/** 유료 과금이 시작됐는지 여부. false 면 결제를 진행할 수 없다. */
export function isBillingActive(now: number = Date.now()): boolean {
    return now >= BILLING_START_EPOCH_MS;
}

/** 당사자 수에 대한 월 이용료(원)를 계산한다. */
export function monthlyFeeFor(beneficiaryCount: number): number {
    return beneficiaryCount * UNIT_PRICE_PER_BENEFICIARY;
}

// ─── 기준일 계산 ──────────────────────────────────────────────

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** epoch ms → KST 기준 'YYYY-MM-DD'. 실행 환경 타임존에 영향받지 않는다. */
function epochToKstDateKey(epochMs: number): string {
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
 * Timestamp/Date 객체다. ISO·Timestamp 는 UTC 기준이라 그대로 앞 10자리를 자르면
 * KST 자정 저장분이 **하루 앞으로 밀린다**(2026-08-10 00:00 KST = 2026-08-09T15:00Z).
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
