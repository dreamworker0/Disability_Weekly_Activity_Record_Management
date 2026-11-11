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
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { getFirestore, FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { log, wrapHandler } from "../utils/helpers";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { cleanSecret } from "../utils/cleanSecret";
import { sendDiscordAlert } from "../utils/discord";
import type { OrderDoc } from "../utils/payment";
import { z } from "zod";
import { parseInput, docId } from "../utils/validateInput";

/**
 * PROCESSING 선점을 좌초로 판정하는 경과 시간.
 *
 * 이 함수의 타임아웃이 30초이므로, 정상 선점은 아무리 길어도 30초 안에 PAID 나 PENDING
 * 중 하나로 끝난다. 3분은 그보다 충분히 길어 정상 동시 요청을 회수해 버릴 위험이 없고,
 * 인스턴스가 죽어 남은 좌초는 이용자가 한 번 더 시도할 즈음 풀린다.
 */
const PROCESSING_STALE_MS = 3 * 60 * 1000;

/**
 * 선점을 풀어 재시도를 허용한다. `processingAt` 까지 지워야 좌초 판정이 다음 시도에
 * 잘못 걸리지 않는다(오래된 표식이 남아 있으면 정상 선점이 즉시 회수 대상이 된다).
 *
 * 복구 자체가 실패해도 던지지 않는다 — 호출부는 이미 이용자에게 돌려줄 원인 에러를
 * 들고 있고, 여기서 덮어쓰면 진짜 원인이 사라진다. 좌초로 남아도 위 회수 로직이 푼다.
 */
async function releaseClaim(orderRef: DocumentReference): Promise<void> {
    await orderRef
        .update({ status: "PENDING", processingAt: FieldValue.delete() })
        .catch(() => undefined);
}

// 결제 비밀키 — Secret Manager 로 관리. 배포 전 `firebase functions:secrets:set TOSS_SECRET_KEY` 필요.
const TOSS_SECRET_KEY = defineSecret("TOSS_SECRET_KEY");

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

const REQUIRED = "paymentKey, orderId, amount는 필수입니다.";
const inputSchema = z.object({
    paymentKey: z.string({ error: REQUIRED }).min(1, REQUIRED),
    orderId: docId(REQUIRED),
    // 금액은 서버가 확정한 주문과 다시 대조하지만(아래), 여기서 유한 양수임을 먼저 못 박는다 —
    // NaN·Infinity 는 예전 `typeof amount !== "number"` 검사를 통과했다.
    amount: z.number({ error: "amount는 0보다 큰 숫자여야 합니다." })
        .finite("amount는 0보다 큰 숫자여야 합니다.")
        .positive("amount는 0보다 큰 숫자여야 합니다."),
});

export const confirmPayment = onCall(
    {
        region: "asia-northeast3",
        timeoutSeconds: 30,
        memory: "256MiB",
        enforceAppCheck: false,
        cors: true,
        secrets: [TOSS_SECRET_KEY],
    },
    wrapHandler("confirmPayment", async (request: CallableRequest) => {
        // 1. 인증 검증
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }
        const uid = request.auth.uid;

        // 외부 토스 API 호출·트랜잭션 선점 전에 남용·비용 증폭을 차단 (App Check off 대체 통제).
        const rl = await getRateLimits("confirmPayment");
        await checkRateLimitByUid("confirmPayment", uid, rl.max, rl.windowSec);

        // 2. 필수 파라미터 검증
        const { paymentKey, orderId, amount } = parseInput(inputSchema, request.data);

        const db = getFirestore();
        const orderRef = db.collection("orders").doc(orderId);

        // 3. 주문 대조 + 상태 선점 (트랜잭션)
        //    - 주문이 본인 것인지, 만료되지 않았는지, 금액이 확정 금액과 일치하는지 검증
        //    - 이미 PAID 면 멱등 성공으로 응답, PROCESSING 이면 동시 승인 차단
        // 결제 내역(payments)에 기관을 남기기 위해 주문의 orgId 를 꺼내 둔다(트랜잭션 재시도에도 같은 값).
        let orderOrgId = "";
        const alreadyPaid = await db.runTransaction(async (tx) => {
            const snap = await tx.get(orderRef);
            if (!snap.exists) {
                throw new HttpsError("not-found", "주문 정보를 찾을 수 없습니다. 다시 시도해 주세요.");
            }
            const order = snap.data() as OrderDoc;
            orderOrgId = typeof order.orgId === "string" ? order.orgId : "";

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
            // 다른 요청이 승인 처리 중 — 단, 선점만 남기고 죽은 좌초 주문은 회수한다.
            const stale = order.status === "PROCESSING"
                && Date.now() - (order.processingAt ?? 0) >= PROCESSING_STALE_MS;
            if (order.status === "PROCESSING" && !stale) {
                throw new HttpsError("aborted", "이미 결제가 처리 중입니다. 잠시 후 다시 확인해 주세요.");
            }
            if (stale) {
                // 만료 검증을 건너뛴다. 좌초 주문은 이미 토스 승인이 오갔을 수 있어,
                // 만료를 이유로 막으면 "결제는 됐는데 앱에서는 영구히 결제 불가"가 된다.
                // 재시도를 토스까지 보내 실제 승인 여부를 응답으로 확인시키는 편이 안전하다.
                log("WARNING", "confirmPayment", "좌초된 PROCESSING 주문 회수 — 재선점", {
                    orderId,
                    processingAt: order.processingAt ?? null,
                });
            } else if (order.expiresAt < Date.now()) {
                // PENDING 상태에서만 만료 검증 후 선점
                throw new HttpsError(
                    "deadline-exceeded",
                    "주문 유효 시간이 만료되었습니다. 다시 결제를 시작해 주세요."
                );
            } else if (order.orgId && order.billingMonth) {
                // 같은 기관·청구월의 **다른** 주문이 이미 결제됐거나 처리 중이면 선점하지 않는다.
                //
                // createOrder 도 같은 달 PAID 를 확인하지만 **주문을 만들 때 한 번**뿐이다. 탭 두 개에서
                // 결제를 시작하면 PENDING 주문이 둘 생기고, 이 트랜잭션은 자기 주문 문서만 잠그므로
                // 둘 다 승인돼 같은 달이 두 번 청구됐다. 여기서 다시 확인해야 경합이 닫힌다(트랜잭션
                // 안의 쿼리 읽기라 동시에 선점하려는 쪽은 재시도되며 서로를 보게 된다).
                // 좌초 회수 분기(위)에는 걸지 않는다 — 그 주문은 이미 토스 승인이 오갔을 수 있어,
                // 막으면 실제 승인 여부를 확인할 길이 없어진다.
                const siblings = await tx.get(
                    db.collection("orders")
                        .where("orgId", "==", order.orgId)
                        .where("billingMonth", "==", order.billingMonth),
                );
                const conflict = siblings.docs.find((d) =>
                    d.id !== orderId && ["PAID", "PROCESSING"].includes(String(d.data().status)),
                );
                if (conflict) {
                    log("WARNING", "confirmPayment", "같은 청구월의 다른 주문이 결제됨/처리 중 — 이중 청구 차단", {
                        orderId,
                        conflictOrderId: conflict.id,
                        conflictStatus: conflict.data().status,
                    });
                    throw new HttpsError(
                        "already-exists",
                        "이번 달 결제가 이미 완료되었거나 다른 창에서 진행 중입니다. 결제 내역을 확인해 주세요.",
                    );
                }
            }

            tx.update(orderRef, { status: "PROCESSING", processingAt: Date.now() });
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
            await releaseClaim(orderRef);
            log("ERROR", "confirmPayment", "토스페이먼츠 API 호출 실패", {
                error: (fetchErr as Error).message,
            });
            throw new HttpsError("unavailable", "결제 서버에 연결할 수 없습니다.");
        }

        // 응답 본문 파싱도 실패할 수 있다 — 토스가 5xx 에서 JSON 대신 HTML 에러 페이지를
        // 돌려주면 여기서 던진다. 감싸지 않으면 아래 복구 코드에 도달하지 못해 주문이
        // PROCESSING 에 그대로 남고, 이용자는 영구히 "이미 결제가 처리 중"만 보게 된다.
        let responseData: TossPaymentResponse & { code?: string; message?: string };
        try {
            responseData = (await tossResponse.json()) as TossPaymentResponse & {
                code?: string;
                message?: string;
            };
        } catch (parseErr) {
            await releaseClaim(orderRef);
            log("ERROR", "confirmPayment", "토스페이먼츠 응답 파싱 실패", {
                status: tossResponse.status,
                error: (parseErr as Error).message,
                orderId,
            });
            throw new HttpsError(
                "unavailable",
                "결제 서버 응답을 해석할 수 없습니다. 결제 내역을 확인한 뒤 다시 시도해 주세요."
            );
        }

        // 5. 결제 승인 실패 처리 → 주문 상태 복구
        if (!tossResponse.ok) {
            await releaseClaim(orderRef);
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
                // 결제 내역의 주인은 결제한 사람이 아니라 **기관**이다. 예전에는 uid 만 남겨, 결제한 관리자가
                // 퇴사·이직한 뒤에도 옛 기관 결제 내역을 보고, 정작 후임 관리자는 볼 수 없었다.
                orgId: orderOrgId,
                createdAt: FieldValue.serverTimestamp(),
            });
            batch.update(orderRef, { status: "PAID", paidAt: FieldValue.serverTimestamp() });
            await batch.commit();
        } catch (dbErr) {
            // 결제는 이미 토스에서 승인됐다. 여기서 로그만 남기면 주문이 PROCESSING 에
            // 머물러, 돈은 빠져나갔는데 이용자는 멱등 성공 분기(PAID 전용)를 못 타고
            // 영구히 재시도 불가가 된다. 그래서 최소한 주문 상태만이라도 올린다 —
            // payments 문서가 없어도 위 멱등 응답은 인자 폴백으로 성립한다.
            log("ERROR", "confirmPayment", "결제 내역 Firestore 저장 실패", {
                error: (dbErr as Error).message,
                orderId,
            });
            await orderRef
                .update({ status: "PAID", paidAt: FieldValue.serverTimestamp() })
                .catch((retryErr: unknown) =>
                    log("ERROR", "confirmPayment", "주문 PAID 확정 재시도도 실패 — 수동 대조 필요", {
                        error: (retryErr as Error).message,
                        orderId,
                    })
                );
            // 승인된 결제에 내역 문서가 없는 상태는 조용히 넘길 수 없다. 대조 근거를
            // 남겨 운영자가 토스 콘솔과 맞춰볼 수 있게 즉시 알린다.
            await sendDiscordAlert({
                title: "🚨 결제 승인 후 내역 저장 실패",
                description:
                    "토스 승인은 완료됐으나 payments 문서 저장이 실패했다. 토스 콘솔과 대조해 수동 보정이 필요하다.",
                fields: [
                    { name: "orderId", value: orderId },
                    { name: "paymentKey", value: responseData.paymentKey },
                    { name: "금액", value: `${responseData.totalAmount}원` },
                    { name: "오류", value: (dbErr as Error).message },
                ],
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
    })
);
