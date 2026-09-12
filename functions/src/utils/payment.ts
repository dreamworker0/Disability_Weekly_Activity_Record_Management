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

// ─── 날짜·재적 판정은 공유 정본에서 온다 ─────────────────────────────
// 이 로직은 프론트와 **글자 하나까지 같아야** 한다 — 청구 경계를 하루라도 다르게 보면
// 한 달치 요금이 달라지고, 프론트 미리보기와 서버 청구액이 어긋난다.
// 예전에는 30줄이 주석까지 그대로 복제돼 있었다. 정본은 src/lib/billingDate.ts 이고
// functions/prebuild 가 ./billingDate.ts 로 복사한다(그 사본을 직접 고치지 말 것).
import { epochToKstDateKey } from "./billingDate";

export {
    epochToKstDateKey,
    toKstYearMonth,
    billingBasisDate,
    toDateKey,
    isEnrolledOn,
    countEnrolledOn,
    type BillingEnrollmentFields,
} from "./billingDate";

/**
 * epoch ms → KST 기준 'YYYY-MM-DD'. 스케줄러가 "오늘"을 KST 로 잡을 때 쓴다.
 * 프론트에는 대응 소비자가 없어 공유 정본이 아니라 여기 둔다 — 구현은 정본을 그대로 쓴다.
 */
export function toKstDateKey(epochMs: number = Date.now()): string {
    return epochToKstDateKey(epochMs);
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
