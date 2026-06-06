import { describe, it, expect } from 'vitest';
import { resolveVoucherDateKey } from '../../lib/voucherDate';

describe('resolveVoucherDateKey', () => {
  it('엑셀 직렬 숫자 문자열을 1899-12-30 기준 날짜로 환산한다', () => {
    // 엑셀 직렬값 44927 = 2023-01-01 (1899-12-30 epoch)
    expect(resolveVoucherDateKey('44927', '')).toBe('2023-01-01');
  });

  it('엑셀 직렬값의 소수부(시각)는 무시하고 날짜만 취한다', () => {
    expect(resolveVoucherDateKey('44927.5', '')).toBe('2023-01-01');
  });

  it('임계값 20000 이하의 숫자형 문자열은 직렬값으로 취급하지 않는다', () => {
    // '20000' 은 > 20000 이 아니므로 문자열 경로 → 날짜 아님 → approvedAt 폴백
    expect(resolveVoucherDateKey('20000', '2026-06-20 10:00:00')).toBe('2026-06-20');
  });

  it('ISO 날짜 문자열은 앞 10자리를 그대로 사용한다', () => {
    expect(resolveVoucherDateKey('2026-06-15', '')).toBe('2026-06-15');
    expect(resolveVoucherDateKey('2026-06-15 09:30:00', '')).toBe('2026-06-15');
  });

  it('/ 또는 . 구분자를 - 로 통일한다', () => {
    expect(resolveVoucherDateKey('2026/06/15 09:00', '')).toBe('2026-06-15');
    expect(resolveVoucherDateKey('2026.06.15', '')).toBe('2026-06-15');
  });

  it('startTime 으로 유효 날짜를 못 얻으면 approvedAt 앞 10자리로 폴백한다', () => {
    expect(resolveVoucherDateKey('', '2026-06-20 10:00:00')).toBe('2026-06-20');
    expect(resolveVoucherDateKey('abc', '2026/06/20')).toBe('2026-06-20');
  });

  it('startTime·approvedAt 둘 다 비어 있으면 빈 문자열을 반환한다', () => {
    expect(resolveVoucherDateKey('', '')).toBe('');
  });

  it('startTime 이 유효하면 approvedAt 이 있어도 startTime 을 우선한다', () => {
    expect(resolveVoucherDateKey('2026-06-15', '2026-01-01')).toBe('2026-06-15');
  });
});
