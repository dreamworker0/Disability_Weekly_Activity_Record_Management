import { useState, useMemo } from 'react';
import { planCommonProgramInsert } from '../../lib/commonProgramInsert';
import { addActivityRecord, updateActivityRecord, deleteActivityRecord } from '../../lib/firestore/activityRecords';
import { addProgramChangeLog } from '../../lib/firestore/programChangeLogs';
import { getPrograms } from '../../lib/firestore/programs';
import { resolveNewProgramDefaults } from '../../lib/activityPlanProgramCategory';
import { toast } from '../../lib/notify';
import { logger } from '../../lib/logger';
import type { ActivityRecord, ActivityRecordFormData } from '../../types/activityRecord';
import type { ActivityPlan } from '../../types/activityPlan';
import type { Beneficiary } from '../../types/beneficiary';
import type { ClassMatching } from '../../types/classMatching';
import type { Program } from '../../types/program';
import type { BeneficiaryMonthlyActivity } from '../../types/beneficiaryMonthlyActivity';
import type { DailyPlanTemplate } from '../../types/dailyPlanTemplate';
import type { User as AppUser } from '../../types/user';

/** 공통 프로그램(일정 삽입) 미리보기 — 구성원 1명에 대한 적용 결과 */
export type CommonProgramInsertPreview = {
  beneficiaryId: string;
  name: string;
  /** 'split' = 겹치는 기록을 쪼개 삽입, 'create' = 공백에 새로 생성 */
  kind: 'split' | 'create';
  /** 사람이 읽을 변경 요약(슬롯·시간) */
  changes: string[];
};

/** 공통 프로그램(일정 삽입) 제출 파라미터 */
export type CommonProgramChangeParams = {
  date: string;
  group: string;            // 반 이름(로그용)
  startTime: string;        // 'HH:mm' 삽입 시작
  endTime: string;          // 'HH:mm' 삽입 종료
  program: string;          // 삽입할 프로그램명
  reason: string;
};

interface Args {
    userData: AppUser | null;
    classMatchings: ClassMatching[];
    beneficiaries: Beneficiary[];
    records: ActivityRecord[];
    setRecords: React.Dispatch<React.SetStateAction<ActivityRecord[]>>;
    plans: ActivityPlan[];
    monthlyActivities: BeneficiaryMonthlyActivity[];
    dailyPlanTemplatesData: DailyPlanTemplate[];
    /** 하루틀이 없는 이용자에게 쓰는 기본 시간대 */
    fallbackTemplate: { id: string; name: string; startTime: string; endTime: string }[];
    /** 분류표(programs)에 등록된 프로그램명 집합 — 미등록이면 분류 지정 모달을 먼저 띄운다 */
    knownProgramNames: Set<string>;
    setProgramObjects: React.Dispatch<React.SetStateAction<Program[]>>;
}

/**
 * 반 공통 일정 삽입 — 미리보기부터 저장·감사로그까지.
 *
 * `useActivityRecordManager` 에서 떼어 냈다. 그 훅은 538줄이었고, 이 기능만으로 160줄을
 * 차지했다.
 *
 * ## 이 기능이 조심스러운 이유
 *
 * 한 번의 제출이 **반 구성원 전원의 그 날 기록을 동시에 바꾼다.** 그래서:
 *  - 겹치는 기존 기록은 지우는 게 아니라 **분할**한다(순수 계산은 `lib/commonProgramInsert`).
 *  - 쓰기는 구성원별로 서로 다른 문서를 건드리므로(디스조인트) 동시에 보낸다.
 *  - 실시간 스냅샷이 늦게 와도 화면이 되돌아 보이지 않도록 로컬 `records` 를 즉시 병합한다.
 *  - 분류표에 없는 프로그램이면 **저장을 멈추고** 대분류/중분류를 먼저 받는다. 안 받으면
 *    월별 보고서에서 그 프로그램이 조용히 '내부'로 잡힌다.
 *  - 감사 로그 실패는 삼킨다 — 변경은 이미 반영됐고, 로그 실패로 되돌릴 수는 없다.
 */
