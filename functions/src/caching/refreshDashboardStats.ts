import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { getFirestore } from "firebase-admin/firestore";
import { computeAllDashboardStats } from "./computeDashboardStats";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";

/**
 * SuperAdmin이 수동으로 대시보드 통계를 즉시 갱신할 수 있는 onCall 함수.
 * 배포 직후 초기 시딩 또는 대량 작업 후 즉시 반영에 사용.
 */
export const refreshDashboardStats = onCall(
    // 다른 콜러블과 같이 App Check 를 건다(createOrder·confirmPayment 만 SDK 제약으로 예외).
    { region: "asia-northeast3", timeoutSeconds: 300, memory: "512MiB", enforceAppCheck: true },
    wrapHandler("refreshDashboardStats", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "인증이 필요합니다.");
        }

        const db = getFirestore();
        const userDoc = await db.collection("users").doc(request.auth.uid).get();
        const userData = userDoc.data();
        if (!userData || userData.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "superAdmin 권한이 필요합니다.");
        }

        // 전 데이터를 훑는 무거운 집계라 연타를 막는다(R8).
        const rl = await getRateLimits("refreshDashboardStats");
        await checkRateLimitByUid("refreshDashboardStats", request.auth.uid, rl.max, rl.windowSec);

        await computeAllDashboardStats();

        return { success: true };
    })
);
