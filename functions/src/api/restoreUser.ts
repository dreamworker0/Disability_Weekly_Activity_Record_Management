/**
 * restoreUser — 비활성화된 계정을 복원 (Auth re-enable + Firestore 문서 복구/재생성)
 * onCall 함수: 슈퍼관리자가 기관 관리에서 호출
 *
 * disableUser 는 users 문서를 지우지 않고 status 만 'disabled' 로 바꾼다. 예전에는 여기서 그 문서를
 * merge 없이 통째로 set() 해서 ① 이름·연락처·생성일 등 다른 필드가 사라지고 ② 화면이 role 을 넘기지
 * 않으므로 **복원된 관리자가 직원으로 강등**됐으며 ③ 대상이 superAdmin 이어도 덮어썼다.
 * 이제 기존 문서가 있으면 병합해 상태만 되살리고(역할은 유지), superAdmin 대상은 거부한다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { boundedString, parseInput, docId, optionalInput } from "../utils/validateInput";
import { assertCallerActive } from "../utils/callerGuard";

const inputSchema = z.object({
    email: z.string({ error: "복원할 사용자 이메일이 필요합니다." })
        .min(1, "복원할 사용자 이메일이 필요합니다."),
    organizationId: docId("기관 ID가 필요합니다."),
    name: optionalInput(boundedString("name 이 올바르지 않습니다.", 200)),
    // 권한 상승 방지: 이 경로로 복원 가능한 역할은 admin/employee 로 제한
    role: optionalInput(z.enum(["admin", "employee"], {
        error: "복원 가능한 역할은 관리자 또는 직원만 가능합니다.",
    })),
});

export const restoreUser = onCall(
    {
        region: "asia-northeast3",
        enforceAppCheck: true,
    },
    wrapHandler("restoreUser", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }
        // claims 로 먼저 거른다 — 아래에서 문서 역할·계정 상태를 다시 본다(claims 는 최대 1시간 늦다).
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "슈퍼관리자만 계정을 복원할 수 있습니다.");
        }

        const { email, organizationId, name, role } = parseInput(inputSchema, request.data);

        const db = getFirestore();
        const auth = getAuth();

        try {
            // 1. 호출자가 슈퍼관리자인지 확인
            const callerDoc = await db.collection("users").doc(request.auth.uid).get();
            const callerRole = callerDoc.data()?.role;
            if (callerRole !== "superAdmin") {
                throw new HttpsError("permission-denied", "슈퍼관리자만 계정을 복원할 수 있습니다.");
            }
            // 비활성화된 운영자의 남은 토큰으로 계정을 되살리지 못하게 한다.
            await assertCallerActive(request.auth, callerDoc.data());

            // 2. 대상 기관 존재 및 승인 상태 검증
            const orgDoc = await db.collection("organizations").doc(organizationId).get();
            if (!orgDoc.exists || orgDoc.data()?.status !== "approved") {
                throw new HttpsError("not-found", "유효하지 않은 기관입니다. 승인된 기관만 복원 대상이 됩니다.");
            }

            // 3. Firebase Auth에서 이메일로 사용자 검색
            let authUser;
            try {
                authUser = await auth.getUserByEmail(email);
            } catch (err: unknown) {
                const authErr = err as { code?: string };
                if (authErr.code === "auth/user-not-found") {
                    throw new HttpsError("not-found", "해당 이메일로 등록된 Firebase Auth 계정이 없습니다.");
                }
                throw err;
            }

            // 3. 대상의 기존 문서 — 있으면 병합해 되살린다(disableUser 는 문서를 지우지 않는다)
            const userRef = db.collection("users").doc(authUser.uid);
            const existingDoc = await userRef.get();
            const existing = existingDoc.data();
            if (existing?.role === "superAdmin") {
                // 플랫폼 운영자 계정은 이 경로로 기관 소속·역할을 다시 쓰지 않는다(강등 방지).
                throw new HttpsError("permission-denied", "슈퍼관리자 계정은 이 경로로 복원할 수 없습니다.");
            }
            if (!authUser.disabled && existingDoc.exists && existing?.status !== "disabled") {
                throw new HttpsError("already-exists", "이 계정은 이미 활성 상태입니다.");
            }
            // 역할: 요청 값 → 기존 역할(admin/employee 일 때만) → employee
            const keptRole = existing?.role === "admin" || existing?.role === "employee" ? existing.role : undefined;
            const restoredRole = role || keptRole || "employee";
            const restoredName = name || (typeof existing?.name === "string" && existing.name)
                || authUser.displayName || email.split("@")[0];

            // 4. Auth 계정 re-enable
            if (authUser.disabled) {
                await auth.updateUser(authUser.uid, { disabled: false });
            }

            // 5. Firestore users 문서 — 기존 문서는 병합(다른 필드 유지), 없으면 새로 만든다
            if (existingDoc.exists) {
                await userRef.set({
                    name: restoredName,
                    email: email,
                    organizationId: organizationId,
                    role: restoredRole,
                    status: "active",
                    disabledAt: FieldValue.delete(),
                    restoredAt: FieldValue.serverTimestamp(),
                }, { merge: true });
            } else {
                await userRef.set({
                    name: restoredName,
                    email: email,
                    organizationId: organizationId,
                    role: restoredRole,
                    status: "active",
                    restoredAt: FieldValue.serverTimestamp(),
                    createdAt: FieldValue.serverTimestamp(),
                });
            }

            // 6. Custom Claims 명시적 재설정
            //    disableUser 가 claims 를 {} 로 비웠고, 위 문서의 role/orgId 가 비활성화 시점과
            //    동일하면 setCustomClaims 트리거가 변경 없음으로 스킵하므로, 여기서 직접 복원한다.
            await auth.setCustomUserClaims(authUser.uid, {
                role: restoredRole,
                orgId: organizationId,
            });

            // 이메일은 개인정보 — 로그에는 uid 만 남긴다
            console.log(`계정 복원 완료: uid=${authUser.uid}, 호출자=${request.auth.uid}`);
            return {
                success: true,
                uid: authUser.uid,
                name: restoredName,
                email: email,
            };
        } catch (err: unknown) {
            console.error("계정 복원 실패:", (err as Error).message);
            if (err instanceof HttpsError) throw err;
            // 내부 예외 문자열은 시스템 정보가 섞일 수 있어 클라이언트에 그대로 노출하지 않는다
            throw new HttpsError("internal", "계정 복원 처리 중 오류가 발생했습니다.");
        }
    })
);
