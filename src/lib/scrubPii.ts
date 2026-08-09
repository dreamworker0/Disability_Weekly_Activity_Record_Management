/**
 * scrubPii (frontend) — Sentry(국외 수탁자)로 나가는 **자유 형식 페이로드**에서 개인정보를 걸러낸다.
 *
 * 백엔드 `functions/src/utils/scrubPii.ts` 의 프론트 대응물이다. 배경이 같다:
 * `captureError(err, context)` · `captureMessage(msg, { extra })` · `logger.error(msg, ...args)` 는
 * 임의 객체를 받아 그대로 Sentry(미국)로 흘리므로, 호출부가 실수로 수급자 문서(이름·생년월일·
 * 장애유형)나 사용자 연락처를 담는 순간 국외 이전이 발생한다. 특히 스키마 파싱 실패 경로
 * (`src/schemas/common.ts`)가 `rawData`/`input` 으로 Firestore 원본을 통째로 보낸다.
 *
 * 호출부를 하나씩 점검하는 방식은 새 호출부가 생길 때마다 무너지므로, **이그레스 지점**
 * (Sentry `beforeSend`)에서 한 번 걸러낸다. 입력을 절대 변형하지 않는 새 객체를 만든다.
 *
 * 한계(의도된 것): 한국 사람 이름처럼 값 패턴이 없는 값은 값만 보고 판별할 수 없다.
 * 그래서 키 이름 기반 규칙과 값 패턴 기반 규칙을 함께 쓴다.
 */

/** 값 패턴으로 잡아내는 것들. 이미 마스킹된 값은 숫자 형태가 아니므로 다시 걸리지 않는다(멱등). */
const RRN_RE = /\b\d{6}-[1-4]\d{6}\b/g;
const PHONE_RE = /\b0\d{1,2}-?\d{3,4}-?\d{4}\b/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/**
 * 키 이름만으로 개인정보라고 볼 수 있는 것들(소문자 비교).
 * `name` 은 **정확히 일치할 때만** 넣는다 — 부분 일치로 넓히면 `centerName`(기관명)·
 * `orgName`·`programName` 처럼 개인정보가 아닌 키까지 지워져 장애 대응 단서가 사라진다.
 */
const PII_KEYS = new Set([
    'name', 'phone', 'tel', 'mobile', 'hp', 'email', 'mail',
    'address', 'birth', 'birthdate', 'birthday', 'gender',
    'rrn', 'ssn', 'disabilitytype',
    '이름', '성명', '연락처', '전화', '전화번호', '휴대폰', '이메일',
    '주소', '생년월일', '성별', '장애유형', '주민등록번호',
]);

/** 개인에 속한 값임이 키 이름에 드러나는 패턴 (applicantPhone, guardianName, beneficiaryName …) */
const PII_KEY_RE =
    /^(applicant|user|staff|beneficiary|employee|author|guardian|contact|recipient|to|from|admin)?(name|phone|tel|mobile|email|mail|birthdate)$/i;

/** 자격증명 — 개인정보는 아니지만 같은 경로로 새면 피해가 더 크므로 함께 가린다. */
const SECRET_KEY_RE = /(token|password|secret|apikey|api_key|credential|privatekey|authorization)/i;

/** 순환 참조·거대 객체 방어 한계. 초과분은 조용히 버리지 않고 표식을 남긴다. */
const MAX_DEPTH = 5;
const MAX_NODES = 500;

const REDACTED = '[감춤]';

function maskPhone(value: string): string {
    const digits = value.replace(/\D/g, '');
    if (digits.length < 7) return REDACTED;
    return `${digits.slice(0, 3)}****${digits.slice(-2)}`;
}

function maskEmail(value: string): string {
    const at = value.indexOf('@');
    if (at <= 0) return REDACTED;
    const local = value.slice(0, at);
    const domain = value.slice(at + 1);
    const head = local.slice(0, 1);
    return `${head}***@${domain}`;
}

function looksLikePhoneKey(key: string): boolean {
    return /(phone|tel|mobile|hp|연락처|전화|휴대폰)/i.test(key);
}

