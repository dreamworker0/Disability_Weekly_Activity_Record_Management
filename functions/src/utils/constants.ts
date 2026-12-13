/**
 * constants — Cloud Functions 공통 상수
 *
 * Rate Limit 값은 Firebase Remote Config에서 실시간으로 가져온다.
 * Remote Config 미설정/오류 시 DEFAULT_RATE_LIMITS를 fallback으로 사용.
 */
import { getRemoteConfig } from "firebase-admin/remote-config";
import { log } from "./helpers";

/**
 * 비로그인 문의(submitPublicFeedback)가 feedbacks 문서에 넣는 authorUid.
 * 클라이언트는 rules 상 authorUid 를 자기 uid 로만 쓸 수 있으므로 이 값을 흉내 낼 수 없다.
 * generateFeedbackDraft 는 이 값이면 콜러블이 이미 세 겹으로 센 것으로 보고 다시 세지 않는다.
 */
export const PUBLIC_INQUIRY_AUTHOR_UID = "public-inquiry";

// === Rate Limit 기본값 (Remote Config fallback) ===
export const DEFAULT_RATE_LIMITS = {

    ocrDocument: { max: 3, windowSec: 60 },          // uid당 분당 3회
    joinOrganization: { max: 5, windowSec: 3600 },   // uid당 시간당 5회
    sendApprovalEmail: { max: 10, windowSec: 3600 },  // uid당 시간당 10회

    // 초대코드 재발급 — 정상 사용은 "직원 유출 의심 시 한 번" 수준이다. 연타를 막아
    // 코드 공간 탐색(발급된 코드를 훑어 남의 코드와 충돌시키기)을 어렵게 한다.
    regenerateInviteCode: { max: 5, windowSec: 3600 },  // uid당 시간당 5회
    // 기관 승인(superAdmin) — 신청이 몰리는 날을 감당할 여유는 두고, 자동화된 연타만 막는다.
    approveOrganization: { max: 30, windowSec: 3600 },  // uid당 시간당 30회
    // 기관 즉시 영구 삭제(superAdmin) — 되돌릴 수 없고 호출 1건이 수천 건 삭제다. 정상 사용은
    // 탈퇴 기관 정리 몇 건 수준이고, 실패 후 재시도 여유만 둔다.
    purgeOrganizationNow: { max: 10, windowSec: 3600 },  // uid당 시간당 10회
    // 증빙서류 열람(superAdmin) — 심사 화면에서 카드를 열 때마다 1회. 신청이 몰린 날의 검토는
    // 넉넉히 받고, 탈취된 계정이 전 기관 서류를 훑어 내려받는 속도만 늦춘다.
    getOrgDocument: { max: 120, windowSec: 3600 },  // uid당 시간당 120회

    // 결제 — App Check를 끈 함수(SDK 제약)라 레이트리밋이 인증계정 남용·비용 증폭의 유일한 방어선.
    // 정상 결제는 버튼 클릭 단발성이라 분당 10회면 재시도 여유는 충분하고 무한 반복은 막는다.
    createOrder: { max: 10, windowSec: 60 },         // uid당 분당 10회
    confirmPayment: { max: 10, windowSec: 60 },      // uid당 분당 10회

    // AI — Gemini 토큰이 곧 비용이다. 남용 스파이크는 재배포를 기다릴 수 없으므로
    // 반드시 Remote Config 로 조일 수 있는 이 표에 둔다.
    askAI: { max: 5, windowSec: 60 },                        // uid당 분당 5회
    // 분당 상한만으로는 계정 하나가 하루 7천 번 넘게 부를 수 있었다(호출 1건 ≈ FAQ 전체 1만 토큰,
    // 보안 점검 8번). 정상 사용은 하루 몇 번이다.
    askAIDaily: { max: 50, windowSec: 86400 },               // uid당 일 50회
    // 최종 방어선 — 계정을 여러 개 만들어 나눠 부르는 남용을 하루 단위로 묶는다.
    askAIGlobal: { max: 2000, windowSec: 86400 },            // 전역 일 2000회
    regenerateFeedbackDraft: { max: 20, windowSec: 3600 },   // uid당 시간당 20회 (superAdmin 전용)
    // 로그인 사용자의 앱 내 건의(feedbacks 직접 생성) → generateFeedbackDraft 트리거.
    // 콜러블이 아니라 **클라이언트가 쓸 수 있는 문서의 생성 트리거**라 호출부 상한이 없었다 —
    // 로그인만 하면 addDoc 반복으로 Gemini(이미지 최대 5장) + Discord 를 무제한 발화시킬 수
    // 있었다. 트리거 안에서 작성자 uid 로 센다. 정상 건의는 하루 몇 건 수준이다.
    feedbackDraft: { max: 5, windowSec: 3600 },              // 작성자 uid당 시간당 5회

    // 미인증 제출 — uid 가 없어 이메일을 키로 쓴다(호출부 주석 참고).
    // **이메일은 공격자가 정하는 값**이라 이 키만으로는 상한이 없는 것과 같다. 그래서
    // submitOrgApplication 은 IP 키와 전역 상한을 함께 쓴다(아래 두 항목).
    submitOrgApplication: { max: 3, windowSec: 3600 },   // 이메일당 시간당 3회
    // 같은 회선에서 이메일만 갈아 끼우는 반복 제출을 막는다. 기관 담당자 여러 명이 같은
    // 사무실 회선에서 신청하는 경우를 감당할 여유는 둔다.
    submitOrgApplicationIp: { max: 5, windowSec: 3600 },       // IP당 시간당 5회
    // 최종 방어선 — 호출 1건이 Gemini OCR 2회(신청 + 자동승인 트리거) + Storage 5MB 쓰기 +
    // organizations 문서 1건이다. 실사용은 하루 한 자릿수라 200 은 충분히 넉넉하다.
    submitOrgApplicationGlobal: { max: 200, windowSec: 86400 }, // 전역 일 200회
    // 비로그인 문의도 같은 성질이다 — 이메일 키 하나만으로는 상한이 없는 것과 같다.
    // 게다가 호출 1건이 `feedbacks` 문서를 만들고, 그 생성이 generateFeedbackDraft
    // (onDocumentCreated)를 깨워 **Gemini 호출 1회 + Discord 알림 1건**으로 이어진다.
    // 그래서 위 신청과 똑같이 세 겹으로 센다.
    submitPublicFeedback: { max: 5, windowSec: 3600 },   // 이메일당 시간당 5회
    // 같은 회선에서 이메일만 갈아 끼우는 반복 제출을 막는다. 한 사무실에서 여러 명이
    // 문의하는 경우를 감당할 여유는 둔다(신청 쪽과 같은 값).
    submitPublicFeedbackIp: { max: 5, windowSec: 3600 },       // IP당 시간당 5회
    // 최종 방어선 — ①②를 모두 우회하는 분산 남용을 하루 단위로 묶는다. 비로그인 문의의
    // 실사용은 하루 한 자릿수라 200 은 충분히 넉넉하다(신청 쪽과 같은 근거).
    submitPublicFeedbackGlobal: { max: 200, windowSec: 86400 }, // 전역 일 200회

    // 관리자 공지 발송 — 예전엔 호출부가 리터럴(20, 3600)을 넘겨 Remote Config 조정 경로
    // 밖에 있었다. 이 표를 거치게 해 스파이크를 재배포 없이 조일 수 있게 한다.
    sendAdminNotice: { max: 20, windowSec: 3600 },       // uid당 시간당 20회

    // 세션 접속기록 — 로그인 사용자 누구나 부를 수 있고 호출마다 accessLogs(법정 보존 2년)에 1건이
    // 남는다. 상한이 없으면 스크립트 하나로 접속기록을 무한정 쌓아 점검 화면을 마비시킬 수 있다.
    // 정상 사용은 로그인·로그아웃·거부 몇 번 수준이다(클라이언트는 실패 시 1회만 재시도).
    recordAuditSession: { max: 60, windowSec: 3600 },    // uid당 시간당 60회
    // 대시보드 통계 즉시 갱신(superAdmin) — 전 기관·사용자·이용자·활동기록을 훑는 무거운 집계다
    // (R8: computeDashboardStats 빈도 상향 금지). 수동 갱신은 배포 직후·대량 작업 후 몇 번이면 된다.
    refreshDashboardStats: { max: 6, windowSec: 3600 },  // uid당 시간당 6회
    // 수동 승인·반려 알림톡(superAdmin) — 유료 발송이고 비멱등이다(재호출 = 신청자에게 중복 발송).
    // 신청 처리 속도는 승인 함수(approveOrganization)와 같은 수준으로 둔다. 승인·반려가 따로 센다.
    manualAlimtalk: { max: 30, windowSec: 3600 },        // uid당 시간당 30회 (함수별)
} as const;

