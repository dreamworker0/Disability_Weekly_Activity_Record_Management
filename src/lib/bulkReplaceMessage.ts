/**
 * 대량 교체 업로드 결과를 사용자 문구로 바꾼다.
 *
 * ## 왜 따로 두는가
 *
 * 예전 업로드 경로는 결과와 무관하게 "N건 업로드되었습니다" 한 줄만 띄웠다. N 은 **요청한
 * 수**(`records.length`)였지 저장된 수가 아니었고, 실패한 조합이 있어도 화면에는 성공으로
 * 보였다. 업로드한 사람은 어디까지 반영됐는지 알 길이 없어 그대로 넘어간다.
 *
 * 이제 `replaceByKeyPairsBatch` 가 완료 단위·실패 단위·실제 삽입 수를 돌려주므로, 그것을
 * **있는 그대로** 말한다. 세 업로드 화면(활동기록 엑셀, 활동계획 엑셀, 활동계획 직접 입력)이
 * 같은 문구 규칙을 쓰도록 한 곳에 모았다.
 */
import type { ReplaceByKeyPairsResult } from './firestore/batchReplace';

export interface BulkReplaceMessage {
  /** 실패 단위가 하나라도 있으면 'error' — 성공 토스트로 넘기지 않는다 */
  level: 'success' | 'error';
  text: string;
}

/** 라벨을 몇 개까지 나열할지. 그 이상은 "외 N개" 로 접는다. */
const MAX_LABELS = 3;

function joinLabels(labels: readonly string[]): string {
  if (labels.length <= MAX_LABELS) return labels.join(', ');
  return `${labels.slice(0, MAX_LABELS).join(', ')} 외 ${labels.length - MAX_LABELS}개`;
}

/**
 * @param nouns.doc  저장 단위 명사 (예: '활동기록', '일정')
 * @param nouns.unit 교체 단위 명사 (예: '날짜·이용자', '날짜·반')
 */
export function describeBulkReplaceResult(
  result: ReplaceByKeyPairsResult,
  nouns: { doc: string; unit: string },
): BulkReplaceMessage {
  const parts: string[] = [`${result.insertedCount}건의 ${nouns.doc}이 저장되었습니다.`];

  if (result.failed.length > 0) {
    // 실패한 단위는 **기존 데이터가 그대로**다. 다시 올리면 그 단위만 교체된다.
    parts.push(
      `${result.failed.length}개 ${nouns.unit}은 저장하지 못했습니다(기존 내용은 그대로입니다): ` +
      `${joinLabels(result.failed.map((f) => f.label))}. 같은 파일을 다시 올리면 실패분만 저장됩니다.`,
    );
  }
  if (result.skipped.length > 0) {
    parts.push(`${result.skipped.length}개 ${nouns.unit}은 저장할 내용이 없어 건너뛰었습니다(기존 내용 유지).`);
  }
  if (result.conflicted.length > 0) {
    parts.push(`${result.conflicted.length}개 ${nouns.unit}은 업로드 중 다른 사용자가 수정한 내용을 덮어썼습니다.`);
  }

  return { level: result.failed.length > 0 ? 'error' : 'success', text: parts.join(' ') };
}
