/**
 * createOrder — 결제 주문 사전 생성 Cloud Function
 *
 * 결제를 요청하기 전에 서버가 청구월의 확정 인원·금액으로 orders/{orderId} 문서를
 * PENDING 상태로 기록한다. 클라이언트는 반환된 orderId·amount 로만 토스 결제를 요청한다.
 *
 * 금액 산정:
 * - 과금 기준은 **청구월 1일 재적 인원**이다. 결제 시점에 인원을 다시 세지 않고
 *   `snapshotMonthlyBilling` 이 그 달 1일에 기록해 둔 스냅샷을 읽는다. 그래서 관리자가
 *   1일에 결제하든 말일에 결제하든 같은 금액이 나오고, 월 중 등록·종결이 그 달 청구액을
 *   흔들지 않는다. (스냅샷이 없으면 같은 기준일로 즉석 계산해 저장한다.)
 *
 * 보안 사항:
 * - 금액은 서버에서만 산정 (클라이언트 입력 신뢰하지 않음)
 * - orderId 도 서버에서 생성 (클라이언트 위조 방지, 추적 가능)
 * - Firebase Auth 인증 필수
 * - 유료 전환(2027-01-01 KST) 전에는 주문 생성을 거부한다. 결제의 유일한 진입점이라
 *   여기서 막으면 confirmPayment 로 넘어갈 orderId 자체가 발급되지 않는다.
 * - 같은 청구월에 이미 결제(PAID)된 주문이 있으면 거부한다 — 이중 청구 방지.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { randomUUID } from "node:crypto";
import { log, wrapHandler } from "../utils/helpers";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { getOrCreateBillingSnapshot } from "../utils/billingSnapshot";
import {
    ORDER_EXPIRY_MS,
    isBillingActive,
    toKstYearMonth,
    type OrderDoc,
} from "../utils/payment";

const ORDER_NAME = "활동지원 서비스 이용료";

export const createOrder = onCall(
    {
        region: "asia-northeast3",
        timeoutSeconds: 30,
        memory: "256MiB",
        enforceAppCheck: false,
        cors: true,
    },
    wrapHandler("createOrder", async (request: CallableRequest) => {
        // 1. 인증 검증
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }

        const uid = request.auth.uid;

        // 남용·비용 증폭 방어 (App Check off 대체 통제). 한도 초과 시 resource-exhausted throw.
        const rl = await getRateLimits("createOrder");
        await checkRateLimitByUid("createOrder", uid, rl.max, rl.windowSec);

        const orgId = request.auth.token.orgId as string | undefined;
        if (!orgId) {
            throw new HttpsError("permission-denied", "소속 기관 정보가 없습니다.");
        }

        // 결제(요금 정산)는 기관 관리 책임 — admin/superAdmin 만 주문 생성 가능
        const role = request.auth.token.role as string | undefined;
        if (role !== "admin" && role !== "superAdmin") {
            throw new HttpsError("permission-denied", "결제는 기관 관리자만 진행할 수 있습니다.");
        }

        // 무료 이용 기간에는 주문 자체를 만들지 않는다. UI 를 우회해 직접 호출해도
        // 여기서 막히므로, 화면의 안내 문구가 아니라 이 가드가 실제 차단 지점이다.
        // (인원 조회보다 앞에 두어 불필요한 Firestore 읽기를 피한다)
        if (!isBillingActive()) {
            throw new HttpsError(
                "failed-precondition",
                "2026년 12월 31일까지는 무료 이용 기간입니다. 결제는 2027년 1월부터 시작됩니다."
            );
        }

        const db = getFirestore();
        const billingMonth = toKstYearMonth(Date.now());

        // 2. 같은 청구월 중복 결제 차단 — 이미 낸 달을 다시 청구하지 않는다.
        const paidSnap = await db
            .collection("orders")
            .where("orgId", "==", orgId)
            .where("billingMonth", "==", billingMonth)
            .where("status", "==", "PAID")
            .limit(1)
            .get();
        if (!paidSnap.empty) {
            const [year, month] = billingMonth.split("-");
            throw new HttpsError(
                "already-exists",
                `${year}년 ${Number(month)}월 이용료는 이미 결제가 완료되었습니다.`
            );
        }

        // 3. 청구월 1일 기준 스냅샷으로 금액 확정 (없으면 같은 기준일로 계산 후 저장)
        const snapshot = await getOrCreateBillingSnapshot(orgId, billingMonth);
        const { beneficiaryCount, basisDate, amount, unitPrice } = snapshot;

        if (amount <= 0) {
            throw new HttpsError(
                "failed-precondition",
                `${basisDate} 기준으로 재적 중인 이용자가 없어 청구할 금액이 없습니다.`
            );
        }

        // 4. orders/{orderId} 문서 생성 (PENDING)
        const orderId = `order_${randomUUID().replace(/-/g, "")}`;
        const expiresAt = Date.now() + ORDER_EXPIRY_MS;

        const order: OrderDoc = {
            orderId,
            uid,
            orgId,
            billingMonth,
            basisDate,
            amount,
            beneficiaryCount,
            unitPrice,
            orderName: ORDER_NAME,
            status: "PENDING",
            expiresAt,
        };

        await db.collection("orders").doc(orderId).set({
            ...order,
            createdAt: FieldValue.serverTimestamp(),
        });

        log(
            "INFO",
            "createOrder",
            `주문 생성: ${orderId} (${billingMonth}, ${amount}원, ${basisDate} 기준 ${beneficiaryCount}명)`,
            { orgId, uid }
        );

        // 5. 클라이언트가 결제 요청에 사용할 값 반환
        return {
            orderId,
            amount,
            orderName: ORDER_NAME,
            beneficiaryCount,
            billingMonth,
            basisDate,
        };
    })
);
