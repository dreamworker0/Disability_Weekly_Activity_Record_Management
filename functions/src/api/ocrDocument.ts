/**
 * ocrDocument — 비영리 증빙 서류 OCR (Gemini API)
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits, MAX_BASE64_SIZE } from "../utils/constants";
import { analyzeOrgDocument, downloadFileAsBase64, parseOrgStoragePath } from "../utils/orgDocumentOcr";
import { z } from "zod";
import { boundedString, parseInput, optionalInput } from "../utils/validateInput";

// storagePath 와 imageBase64 는 둘 중 하나만 있으면 된다 — 그 "둘 중 하나" 조건은
// 필드 검증이 아니라 객체 수준 refine 이라, 예전 순서(존재 → 크기)와 같게 보이려면
// 크기 상한을 필드에 달아 두고 존재 조건을 뒤에 붙인다.
const inputSchema = z.object({
    storagePath: optionalInput(boundedString("storagePath 가 올바르지 않습니다.", 1024)),
    imageBase64: optionalInput(
        z.string({ error: "imageBase64 가 올바르지 않습니다." })
            .max(MAX_BASE64_SIZE, "이미지 크기가 너무 큽니다 (최대 5MB)."),
    ),
    mimeType: optionalInput(boundedString("mimeType 이 올바르지 않습니다.", 100)),
    orgName: optionalInput(boundedString("orgName 이 올바르지 않습니다.", 200)),
}).refine(
    (v) => Boolean(v.storagePath) || Boolean(v.imageBase64),
    { error: "storagePath 또는 imageBase64가 필요합니다." },
);

const geminiApiKey = defineSecret("GEMINI_API_KEY");

/**
 * storagePath 다운로드 인가 검증.
 * Admin SDK 다운로드는 Storage 보안 규칙을 우회하므로, 함수에서 직접 재검증한다.
 * `organizations/{orgId}/**` 경로만 허용하고, storage.rules 의 read 규칙과 동일하게
 * superAdmin · 해당 기관 소속 · 그 기관 신청자 본인만 접근을 허용한다.
 * (검증이 없으면 임의 인증 사용자가 타 기관 증빙서류를 OCR 로 읽어낼 수 있음 — IDOR)
 */
async function assertStoragePathAuthorized(
    storagePath: string,
    uid: string,
    role: unknown,
    orgId: unknown,
): Promise<void> {
    // 경로 탈출/절대경로/형식 불일치 차단
    const pathOrgId = parseOrgStoragePath(storagePath);
    if (!pathOrgId) {
        throw new HttpsError("permission-denied", "허용되지 않은 파일 경로입니다.");
    }

    // superAdmin: 플랫폼 승인 심사용 — 모든 기관 증빙 열람 허용
    if (role === "superAdmin") return;
    // 해당 기관 소속 멤버 (claims)
    if (typeof orgId === "string" && orgId === pathOrgId) return;
    // 그 기관 신청자 본인 (아직 claims 가 없는 신청 단계 — storage.rules fallback 과 동일)
    const orgSnap = await getFirestore().collection("organizations").doc(pathOrgId).get();
    if (orgSnap.exists && orgSnap.data()?.applicantUid === uid) return;

    throw new HttpsError("permission-denied", "이 파일에 접근할 권한이 없습니다.");
}

/**
 * 같은 고유번호로 이미 등록된 pending/approved 기관이 있는지 확인한다.
 * 자동 승인 트리거(autoApproveOrgApplication)와 같은 조건을 보므로, 수동 'AI 재분석' 후에도
 * 화면의 미충족 사유가 트리거 판정과 어긋나지 않는다.
 * (여기서는 표시용 조회일 뿐 — 승인 확정 시의 경합 직렬화는 트리거의 트랜잭션이 담당한다)
 */
async function hasDuplicateUniqueNumber(uniqueNumber: string, selfOrgId: string | null): Promise<boolean> {
    const snap = await getFirestore()
        .collection("organizations")
        .where("uniqueNumber", "==", uniqueNumber)
        .where("status", "in", ["pending", "approved"])
        .get();
    return snap.docs.some((d) => d.id !== selfOrgId);
}

export const ocrDocument = onCall(
    {
        region: "asia-northeast3",
        timeoutSeconds: 120,
        memory: "512MiB",
        enforceAppCheck: true,
        minInstances: 0, // 상시 워밍 512MiB 인스턴스가 Cloud Run 비용 1위였음(2026-06-27 제거). 재도입 금지.
        concurrency: 5,
        secrets: [geminiApiKey],
    },
    wrapHandler("ocrDocument", async (request: CallableRequest) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }

        // Rate Limiting: 사용자당 분당 3회
        const rl = await getRateLimits("ocrDocument");
        // failClosed — 호출 1건이 Gemini OCR 비용이다. 레이트리밋 저장소가 죽은 창을
        // 무제한 호출 창으로 열어 두지 않는다(R4 로 상시 워밍을 끈 함수라 비용 민감도가 높다).
        await checkRateLimitByUid("ocrDocument", request.auth.uid, rl.max, rl.windowSec, { failClosed: true });

        // 존재·크기 검증은 inputSchema 가 한다 (~5MB 원본 = ~6.67MB base64).
        const { storagePath, imageBase64, mimeType, orgName } = parseInput(inputSchema, request.data);

        try {
            let base64Data: string;
            let fileMimeType: string;
            // 중복 고유번호 검사에서 '자기 자신'을 제외하기 위한 orgId. imageBase64 직접 전달 경로에서는 알 수 없다.
            let selfOrgId: string | null = null;

            if (imageBase64) {
                base64Data = imageBase64;
                fileMimeType = mimeType || "image/jpeg";
            } else if (storagePath) {
                // Admin SDK 다운로드는 Storage 규칙을 우회하므로 경로 인가를 먼저 검증한다.
                await assertStoragePathAuthorized(
                    storagePath,
                    request.auth.uid,
                    request.auth.token.role,
                    request.auth.token.orgId,
                );
                const downloaded = await downloadFileAsBase64(storagePath);
                base64Data = downloaded.base64;
                fileMimeType = downloaded.mimeType;
                selfOrgId = parseOrgStoragePath(storagePath);
            } else {
                // inputSchema 의 refine 이 "둘 중 하나" 를 이미 보장하므로 도달하지 않는다.
                // 스키마가 느슨해지면 여기가 그물이 되도록 남겨 둔다 — 예전 `storagePath as string`
                // 캐스트를 없애는 대가이기도 하다.
                throw new HttpsError("invalid-argument", "storagePath 또는 imageBase64가 필요합니다.");
            }

            const result = await analyzeOrgDocument(base64Data, fileMimeType, orgName, geminiApiKey.value());

            // 자동 승인 4개 조건 중 마지막(중복 없음)은 OCR 만으로 알 수 없어 여기서 조회한다.
            const duplicateUniqueNumber = result.uniqueNumber
                ? await hasDuplicateUniqueNumber(result.uniqueNumber, selfOrgId)
                : false;

            return { ...result, duplicateUniqueNumber };
        } catch (error: unknown) {
            // 경로 인가 거부(permission-denied)·입력 오류는 그대로 전한다 — internal 로 바꾸면
            // 권한 문제가 클라이언트에 일시 장애처럼 보인다.
            if (error instanceof HttpsError) throw error;
            console.error("OCR 오류:", (error as Error).message);
            throw new HttpsError("internal", "서류 인식에 실패했습니다.");
        }
    })
);
