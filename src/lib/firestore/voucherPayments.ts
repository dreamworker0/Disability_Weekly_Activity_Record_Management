import {
  collection, getDocs, doc, writeBatch, query, where, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import type { VoucherPayment, VoucherPaymentRow } from '../../types/voucherPayment';
import { VoucherPaymentSchema, VoucherPaymentRowSchema } from '../../types/voucherPayment';
import { logger } from '../logger';
import { createDocParser } from './parseDoc';

const COL = 'voucherPayments';
const BATCH_LIMIT = 450; // Firestore writeBatch 상한(500) 여유

// 모든 필드 변환·검증·폴백(Timestamp→ISO, 엑셀 시리얼 처리 등)은 VoucherPaymentSchema 가 담당한다.
const fromDoc = createDocParser(VoucherPaymentSchema, 'VoucherPayment');

/** 엑셀 업로드: 행 배열을 검증 후 청크 배치로 일괄 저장 */
export async function uploadVoucherPayments(
  orgId: string, uid: string, rows: VoucherPaymentRow[]
): Promise<number> {
  // 각 행을 스키마로 정규화·검증(엑셀 시리얼/타입 보정 포함)한 뒤 저장한다.
  const validRows = rows.map((row) => {
    const parsed = VoucherPaymentRowSchema.safeParse(row);
    return parsed.success ? parsed.data : null;
  }).filter((r): r is VoucherPaymentRow => r !== null);

  const skipped = rows.length - validRows.length;
  if (skipped > 0) {
    logger.warn(`[voucherPayments] uploadVoucherPayments: ${skipped}건 검증 실패로 제외됨`);
  }

  const now = serverTimestamp();
  let count = 0;
  for (let i = 0; i < validRows.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const row of validRows.slice(i, i + BATCH_LIMIT)) {
      batch.set(doc(collection(db, COL)), {
        ...row,
        orgId,
        uploadedBy: uid,
        uploadedAt: now,
      });
      count++;
    }
    await batch.commit();
  }
  return count;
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