export type RateLimitKey = keyof typeof DEFAULT_RATE_LIMITS;
type RateLimitConfig = { max: number; windowSec: number };

// === 인메모리 캐시 (5분 TTL) ===
let cachedLimits: Record<string, RateLimitConfig> | null = null;
let cacheExpiry = 0;
const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Remote Config에서 Rate Limit 값을 가져온다.
 * 캐시 유효 시 캐시 반환, 만료 시 새로 fetch.
 * 실패 시 DEFAULT_RATE_LIMITS fallback.
 */
export async function getRateLimits(name: RateLimitKey): Promise<RateLimitConfig> {
    // 캐시 유효 → 즉시 반환
    if (cachedLimits && Date.now() < cacheExpiry) {
        return cachedLimits[name] || DEFAULT_RATE_LIMITS[name];
    }

    try {
        const rc = getRemoteConfig();
        const template = await rc.getServerTemplate();
        const config = template.evaluate();
        const raw = config.getString("rate_limits");

        if (raw) {
            const parsed = JSON.parse(raw) as Record<string, RateLimitConfig>;
            cachedLimits = parsed;
            cacheExpiry = Date.now() + CACHE_TTL_MS;
            return parsed[name] || DEFAULT_RATE_LIMITS[name];
        }
    } catch (err) {
        const errorMsg = (err as Error).message;
        // Remote Config 템플릿 미설정은 정상적인 fallback 경로 → DEBUG
        const level = errorMsg.includes("NOT_FOUND") ? "DEBUG" : "WARNING";
        log(level, "constants", "Remote Config fetch failed, using defaults", {
            error: errorMsg,
        });
    }

    // fallback
    return DEFAULT_RATE_LIMITS[name];
}

// 동기 alias(`RATE_LIMITS`)는 2026-08 제거했다. 모든 호출부가 그 alias 를 쓰고 있어서
// Remote Config 조정 경로가 실질적으로 죽어 있었다 — 한도를 바꾸려면 재배포가 필요했고,
// 정작 조이고 싶은 순간(비용 스파이크·남용)에 가장 느린 수단만 남는다.
// 새 호출부도 `await getRateLimits(name)` 을 쓴다.

// === 파일 크기 제한 ===
/** base64 인코딩 최대 크기 (원본 ~5MB → base64 ~6.67MB, 여유분 포함 7MB) */
export const MAX_BASE64_SIZE = 7 * 1024 * 1024;
