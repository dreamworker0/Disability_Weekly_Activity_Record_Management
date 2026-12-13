/**
 * orgDocumentOcr — 기관 증빙 서류 OCR 코어 (Gemini)
 *
 * ocrDocument(콜러블 · superAdmin 'AI 재분석')과 autoApproveOrgApplication(트리거)이
 * 동일한 판별 로직을 공유하도록 프롬프트·다운로드·파싱을 이 모듈로 단일화한다.
 * 인증·Rate Limit·경로 인가는 호출자(콜러블)의 책임이며 여기서는 순수 OCR 만 수행한다.
 */
import { getStorage } from "firebase-admin/storage";
import { createGenAI } from "./lazyDeps";
import { hasValidCheckDigit, normalizeBusinessNumber } from "./businessNumber";

// 클라이언트(useOrgApplications 'AI 재분석')가 소비하는 계약 — 기관명 대조 검증.
export interface OcrResult {
    documentType: string | null;
    uniqueNumber: string | null;
    extractedName: string | null;
    nameMatch: boolean;
    address: string | null;
    aiVerified: boolean;
    /** 비영리 서류로 판별됐는지 — 자동 승인 조건 중 하나. 화면에 미충족 사유로 표시된다. */
    nonProfit: boolean;
    /**
     * 고유번호가 10자리이고 검증번호(마지막 자리)가 맞는지 — 자동 승인 조건.
     * OCR 오독이나 아무렇게나 그린 위조 서류의 번호는 대부분 여기서 걸린다.
     */
    uniqueNumberValid: boolean;
    raw: string;
}

/**
 * 사업자등록번호·고유번호 중간 2자리(국세청 개인/법인 구분코드)별 가중치.
 *
 * 이 표에 없는 코드는 0점이다 — 번호로는 아무것도 말하지 않고 기관명 키워드에 맡긴다.
 *
 *   01~79  개인 과세사업자        90~99  개인 면세사업자
 *   84     외국법인 본·지점 — **의도적으로 비워 둔다.** 대부분 영리지만 외국
 *          비영리단체도 이 코드를 받으므로 감점 근거가 되지 못한다.
 *
 * 과거 이 표에는 82·81·80 세 개뿐이어서 **비영리인데 감점도 가점도 못 받는
 * 사각지대**가 있었다. 지자체 직영 시설(83)과 법인격 없는 사단·재단·종교단체(89)가
 * 고유번호증 대신 사업자등록증을 내면 번호에서 0점이라, 기관명에 '사회복지' 같은
 * 키워드가 없으면 임계값 50 을 못 넘어 비영리로 인정받지 못했다.
 * 영리 쪽도 마찬가지로 본점 코드 81 만 있어 86·87·88(영리법인 본점)과
 * 85(영리법인 지점)가 그대로 통과할 수 있었다.
 */
const BUSINESS_NUMBER_CODE_SCORES: Record<string, number> = {
    // ── 비영리 계열: 국세청이 영리법인이 아닌 것으로 분류한 코드 ──
    "82": 40, // 비영리법인 본·지점(법인으로 보는 단체 포함) — 고유번호증이 여기
    "83": 40, // 국가·지방자치단체·지방자치단체조합 (지자체 직영 시설)
    "89": 40, // 법인격 없는 사단·재단·종교단체 등

    // ── 영리법인 ──
    "81": -40, // 영리법인 본점
    "86": -40,
    "87": -40,
    "88": -40,
    "85": -40, // 영리법인 지점

    // ── 개인 ──
    "80": -30, // 다단계판매원
};

/**
 * 비영리 서류 여부 판별 (엄격). 고유번호증은 비영리 확정, 그 외 서류는
 * 사업자번호 중간 2자리 + 기관명 키워드 점수가 임계값(50) 이상일 때만 비영리로 본다.
 * 영리(주식회사 등)는 점수가 낮아 자동 승인되지 않고 pending 으로 남는다.
 *
 * 자동 승인 트리거와 수동 'AI 재분석' 이 같은 결론을 내도록 OCR 코어에 둔다 —
 * 트리거에만 있으면 재분석 후 화면의 미충족 사유가 트리거 판정과 어긋난다.
 */
export function isNonProfitDocument(
    documentType: string | null,
    uniqueNumber: string | null,
    extractedName: string | null,
    orgName: string,
): boolean {
    const docType = (documentType || "").replace(/\s+/g, "");
    if (docType.includes("고유번호")) return true;

    let score = 0;
    if (uniqueNumber) {
        const mid = uniqueNumber.match(/\d{3}-(\d{2})-\d{5}/)?.[1];
        if (mid) score += BUSINESS_NUMBER_CODE_SCORES[mid] ?? 0;
    }
    const name = `${extractedName || ""} ${orgName || ""}`.toLowerCase();
    if (name.includes("사회복지")) score += 40;
    if (name.includes("사단법인") || name.includes("재단법인")) score += 30;
    if (name.includes("비영리")) score += 30;
    if (name.includes("사회적협동조합")) score += 40;
    else if (name.includes("협동조합")) score += 20;
    if (name.includes("복지관") || name.includes("복지센터")) score += 20;
    if (name.includes("주식회사") || name.includes("(주)")) score -= 50;
    if (name.includes("유한회사") || name.includes("유한책임")) score -= 40;

    return score >= 50;
}

