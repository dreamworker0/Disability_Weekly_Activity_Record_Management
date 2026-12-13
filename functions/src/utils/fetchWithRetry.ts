/**
 * fetchWithRetry — 지수 백오프 및 타임아웃을 지원하는 fetch 래퍼
 * 
 * 외부 API 연동 시 네트워크 지연이나 일시적 장애를 극복하고
 * Cloud Functions의 무한 대기를 방지합니다.
 */
/** 로그용 주소 — 쿼리·조각을 떼고 호스트·경로만 남긴다 */
export function redactUrl(url: string): string {
    try {
        const u = new URL(url);
        return `${u.origin}${u.pathname}${u.search ? "?[생략]" : ""}`;
    } catch {
        return "[주소 생략]";
    }
}

export interface FetchWithRetryOptions extends RequestInit {
    retries?: number;
    baseDelayMs?: number;
    timeoutMs?: number;
}

export async function fetchWithRetry(url: string, options: FetchWithRetryOptions = {}): Promise<Response> {
    const {
        retries = 3,
        baseDelayMs = 1000,
        timeoutMs = 5000,
        ...fetchOptions
    } = options;

    let attempt = 0;

    while (attempt <= retries) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const response = await fetch(url, {
                ...fetchOptions,
                signal: controller.signal,
            });

            clearTimeout(timeoutId);

            // 5xx 서버 에러이거나 429 Too Many Requests일 경우 재시도 유도
            if (!response.ok && (response.status >= 500 || response.status === 429)) {
                throw new Error(`HTTP Error: ${response.status} ${response.statusText}`);
            }

            return response;
        } catch (error: unknown) {
            clearTimeout(timeoutId);
            const isAbortError = error instanceof Error && error.name === 'AbortError';
            
            if (attempt >= retries) {
                if (isAbortError) {
                    throw new Error(`Fetch timeout after ${timeoutMs}ms (${retries} retries failed)`, { cause: error });
                }
                throw error;
            }

            const delay = baseDelayMs * Math.pow(2, attempt);
            // 주소의 쿼리(인증키 serviceKey 등)는 기록하지 않는다 — 로그를 볼 수 있는 사람이면 키를 볼 수 있었다(보안 점검 16번)
            console.warn(`[fetchWithRetry] Attempt ${attempt + 1} failed, retrying in ${delay}ms... URL: ${redactUrl(url)}`);
            await new Promise(resolve => setTimeout(resolve, delay));
            attempt++;
        }
    }
    
    throw new Error("Unreachable fetchWithRetry block");
}
