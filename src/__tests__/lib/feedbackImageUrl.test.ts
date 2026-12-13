/**
 * 건의 첨부 사진 주소 검사 (보안 점검 13번) — 외부 주소를 운영자 화면에 띄우지 않는다.
 */
import { describe, it, expect } from 'vitest';
import { isOwnFeedbackImageUrl } from '../../lib/feedbackImageUrl';

const BUCKET = 'demo-app.firebasestorage.app';
const url = (bucket: string, path: string) =>
    `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=t`;

describe('isOwnFeedbackImageUrl', () => {
    it('우리 버킷의 작성자 본인 폴더 사진은 통과한다', () => {
        expect(isOwnFeedbackImageUrl(url(BUCKET, 'feedbacks/u1/1734000000000_0.jpg'), 'u1', BUCKET)).toBe(true);
        expect(isOwnFeedbackImageUrl(url('demo-app.appspot.com', 'feedbacks/u1/a.jpg'), 'u1', BUCKET)).toBe(true);
    });

    it('외부 주소는 막는다', () => {
        expect(isOwnFeedbackImageUrl('https://evil.example/pixel.png', 'u1', BUCKET)).toBe(false);
        expect(isOwnFeedbackImageUrl('http://firebasestorage.googleapis.com/v0/b/x/o/y', 'u1', BUCKET)).toBe(false);
    });

    it('다른 프로젝트 버킷은 막는다 (버킷 주인이 접속 기록을 볼 수 있다)', () => {
        expect(isOwnFeedbackImageUrl(url('attacker.appspot.com', 'feedbacks/u1/a.jpg'), 'u1', BUCKET)).toBe(false);
    });

    it('남의 폴더·경로 탈출은 막는다', () => {
        expect(isOwnFeedbackImageUrl(url(BUCKET, 'feedbacks/u2/a.jpg'), 'u1', BUCKET)).toBe(false);
        expect(isOwnFeedbackImageUrl(url(BUCKET, 'feedbacks/u1/../u2/a.jpg'), 'u1', BUCKET)).toBe(false);
        expect(isOwnFeedbackImageUrl(url(BUCKET, 'organizations/o1/cert.png'), 'u1', BUCKET)).toBe(false);
    });

    it('주소가 아니거나 작성자가 없으면 막는다', () => {
        expect(isOwnFeedbackImageUrl('not a url', 'u1', BUCKET)).toBe(false);
        expect(isOwnFeedbackImageUrl(url(BUCKET, 'feedbacks/u1/a.jpg'), '', BUCKET)).toBe(false);
        expect(isOwnFeedbackImageUrl(42, 'u1', BUCKET)).toBe(false);
    });
});
