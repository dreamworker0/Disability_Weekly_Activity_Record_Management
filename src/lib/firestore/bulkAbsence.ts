/**
 * 연속 결석 일괄 등록/삭제를 위한 Firestore 배치 함수.
 *
 * 이용인이 여행, 입원, 가족행사 등으로 여러 날 연속 출석하지 못할 때,
 * 관리자가 한 번의 입력으로 기간 내 평일에 결석 레코드를 일괄 생성/삭제한다.
 */
import {
  collection, doc, getDocs, writeBatch,
  query, where, orderBy, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import { eachDayOfInterval, format, isWeekend, parseISO } from 'date-fns';
import type { ActivityRecordFormData } from '../../types/activityRecord';
import { AUDIT_BULK_FIELD, newAuditBulkId, type AuditBulkMarker } from '../auditBulk';

const COL = 'activityRecords';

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
 * 기간 내 평일에 결석 레코드를 일괄 생성.
 *
 * 각 평일에 대해:
 *  - 모든 템플릿 슬롯에 status: 'hidden' 레코드 생성
 *  - '기타' 슬롯에 status: 'absent', specialNote: '사유' 레코드 생성
 *
 * 기존에 기록(completed/pending_review/absent)이 있는 날은 건너뛴다.
 */
export async function bulkCreateAbsenceRecords(
  orgId: string,
  userId: string,
  params: BulkAbsenceParams
): Promise<BulkAbsenceResult> {
  const { beneficiaryId, beneficiaryName, startDate, endDate, reason, templateSlots, holidays } = params;

  // 1) 기간 내 평일 산출 (주말 + 공휴일 제외)
  const allDays = eachDayOfInterval({
    start: parseISO(startDate),
    end: parseISO(endDate)
  });
  const weekdays = allDays.filter(d => !isWeekend(d) && !holidays[format(d, 'yyyy-MM-dd')]);

  if (weekdays.length === 0) {
    return { createdDates: [], skippedDates: [] };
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

  // 3) Firestore writeBatch로 일괄 생성 (최대 500 ops per batch)
  const MAX_OPS = 450; // 안전 마진
  let opCount = 0;
  let batch = writeBatch(db);

  // 대량 생성 감사 요약 — 각 문서에 배치 마커를 심어 트리거가 배치당 1건으로 접게 한다.
  // 날짜마다 (템플릿 슬롯 수 + '기타' 슬롯 1) 개의 레코드를 만든다.
  const auditBulk: AuditBulkMarker = {
    id: newAuditBulkId(),
    n: targetDates.length * (templateSlots.length + 1),
  };

  for (const dateStr of targetDates) {
    // 각 템플릿 슬롯에 hidden 레코드 생성
    for (const slot of templateSlots) {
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

      const ref = doc(collection(db, COL));
      batch.set(ref, {
        ...hiddenData,
        orgId,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        [AUDIT_BULK_FIELD]: auditBulk,
      });
      opCount++;

      if (opCount >= MAX_OPS) {
        await batch.commit();
        batch = writeBatch(db);
        opCount = 0;
      }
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

    const absentRef = doc(collection(db, COL));
    batch.set(absentRef, {
      ...absentData,
      specialNote: reason,
      orgId,
      createdBy: userId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      [AUDIT_BULK_FIELD]: auditBulk,
    });
    opCount++;

    if (opCount >= MAX_OPS) {
      await batch.commit();
      batch = writeBatch(db);
      opCount = 0;
    }
  }

  // 남은 배치 커밋
  if (opCount > 0) {
    await batch.commit();
  }

  return { createdDates: targetDates, skippedDates };
}

/**
 * 특정 날짜들의 이용인 결석(hidden + absent) 레코드를 일괄 삭제 (되돌리기).
 *
 * 해당 날짜의 hidden과 absent 상태 레코드만 삭제한다.
 * completed/pending_review 상태의 기록은 삭제하지 않는다.
 */
export async function bulkDeleteAbsenceRecords(
  orgId: string,
  beneficiaryId: string,
  dates: string[]
): Promise<number> {
  if (dates.length === 0) return 0;

  const idsToDelete: string[] = [];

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
      // hidden 또는 absent 상태만 삭제
      if (data.status === 'hidden' || data.status === 'absent') {
        idsToDelete.push(d.id);
      }
    });
  }

  if (idsToDelete.length === 0) return 0;

  // writeBatch로 일괄 삭제
  const MAX_OPS = 450;
  for (let i = 0; i < idsToDelete.length; i += MAX_OPS) {
    const chunk = idsToDelete.slice(i, i + MAX_OPS);
    const batch = writeBatch(db);
    chunk.forEach(id => batch.delete(doc(db, COL, id)));
    await batch.commit();
  }

  return idsToDelete.length;
}
