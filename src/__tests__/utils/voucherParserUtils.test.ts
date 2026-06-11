/**
 * 바우처 엑셀 파서 유틸 테스트.
 *
 * 이 함수들은 바우처 결제 업로드의 월 버킷팅(yearMonth)과 활동 기록지 대조의
 * 기준 날짜(서비스일자)를 결정한다 — 틀리면 정산 검수 전체가 어긋난다.
 * (2026-06 "시작시간 매칭" 사건의 진원지 — resolveVoucherServiceDate 계약을 고정한다)
 */
import { describe, it, expect } from 'vitest';
import {
  parseAmount,
  parseUsedHours,
  parseDateString,
  resolveVoucherServiceDate,
  detectYearMonth,
  getRowYearMonth,
  type VoucherRow,
} from '../../utils/voucherParserUtils';

describe('parseAmount', () => {
  it('숫자는 그대로 반환한다', () => {
    expect(parseAmount(12000)).toBe(12000);
  });

  it('통화 문자열에서 숫자만 추출한다', () => {
    expect(parseAmount('12,000원')).toBe(12000);
    expect(parseAmount('₩5,500')).toBe(5500);
  });

  it('음수(취소 금액)를 보존한다', () => {
    expect(parseAmount('-3,000')).toBe(-3000);
  });

  it('빈 값·해석 불가 값은 0', () => {
    expect(parseAmount('')).toBe(0);
    expect(parseAmount(undefined)).toBe(0);
    expect(parseAmount('금액없음')).toBe(0);
  });
});

describe('parseUsedHours (HMM 표기 → 시간)', () => {
  it('430 → 4시간 30분 = 4.5', () => {
    expect(parseUsedHours(430)).toBe(4.5);
  });

  it('600 → 6시간', () => {
    expect(parseUsedHours(600)).toBe(6);
  });

  it('30 → 30분 = 0.5', () => {
    expect(parseUsedHours(30)).toBe(0.5);
  });

  it('0·빈 값·NaN → 0', () => {
    expect(parseUsedHours(0)).toBe(0);
    expect(parseUsedHours('')).toBe(0);
    expect(parseUsedHours('시간')).toBe(0);
  });
});

describe('parseDateString', () => {
  it('엑셀 시리얼 숫자를 yyyy-MM-dd 로 변환한다', () => {
    // 2026-01-01 = 시리얼 46023 (1899-12-30 기준)
    expect(parseDateString(46023)).toBe('2026-01-01');
  });

  it('점 구분 날짜를 하이픈으로 정규화한다', () => {
    expect(parseDateString('2026.01.05')).toBe('2026-01-05');
  });

  it('빈 값은 빈 문자열', () => {
    expect(parseDateString('')).toBe('');
    expect(parseDateString(null)).toBe('');
  });
});

describe('resolveVoucherServiceDate (대조 기준 서비스일자)', () => {
  it('연도 포함 전체 날짜는 그대로 쓴다', () => {
    expect(resolveVoucherServiceDate('2026-01-08 09:30', '2026-02-01')).toBe('2026-01-08');
    expect(resolveVoucherServiceDate('2026/1/8', '')).toBe('2026-01-08');
  });

  it('엑셀 시리얼 숫자(시간 소수 포함)를 날짜로 해석한다', () => {
    // 46062.40347... = 2026-02-09 09:41경 (실데이터에서 관찰된 형식)
    expect(resolveVoucherServiceDate('46062.40347222222', '2026-02-09')).toBe('2026-02-09');
  });

  it('연도 없는 MM-DD 는 승인일시의 연도를 빌린다 (소급결제 핵심 경로)', () => {
    expect(resolveVoucherServiceDate('01-08 09:30', '2026-01-08 17:38:37')).toBe('2026-01-08');
    // 서비스 1월, 승인 2월(소급) — 같은 해
    expect(resolveVoucherServiceDate('01-28 10:00', '2026-02-03 11:00:00')).toBe('2026-01-28');
  });

  it('연말·연초 경계를 보정한다', () => {
    // 서비스 12월, 승인 다음 해 1월 → 서비스는 전년도
    expect(resolveVoucherServiceDate('12-31 23:00', '2027-01-02 10:00:00')).toBe('2026-12-31');
    // 승인 12월, 서비스 다음 해 1월(선승인 가정) → 서비스는 다음 해
    expect(resolveVoucherServiceDate('01-02 09:00', '2026-12-30 10:00:00')).toBe('2027-01-02');
  });

  it('시간만 있으면(HH:mm) 승인일시 날짜로 폴백한다', () => {
    expect(resolveVoucherServiceDate('09:30', '2026-01-08 17:38:37')).toBe('2026-01-08');
  });

  it('둘 다 해석 불가면 빈 문자열', () => {
    expect(resolveVoucherServiceDate('', '')).toBe('');
    expect(resolveVoucherServiceDate(undefined, undefined)).toBe('');
  });
});

const row = (startTime: string, approvedAt: string): VoucherRow => ({
  seq: 1,
  approvedAt,
  serviceType: '주간활동',
  beneficiaryName: '홍길동',
  amount: 0,
  usedHours: 0,
  startTime,
});

describe('getRowYearMonth (월 버킷팅)', () => {
  it('서비스일자(시작시간) 기준 월을 쓴다 — 승인 월이 달라도', () => {
    expect(getRowYearMonth(row('01-28 10:00', '2026-02-03 11:00:00'), '2026-02')).toBe('2026-01');
  });

  it('해석 불가면 fallback 을 쓴다', () => {
    expect(getRowYearMonth(row('', ''), '2026-05')).toBe('2026-05');
  });
});

describe('detectYearMonth', () => {
  it('첫 유효 행의 서비스 월을 감지한다', () => {
    expect(detectYearMonth([
      row('', ''), // 해석 불가 행은 건너뜀
      row('01-08 09:30', '2026-01-08 17:38:37'),
    ])).toBe('2026-01');
  });

  it('유효 행이 없으면 yyyy-MM 형식의 폴백(당월)을 반환한다', () => {
    expect(detectYearMonth([row('', '')])).toMatch(/^\d{4}-\d{2}$/);
  });
});
