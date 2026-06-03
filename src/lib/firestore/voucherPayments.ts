import {
  collection, getDocs, addDoc, query, where, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import type { VoucherPayment, VoucherPaymentRow } from '../../types/voucherPayment';
import { VoucherPaymentSchema } from '../../types/voucherPayment';
import { logger } from '../logger';

const COL = 'voucherPayments';

// 모든 필드 변환·검증·폴백(Timestamp→ISO, 엑셀 시리얼 처리 등)은 VoucherPaymentSchema 가 담당한다.
function fromDoc(id: string, data: Record<string, unknown>): VoucherPayment {
  const parsed = VoucherPaymentSchema.safeParse({ ...data, id });
  if (!parsed.success) {
    logger.error(`[Zod Validation Error] VoucherPayment ID: ${id}`, parsed.error.format());
    return VoucherPaymentSchema.parse({ id });
  }
  return parsed.data;
}

/** 엑셀 업로드: 행 배열을 일괄 저장 */
export async function uploadVoucherPayments(
  orgId: string, uid: string, rows: VoucherPaymentRow[]
): Promise<number> {
  const now = serverTimestamp();
  let count = 0;
  for (const row of rows) {
    await addDoc(collection(db, COL), {
      ...row,
      orgId,
      uploadedBy: uid,
      uploadedAt: now,
    });
    count++;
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

