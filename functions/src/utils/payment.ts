/**
 * payment — 결제 도메인 공통 상수 + 과금 기준 판정
 *
 * createOrder(주문 사전 생성)·confirmPayment(승인)·snapshotMonthlyBilling(월 스냅샷)이 공유한다.
 *
 * ⚠️ 이 파일은 프론트 정본 `src/lib/billingPolicy.ts` 의 미러다.
 *    Functions 는 `src/` 를 import 할 수 없어 값과 판정 로직을 복제해 두었다.
 *    한쪽만 바꾸면 화면 안내와 서버 청구액이 어긋나므로 **반드시 함께** 수정한다.
 */

/** 이용자 1인당 월 이용료 (원). */
export const UNIT_PRICE_PER_BENEFICIARY = 5000;

/** 과금 기준 (안내 문구용). */
export const BILLING_BASIS_LABEL = "매월 1일 재적 인원";

/**
 * 유료 전환 시각 (epoch ms).
 * 2027-01-01 00:00 KST = 2026-12-31 15:00 UTC — 런타임 타임존과 무관하게 비교된다.
 * 이 시각 전에는 전면 무료이며 주문 생성 자체를 막는다.
 */
export const BILLING_START_EPOCH_MS = Date.UTC(2026, 11, 31, 15, 0, 0);

/** 유료 과금이 시작됐는지 여부. false 면 결제를 진행할 수 없다. */
export function isBillingActive(now: number = Date.now()): boolean {
    return now >= BILLING_START_EPOCH_MS;
}

/** 주문 유효 시간 (ms). 생성 후 이 시간이 지나면 승인 불가. */
export const ORDER_EXPIRY_MS = 15 * 60 * 1000; // 15분

// ─── 기준일 계산 ──────────────────────────────────────────────

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** epoch ms → KST 기준 'YYYY-MM-DD'. 런타임 타임존(Cloud Functions 는 UTC)에 영향받지 않는다. */
function epochToKstDateKey(epochMs: number): string {
    return new Date(epochMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** epoch ms → KST 기준 'YYYY-MM-DD'. 스케줄러가 "오늘"을 KST 로 잡을 때 쓴다. */
export function toKstDateKey(epochMs: number = Date.now()): string {
    return epochToKstDateKey(epochMs);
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
 * 서버는 Zod 를 거치지 않은 raw 문서를 읽으므로 Timestamp 객체가 그대로 들어온다.
 * Timestamp/ISO 는 UTC 기준이라 앞 10자리를 그냥 자르면 KST 자정 저장분이 하루 앞으로
 * 밀린다(2026-08-10 00:00 KST = 2026-08-09T15:00Z). 하루가 밀리면 한 달치 요금이
 * 달라지므로 여기서 KST 로 되돌린다.
 */
export function toDateKey(value: unknown): string | null {
    if (!value) return null;

    if (typeof value === "string") {
        const head = value.slice(0, 10);
        if (!DATE_KEY_PATTERN.test(head)) return null;
        // 'YYYY-MM-DD' 는 타임존 없는 로컬 날짜 — 이미 우리가 원하는 값이다.
        if (!value.includes("T")) return head;
        const ms = Date.parse(value);
        return Number.isNaN(ms) ? head : epochToKstDateKey(ms);
    }

    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : epochToKstDateKey(value.getTime());
    }

    // Firestore Timestamp (toDate() 보유 여부로 판별)
    const maybeTimestamp = value as { toDate?: () => Date };
    if (typeof maybeTimestamp.toDate === "function") {
        const date = maybeTimestamp.toDate();
        return date instanceof Date && !Number.isNaN(date.getTime())
            ? epochToKstDateKey(date.getTime())
            : null;
    }

    return null;
}

// ─── 재적 판정 ────────────────────────────────────────────────

/** 재적 판정에 필요한 최소 필드. */
export interface BillingEnrollmentFields {
    registrationDate?: unknown;
    terminationDate?: unknown;
    isActive?: boolean;
    createdAt?: unknown;
}

/**
 * 기준일(`basisDate`, 'YYYY-MM-DD') 시점에 재적 중인 당사자인지 판정한다.
 *
 * - 등록일자가 기준일보다 **뒤**면 미재적. 등록일자가 없으면 생성일시로 대체하고,
 *   둘 다 없는 레거시 문서는 "이미 등록됨"으로 본다.
 * - 종결일자가 있으면 **종결일 당일까지 재적**(끝 경계 포함). 9/9 종결 → 9/1 기준 재적.
 * - 종결일자가 없을 때만 `isActive` 가 이용 여부의 진실이 된다.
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
    basisDate: string
): number {
    return beneficiaries.reduce((count, b) => (isEnrolledOn(b, basisDate) ? count + 1 : count), 0);
}

// ─── 문서 구조 ────────────────────────────────────────────────

/** 주문 상태 */
export type OrderStatus = "PENDING" | "PROCESSING" | "PAID";

/** orders/{orderId} 문서 구조 (서버 전용) */
export interface OrderDoc {
    orderId: string;
    uid: string;
    orgId: string;
    /** 청구 대상 월 ('YYYY-MM', KST). 같은 달 중복 결제 판정의 기준. */
    billingMonth: string;
    /** 인원을 센 기준일 ('YYYY-MM-01'). 청구 근거를 영수증에서 되짚을 수 있게 남긴다. */
    basisDate: string;
    /** 주문 생성 시점에 확정한 결제 금액 (원). 승인 시 이 값과 대조한다. */
    amount: number;
    beneficiaryCount: number;
    unitPrice: number;
    orderName: string;
    status: OrderStatus;
    /** 승인 가능 만료 시각 (epoch ms) */
    expiresAt: number;
    /**
     * PROCESSING 을 선점한 시각 (epoch ms). 좌초 회수의 기준이다.
     *
     * confirmPayment 가 토스 승인 직전에 PENDING → PROCESSING 으로 선점하는데, 그 사이
     * 인스턴스가 죽으면 복구 코드에 도달하지 못해 주문이 PROCESSING 에 영구히 남는다.
     * 그러면 멱등 성공 분기(PAID)도, 재선점(PENDING)도 못 타서 이용자는 영구히
     * "이미 결제가 처리 중입니다"만 받는다. 이 시각이 충분히 오래됐으면 회수한다.
     */
    processingAt?: number;
}

/**
 * billingSnapshots/{orgId}_{billingMonth} 문서 구조 (서버 전용).
 *
 * 매월 1일 스케줄러가 기록한다. 결제 시점에 다시 세지 않고 이 값을 읽으므로,
 * 관리자가 언제 결제 버튼을 누르든(1일이든 말일이든) 그 달 청구액은 같다.
 */
export interface BillingSnapshotDoc {
    orgId: string;
    billingMonth: string;
    basisDate: string;
    beneficiaryCount: number;
    unitPrice: number;
    amount: number;
}

/** 스냅샷 문서 ID — 기관·청구월당 하나로 고정해 재실행해도 덮어쓰기만 된다(멱등). */
export function billingSnapshotId(orgId: string, billingMonth: string): string {
    return `${orgId}_${billingMonth}`;
}
