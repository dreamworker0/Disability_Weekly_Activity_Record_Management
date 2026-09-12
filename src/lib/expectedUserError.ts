/**
 * 예상된 사용자 오류 — "앱이 고장난 것"이 아니라 "가드가 제 일을 한 것".
 *
 * ## 왜 따로 표시하는가
 * 삭제 가드·종결 가드·동시편집 충돌은 사용자에게 이유를 보여주고 다른 동작(종결 처리, 최신본
 * 확인)으로 유도하려고 던지는 **정상 경로**다. 그런데 호출부의 catch 는 관행대로
 * `logger.error(err)` 를 부르고, 그 순간 Sentry 에 error 로 쌓인다. 2026-08-20 프로덕션에서
 * `BeneficiaryHasReferencesError` 가 실제로 error 이슈 알람을 울렸다 — 가드는 설계대로
 * 동작했고 사용자는 안내 문구까지 정상적으로 봤는데도.
 *
 * 노이즈만의 문제가 아니다. 이 에러들의 `message` 에는 **수급자 이름이 그대로 들어간다**
 * ("'홍길동' 이용자는 삭제할 수 없습니다 …"). `scrubPii` 는 값 패턴이 없는 한국 사람 이름은
 * 잡지 못한다고 스스로 한계를 밝히고 있어(`src/lib/scrubPii.ts`), 이 메시지가 Sentry 로
 * 나가는 것 자체가 개인정보 국외 이전이다. 문구에서 이름을 빼면 사용자가 "누가 왜 막혔는지"를
 * 잃으므로, 문구는 그대로 두고 **보내지 않는 것**으로 막는다.
 *
 * ## 두 겹으로 막는다
 * 1. `logger.error`(`src/lib/logger.ts`) — 표식이 붙은 에러는 콘솔에만 남기고 Sentry 보고를 건너뛴다.
 * 2. `initSentry` 의 `beforeSend`(`src/lib/sentry.ts`) — 에러 이름으로 한 번 더 드랍한다.
 *    ErrorBoundary·전역 `unhandledrejection` 처럼 logger 를 거치지 않는 경로가 있기 때문이다.
 *
 * ## 여기에 아무거나 넣지 않는다
 * "사용자에게 안내 문구를 보여주는 실패"가 전부 예상된 오류는 아니다. 판단 기준은
 * **같은 입력으로 다시 시도해도 똑같이 거부되는가**(= 비즈니스 규칙인가) 하나다.
 * 재시도로 풀리는 인프라 실패(`BeneficiaryDeletionCheckFailedError` 등)는 추이가 보여야
 * 하므로 넣지 않는다 — 그건 삼키는 순간 "확인이 계속 실패한다"는 진짜 신호가 사라진다.
 */

/**
 * Sentry 이벤트에서 예상된 오류를 알아보기 위한 이름 목록.
 *
 * 이벤트에는 클래스가 아니라 `exception.values[].type` 문자열만 남으므로 이름이 필요하다.
 * 이름은 `this.name` 이 아니라 {@link ExpectedUserError} 생성자 인자로 받아 이 목록과
 * 타입으로 묶는다 — 목록에 없는 이름을 쓰면 컴파일이 깨지므로 둘이 갈라지지 않는다.
 */
export const EXPECTED_USER_ERROR_NAMES = [
  'BeneficiaryHasReferencesError',
  'BeneficiaryTerminatedError',
  'ActivityRecordConflictError',
  // 한 교체 단위가 배치 한도를 넘어 **쓰기 없이** 거부됐다. 같은 파일을 다시 올려도 같은
  // 결과이므로 업무 규칙이고, 문구에 이용자 이름이 들어간다(`describeKey`).
  'BulkReplaceUnitTooLargeError',
] as const;

export type ExpectedUserErrorName = (typeof EXPECTED_USER_ERROR_NAMES)[number];

/**
 * 사용자에게 그대로 보여줄 거부 사유를 담은 에러. 상속하면 Sentry 보고에서 제외된다.
 * 콘솔 출력과 사용자 토스트는 그대로다 — 조용히 삼키는 장치가 아니라 **보고 대상만** 가른다.
 */
export class ExpectedUserError extends Error {
  /**
   * 표식을 필드로도 남긴다. `instanceof` 는 같은 클래스가 번들에 두 벌 실릴 때(청크 분할·
   * 테스트 모킹) 조용히 false 가 되는데, 그때 개인정보가 새는 쪽으로 실패하면 안 된다.
   */
  readonly isExpectedUserError = true;

  constructor(name: ExpectedUserErrorName, message: string) {
    super(message);
    this.name = name;
  }
}

/** 예상된 사용자 오류인가. 보고 여부를 가르는 판정이라 표식·이름 둘 다 본다. */
export function isExpectedUserError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if ((err as Partial<ExpectedUserError>).isExpectedUserError === true) return true;
  return isExpectedUserErrorName(err.name);
}

/** Sentry `beforeSend` 처럼 클래스가 없고 이름만 있는 곳에서 쓰는 판정. */
export function isExpectedUserErrorName(name: string | undefined): boolean {
  return !!name && (EXPECTED_USER_ERROR_NAMES as readonly string[]).includes(name);
}
