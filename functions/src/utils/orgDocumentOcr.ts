/**
 * orgDocumentOcr — 기관 증빙 서류 OCR 코어 (Gemini)
 *
 * ocrDocument(콜러블 · superAdmin 'AI 재분석')과 autoApproveOrgApplication(트리거)이
 * 동일한 판별 로직을 공유하도록 프롬프트·다운로드·파싱을 이 모듈로 단일화한다.
 * 인증·Rate Limit·경로 인가는 호출자(콜러블)의 책임이며 여기서는 순수 OCR 만 수행한다.
 */
import { getStorage } from "firebase-admin/storage";
import { GoogleGenAI } from "@google/genai";
import { cleanSecret } from "./cleanSecret";

// 클라이언트(useOrgApplications 'AI 재분석')가 소비하는 계약 — 기관명 대조 검증.
export interface OcrResult {
    documentType: string | null;
    uniqueNumber: string | null;
    extractedName: string | null;
    nameMatch: boolean;
    address: string | null;
    aiVerified: boolean;
    raw: string;
}

/**
 * Storage 파일을 base64로 다운로드 (확장자 → MIME 추론)
 */
export async function downloadFileAsBase64(filePath: string): Promise<{ base64: string; mimeType: string }> {
    const bucket = getStorage().bucket();
    const file = bucket.file(filePath);

    const [buffer] = await file.download();
    const base64 = buffer.toString("base64");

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
export function normalizeName(name: string): string {
    return name.replace(/\s+/g, "").toLowerCase();
}

/**
 * Gemini 로 서류를 분석해 문서유형·고유번호·기관명·주소를 추출하고, 신청 기관명과 대조한다.
 * @param base64Data 서류 이미지 base64 (data: prefix 제외)
 * @param mimeType 이미지 MIME 타입
 * @param orgName 신청한 기관명 (대조 기준)
 * @param apiKey Gemini API 키 (호출자가 defineSecret 값으로 주입)
 */
export async function analyzeOrgDocument(
    base64Data: string,
    mimeType: string,
    orgName: unknown,
    apiKey: string,
): Promise<OcrResult> {
    // 시크릿에 BOM 이 섞여 있으면 헤더 변환 단계에서 던진다 — cleanSecret 참고.
    const ai = new GoogleGenAI({ apiKey: cleanSecret(apiKey) });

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
                            mimeType,
                            data: base64Data,
                        },
                    },
                    { text: prompt },
                ],
            },
        ],
    });

    const text = response.text?.trim() || "";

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
}
