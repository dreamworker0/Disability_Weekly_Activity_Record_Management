import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { format, startOfYear } from 'date-fns';
import { Download, Loader2 } from 'lucide-react';
import { uploadActivityRecordsBatch } from '../../../lib/firestore/activityRecords';
import { getPrograms } from '../../../lib/firestore/programs';
import { fetchMonthlyOrgData } from '../../../lib/firestore/monthlyOrgData';
import { resolveNewProgramDefaults } from '../../../lib/activityPlanProgramCategory';
import { getGroupsForYearMonth } from '../../../lib/groupHistory';
import { resolveExclusionSettings } from '../../../lib/utils/workingDayUtils';
import {
  buildActivityRecordsFromBulkRows,
  BULK_STATUS_ABSENT,
  BULK_STATUS_NOT_PARTICIPATED,
  BULK_UPLOAD_STATUSES,
  type BulkRecordRow,
} from '../../../lib/excel/activityRecordBulkRows';
import type { Beneficiary } from '../../../types/beneficiary';
import type { User } from '../../../types/user';
import type { Organization } from '../../../types/organization';
import { toast } from '../../../lib/notify';
import { logger } from '../../../lib/logger';
import { terminationErrorMessage } from '../../../lib/firestore/terminationGuard';
import { logAuditExport } from '../../../lib/auditLog';
import { toHHmm } from '../../../lib/excelTime';
import { DEFAULT_TIME_SLOTS } from '../../../lib/constants';
import BulkUploadShell, {
  BulkUploadStep,
  BulkUploadStepDivider,
  BulkUploadDateRange,
  BulkUploadDropzone,
  BulkUploadErrorList,
} from '../common/BulkUploadShell';
import { useBulkUploadFile, readFirstSheetRows } from '../common/useBulkUploadFile';

// 활동계획 화면과 공유하는 '새로운 프로그램 분류 지정' 모달 (분류표 미등록 프로그램 처리)
const ActivityPlanNewProgramModal = lazy(() => import('../ActivityPlan/ActivityPlanNewProgramModal'));

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  organizationId: string;
  userId: string;
}

/** 양식 생성 기간 상한 (월). 월 단위로 계획·반편성 등을 페칭하므로 과도한 범위를 막는다. */
const MAX_TEMPLATE_MONTHS = 12;

/** 이름 정규화: 공백 제거 (동명이인/매칭 비교용) */
const normName = (s: string) => s.trim().replace(/\s/g, '');

/** start~end 가 걸치는 'YYYY-MM' 목록 (역순 기간이면 빈 배열) */
const enumerateYearMonths = (start: Date, end: Date): string[] => {
  const months: string[] = [];
  const cur = new Date(start.getFullYear(), start.getMonth(), 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cur <= last) {
    months.push(format(cur, 'yyyy-MM'));
    cur.setMonth(cur.getMonth() + 1);
  }
  return months;
};

