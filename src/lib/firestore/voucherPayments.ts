import {
  collection, getDocs, doc, writeBatch, query, where, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import type { VoucherPayment } from '../../types/voucherPayment';
import { VoucherPaymentSchema } from '../../types/voucherPayment';
import { type VoucherRow, getRowYearMonth } from '../../utils/voucherParserUtils';
import { voucherFingerprint } from '../../utils/voucherFingerprint';
import { logger } from '../logger';
import { createDocParser } from './parseDoc';
import { AUDIT_BULK_FIELD, newAuditBulkId, type AuditBulkMarker } from '../auditBulk';

const COL = 'voucherPayments';
const UPLOAD_BATCH_SIZE = 250; // 미리보기 업로드 청크 크기 (Firestore writeBatch 상한 500 여유)

// 모든 필드 변환·검증·폴백(Timestamp→ISO, 레거시 필드명 흡수, 엑셀 시리얼 처리 등)은
// VoucherPaymentSchema 가 담당한다.
const fromDoc = createDocParser(VoucherPaymentSchema, 'VoucherPayment');

type SaveOptions = { uploadedBy: string; fallbackYearMonth: string };

/**
 * 업로드할 행을 저장될 문서 모양으로 바꾸고, 이미 저장된 같은 결제를 걸러 낸다.
 * (saveVoucherRows 와 countVoucherRowDuplicates 가 같은 기준을 쓰도록 한 곳에 둔다.)
 *
 * 행이 들어갈 달의 기존 문서를 먼저 읽어 내용 지문(voucherFingerprint)이 같은 행을 뺀다.
 * 개수 기준이라, 파일 안에 같은 행이 둘이고 저장된 게 하나면 하나만 새 결제로 본다.
 * 기존 문서를 못 읽으면 예외를 그대로 던진다 — 중복 확인 없이 저장하지 않는다.
 */
async function splitNewVoucherRows(orgId: string, rows: VoucherRow[], opts: SaveOptions) {
  // ...row 를 먼저 펼치고 서버 확정 필드로 덮어쓴다 — 행에 orgId/yearMonth 등이
  // 섞여 들어와도 조직 격리 필드를 위조할 수 없게 한다(교차 조직 오염 방어).
  const docs = rows.map(row => ({
    ...row,
    totalMinutes: Math.round((row.usedHours ?? 0) * 60),
    orgId,
    yearMonth: getRowYearMonth(row, opts.fallbackYearMonth),
    uploadedBy: opts.uploadedBy,
  }));

  // 들어갈 달마다 이미 저장된 결제의 지문 개수를 센다.
  const remaining = new Map<string, number>();
  const months = [...new Set(docs.map(d => d.yearMonth))];
  const existingByMonth = await Promise.all(months.map(ym => getVoucherPaymentsByYearMonth(orgId, ym)));
  existingByMonth.flat().forEach(v => {
    const fp = voucherFingerprint(v);
    remaining.set(fp, (remaining.get(fp) ?? 0) + 1);
  });

  const newDocs = docs.filter(d => {
    // 저장될 모양 그대로 스키마를 거쳐야 기존 문서(스키마로 읽은 값)와 같은 기준으로 비교된다.
    // 정규화에 실패한 행은 비교할 수 없으므로 중복이 아닌 것으로 보고 저장한다(누락보다 낫다).
    const parsed = VoucherPaymentSchema.safeParse(d);
    if (!parsed.success) return true;
    const fp = voucherFingerprint(parsed.data);
    const n = remaining.get(fp) ?? 0;
    if (n === 0) return true;
    remaining.set(fp, n - 1);
    return false;
  });
  return { newDocs, duplicateCount: docs.length - newDocs.length };
}

/**
 * 저장하기 전에, 업로드할 행 중 이미 저장된 결제가 몇 건인지 센다(쓰기 없음).
 * 업로드 창이 "이미 저장된 결제가 있습니다" 확인 창을 띄울지 정하는 데 쓴다.
 */
export async function countVoucherRowDuplicates(
  orgId: string,
  rows: VoucherRow[],
  opts: SaveOptions
): Promise<{ newCount: number; duplicateCount: number }> {
  const { newDocs, duplicateCount } = await splitNewVoucherRows(orgId, rows, opts);
  return { newCount: newDocs.length, duplicateCount };
}

/**
 * 엑셀 미리보기 행(VoucherRow)을 청크 배치로 저장한다.
 *
 * 파서 산출물의 필드명이 정본(VoucherPayment)과 같으므로 행을 그대로 펼친다(ADR-0003).
 * 시간은 정본 `totalMinutes`(분)로 기록하고, `usedHours`(시간)도 함께 남긴다 — 이 변경 이전
 * 버전으로 롤백해도 그 버전이 읽는 필드가 비지 않게 하기 위해서다.
 *
 * **이미 저장된 같은 결제는 건너뛴다.** 같은 엑셀(또는 기간이 겹치는 엑셀)을 다시 올리면 결제가
 * 두 벌 저장돼 월 합계·대조에 두 번 잡혔다(2026-10 확인: 302건). 업로드 창은 저장 전에
 * countVoucherRowDuplicates 로 확인 창을 띄우지만, 그 사이 다른 업로드가 끼어들 수 있으므로
 * 저장할 때 다시 확인한다. 기존 문서를 못 읽으면 저장하지 않고 실패한다.
 */
export async function saveVoucherRows(
  orgId: string,
  rows: VoucherRow[],
  opts: SaveOptions
): Promise<{ saved: number; skipped: number }> {
  const { newDocs: toSave, duplicateCount: skipped } = await splitNewVoucherRows(orgId, rows, opts);
  if (skipped > 0) logger.info(`[voucherPayments] saveVoucherRows: 이미 저장된 ${skipped}건 건너뜀`);

  // 감사 트리거(functions/src/triggers/auditDataWrite.ts)가 문서마다 깨어나 accessLogs 를
  // 폭증시키지 않게 배치 마커를 심는다 — 업로드 한 번이 로그 1건으로 요약된다.
  // 청크가 나뉘어도 같은 마커를 공유하므로 배치 전체가 1건이다.
  const auditBulk: AuditBulkMarker = { id: newAuditBulkId(), n: toSave.length };
  const totalChunks = Math.ceil(toSave.length / UPLOAD_BATCH_SIZE);
  for (let i = 0; i < toSave.length; i += UPLOAD_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const d of toSave.slice(i, i + UPLOAD_BATCH_SIZE)) {
      batch.set(doc(collection(db, COL)), {
        ...d,
        createdAt: serverTimestamp(),
        [AUDIT_BULK_FIELD]: auditBulk,
      });
    }
    logger.info(`[voucherPayments] saveVoucherRows: 청크 ${Math.floor(i / UPLOAD_BATCH_SIZE) + 1}/${totalChunks} 커밋`);
    await batch.commit();
  }
  return { saved: toSave.length, skipped };
}

