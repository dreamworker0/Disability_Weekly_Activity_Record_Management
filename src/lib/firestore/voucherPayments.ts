import {
  collection, getDocs, doc, writeBatch, query, where, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import type { VoucherPayment, VoucherPaymentRow } from '../../types/voucherPayment';
import { VoucherPaymentSchema, VoucherPaymentRowSchema } from '../../types/voucherPayment';
import { type VoucherRow, getRowYearMonth } from '../../utils/voucherParserUtils';
import { logger } from '../logger';
import { createDocParser } from './parseDoc';
import { AUDIT_BULK_FIELD, newAuditBulkId, type AuditBulkMarker } from '../auditBulk';

const COL = 'voucherPayments';
const BATCH_LIMIT = 450; // Firestore writeBatch 상한(500) 여유
const UPLOAD_BATCH_SIZE = 250; // 미리보기 업로드 청크 크기(기존 모달 동작 유지)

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
  // 감사 트리거(auditDataWrite)가 문서마다 깨어나 accessLogs 를 폭증시키지 않게 배치 마커를
  // 심는다 — 업로드 한 번이 로그 1건으로 요약된다. 청크가 나뉘어도 같은 마커를 공유하므로
  // 배치 전체가 1건이다.
  const auditBulk: AuditBulkMarker = { id: newAuditBulkId(), n: validRows.length };
  let count = 0;
  for (let i = 0; i < validRows.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const row of validRows.slice(i, i + BATCH_LIMIT)) {
      batch.set(doc(collection(db, COL)), {
        ...row,
        orgId,
        uploadedBy: uid,
        uploadedAt: now,
        [AUDIT_BULK_FIELD]: auditBulk,
      });
      count++;
    }
    await batch.commit();
  }
  return count;
}

/**
 * 엑셀 미리보기 행(VoucherRow)을 청크 배치로 저장한다.
 * VoucherUploadModal 의 직접 writeBatch 저장을 도메인 계층으로 옮긴 것으로,
 * 필드 형상(orgId·행별 yearMonth·row 스프레드)·uploadedBy(사용자 이름)·createdAt 을
 * 기존 동작 그대로 보존한다. (VoucherPaymentRow 로의 형상 통일은 ADR-0003 별도 과제.)
 */
export async function saveVoucherRows(
  orgId: string,
  rows: VoucherRow[],
  opts: { uploadedBy: string; fallbackYearMonth: string }
): Promise<number> {
  let count = 0;
  // 위 uploadVoucherPayments 와 같은 이유 — 업로드 한 번을 감사 로그 1건으로 요약한다.
  const auditBulk: AuditBulkMarker = { id: newAuditBulkId(), n: rows.length };
  const totalChunks = Math.ceil(rows.length / UPLOAD_BATCH_SIZE);
  for (let i = 0; i < rows.length; i += UPLOAD_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const row of rows.slice(i, i + UPLOAD_BATCH_SIZE)) {
      // ...row 를 먼저 펼치고 서버 확정 필드로 덮어쓴다 — 행에 orgId/yearMonth 등이
      // 섞여 들어와도 조직 격리 필드를 위조할 수 없게 한다(교차 조직 오염 방어).
      batch.set(doc(collection(db, COL)), {
        ...row,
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

