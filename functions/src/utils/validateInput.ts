/**
 * validateInput — callable 입력(`request.data`)을 Zod 로 검증한다.
 *
 * ## 왜 필요한가
 * callable 의 `request.data` 는 **클라이언트가 보낸 임의의 JSON** 이다. 예전 검증은
 * `if (!orgId) throw ...` 같은 존재 확인뿐이어서 아래가 전부 통과했다.
 *
 * - **타입 혼동**: `orgId: 123` · `orgId: {}` 은 falsy 가 아니므로 통과한 뒤
 *   `db.doc(\`organizations/${orgId}\`)` 에서 `organizations/[object Object]` 가 된다.
 * - **경로 주입**: `orgId: "a/b/c"` 은 문자열이라 통과하고, 템플릿으로 만든 문서 경로가
 *   `organizations/a/b/c` (다른 문서!)를 가리킨다. 세그먼트에 `/` 를 금지해 막는다.
 * - **길이 무제한**: 공지 `title`·`message` 는 상한이 없어 FCM 페이로드와 문서에
 *   메가바이트 단위 문자열이 그대로 들어갈 수 있었다.
 *
 * 프런트가 이미 Zod 를 쓰므로(`src/schemas/`) 서버도 같은 도구로 통일한다.
 *
 * ⚠️ 프런트의 `src/lib/zodConfig.ts`(jitless)는 **가져오지 않는다** — 그 설정은 브라우저
 *    CSP 에 `unsafe-eval` 이 없어서 필요한 것이고, Node 런타임에는 해당되지 않는다.
 * ⚠️ 오류 메시지는 **기존 문구를 그대로** 유지한다. 프런트가 메시지 문자열로 분기하는
 *    곳이 있다(`InviteCodePage` 의 `message.includes('초대 코드')` 등).
 */
import { HttpsError } from "firebase-functions/v2/https";
import { z } from "zod";

/**
 * 스키마로 입력을 검증하고 파싱된 값을 돌려준다. 실패하면 첫 위반의 메시지를 담아
 * `invalid-argument` 로 던진다 — 각 필드에 기존 문구를 `message` 로 달아 두므로
 * 사용자에게 보이는 안내는 전환 전과 같다.
 *
 * 필드 여러 개가 한 문구를 공유하던 검사("orgId, title, message는 필수입니다.")는
 * 그 문구를 각 필드에 같은 값으로 달면 결과가 동일하다.
 *
 * ⚠️ zod 는 항상 메시지를 채워 주므로 아래 폴백 문구는 사실상 도달하지 않는다. 대신
 *    **모든 검사에 한국어 문구를 달아 두는 것**이 실제 방어선이다 — 문구를 빼먹으면
 *    zod 기본 영문이 사용자 토스트로 그대로 나간다(`boundedString` 이 그래서 있다).
 */
export function parseInput<T>(schema: z.ZodType<T>, data: unknown): T {
    const result = schema.safeParse(data);
    if (result.success) return result.data;

    const first = result.error.issues[0];
    throw new HttpsError(
        "invalid-argument",
        first?.message || "입력값이 올바르지 않습니다.",
    );
}

/**
 * "있어도 되고 없어도 되는" 입력. **`.optional()` 을 직접 쓰면 안 된다.**
 *
 * 콜러블 SDK 는 요청 본문을 JSON.stringify 로 만들지 않고 자체 인코더로 만드는데,
 * 그 인코더가 `{ a: undefined }` 의 키를 **살려 둔 채 값만 `null` 로 바꾼다**
 * (`@firebase/functions` 의 `encode`: `data == null → null`, 객체는 `mapValues`).
 * 그래서 클라이언트가 `{ sessionId: undefined }` 를 넘기면 서버에는 `{ sessionId: null }`
 * 이 도착하고, `.optional()` 은 undefined 만 받으므로 `invalid-argument` 로 거절된다.
 *
 * 실제로 그렇게 샜다 — Zod 전환 직후 `recordAuditSession` 이 로그인·로그아웃 **전건**
 * 실패했다(2026-09-03 Sentry). 접속기록은 법정 보관 의무라 조용한 누락이 곧 손실이다.
 * 단위 테스트는 `{ action: "login" }` 처럼 키를 아예 빼고 부르므로 이 차이를 못 잡는다.
 *
 * 서버에서 null 을 "없음"으로 받아 준다 — 이미 배포된 클라이언트(캐시된 번들)까지
 * 함께 고쳐지는 쪽이 이 경로에 맞다.
 */
export const optionalInput = <T extends z.ZodType>(schema: T) =>
    z.preprocess((v) => (v === null ? undefined : v), schema.optional());

/**
 * Firestore 문서 ID 로 쓸 문자열. `/` 를 막는 것이 핵심이다 —
 * 템플릿으로 조립한 경로(`organizations/${orgId}`)에 슬래시가 섞이면 전혀 다른 문서를
 * 가리킨다. 그 외 제약은 Firestore 자체 규칙(`.`·`..` 단독 금지, 1500바이트 상한)을 따른다.
 */
export const docId = (message: string) =>
    z.string({ error: message })
        .min(1, message)
        .max(1500, message)
        .refine((v) => !v.includes("/"), message)
        .refine((v) => v !== "." && v !== "..", message);

/**
 * 상한만 두는 문자열. 형식 위반과 길이 초과에 **같은 문구**를 쓴다 —
 * `.max(n)` 에 메시지를 안 주면 zod 기본 영문("Too big: expected string …")이 그대로
 * 사용자 토스트에 뜬다(한국어 UI 에 영문 유출 + 스키마 내부 노출).
 */
export const boundedString = (message: string, max: number) =>
    z.string({ error: message }).max(max, message);

/** 앞뒤 공백을 떼고 최소 1자를 요구하는 문자열 (기존 `!x?.trim()` 검사와 같은 의미) */
export const trimmed = (message: string, max = 10_000) =>
    z.string({ error: message })
        .transform((v) => v.trim())
        .refine((v) => v.length >= 1, message)
        .refine((v) => v.length <= max, message);
