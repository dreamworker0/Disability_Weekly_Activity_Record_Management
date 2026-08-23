import { describe, expect, it } from 'vitest';
import { formatInviteCodeIssuedAt } from '../../lib/inviteCodeAge';

/**
 * 초대코드 발급일 표시.
 *
 * 이 문구의 목적은 관리자가 "이 코드는 언제 나간 것인가"를 보고 스스로 재발급을 판단하게
 * 하는 것이다(초대코드에는 만료 정책이 없다). 그래서 두 가지를 고정한다:
 *  - 값이 없으면(2026-08-23 이전 발급) 조용히 '미기록' — 오래된 기관에 겁주지 않는다
 *  - 시계 차이로 미래 시각이 와도 '-1일 전' 같은 문구가 나오지 않는다
 */
const NOW = new Date('2026-08-23T12:00:00+09:00');

describe('formatInviteCodeIssuedAt', () => {
    it('값이 없으면 미기록으로 표시한다', () => {
        expect(formatInviteCodeIssuedAt(undefined, NOW)).toBe('발급일 미기록');
        expect(formatInviteCodeIssuedAt(null, NOW)).toBe('발급일 미기록');
    });

    it('깨진 Date 도 미기록으로 떨어뜨린다 (렌더가 죽지 않는다)', () => {
        expect(formatInviteCodeIssuedAt(new Date('nope'), NOW)).toBe('발급일 미기록');
    });

    it('같은 날 발급은 오늘', () => {
        expect(formatInviteCodeIssuedAt(new Date('2026-08-23T09:00:00+09:00'), NOW))
            .toBe('발급 2026.08.23 · 오늘');
    });

    it('하루 전은 어제', () => {
        expect(formatInviteCodeIssuedAt(new Date('2026-08-22T09:00:00+09:00'), NOW))
            .toBe('발급 2026.08.22 · 어제');
    });

    it('한 달 미만은 일 단위', () => {
        expect(formatInviteCodeIssuedAt(new Date('2026-08-03T12:00:00+09:00'), NOW))
            .toBe('발급 2026.08.03 · 20일 전');
    });

    it('한 달 이상은 개월 단위', () => {
        expect(formatInviteCodeIssuedAt(new Date('2026-05-23T12:00:00+09:00'), NOW))
            .toBe('발급 2026.05.23 · 3개월 전');
    });

    it('1년 이상은 연 단위', () => {
        expect(formatInviteCodeIssuedAt(new Date('2024-08-23T12:00:00+09:00'), NOW))
            .toBe('발급 2024.08.23 · 2년 전');
    });

    it('미래 시각(시계 차이)은 오늘로 처리한다', () => {
        expect(formatInviteCodeIssuedAt(new Date('2026-08-25T12:00:00+09:00'), NOW))
            .toBe('발급 2026.08.25 · 오늘');
    });

    it('월·일을 두 자리로 채운다', () => {
        expect(formatInviteCodeIssuedAt(new Date('2026-01-05T12:00:00+09:00'), NOW))
            .toContain('발급 2026.01.05');
    });
});
