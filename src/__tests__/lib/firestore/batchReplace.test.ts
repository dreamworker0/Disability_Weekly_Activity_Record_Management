/**
 * batchReplace — "기존 데이터만 지우고 끝나는" 경로가 없음을 고정한다.
 *
 * ## 예전 동작 (회귀 방지 대상)
 *
 * `operations` 배열을 **삭제 전부 → 삽입 전부** 순으로 만들고 450개씩 잘라 각각 별도
 * `writeBatch.commit()` 했다. 한 달치 업로드는 수천 개 작업이라 청크가 여러 개 나오고,
 * 앞 청크(삭제)가 커밋된 뒤 뒤 청크(삽입)가 실패하면 **기존 기록만 사라졌다.**
 *
 * 여기에 더해 `keyOf` 는 키를 돌려주는데 `buildDoc` 이 전부 null 을 돌려주는 입력
 * (활동계획의 beneficiaryId 없는 '유령 슬롯')에서는, 커밋이 전부 성공해도 그 (날짜, 반)이
 * **삭제만 되고 삽입은 없었다.**
 *
 * 지금은 교체 단위(키 조합) 하나의 삭제·삽입이 반드시 같은 커밋에 들어가고, 삽입이 0건인
 * 단위는 아예 건드리지 않는다.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getDocs, writeBatch } from 'firebase/firestore';
import {
  replaceByKeyPairsBatch,
  BulkReplaceUnitTooLargeError,
  CHUNK_SIZE,
} from '../../../lib/firestore/batchReplace';

// --- Firestore mock: 커밋마다 어떤 작업이 담겼는지 기록한다 ---
interface RecordedOp { type: 'delete' | 'set'; ref: string }
let commits: RecordedOp[][] = [];
/** n 번째(0-base) 커밋을 실패시킨다. null 이면 전부 성공. */
let failCommitIndex: number | null = null;
/** 커밋 순서를 밖에서 제어하고 싶을 때 쓰는 후크 (동시 업로드 검증용) */
let onCommit: ((index: number) => Promise<void>) | null = null;
let commitCounter = 0;

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, col) => `col:${col}`),
  doc: vi.fn((...args: unknown[]) => ({ id: `new-${Math.random().toString(36).slice(2, 8)}`, path: String(args[1] ?? '') })),
  getDocs: vi.fn(),
  query: vi.fn((...parts: unknown[]) => ({ parts })),
  where: vi.fn((field, op, val) => ({ field, op, val })),
  writeBatch: vi.fn(() => {
    const ops: RecordedOp[] = [];
    const index = commitCounter++;
    return {
      delete: (ref: { id: string }) => { ops.push({ type: 'delete', ref: ref.id }); },
      set: (ref: { id: string }) => { ops.push({ type: 'set', ref: ref.id }); },
      commit: async () => {
        if (onCommit) await onCommit(index);
        if (failCommitIndex === index) throw new Error('네트워크 오류');
        commits.push(ops);
      },
    };
  }),
}));

vi.mock('../../../lib/firebase', () => ({ db: {} }));

/** (field1, field2) 조합별 기존 문서 id 목록 */
type Existing = Record<string, string[]>;

function mockExisting(existing: Existing, updatedAt?: Record<string, unknown>) {
  (getDocs as ReturnType<typeof vi.fn>).mockImplementation(async (q: { parts: { field: string; val: string }[] }) => {
    // query(collection, where(orgId), where(field1), where(field2))
    const [, , f1, f2] = q.parts as unknown as [unknown, unknown, { val: string }, { val: string }];
    const key = `${f1.val}_${f2.val}`;
    const ids = existing[key] ?? [];
    return { docs: ids.map((id) => ({ ref: { id }, data: () => ({ updatedAt: updatedAt?.[id] }) })) };
  });
}

interface Row { date: string; who: string; note?: string; skip?: boolean }

const OPTS = {
  keyFields: ['date', 'who'] as [string, string],
  keyOf: (r: Row) => (r.date && r.who ? ([r.date, r.who] as [string, string]) : null),
  buildDoc: (r: Row) => (r.skip ? null : { date: r.date, who: r.who, note: r.note ?? '' }),
};

