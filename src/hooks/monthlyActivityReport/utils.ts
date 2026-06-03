import { differenceInMinutes, parse } from 'date-fns';

export const DEFAULT_TEMPLATE = [
  { name: '오전송영', startTime: '09:00', endTime: '09:30' },
  { name: '오전', startTime: '09:30', endTime: '12:00' },
  { name: '점심', startTime: '12:00', endTime: '13:00' },
  { name: '오후1', startTime: '13:00', endTime: '15:00' },
  { name: '오후2', startTime: '15:00', endTime: '17:30' },
  { name: '오후송영', startTime: '17:30', endTime: '18:00' }
];

export const calculateDurationHours = (start: string, end: string) => {
  if (!start || !end) return 0;
  try {
    const s = parse(start, 'HH:mm', new Date());
    const e = parse(end, 'HH:mm', new Date());
    const diff = differenceInMinutes(e, s);
    return diff > 0 ? diff / 60 : 0;
  } catch {
    return 0;
  }
};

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

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const fromMinutes = (mins: number): string => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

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
