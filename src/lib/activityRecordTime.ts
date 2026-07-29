/**
 * 활동기록의 "실효 활동 시간" 해석 공통 헬퍼.
 *
 * 현재 시스템은 "하루 = 계획틀의 명명 슬롯, 슬롯당 기록 1건"을 전제로 하지만,
 * 시간 기반 전환(다중/임의 시간 기록) 과정에서 한 기록의 시작/종료 시간을
 * 일관된 우선순위로 해석할 단일 진입점이 필요하다.
 *
 * 우선순위: 기록 자체의 startTime/endTime → 계획틀 슬롯(이름 매칭) 시간 → 기본 템플릿 폴백.
 * (기존 monthlyReportCalculations / useActivityRecordModal 의 폴백 규칙과 동일)
 */
import { calculateDurationHours, DEFAULT_TEMPLATE } from '../hooks/monthlyActivityReport/utils';
import type { ActivityRecord } from '../types/activityRecord';

export type SlotTimes = { name: string; startTime: string; endTime: string };

/** 'HH:mm' 형태의 유효 시간인지 */
export const isValidTime = (t?: string | null): t is string =>
  !!t && t.includes(':') && t.trim().length > 2;

/**
 * 저장해도 되는 '완전한' 시간 입력인지 — 엄격한 'HH:MM' (00:00~23:59) 만 통과.
 *
 * 네이티브 `<input type="time">` 은 시(hour)만 입력된 중간 상태에서 value 가 ''(빈 문자열)이 된다.
 * 이 값을 그대로 저장하면 기존 시간이 빈 값으로 덮어써지므로, 시간 필드를 쓰기 전에 이 가드를 통과시킨다.
 * (표시용 폴백 판정에는 기존 isValidTime 을 계속 사용한다 — 저장 가드와 표시 규칙은 별개다.)
 */
export const isCompleteTime = (t?: string | null): t is string =>
  typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/**
 * 사람이 키보드로 친 시간 문자열을 'HH:MM'(24시간) 으로 해석한다. 해석 불가면 null.
 *
 * 활동기록 시간 수정에서 드롭다운/피커 없이 숫자만으로 입력할 수 있게 하는 용도.
 * 지원 형태: '1150' · '950' · '9' · '11:5' · '13시20분' · '오후 1:30' · '9:05'
 * (자릿수 2 이하는 '시'로 본다 — '11' → 11:00)
 */
export function parseTimeInput(raw?: string | null): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;

  const isPm = /오후|pm/i.test(s);
  const isAm = /오전|am/i.test(s);

  let hour: number;
  let minute: number;
  const parts = s.split(':');
  if (parts.length === 2) {
    const hd = parts[0].replace(/\D/g, '');
    const md = parts[1].replace(/\D/g, '');
    if (!hd || !md || hd.length > 2 || md.length > 2) return null;
    hour = Number(hd);
    minute = Number(md);
  } else if (parts.length === 1) {
    const digits = s.replace(/\D/g, '');
    if (!digits || digits.length > 4) return null;
    if (digits.length <= 2) {
      hour = Number(digits);
      minute = 0;
    } else {
      hour = Number(digits.slice(0, digits.length - 2));
      minute = Number(digits.slice(-2));
    }
  } else {
    return null;
  }

  // 오전/오후를 함께 쓴 경우에만 12시간제로 보정한다
  if (isPm && hour >= 1 && hour <= 11) hour += 12;
  else if (isAm && hour === 12) hour = 0;

  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

type RecordTimeFields = Pick<ActivityRecord, 'timeSlot' | 'startTime' | 'endTime'>;

/**
 * 기록의 실효 시작/종료 시간을 해석한다.
 * @param record  timeSlot/startTime/endTime 을 가진 기록
 * @param slots   해당 이용자·날짜에 적용되는 계획틀 슬롯 목록(이름→시간 폴백용)
 */
export function getRecordTimeRange(record: RecordTimeFields, slots: SlotTimes[] = []): { start: string; end: string } {
  const slot = slots.find(s => s.name === record.timeSlot);
  const fallback = DEFAULT_TEMPLATE.find(s => s.name === record.timeSlot);
  const start = isValidTime(record.startTime)
    ? record.startTime
    : (slot?.startTime || fallback?.startTime || '');
  const end = isValidTime(record.endTime)
    ? record.endTime
    : (slot?.endTime || fallback?.endTime || '');
  return { start, end };
}

/** 기록의 실효 활동 시간(시간 단위). 시작/종료가 없거나 역순이면 0. */
export function getRecordDurationHours(record: RecordTimeFields, slots: SlotTimes[] = []): number {
  const { start, end } = getRecordTimeRange(record, slots);
  return calculateDurationHours(start, end);
}
