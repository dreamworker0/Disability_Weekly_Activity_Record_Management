import { describe, it, expect } from 'vitest';
import { RELEASE_NOTES } from '../../lib/releaseNotes';
import { LATEST_RELEASE_DATE } from '../../lib/releaseNotesMeta';

/**
 * LATEST_RELEASE_DATE 는 번들 크기 때문에 releaseNotes.ts 에서 떼어낸 사본이다.
 * 어긋나면 '새 소식' 배지가 안 뜨거나(구 날짜) 영원히 떠 있게(미래 날짜) 되므로
 * 손으로 맞춰야 하는 이 값을 CI 가 지킨다.
 */
describe('LATEST_RELEASE_DATE', () => {
    it('RELEASE_NOTES 의 최신 항목 날짜와 일치한다', () => {
        expect(LATEST_RELEASE_DATE).toBe(RELEASE_NOTES[0].date);
    });

    it('RELEASE_NOTES 는 최신순으로 정렬돼 있다', () => {
        const dates = RELEASE_NOTES.map(n => n.date);
        const sorted = [...dates].sort().reverse();
        expect(dates).toEqual(sorted);
    });
});
