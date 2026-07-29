import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { toast } from '../../lib/notify';
import { useToastStore } from '../../store/useToastStore';

// lib/notify 는 <Toaster/> 없는 react-hot-toast(무음 no-op)를 대체하는 진입점이다.
// React 트리 밖에서도 실제 토스트 큐에 들어가야 하고, key 를 주면 쌓이지 않고 교체돼야 한다.

const messages = () => useToastStore.getState().toasts.map(t => t.message);

beforeEach(() => {
    useToastStore.setState({ toasts: [] });
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('notify — React 트리 밖 토스트', () => {
    it('타입별로 공용 토스트 큐에 넣는다', () => {
        toast.success('저장됨');
        toast.error('실패');
        toast.info('안내');
        toast.warning('주의');

        expect(useToastStore.getState().toasts.map(t => [t.message, t.type])).toEqual([
            ['저장됨', 'success'],
            ['실패', 'error'],
            ['안내', 'info'],
            ['주의', 'warning'],
        ]);
    });

    it('duration 이 지나면 사라진다', () => {
        toast.success('잠깐', { duration: 1000 });
        expect(messages()).toEqual(['잠깐']);

        vi.advanceTimersByTime(1000);
        expect(messages()).toEqual([]);
    });
});

describe('useToastStore — key 로 교체', () => {
    it('같은 key 는 쌓이지 않고 최신 메시지로 교체된다', () => {
        // 자동 저장처럼 반복 발생하는 알림 (react-hot-toast 의 { id } 대체)
        toast.success('저장되었습니다.', { key: 'auto-save' });
        toast.success('저장되었습니다.', { key: 'auto-save' });
        toast.success('새 항목으로 저장되었습니다.', { key: 'auto-save' });

        expect(messages()).toEqual(['새 항목으로 저장되었습니다.']);
    });

    it('key 가 다르면 각각 남는다', () => {
        toast.success('기록 저장', { key: 'auto-save' });
        toast.success('대체인력 설정', { key: 'auto-save-staff' });

        expect(messages()).toEqual(['기록 저장', '대체인력 설정']);
    });

    it('key 가 없으면 이전처럼 쌓인다', () => {
        toast.error('오류 1');
        toast.error('오류 2');

        expect(messages()).toEqual(['오류 1', '오류 2']);
    });

    it('교체된 이전 토스트의 타이머가 새 토스트를 지우지 않는다', () => {
        toast.success('첫 번째', { key: 'k', duration: 1000 });
        vi.advanceTimersByTime(600);
        toast.success('두 번째', { key: 'k', duration: 1000 });

        // 첫 번째의 타이머가 만료되는 시점 — 두 번째는 살아 있어야 한다
        vi.advanceTimersByTime(500);
        expect(messages()).toEqual(['두 번째']);

        vi.advanceTimersByTime(500);
        expect(messages()).toEqual([]);
    });
});
