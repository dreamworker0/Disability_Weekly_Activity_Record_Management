/**
 * 업로드 결과 문구 — "N건 업로드되었습니다" 한 줄로 얼버무리지 않는다.
 *
 * 예전 세 업로드 화면은 결과와 무관하게 **요청한 건수**를 성공 토스트로 띄웠다
 * (`records.length`, `plansToUpload.length`, `validRows.length`). 일부 조합이 저장되지
 * 않아도 화면에는 성공으로 보였고, 업로드한 사람은 그대로 넘어갔다.
 */
import { describe, it, expect } from 'vitest';
import { describeBulkReplaceResult } from '../../lib/bulkReplaceMessage';
import type { ReplaceByKeyPairsResult } from '../../lib/firestore/batchReplace';

const NOUNS = { doc: '활동기록', unit: '날짜·이용자' };

function result(over: Partial<ReplaceByKeyPairsResult> = {}): ReplaceByKeyPairsResult {
  return {
    committed: [], failed: [], skipped: [], conflicted: [],
    insertedCount: 0, deletedCount: 0, ...over,
  };
}

describe('describeBulkReplaceResult', () => {
  it('전부 성공하면 실제 삽입 수를 말한다', () => {
    const msg = describeBulkReplaceResult(result({ insertedCount: 12, committed: [['D', 'A']] }), NOUNS);
    expect(msg.level).toBe('success');
    expect(msg.text).toBe('12건의 활동기록이 저장되었습니다.');
  });

  it('실패 단위가 있으면 error 다 — 성공 토스트로 넘기지 않는다', () => {
    const msg = describeBulkReplaceResult(result({
      insertedCount: 5,
      failed: [{ key: ['2026-03-02', 'b1'], label: '2026-03-02 홍길동', error: '네트워크 오류' }],
    }), NOUNS);

    expect(msg.level).toBe('error');
    expect(msg.text).toContain('5건의 활동기록이 저장되었습니다.');
    expect(msg.text).toContain('2026-03-02 홍길동');
  });

  it('실패해도 기존 내용이 보존된다는 것과 재업로드 방법을 함께 알린다', () => {
    const msg = describeBulkReplaceResult(result({
      failed: [{ key: ['D', 'A'], label: 'D A', error: 'x' }],
    }), NOUNS);

    expect(msg.text).toContain('기존 내용은 그대로입니다');
    expect(msg.text).toContain('다시 올리면 실패분만 저장됩니다');
  });

  it('실패 단위가 많으면 3개까지만 나열하고 나머지는 접는다', () => {
    const failed = Array.from({ length: 7 }, (_, i) => ({
      key: ['D', `A${i}`] as readonly [string, string], label: `단위${i}`, error: 'x',
    }));
    const msg = describeBulkReplaceResult(result({ failed }), NOUNS);

    expect(msg.text).toContain('단위0, 단위1, 단위2 외 4개');
    expect(msg.text).not.toContain('단위3,');
  });

  it('건너뛴 단위는 기존 내용이 유지된다고 알린다', () => {
    const msg = describeBulkReplaceResult(result({ insertedCount: 3, skipped: [['D', 'A']] }), NOUNS);
    expect(msg.level).toBe('success');   // 손실이 아니므로 실패는 아니다
    expect(msg.text).toContain('1개 날짜·이용자은 저장할 내용이 없어 건너뛰었습니다');
  });

  it('동시 수정을 덮어썼으면 그 사실을 알린다', () => {
    const msg = describeBulkReplaceResult(result({ insertedCount: 3, conflicted: [['D', 'A']] }), NOUNS);
    expect(msg.text).toContain('다른 사용자가 수정한 내용을 덮어썼습니다');
  });

  it('여러 상황이 겹치면 모두 말한다', () => {
    const msg = describeBulkReplaceResult(result({
      insertedCount: 10,
      failed: [{ key: ['D', 'A'], label: 'DA', error: 'x' }],
      skipped: [['D', 'B']],
      conflicted: [['D', 'C']],
    }), NOUNS);

    expect(msg.text).toContain('10건');
    expect(msg.text).toContain('저장하지 못했습니다');
    expect(msg.text).toContain('건너뛰었습니다');
    expect(msg.text).toContain('덮어썼습니다');
  });

  it('명사는 호출부가 정한다 (계획 업로드는 날짜·반 단위다)', () => {
    const msg = describeBulkReplaceResult(result({ insertedCount: 4 }), { doc: '일정', unit: '날짜·반' });
    expect(msg.text).toBe('4건의 일정이 저장되었습니다.');
  });
});
