/**
 * scrubPii — Discord(미국)·Sentry(미국)로 나가는 자유 형식 페이로드의 개인정보 제거 테스트.
 *
 * 두 방향을 모두 고정한다:
 *  1) 원문이 결과에 남지 않는다 (누락되면 국외 이전이 발생한다)
 *  2) 개인정보가 아닌 값은 지워지지 않는다 (과도하게 지우면 장애 알림이 무용지물이 된다)
 */
import { scrubPiiObject, scrubPiiString } from '../utils/scrubPii';

describe('scrubPiiString (값 패턴)', () => {
  it('문장에 박힌 휴대폰 번호를 지운다', () => {
    const out = scrubPiiString('알림톡 실패: 010-1234-5678 수신 거부');
    expect(out).not.toContain('1234');
    expect(out).not.toContain('5678');
    expect(out).toContain('[전화번호 감춤]');
  });

  it('하이픈 없는 번호도 지운다', () => {
    expect(scrubPiiString('to=01012345678')).not.toContain('01012345678');
  });

  it('지역번호 형태도 지운다', () => {
    expect(scrubPiiString('02-123-4567 로 연락')).toContain('[전화번호 감춤]');
  });

  it('이메일을 지운다', () => {
    const out = scrubPiiString('user hong.gil@example.com not found');
    expect(out).not.toContain('hong.gil');
    expect(out).toContain('[이메일 감춤]');
  });

  it('주민등록번호를 지운다', () => {
    const out = scrubPiiString('901010-1234567');
    expect(out).toBe('[주민번호 감춤]');
  });

  it('이미 마스킹된 값은 다시 건드리지 않는다 (멱등)', () => {
    expect(scrubPiiString('010****78')).toBe('010****78');
    expect(scrubPiiString(scrubPiiString('010-1234-5678'))).toBe('[전화번호 감춤]');
  });

  it('스택 트레이스의 파일·줄 정보를 망가뜨리지 않는다', () => {
    const stack = 'at handler (/workspace/lib/api/foo.js:1234:5678)';
    expect(scrubPiiString(stack)).toBe(stack);
  });

  it('빈 문자열을 그대로 반환한다', () => {
    expect(scrubPiiString('')).toBe('');
  });
});

describe('scrubPiiObject (키 이름 기준)', () => {
  // 프론트(src/lib/scrubPii.ts)에는 있었는데 백엔드에서 빠져 Sentry·Discord 로 그대로 나갔다
  it('성별은 키 이름으로 가린다 (gender·성별)', () => {
    const out = scrubPiiObject({ gender: '여', 성별: '남' });
    expect(out.gender).toBe('[감춤]');
    expect(out['성별']).toBe('[감춤]');
  });

  it('이름은 값 패턴이 없으므로 키 이름으로 가린다', () => {
    const out = scrubPiiObject({ name: '홍길동', applicantName: '김철수' });
    expect(out.name).toBe('[감춤]');
    expect(out.applicantName).toBe('[감춤]');
  });

  it('전화·이메일은 형태를 남겨 장애 대응 단서를 유지한다', () => {
    const out = scrubPiiObject({ applicantPhone: '010-1234-5678', adminEmail: 'hongildong@example.com' });
    expect(out.applicantPhone).toBe('010****78');
    expect(out.adminEmail).toBe('ho***@example.com');
  });

  it('자격증명 키도 가린다', () => {
    const out = scrubPiiObject({ apiKey: 'sk-live-abc', authorization: 'Bearer xyz', password: 'pw' });
    expect(out.apiKey).toBe('[감춤]');
    expect(out.authorization).toBe('[감춤]');
    expect(out.password).toBe('[감춤]');
  });

  // 이 그룹이 깨지면 장애 알림에서 "어느 기관/어느 함수" 인지 알 수 없게 된다
  it('기관명·함수명 등 개인정보가 아닌 키는 그대로 둔다', () => {
    const out = scrubPiiObject({
      centerName: '햇살주간활동센터',
      orgName: '햇살센터',
      functionName: 'notifyNewApplication',
      templateName: '승인안내',
      orgId: 'org-123',
      alimtalkErrorCode: 'E-402',
    });
    expect(out.centerName).toBe('햇살주간활동센터');
    expect(out.orgName).toBe('햇살센터');
    expect(out.functionName).toBe('notifyNewApplication');
    expect(out.templateName).toBe('승인안내');
    expect(out.orgId).toBe('org-123');
    expect(out.alimtalkErrorCode).toBe('E-402');
  });

  it('개인정보가 아닌 키의 값에 번호가 박혀 있으면 값 패턴으로 잡는다', () => {
    const out = scrubPiiObject({ alimtalkErrorMessage: '수신번호 010-1234-5678 오류' });
    expect(out.alimtalkErrorMessage).not.toContain('1234');
  });

  it('중첩 객체와 배열 안쪽까지 내려간다', () => {
    const out = scrubPiiObject({
      payload: { applicant: { name: '홍길동', phone: '010-1234-5678' } },
      contacts: ['010-1234-5678', 'a.b@example.com'],
    });
    const payload = out.payload as Record<string, Record<string, unknown>>;
    expect(payload.applicant.name).toBe('[감춤]');
    expect(payload.applicant.phone).toBe('010****78');
    expect(JSON.stringify(out.contacts)).not.toContain('1234');
    expect(JSON.stringify(out.contacts)).not.toContain('a.b@');
  });

  it('입력 객체를 변형하지 않는다 (Cloud Logging 원본이 살아 있어야 한다)', () => {
    const input = { name: '홍길동', nested: { phone: '010-1234-5678' } };
    scrubPiiObject(input);
    expect(input.name).toBe('홍길동');
    expect(input.nested.phone).toBe('010-1234-5678');
  });

  it('순환 참조에서 무한 재귀하지 않는다', () => {
    const cyclic: Record<string, unknown> = { orgId: 'org-1' };
    cyclic.self = cyclic;
    expect(() => scrubPiiObject(cyclic)).not.toThrow();
    expect(JSON.stringify(scrubPiiObject(cyclic))).toContain('순환 참조');
  });

  it('Error 값은 message·stack 을 걸러 평문 객체로 바꾼다', () => {
    const err = new Error('user hong@example.com not found');
    const out = scrubPiiObject({ cause: err }) as Record<string, Record<string, unknown>>;
    expect(out.cause.message).toContain('[이메일 감춤]');
    expect(out.cause.message).not.toContain('hong@example.com');
  });

  it('과도하게 깊은 객체는 표식으로 끊는다', () => {
    let deep: Record<string, unknown> = { orgId: 'end' };
    for (let i = 0; i < 12; i++) deep = { level: deep };
    expect(JSON.stringify(scrubPiiObject(deep))).toContain('깊이 초과');
  });

  it('null·숫자·불리언은 그대로 통과한다', () => {
    const out = scrubPiiObject({ a: null, b: 42, c: true });
    expect(out.a).toBeNull();
    expect(out.b).toBe(42);
    expect(out.c).toBe(true);
  });
});
