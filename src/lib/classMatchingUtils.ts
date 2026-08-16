import type { ClassMatching } from '../types/classMatching';

/**
 * 이 매칭 문서에 **실제 편성 정보가 담겨 있는가.**
 *
 * 반별 매칭 화면은 그 달의 모든 이용자에게 행을 하나씩 만든다(미배정 포함). 예전에는 저장 시
 * 그 빈 행까지 전부 문서로 썼기 때문에, 반에 한 번도 배정된 적 없는 이용자에게도
 * `group: ''` 짜리 `classMatchings` 문서가 생겼다. 그 빈 껍데기가 이용자 삭제 가드에
 * "반 매칭 1건"으로 잡혀, 미배정 이용자를 지울 수 없는 문제가 있었다.
 *
 * 반·담당인력이 모두 비어 있으면 정보가 없는 껍데기이므로 저장하지도, 삭제를 막지도 않는다.
 * (`reasonForReducedHours` 는 어디에서도 입력하지 않는 레거시 필드라 판정에 넣지 않는다)
 */
export function isMeaningfulClassMatching(
  m: Pick<ClassMatching, 'group' | 'staffId' | 'staffIds' | 'staffNameOverride'>,
): boolean {
  return !!m.group || !!m.staffId || (m.staffIds?.length ?? 0) > 0 || !!m.staffNameOverride;
}