export function useCommonProgramInsert({
    userData, classMatchings, beneficiaries, records, setRecords, plans,
    monthlyActivities, dailyPlanTemplatesData, fallbackTemplate,
    knownProgramNames, setProgramObjects,
}: Args) {
  // 공통 프로그램 변경 모달
  const [isCommonProgramModalOpen, setIsCommonProgramModalOpen] = useState(false);

  // '새로운 프로그램 분류 지정' 모달 — 분류표에 없는 프로그램으로 공통 변경 시 대분류/중분류 지정
  const [newProgramModalOpen, setNewProgramModalOpen] = useState(false);
  const [pendingNewPrograms, setPendingNewPrograms] = useState<{ subCategory: string; mainCategory: string; midCategory: string }[]>([]);
  const [submitCallback, setSubmitCallback] = useState<(() => Promise<void>) | null>(null);

  const commonProgramGroups = useMemo(() => {
    return Array.from(
      new Set(classMatchings.map(m => m.group).filter((g): g is string => !!g))
    ).sort((a, b) => a.localeCompare(b));
  }, [classMatchings]);

  /**
   * 한 구성원에 대한 일정 삽입/분할 계획. 순수 계산 로직은 lib/commonProgramInsert 로 분리되어 있고,
   * 여기서는 그 달의 데이터(records/plans/monthlyActivities/templates)를 묶어 전달만 한다.
   */
  const planMemberInsert = (beneficiaryId: string, group: string, date: string, winStart: string, winEnd: string, program: string) =>
    planCommonProgramInsert(
      { beneficiaryId, group, date, winStart, winEnd, program },
      {
        records,
        plans,
        monthlyActivities,
        dailyPlanTemplatesData,
        fallbackTemplate,
      },
    );

  /** 일정 삽입 미리보기 — 반 구성원별 적용 결과 요약 */
  const getCommonProgramInsertPreview = (group: string, date: string, winStart: string, winEnd: string, program: string): CommonProgramInsertPreview[] => {
    if (!group || !date || !winStart || !winEnd || winStart >= winEnd) return [];
    const prog = program.trim() || '(프로그램)';
    return classMatchings
      .filter(m => m.group === group)
      .map(m => {
        const name = beneficiaries.find(b => b.id === m.beneficiaryId)?.name ?? '';
        const plan = planMemberInsert(m.beneficiaryId, group, date, winStart, winEnd, prog);
        const changes = plan.kind === 'create'
          ? [`신규 ${winStart}~${winEnd} ${prog}`]
          : [`${winStart}~${winEnd} ${prog} · ${plan.overlapCount}개 시간대 조정`];
        return { beneficiaryId: m.beneficiaryId, name, kind: plan.kind, changes };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  };

  /** 일정 삽입 핸들러 — 반 구성원 각자의 그 날 일정에 [start,end] 프로그램을 끼워넣고 겹친 기록은 분할 */
  const handleCommonProgramSubmit = async ({ date, group, startTime, endTime, program, reason }: CommonProgramChangeParams) => {
    if (!userData?.organizationId) return;
    const prog = program.trim();
    if (!startTime || !endTime || startTime >= endTime || !prog) {
      toast.error('시작·종료 시간과 프로그램명을 올바르게 입력하세요.');
      return;
    }
    const members = classMatchings.filter(m => m.group === group);
    if (members.length === 0) {
      toast.error('반 구성원이 없습니다.');
      return;
    }

    const exec = async () => {
    if (!userData?.organizationId) return;
    try {
      const orgId = userData.organizationId;
      const uid = userData.uid ?? '';

      // 낙관적 즉시 반영을 위해 쓰기 결과를 누적 (스냅샷과 id 기준 병합)
      const deletedIds: string[] = [];
      const updatedMap = new Map<string, Partial<ActivityRecord>>();
      const createdRecords: ActivityRecord[] = [];
      const nowIso = new Date().toISOString();

      // 각 구성원의 deletes/updates/creates 는 서로 다른 문서를 대상으로 하므로(디스조인트)
      // 순차 await 대신 동시에 실행해 라운드트립 지연을 줄인다. CRUD 함수의 검증·스탬핑·
      // 캐시 무효화 의미는 그대로 유지된다. 낙관적 병합용 누적 맵은 await 전에 동기로 채운다.
      const writeOps: Promise<unknown>[] = [];
      for (const m of members) {
        const name = beneficiaries.find(b => b.id === m.beneficiaryId)?.name ?? '';
        const plan = planMemberInsert(m.beneficiaryId, group, date, startTime, endTime, prog);
        for (const id of plan.deletes) {
          deletedIds.push(id);
          writeOps.push(deleteActivityRecord(id));
        }
        for (const u of plan.updates) {
          const fields = {
            timeSlot: u.piece.timeSlot,
            startTime: u.piece.startTime,
            endTime: u.piece.endTime,
            programCategory: u.piece.programCategory,
            status: 'completed' as const,
          };
          updatedMap.set(u.id, fields);
          writeOps.push(updateActivityRecord(u.id, fields));
        }
        for (const c of plan.creates) {
          const data: ActivityRecordFormData = {
            date,
            beneficiaryId: m.beneficiaryId,
            beneficiaryName: name,
            timeSlot: c.timeSlot,
            programCategory: c.programCategory,
            startTime: c.startTime,
            endTime: c.endTime,
            status: 'completed',
            supportContent: '',
            paymentApproved: false,
            paymentModified: false,
          };
          writeOps.push(
            addActivityRecord(orgId, uid, data).then(docId => {
              createdRecords.push({ id: docId, orgId, createdBy: uid, createdAt: nowIso, updatedAt: nowIso, ...data } as ActivityRecord);
            })
          );
        }
      }
      await Promise.all(writeOps);

      // 로컬 records 즉시 갱신 (실시간 스냅샷 지연 대비, id 기준 병합으로 중복 방지)
      const deletedSet = new Set(deletedIds);
      setRecords(prev => {
        const map = new Map(prev.map(r => [r.id, r]));
        deletedSet.forEach(id => map.delete(id));
        updatedMap.forEach((fields, id) => {
          const ex = map.get(id);
          if (ex) map.set(id, { ...ex, ...fields });
        });
        createdRecords.forEach(r => map.set(r.id, r));
        return Array.from(map.values());
      });

      // 감사 로그 (실패해도 변경 자체는 이미 반영됨)
      try {
        await addProgramChangeLog(orgId, {
          date,
          yearMonth: date.slice(0, 7),
          group,
          timeSlots: [`${startTime}~${endTime}`],
          newProgram: prog,
          startTime,
          endTime,
          reason: reason ?? '',
          affectedCount: members.length,
          changedByUid: uid,
          changedByName: userData.name ?? '',
        });
      } catch (logErr) {
        logger.error('프로그램 변경 로그 기록 실패:', logErr);
      }

      toast.success(`${members.length}명에게 ${startTime}~${endTime} ${prog} 일정을 적용했습니다.`);
      setIsCommonProgramModalOpen(false);
      // records 실시간 리스너가 자동으로 갱신하므로 별도 fetch 불필요
    } catch (error) {
      logger.error('일정 삽입 오류:', error);
      toast.error('일정 적용에 실패했습니다.');
    }
    };

    // 분류표에 없는 프로그램이면 먼저 대분류/중분류를 지정하도록 모달을 띄운다
    // (지정하지 않으면 월별 보고서에서 대분류가 '내부'로 처리된다)
    if (!knownProgramNames.has(prog)) {
      setPendingNewPrograms(resolveNewProgramDefaults([prog], plans));
      setSubmitCallback(() => exec);
      setNewProgramModalOpen(true);
      return;
    }
    await exec();
  };


  /** 신규 프로그램 등록 후 분류표(programObjects)를 갱신해 재판별에 반영한다. */
  const handleNewProgramSuccess = () => {
    if (!userData?.organizationId) return;
    getPrograms(userData.organizationId).then(setProgramObjects).catch(logger.error);
  };

  return {
    commonProgramGroups,
    getCommonProgramInsertPreview,
    handleCommonProgramSubmit,
    isCommonProgramModalOpen, setIsCommonProgramModalOpen,
    newProgramModalOpen, setNewProgramModalOpen,
    pendingNewPrograms, setPendingNewPrograms,
    submitCallback, setSubmitCallback,
    handleNewProgramSuccess,
  };
}
