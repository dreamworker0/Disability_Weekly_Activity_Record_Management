/**
 * 예상된 사용자 오류가 Sentry 로 나가지 않는지 검증한다.
 *
 * 배경(2026-08-20 프로덕션): 참조가 남은 이용자를 삭제하려다 가드가 막았는데,
 * `BeneficiaryHasReferencesError` 가 Sentry 에 **error 이슈로 알람을 울렸다**. 가드는 설계대로
 * 동작했고 사용자는 사유 토스트까지 정상적으로 봤다. 노이즈도 문제지만 더 큰 문제는 그
 * 문구에 수급자 실명이 그대로 들어 있었다는 것이다 — `scrubPii` 는 값 패턴이 없는 한국 사람
 * 이름을 잡지 못하므로, 이 메시지가 나가면 그대로 개인정보 국외 이전이 된다.
 *
 * 그래서 두 겹으로 막고, 여기서 두 겹을 각각 검증한다:
 *  1. `logger.error` — 표식이 붙은 에러는 콘솔에만 남기고 Sentry 보고를 건너뛴다.
 *  2. `beforeSend` 가 쓰는 이름 판정 — logger 를 거치지 않는 경로(ErrorBoundary 등)를 위한 2차 방어.
 *
 * 그리고 **과잉 억제가 아닌지**도 함께 본다: 재시도로 풀리는 인프라 실패와 평범한 에러는
 * 그대로 보고돼야 한다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCaptureException = vi.fn();
const mockCaptureMessage = vi.fn();

vi.mock('../../lib/sentryLazy', () => ({
  withSentry: (fn: (api: unknown) => void) =>
    fn({ captureException: mockCaptureException, captureMessage: mockCaptureMessage }),
}));

import {
  ExpectedUserError,
  isExpectedUserError,
  isExpectedUserErrorName,
  EXPECTED_USER_ERROR_NAMES,
} from '../../lib/expectedUserError';
import { BeneficiaryHasReferencesError, BeneficiaryDeletionCheckFailedError } from '../../lib/firestore/beneficiaryDeletionGuard';
import { BeneficiaryTerminatedError } from '../../lib/firestore/terminationGuard';
import { logger } from '../../lib/logger';

vi.mock('../../lib/firebase', () => ({ db: {} }));

describe('isExpectedUserError', () => {
  it('삭제 가드가 막은 에러를 예상된 오류로 본다', () => {
    const err = new BeneficiaryHasReferencesError('b1', [{ label: '월별 활동', count: 1 }], '홍길동');
    expect(isExpectedUserError(err)).toBe(true);
    expect(err.name).toBe('BeneficiaryHasReferencesError');
    // 사용자에게 보여줄 문구는 그대로다 — 억제 대상은 보고이지 안내가 아니다.
    expect(err.message).toContain('홍길동');
    expect(err.message).toContain('종결 처리');
  });

  it('종결 가드가 막은 에러를 예상된 오류로 본다', () => {
    const err = new BeneficiaryTerminatedError([{ name: '홍길동', date: '2026-08-01', terminationDate: '2026-07-31' }]);
    expect(isExpectedUserError(err)).toBe(true);
  });

  it('재시도로 풀리는 확인 실패는 예상된 오류가 아니다 — 추이가 보여야 한다', () => {
    expect(isExpectedUserError(new BeneficiaryDeletionCheckFailedError(new Error('offline')))).toBe(false);
  });

  it('평범한 에러와 에러가 아닌 값은 예상된 오류가 아니다', () => {
    expect(isExpectedUserError(new Error('저장에 실패했습니다'))).toBe(false);
    expect(isExpectedUserError('BeneficiaryHasReferencesError')).toBe(false);
    expect(isExpectedUserError(null)).toBe(false);
  });

  it('instanceof 가 통하지 않아도(번들 두 벌·직렬화) 이름으로 알아본다', () => {
    const cloned = new Error("'홍길동' 이용자는 삭제할 수 없습니다");
    cloned.name = 'BeneficiaryHasReferencesError';
    expect(cloned instanceof ExpectedUserError).toBe(false);
    expect(isExpectedUserError(cloned)).toBe(true);
  });
});

describe('isExpectedUserErrorName (Sentry beforeSend 2차 방어)', () => {
  it('목록에 있는 이름만 드랍한다', () => {
    for (const name of EXPECTED_USER_ERROR_NAMES) expect(isExpectedUserErrorName(name)).toBe(true);
    expect(isExpectedUserErrorName('TypeError')).toBe(false);
    expect(isExpectedUserErrorName('BeneficiaryDeletionCheckFailedError')).toBe(false);
    expect(isExpectedUserErrorName(undefined)).toBe(false);
  });
});

describe('logger.error', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('예상된 사용자 오류는 Sentry 로 보내지 않는다 (실명 국외 이전 차단)', () => {
    logger.error('Error deleting:', new BeneficiaryHasReferencesError('b1', [{ label: '반 매칭', count: 1 }], '홍길동'));
    expect(mockCaptureException).not.toHaveBeenCalled();
    // 메시지만 따로 새어 나가는 경로도 없어야 한다
    expect(mockCaptureMessage).not.toHaveBeenCalled();
  });

  it('예상된 사용자 오류도 콘솔에는 남긴다 — 조용히 삼키지 않는다', () => {
    const err = new BeneficiaryHasReferencesError('b1', [{ label: '반 매칭', count: 1 }], '홍길동');
    logger.error('Error deleting:', err);
    expect(console.error).toHaveBeenCalledWith('Error deleting:', err);
  });

  it('그 외 에러는 그대로 보고한다', () => {
    const err = new Error('삭제에 실패했습니다');
    logger.error('Error deleting:', err);
    expect(mockCaptureException).toHaveBeenCalledTimes(1);
    expect(mockCaptureException.mock.calls[0][0]).toBe(err);
  });
});
