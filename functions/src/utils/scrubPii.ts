/**
 * scrubPii — 외부 채널(Discord 웹훅, Sentry)로 나가는 **자유 형식 페이로드**에서 개인정보를 걸러낸다.
 *
 * [[maskPii]] 와 역할이 다르다:
 *  - maskPii  : 호출부가 "이 값은 전화번호"임을 아는 경우의 **지정** 마스킹
 *  - scrubPii : 호출부가 무엇을 담았는지 알 수 없는 경우의 **일괄** 마스킹
 *
 * 후자가 필요한 이유는 `log("ERROR", fn, msg, extra)` 와 `captureError(err, context)` 다.
 * 이 두 함수는 임의 객체를 받아 그대로 Discord(미국)·Sentry(미국)로 흘리므로,
 * 호출부가 실수로 PII를 담는 순간 국외 이전이 발생한다. 호출부를 하나씩 점검하는 방식은
 * 새 호출부가 생길 때마다 무너지므로, **이그레스 지점**에서 한 번 걸러낸다.
 *
 * 한계(의도된 것): 한국 사람 이름처럼 패턴이 없는 값은 값만 보고 판별할 수 없다.
 * 그래서 키 이름 기반 규칙과 값 패턴 기반 규칙을 함께 쓴다. Cloud Logging(구글)로 가는
 * 원본 로그는 대상이 아니다 — 장애 대응에 필요하고, 구글은 처리방침에 공개된 수탁자다.
 */

import { maskEmail, maskPhone } from "./maskPii";

/** 값 패턴으로 잡아내는 것들. 이미 마스킹된 값(`010****78`)은 숫자가 아니므로 다시 걸리지 않는다. */
const RRN_RE = /\b\d{6}-[1-4]\d{6}\b/g;
const PHONE_RE = /\b0\d{1,2}-?\d{3,4}-?\d{4}\b/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/**
 * 키 이름만으로 개인정보라고 볼 수 있는 것들(소문자 비교).
 *
 * `name` 은 **정확히 일치할 때만** 넣는다. 부분 일치로 넓히면 `centerName`(기관명)·
 * `orgName`·`functionName`·`templateName` 처럼 개인정보가 아닌 키까지 지워져
 * 장애 알림이 읽을 수 없게 된다.
 */
const PII_KEYS = new Set([
    "name", "phone", "tel", "mobile", "hp", "email", "mail",
    "address", "birth", "birthdate", "birthday", "gender",
    "rrn", "ssn", "disabilitytype",
    "이름", "성명", "연락처", "전화", "전화번호", "휴대폰", "이메일",
    // 성별: 프론트(src/lib/scrubPii.ts)에는 있었는데 이쪽에서 빠져 Sentry·Discord 로 그대로 나갔다.
    "주소", "생년월일", "성별", "장애유형", "주민등록번호",
]);

/** 개인에 속한 값임이 키 이름에 드러나는 패턴 (applicantPhone, adminEmail, guardianName …) */
const PII_KEY_RE =
    /^(applicant|user|staff|beneficiary|employee|author|guardian|contact|recipient|to|from|admin)?(name|phone|tel|mobile|email|mail|birthdate)$/i;

/** 자격증명 — 개인정보는 아니지만 같은 경로로 새면 피해가 더 크므로 함께 가린다. */
const SECRET_KEY_RE = /(token|password|secret|apikey|api_key|credential|privatekey|authorization)/i;

/** 순환 참조·거대 객체 방어 한계. 초과분은 조용히 버리지 않고 표식을 남긴다. */
const MAX_DEPTH = 5;
const MAX_NODES = 500;

const REDACTED = "[감춤]";

/** 키 이름이 전화번호 계열인가 — 마스킹 방식을 고르기 위한 판정 */
function looksLikePhoneKey(key: string): boolean {
    return /(phone|tel|mobile|hp|연락처|전화|휴대폰)/i.test(key);
}

function looksLikeEmailKey(key: string): boolean {
    return /(email|mail|이메일)/i.test(key);
}

/**
 * 문자열 안의 연락처·주민번호를 표식으로 바꾼다.
 *
 * 에러 메시지나 외부 API 응답 문구에 번호가 그대로 박혀 오는 경우(예: 알리고의
 * 실패 메시지)를 잡는 유일한 수단이다. 이미 가려진 값에는 영향이 없다(멱등).
 */
export function scrubPiiString(input: string): string {
    if (!input) return input;
    return input
        .replace(RRN_RE, "[주민번호 감춤]")
        .replace(PHONE_RE, "[전화번호 감춤]")
        .replace(EMAIL_RE, "[이메일 감춤]");
}

/** 키 이름 기준으로 값을 가린다. 전화·이메일은 형태를 남겨 장애 대응 단서를 유지한다. */
function redactByKey(key: string, value: unknown): unknown {
    if (typeof value === "string") {
        if (looksLikePhoneKey(key)) return maskPhone(value);
        if (looksLikeEmailKey(key)) return maskEmail(value);
    }
    return REDACTED;
}

function isPiiKey(key: string): boolean {
    return PII_KEYS.has(key.toLowerCase()) || PII_KEY_RE.test(key);
}

/**
 * 임의 객체에서 개인정보를 걸러낸 **새 객체**를 만든다.
 *
 * 입력을 절대 변형하지 않는다 — 같은 객체가 Cloud Logging 원본으로도 쓰이므로,
 * 여기서 in-place 로 지우면 장애 대응에 필요한 원본까지 사라진다.
 */
export function scrubPiiObject<T extends Record<string, unknown>>(input: T): Record<string, unknown> {
    const budget = { nodes: MAX_NODES };
    const seen = new WeakSet<object>();
    return walkObject(input, 0, budget, seen);
}

function walkValue(
    key: string,
    value: unknown,
    depth: number,
    budget: { nodes: number },
    seen: WeakSet<object>
): unknown {
    if (isPiiKey(key) || SECRET_KEY_RE.test(key)) return redactByKey(key, value);
    if (typeof value === "string") return scrubPiiString(value);
    if (value === null || typeof value !== "object") return value;

    if (depth >= MAX_DEPTH) return "[깊이 초과]";
    if (seen.has(value as object)) return "[순환 참조]";
    seen.add(value as object);

    if (value instanceof Date) return value.toISOString();
    if (value instanceof Error) {
        return {
            message: scrubPiiString(value.message),
            stack: value.stack ? scrubPiiString(value.stack) : undefined,
        };
    }
    if (Array.isArray(value)) {
        const out: unknown[] = [];
        for (const item of value) {
            if (budget.nodes-- <= 0) { out.push("[생략됨]"); break; }
            // 배열 원소는 자기 키가 없으므로 부모 키를 물려받아 판정한다
            out.push(walkValue(key, item, depth + 1, budget, seen));
        }
        return out;
    }
    return walkObject(value as Record<string, unknown>, depth + 1, budget, seen);
}

function walkObject(
    obj: Record<string, unknown>,
    depth: number,
    budget: { nodes: number },
    seen: WeakSet<object>
): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
        if (budget.nodes-- <= 0) {
            out["_scrubbed"] = "[항목 수 초과로 일부 생략]";
            break;
        }
        out[key] = walkValue(key, value, depth, budget, seen);
    }
    return out;
}
