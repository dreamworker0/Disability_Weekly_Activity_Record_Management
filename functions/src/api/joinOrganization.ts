/**
 * joinOrganization — 초대 코드로 기관 가입 (onCall)
 *
 * 클라이언트에서 직접 Firestore를 조작하면 신규 사용자(Custom Claims 없음)가
 * 보안 규칙에 막히므로, Admin SDK로 서버사이드에서 처리한다.
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getFirestore } from "firebase-admin/firestore";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";

const db = getFirestore();

export const joinOrganization = onCall(
    {
        region: "asia-northeast3",
        // 초대코드 브루트포스 1차 방어선 — Rate Limit 과 별개로 앱 외 호출 자체를 차단
        enforceAppCheck: true,
    },
    async (request) => {
        // 1. 인증 확인
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }

        const uid = request.auth.uid;
        const email = request.auth.token.email;

        // Rate Limiting: 사용자당 시간당 5회 (브루트포스 방지)
        const rl = await getRateLimits("joinOrganization");
        await checkRateLimitByUid("joinOrganization", uid, rl.max, rl.windowSec);
        const displayName = request.auth.token.name || "";
        const signInProvider =
            request.auth.token.firebase?.sign_in_provider || "";

        // 익명 사용자 차단
        if (signInProvider === "anonymous" || !email) {
            throw new HttpsError(
                "failed-precondition",
                "Google 계정으로 로그인 후 다시 시도해주세요."
            );
        }

        // 2. 파라미터 검증
        const { code } = request.data as { code?: string };
        if (!code || code.length !== 6) {
            throw new HttpsError(
                "invalid-argument",
                "6자리 초대 코드를 입력해주세요."
            );
        }

        const upperCode = code.toUpperCase();

        try {
            // 3. 초대 코드로 기관 검색
            const orgSnap = await db
                .collection("organizations")
                .where("inviteCode", "==", upperCode)
                .where("status", "==", "approved")
                .limit(1)
                .get();

            if (orgSnap.empty) {
                throw new HttpsError(
                    "not-found",
                    "유효하지 않은 초대 코드입니다."
                );
            }

            const orgDoc = orgSnap.docs[0];
            const orgId = orgDoc.id;
            const orgData = orgDoc.data();

            // 6. preRegistered 서브컬렉션에서 이메일 매칭 (race 무관 — 트랜잭션 밖에서 조회)
            let preRegName = "";
            let preRegDocId = "";
            const preRegSnap = await db
                .collection("organizations")
                .doc(orgId)
                .collection("preRegistered")
                .where("email", "==", email.toLowerCase())
                .get();

            if (!preRegSnap.empty) {
                const preRegDoc = preRegSnap.docs[0];
                preRegName = preRegDoc.data().name || "";
                preRegDocId = preRegDoc.id;
            }

            // 4~8. 가입 여부 확인 → admin 선출 → 사용자 문서 생성을 트랜잭션으로 묶는다.
            // 신규 기관에 두 사용자가 동시에 가입할 때 둘 다 admin 으로 선출되는
            // race 를 막기 위함 — 멤버 쿼리 결과가 바뀌면 트랜잭션이 재시도된다.
            const userRef = db.collection("users").doc(uid);
            const role = await db.runTransaction(async (t) => {
                const existingUser = await t.get(userRef);
                if (existingUser.exists && existingUser.data()?.organizationId) {
                    throw new HttpsError(
                        "already-exists",
                        "이미 기관에 소속되어 있습니다."
                    );
                }

                const membersSnap = await t.get(
                    db.collection("users").where("organizationId", "==", orgId)
                );

                const matchedMember = membersSnap.docs.find(
                    (d) => d.data().email === email
                );
                const hasAdmin = membersSnap.docs.some(
                    (d) => d.data().role === "admin"
                );
                const assignedRole = hasAdmin ? "employee" : "admin";
                const finalName =
                    matchedMember?.data().name || preRegName || displayName || "";

                t.set(userRef, {
                    email,
                    name: finalName,
                    role: assignedRole,
                    organizationId: orgId,
                    phone: "",
                    createdAt: new Date(),
                });
                return assignedRole;
            });

            // Claims를 즉시 설정 (onDocumentWritten 트리거 대기 없이)
            // → 클라이언트의 getIdToken(true)에서 최신 Claims를 받을 수 있도록
            const { getAuth } = await import("firebase-admin/auth");
            await getAuth().setCustomUserClaims(uid, { role, orgId });

            // 9. 매칭된 preRegistered 문서 삭제
            if (preRegDocId) {
                try {
                    await db
                        .collection("organizations")
                        .doc(orgId)
                        .collection("preRegistered")
                        .doc(preRegDocId)
                        .delete();
                } catch (err) {
                    console.warn("사전 등록 문서 삭제 실패:", err);
                }
            }

            console.log(
                `[joinOrganization] 가입 완료: uid=${uid}, orgId=${orgId}, role=${role}`
            );

            return {
                success: true,
                orgId,
                orgName: orgData.name || "",
                role,
            };
        } catch (err: unknown) {
            // HttpsError는 그대로 throw
            if (err instanceof HttpsError) throw err;

            console.error("[joinOrganization] 처리 실패:", err);
            throw new HttpsError(
                "internal",
                "기관 가입 처리에 실패했습니다. 다시 시도해주세요."
            );
        }
    }
);
