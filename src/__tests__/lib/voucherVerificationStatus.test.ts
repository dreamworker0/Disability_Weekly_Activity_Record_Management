import { describe, it, expect } from 'vitest';
import { classifyVerificationStatus, VERIFICATION_TOLERANCE_HOURS } from '../../lib/voucherVerificationStatus';

describe('classifyVerificationStatus', () => {
  it('결제만 있고 기록이 없으면 MISSING_RECORD', () => {
    expect(classifyVerificationStatus(10, 0)).toBe('MISSING_RECORD');
  });

  it('기록만 있고 결제가 없으면 MISSING_VOUCHER', () => {
    expect(classifyVerificationStatus(0, 8)).toBe('MISSING_VOUCHER');
  });

  it('시간이 허용 오차 이내면 MATCH', () => {
    expect(classifyVerificationStatus(10, 10)).toBe('MATCH');
    expect(classifyVerificationStatus(10, 10.05)).toBe('MATCH'); // 0.05 < 0.1
  });

  it('시간 차이가 허용 오차 이상이면 MISMATCH', () => {
    expect(classifyVerificationStatus(10, 9)).toBe('MISMATCH');
    expect(classifyVerificationStatus(10, 12.5)).toBe('MISMATCH');
  });

  it('허용 오차를 명확히 넘으면 MISMATCH', () => {
    expect(classifyVerificationStatus(10, 10.15)).toBe('MISMATCH'); // 0.15 > 0.1
  });

  it('둘 다 0이면 MATCH (차이 0)', () => {
    expect(classifyVerificationStatus(0, 0)).toBe('MATCH');
  });

  it('허용 오차 상수는 0.1 시간이다', () => {
    expect(VERIFICATION_TOLERANCE_HOURS).toBe(0.1);
  });
});
