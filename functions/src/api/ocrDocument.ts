/**
 * ocrDocument — 비영리 증빙 서류 OCR (Gemini API)
 */
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { wrapHandler } from "../utils/helpers";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { getRateLimits } from "../utils/constants";
import { analyzeOrgDocument, downloadFileAsBase64, parseOrgStoragePath } from "../utils/orgDocumentOcr";
import { businessNumberLookupKeys, normalizeBusinessNumber } from "../utils/businessNumber";
import { z } from "zod";
import { boundedString, parseInput, optionalInput } from "../utils/validateInput";

/**
 * 입력은 기관 폴더의 증빙 경로 하나뿐이다.
 *
 * 예전에는 `imageBase64`(+임의 `mimeType`)를 직접 받는 경로도 있었다. 정상 화면은 그 경로를
 * 쓰지 않았는데(신청은 submitOrgApplication, 재분석은 storagePath), 기관 소속이 없는 아무
 * Google 계정이 수 MB 짜리 글·PDF 를 넣어 호출마다 수십만 토큰을 쓰게 할 수 있었다 —
 * 분당 한도만 있고 하루 상한이 없어 계정 수만큼 AI 요금이 늘었다. 그래서 없앴다.
 */
const inputSchema = z.object({
    storagePath: boundedString("storagePath 가 올바르지 않습니다.", 1024),
    orgName: optionalInput(boundedString("orgName 이 올바르지 않습니다.", 200)),
});

const geminiApiKey = defineSecret("GEMINI_API_KEY");

/**
 * 같은 고유번호로 이미 등록된 pending/approved 기관이 있는지 확인한다.
 * 자동 승인 트리거(autoApproveOrgApplication)와 같은 조건을 보므로, 수동 'AI 재분석' 후에도
 * 화면의 미충족 사유가 트리거 판정과 어긋나지 않는다.
 * (여기서는 표시용 조회일 뿐 — 승인 확정 시의 경합 직렬화는 트리거의 트랜잭션이 담당한다)
 */
async function hasDuplicateUniqueNumber(uniqueNumber: string, selfOrgId: string | null): Promise<boolean> {
    // 표기를 맞춘 번호로 조회한다 — 정규화 전에 저장된 숫자만 있는 표기도 함께 본다.
    const normalized = normalizeBusinessNumber(uniqueNumber);
    const keys = normalized ? businessNumberLookupKeys(normalized) : [uniqueNumber];
    // 상태는 메모리에서 거른다 — 한 쿼리에 in 절을 둘(uniqueNumber·status) 두면 Firestore 가
    // 거부할 수 있다. 같은 번호의 기관은 많아야 몇 건이다.
    const snap = await getFirestore()
        .collection("organizations")
        .where("uniqueNumber", "in", keys)
        .get();
    return snap.docs.some(
        (d) => d.id !== selfOrgId && ["pending", "approved"].includes(String(d.data()?.status)),
    );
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
        // 이 기능을 쓰는 화면은 운영자의 신청 관리 'AI 재분석' 하나다(src/lib/ocr.ts).
        // 기관 admin·직원·신청자에게 열어 둘 이유가 없고, 열어 두면 호출마다 AI 비용이 든다.
        if (request.auth.token.role !== "superAdmin") {
            throw new HttpsError("permission-denied", "서비스 운영자만 사용할 수 있습니다.");
        }

        // Rate Limiting: 사용자당 분당 3회
        const rl = await getRateLimits("ocrDocument");
        // failClosed — 호출 1건이 Gemini OCR 비용이다. 레이트리밋 저장소가 죽은 창을
        // 무제한 호출 창으로 열어 두지 않는다(R4 로 상시 워밍을 끈 함수라 비용 민감도가 높다).
        await checkRateLimitByUid("ocrDocument", request.auth.uid, rl.max, rl.windowSec, { failClosed: true });

        const { storagePath, orgName } = parseInput(inputSchema, request.data);

        // Admin SDK 다운로드는 Storage 규칙을 우회하므로 경로를 먼저 검증한다 —
        // `organizations/{orgId}/**` 안만 허용하고 경로 탈출·절대경로는 거부한다.
        const selfOrgId = parseOrgStoragePath(storagePath);
        if (!selfOrgId) {
            throw new HttpsError("permission-denied", "허용되지 않은 파일 경로입니다.");
        }

        try {
            const { base64: base64Data, mimeType: fileMimeType } = await downloadFileAsBase64(storagePath);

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
