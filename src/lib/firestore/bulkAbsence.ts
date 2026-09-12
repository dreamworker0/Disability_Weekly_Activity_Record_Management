/**
 * 연속 결석 일괄 등록/삭제를 위한 Firestore 배치 함수.
 *
 * 이용인이 여행, 입원, 가족행사 등으로 여러 날 연속 출석하지 못할 때,
 * 관리자가 한 번의 입력으로 기간 내 평일에 결석 레코드를 일괄 생성/삭제한다.
 */
import {
  collection, doc, getDocs, writeBatch, runTransaction,
  query, where, orderBy, serverTimestamp,
  type DocumentReference,
} from 'firebase/firestore';
import { db } from '../firebase';
import { localCache } from '../localCache';
import { removeIds } from '../monthCache';
import { eachDayOfInterval, format, isWeekend, parseISO } from 'date-fns';
import type { ActivityRecordFormData } from '../../types/activityRecord';
import { AUDIT_BULK_FIELD, newAuditBulkId, type AuditBulkMarker } from '../auditBulk';

const COL = 'activityRecords';

/** 되돌리기 대상 상태. 이 둘이 아니면 사용자가 실제로 입력한 기록이므로 건드리지 않는다. */
const REVERTIBLE = new Set(['hidden', 'absent']);

/** 한 커밋/트랜잭션에 담을 작업 수 상한 (Firestore 한도 500에 여유). */
const MAX_OPS = 450;

/** 되돌리기 트랜잭션 하나가 재검증할 문서 수. 재읽기는 문서당 왕복이라 너무 키우지 않는다. */
const VERIFY_CHUNK = 100;

export interface BulkAbsenceParams {
  beneficiaryId: string;
  beneficiaryName: string;
  startDate: string;       // 'yyyy-MM-dd'
  endDate: string;          // 'yyyy-MM-dd'
  reason: string;           // 결석 사유
  templateSlots: string[];  // 해당 이용인의 템플릿 슬롯 이름 목록
  holidays: Record<string, string>;  // 공휴일 맵 (date -> name)
}

export interface BulkAbsenceResult {
  createdDates: string[];
  skippedDates: string[];   // 기존 기록이 있어 건너뛴 날짜
}

/**
 * 결석 레코드의 **결정적 문서 ID**.
 *
 * 예전에는 `doc(collection(db, COL))` 로 매번 새 id 를 받았다. 그래서 두 관리자가 같은
 * 이용인·같은 기간을 동시에 등록하면(또는 한쪽이 중간에 끊겨 다시 시도하면) "존재 확인 →
 * 쓰기" 사이의 레이스로 **같은 날짜에 결석 레코드가 두 벌** 만들어졌다. 하루 기록지에
 * 같은 시간대가 두 번 뜨고, 되돌리기는 그중 한 벌만 지운 것처럼 보인다.
 *
 * id 를 (이용자, 날짜, 슬롯)에서 결정적으로 만들면 두 번째 쓰기가 같은 문서를 덮어쓰므로
 * 중복 자체가 생기지 않는다. 이 조합은 원래 이 컬렉션의 자연키이기도 하다.
 *
 * ⚠️ 결석 등록으로 만든 문서에만 쓴다. 화면에서 직접 만든 기록은 계속 자동 id 다 —
 *    같은 슬롯에 여러 기록을 두는 기존 자유도를 없애지 않기 위해서다.
 */
export function absenceRecordId(beneficiaryId: string, date: string, slot: string | null): string {
  // 문서 ID 제약: '/' 불가, '.'·'..' 불가, `__.*__` 불가, 1500바이트 이하.
  // beneficiaryId 로 시작하므로 `__.*__` 에 걸릴 일이 없고, 슬롯만 정리하면 된다.
  const safeSlot = slot === null ? 'absent' : `s_${slot.replace(/\//g, '-').slice(0, 64)}`;
  return `${beneficiaryId}__${date}__${safeSlot}`;
}

/** 되돌리기가 보존한 문서와 그 사유. */
export interface BulkAbsenceConflict {
  id: string;
  date: string;
  /** 'changed' = 조회 이후 상태·내용이 바뀌었다 · 'missing' = 그사이 이미 삭제됐다 */
  reason: 'changed' | 'missing';
  /** 재검증 시점의 서버 상태 (missing 이면 undefined) */
  status?: string;
}

