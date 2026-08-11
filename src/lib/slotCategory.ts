/**
 * 프로그램명 → 활동 카테고리(내부 / 외부 / 협력 / 송영) 분류.
 *
 * 기록지(useMonthlyCalculations)와 통계(useAnalyticsDashboard)가 이 규칙을 **각자 복사해서**
 * 갖고 있었다. 두 화면의 활동시간·구성비는 이 분류에서 갈리므로, 한쪽만 고치면 같은 달·같은
 * 사람인데 기록지와 통계의 내부/외부/협력 시간이 달라진다. 관에 내는 서류(기록지)와 상시
 * 점검용 통계가 어긋나면 어느 쪽을 믿어야 할지 알 수 없어, 규칙을 한 곳으로 모았다.
 *
 * 판정 순서에 의미가 있다 — 프로그램명에 붙은 표기가 분류표보다 우선한다:
 *  1. '송영' 포함 → 송영 (분류표에 없는 임의 송영 표기도 잡는다)
 *  2. '(협)' → 협력기관 이용 (기록지 각주가 요구하는 표기)
 *  3. '(외부)' / '(외)' → 자체 외부 프로그램
 *  4. '(내부)' / '(내)' → 자체 내부 프로그램
 *  5. 표기가 없으면 프로그램 분류표의 대분류로 판정
 *  6. 분류표에도 없으면 내부 (가장 보수적인 기본값 — 외부·협력 비율을 부풀리지 않는다)
 */
import type { Program } from '../types/program';

/** 기록지 상단 요약표의 네 갈래 (자체 내부 / 자체 외부 / 협력기관 / 송영서비스) */
export type SlotCategoryName = '내부' | '외부' | '협력' | '송영';

/**
 * 프로그램 분류표를 받아 프로그램명 분류 함수를 만든다.
 * `programs` 가 바뀌면 새 함수를 만들어야 하므로, 훅에서는 useMemo/useCallback 으로 감싼다.
 */
export function makeGetSlotCategory(programs: Program[]): (programName: string) => SlotCategoryName {
  return (programName: string): SlotCategoryName => {
    if (!programName) return '내부';
    const cleanName = programName.trim();
    if (cleanName.includes('송영')) return '송영';
    if (cleanName.includes('(협)')) return '협력';
    if (cleanName.includes('(외부)') || cleanName.includes('(외)')) return '외부';
    if (cleanName.includes('(내부)') || cleanName.includes('(내)')) return '내부';

    const matchedProgram = programs.find(p => p.subCategory.trim() === cleanName);
    if (matchedProgram) {
      if (matchedProgram.mainCategory === '외부' || matchedProgram.mainCategory === '직접제공_외부') return '외부';
      if (matchedProgram.mainCategory === '협력' || matchedProgram.mainCategory === '타기관(협력)') return '협력';
      if (matchedProgram.mainCategory === '송영') return '송영';
      return '내부'; // '내부', '기타' 등은 내부로 취급
    }
    return '내부';
  };
}
