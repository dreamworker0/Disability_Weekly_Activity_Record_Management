/**
 * businessNumber — 사업자등록번호·고유번호(10자리) 정규화와 검증번호 확인
 *
 * 기관 신청 자동 승인은 증빙서류에서 읽은 고유번호로 두 가지를 판단한다.
 *   1. 실제로 있을 수 있는 번호인가 — 마지막 자리는 앞 9자리로 계산되는 검증번호다.
 *      OCR 오독이나 아무렇게나 그린 위조 서류는 대부분 여기서 걸린다.
 *   2. 이미 등록·신청된 번호인가 — 중복 검사.
 *
 * 예전에는 OCR 이 돌려준 문자열을 그대로 비교했다. 그래서 `123-82-12345` 와 `1238212345`
 * 처럼 **표기만 바꾸면 중복 검사를 피할 수 있었고**, 검증번호를 보지 않아 있을 수 없는
 * 번호로도 자동 승인됐다. 비교·저장 전에 반드시 이 모듈로 정규화한다.
 *
 * 고유번호(비영리, 가운데 82·89 등)도 사업자등록번호와 같은 체계·같은 검증번호를 쓴다.
 */

/** 앞 9자리에 곱하는 가중치 (국세청 검증번호 산식). */
const WEIGHTS = [1, 3, 7, 1, 3, 7, 1, 3, 5] as const;

/**
 * 숫자만 남겨 10자리면 `000-00-00000` 형식으로 돌려준다. 10자리가 아니면 null.
 * 하이픈·공백·마침표 등 표기 차이는 모두 같은 번호로 모인다.
 */
export function normalizeBusinessNumber(raw: unknown): string | null {
    if (typeof raw !== "string") return null;
    const digits = raw.replace(/\D/g, "");
    if (digits.length !== 10) return null;
    return `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
}

/** 10자리 번호의 마지막 자리가 앞 9자리로 계산한 검증번호와 맞는지. 형식이 틀리면 false. */
export function hasValidCheckDigit(raw: unknown): boolean {
    const normalized = normalizeBusinessNumber(raw);
    if (!normalized) return false;
    const digits = normalized.replace(/\D/g, "");
    // 한 숫자만 반복된 번호(예: 000-00-00000 — OCR 프롬프트의 예시 값)는 산식상
    // 검증번호가 맞아떨어지지만 실제로 발급되지 않는다.
    if (/^(\d)\1{9}$/.test(digits)) return false;
    const d = digits.split("").map(Number);
    let sum = 0;
    for (let i = 0; i < WEIGHTS.length; i++) sum += d[i] * WEIGHTS[i];
    sum += Math.floor((d[8] * 5) / 10);
    return (10 - (sum % 10)) % 10 === d[9];
}

/**
 * 중복 검사에 쓸 저장 표기 후보. 정규화 이전에 저장된 문서는 숫자만 있는 표기일 수 있어
 * 두 표기를 함께 조회한다(`where("uniqueNumber", "in", ...)`).
 */
export function businessNumberLookupKeys(normalized: string): string[] {
    return [normalized, normalized.replace(/\D/g, "")];
}
