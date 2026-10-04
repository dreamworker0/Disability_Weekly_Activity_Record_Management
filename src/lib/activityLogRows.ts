import type { ActivityRecord } from '../types/activityRecord';
import type { ClassMatching } from '../types/classMatching';
import type { User } from '../types/user';

/** 기록 관리 › 활동기록 조회 탭의 한 줄 */
export interface ActivityLogRow {
  id: string;
  beneficiaryName: string;
  date: string;
  startTime: string;
  endTime: string;
  /** 프로그램명. 결석이면 '결석', 미지정이면 '' */
  program: string;
  isAbsent: boolean;
  /** 실제 제공인력 — 대체인력 › 일일 대체인력 › 반 매칭 담당자 순. 알 수 없으면 '' */
  staffName: string;
  content: string;
}

/**
 * 원본 활동기록을 「사람이 읽을 수 있는」 조회 행으로 가공한다.
 * - 숨김(hidden, 삭제한 시간대)·'기타'(일일 메모/대체인력 보관용) 문서는 활동이 아니므로 뺀다.
 * - 프로그램도 내용도 없는 빈 껍데기(추가만 하고 채우지 않은 시간대)도 뺀다.
 * - 제공인력은 월별 기록지(computeDailyRow)와 같은 우선순위로 정한다.
 */
export function buildActivityLogRows(
  records: ActivityRecord[],
  classMatchings: ClassMatching[],
  members: User[],
): ActivityLogRow[] {
  const memberName = new Map(members.map(m => [m.id, m.name]));
  const assignedStaff = new Map<string, string>();
  classMatchings.forEach(m => {
    const name = (m.staffId && memberName.get(m.staffId)) || m.staffNameOverride || '';
    if (m.beneficiaryId && name) assignedStaff.set(m.beneficiaryId, name);
  });

  // (이용자, 날짜) → 그날 '기타' 문서에 지정한 대체인력
  const dailySubstitute = new Map<string, string>();
  records.forEach(r => {
    if (r.timeSlot !== '기타' || r.status === 'hidden') return;
    const names = [r.substituteStaffName, r.substituteStaffNameOverride].filter(Boolean).join(', ');
    if (names) dailySubstitute.set(`${r.beneficiaryId}|${r.date}`, names);
  });

  const rows: ActivityLogRow[] = [];
  records.forEach(r => {
    if (r.status === 'hidden' || r.timeSlot === '기타') return;
    const isAbsent = r.status === 'absent';
    const content = isAbsent
      ? r.specialNote || ''
      : r.supportContent || r.activityContent || r.activityNote || r.observationNote || r.specialNote || '';
    const program = isAbsent ? '결석' : r.programCategory;
    if (!program && !content) return;

    rows.push({
      id: r.id,
      beneficiaryName: r.beneficiaryName,
      date: r.date,
      startTime: r.startTime || '',
      endTime: r.endTime || '',
      program,
      isAbsent,
      staffName: r.substituteStaffName
        || dailySubstitute.get(`${r.beneficiaryId}|${r.date}`)
        || assignedStaff.get(r.beneficiaryId)
        || '',
      content,
    });
  });

  return rows.sort((a, b) =>
    a.date.localeCompare(b.date)
    || a.beneficiaryName.localeCompare(b.beneficiaryName)
    || a.startTime.localeCompare(b.startTime));
}
