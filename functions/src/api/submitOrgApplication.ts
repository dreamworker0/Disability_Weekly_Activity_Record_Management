import { onCall, HttpsError, CallableRequest } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { ALREADY_REPORTED, log, wrapHandler } from "../utils/helpers";
import { checkGlobalRateLimit, checkRateLimitByUid, clientIpOf } from "../utils/rateLimit";
import { getRateLimits, MAX_BASE64_SIZE } from "../utils/constants";
import { analyzeOrgDocument, isRegistrationDocument, orgDocumentPath } from "../utils/orgDocumentOcr";
import { GEMINI_API_KEY } from "../utils/secretParams";
import { maskEmail } from "../utils/maskPii";
import { z } from "zod";
import { boundedString, parseInput, trimmed, optionalInput } from "../utils/validateInput";

const REQUIRED = "필수 입력 항목이 누락되었습니다.";
const IMAGE_REQUIRED = "증빙서류 이미지 데이터가 누락되었습니다.";
const MOBILE_PHONE_REQUIRED = "카카오톡을 받을 수 있는 휴대폰 번호(010 등)를 입력해 주세요.";
const ORG_NAME_PLAIN = "기관명에는 인터넷 주소나 < > [ ] { } 같은 기호를 쓸 수 없습니다.";
const APPLICANT_NAME_PLAIN = "신청자 이름에는 인터넷 주소나 < > [ ] { } 같은 기호를 쓸 수 없습니다.";

/**
 * 기관명·신청자 이름은 승인 알림톡(우리 카카오 채널 명의), 승인 메일, 운영자 Discord 알림
 * 본문에 그대로 들어간다. 비로그인 신청자가 여기에 링크나 서식 기호를 넣으면 공식 채널로
 * 낚시 문구를 보낼 수 있었다(위조 서류로 자동 승인까지 받으면 수신 번호도 신청자가 정한다).
 * 이름에 필요한 글자(한글·영문·숫자·공백·괄호·가운뎃점 등)는 그대로 두고 주소 모양과
 * 서식 기호만 막는다 — `(사)○○복지관` 같은 괄호 표기는 흔하다.
 */
