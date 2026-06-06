import { describe, it, expect } from 'vitest';
import { mergeTimeIntervals, formatTimeIntervals, type TimeInterval } from '../../lib/timeIntervalMerge';

describe('mergeTimeIntervals', () => {
  it('빈 배열은 빈 배열을 반환한다', () => {
    expect(mergeTimeIntervals([])).toEqual([]);
  });

  it('단일 구간은 그대로 반환한다', () => {
    expect(mergeTimeIntervals([{ start: '09:00', end: '12:00' }])).toEqual([
      { start: '09:00', end: '12:00' },
    ]);
  });

  it('떨어진 구간은 정렬만 하고 합치지 않는다', () => {
    const input: TimeInterval[] = [
      { start: '14:00', end: '16:00' },
      { start: '09:00', end: '10:00' },
    ];
    expect(mergeTimeIntervals(input)).toEqual([
      { start: '09:00', end: '10:00' },
      { start: '14:00', end: '16:00' },
    ]);
  });

  it('겹치는 구간은 하나로 병합하고 end 를 확장한다', () => {
    const input: TimeInterval[] = [
      { start: '09:00', end: '12:00' },
      { start: '11:00', end: '13:00' },
    ];
    expect(mergeTimeIntervals(input)).toEqual([{ start: '09:00', end: '13:00' }]);
  });

  it('맞닿는(start == 직전 end) 구간도 병합한다', () => {
    const input: TimeInterval[] = [
      { start: '09:00', end: '12:00' },
      { start: '12:00', end: '14:00' },
    ];
    expect(mergeTimeIntervals(input)).toEqual([{ start: '09:00', end: '14:00' }]);
  });

  it('완전히 포함되는 구간은 end 를 확장하지 않는다', () => {
    const input: TimeInterval[] = [
      { start: '09:00', end: '18:00' },
      { start: '10:00', end: '12:00' },
    ];
    expect(mergeTimeIntervals(input)).toEqual([{ start: '09:00', end: '18:00' }]);
  });

  it('여러 구간을 연쇄적으로 병합한다', () => {
    const input: TimeInterval[] = [
      { start: '09:00', end: '10:00' },
      { start: '10:00', end: '11:00' },
      { start: '13:00', end: '15:00' },
      { start: '14:30', end: '16:00' },
    ];
    expect(mergeTimeIntervals(input)).toEqual([
      { start: '09:00', end: '11:00' },
      { start: '13:00', end: '16:00' },
    ]);
  });

  it('입력 배열을 변경하지 않는다(불변)', () => {
    const input: TimeInterval[] = [
      { start: '11:00', end: '13:00' },
      { start: '09:00', end: '12:00' },
    ];
    const snapshot = JSON.parse(JSON.stringify(input));
    mergeTimeIntervals(input);
    expect(input).toEqual(snapshot);
  });
});

describe('formatTimeIntervals', () => {
  it('빈 배열은 빈 문자열을 반환한다', () => {
    expect(formatTimeIntervals([])).toBe('');
  });

  it('단일 구간을 HH:mm~HH:mm 로 표시한다', () => {
    expect(formatTimeIntervals([{ start: '09:00', end: '12:00' }])).toBe('09:00~12:00');
  });

  it('여러 구간을 쉼표로 연결한다', () => {
    expect(
      formatTimeIntervals([
        { start: '09:00', end: '11:00' },
        { start: '13:00', end: '16:00' },
      ]),
    ).toBe('09:00~11:00, 13:00~16:00');
  });
});
