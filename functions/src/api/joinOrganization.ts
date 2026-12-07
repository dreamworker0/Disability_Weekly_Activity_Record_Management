/**
 * joinOrganization — 초대 코드로 기관 가입 (onCall)
 *
 * 클라이언트에서 직접 Firestore를 조작하면 신규 사용자(Custom Claims 없음)가
 * 보안 규칙에 막히므로, Admin SDK로 서버사이드에서 처리한다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import { parseInput } from "../utils/validateInput";
import { getFirestore } from "firebase-admin/firestore";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { log, wrapHandler } from "../utils/helpers";
import { captureWarning } from "../utils/sentry";

const db = getFirestore();

// ⚠️ 문구를 바꾸지 말 것 — InviteCodePage 가 `message.includes('초대 코드')` 로 분기한다.
const INVALID_CODE = "6자리 초대 코드를 입력해주세요.";
const inputSchema = z.object({
    code: z.string({ error: INVALID_CODE }).length(6, INVALID_CODE),
});

export const joinOrganization = onCall(
    {
        region: "asia-northeast3",
        // 초대코드 브루트포스 1차 방어선 — Rate Limit 과 별개로 앱 외 호출 자체를 차단
        enforceAppCheck: true,
    },
    wrapHandler("joinOrganization", async (request: CallableRequest) => {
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
        const { code } = parseInput(inputSchema, request.data);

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
            const { role, orphanedOrg } = await db.runTransaction(async (t) => {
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

                // admin 자동 선출은 **아직 아무도 없는 기관의 첫 가입자**에게만 한다.
                //
                // 예전 조건은 "이 기관에 admin 문서가 없으면 admin" 이었다. 그런데 기관의
                // 유일한 admin 이 계정을 탈퇴하면 익명화 작업(anonymizeDeletedAuthUsers)이 그 문서의 role·
                // organizationId 를 null 로 비우므로, **멤버는 있는데 admin 은 없는** 상태가
                // 생긴다. 그 상태에서 초대코드를 아는 사람이
                //   ① 자기 users 문서를 { organizationId: null, role: 'employee' } 로 바꾸고
                //      (firestore.rules 가 '기관 나가기'로 허용하는 경로다)
                //   ② 그 코드로 다시 가입하면
                // hasAdmin 이 false 라서 **admin 으로 승격**됐다 — 직원의 권한 상승이고,
                // 코드를 아는 전직 직원·외부인에게도 똑같이 열려 있었다. admin 은 기관의
                // 모든 이용자 민감정보와 직원 연락처를 읽고 쓸 수 있다.
                //
                // "멤버가 0명" 은 가입이 한 번 일어나면 되돌릴 수 없으므로(탈퇴해도 다른
                // 멤버가 남아 있으면 0명이 아니다) 이 승격 경로를 닫는다. 정상 온보딩은
                // 영향이 없다 — 승인 직후 기관에는 멤버가 없고, 초대코드를 받은 신청자가
                // 첫 가입자다(신청 단계에서는 users 문서가 만들어지지 않고, 로그인 시
                // 생기는 문서는 rules 가 organizationId 주입을 막아 이 쿼리에 안 잡힌다).
                const isFoundingMember = membersSnap.empty;
                const assignedRole = isFoundingMember ? "admin" : "employee";
                // 멤버는 있는데 admin 이 없는 기관 — 위 승격을 막았으므로 플랫폼이 개입해야
                // 관리자를 되찾는다. 트랜잭션은 재시도될 수 있어 로깅은 커밋 후에 한다.
                const orphanedOrg =
                    !isFoundingMember
                    && !membersSnap.docs.some((d) => d.data().role === "admin");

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
                return { role: assignedRole, orphanedOrg };
            });

            // Claims를 즉시 설정 (onDocumentWritten 트리거 대기 없이)
            // → 클라이언트의 getIdToken(true)에서 최신 Claims를 받을 수 있도록
            const { getAuth } = await import("firebase-admin/auth");
            await getAuth().setCustomUserClaims(uid, { role, orgId });

            // admin 없는 기관에 가입이 일어났다. 예전에는 이 가입자를 admin 으로 승격시켰지만
            // 그게 곧 권한 상승 경로였다(위 트랜잭션 주석). 이제 승격시키지 않으므로 그 기관은
            // superAdmin 이 관리자를 지정해 줄 때까지 관리 메뉴를 열 사람이 없다 — 조용히 두면
            // 기관은 원인을 모른 채 "관리 화면이 안 열린다"만 겪는다. 그래서 경고로 남긴다.
            if (orphanedOrg) {
                log(
                    "WARNING",
                    "joinOrganization",
                    "admin 이 없는 기관에 가입 — superAdmin 이 관리자를 지정해야 한다",
                    { orgId, uid },
                );
                captureWarning(
                    "Join into an org with no admin — manual role assignment required",
                    { orgId, joinedUid: uid },
                );
            }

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
    })
);