export interface BulkAbsenceDeleteResult {
  /** **실제로** 삭제된 문서 id */
  deletedIds: string[];
  /** 보존한 문서 — 되돌리기 대상에서 벗어난 것들 */
  conflicts: BulkAbsenceConflict[];
}

/** 오프라인이라 되돌리기를 시작조차 하지 않았을 때. 재연결 후 재시도하면 풀린다. */
export class BulkAbsenceOfflineError extends Error {
  constructor() {
    super('오프라인 상태에서는 결석 되돌리기를 할 수 없습니다. 네트워크 연결 후 다시 시도해주세요.');
    this.name = 'BulkAbsenceOfflineError';
  }
}

/** Firestore Timestamp / 문자열 / Date 를 ISO 문자열로 정규화(읽기 스키마와 동일 규칙). */
function toIsoOrEmpty(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate(): Date }).toDate().toISOString();
  if (v instanceof Date) return v.toISOString();
  return '';
}

/**
 * 기간 내 평일에 결석 레코드를 일괄 생성.
 *
 * 각 평일에 대해:
 *  - 모든 템플릿 슬롯에 status: 'hidden' 레코드 생성
 *  - '기타' 슬롯에 status: 'absent', specialNote: '사유' 레코드 생성
 *
 * 기존에 기록(completed/pending_review/absent)이 있는 날은 건너뛴다.
 *
 * **하루치는 커밋 경계에서 갈리지 않는다.** 예전에는 작업 수만 세어 450에서 잘랐으므로
 * 하루의 hidden 슬롯 절반만 커밋되고 absent 레코드는 다음 커밋으로 넘어갈 수 있었다 —
 * 그 사이에 실패하면 "슬롯은 숨겨졌는데 결석 표시는 없는" 날이 남는다.
 */
