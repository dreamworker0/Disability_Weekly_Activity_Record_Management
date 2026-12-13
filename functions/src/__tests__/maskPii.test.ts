/**
 * maskPii — 국외 웹훅(Discord)·Cloud Logging 으로 나가는 연락처 마스킹 단위 테스트.
 * 마스킹이 조용히 풀리면 개인정보가 국외 제3자에게 평문으로 흘러가므로,
 * "원문이 결과에 남지 않는다"를 회귀 테스트로 고정한다.
 */
import { maskEmail, maskName, maskPhone } from '../utils/maskPii';

describe('maskPhone', () => {
  it('하이픈 있는 휴대폰 번호를 앞 3자리·뒤 2자리만 남긴다', () => {
    expect(maskPhone('010-1234-5678')).toBe('010****78');
  });

  it('하이픈 없는 번호도 동일하게 마스킹한다', () => {
    expect(maskPhone('01012345678')).toBe('010****78');
  });

  it('가운데 자리가 결과에 남지 않는다', () => {
    expect(maskPhone('010-1234-5678')).not.toContain('1234');
    expect(maskPhone('010-1234-5678')).not.toContain('5678');
  });

  it('7자리 미만이면 전부 가린다', () => {
    expect(maskPhone('12345')).toBe('***');
  });

  it('빈 값·undefined 는 "없음" 으로 표기한다', () => {
    expect(maskPhone('')).toBe('없음');
    expect(maskPhone(undefined)).toBe('없음');
    expect(maskPhone(null)).toBe('없음');
  });
});

describe('maskEmail', () => {
  it('로컬파트 앞 2자만 남기고 도메인은 유지한다', () => {
    expect(maskEmail('hongildong@example.com')).toBe('ho***@example.com');
  });

  it('로컬파트 원문이 결과에 남지 않는다', () => {
    expect(maskEmail('hongildong@example.com')).not.toContain('ngildong');
  });

  it('로컬파트가 2자 이하면 전부 가린다', () => {
    expect(maskEmail('ab@example.com')).toBe('***@example.com');
    expect(maskEmail('a@example.com')).toBe('***@example.com');
  });

  it('@ 가 여러 개면 마지막 @ 를 도메인 경계로 본다', () => {
    expect(maskEmail('a.b@c@example.com')).toBe('a.***@example.com');
  });

  it('이메일 형식이 아니면 통째로 가린다', () => {
    expect(maskEmail('이메일 없음')).toBe('***');
    expect(maskEmail('@example.com')).toBe('***');
  });

  it('빈 값·undefined 는 "없음" 으로 표기한다', () => {
    expect(maskEmail('')).toBe('없음');
    expect(maskEmail(undefined)).toBe('없음');
    expect(maskEmail(null)).toBe('없음');
  });
});

describe('maskName', () => {
  it('세 글자 이름은 가운데를 가린다', () => {
    expect(maskName('홍길동')).toBe('홍*동');
  });

  it('네 글자 이름은 가운데 두 글자를 가린다', () => {
    expect(maskName('남궁민수')).toBe('남**수');
  });

  it('두 글자 이름은 뒤 글자를 가린다', () => {
    expect(maskName('이산')).toBe('이*');
  });

  it('한 글자·빈 값도 원문을 남기지 않는다', () => {
    expect(maskName('김')).toBe('*');
    expect(maskName('')).toBe('없음');
    expect(maskName(undefined)).toBe('없음');
  });
});
