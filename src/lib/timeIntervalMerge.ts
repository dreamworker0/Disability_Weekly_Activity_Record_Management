/**
 * 'HH:mm' 시간 구간(interval) 병합 유틸.
 *
 * 활동기록 편집 화면의 "일일 종합 특이사항" 섹션에서, 숨김 슬롯 및
 * 계획 대비 단축 기록으로부터 도출한 "미이용(uncovered) 시간 조각"들을
 * 시간순으로 정렬한 뒤 겹치거나 맞닿는 구간을 하나로 합치는 데 사용한다.
 *
 * 비교는 'HH:mm' 문자열의 사전식(localeCompare) 비교에 의존하며,
 * 이는 제로패딩된 24시간 표기에서 시각 순서와 일치한다.
 */

export type TimeInterval = { start: string; end: string };

/**
 * 시간 구간 목록을 시작 시각 기준으로 정렬한 뒤 겹치거나 맞닿는 구간을 병합한다.
 *
 * - 정렬: start 의 사전식 비교(localeCompare) — 원본 인라인 로직과 동일.
 * - 병합 규칙: 다음 구간의 start 가 직전 병합 구간의 end 이하(`<=`)이면 같은 구간으로 보고,
 *   end 가 더 크면(`>`) 직전 구간의 end 를 확장한다. 그 외에는 새 구간으로 추가한다.
 *
 * 입력 배열은 변경하지 않고(불변) 새 배열을 반환한다.
 */
export function mergeTimeIntervals(intervals: TimeInterval[]): TimeInterval[] {
  // 원본은 입력 배열을 직접 정렬했으나, 부수효과를 피하기 위해 복사 후 정렬한다(결과 동일).
  const sorted = [...intervals].sort((a, b) => a.start.localeCompare(b.start));

  const merged: TimeInterval[] = [];
  sorted.forEach(t => {
    if (merged.length === 0) {
      // 첫 구간은 그대로 시작점으로 삼는다(복사하여 입력 보호).
      merged.push({ start: t.start, end: t.end });
    } else {
      const last = merged[merged.length - 1];
      if (t.start <= last.end) {
        if (t.end > last.end) last.end = t.end;
      } else {
        merged.push({ start: t.start, end: t.end });
      }
    }
  });

  return merged;
}

/**
 * 병합된 시간 구간 목록을 'HH:mm~HH:mm, ...' 형태의 표시 문자열로 변환한다.
 * 빈 배열이면 빈 문자열을 반환한다.
 */
export function formatTimeIntervals(intervals: TimeInterval[]): string {
  return intervals.map(t => `${t.start}~${t.end}`).join(', ');
}
