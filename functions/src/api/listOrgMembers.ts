/**
 * listOrgMembers — 같은 기관 멤버의 **이름 로스터**만 돌려주는 callable.
 *
 * ## 왜 필요한가
 * `users` 읽기는 2026-06-26 보안 조치로 본인·기관 admin·superAdmin 으로 좁혀졌다
 * (동료 전원의 이메일·전화를 활동지원사가 SDK 로 열람할 수 있었다 — firestore.rules
 * `match /users/{userId}` 주석 참고).
 *
 * 그런데 관리자 메뉴는 직원에게 위임할 수 있고(`employeeMenuPermissions`,
 * `adminMenuRegistry` 의 alwaysAdminOnly 가 아닌 메뉴들), 위임받은 직원이 여는
 * 활동계획·활동기록·반별 매칭 화면은 **담당자 이름·선택 목록**이 있어야 동작한다.
 * 그 화면들이 `getOrganizationMembers`(users 전체 조회)를 그대로 호출하고 있어
 * 직원 세션에서 permission-denied 가 나고, 그 하나가 Promise.all 을 무너뜨려
 * 화면 전체가 빈 채로 뜨는 장애가 있었다(기관 제보).
 *
 * 규칙을 다시 열면 연락처 노출이 되살아나므로, **필드를 줄인 경로**를 따로 연다.
 * Firestore 규칙은 필드 단위 투영을 못 하지만 서버는 할 수 있다 — 이름·역할·재직
 * 상태만 내보내고 email·phone·fcmToken 등은 애초에 담지 않는다.
 *
 * ## 경계
 * - 호출자 본인 기관만. orgId 를 받더라도 호출자 기관과 다르면 거부한다.
 * - superAdmin 은 규칙상 users 를 직접 읽을 수 있으므로 이 함수를 쓸 필요가 없지만,
 *   같은 코드 경로를 타도 문제없도록 타 기관 조회도 허용한다.
 * - Rate limit 은 걸지 않는다 — 자기 기관 목록 읽기라 악용 가치가 낮은 반면,
 *   화면 로딩 임계 경로라 호출마다 트랜잭션 1왕복을 더하는 비용이 크다.
 *   클라이언트는 localCache 로 60초 캐시한다.
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { parseInput, docId, optionalInput } from "../utils/validateInput";

/**
 * 클라이언트로 내보내는 필드.
 * ⚠️ email·phone·fcmToken·photoURL 등 연락처·식별 정보는 **절대 추가하지 않는다** —
 *    이 함수의 존재 이유가 그것들을 빼는 것이다.
 */
export interface OrgMemberSummary {
    id: string;
    uid: string;
    name: string;
    role: string;
    status: string;
    /** 비활성 시각(ms). 없으면 null — 클라이언트가 Timestamp 로 되돌린다. */
    disabledAtMs: number | null;
}

/** Firestore 의 Timestamp/Date/number 를 ms 로 정규화한다(형태가 섞여 있어도 안전하게). */
function toMillis(value: unknown): number | null {
    if (value instanceof Timestamp) return value.toMillis();
    if (value instanceof Date) return value.getTime();
    if (typeof value === "number" && Number.isFinite(value)) return value;
    return null;
}

const inputSchema = z.object({
    orgId: optionalInput(docId("orgId 가 올바르지 않습니다.")),
});

export const listOrgMembers = onCall(
    {
        region: "asia-northeast3",
        enforceAppCheck: true,
    },
    wrapHandler("listOrgMembers", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }

        const db = getFirestore();

        try {
            // 호출자 기관은 **문서**에서 읽는다. claims 는 트리거로 동기화되지만
            // 어긋난 순간이 있을 수 있고, 여기서는 문서가 정본이다.
            const callerDoc = await db.collection("users").doc(request.auth.uid).get();
            const caller = callerDoc.data();
            if (!callerDoc.exists || !caller) {
                throw new HttpsError("permission-denied", "사용자 정보를 찾을 수 없습니다.");
            }

            const callerRole = caller.role;
            const callerOrgId = caller.organizationId;
            // orgId 는 선택 — 없으면 호출자 기관으로 떨어진다. 오던 값이 문자열이 아니면
            // 예전에는 조용히 호출자 기관으로 폴백했지만, 이제 잘못된 입력으로 거부한다.
            const { orgId: requestedOrgId } = parseInput(inputSchema, request.data ?? {});

            const targetOrgId = requestedOrgId || callerOrgId;

            if (typeof targetOrgId !== "string" || !targetOrgId) {
                throw new HttpsError("failed-precondition", "소속 기관 정보가 없습니다.");
            }
            // 기관 격리: superAdmin 이 아니면 자기 기관만.
            if (callerRole !== "superAdmin" && targetOrgId !== callerOrgId) {
                throw new HttpsError("permission-denied", "다른 기관의 정보를 조회할 수 없습니다.");
            }

            const snap = await db
                .collection("users")
                .where("organizationId", "==", targetOrgId)
                .get();

            const members: OrgMemberSummary[] = snap.docs.map((doc) => {
                const d = doc.data();
                return {
                    id: doc.id,
                    uid: typeof d.uid === "string" && d.uid ? d.uid : doc.id,
                    name: typeof d.name === "string" ? d.name : "-",
                    role: typeof d.role === "string" ? d.role : "employee",
                    status: typeof d.status === "string" ? d.status : "active",
                    disabledAtMs: toMillis(d.disabledAt),
                };
            });

            return { members };
        } catch (err: unknown) {
            if (err instanceof HttpsError) throw err;
            console.error("기관 멤버 목록 조회 실패:", (err as Error).message);
            throw new HttpsError("internal", "기관 멤버 목록을 불러오지 못했습니다.");
        }
    })
);
