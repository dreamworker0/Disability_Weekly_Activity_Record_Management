import type { ActivityRecordFormData } from '../../types/activityRecord';

/**
 * 활동기록 일괄 업로드 엑셀의 [상태] 열에 쓸 수 있는 값.
 * - 완료: 그 시간대를 실제로 진행 (기본값)
 * - 결석: 그 날 하루 전체 결석
 * - 미참여: 계획에는 있으나 그 시간대는 진행하지 않음 (늦은 등원·조퇴 등) → 기록지에서 그 슬롯 제거
 */
export const BULK_STATUS_ABSENT = '결석';
export const BULK_STATUS_NOT_PARTICIPATED = '미참여';
export const BULK_UPLOAD_STATUSES = ['완료', BULK_STATUS_ABSENT, BULK_STATUS_NOT_PARTICIPATED];

/** 엑셀 한 행을 이용자·직원 매칭까지 끝낸 중간 표현 */
export interface BulkRecordRow {
  beneficiaryId: string;
  beneficiaryName: string;
  /** 'YYYY-MM-DD' */
  date: string;
  timeSlot: string;
  /** 그 시간대에 실제 진행한 프로그램명 (없으면 '') */
  program: string;
  /** 'HH:mm' — 비우면 출력 시 계획 시간이 적용된다 */
  startTime: string;
  endTime: string;
  /** 상태='결석' */
  isAbsent: boolean;
  /** 상태='미참여' */
  isNotParticipated: boolean;
  /** 등록 직원으로 매칭된 대체인력 ID */
  subIds: string[];
  /** 위 ID에 대응하는 이름 */
  subNames: string[];
  /** 미등록(퇴사자 등) 대체인력 이름 — substituteStaffNameOverride 로 저장 */
  subOverrides: string[];
  /** 특이사항 (같은 날 여러 행에 있으면 합쳐서 하루 단위로 저장) */
  note: string;
}

/**
 * 엑셀 행들을 (날짜 + 이용자)로 묶어 출력 모델에 맞는 활동기록으로 변환한다. (순수 함수)
 *
 * - 결석일: `status: 'absent'` 1건 (사유는 specialNote) → 하루 전체 결석 처리
 * - 미참여 슬롯: `status: 'hidden'` 기록 → 계획에 있던 슬롯을 기록지·시간 계산에서 제외한다.
 *   기록이 아예 없으면 계획값이 그대로 표시되므로("미변경"), 슬롯을 없애려면 이 기록이 반드시 필요하다.
 *   (일별 편집화면의 슬롯 삭제(useActivityRecordModal.handleSlotDelete)와 같은 표현)
 * - 그 외: 슬롯별 `status: 'completed'` 기록 + 하루 종합 특이사항·대체인력은 '기타' 기록에 저장
 *
 * 엑셀 행 순서를 보존한다(같은 날 안에서도 행 순서 유지).
 */
export function buildActivityRecordsFromBulkRows(rows: BulkRecordRow[]): ActivityRecordFormData[] {
  const groups = new Map<string, BulkRecordRow[]>();
  rows.forEach(r => {
    const key = `${r.date}__${r.beneficiaryId}`;
    const arr = groups.get(key) || [];
    arr.push(r);
    groups.set(key, arr);
  });

  const records: ActivityRecordFormData[] = [];

  for (const group of groups.values()) {
    const first = group[0];
    const notes = Array.from(new Set(group.map(r => r.note).filter(Boolean)));
    const noteText = notes.join(' / ');
    const dayAbsent = group.some(r => r.isAbsent);

    // 일일 대체인력 = 그날 행들에 적힌 대체인력의 합집합.
    // 활동기록 모달·읽기전용 화면·월별 기록지의 서비스제공자 칸은 모두 '기타'(일일) 기록의
    // 대체인력만 읽으므로, 슬롯 기록뿐 아니라 '기타' 기록에도 반드시 함께 저장해야 한다.
    const daySubIds = Array.from(new Set(group.flatMap(r => r.subIds)));
    const daySubNames = Array.from(new Set(group.flatMap(r => r.subNames)));
    const daySubOverrides = Array.from(new Set(group.flatMap(r => r.subOverrides)));
    const hasDaySub = daySubIds.length > 0 || daySubOverrides.length > 0;
    const daySubFields = {
      substituteStaffId: daySubIds.length > 0 ? daySubIds.join(', ') : null,
      substituteStaffName: daySubNames.length > 0 ? daySubNames.join(', ') : null,
      substituteStaffNameOverride: daySubOverrides.length > 0 ? daySubOverrides.join(', ') : null,
    };

    if (dayAbsent) {
      records.push({
        beneficiaryId: first.beneficiaryId,
        beneficiaryName: first.beneficiaryName,
        date: first.date,
        timeSlot: '기타',
        programCategory: '',
        supportContent: '',
        specialNote: noteText || '결석',
        ...daySubFields,
        status: 'absent',
        paymentApproved: false,
        paymentModified: false,
      });
      continue;
    }

    group.forEach(r => {
      // 미참여 → 프로그램명이 남아 있어도 무시하고 그 슬롯을 숨긴다 (상태가 우선).
      // 시간도 비워 둔다: hidden 은 어차피 시간 계산에서 제외되고, 남겨두면 복원 시 오해를 준다.
      if (r.isNotParticipated) {
        records.push({
          beneficiaryId: r.beneficiaryId,
          beneficiaryName: r.beneficiaryName,
          date: r.date,
          timeSlot: r.timeSlot,
          programCategory: '',
          supportContent: '',
          startTime: '',
          endTime: '',
          status: 'hidden',
          paymentApproved: false,
          paymentModified: false,
        });
        return;
      }
      if (!r.program) return;
      records.push({
        beneficiaryId: r.beneficiaryId,
        beneficiaryName: r.beneficiaryName,
        date: r.date,
        timeSlot: r.timeSlot,
        programCategory: r.program,
        supportContent: '',
        // 시간을 비우면 출력 시 계획(활동계획) 시간이 자동 적용됨
        startTime: r.startTime || null,
        endTime: r.endTime || null,
        substituteStaffId: r.subIds.length > 0 ? r.subIds.join(', ') : null,
        substituteStaffName: [...r.subNames, ...r.subOverrides].join(', ') || null,
        status: 'completed',
        paymentApproved: false,
        paymentModified: false,
      });
    });

    // 하루 종합 특이사항 → '기타' 기록의 activityNote (출력지 특이사항 칸)
    // 특이사항이 없어도 대체인력이 있으면 '기타' 기록을 만들어야 화면·출력지에 반영된다.
    if (noteText || hasDaySub) {
      records.push({
        beneficiaryId: first.beneficiaryId,
        beneficiaryName: first.beneficiaryName,
        date: first.date,
        timeSlot: '기타',
        programCategory: '',
        supportContent: '',
        activityNote: noteText || null,
        ...daySubFields,
        status: 'completed',
        paymentApproved: false,
        paymentModified: false,
      });
    }
  }

  return records;
}