/** 각 커밋에서 삭제된 id / 삽입 개수 */
const deletesOf = (ops: RecordedOp[]) => ops.filter((o) => o.type === 'delete').map((o) => o.ref);
const setsOf = (ops: RecordedOp[]) => ops.filter((o) => o.type === 'set').length;

beforeEach(() => {
  vi.clearAllMocks();
  commits = [];
  failCommitIndex = null;
  onCommit = null;
  commitCounter = 0;
  mockExisting({});
});

describe('replaceByKeyPairsBatch — 교체 단위는 커밋 경계에서 갈리지 않는다', () => {
  it('한 단위의 삭제와 삽입은 같은 커밋에 들어간다', async () => {
    mockExisting({ 'D1_A': ['old-1', 'old-2'] });

    await replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A' }], OPTS);

    expect(commits).toHaveLength(1);
    expect(deletesOf(commits[0])).toEqual(['old-1', 'old-2']);
    expect(setsOf(commits[0])).toBe(1);
  });

  it('450 경계에 걸치는 단위가 두 커밋으로 쪼개지지 않는다', async () => {
    // 단위 A: 300 작업, 단위 B: 300 작업 → 합치면 600 > 450 이라 두 커밋으로 나뉘어야 하고,
    // **각 단위는 통째로** 한쪽에 들어가야 한다.
    mockExisting({ 'D1_A': idList('a', 150), 'D1_B': idList('b', 150) });
    const items: Row[] = [
      ...Array.from({ length: 150 }, (_, i) => ({ date: 'D1', who: 'A', note: `a${i}` })),
      ...Array.from({ length: 150 }, (_, i) => ({ date: 'D1', who: 'B', note: `b${i}` })),
    ];

    await replaceByKeyPairsBatch('c', 'org', items, OPTS);

    expect(commits).toHaveLength(2);
    // 각 커밋은 삭제 150 + 삽입 150 으로 정확히 한 단위씩 담는다
    for (const ops of commits) {
      expect(deletesOf(ops)).toHaveLength(150);
      expect(setsOf(ops)).toBe(150);
      // 한 커밋 안의 삭제 id 는 같은 접두사여야 한다 (단위가 섞이지 않았다)
      const prefixes = new Set(deletesOf(ops).map((id) => id[0]));
      expect(prefixes.size).toBe(1);
    }
  });

  it('한 단위가 한도를 넘으면 쓰기 전에 거부한다 (쪼개서 부분 반영하지 않는다)', async () => {
    mockExisting({ 'D1_A': idList('a', CHUNK_SIZE) });
    const items: Row[] = Array.from({ length: 10 }, (_, i) => ({ date: 'D1', who: 'A', note: `${i}` }));

    await expect(replaceByKeyPairsBatch('c', 'org', items, OPTS))
      .rejects.toBeInstanceOf(BulkReplaceUnitTooLargeError);

    expect(commits).toHaveLength(0);   // ← 한 건도 쓰지 않았다
  });

  it('거부 문구가 어느 단위에 몇 건인지 말한다', async () => {
    mockExisting({ 'D1_A': idList('a', CHUNK_SIZE) });
    const items: Row[] = Array.from({ length: 10 }, (_, i) => ({ date: 'D1', who: 'A', note: `${i}` }));

    await expect(replaceByKeyPairsBatch('c', 'org', items, {
      ...OPTS,
      describeKey: ([date, who]) => `${date} 홍길동(${who})`,
    })).rejects.toThrow(/D1 홍길동\(A\).*기존 450건.*새로 10건/);
  });
});

