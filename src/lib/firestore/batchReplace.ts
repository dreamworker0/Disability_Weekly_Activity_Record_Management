import {
  collection, doc, getDocs, query, where, writeBatch,
  type DocumentReference, type DocumentData, type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '../firebase';
import { stampAuditBulk } from '../auditBulk';
import { addBulkDeleteIntent } from '../auditBulkDelete';
import { ExpectedUserError } from '../expectedUserError';

/**
 * "2개 필드 조합이 같은 기존 문서를 삭제하고 새 문서로 교체"하는 공통 배치 로직.
 *
 * `uploadActivityRecordsBatch`(activityRecords.ts)와 `uploadExcelActivityPlansBatch`(activityPlans.ts)가
 * 각각 복제하던 "키 수집 → 기존 문서 조회 → 삭제+삽입 작업 구성 → 청크 커밋" 스켈레톤을 한 곳으로 모은다.
 * 컬렉션별로 다른 부분(키 필드/페이로드/필터)만 콜백으로 주입한다. 캐시 처리는 호출측에 남긴다.
 *
 * ## 교체 단위는 쪼개지지 않는다 (2026-09 수정)
 *
 * 예전 구현은 작업 목록을 **삭제 전부 → 삽입 전부** 순으로 만들고 450개씩 잘라 각각 별도
 * `writeBatch.commit()` 했다. 그래서 앞 청크(삭제)가 커밋되고 뒤 청크(삽입)가 실패하면
 * **기존 기록만 사라졌다.** 한 달치 업로드는 수천 개 작업이라 청크가 여러 개 나오고,
 * 네트워크가 끊기거나 권한이 바뀌는 순간 그 사이에 걸린다.
 *
 * 이제 (키 조합) 하나의 삭제와 삽입은 **반드시 같은 커밋**에 들어간다. `writeBatch` 는
 * 원자적이므로, 커밋이 실패하면 그 단위는 **손도 대지 않은 상태로 남는다.** 실패한 단위는
 * 반환값이 알려 주고, 같은 파일을 다시 올리면 그 단위만 다시 교체된다(중복은 생기지 않는다 —
 * 재업로드가 이전 시도의 삽입분까지 교체 대상으로 잡는다).
 *
 * @param col 컬렉션명
 * @param orgId 조직 ID — where('orgId','==',orgId) 로 격리
 * @param items 업로드할 원본 아이템들 (삽입 순서 보존)
 * @param opts.keyFields 교체 판정에 쓸 두 필드명 (예: ['date','beneficiaryId'])
 * @param opts.keyOf   아이템에서 [f1값, f2값] 을 뽑는다. null 이면 교체 단위에 속하지 않는
 *                     **순수 추가**로 다룬다(해당 조합의 기존 문서는 건드리지 않는다)
 * @param opts.buildDoc set 할 문서 페이로드를 만든다. null 이면 그 아이템 저장 생략
 */
export async function replaceByKeyPairsBatch<T>(
  col: string,
  orgId: string,
  items: T[],
  opts: {
    keyFields: [string, string];
    keyOf: (item: T) => [string, string] | null;
    buildDoc: (item: T) => DocumentData | null;
    /** 대량 생성 감사 요약용 배치 id — 주면 삽입 문서에 마커를 심어 트리거가 배치당 1건으로 접는다 */
    auditBulkId?: string;
    /** 지금 로그인한 본인 uid — 주면 삭제분을 일괄 삭제 요약 신청으로 함께 남긴다 (auditBulkDelete.ts) */
    actorUid?: string;
    /** 오류 문구에 쓸 단위 이름. 기본은 `키1 / 키2` — 이용자 id 대신 이름을 보여주고 싶을 때 쓴다 */
    describeKey?: (key: ReplaceKey) => string;
  },
): Promise<ReplaceByKeyPairsResult> {
  const [field1, field2] = opts.keyFields;
  const describe = opts.describeKey ?? defaultDescribeKey;
  // 동시 수정 감지 기준 시각 — 이 시점 이후에 수정된 기존 문서를 덮어썼다면 결과에 표시한다.
  const startedAt = Date.now();

  // 1. 아이템을 교체 단위로 묶는다 (삽입 순서 보존). 키가 없는 아이템은 순수 추가 묶음으로.
  const units = new Map<string, MutableUnit<T>>();
  const keylessItems: T[] = [];
  for (const item of items) {
    const key = opts.keyOf(item);
    if (!key) { keylessItems.push(item); continue; }
    const id = `${key[0]}_${key[1]}`;
    const unit = units.get(id) ?? { key, items: [], deletes: [], inserts: [], conflicted: false };
    unit.items.push(item);
    units.set(id, unit);
  }

  // 2. **모든 입력 검증을 첫 쓰기 전에 끝낸다.** buildDoc 안의 schema.parse + assertRequiredFields
  //    는 의도된 입력 검증이라 여기서 던지는 것이 맞다 — 잘못된 행 하나로 절반만 반영되는 것보다
  //    엑셀을 고쳐 다시 올리는 편이 언제나 안전하다.
  for (const unit of units.values()) {
    for (const item of unit.items) {
      const data = opts.buildDoc(item);
      if (data) unit.inserts.push(data);
    }
  }
  const keylessInserts: DocumentData[] = [];
  for (const item of keylessItems) {
    const data = opts.buildDoc(item);
    if (data) keylessInserts.push(data);
  }

  // 3. 기존 문서 조회 (조합별) — 서로 독립인 쿼리이므로 병렬 실행한다.
  //    대형 업로드에서 조합 수만큼 직렬 왕복하면 수십 초가 걸리므로, 연결 폭주를 피할
  //    수준(20개)씩 청크로 나눠 Promise.all 한다. (순서는 Promise.all이 보존 → 결과 동일)
  //
  //    ⚠️ 삽입할 문서가 하나도 없는 단위는 **조회도 삭제도 하지 않는다.** 예전에는
  //    `keyOf` 가 키를 돌려준 뒤 `buildDoc` 이 전부 null 을 돌려주면(활동계획의
  //    beneficiaryId 없는 '유령 슬롯' 행) 그 (날짜, 반)의 기존 문서가 **삭제만 되고
  //    삽입은 없었다** — lib 레벨에 열려 있던 순수 손실 경로다.
  const replaceable = [...units.values()].filter((u) => u.inserts.length > 0);
  const skipped = [...units.values()].filter((u) => u.inserts.length === 0).map((u) => u.key);

  const LOOKUP_CHUNK = 20;
  for (let i = 0; i < replaceable.length; i += LOOKUP_CHUNK) {
    const slice = replaceable.slice(i, i + LOOKUP_CHUNK);
    const snaps = await Promise.all(
      slice.map((u) => getDocs(query(
        collection(db, col),
        where('orgId', '==', orgId),
        where(field1, '==', u.key[0]),
        where(field2, '==', u.key[1]),
      )))
    );
    snaps.forEach((snap, j) => {
      const unit = slice[j];
      snap.docs.forEach((d) => {
        unit.deletes.push(d.ref);
        if (updatedAfter(d, startedAt)) unit.conflicted = true;
      });
    });
  }

  // 대량 생성 감사 요약 — 삽입 문서에 배치 마커를 심어, 문서 단위 트리거가 배치당 1건으로 접게 한다.
  if (opts.auditBulkId) {
    stampAuditBulk([...replaceable.flatMap((u) => u.inserts), ...keylessInserts], opts.auditBulkId);
  }

  // 4. 한 단위가 배치 한도를 넘으면 **쓰기 전에** 거부한다. 쪼개서 커밋하면 그 단위에
  //    부분 반영(= 예전의 손실)이 되살아나므로, 나눠 올리도록 안내하는 편이 낫다.
  const oversized = replaceable.filter((u) => u.deletes.length + u.inserts.length > CHUNK_SIZE);
  if (oversized.length > 0) {
    throw new BulkReplaceUnitTooLargeError(
      oversized.map((u) => ({
        key: u.key,
        label: describe(u.key),
        operations: u.deletes.length + u.inserts.length,
        existing: u.deletes.length,
        incoming: u.inserts.length,
      })),
      CHUNK_SIZE,
    );
  }

  // 5. 단위를 쪼개지 않고 커밋에 담는다. 키 없는 순수 추가는 1건씩이라 어디에 넣어도 된다.
  const commits = packCommits(replaceable, keylessInserts);
  const totalDeletes = replaceable.reduce((sum, u) => sum + u.deletes.length, 0);

  const result: ReplaceByKeyPairsResult = {
    committed: [], failed: [], skipped, conflicted: [], insertedCount: 0, deletedCount: 0,
  };
  let firstError: unknown;

  for (const commit of commits) {
    try {
      const batch = writeBatch(db);
      commit.units.forEach((u) => {
        u.deletes.forEach((ref) => batch.delete(ref));
        u.inserts.forEach((data) => batch.set(doc(collection(db, col)), data));
      });
      commit.keylessInserts.forEach((data) => batch.set(doc(collection(db, col)), data));
      // 일괄 삭제 감사 요약 신청 — 이 커밋의 삭제분. 요약 건수는 작업 전체 삭제 수.
      if (opts.auditBulkId) {
        addBulkDeleteIntent(batch, orgId, opts.auditBulkId, opts.actorUid, col, commit.units.flatMap((u) => u.deletes), totalDeletes);
      }
      await batch.commit();

      commit.units.forEach((u) => {
        result.committed.push(u.key);
        result.insertedCount += u.inserts.length;
        result.deletedCount += u.deletes.length;
        if (u.conflicted) result.conflicted.push(u.key);
      });
      result.insertedCount += commit.keylessInserts.length;
    } catch (err: unknown) {
      firstError ??= err;
      const message = err instanceof Error ? err.message : String(err);
      // 이 커밋에 담긴 단위는 **전부 원래 상태 그대로다** (writeBatch 는 원자적).
      commit.units.forEach((u) => result.failed.push({ key: u.key, label: describe(u.key), error: message }));
    }
  }

  // 하나도 커밋되지 않았다면 "부분 결과" 가 아니라 그냥 실패다 — 예전처럼 던져서 호출측의
  // 오류 토스트가 그대로 뜨게 한다(오프라인·권한 오류가 대부분 여기에 해당한다).
  if (result.committed.length === 0 && result.failed.length > 0) throw firstError;

  return result;
}

/** Firestore 배치 한도(500)에 여유를 둔 커밋당 작업 수 상한. */
export const CHUNK_SIZE = 450;

/** 교체 단위 키 — `[keyFields[0] 값, keyFields[1] 값]` (예: ['2026-03-02', '<이용자 id>']) */
export type ReplaceKey = readonly [string, string];

export interface ReplaceFailure {
  key: ReplaceKey;
  /** 사용자에게 보여줄 단위 이름 */
  label: string;
  error: string;
}

export interface ReplaceByKeyPairsResult {
  /** 교체가 커밋된 단위 */
  committed: ReplaceKey[];
  /** 커밋이 실패한 단위. **기존 데이터는 그대로다** — 같은 파일을 다시 올리면 이 단위만 교체된다 */
  failed: ReplaceFailure[];
  /** 삽입할 문서가 하나도 없어 교체를 건너뛴 단위 (기존 데이터 보존) */
  skipped: ReplaceKey[];
  /** 이 작업이 시작된 뒤 다른 사용자가 수정한 기존 문서를 덮어쓴 단위 */
  conflicted: ReplaceKey[];
  /** 실제로 삽입된 문서 수 (요청 수가 아니다) */
  insertedCount: number;
  /** 실제로 삭제된(교체된) 기존 문서 수 */
  deletedCount: number;
}

/**
 * 한 교체 단위가 배치 한도를 넘어 **쓰기 없이** 거부됐을 때.
 *
 * 같은 입력으로 다시 시도해도 똑같이 거부되는 업무 규칙이므로 {@link ExpectedUserError} 다
 * (Sentry 보고 제외 — 문구에 이용자 이름이 들어갈 수 있다).
 */
export class BulkReplaceUnitTooLargeError extends ExpectedUserError {
  constructor(
    public readonly units: readonly { key: ReplaceKey; label: string; operations: number; existing: number; incoming: number }[],
    public readonly limit: number,
  ) {
    const detail = units
      .map((u) => `${u.label}: 기존 ${u.existing}건 + 새로 ${u.incoming}건 = ${u.operations}건`)
      .join(' / ');
    super(
      'BulkReplaceUnitTooLargeError',
      `한 번에 교체할 수 있는 한도(${limit}건)를 넘는 항목이 있어 저장하지 않았습니다. ${detail}. 기간을 나눠 올려주세요.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

interface MutableUnit<T> {
  key: ReplaceKey;
  items: T[];
  deletes: DocumentReference[];
  inserts: DocumentData[];
  conflicted: boolean;
}

interface PackedCommit<T> {
  units: MutableUnit<T>[];
  keylessInserts: DocumentData[];
}

const defaultDescribeKey = (key: ReplaceKey) => `${key[0]} / ${key[1]}`;

/**
 * 단위를 커밋에 담는다. **한 단위는 절대 두 커밋에 걸치지 않는다** — 그게 이 함수의 요점이다.
 * 단위 하나가 한도를 넘는 경우는 호출 전에 이미 거부됐다.
 */
function packCommits<T>(units: MutableUnit<T>[], keylessInserts: DocumentData[]): PackedCommit<T>[] {
  const commits: PackedCommit<T>[] = [];
  let current: PackedCommit<T> = { units: [], keylessInserts: [] };
  let ops = 0;

  for (const unit of units) {
    const size = unit.deletes.length + unit.inserts.length;
    if (ops > 0 && ops + size > CHUNK_SIZE) {
      commits.push(current);
      current = { units: [], keylessInserts: [] };
      ops = 0;
    }
    current.units.push(unit);
    ops += size;
  }

  for (const data of keylessInserts) {
    if (ops > 0 && ops + 1 > CHUNK_SIZE) {
      commits.push(current);
      current = { units: [], keylessInserts: [] };
      ops = 0;
    }
    current.keylessInserts.push(data);
    ops += 1;
  }

  if (ops > 0) commits.push(current);
  return commits;
}

/**
 * 이 문서가 `since` 이후에 수정됐는가 — 동시 수정 **감지**용(차단용이 아니다).
 *
 * 교체 의미상 덮어쓰기 자체는 불가피하므로, 최소한 "덮어쓴 것이 있다"를 결과에 남긴다.
 * 서버 `updatedAt` 과 클라이언트 시계를 비교하므로 시계 오차만큼의 오탐·미탐이 있다 —
 * 경고 신호일 뿐 정합성 판정이 아니다. 자세한 한계는 `replaceByKeyPairsBatch` 의 PR 설명 참고.
 */
function updatedAfter(snap: QueryDocumentSnapshot, since: number): boolean {
  // 감지에 실패하는 것과 업로드가 깨지는 것은 전혀 다른 문제다. 이 판정은 경고 표시일 뿐이므로
  // 읽을 수 없는 형태(구버전 문서·캐시 스냅샷)에서는 조용히 "충돌 아님"으로 둔다.
  try {
    const raw = snap.data?.()?.updatedAt as { toDate?: () => Date } | string | undefined;
    if (!raw) return false;
    const ms = typeof raw === 'string' ? Date.parse(raw)
      : typeof raw.toDate === 'function' ? raw.toDate().getTime()
      : NaN;
    return Number.isFinite(ms) && ms > since;
  } catch {
    return false;
  }
}
