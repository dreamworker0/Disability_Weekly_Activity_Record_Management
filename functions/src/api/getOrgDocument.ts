/**
 * getOrgDocument — 기관 증빙서류(고유번호증 등) 사본을 superAdmin 에게 내려준다 (onCall)
 *
 * ## 왜 콜러블인가
 * 예전에는 submitOrgApplication 이 파일에 다운로드 토큰(`firebaseStorageDownloadTokens`)을 붙이고
 * 그 토큰 URL 을 기관 문서에 저장해, 심사 화면이 `<img src>` 로 바로 열었다. 토큰 URL 은
 * **storage.rules 를 거치지 않는다** — 링크가 한 번 새면(화면 공유·브라우저 기록·복사해 둔 메모)
 * 로그인 없이 누구나 고유번호증을 열 수 있고, 파일을 지우기 전까지(30~90일) 막을 방법이 없었다.
 *
 * 지금은 토큰 없이 저장하고 문서에는 객체 경로만 둔다. 화면은 이 함수로 파일을 받아 blob URL 로 띄운다.
 * (브라우저에서 Storage SDK `getBlob` 으로 받는 길도 있지만, 버킷 CORS 설정이 따로 필요하고
 *  `getDownloadURL` 은 토큰을 다시 만들어 낸다 — 둘 다 이 문제를 되살린다.)
 *
 * ## 경계
 * - superAdmin 전용(심사 화면만 쓴다). claims 로 거르고, 계정 상태(assertCallerActive)를 다시 본다 —
 *   강등·비활성 직후의 남은 토큰으로 전 기관 서류를 받아 갈 수 없어야 한다.
 * - 경로는 요청이 아니라 **기관 문서**에서 읽고, 그 기관 폴더의 `uniqueNumberImage.{jpg,pdf}` 만
 *   내준다. Admin SDK 다운로드는 Storage 규칙을 우회하므로 여기서 직접 좁힌다.
 * - 열람 기록은 화면의 useAccessLog 가 남긴다(법정 접속기록).
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { parseInput, docId } from "../utils/validateInput";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { assertCallerActive } from "../utils/callerGuard";
import { orgDocumentPath, toOrgStoragePath } from "../utils/orgDocumentOcr";
import { wrapHandler } from "../utils/helpers";

const inputSchema = z.object({ orgId: docId("orgId가 필요합니다.") });

const MIME_BY_EXT = { jpg: "image/jpeg", pdf: "application/pdf" } as const;

export const getOrgDocument = onCall(
    {
        region: "asia-northeast3",
        enforceAppCheck: true,
        // 파일 상한 5MB(submitOrgApplication) + base64 사본 — 기본 256MiB 로 충분하다.
        timeoutSeconds: 60,
    },
    wrapHandler("getOrgDocument", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 증빙서류를 열람할 수 있습니다.");
        }
        const uid = request.auth.uid;

        const rl = await getRateLimits("getOrgDocument");
        await checkRateLimitByUid("getOrgDocument", uid, rl.max, rl.windowSec);

        const { orgId } = parseInput(inputSchema, request.data);
        const db = getFirestore();
        const [callerSnap, orgSnap] = await Promise.all([
            db.collection("users").doc(uid).get(),
            db.collection("organizations").doc(orgId).get(),
        ]);
        if (callerSnap.data()?.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "시스템 관리자만 증빙서류를 열람할 수 있습니다.");
        }
        await assertCallerActive(request.auth, callerSnap.data());

        const stored = orgSnap.data()?.uniqueNumberImageUrl;
        if (!orgSnap.exists || typeof stored !== "string" || !stored) {
            throw new HttpsError("not-found", "증빙서류가 없습니다. 보존기간이 지나 파기되었을 수 있습니다.");
        }

        // 문서 값이 무엇이든 이 기관의 증빙서류 두 경로 중 하나여야 한다 — 다른 기관·다른 파일 차단.
        const path = toOrgStoragePath(stored);
        const ext = (Object.keys(MIME_BY_EXT) as (keyof typeof MIME_BY_EXT)[])
            .find((e) => path === orgDocumentPath(orgId, e));
        if (!ext) {
            throw new HttpsError("failed-precondition", "증빙서류 경로가 올바르지 않습니다.");
        }

        const file = getStorage().bucket().file(path);
        const [exists] = await file.exists();
        if (!exists) {
            throw new HttpsError("not-found", "증빙서류 파일을 찾을 수 없습니다. 보존기간이 지나 파기되었을 수 있습니다.");
        }
        const [buffer] = await file.download();

        return { base64: buffer.toString("base64"), mimeType: MIME_BY_EXT[ext] };
    }),
);
