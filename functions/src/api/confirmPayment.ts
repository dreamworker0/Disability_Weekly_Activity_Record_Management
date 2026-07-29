/**
 * confirmPayment — 토스페이먼츠 결제 승인 Cloud Function
 *
 * 클라이언트에서 결제 인증이 완료된 후, paymentKey·orderId·amount를
 * 전달받아 토스페이먼츠 결제 승인 API를 호출한다.
 *
 * 보안 사항:
 * - 시크릿 키는 서버에서만 사용 (절대 클라이언트 노출 금지)
 * - 금액 위변조 방지: createOrder 가 사전 생성한 orders/{orderId} 문서의
 *   확정 금액과 대조한다. 클라이언트가 보낸 amount 도 이 값과 일치해야 한다.
 *   (이로써 결제 요청~승인 사이 이용자 수 변동과 금액 위조를 모두 방어한다.)
 * - 중복 승인 방지: 트랜잭션으로 주문 상태를 PENDING → PROCESSING 으로 선점하고,
 *   승인 성공 시 PAID 로 확정한다. 이미 PAID 인 주문은 멱등 성공으로 응답한다.
 * - Firebase Auth 인증 필수
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { log } from "../utils/helpers";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { RATE_LIMITS } from "../utils/constants";
import { cleanSecret } from "../utils/cleanSecret";
import type { OrderDoc } from "../utils/payment";

// 결제 비밀키 — Secret Manager 로 관리. 배포 전 `firebase functions:secrets:set TOSS_SECRET_KEY` 필요.
const TOSS_SECRET_KEY = defineSecret("TOSS_SECRET_KEY");

interface ConfirmPaymentRequest {
    paymentKey: string;
    orderId: string;
    amount: number;
}

interface TossPaymentResponse {
    paymentKey: string;
    orderId: string;
    totalAmount: number;
    method: string;
    status: string;
    requestedAt: string;
    approvedAt: string;
    [key: string]: unknown;
}

export const confirmPayment = onCall(
    {
        region: "asia-northeast3",
        timeoutSeconds: 30,
        memory: "256MiB",
        enforceAppCheck: false,
        cors: true,
        secrets: [TOSS_SECRET_KEY],
    },
    async (request) => {
        // 1. 인증 검증
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }
        const uid = request.auth.uid;

        // 외부 토스 API 호출·트랜잭션 선점 전에 남용·비용 증폭을 차단 (App Check off 대체 통제).
        await checkRateLimitByUid("confirmPayment", uid, RATE_LIMITS.confirmPayment.max, RATE_LIMITS.confirmPayment.windowSec);

        const { paymentKey, orderId, amount } = request.data as ConfirmPaymentRequest;

        // 2. 필수 파라미터 검증
        if (!paymentKey || !orderId || !amount) {
            throw new HttpsError(
                "invalid-argument",
                "paymentKey, orderId, amount는 필수입니다."
            );
        }
        if (typeof amount !== "number" || amount <= 0) {
            throw new HttpsError("invalid-argument", "amount는 0보다 큰 숫자여야 합니다.");
        }

        const db = getFirestore();
        const orderRef = db.collection("orders").doc(orderId);

        // 3. 주문 대조 + 상태 선점 (트랜잭션)
        //    - 주문이 본인 것인지, 만료되지 않았는지, 금액이 확정 금액과 일치하는지 검증
        //    - 이미 PAID 면 멱등 성공으로 응답, PROCESSING 이면 동시 승인 차단
        const alreadyPaid = await db.runTransaction(async (tx) => {
            const snap = await tx.get(orderRef);
            if (!snap.exists) {
                throw new HttpsError("not-found", "주문 정보를 찾을 수 없습니다. 다시 시도해 주세요.");
            }
            const order = snap.data() as OrderDoc;

            if (order.uid !== uid) {
                throw new HttpsError("permission-denied", "본인의 주문이 아닙니다.");
            }
            if (order.amount !== amount) {
                log("WARNING", "confirmPayment", "결제 금액 불일치 — 승인 거부", {
                    orderId,
                    clientAmount: amount,
                    orderAmount: order.amount,
                });
                throw new HttpsError(
                    "failed-precondition",
                    "결제 금액이 올바르지 않습니다. 페이지를 새로고침한 뒤 다시 시도해 주세요."
                );
            }

            // 이미 승인 완료된 주문 → 멱등 성공
            if (order.status === "PAID") {
                return true;
            }
            // 다른 요청이 승인 처리 중
            if (order.status === "PROCESSING") {
                throw new HttpsError("aborted", "이미 결제가 처리 중입니다. 잠시 후 다시 확인해 주세요.");
            }
            // PENDING 상태에서만 만료 검증 후 선점
            if (order.expiresAt < Date.now()) {
                throw new HttpsError(
                    "deadline-exceeded",
                    "주문 유효 시간이 만료되었습니다. 다시 결제를 시작해 주세요."
                );
            }

            tx.update(orderRef, { status: "PROCESSING" });
            return false;
        });

        // 이미 결제된 주문이면 토스 재호출 없이 즉시 성공 응답
        if (alreadyPaid) {
            const paid = (await db.collection("payments").doc(orderId).get()).data();
            return {
                success: true,
                payment: {
                    paymentKey: paid?.paymentKey ?? paymentKey,
                    orderId,
                    totalAmount: paid?.totalAmount ?? amount,
                    method: paid?.method ?? "",
                    status: paid?.status ?? "DONE",
                },
            };
        }

        // 4. 토스페이먼츠 결제 승인 API 호출
        // cleanSecret: 시크릿에 BOM·개행이 섞이면 Basic 인증 헤더가 통째로 깨진다.
        const secretKey = cleanSecret(TOSS_SECRET_KEY.value());
        const authHeader = `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;

        let tossResponse: Response;
        try {
            tossResponse = await fetch("https://api.tosspayments.com/v1/payments/confirm", {
                method: "POST",
                headers: {
                    Authorization: authHeader,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ paymentKey, orderId, amount }),
            });
        } catch (fetchErr) {
            // 외부 호출 실패 → 주문 상태를 PENDING 으로 되돌려 재시도 허용
            await orderRef.update({ status: "PENDING" }).catch(() => undefined);
            log("ERROR", "confirmPayment", "토스페이먼츠 API 호출 실패", {
                error: (fetchErr as Error).message,
            });
            throw new HttpsError("unavailable", "결제 서버에 연결할 수 없습니다.");
        }

        const responseData = (await tossResponse.json()) as TossPaymentResponse & {
            code?: string;
            message?: string;
        };

        // 5. 결제 승인 실패 처리 → 주문 상태 복구
        if (!tossResponse.ok) {
            await orderRef.update({ status: "PENDING" }).catch(() => undefined);
            log("WARNING", "confirmPayment", "결제 승인 실패", {
                status: tossResponse.status,
                code: responseData.code,
                message: responseData.message,
                orderId,
            });
            throw new HttpsError(
                "aborted",
                responseData.message || "결제 승인에 실패했습니다."
            );
        }

        // 6. 결제 내역 저장 + 주문 PAID 확정 (배치로 함께 커밋)
        try {
            const batch = db.batch();
            batch.set(db.collection("payments").doc(orderId), {
                paymentKey: responseData.paymentKey,
                orderId: responseData.orderId,
                totalAmount: responseData.totalAmount,
                method: responseData.method,
                status: responseData.status,
                requestedAt: responseData.requestedAt,
                approvedAt: responseData.approvedAt,
                uid,
                createdAt: FieldValue.serverTimestamp(),
            });
            batch.update(orderRef, { status: "PAID", paidAt: FieldValue.serverTimestamp() });
            await batch.commit();
        } catch (dbErr) {
            // 결제는 이미 승인됐으므로 DB 저장 실패는 로그만 남김
            log("ERROR", "confirmPayment", "결제 내역 Firestore 저장 실패", {
                error: (dbErr as Error).message,
                orderId,
            });
        }

        log("INFO", "confirmPayment", `결제 승인 완료: ${orderId} (${responseData.totalAmount}원)`);

        return {
            success: true,
            payment: {
                paymentKey: responseData.paymentKey,
                orderId: responseData.orderId,
                totalAmount: responseData.totalAmount,
                method: responseData.method,
                status: responseData.status,
            },
        };
    }
);
