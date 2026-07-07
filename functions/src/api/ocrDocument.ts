/**
 * ocrDocument — 비영리 증빙 서류 OCR (Gemini API)
 */
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { getStorage } from "firebase-admin/storage";
import { getFirestore } from "firebase-admin/firestore";
import { defineSecret } from "firebase-functions/params";
import { GoogleGenAI } from "@google/genai";
import { checkRateLimitByUid } from "../utils/rateLimit";
import { RATE_LIMITS, MAX_BASE64_SIZE } from "../utils/constants";

const geminiApiKey = defineSecret("GEMINI_API_KEY");

// 클라이언트(useOrgApplications 'AI 재분석')가 소비하는 계약 — 기관명 대조 검증.
interface OcrResult {
    documentType: string | null;
    uniqueNumber: string | null;
    extractedName: string | null;
    nameMatch: boolean;
    address: string | null;
    aiVerified: boolean;
    raw: string;
}

/**
 * Storage 파일을 base64로 다운로드
 */
async function downloadFileAsBase64(filePath: string): Promise<{ base64: string; mimeType: string }> {
    const bucket = getStorage().bucket();
    const file = bucket.file(filePath);

    const [buffer] = await file.download();
    const base64 = buffer.toString("base64");

    // 확장자에서 MIME 타입 추출
    const ext = filePath.split(".").pop()?.toLowerCase() || "jpeg";
    const mimeMap: Record<string, string> = {
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
        gif: "image/gif",
        webp: "image/webp",
        pdf: "application/pdf",
    };
    const mimeType = mimeMap[ext] || "image/jpeg";

    return { base64, mimeType };
}

/**
 * 기관명 정규화 — 공백 제거 + 소문자화. 대조(nameMatch) 시 표기 차이를 흡수한다.
 */
function normalizeName(name: string): string {
    return name.replace(/\s+/g, "").toLowerCase();
}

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
    // 경로 탈출/절대경로 차단
    if (storagePath.includes("..") || storagePath.startsWith("/")) {
        throw new HttpsError("permission-denied", "허용되지 않은 파일 경로입니다.");
    }
    const match = storagePath.match(/^organizations\/([^/]+)\//);
    if (!match) {
        throw new HttpsError("permission-denied", "허용되지 않은 파일 경로입니다.");
    }
    const pathOrgId = match[1];

    // superAdmin: 플랫폼 승인 심사용 — 모든 기관 증빙 열람 허용
    if (role === "superAdmin") return;
    // 해당 기관 소속 멤버 (claims)
    if (typeof orgId === "string" && orgId === pathOrgId) return;
    // 그 기관 신청자 본인 (아직 claims 가 없는 신청 단계 — storage.rules fallback 과 동일)
    const orgSnap = await getFirestore().collection("organizations").doc(pathOrgId).get();
    if (orgSnap.exists && orgSnap.data()?.applicantUid === uid) return;

    throw new HttpsError("permission-denied", "이 파일에 접근할 권한이 없습니다.");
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
    async (request) => {
        if (!request.auth) {
            throw new HttpsError("unauthenticated", "로그인이 필요합니다.");
        }

        // Rate Limiting: 사용자당 분당 3회
        await checkRateLimitByUid("ocrDocument", request.auth.uid, RATE_LIMITS.ocrDocument.max, RATE_LIMITS.ocrDocument.windowSec);

        const { storagePath, imageBase64, mimeType, orgName } = request.data;

        if (!storagePath && !imageBase64) {
            throw new HttpsError("invalid-argument", "storagePath 또는 imageBase64가 필요합니다.");
        }

        // imageBase64 크기 제한 (~5MB 원본 = ~6.67MB base64)
        if (imageBase64 && imageBase64.length > MAX_BASE64_SIZE) {
            throw new HttpsError("invalid-argument", "이미지 크기가 너무 큽니다 (최대 5MB).");
        }

        try {
            let base64Data: string;
            let fileMimeType: string;

            if (imageBase64) {
                base64Data = imageBase64;
                fileMimeType = mimeType || "image/jpeg";
            } else {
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
            }

            const ai = new GoogleGenAI({ apiKey: geminiApiKey.value() });

            const prompt = `이 이미지는 비영리 기관의 증빙 서류(고유번호증, 사업자등록증, 법인등기부등본 등)입니다.
다음 항목을 추출해주세요:
1. documentType: 문서 유형 (예: 고유번호증, 사업자등록증, 법인등기부등본)
2. uniqueNumber: 고유번호 또는 사업자등록번호 (예: 000-00-00000)
3. extractedName: 서류에 기재된 기관/법인/단체명
4. address: 주소

반드시 아래 JSON 형식으로만 응답해주세요. 다른 텍스트 없이 JSON만:
{"documentType": "고유번호증", "uniqueNumber": "000-00-00000", "extractedName": "기관명", "address": "주소"}

확인할 수 없는 값은 null로 표시하세요.`;

            const response = await ai.models.generateContent({
                model: "gemini-3.1-flash-lite",
                // JSON 강제 — 모델이 항상 유효한 JSON 만 응답하도록 해 파싱 실패율을 낮춘다.
                // (아래 정규식 매칭은 방어적 폴백으로 유지)
                config: { responseMimeType: "application/json" },
                contents: [
                    {
                        role: "user",
                        parts: [
                            {
                                inlineData: {
                                    mimeType: fileMimeType,
                                    data: base64Data,
                                },
                            },
                            { text: prompt },
                        ],
                    },
                ],
            });

            const text = response.text?.trim() || "";

            // JSON 파싱
            const result: OcrResult = {
                documentType: null,
                uniqueNumber: null,
                extractedName: null,
                nameMatch: false,
                address: null,
                aiVerified: false,
                raw: text,
            };

            try {
                const jsonMatch = text.match(/\{[\s\S]*?\}/);
                if (jsonMatch) {
                    const parsed = JSON.parse(jsonMatch[0]);
                    result.documentType = parsed.documentType || null;
                    result.uniqueNumber = parsed.uniqueNumber || null;
                    result.extractedName = parsed.extractedName || null;
                    result.address = parsed.address || null;
                }
            } catch (parseErr) {
                console.error("OCR JSON 파싱 실패:", parseErr);
            }

            // 기관명 대조 — 신청 기관명(orgName)과 서류상 기관명(extractedName)을 정규화 후 비교.
            // 표기 차이를 흡수하기 위해 완전일치 또는 한쪽이 다른 쪽을 포함하면 일치로 본다.
            if (typeof orgName === "string" && orgName.trim() && result.extractedName) {
                const applied = normalizeName(orgName);
                const extracted = normalizeName(result.extractedName);
                result.nameMatch = applied === extracted || applied.includes(extracted) || extracted.includes(applied);
            }
            // aiVerified: 기관명이 일치하고 고유번호까지 추출된 경우 자동 검증 통과로 표시.
            // (운영자 최종 승인 보조 신호 — 판정 규칙은 필요 시 조정 가능)
            result.aiVerified = result.nameMatch && !!result.uniqueNumber;

            console.log(`OCR 완료: nameMatch=${result.nameMatch}, aiVerified=${result.aiVerified}`);

            return result;
        } catch (error: unknown) {
            console.error("OCR 오류:", (error as Error).message);
            throw new HttpsError("internal", "서류 인식에 실패했습니다.");
        }
    }
);
