/**
 * 종결일자(terminationDate) 월 경계 판정 테스트.
 *
 * 이 판정이 어긋나면 두 방향의 사고가 난다:
 *  - 너무 이르게 제외 → 종결한 달의 활동기록지·반 편성이 화면에서 사라진다
 *  - 아예 제외하지 않음 → 종결자가 몇 달이 지나도 목록에 계속 남는다(도입 전 상태)
 * 그리고 종결일자가 없는 기존 문서 수백 건의 동작이 바뀌지 않아야 한다.
 */
import { describe, it, expect } from 'vitest';
import {
  getTerminationYearMonth,
  isTerminatedBeforeMonth,
  isTerminatedAsOf,
} from '@/lib/beneficiaryUtils';

describe('getTerminationYearMonth', () => {
  it('종결일자에서 앞 7자리(YYYY-MM)를 뽑는다', () => {
    expect(getTerminationYearMonth({ terminationDate: '2026-04-17' })).toBe('2026-04');
  });

  it('Timestamp 가 ISO 문자열로 정규화된 값도 처리한다', () => {
    expect(getTerminationYearMonth({ terminationDate: '2026-04-17T00:00:00.000Z' })).toBe('2026-04');
  });

  it('미설정(빈 문자열/undefined)은 null', () => {
    expect(getTerminationYearMonth({ terminationDate: '' })).toBeNull();
    expect(getTerminationYearMonth({ terminationDate: undefined })).toBeNull();
  });

  it('형식이 깨진 값은 null — 값 하나로 과거 데이터가 사라지면 안 된다', () => {
    expect(getTerminationYearMonth({ terminationDate: '알 수 없음' })).toBeNull();
    expect(getTerminationYearMonth({ terminationDate: '2026/04/17' })).toBeNull();
  });
});

describe('isTerminatedBeforeMonth (월 경계 — 반별 매칭·월간활동기록지 필터)', () => {
  const terminatedInApril = { terminationDate: '2026-04-17' };

  it('종결월 당월은 제외하지 않는다 (그 달에는 이용했으므로 기록이 있어야 한다)', () => {
    expect(isTerminatedBeforeMonth(terminatedInApril, '2026-04')).toBe(false);
  });

  it('종결월 이전 달은 제외하지 않는다 (과거 기록 보존)', () => {
    expect(isTerminatedBeforeMonth(terminatedInApril, '2026-03')).toBe(false);
    expect(isTerminatedBeforeMonth(terminatedInApril, '2025-12')).toBe(false);
  });

  it('종결월 다음 달부터 제외한다', () => {
    expect(isTerminatedBeforeMonth(terminatedInApril, '2026-05')).toBe(true);
    expect(isTerminatedBeforeMonth(terminatedInApril, '2026-07')).toBe(true);
  });

  it('해를 넘겨도 문자열 비교가 성립한다', () => {
    expect(isTerminatedBeforeMonth({ terminationDate: '2025-12-31' }, '2026-01')).toBe(true);
    expect(isTerminatedBeforeMonth({ terminationDate: '2026-01-02' }, '2025-12')).toBe(false);
  });

  it('종결일자가 없으면 어떤 달도 제외하지 않는다 (기존 문서 동작 유지)', () => {
    expect(isTerminatedBeforeMonth({ terminationDate: '' }, '2026-07')).toBe(false);
    expect(isTerminatedBeforeMonth({ terminationDate: undefined }, '2026-07')).toBe(false);
  });
});

describe('isTerminatedAsOf (오늘 기준 상태 — 뱃지·목록 숨기기·저장 시 isActive 파생)', () => {
  const today = '2026-07-30';

  it('종결일자가 지났으면 종결', () => {
    expect(isTerminatedAsOf({ terminationDate: '2026-04-17', isActive: true }, today)).toBe(true);
  });

  it('종결일자가 오늘이면 종결', () => {
    expect(isTerminatedAsOf({ terminationDate: today, isActive: true }, today)).toBe(true);
  });

  it('종결일자가 미래면 아직 이용 중 — 같은 달 안의 미래 날짜도 구분한다', () => {
    expect(isTerminatedAsOf({ terminationDate: '2026-07-31', isActive: true }, today)).toBe(false);
    expect(isTerminatedAsOf({ terminationDate: '2026-09-01', isActive: true }, today)).toBe(false);
  });

  it('종결일자가 없으면 isActive 를 그대로 따른다 (하위 호환)', () => {
    expect(isTerminatedAsOf({ terminationDate: '', isActive: false }, today)).toBe(true);
    expect(isTerminatedAsOf({ terminationDate: '', isActive: true }, today)).toBe(false);
  });

  it('종결일자가 있으면 isActive 가 true 로 남아 있어도 종결로 본다 (모순 문서 방어)', () => {
    expect(isTerminatedAsOf({ terminationDate: '2026-01-05', isActive: true }, today)).toBe(true);
  });
});
