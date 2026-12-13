/**
 * maskPii — 외부 채널(Discord 웹훅, Cloud Logging 등)로 나가는 개인정보 마스킹 헬퍼
 *
 * 운영 알림은 "누구에 관한 건인지" 식별만 되면 충분하고, 연락처 원문까지 필요하지 않다.
 * 원문이 필요한 실제 업무(알림톡 발송, 담당자 안내 메일 본문)에는 마스킹하지 않은 값을 쓴다.
 */

/** 010-1234-5678 → 010****78 */
export function maskPhone(phone: string | undefined | null): string {
    if (!phone) return "없음";
    const clean = phone.replace(/-/g, "");
    return clean.length >= 7 ? `${clean.slice(0, 3)}****${clean.slice(-2)}` : "***";
}

/** hong@example.com → ho***@example.com */
export function maskEmail(email: string | undefined | null): string {
    if (!email) return "없음";
    const at = email.lastIndexOf("@");
    // @ 가 없으면 이메일 형식이 아니므로 통째로 가린다
    if (at <= 0) return "***";
    const local = email.slice(0, at);
    const domain = email.slice(at); // "@example.com"
    // 로컬파트가 2자 이하면 앞글자만 남겨도 사실상 노출이므로 전부 가린다
    return local.length <= 2 ? `***${domain}` : `${local.slice(0, 2)}***${domain}`;
}

/**
 * 홍길동 → 홍*동, 남궁민수 → 남**수, 이산 → 이*
 * 운영 알림은 누구 건인지 짐작할 정도면 충분하다 — 실명 원문은 국외 채널로 보내지 않는다.
 */
export function maskName(name: string | undefined | null): string {
    const chars = Array.from((name ?? "").trim());
    if (chars.length === 0) return "없음";
    if (chars.length === 1) return "*";
    if (chars.length === 2) return `${chars[0]}*`;
    return `${chars[0]}${"*".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}