export function isPlainName(value: string): boolean {
    if (/[<>[\]{}`|\\]/.test(value)) return false;
    if (/(https?:\/\/|www\.)/i.test(value)) return false;
    // 도메인 모양 — "abc.com", "evil.kr/..." 등
    if (/[a-z0-9-]+\.(com|net|org|kr|co|io|me|xyz|link|site|info|biz|ly|app|dev|shop)\b/i.test(value)) return false;
    return true;
}

// 비로그인 공개 엔드포인트다 — 상한이 없으면 누구나 임의 크기 문서를 만들 수 있다.
// 이미지 상한은 MAX_BASE64_SIZE(원본 ~5MB)다.
const inputSchema = z.object({
    orgName: trimmed(REQUIRED, 200).refine(isPlainName, ORG_NAME_PLAIN),
    applicantName: trimmed(REQUIRED, 100).refine(isPlainName, APPLICANT_NAME_PLAIN),
    applicantEmail: trimmed(REQUIRED, 320),
    // 승인되면 초대 코드가 이 번호로 카카오 알림톡으로 간다 — 유선 번호면 받지 못하므로
    // 휴대폰(010·011·016~019)만 받는다. 화면(useOrgApplication.isMobilePhone)과 같은 규칙.
    applicantPhone: trimmed(REQUIRED, 40).refine(
        (v) => /^01[016789]\d{7,8}$/.test(v.replace(/[\s-]/g, "")),
        MOBILE_PHONE_REQUIRED,
    ),
    // 신청 메시지는 예전에도 필수가 아니었다(위 검증 목록에 없었다).
    message: optionalInput(boundedString("신청 메시지가 올바르지 않습니다.", 2000)),
    imageBase64: z.string({ error: IMAGE_REQUIRED })
        .min(1, IMAGE_REQUIRED)
        .max(MAX_BASE64_SIZE, "이미지 크기가 너무 큽니다 (최대 5MB)."),
    // 허용 목록 — 이 값은 Storage 객체의 contentType 으로 그대로 저장된다. 비인증 호출자가
    // text/html·image/svg+xml 같은 값을 정할 수 있으면 증빙서류 경로에 브라우저가 문서로
    // 렌더하는 파일을 올릴 수 있다. 앱은 이미지를 JPEG 로 변환해 보내고 PDF 만 원본으로
    // 보내지만(useOrgApplication.ts), OCR 이 읽는 형식(png·webp)까지는 받아 준다.
    imageMimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"], {
        error: "지원하지 않는 파일 형식입니다. JPG·PNG·PDF 파일을 올려 주세요.",
    }),
});
type SubmitApplicationPayload = z.infer<typeof inputSchema>;

/**
 * submitOrgApplication
 * 기관 가입 신청서 및 비영리 증빙서류 업로드 (익명 로그인 대체용)
 * 미가입 사용자가 호출하므로 request.auth 검사를 생략하지만,
 * applicantEmail 기반으로 Rate Limit을 적용하여 스팸을 방지한다.
 */
export const submitOrgApplication = onCall(
    {
        region: "asia-northeast3",
        memory: "512MiB",
        // 저장 전에 OCR 로 서류를 한 번 본다(§4-1) — Gemini 왕복 몫으로 120s.
        timeoutSeconds: 120,
        // 로그인 전 공개 엔드포인트 — App Check 로 봇 차단 (디버그 토큰 등록 완료 2026-06-11)
        enforceAppCheck: true,
        secrets: [GEMINI_API_KEY],
    },
    wrapHandler("submitOrgApplication", async (request: CallableRequest<unknown>) => {
        // 1. 필수 값 검증 — trimmed 필드는 여기서 이미 앞뒤 공백이 떨어진 상태다.
        const payload: SubmitApplicationPayload = parseInput(inputSchema, request.data);

        const email = payload.applicantEmail.toLowerCase();

        // 2. Rate Limit 검사 — 키를 세 겹으로 둔다.
        //
        // 이 함수는 비인증 공개 엔드포인트이고 호출 1건이 곧 비용이다: Gemini OCR 1회(§4-1) +
        // Storage 5MB 쓰기 + organizations 문서 생성(→ autoApproveOrgApplication 트리거가
        // OCR 을 **한 번 더** 돈다). 그런데 예전 키는 `applicantEmail` **하나**였고 그 값은
        // 공격자가 정한다 — 이메일만 갈아 끼우면 상한이 없는 것과 같았다.
        //
        //  ① 이메일   — 정상 사용자의 오조작·연타 방지(사람이 쓰는 키)
        //  ② IP       — 같은 회선에서 이메일만 바꾸는 반복 제출 차단
        //  ③ 전역     — ①②를 모두 우회하는 분산 남용의 최종 방어선(일 상한)
        //
        // **순서가 좁은 키 → 넓은 키다.** 전역을 먼저 세면 좁은 키에서 거부될 요청도 전역
        // 카운터를 소비한다 — 한 사람이 한 IP 로 200번 두드리면(6번째부터는 ②가 거부해도)
        // 그날의 전역 상한이 바닥나 **정상 신청이 24시간 전면 차단**된다. 상한이 방어가 아니라
        // 서비스 거부 수단이 되는 것이다. 좁은 키를 먼저 통과한 요청만 전역을 소비하게 해서,
        // 한 IP 가 하루에 전역에 넣을 수 있는 양을 ②의 한도(시간당 5회)로 묶는다.
        //
        // 세 검사 모두 `failClosed` 다. 레이트리밋 저장소가 죽은 창이 곧 무제한 Gemini 비용
        // 창이 되므로, 여기서는 가용성보다 비용 차단을 택한다(기관 신청은 재시도가 가능한
        // 일회성 작업이라 트레이드오프가 성립한다).
        const failClosed = { failClosed: true } as const;
        const rl = await getRateLimits("submitOrgApplication");
        await checkRateLimitByUid("submitOrgApplication", email, rl.max, rl.windowSec, failClosed);

        const ipRl = await getRateLimits("submitOrgApplicationIp");
        await checkRateLimitByUid(
            "submitOrgApplicationIp",
            clientIpOf(request.rawRequest),
            ipRl.max,
            ipRl.windowSec,
            failClosed,
        );

        const globalRl = await getRateLimits("submitOrgApplicationGlobal");
        await checkGlobalRateLimit("submitOrgApplication", globalRl.max, globalRl.windowSec, failClosed);

        try {
            const db = getFirestore();
            const storage = getStorage();
            const bucket = storage.bucket('disability-record-app.firebasestorage.app'); // 기본 버킷

            // 3. 새 기관 문서 ID 생성 (사전 발급)
            const orgRef = db.collection("organizations").doc();
            const orgId = orgRef.id;

            // 4. Base64 이미지 디코딩 및 Storage 업로드
            let fileBuffer: Buffer;
            try {
                // data: URI prefix가 섞여 왔을 경우를 대비한 안전 제거 정규식
                const base64Data = payload.imageBase64.replace(/^data:([A-Za-z-+/]+);base64,/, '');
                fileBuffer = Buffer.from(base64Data, "base64");
            } catch (bufferErr) {
                log("ERROR", "submitOrgApplication", "이미지 디코딩 실패", { email: maskEmail(email), error: (bufferErr as Error).message });
                throw new HttpsError("invalid-argument", "잘못된 이미지 형식입니다.");
            }

            // 파일 용량 초과 검증 (5MB 제한)
            if (fileBuffer.byteLength > 5 * 1024 * 1024) {
                throw new HttpsError("out-of-range", "파일 크기는 5MB를 초과할 수 없습니다.");
            }

            // 4-1. **저장 전** 서류 확인 — 증빙서류가 아닌 파일은 여기서 돌려보낸다.
            //
            // 증빙서류 자리에 상담일지(내담자 실명·상담 내용)가 올라와 서버에 그대로
            // 저장된 사례가 있었다. 수집 근거가 없는 제3자의 민감정보를 받아 두는 것이
            // 문제의 본질이므로, 받은 뒤 지우는 게 아니라 **애초에 저장하지 않는다.**
            // OCR 은 base64 를 그대로 먹으므로 Storage 에 올리기 전에 판단할 수 있다.
            //
            // 막는 기준은 좁다 — "증서로 안 읽히는 파일"만이다. 비영리인지 아닌지는
            // 여기서 따지지 않는다(그 판정은 기존대로 트리거가 하고, 미달이면 pending
            // 으로 남겨 사람이 본다). 판별이 흔들리는 축으로 접수를 막으면 정상 복지관이
            // 가입을 못 한다.
            const decodedBase64 = fileBuffer.toString("base64");
            try {
                const ocr = await analyzeOrgDocument(
                    decodedBase64,
                    payload.imageMimeType,
                    payload.orgName,
                    GEMINI_API_KEY.value(),
                );
                const looksLikeRegistration = isRegistrationDocument(ocr.documentType);

                // null(유형을 못 읽음)은 통과시킨다 — 스캔 품질 탓에 못 읽히는 정상
                // 서류가 실제로 있었다. 확실히 아닐 때만 막는다.
                if (looksLikeRegistration === false) {
                    log("INFO", "submitOrgApplication", "증빙서류 아님 — 접수 거부(미저장)", {
                        email: maskEmail(email),
                        documentType: ocr.documentType,
                    });
                    throw new HttpsError(
                        "failed-precondition",
                        `제출하신 파일이 기관 증빙서류로 확인되지 않았습니다(인식된 유형: ${ocr.documentType}). ` +
                        "고유번호증·사업자등록증·법인등기부등본 등 기관 등록 서류를 올려주세요. " +
                        "상담일지·이용자 명단처럼 개인정보가 담긴 내부 문서는 제출하지 마세요. " +
                        "제출하신 파일은 저장하지 않았습니다.",
                    );
                }
            } catch (ocrErr) {
                // 게이트가 내린 판단은 그대로 올려보낸다.
                if (ocrErr instanceof HttpsError) throw ocrErr;
                // OCR 자체가 실패한 것(키 문제·타임아웃·API 장애)은 신청자 잘못이 아니다.
                // 여기서 막으면 Gemini 장애가 곧 신규 가입 중단이 된다 — 통과시키고
                // 기존 흐름(트리거 분석 → pending → 수동 검토)에 맡긴다.
                log("WARNING", "submitOrgApplication", "서류 사전 확인 실패 — 검사 없이 접수 진행", {
                    email: maskEmail(email),
                    error: (ocrErr as Error).message,
                });
            }

            const isPdf = payload.imageMimeType === "application/pdf";
            const ext = isPdf ? "pdf" : "jpg";
            const filePath = orgDocumentPath(orgId, ext);
            const file = bucket.file(filePath);

            log("INFO", "submitOrgApplication", "Uploading image", { email: maskEmail(email), orgId, size: fileBuffer.byteLength });

            // 다운로드 토큰(firebaseStorageDownloadTokens)을 붙이지 않는다. 예전에는 토큰 URL 을
            // 문서에 저장했는데, 토큰 URL 은 storage.rules 를 거치지 않아 링크가 한 번 새면
            // (화면 공유·브라우저 기록·로그) 고유번호증을 아무나 열 수 있었다. 화면은
            // superAdmin 전용 콜러블 getOrgDocument 로 내려받는다.
            await file.save(fileBuffer, {
                metadata: { contentType: payload.imageMimeType },
            });

            // 필드 이름은 호환을 위해 그대로 두고 **객체 경로**만 저장한다(utils/orgDocumentOcr toOrgStoragePath).
            const uniqueNumberImageUrl = filePath;

            // 5. Firestore 문서 생성
            const now = FieldValue.serverTimestamp();
            await orgRef.set({
                name: payload.orgName.trim(),
                applicantName: payload.applicantName.trim(),
                applicantEmail: email,
                applicantPhone: payload.applicantPhone.trim(),
                applicantUid: "anonymous-app", // 익명 로그인 대체 플래그
                message: payload.message ? payload.message.trim() : "",
                status: "pending",
                aiVerified: false,
                uniqueNumberImageUrl,
                createdAt: now,
                updatedAt: now,
            });

            log("INFO", "submitOrgApplication", "신청 완료", { orgId, email: maskEmail(email) });

            return {
                success: true,
                orgId,
            };
        } catch (err: unknown) {
            // 우리가 의도적으로 던진 사용자 안내(파일 크기 초과·형식 오류·증빙서류 아님)는
            // 그대로 내보낸다. 이게 없으면 전부 "시스템 오류" 로 뭉개져서, 신청자는
            // 무엇을 고쳐야 하는지 알 수 없고 같은 파일로 재시도만 반복하게 된다.
            if (err instanceof HttpsError) throw err;

            log("ERROR", "submitOrgApplication", "업로드 또는 저장 처리 중 시스템 오류", {
                email: maskEmail(email),
                error: (err as Error).message,
                stack: (err as Error).stack,
            });
            // 바로 위 log("ERROR") 로 보고했다 — wrapHandler 가 다시 보고하지 않게 표시한다.
            throw new HttpsError("internal", "신청을 처리하는 중에 시스템 오류가 발생했습니다.", ALREADY_REPORTED);
        }
    })
);