export default function ActivityRecordBulkUploadModal({
  isOpen,
  onClose,
  onSuccess,
  organizationId,
  userId,
}: Props) {
  const {
    selectedFile,
    uploadErrors, setUploadErrors,
    loading, setLoading,
    fileInputRef, handleFileSelect, resetFile,
  } = useBulkUploadFile();
  const [loadingData, setLoadingData] = useState(false);
  const [generating, setGenerating] = useState(false);

  const thisYear = new Date().getFullYear();
  const [excelStartDate, setExcelStartDate] = useState(format(startOfYear(new Date()), 'yyyy-MM-dd'));
  const [excelEndDate, setExcelEndDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [excludeWeekends, setExcludeWeekends] = useState(true);
  const [excludeHolidays, setExcludeHolidays] = useState(true);
  // 기관 설정(주말·공휴일 설정 이력)을 기본값으로 한 번만 반영한다. 사용자가 직접 바꾼
  // 뒤에는 다시 덮지 않는다 — 체크박스는 이 모달에서 직접 조정할 수 있는 값이다.
  const exclusionDefaultsAppliedRef = useRef(false);

  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [employees, setEmployees] = useState<User[]>([]);
  const [programNames, setProgramNames] = useState<string[]>([]);
  const [holidays, setHolidays] = useState<Record<string, string>>({});
  const [organization, setOrganization] = useState<Organization | null>(null);

  // 반 선택 — null 이면 "전체"(기간이 바뀌어 반 목록이 달라져도 계속 전체를 따라간다)
  const [selectedGroups, setSelectedGroups] = useState<string[] | null>(null);
  const [includeUnassigned, setIncludeUnassigned] = useState(true);

  // '새로운 프로그램 분류 지정' 모달 — 분류표에 없는 프로그램이 포함된 업로드 시 대분류/중분류 지정
  const [newProgramModalOpen, setNewProgramModalOpen] = useState(false);
  const [pendingNewPrograms, setPendingNewPrograms] = useState<{ subCategory: string; mainCategory: string; midCategory: string }[]>([]);
  const [submitCallback, setSubmitCallback] = useState<(() => Promise<void>) | null>(null);

  // 모달 열릴 때 전체 이용자(비활성 포함)·직원(퇴사 포함)·프로그램·공휴일 로드
  useEffect(() => {
    if (!isOpen || !organizationId) return;
    let cancelled = false;
    (async () => {
      try {
        setLoadingData(true);
        // 월 범위 데이터는 필요 없고 공휴일은 연도 기준이므로 yearMonth 는 올해 1월로 고정한다.
        const data = await fetchMonthlyOrgData(organizationId, `${thisYear}-01`, {
          beneficiaries: true,
          members: true,
          programs: true,
          publicHolidays: true,
          // 반 목록(월별 반 이력)을 얻기 위해 기관 문서도 함께 읽는다
          organization: true,
          // 주말·공휴일 제외 체크박스 기본값을 기관 설정에서 가져온다
          scheduleSettings: true,
        });
        if (cancelled) return;
        if (!exclusionDefaultsAppliedRef.current) {
          // 기간 기본값(연초~오늘)의 시작 월 기준. 월별 이력이 갈리는 기간이면 사용자가
          // 체크박스로 조정한다.
          const resolved = resolveExclusionSettings(
            data.scheduleSettings ?? [],
            `${thisYear}-01`,
            data.organization ?? undefined,
          );
          setExcludeWeekends(resolved.excludeWeekends);
          setExcludeHolidays(resolved.excludeHolidays);
          exclusionDefaultsAppliedRef.current = true;
        }
        setBeneficiaries(data.beneficiaries ?? []);
        setOrganization(data.organization ?? null);
        setEmployees((data.members ?? []).filter(e => e.role !== 'superAdmin'));
        setProgramNames(
          Array.from(new Set((data.programs ?? []).map(p => p.subCategory.trim()).filter(Boolean))).sort()
        );
        setHolidays(data.holidays ?? {});
      } catch (err) {
        logger.error('활동기록 업로더 데이터 로드 실패', err);
        toast.error('이용자/직원 정보를 불러오지 못했습니다.');
      } finally {
        if (!cancelled) setLoadingData(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen, organizationId, thisYear]);

  // 이름 → 엔티티 매핑 (동명이인 감지를 위해 배열로 보관)
  const beneficiaryByName = useMemo(() => {
    const map = new Map<string, Beneficiary[]>();
    beneficiaries.forEach(b => {
      const key = normName(b.name);
      if (!key) return;
      const arr = map.get(key) || [];
      arr.push(b);
      map.set(key, arr);
    });
    return map;
  }, [beneficiaries]);

  const staffByName = useMemo(() => {
    const map = new Map<string, User[]>();
    employees.forEach(e => {
      const key = normName(e.name || '');
      if (!key) return;
      const arr = map.get(key) || [];
      arr.push(e);
      map.set(key, arr);
    });
    return map;
  }, [employees]);

  // 선택 기간이 걸치는 달들의 반 목록 합집합 (반 편성은 월별로 바뀔 수 있다)
  const availableGroups = useMemo(() => {
    const start = new Date(excelStartDate);
    const end = new Date(excelEndDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return [];
    const set = new Set<string>();
    enumerateYearMonths(start, end).forEach(ym => {
      getGroupsForYearMonth(organization, ym).forEach(g => { if (g) set.add(g); });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [organization, excelStartDate, excelEndDate]);

  // selectedGroups === null → 전체 선택 상태로 취급
  const effectiveGroups = selectedGroups ?? availableGroups;
  const allGroupsSelected =
    availableGroups.length > 0 && availableGroups.every(g => effectiveGroups.includes(g));
  /** 전체(모든 반 + 미배정)일 때는 필터를 넘기지 않아 기존 동작(전체 이용자)과 동일하게 둔다 */
  const groupFilter = (availableGroups.length === 0 || (allGroupsSelected && includeUnassigned))
    ? null
    : { groups: effectiveGroups, includeUnassigned };
  /** 반도 미배정도 모두 해제 → 생성할 대상이 없음 */
  const nothingSelected = effectiveGroups.length === 0 && !includeUnassigned && availableGroups.length > 0;

  const toggleSelectAllGroups = () => {
    setSelectedGroups(allGroupsSelected ? [] : null);
  };
  const toggleGroup = (group: string) => {
    setSelectedGroups(
      effectiveGroups.includes(group)
        ? effectiveGroups.filter(g => g !== group)
        : [...effectiveGroups, group]
    );
  };

  const resetAndClose = () => {
    onClose();
    resetFile();
  };

  /** 신규 프로그램 등록 후 분류표(programNames)를 갱신해 재판별에 반영한다. */
  const handleNewProgramSuccess = () => {
    if (!organizationId) return;
    getPrograms(organizationId)
      .then(ps => setProgramNames(
        Array.from(new Set(ps.map(p => p.subCategory.trim()).filter(Boolean))).sort()
      ))
      .catch(err => logger.error('프로그램 목록 갱신 실패', err));
  };

  const handleDownloadTemplate = async () => {
    if (generating) return;
    const startDate = new Date(excelStartDate);
    const endDate = new Date(excelEndDate);
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime()) || startDate > endDate) {
      toast.error('기간을 올바르게 지정해주세요.');
      return;
    }
    const months = enumerateYearMonths(startDate, endDate);
    if (months.length > MAX_TEMPLATE_MONTHS) {
      toast.error(`양식 생성 기간은 최대 ${MAX_TEMPLATE_MONTHS}개월까지 지정할 수 있습니다.`);
      return;
    }
    if (nothingSelected) {
      toast.error('반을 1개 이상 선택해주세요.');
      return;
    }

    try {
      setGenerating(true);
      // 이용자별 슬롯을 계획·하루틀 기준으로 만들기 위해, 기간이 걸치는 달의
      // 활동계획·반편성·월간활동(하루틀 연결)과 계획틀·기관 설정을 함께 가져온다.
      const [common, ...perMonth] = await Promise.all([
        fetchMonthlyOrgData(organizationId, months[0], { templates: true, organization: true }),
        ...months.map(ym => fetchMonthlyOrgData(organizationId, ym, {
          plans: true,
          classMatchings: true,
          monthlyActivities: true,
        })),
      ]);
      const monthData = new Map(months.map((ym, i) => [ym, {
        plans: perMonth[i].plans ?? [],
        classMatchings: perMonth[i].classMatchings ?? [],
        monthlyActivities: perMonth[i].monthlyActivities ?? [],
      }]));

      // 반 필터가 걸렸는데 대상 이용자가 한 명도 없으면 빈 양식이 내려간다 → 미리 알린다
      if (groupFilter) {
        const allowed = new Set(groupFilter.groups);
        const groupMaps = months.map(ym => {
          const map = new Map<string, string>();
          (monthData.get(ym)?.classMatchings ?? []).forEach(m => {
            if (m.beneficiaryId && m.group) map.set(m.beneficiaryId, m.group);
          });
          return map;
        });
        const hasTarget = beneficiaries.some(b => groupMaps.some(map => {
          const g = map.get(b.id);
          return g ? allowed.has(g) : groupFilter.includeUnassigned;
        }));
        if (!hasTarget) {
          toast.error('선택한 반에 배정된 이용자가 없습니다. 반 선택을 확인해주세요.');
          return;
        }
      }

      const [{ downloadActivityRecordTemplateExcel }, { buildSlotResolver }] = await Promise.all([
        import('../../../lib/excel/activityRecord'),
        import('../../../lib/excel/activityRecordTemplateSlots'),
      ]);
      const resolveSlots = buildSlotResolver({
        beneficiaryIds: beneficiaries.map(b => b.id),
        monthData,
        templates: common.templates ?? [],
        orgDefaultSlots: common.organization?.dailyPlanTemplate,
        // 반 필터 — 각 날짜가 속한 달의 반편성 기준으로 대상 이용자만 행 생성
        groupFilter,
      });

      await downloadActivityRecordTemplateExcel('활동기록_업로드양식', {
        beneficiaries: beneficiaries.map(b => b.name),
        staffNames: employees.map(e => e.name || '').filter(Boolean),
        programs: programNames,
        timeSlots: DEFAULT_TIME_SLOTS,
        statuses: BULK_UPLOAD_STATUSES,
        startDate,
        endDate,
        excludeWeekends,
        excludeHolidays,
        holidays,
        resolveSlots,
        onError: (msg) => toast.error(msg),
      });

      // 접속기록(다운로드) — 업로드 양식에는 이용자 이름이 미리 채워져 나간다
      logAuditExport({
        resource: 'activityRecords',
        screen: 'ActivityRecordBulkUploadModal',
        subjectIds: beneficiaries.map(b => b.id),
        queryCond: `${startDate}~${endDate} / 업로드 양식`,
      });
    } catch (err) {
      logger.error('활동기록 업로드 양식 생성 실패', err);
      toast.error('양식 생성에 실패했습니다. 잠시 후 다시 시도해주세요.');
    } finally {
      setGenerating(false);
    }
  };

  const handleExcelUpload = async () => {
    if (!selectedFile || !organizationId || !userId) return;
    try {
      setLoading(true);
      setUploadErrors([]);
      const rawData = await readFirstSheetRows(selectedFile);

      // 헤더 검증
      const firstRow = rawData[0];
      if (firstRow && (!('이용자' in firstRow) || !('시간대' in firstRow))) {
        setUploadErrors([
          '양식이 올바르지 않습니다. "이용자", "시간대" 열이 필요합니다.',
          '새 양식을 다운로드하여 다시 작성해주세요.',
        ]);
        return;
      }

      const parsed: BulkRecordRow[] = [];
      const errors: string[] = [];

      for (let i = 0; i < rawData.length; i++) {
        const row = rawData[i];
        const rowNum = i + 2; // 헤더가 1행

        const dateStr = row['날짜'] ? String(row['날짜']).substring(0, 10) : '';
        const benName = row['이용자'] ? String(row['이용자']).trim() : '';
        const timeSlot = row['시간대'] ? String(row['시간대']).trim() : '';
        const program = row['프로그램'] ? String(row['프로그램']).trim() : '';
        const startTime = toHHmm(row['시작']);
        const endTime = toHHmm(row['종료']);
        const statusKo = row['상태'] ? String(row['상태']).trim() : '';
        const subName = row['대체인력'] ? String(row['대체인력']).trim() : '';
        const note = row['특이사항'] ? String(row['특이사항']).trim() : '';

        const isAbsent = statusKo === BULK_STATUS_ABSENT;
        // '미참여' = 계획에는 있으나 그 시간대는 진행하지 않음 → hidden 기록으로 슬롯을 없앤다.
        // (프로그램 칸을 비우는 것만으로는 슬롯이 사라지지 않는다 — 빈 행은 '건드리지 않음'이므로
        //  기록이 없는 슬롯에는 계획값이 그대로 표시된다.)
        const isNotParticipated = statusKo === BULK_STATUS_NOT_PARTICIPATED;

        // 필수 누락 행은 무시 (날짜/이용자/시간대 없음). 단, 특이사항만 있는 행은 일일 메모로 살린다.
        if (!dateStr || !benName || !timeSlot) continue;
        // 완료인데 프로그램·특이사항 모두 없으면 의미 없는 빈 행 → 무시
        if (!isAbsent && !isNotParticipated && !program && !note) continue;

        // 이용자 매칭
        const benMatches = beneficiaryByName.get(normName(benName));
        if (!benMatches || benMatches.length === 0) {
          errors.push(`${rowNum}행: 이용자 "${benName}"를 찾을 수 없습니다.`);
          continue;
        }
        if (benMatches.length > 1) {
          errors.push(`${rowNum}행: 이용자 "${benName}" 동명이인이 있어 자동 매칭할 수 없습니다.`);
          continue;
        }
        const ben = benMatches[0];

        // 대체인력 매칭 (선택). 등록 직원은 ID까지 연결하고, 미등록(퇴사자 등) 이름은
        // 화면 편집기와 같은 규칙으로 substituteStaffNameOverride 쪽에 따로 담는다
        // (ID 없는 이름을 substituteStaffName 에 두면 편집기에서 체크박스를 건드리는
        //  순간 ID 기준으로 이름이 다시 만들어지면서 지워진다).
        const subIds: string[] = [];
        const subNames: string[] = [];
        const subOverrides: string[] = [];
        if (subName) {
          const names = subName.split(',').map(n => n.trim()).filter(Boolean);
          let hasError = false;

          for (const name of names) {
            const staffMatches = staffByName.get(normName(name));
            if (staffMatches && staffMatches.length > 1) {
              errors.push(`${rowNum}행: 대체인력 "${name}" 동명이인이 있어 자동 매칭할 수 없습니다. (이름을 구분해 주세요)`);
              hasError = true;
              break;
            }
            if (staffMatches && staffMatches.length === 1) {
              subIds.push(staffMatches[0].id);
              subNames.push(staffMatches[0].name || name);
            } else {
              // 등록되지 않은 이름 → ID 없이 이름만 유지
              subOverrides.push(name);
            }
          }

          if (hasError) continue;
        }

        parsed.push({
          beneficiaryId: ben.id,
          beneficiaryName: ben.name,
          date: dateStr, timeSlot, program, startTime, endTime,
          isAbsent, isNotParticipated,
          subIds, subNames, subOverrides, note,
        });
      }

      if (errors.length > 0) {
        setUploadErrors(errors);
        return;
      }

      // (날짜 + 이용자)로 묶어 출력 모델에 맞는 기록을 생성한다. (규칙은 순수 함수에 위임)
      const newRecords = buildActivityRecordsFromBulkRows(parsed);

      if (newRecords.length === 0) {
        toast.error('유효한 데이터가 없습니다. 엑셀 양식을 확인해주세요.');
        return;
      }

      const doUpload = async () => {
        // 분류 지정 모달을 거쳐 지연 실행될 때 여기서 던지면 모달의 catch가 '프로그램 분류
        // 추가 중 오류' 라는 무관한 메시지를 띄운다 → 업로드 오류는 여기서 직접 처리한다.
        try {
          const count = await uploadActivityRecordsBatch(organizationId, userId, newRecords);
          toast.success(`${count}건의 활동기록이 업로드되었습니다.`);
          resetAndClose();
          onSuccess?.();
        } catch (err) {
          logger.error(err);
          toast.error(terminationErrorMessage(err) ?? '엑셀 업로드에 실패했습니다. 양식을 확인해주세요.');
        }
      };

      // 분류표에 없는 프로그램이 포함되어 있으면 업로드 전에 대분류/중분류를 지정하게 한다
      // (지정하지 않으면 월별 보고서에서 대분류가 '내부'로 처리된다)
      // 판별은 최신 분류표(getPrograms 캐시)로 — 모달 로드 타이밍과 무관하게 중복 등록 방지
      const known = new Set((await getPrograms(organizationId)).map(p => p.subCategory.trim()).filter(Boolean));
      const newNames = Array.from(new Set(
        newRecords.map(r => (r.programCategory || '').trim()).filter(Boolean)
      )).filter(n => !known.has(n));
      if (newNames.length > 0) {
        setPendingNewPrograms(resolveNewProgramDefaults(newNames, []));
        setSubmitCallback(() => doUpload);
        setNewProgramModalOpen(true);
        return;
      }
      await doUpload();
    } catch (err) {
      logger.error(err);
      toast.error('엑셀 업로드에 실패했습니다. 양식을 확인해주세요.');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
    <BulkUploadShell
      isOpen={isOpen}
      title="실제 활동기록 엑셀 일괄 업로드"
      onClose={resetAndClose}
      onUpload={handleExcelUpload}
      selectedFile={selectedFile}
      loading={loading}
      uploadErrors={uploadErrors}
    >
        {/* Step 1: 반 선택 */}
        <BulkUploadStep number={1} title="반 선택 (선택 사항)">
            <p className="text-sm text-surface-500 dark:text-surface-400">
              양식에 포함할 반을 선택하세요. 반 편성은 월별로 적용되므로, <span className="font-medium text-surface-700 dark:text-surface-300">각 날짜가 속한 달의 반 편성</span>을 기준으로 대상 이용자가 결정됩니다. (기본값: 전체)
            </p>

            <div className="bg-surface-50 dark:bg-surface-800/50 p-3 rounded-lg border border-surface-200 dark:border-surface-700">
              {availableGroups.length === 0 ? (
                <p className="text-sm text-surface-500 dark:text-surface-400">
                  {loadingData ? '반 목록을 불러오는 중...' : '등록된 반이 없습니다. 전체 이용자로 양식이 생성됩니다.'}
                </p>
              ) : (
                <>
                  {/* 전체 선택 */}
                  <label className="flex items-center gap-2 pb-2 mb-2 border-b border-surface-200 dark:border-surface-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allGroupsSelected}
                      onChange={toggleSelectAllGroups}
                      aria-label="반 전체 선택"
                      className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500"
                    />
                    <span className="text-sm font-medium text-surface-700 dark:text-surface-300">전체 선택</span>
                  </label>
                  {/* 개별 반 체크박스 */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {availableGroups.map(group => (
                      <label key={group} className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-surface-100 dark:hover:bg-surface-700/50 cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={effectiveGroups.includes(group)}
                          onChange={() => toggleGroup(group)}
                          aria-label={`${group} 선택`}
                          className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500"
                        />
                        <span className="text-sm text-surface-700 dark:text-surface-300">{group}</span>
                      </label>
                    ))}
                  </div>
                  {/* 반 미배정 이용자 포함 여부 */}
                  <label className="flex items-center gap-2 mt-2 pt-2 border-t border-surface-200 dark:border-surface-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeUnassigned}
                      onChange={(e) => setIncludeUnassigned(e.target.checked)}
                      aria-label="반 미배정 이용자 포함"
                      className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500"
                    />
                    <span className="text-sm text-surface-700 dark:text-surface-300">
                      반 미배정 이용자 포함
                      <span className="text-xs text-surface-400 dark:text-surface-500"> (그 달 반 편성이 없는 이용자)</span>
                    </span>
                  </label>
                  {nothingSelected && (
                    <p className="mt-2 text-xs text-red-600 dark:text-red-400">반을 1개 이상 선택하거나 미배정 이용자 포함을 켜주세요.</p>
                  )}
                </>
              )}
            </div>
        </BulkUploadStep>

        <BulkUploadStepDivider />

        {/* Step 2: 양식 다운로드 */}
        <BulkUploadStep number={2} title="엑셀 양식 다운로드 (자동 생성)" dimmed={nothingSelected}>
            <p className="text-sm text-surface-500 dark:text-surface-400">
              기간을 지정하면 각 이용자의 <span className="font-medium text-surface-700 dark:text-surface-300">활동계획·하루틀에 맞춘</span> 행이 미리 생성되고, 계획된 프로그램명도 채워집니다. (계획·하루틀이 없는 이용자는 기본 시간대로 생성) 종결 이용자·퇴사 직원도 드롭다운에 포함됩니다.
            </p>

            <div className="bg-surface-50 dark:bg-surface-800/50 p-3 rounded-lg border border-surface-200 dark:border-surface-700 space-y-3">
              <BulkUploadDateRange
                startDate={excelStartDate}
                endDate={excelEndDate}
                onStartDateChange={setExcelStartDate}
                onEndDateChange={setExcelEndDate}
              />
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer text-sm text-surface-700 dark:text-surface-300">
                  <input type="checkbox" checked={excludeWeekends} onChange={(e) => setExcludeWeekends(e.target.checked)} className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500" />
                  주말 제외
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-sm text-surface-700 dark:text-surface-300">
                  <input type="checkbox" checked={excludeHolidays} onChange={(e) => setExcludeHolidays(e.target.checked)} className="w-4 h-4 rounded border-surface-300 dark:border-surface-600 text-primary-600 focus:ring-primary-500" />
                  공휴일 제외
                </label>
              </div>
            </div>

            <button
              onClick={handleDownloadTemplate}
              disabled={loadingData || generating || beneficiaries.length === 0 || nothingSelected}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:bg-surface-300 disabled:dark:bg-surface-700 text-white text-sm font-medium transition-colors shadow-sm"
            >
              {(loadingData || generating) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {loadingData ? '정보 불러오는 중...' : generating ? '양식 생성 중...' : '기간 지정 양식 받기'}
            </button>
        </BulkUploadStep>

        <BulkUploadStepDivider />

        {/* Step 3: 안내 */}
        <BulkUploadStep number={3} title="안내 사항">
            <ul className="text-xs text-surface-500 dark:text-surface-400 space-y-1 list-disc pl-4">
              <li>날짜·이용자·시간대는 필수입니다. (누락 행은 무시)</li>
              <li>반을 선택해 받은 양식이라도, 업로드 시에는 <span className="font-medium text-surface-700 dark:text-surface-300">양식에 적힌 이용자 기준</span>으로 등록됩니다. (반 선택은 양식 생성 범위만 제한)</li>
              <li><span className="font-medium text-surface-700 dark:text-surface-300">프로그램·특이사항이 모두 빈 행은 업로드 시 무시</span>되므로 해당 없는 행은 지우지 않아도 됩니다. (무시된 슬롯에는 계획 내용이 그대로 표시됩니다)</li>
              <li>계획에는 있지만 <span className="font-medium text-surface-700 dark:text-surface-300">그 시간대를 진행하지 않았다면 상태를 <code className="bg-surface-100 dark:bg-surface-800 px-1 rounded">미참여</code></span>로 지정하세요. 그 슬롯이 기록지에서 제거되고 활동시간에서도 빠집니다. (늦은 등원·조퇴 등 — 프로그램 칸만 비워도 슬롯은 남습니다)</li>
              <li>상태가 <code className="bg-surface-100 dark:bg-surface-800 px-1 rounded">결석</code>이면 프로그램은 비워도 됩니다. (그 날 하루 전체가 결석 처리)</li>
              <li>이용자/대체인력 이름은 등록된 이름과 정확히 같아야 하며, <span className="text-amber-600 dark:text-amber-400">동명이인이 있으면 해당 행은 차단</span>됩니다.</li>
              <li>같은 날짜·같은 이용자의 기존 기록은 새 내용으로 <span className="font-medium text-surface-700 dark:text-surface-300">교체(덮어쓰기)</span>됩니다.</li>
            </ul>
        </BulkUploadStep>

        <BulkUploadStepDivider />

        {/* Step 4: 업로드 */}
        <BulkUploadStep number={4} title="작성된 엑셀 업로드">
            <BulkUploadDropzone
              selectedFile={selectedFile}
              fileInputRef={fileInputRef}
              onFileSelect={handleFileSelect}
            />

            <BulkUploadErrorList errors={uploadErrors} />
        </BulkUploadStep>
    </BulkUploadShell>

    {/* 새로운 프로그램 분류 지정 모달 — 업로드 데이터에 분류표 미등록 프로그램이 있을 때 표시 */}
    <Suspense fallback={null}>
      <ActivityPlanNewProgramModal
        isOpen={newProgramModalOpen}
        onClose={() => setNewProgramModalOpen(false)}
        pendingNewPrograms={pendingNewPrograms}
        setPendingNewPrograms={setPendingNewPrograms}
        submitCallback={submitCallback}
        setSubmitCallback={setSubmitCallback}
        onSuccess={handleNewProgramSuccess}
      />
    </Suspense>
    </>
  );
}
