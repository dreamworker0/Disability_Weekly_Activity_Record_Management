/**
 * 기관 신청 휴대폰 번호 규칙 — 승인 초대 코드가 이 번호로 카카오 알림톡으로 간다.
 * 서버(functions/src/api/submitOrgApplication.ts)와 같은 규칙이어야 한다.
 */
import { describe, it, expect } from 'vitest';
import { formatPhoneNumber, isMobilePhone } from '../../hooks/useOrgApplication';

describe('isMobilePhone', () => {
    it.each(['010-1234-5678', '01012345678', '011-123-4567', '016-1234-5678', '019-123-4567', ' 010 1234 5678 '])(
        '%s 는 휴대폰 번호다',
        (v) => expect(isMobilePhone(v)).toBe(true),
    );

    it.each(['', '02-123-4567', '031-1234-5678', '070-1234-5678', '1588-1234', '010-123', '012-1234-5678', '010-1234-56789'])(
        '%s 는 휴대폰 번호가 아니다',
        (v) => expect(isMobilePhone(v)).toBe(false),
    );

    it('화면 자동 포맷을 거친 값도 그대로 판정한다', () => {
        expect(isMobilePhone(formatPhoneNumber('01012345678'))).toBe(true);
        expect(isMobilePhone(formatPhoneNumber('0212345678'))).toBe(false);
    });
});
