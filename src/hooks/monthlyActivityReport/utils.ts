import { durationMinutes, parseHHmm, formatHHmm } from '../../lib/hhmm';

export const DEFAULT_TEMPLATE = [
  { name: '오전송영', startTime: '09:00', endTime: '09:30' },
  { name: '오전', startTime: '09:30', endTime: '12:00' },
  { name: '점심', startTime: '12:00', endTime: '13:00' },
  { name: '오후1', startTime: '13:00', endTime: '15:00' },
  { name: '오후2', startTime: '15:00', endTime: '17:30' },
  { name: '오후송영', startTime: '17:30', endTime: '18:00' }
];

/**
 * "HH:mm" 두 개 사이의 **시간**(소수). 역순이거나 형식이 어긋나면 0.
 *
 * 자정을 넘기는 구간은 0 이다 — 주간활동 서비스는 자정을 넘지 않으므로 역순 입력은
 * 사실상 오타이고, 0 이 그 사실을 총계에서 숨기지 않는다. 서버 대시보드
 * (`computeDuration`)는 같은 입력에 1440분을 더한다는 점에 유의 (`src/lib/hhmm.ts` 참고).
 */
export const calculateDurationHours = (start: string, end: string) =>
  durationMinutes(start, end, { wrapPastMidnight: false }) / 60;

/**
 * 출력용 텍스트 줄("HH:MM~HH:MM 프로그램")에서 시간이 인접·중복하고 프로그램명이 같은
 * 항목을 한 구간으로 병합한다. 예) 계획틀 슬롯별로 쪼개진 동일 프로그램 6줄
 * (09:00~09:30 시무식 … 17:30~18:00 시무식) → 09:00~18:00 시무식 한 줄.
 * 중간에 시간 공백이 있으면 잇지 않는다(잘못된 병합 방지). 표시 전용 — 시간 합계엔 영향 없음.
 * 시간 형식이 'HH:MM~HH:MM '(11자 + 공백)으로 고정이라 slice 파싱이 안전하다
 * (프로그램명에 '~'/공백이 있어도 무관).
 */
export function mergeContiguousByProgram(lines: string[]): string[] {
  const parsed = lines
    .map(l => ({ start: l.slice(0, 5), end: l.slice(6, 11), program: l.slice(12) }))
    .filter(p => p.start && p.end)
    .sort((a, b) => a.start.localeCompare(b.start));
  const out: { start: string; end: string; program: string }[] = [];
  for (const e of parsed) {
    const last = out[out.length - 1];
    // 같은 프로그램이고 인접(끝=시작)하거나 겹치면(시작<=직전끝) 구간 확장 — 공백이 있으면 새 줄
    if (last && last.program === e.program && e.start <= last.end) {
      if (e.end > last.end) last.end = e.end;
    } else {
      out.push({ ...e });
    }
  }
  return out.map(p => `${p.start}~${p.end} ${p.program}`);
}

export type FundSource = '국' | '시';
export type SlotCategory = '내부' | '외부' | '협력' | '송영';

export interface FlatSlot {
  date: string;        // 'yyyy-MM-dd'
  dayStr: string;
  dayOfWeek: string;
  provider: string;
  startTime: string;   // 'HH:mm'
  endTime: string;     // 'HH:mm'
  category: SlotCategory;
  program: string;
  hours: number;
}

export interface CitySplitSlot {
  date: string;
  fund: FundSource;
  category: SlotCategory;
  startTime: string;
  endTime: string;
  program: string;
  hours: number;
}

// 자정 기준 분 ↔ "HH:mm". 파싱 실패는 0(자정)으로 떨어뜨린다 — 통합 전 지역 구현
// (`split(':').map(Number)`)이 NaN 을 그대로 흘려보내던 것보다 좁다.
const toMinutes = (hhmm: string): number => parseHHmm(hhmm) ?? 0;
const fromMinutes = formatHHmm;

/**
 * 시간순으로 정렬한 슬롯들을 누적하면서 국비 한도(nationalCap)까지는 '국',
 * 초과분은 '시'으로 표시한다. 경계를 가로지르는 슬롯은 두 조각으로 분할.
 */
export function assignFundSources(
  flat: FlatSlot[],
  nationalCap: number,
): Map<string, CitySplitSlot[]> {
  const sorted = [...flat].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.startTime.localeCompare(b.startTime);
  });

  const result = new Map<string, CitySplitSlot[]>();
  const push = (slot: CitySplitSlot) => {
    if (!result.has(slot.date)) result.set(slot.date, []);
    result.get(slot.date)!.push(slot);
  };

  let accumulated = 0;
  for (const s of sorted) {
    if (s.hours <= 0) continue;
    const remaining = nationalCap - accumulated;
    if (remaining >= s.hours) {
      push({
        date: s.date,
        fund: '국',
        category: s.category,
        startTime: s.startTime,
        endTime: s.endTime,
        program: s.program,
        hours: s.hours,
      });
      accumulated += s.hours;
    } else if (remaining <= 0) {
      push({
        date: s.date,
        fund: '시',
        category: s.category,
        startTime: s.startTime,
        endTime: s.endTime,
        program: s.program,
        hours: s.hours,
      });
      accumulated += s.hours;
    } else {
      const startMin = toMinutes(s.startTime);
      const splitMin = startMin + Math.round(remaining * 60);
      const splitTime = fromMinutes(splitMin);
      push({
        date: s.date,
        fund: '국',
        category: s.category,
        startTime: s.startTime,
        endTime: splitTime,
        program: s.program,
        hours: remaining,
      });
      push({
        date: s.date,
        fund: '시',
        category: s.category,
        startTime: splitTime,
        endTime: s.endTime,
        program: s.program,
        hours: s.hours - remaining,
      });
      accumulated += s.hours;
    }
  }
  return result;
}