function looksLikeEmailKey(key: string): boolean {
    return /(email|mail|이메일)/i.test(key);
}

/**
 * 문자열 안의 연락처·주민번호·이메일을 표식으로 바꾼다.
 * 에러 메시지에 값이 그대로 박혀 오는 경우를 잡는 유일한 수단이다. 멱등하다.
 */
export function scrubPiiString(input: string): string {
    if (!input) return input;
    return input
        .replace(RRN_RE, '[주민번호 감춤]')
        .replace(PHONE_RE, '[전화번호 감춤]')
        .replace(EMAIL_RE, '[이메일 감춤]');
}

/** 키 이름 기준으로 값을 가린다. 전화·이메일은 형태를 남겨 장애 대응 단서를 유지한다. */
function redactByKey(key: string, value: unknown): unknown {
    if (typeof value === 'string') {
        if (looksLikePhoneKey(key)) return maskPhone(value);
        if (looksLikeEmailKey(key)) return maskEmail(value);
    }
    return REDACTED;
}

function isPiiKey(key: string): boolean {
    return PII_KEYS.has(key.toLowerCase()) || PII_KEY_RE.test(key);
}

function walkValue(
    key: string,
    value: unknown,
    depth: number,
    budget: { nodes: number },
    seen: WeakSet<object>,
): unknown {
    if (isPiiKey(key) || SECRET_KEY_RE.test(key)) return redactByKey(key, value);
    if (typeof value === 'string') return scrubPiiString(value);
    if (value === null || typeof value !== 'object') return value;

    if (depth >= MAX_DEPTH) return '[깊이 초과]';
    if (seen.has(value as object)) return '[순환 참조]';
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
            if (budget.nodes-- <= 0) { out.push('[생략됨]'); break; }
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
    seen: WeakSet<object>,
): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
        if (budget.nodes-- <= 0) {
            out['_scrubbed'] = '[항목 수 초과로 일부 생략]';
            break;
        }
        out[key] = walkValue(key, value, depth, budget, seen);
    }
    return out;
}

/**
 * 임의 객체에서 개인정보를 걸러낸 **새 객체**를 만든다. 입력은 변형하지 않는다.
 */
export function scrubPiiObject<T extends Record<string, unknown>>(input: T): Record<string, unknown> {
    const budget = { nodes: MAX_NODES };
    const seen = new WeakSet<object>();
    return walkObject(input, 0, budget, seen);
}

/**
 * Sentry 이벤트를 이그레스 직전에 스크러빙한다. `beforeSend` 에서 호출한다.
 * extra·contexts·breadcrumb.data 의 자유 형식 페이로드와 예외 메시지·이벤트 메시지 문자열을 가린다.
 * 입력 이벤트를 in-place 로 수정한다(Sentry beforeSend 규약: 수정된 event 를 반환).
 */
export function scrubSentryEvent<T extends {
    message?: unknown;
    extra?: Record<string, unknown>;
    contexts?: Record<string, unknown>;
    breadcrumbs?: Array<{ data?: Record<string, unknown>; message?: unknown }>;
    exception?: { values?: Array<{ value?: unknown }> };
}>(event: T): T {
    if (typeof event.message === 'string') {
        event.message = scrubPiiString(event.message);
    }
    if (event.extra) {
        event.extra = scrubPiiObject(event.extra);
    }
    if (event.contexts) {
        // Sentry 예약 컨텍스트(trace 등)까지 걸러도 값 자체만 가릴 뿐 구조는 보존되므로 안전하다.
        event.contexts = scrubPiiObject(event.contexts);
    }
    if (Array.isArray(event.breadcrumbs)) {
        for (const crumb of event.breadcrumbs) {
            if (crumb.data) crumb.data = scrubPiiObject(crumb.data);
            if (typeof crumb.message === 'string') crumb.message = scrubPiiString(crumb.message);
        }
    }
    if (event.exception?.values) {
        for (const val of event.exception.values) {
            if (typeof val.value === 'string') val.value = scrubPiiString(val.value);
        }
    }
    return event;
}
