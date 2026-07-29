import { describe, it, expect } from 'vitest';
import { getRecordTimeRange, getRecordDurationHours, isValidTime, isCompleteTime, parseTimeInput } from '../../lib/activityRecordTime';
import type { SlotTimes } from '../../lib/activityRecordTime';

const slots: SlotTimes[] = [
  { name: '오전', startTime: '09:30', endTime: '12:00' },
  { name: '오후1', startTime: '13:00', endTime: '15:00' },
];

describe('activityRecordTime', () => {
  describe('isValidTime', () => {
    it('HH:mm 만 유효', () => {
      expect(isValidTime('09:30')).toBe(true);
      expect(isValidTime('')).toBe(false);
      expect(isValidTime(null)).toBe(false);
      expect(isValidTime('9')).toBe(false);
      expect(isValidTime('0930')).toBe(false);
    });
  });

  describe('isCompleteTime — 저장 가드', () => {
    it('엄격한 HH:MM(00:00~23:59) 만 통과', () => {
      expect(isCompleteTime('09:30')).toBe(true);
      expect(isCompleteTime('00:00')).toBe(true);
      expect(isCompleteTime('23:59')).toBe(true);
      // <input type="time"> 이 타이핑 중간에 넘기는 값들
      expect(isCompleteTime('')).toBe(false);
      expect(isCompleteTime(null)).toBe(false);
      expect(isCompleteTime(undefined)).toBe(false);
      expect(isCompleteTime('9')).toBe(false);
      expect(isCompleteTime('9:30')).toBe(false);
      expect(isCompleteTime('24:00')).toBe(false);
      expect(isCompleteTime('11:60')).toBe(false);
      expect(isCompleteTime('09:30:00')).toBe(false);
    });
  });

  describe('parseTimeInput — 키보드 숫자 입력 해석', () => {
    it('숫자만 입력해도 HH:MM 으로 해석한다', () => {
      expect(parseTimeInput('1150')).toBe('11:50');
      expect(parseTimeInput('0950')).toBe('09:50');
      expect(parseTimeInput('950')).toBe('09:50');
      expect(parseTimeInput('9')).toBe('09:00');
      expect(parseTimeInput('11')).toBe('11:00');
      expect(parseTimeInput('0')).toBe('00:00');
    });

    it('콜론·한글 단위·공백이 섞여도 해석한다', () => {
      expect(parseTimeInput('11:50')).toBe('11:50');
      expect(parseTimeInput('9:5')).toBe('09:05');
      expect(parseTimeInput(' 13시20분 ')).toBe('13:20');
      expect(parseTimeInput('13시')).toBe('13:00');
    });

    it('오전/오후를 함께 쓰면 12시간제로 보정한다', () => {
      expect(parseTimeInput('오후 1:30')).toBe('13:30');
      expect(parseTimeInput('오후 130')).toBe('13:30');
      expect(parseTimeInput('오전 9:30')).toBe('09:30');
      expect(parseTimeInput('오후 12:30')).toBe('12:30');
      expect(parseTimeInput('오전 12:30')).toBe('00:30');
      // 이미 24시간제로 쓴 값은 건드리지 않는다
      expect(parseTimeInput('오후 13:30')).toBe('13:30');
    });

    it('해석할 수 없거나 범위를 벗어나면 null', () => {
      expect(parseTimeInput('')).toBeNull();
      expect(parseTimeInput(null)).toBeNull();
      expect(parseTimeInput('abc')).toBeNull();
      expect(parseTimeInput('2500')).toBeNull();
      expect(parseTimeInput('1170')).toBeNull();
      expect(parseTimeInput('12345')).toBeNull();
      expect(parseTimeInput('11:')).toBeNull();
      expect(parseTimeInput(':50')).toBeNull();
      expect(parseTimeInput('1:2:3')).toBeNull();
    });
  });

  describe('getRecordTimeRange', () => {
    it('기록 자체 시간이 있으면 그대로 사용', () => {
      expect(getRecordTimeRange({ timeSlot: '오후1', startTime: '13:10', endTime: '14:50' }, slots))
        .toEqual({ start: '13:10', end: '14:50' });
    });

    it('기록 시간이 없으면 슬롯(이름 매칭) 시간으로 폴백', () => {
      expect(getRecordTimeRange({ timeSlot: '오전', startTime: null, endTime: null }, slots))
        .toEqual({ start: '09:30', end: '12:00' });
    });

    it('슬롯에 없으면 기본 템플릿으로 폴백', () => {
      // '오후2' 는 전달된 slots 에 없지만 DEFAULT_TEMPLATE 에 있음 (15:00~17:30)
      expect(getRecordTimeRange({ timeSlot: '오후2', startTime: null, endTime: null }, slots))
        .toEqual({ start: '15:00', end: '17:30' });
    });

    it('아무 매칭도 없으면 빈 문자열', () => {
      expect(getRecordTimeRange({ timeSlot: '알수없음', startTime: null, endTime: null }, slots))
        .toEqual({ start: '', end: '' });
    });

    it('시작만 유효하면 종료는 슬롯에서 보충', () => {
      expect(getRecordTimeRange({ timeSlot: '오전', startTime: '10:00', endTime: null }, slots))
        .toEqual({ start: '10:00', end: '12:00' });
    });
  });

  describe('getRecordDurationHours', () => {
    it('기록 시간 기준 시간 계산', () => {
      expect(getRecordDurationHours({ timeSlot: '오후1', startTime: '13:00', endTime: '15:00' }, slots)).toBe(2);
    });
    it('폴백 시간 기준 계산', () => {
      expect(getRecordDurationHours({ timeSlot: '오전', startTime: null, endTime: null }, slots)).toBe(2.5);
    });
    it('해석 불가하면 0', () => {
      expect(getRecordDurationHours({ timeSlot: '알수없음', startTime: null, endTime: null }, slots)).toBe(0);
    });
  });
});
