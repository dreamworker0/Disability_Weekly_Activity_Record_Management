/**
 * payment — 결제 도메인 공통 상수
 *
 * createOrder(주문 사전 생성)와 confirmPayment(승인)가 공유한다.
 *
 * ⚠️ 이 파일은 프론트 정본 `src/lib/billingPolicy.ts` 의 미러다.
 *    Functions 는 `src/` 를 import 할 수 없어 값을 복제해 두었다.
 *    한쪽만 바꾸면 화면 안내와 서버 게이트가 어긋나므로 **반드시 함께** 수정한다.
 */

/** 이용자 1인당 월 이용료 (원). */
export const UNIT_PRICE_PER_BENEFICIARY = 5000;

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

/** 주문 상태 */
export type OrderStatus = "PENDING" | "PROCESSING" | "PAID";

/** orders/{orderId} 문서 구조 (서버 전용) */
export interface OrderDoc {
    orderId: string;
    uid: string;
    orgId: string;
    /** 주문 생성 시점에 확정한 결제 금액 (원). 승인 시 이 값과 대조한다. */
    amount: number;
    beneficiaryCount: number;
    unitPrice: number;
    orderName: string;
    status: OrderStatus;
    /** 승인 가능 만료 시각 (epoch ms) */
    expiresAt: number;
}