/**
 * 공적 등록 서류로 보이는 문서 유형인지.
 *
 * 접수 게이트(submitOrgApplication)가 **잘못 올라온 파일을 저장 전에 돌려보내기 위해**
 * 쓴다. 실제로 상담일지(내담자 실명·상담 내용이 담긴 민감정보)가 증빙서류 자리에
 * 올라와 서버에 저장된 사례가 있었다. 그때도 AI 는 문서 유형을 "기타" 로 정확히
 * 짚었는데, 그 판정이 저장 **후** 에 나와서 막지 못했다.
 *
 * 판정은 **한쪽으로만 단호하다** — 유형을 읽었는데 어떤 증서와도 안 맞을 때만
 * false 다. 유형을 못 읽었으면(null) 여기서 판단하지 않는다. 서류는 멀쩡한데
 * 스캔 품질 때문에 못 읽는 정상 기관이 실제로 있었고(화성시아르딤복지관 사례),
 * 그런 신청까지 막으면 복지관이 가입 자체를 못 하고 이탈한다.
 *
 * 키워드는 넉넉하게 잡는다. 고유번호증·사업자등록증 외에도 기관이 낼 수 있는
 * 증서(법인등기부등본, 설립허가증, 시설신고증, 비영리민간단체등록증 …)를
 * 덮어야 오차단이 안 난다. 걸러내려는 건 '증서가 아닌 파일'이지 '드문 증서'가 아니다.
 */
const REGISTRATION_DOCUMENT_KEYWORDS = [
    "고유번호",
    "사업자등록",
    "등기",       // 법인등기부등본, 등기사항전부증명서
    "법인",       // 법인설립허가증 등
    "설립",
    "허가",
    "인가",
    "신고증",     // 사회복지시설 신고증
    "등록증",     // 비영리민간단체등록증 등
    "증명서",
] as const;

export function isRegistrationDocument(documentType: string | null): boolean | null {
    if (!documentType) return null; // 못 읽음 — 여기서 판단하지 않는다

    const docType = documentType.replace(/\s+/g, "");
    if (!docType) return null;

    return REGISTRATION_DOCUMENT_KEYWORDS.some(keyword => docType.includes(keyword));
}

/**
 * `organizations/{orgId}/...` 형태의 Storage 경로에서 orgId 를 뽑는다.
 * 경로 탈출(`..`)·절대경로·형식 불일치면 null.
 *
 * **Admin SDK 다운로드는 Storage 보안 규칙을 우회한다.** 그래서 경로를 요청자·문서가
 * 정하는 모든 지점(콜러블의 storagePath, 기관 문서의 uniqueNumberImageUrl)은 이 값으로
 * 인가를 재검증해야 한다. 검증이 없으면 임의 사용자가 타 기관 증빙서류를 OCR 로 읽어낸다.
 */
