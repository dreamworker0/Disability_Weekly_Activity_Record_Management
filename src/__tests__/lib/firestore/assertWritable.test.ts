import { describe, it, expect } from 'vitest';
import { assertRequiredFields, MissingRequiredFieldError } from '../../../lib/firestore/assertWritable';
import { ActivityRecordFormDataSchema } from '../../../schemas/activityRecord';

describe('assertRequiredFields', () => {
  it('식별 필드가 채워져 있으면 그대로 통과시킨다', () => {
    const parsed = { beneficiaryId: 'b1', date: '2026-08-22' };
    expect(assertRequiredFields('활동기록', parsed, ['beneficiaryId', 'date'])).toBe(parsed);
  });

  it('빈 문자열을 누락으로 본다', () => {
    expect(() => assertRequiredFields('활동기록', { beneficiaryId: '', date: '2026-08-22' }, ['beneficiaryId']))
      .toThrow(MissingRequiredFieldError);
  });

  it('공백만 있는 값도 누락으로 본다', () => {
    expect(() => assertRequiredFields('이용자', { name: '   ' }, ['name']))
      .toThrow(MissingRequiredFieldError);
  });

  it('null·undefined 를 누락으로 본다', () => {
    expect(() => assertRequiredFields('활동계획', { date: null }, ['date'])).toThrow(MissingRequiredFieldError);
    expect(() => assertRequiredFields('활동계획', { date: undefined }, ['date'])).toThrow(MissingRequiredFieldError);
  });

  it('0 과 false 는 정상 값으로 통과시킨다', () => {
    expect(() => assertRequiredFields('x', { n: 0, b: false }, ['n', 'b'])).not.toThrow();
  });

  it('누락 필드를 모두 모아 메시지에 담고, 값은 담지 않는다', () => {
    let err: unknown;
    try {
      assertRequiredFields('활동기록', { beneficiaryId: '', date: '', memo: '홍길동' }, ['beneficiaryId', 'date']);
    } catch (e) { err = e; }
    const e = err as MissingRequiredFieldError;
    expect(e.fields).toEqual(['beneficiaryId', 'date']);
    expect(e.message).toContain('beneficiaryId, date');
    // 개인정보가 섞여 들어가면 그대로 Sentry 로 나간다 — 필드 이름만 담는다.
    expect(e.message).not.toContain('홍길동');
  });

  it('Sentry 보고 대상이다 (ExpectedUserError 로 분류하지 않는다)', () => {
    // 업무 규칙이 막은 정상 경로가 아니라 화면·훅의 결함이므로 추이가 보여야 한다.
    const e = new MissingRequiredFieldError('활동기록', ['date']);
    expect((e as unknown as { isExpectedUserError?: boolean }).isExpectedUserError).toBeUndefined();
    expect(e.name).toBe('MissingRequiredFieldError');
  });
});

describe('스키마 .catch() 폴백과 조합했을 때', () => {
  it('parse 는 잘못된 식별 필드를 빈 문자열로 통과시키지만, 가드가 그것을 잡는다', () => {
    // 이 조합이 가드를 만든 이유다 — parse 단독으로는 던지지 않는다.
    const parsed = ActivityRecordFormDataSchema.parse({ beneficiaryId: undefined, date: 12345 });
    expect(parsed.beneficiaryId).toBe('');
    expect(parsed.date).toBe('');

    expect(() => assertRequiredFields('활동기록', parsed, ['beneficiaryId', 'date']))
      .toThrow(/저장에 필요한 정보가 비어 있어/);
  });

  it('정상 입력은 가드를 그대로 통과한다', () => {
    const parsed = ActivityRecordFormDataSchema.parse({
      beneficiaryId: 'b1', beneficiaryName: '테스터', date: '2026-08-22',
      programCategory: '신체활동', supportContent: '지원',
    });
    expect(() => assertRequiredFields('활동기록', parsed, ['beneficiaryId', 'date'])).not.toThrow();
  });
});