describe('replaceByKeyPairsBatch — 부분 실패에도 기존 데이터가 남는다', () => {
  it('두 번째 커밋이 실패해도 그 단위의 기존 문서는 삭제되지 않는다', async () => {
    mockExisting({ 'D1_A': idList('a', 150), 'D1_B': idList('b', 150) });
    const items: Row[] = [
      ...Array.from({ length: 150 }, (_, i) => ({ date: 'D1', who: 'A', note: `a${i}` })),
      ...Array.from({ length: 150 }, (_, i) => ({ date: 'D1', who: 'B', note: `b${i}` })),
    ];
    failCommitIndex = 1;

    const result = await replaceByKeyPairsBatch('c', 'org', items, OPTS);

    // 성공한 커밋만 기록됐다 — 실패한 커밋의 삭제는 적용되지 않는다(writeBatch 는 원자적)
    expect(commits).toHaveLength(1);
    expect(result.committed).toEqual([['D1', 'A']]);
    expect(result.failed.map((f) => f.key)).toEqual([['D1', 'B']]);
    expect(result.insertedCount).toBe(150);   // ← 요청 수(300)가 아니다
  });

  it('반환값이 실패 단위를 사람이 읽을 이름으로 가리킨다', async () => {
    mockExisting({ 'D1_A': ['x'], 'D2_B': ['y'] });
    failCommitIndex = 1;

    const result = await replaceByKeyPairsBatch('c', 'org', [
      ...bigUnit('D1', 'A', 300),
      ...bigUnit('D2', 'B', 300),
    ], { ...OPTS, describeKey: ([d, w]) => `${d} · ${w}` });

    expect(result.failed).toEqual([
      expect.objectContaining({ label: 'D2 · B', error: '네트워크 오류' }),
    ]);
  });

  it('하나도 커밋되지 않으면 던진다 (부분 성공이 아니라 그냥 실패다)', async () => {
    mockExisting({ 'D1_A': ['x'] });
    failCommitIndex = 0;

    await expect(replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A' }], OPTS))
      .rejects.toThrow('네트워크 오류');
  });

  it('같은 입력을 다시 올리면 중복이 생기지 않는다 (실패분만 다시 교체)', async () => {
    // 1차: B 단위 커밋 실패 → B 는 기존 문서 그대로
    mockExisting({ 'D1_A': idList('a', 150), 'D1_B': idList('b', 150) });
    const items: Row[] = [...bigUnit('D1', 'A', 150), ...bigUnit('D1', 'B', 150)];
    failCommitIndex = 1;
    await replaceByKeyPairsBatch('c', 'org', items, OPTS);

    // 2차 재업로드: A 는 1차에서 삽입된 문서가 기존 문서로 잡히고, 그것까지 교체된다.
    commits = [];
    commitCounter = 0;
    failCommitIndex = null;
    mockExisting({ 'D1_A': idList('new-a', 150), 'D1_B': idList('b', 150) });

    const result = await replaceByKeyPairsBatch('c', 'org', items, OPTS);

    expect(result.committed).toEqual([['D1', 'A'], ['D1', 'B']]);
    // A 단위는 1차 삽입분 150건을 지우고 150건을 새로 넣는다 → 누적 중복 없음
    const aCommit = commits.find((ops) => deletesOf(ops)[0]?.startsWith('new-a'));
    expect(deletesOf(aCommit!)).toHaveLength(150);
    expect(setsOf(aCommit!)).toBe(150);
  });
});

describe('replaceByKeyPairsBatch — 삽입 없는 단위는 삭제하지 않는다', () => {
  it('keyOf 는 있는데 buildDoc 이 전부 null 이면 기존 문서를 건드리지 않는다', async () => {
    // 활동계획의 '유령 슬롯' 입력: (날짜, 반)은 있는데 beneficiaryId 가 없어 저장할 것이 없다.
    mockExisting({ 'D1_A': ['old-1', 'old-2'] });

    const result = await replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A', skip: true }], OPTS);

    expect(commits).toHaveLength(0);              // ← 삭제도 삽입도 없다
    expect(result.skipped).toEqual([['D1', 'A']]);
    expect(result.committed).toEqual([]);
  });

  it('삽입이 하나라도 있으면 그 단위는 정상 교체된다 (유령 행만 빠진다)', async () => {
    mockExisting({ 'D1_A': ['old-1'] });

    const result = await replaceByKeyPairsBatch('c', 'org', [
      { date: 'D1', who: 'A', skip: true },
      { date: 'D1', who: 'A', note: '진짜' },
    ], OPTS);

    expect(deletesOf(commits[0])).toEqual(['old-1']);
    expect(setsOf(commits[0])).toBe(1);
    expect(result.skipped).toEqual([]);
    expect(result.insertedCount).toBe(1);
  });

  it('삽입 없는 단위는 조회조차 하지 않는다 (읽기 비용도 쓰지 않는다)', async () => {
    mockExisting({ 'D1_A': ['old-1'] });

    await replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A', skip: true }], OPTS);

    expect(getDocs).not.toHaveBeenCalled();
  });

  it('키가 없는 아이템은 순수 추가다 (기존 문서 교체 대상이 아니다)', async () => {
    mockExisting({});

    const result = await replaceByKeyPairsBatch('c', 'org', [{ date: '', who: '', note: '추가만' }], {
      ...OPTS,
      buildDoc: () => ({ note: '추가만' }),
    });

    expect(setsOf(commits[0])).toBe(1);
    expect(result.insertedCount).toBe(1);
    expect(result.committed).toEqual([]);
  });
});

describe('replaceByKeyPairsBatch — 입력 검증은 첫 쓰기 전에 끝난다', () => {
  it('buildDoc 이 던지면 한 건도 쓰지 않는다', async () => {
    mockExisting({ 'D1_A': ['old-1'] });

    await expect(replaceByKeyPairsBatch('c', 'org', [
      { date: 'D1', who: 'A' },
      { date: 'D2', who: 'B' },
    ], {
      ...OPTS,
      buildDoc: (r) => { if (r.who === 'B') throw new Error('필수 항목 누락'); return { ...r }; },
    })).rejects.toThrow('필수 항목 누락');

    expect(commits).toHaveLength(0);
    expect(getDocs).not.toHaveBeenCalled();   // 조회(=쓰기 준비)조차 시작 전이다
  });
});

describe('replaceByKeyPairsBatch — 동시 수정 감지', () => {
  it('작업 시작 뒤 수정된 기존 문서를 덮어썼으면 결과에 표시한다', async () => {
    const future = { toDate: () => new Date(Date.now() + 60_000) };
    mockExisting({ 'D1_A': ['old-1'] }, { 'old-1': future });

    const result = await replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A' }], OPTS);

    expect(result.conflicted).toEqual([['D1', 'A']]);
    expect(result.committed).toEqual([['D1', 'A']]);   // 교체 의미상 덮어쓰기는 진행한다
  });

  it('오래된 문서만 있으면 충돌로 보지 않는다', async () => {
    const past = { toDate: () => new Date(Date.now() - 60_000) };
    mockExisting({ 'D1_A': ['old-1'] }, { 'old-1': past });

    const result = await replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A' }], OPTS);

    expect(result.conflicted).toEqual([]);
  });

  /**
   * 두 업로드가 같은 단위를 겹쳐 실행하는 상황. mock 수준에서 커밋 순서를 강제해,
   * **어느 순서로 끝나도 그 단위가 빈 상태로 남지 않는다**는 것을 본다.
   * (한 단위의 삭제·삽입이 같은 커밋이므로 중간 상태 자체가 없다.)
   */
  it('두 호출이 같은 단위를 겹쳐도 데이터가 사라지지 않는다', async () => {
    mockExisting({ 'D1_A': ['old-1'] });

    let releaseFirst: (() => void) | null = null;
    const firstReached = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let firstCommitStarted: (() => void) | null = null;
    const firstStarted = new Promise<void>((resolve) => { firstCommitStarted = resolve; });

    onCommit = async (index) => {
      if (index === 0) { firstCommitStarted?.(); await firstReached; }
    };

    const a = replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A', note: 'A업로드' }], OPTS);
    await firstStarted;
    // 첫 커밋이 아직 끝나기 전에 두 번째 업로드가 시작된다
    const b = replaceByKeyPairsBatch('c', 'org', [{ date: 'D1', who: 'A', note: 'B업로드' }], OPTS);
    releaseFirst?.();
    await Promise.all([a, b]);

    // 두 커밋 모두 "삭제와 삽입을 함께" 담았다 — 삭제만 담긴 커밋은 없다
    expect(commits).toHaveLength(2);
    for (const ops of commits) {
      expect(setsOf(ops)).toBeGreaterThan(0);
    }
    expect(writeBatch).toHaveBeenCalledTimes(2);
  });
});

// ── helpers ──────────────────────────────────────────────────────────────────

function idList(prefix: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => `${prefix}${i}`);
}

function bigUnit(date: string, who: string, n: number): Row[] {
  return Array.from({ length: n }, (_, i) => ({ date, who, note: `${i}` }));
}