export function parseOrgStoragePath(storagePath: string): string | null {
    if (!storagePath || storagePath.includes("..") || storagePath.startsWith("/")) return null;
    return storagePath.match(/^organizations\/([^/]+)\//)?.[1] ?? null;
}

/**
 * 기관 문서 `uniqueNumberImageUrl` 값 → Storage 객체 경로.
 *
 * 2026-11 까지는 이 필드에 **다운로드 토큰 URL**
 * (`https://firebasestorage.googleapis.com/v0/b/<bucket>/o/organizations%2F{id}%2Fx.jpg?alt=media&token=…`)
 * 을 저장했다. 토큰 URL 은 storage.rules 를 거치지 않아 링크만 알면 누구나 열 수 있으므로,
 * 지금은 객체 경로(`organizations/{id}/uniqueNumberImage.jpg`)만 저장한다. 두 형태를 모두 받는다.
 */
export function toOrgStoragePath(urlOrPath: string): string {
    const marker = "/o/";
    const idx = urlOrPath.indexOf(marker);
    if (idx < 0) return urlOrPath;
    const encoded = urlOrPath.slice(idx + marker.length).split("?")[0];
    return decodeURIComponent(encoded);
}

/** submitOrgApplication 이 증빙서류를 저장하는 경로 — 이 두 파일 말고는 증빙서류로 내려주지 않는다 */
export function orgDocumentPath(orgId: string, ext: "jpg" | "pdf"): string {
    return `organizations/${orgId}/uniqueNumberImage.${ext}`;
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
 * 기관명 정규화 — 공백·문장부호 제거 + 소문자화. 대조(nameMatch) 시 표기 차이를 흡수한다.
 * 괄호 약칭 법인 표기((사)·(재)·(복)·(주))는 풀어 쓴 형태와 같게 본다.
 */
export function normalizeName(name: string): string {
    return name
        .replace(/\(\s*사\s*\)/g, "사단법인")
        .replace(/\(\s*재\s*\)/g, "재단법인")
        .replace(/\(\s*복\s*\)/g, "사회복지법인")
        .replace(/\(\s*주\s*\)/g, "주식회사")
        .replace(/[\s()[\]{}·.,\-_'"]/g, "")
        .toLowerCase();
}

/** 부분 일치를 인정하는 신청 기관명의 최소 길이(정규화 후). "복지관" 같은 일반명사 차단. */
const MIN_SUFFIX_MATCH_LENGTH = 4;

/**
 * 신청 기관명과 서류상 기관명이 같은 기관을 가리키는지.
 *
 * - 정규화 후 **완전 일치**, 또는
 * - 서류명이 신청명으로 **끝나고** 신청명이 충분히 길 때 — 서류에는 운영 법인까지 적히는 경우
 *   (`사회복지법인 OO재단 OO복지관` ↔ 신청 `OO복지관`)를 정상으로 본다.
 *
 * 예전에는 양방향 `includes` 였다. 그러면 서류상 이름이 `복지관` 처럼 짧은 일반명사여도
 * 그 말이 들어간 **어떤 신청명과도** 일치로 판정돼, 자동승인(사람 심사 없이 기관 admin 발급)의
 * 첫 조건이 사실상 무의미했다. 서류명이 신청명의 일부인 방향(신청명이 더 긴 경우)은
 * 서류가 신청 기관을 특정하지 못한다는 뜻이라 일치로 보지 않는다.
 *
 * ⚠️ 이 대조는 **서류가 진짜라는 가정** 위에서만 의미가 있다. 이미지 위조는 막지 못한다 —
 * 그건 외부 대조(국세청 사업자 상태조회 등)의 몫이다.
 */
export function isSameOrgName(appliedName: string, documentName: string): boolean {
    const applied = normalizeName(appliedName);
    const extracted = normalizeName(documentName);
    if (!applied || !extracted) return false;
    if (applied === extracted) return true;
    return applied.length >= MIN_SUFFIX_MATCH_LENGTH && extracted.endsWith(applied);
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
    // 지연 로드 — utils/lazyDeps.ts 참고.
    const ai = await createGenAI(apiKey);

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
        // maxOutputTokens: 응답은 짧은 JSON 하나다. 상한이 없으면 서류 속 문구가 모델을 길게
        // 말하게 만들어 호출당 출력 비용이 커질 수 있다.
        config: { responseMimeType: "application/json", maxOutputTokens: 1024 },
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
        nonProfit: false,
        uniqueNumberValid: false,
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

    // 기관명 대조 — 신청 기관명(orgName)과 서류상 기관명(extractedName). 규칙은 isSameOrgName 참고.
    if (typeof orgName === "string" && orgName.trim() && result.extractedName) {
        result.nameMatch = isSameOrgName(orgName, result.extractedName);
    }
    // 고유번호는 표기를 하나로 맞춘 뒤 검증번호를 확인한다(utils/businessNumber.ts).
    // 표기를 맞추지 않으면 하이픈만 빼서 중복 검사를 피할 수 있었다. 10자리가 아니면
    // 읽은 그대로 두어 운영자가 화면에서 무엇을 읽었는지 볼 수 있게 한다.
    const normalizedNumber = normalizeBusinessNumber(result.uniqueNumber);
    if (normalizedNumber) result.uniqueNumber = normalizedNumber;
    result.uniqueNumberValid = hasValidCheckDigit(result.uniqueNumber);

    // aiVerified: 기관명이 일치하고, 검증번호까지 맞는 고유번호를 읽은 경우에만 통과로 표시.
    result.aiVerified = result.nameMatch && result.uniqueNumberValid;

    // 비영리 판별은 자동 승인 조건이자 화면의 미충족 사유 — 두 호출 경로가 같은 값을 쓰도록 여기서 계산한다.
    result.nonProfit = isNonProfitDocument(
        result.documentType,
        result.uniqueNumber,
        result.extractedName,
        typeof orgName === "string" ? orgName : "",
    );

    console.log(
        `OCR 완료: nameMatch=${result.nameMatch}, uniqueNumberValid=${result.uniqueNumberValid}, ` +
            `aiVerified=${result.aiVerified}, nonProfit=${result.nonProfit}`,
    );

    return result;
}