export async function bulkCreateAbsenceRecords(
  orgId: string,
  userId: string,
  params: BulkAbsenceParams
): Promise<BulkAbsenceResult> {
  const { beneficiaryId, beneficiaryName, startDate, endDate, reason, templateSlots, holidays } = params;

  if (!beneficiaryId) throw new Error('이용인을 선택해주세요.');

  // 슬롯 이름이 중복되면 같은 문서 id 가 한 배치에 두 번 들어간다 — Firestore 가 거부한다.
  const slots = [...new Set(templateSlots)];

  // 1) 기간 내 평일 산출 (주말 + 공휴일 제외)
  const allDays = eachDayOfInterval({
    start: parseISO(startDate),
    end: parseISO(endDate)
  });
  const weekdays = allDays.filter(d => !isWeekend(d) && !holidays[format(d, 'yyyy-MM-dd')]);

  if (weekdays.length === 0) {
    return { createdDates: [], skippedDates: [] };
  }

  // 하루치(슬롯 수 + '기타' 1건)가 한 커밋에 안 들어가면 쪼갤 수밖에 없다 → 미리 거부한다.
  const opsPerDay = slots.length + 1;
  if (opsPerDay > MAX_OPS) {
    throw new Error(
      `하루에 만들 기록이 ${opsPerDay}건으로 한 번에 저장할 수 있는 한도(${MAX_OPS}건)를 넘습니다. 계획틀의 시간대 수를 확인해주세요.`
    );
  }

  // 2) 기존 기록 확인 — 이미 기록이 있는 날짜 건너뛰기
  const dateStrings = weekdays.map(d => format(d, 'yyyy-MM-dd'));
  const existingDates = new Set<string>();

  // Firestore 'in' 쿼리 최대 30개 제한으로 청크 분할
  const QUERY_CHUNK = 30;
  for (let i = 0; i < dateStrings.length; i += QUERY_CHUNK) {
    const chunk = dateStrings.slice(i, i + QUERY_CHUNK);
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('beneficiaryId', '==', beneficiaryId),
      where('date', 'in', chunk)
    );
    const snap = await getDocs(q);
    snap.docs.forEach(d => {
      const data = d.data();
      // completed, pending_review, absent 상태의 기록이 있으면 해당 날짜 건너뛰기
      if (data.status === 'completed' || data.status === 'pending_review' || data.status === 'absent') {
        existingDates.add(data.date as string);
      }
    });
  }

  const targetDates = dateStrings.filter(d => !existingDates.has(d));
  const skippedDates = dateStrings.filter(d => existingDates.has(d));

  if (targetDates.length === 0) {
    return { createdDates: [], skippedDates };
  }

  // 3) 하루 단위로 묶어 커밋. 하루가 경계에 걸리면 **그 앞에서** 커밋을 끊는다.
  //
  // 대량 생성 감사 요약 — 각 문서에 배치 마커를 심어 트리거가 배치당 1건으로 접게 한다.
  const auditBulk: AuditBulkMarker = {
    id: newAuditBulkId(),
    n: targetDates.length * opsPerDay,
  };

  const base = { orgId, createdBy: userId, [AUDIT_BULK_FIELD]: auditBulk };

  let batch = writeBatch(db);
  let opCount = 0;

  const flush = async () => {
    if (opCount === 0) return;
    await batch.commit();
    batch = writeBatch(db);
    opCount = 0;
  };

  for (const dateStr of targetDates) {
    // 하루치를 통째로 넣을 자리가 없으면 먼저 커밋한다 (하루가 두 커밋에 걸치지 않게)
    if (opCount > 0 && opCount + opsPerDay > MAX_OPS) await flush();

    for (const slot of slots) {
      const hiddenData: ActivityRecordFormData = {
        date: dateStr,
        beneficiaryId,
        beneficiaryName,
        timeSlot: slot,
        programCategory: '',
        startTime: '',
        endTime: '',
        status: 'hidden',
        supportContent: '',
        paymentApproved: false,
        paymentModified: false,
      };

      batch.set(doc(db, COL, absenceRecordId(beneficiaryId, dateStr, slot)), {
        ...hiddenData,
        ...base,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      opCount++;
    }

    // '기타' 슬롯에 absent 레코드 생성
    const absentData: ActivityRecordFormData = {
      date: dateStr,
      beneficiaryId,
      beneficiaryName,
      timeSlot: '기타',
      programCategory: '',
      startTime: '',
      endTime: '',
      status: 'absent',
      activityNote: `(결) ${reason}`,   // 특이사항 섹션에 결석 사유 표시
      supportContent: '',
      paymentApproved: false,
      paymentModified: false,
    };

    batch.set(doc(db, COL, absenceRecordId(beneficiaryId, dateStr, null)), {
      ...absentData,
      specialNote: reason,
      ...base,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    opCount++;
  }

  await flush();

  // 새 문서는 월 델타 동기화가 watermark 로 잡지만, 메모리 TTL 캐시(60초)는 직접 깨워야
  // 화면이 바로 갱신된다.
  localCache.invalidatePrefix('activityRecords_');

  return { createdDates: targetDates, skippedDates };
}

/**
 * 특정 날짜들의 이용인 결석(hidden + absent) 레코드를 일괄 삭제 (되돌리기).
 *
 * ## 삭제 시점에 다시 확인한다
 *
 * 예전에는 쿼리 → 메모리에서 상태 필터 → **id 만으로** `writeBatch.delete` 였다. 조회와
 * 삭제 사이에 다른 사용자가 그 슬롯에 실제 활동을 입력해 `completed` 로 바꿔도, 클라이언트
 * `writeBatch` 에는 precondition 이 없으므로 **그 기록까지 지웠다.** 반환값도 조회 시점
 * 건수라 화면은 "N건 되돌려졌습니다"라고 말했다.
 *
 * 이제 `updateActivityRecord` 와 같은 방식으로 트랜잭션 안에서 재읽기해 상태와 `updatedAt`
 * 을 대조하고, 어긋난 문서는 **보존**한 뒤 결과에 충돌로 표시한다. 클라이언트 트랜잭션은
 * 쿼리를 못 하므로 조회는 밖에서, 검증·삭제만 안에서 한다.
 *
 * @throws {BulkAbsenceOfflineError} 오프라인 — 트랜잭션이 동작하지 않으므로 시작하지 않는다
 */
export async function bulkDeleteAbsenceRecords(
  orgId: string,
  beneficiaryId: string,
  dates: string[]
): Promise<BulkAbsenceDeleteResult> {
  if (dates.length === 0) return { deletedIds: [], conflicts: [] };

  // 트랜잭션은 오프라인에서 동작하지 않는다. 조용히 성공으로 보이게 두지 않는다.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new BulkAbsenceOfflineError();
  }

  /** 조회 시점의 상태 — 트랜잭션 안에서 이 값과 대조한다. */
  const candidates: { ref: DocumentReference; id: string; date: string; seenUpdatedAt: string }[] = [];

  // Firestore 'in' 쿼리로 대상 레코드 조회
  const QUERY_CHUNK = 30;
  for (let i = 0; i < dates.length; i += QUERY_CHUNK) {
    const chunk = dates.slice(i, i + QUERY_CHUNK);
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('beneficiaryId', '==', beneficiaryId),
      where('date', 'in', chunk),
      orderBy('date')
    );
    const snap = await getDocs(q);
    snap.docs.forEach(d => {
      const data = d.data();
      // hidden 또는 absent 상태만 삭제 대상
      if (REVERTIBLE.has(data.status as string)) {
        candidates.push({
          ref: d.ref,
          id: d.id,
          date: String(data.date ?? ''),
          seenUpdatedAt: toIsoOrEmpty(data.updatedAt),
        });
      }
    });
  }

  if (candidates.length === 0) return { deletedIds: [], conflicts: [] };

  const deletedIds: string[] = [];
  const conflicts: BulkAbsenceConflict[] = [];

  for (let i = 0; i < candidates.length; i += VERIFY_CHUNK) {
    const chunk = candidates.slice(i, i + VERIFY_CHUNK);

    // 트랜잭션은 재시도될 수 있으므로 결과를 **안에서 만들어 돌려받는다** (밖의 배열에
    // 직접 밀어 넣으면 재시도마다 중복으로 쌓인다).
    const outcome = await runTransaction(db, async (tx) => {
      const deleted: string[] = [];
      const kept: BulkAbsenceConflict[] = [];

      // 트랜잭션은 모든 읽기를 쓰기보다 먼저 끝내야 한다 — 읽기를 한꺼번에 모은다.
      const snaps = await Promise.all(chunk.map(c => tx.get(c.ref)));

      snaps.forEach((snap, j) => {
        const c = chunk[j];
        if (!snap.exists()) {
          kept.push({ id: c.id, date: c.date, reason: 'missing' });
          return;
        }
        const data = snap.data();
        const status = String(data?.status ?? '');
        const serverUpdatedAt = toIsoOrEmpty(data?.updatedAt);

        // 상태가 되돌리기 대상에서 벗어났거나, 그사이 내용이 바뀌었으면 보존한다.
        const changed = !REVERTIBLE.has(status)
          || (!!serverUpdatedAt && !!c.seenUpdatedAt && serverUpdatedAt !== c.seenUpdatedAt);
        if (changed) {
          kept.push({ id: c.id, date: c.date, reason: 'changed', status });
          return;
        }

        tx.delete(c.ref);
        deleted.push(c.id);
      });

      return { deleted, kept };
    });

    deletedIds.push(...outcome.deleted);
    conflicts.push(...outcome.kept);
  }

  // 월 델타 캐시에서 **실제로 지운 id 만** 뺀다 — 조회 건수 기준으로 빼면 보존한 문서가
  // 캐시에서 사라져 화면에서만 없어진 것처럼 보인다.
  const byMonth = new Map<string, string[]>();
  for (const id of deletedIds) {
    const date = candidates.find(c => c.id === id)?.date ?? '';
    const ym = date.slice(0, 7);
    if (ym.length !== 7) continue;
    byMonth.set(ym, [...(byMonth.get(ym) ?? []), id]);
  }
  for (const [ym, ids] of byMonth) {
    await removeIds(COL, orgId, ym, ids);
  }
  // 캐시에서 뺀 뒤에 무효화해야, 무효화가 깨운 재동기화가 갱신된 캐시를 읽는다.
  localCache.invalidatePrefix('activityRecords_');

  return { deletedIds, conflicts };
}
