import {
  collection, getDocs, doc, writeBatch, query, where, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import type { VoucherPayment } from '../../types/voucherPayment';
import { VoucherPaymentSchema } from '../../types/voucherPayment';
import { type VoucherRow, getRowYearMonth } from '../../utils/voucherParserUtils';
import { logger } from '../logger';
import { createDocParser } from './parseDoc';
import { AUDIT_BULK_FIELD, newAuditBulkId, type AuditBulkMarker } from '../auditBulk';

const COL = 'voucherPayments';
const UPLOAD_BATCH_SIZE = 250; // 미리보기 업로드 청크 크기 (Firestore writeBatch 상한 500 여유)

// 모든 필드 변환·검증·폴백(Timestamp→ISO, 레거시 필드명 흡수, 엑셀 시리얼 처리 등)은
// VoucherPaymentSchema 가 담당한다.
const fromDoc = createDocParser(VoucherPaymentSchema, 'VoucherPayment');

/**
 * 엑셀 미리보기 행(VoucherRow)을 청크 배치로 저장한다.
 *
 * 파서 산출물의 필드명이 정본(VoucherPayment)과 같으므로 행을 그대로 펼친다(ADR-0003).
 * 시간은 정본 `totalMinutes`(분)로 기록하고, `usedHours`(시간)도 함께 남긴다 — 이 변경 이전
 * 버전으로 롤백해도 그 버전이 읽는 필드가 비지 않게 하기 위해서다.
 */
export async function saveVoucherRows(
  orgId: string,
  rows: VoucherRow[],
  opts: { uploadedBy: string; fallbackYearMonth: string }
): Promise<number> {
  let count = 0;
  // 감사 트리거(functions/src/triggers/auditDataWrite.ts)가 문서마다 깨어나 accessLogs 를
  // 폭증시키지 않게 배치 마커를 심는다 — 업로드 한 번이 로그 1건으로 요약된다.
  // 청크가 나뉘어도 같은 마커를 공유하므로 배치 전체가 1건이다.
  const auditBulk: AuditBulkMarker = { id: newAuditBulkId(), n: rows.length };
  const totalChunks = Math.ceil(rows.length / UPLOAD_BATCH_SIZE);
  for (let i = 0; i < rows.length; i += UPLOAD_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const row of rows.slice(i, i + UPLOAD_BATCH_SIZE)) {
      // ...row 를 먼저 펼치고 서버 확정 필드로 덮어쓴다 — 행에 orgId/yearMonth 등이
      // 섞여 들어와도 조직 격리 필드를 위조할 수 없게 한다(교차 조직 오염 방어).
      batch.set(doc(collection(db, COL)), {
        ...row,
        totalMinutes: Math.round((row.usedHours ?? 0) * 60),
        orgId,
        yearMonth: getRowYearMonth(row, opts.fallbackYearMonth),
        uploadedBy: opts.uploadedBy,
        createdAt: serverTimestamp(),
        [AUDIT_BULK_FIELD]: auditBulk,
      });
      count++;
    }
    logger.info(`[voucherPayments] saveVoucherRows: 청크 ${Math.floor(i / UPLOAD_BATCH_SIZE) + 1}/${totalChunks} 커밋`);
    await batch.commit();
  }
  return count;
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