/**
 * 지정한 결제 건들을 청크 배치로 삭제한다.
 *
 * 월 전체 삭제와 같은 경로를 쓰되, 삭제 대상을 호출자가 고른 id 로 좁힌다.
 * 잘못 올라간 몇 건만 지우고 다시 올리는 정정 작업에서 그 달 전체를
 * 재업로드하지 않아도 되게 하는 것이 목적이다.
 *
 * 대상 문서의 orgId 검증은 rules(`canWriteMenu(resource.data.orgId, 'vouchers')`)가
 * 담당한다 — 타 기관 문서 id 를 섞어 보내면 그 배치가 통째로 거부된다.
 */
export async function deleteVoucherPaymentsByIds(ids: string[]): Promise<number> {
  // 중복 id 가 섞이면 같은 배치에 같은 문서가 두 번 들어가 커밋이 거부되므로 미리 제거한다.
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const totalChunks = Math.ceil(uniqueIds.length / UPLOAD_BATCH_SIZE);
  for (let i = 0; i < uniqueIds.length; i += UPLOAD_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const id of uniqueIds.slice(i, i + UPLOAD_BATCH_SIZE)) {
      batch.delete(doc(db, COL, id));
    }
    logger.info(`[voucherPayments] deleteVoucherPaymentsByIds: 청크 ${Math.floor(i / UPLOAD_BATCH_SIZE) + 1}/${totalChunks} 커밋`);
    await batch.commit();
  }
  return uniqueIds.length;
}

/** 월별 바우처 결제 조회 (yearMonth 필드 기준) */
export async function getVoucherPaymentsByYearMonth(orgId: string, yearMonth: string): Promise<VoucherPayment[]> {
  try {
    const q = query(
      collection(db, COL),
      where('orgId', '==', orgId),
      where('yearMonth', '==', yearMonth)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => fromDoc(d.id, d.data()));
  } catch (error) {
    logger.error('[voucherPayments] getVoucherPaymentsByYearMonth error:', error);
    throw error;
  }
}

