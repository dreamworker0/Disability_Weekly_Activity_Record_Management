import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { format, startOfYear } from 'date-fns';
import { X, FileSpreadsheet, Upload, Download, Loader2, AlertTriangle } from 'lucide-react';
import { uploadActivityRecordsBatch } from '../../../lib/firestore/activityRecords';
import { fetchMonthlyOrgData } from '../../../lib/firestore/monthlyOrgData';
import type { ActivityRecordFormData } from '../../../types/activityRecord';
import type { Beneficiary } from '../../../types/beneficiary';
import type { User } from '../../../types/user';
import toast from 'react-hot-toast';
import { logger } from '../../../lib/logger';
import { toHHmm } from '../../../lib/excelTime';
import ModalShell from '../../common/ModalShell';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  organizationId: string;
  userId: string;
}

const DEFAULT_SLOTS = ['오전송영', '오전', '점심', '오후1', '오후2', '오후송영'];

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
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);

  const thisYear = new Date().getFullYear();
  const [excelStartDate, setExcelStartDate] = useState(format(startOfYear(new Date()), 'yyyy-MM-dd'));
  const [excelEndDate, setExcelEndDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [excludeWeekends, setExcludeWeekends] = useState(true);
  const [excludeHolidays, setExcludeHolidays] = useState(true);

  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [employees, setEmployees] = useState<User[]>([]);
  const [programNames, setProgramNames] = useState<string[]>([]);
  const [holidays, setHolidays] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);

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
        });
        if (cancelled) return;
        setBeneficiaries(data.beneficiaries ?? []);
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

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      setUploadErrors([]);
    }
  };

  const resetAndClose = useCallback(() => {
    onClose();
    setSelectedFile(null);
    setUploadErrors([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [onClose]);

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

      const [{ downloadActivityRecordTemplateExcel }, { buildSlotResolver }] = await Promise.all([
        import('../../../lib/excel/activityRecord'),
        import('../../../lib/excel/activityRecordTemplateSlots'),
      ]);
      const resolveSlots = buildSlotResolver({
        beneficiaryIds: beneficiaries.map(b => b.id),
        monthData,
        templates: common.templates ?? [],
        orgDefaultSlots: common.organization?.dailyPlanTemplate,
      });

      await downloadActivityRecordTemplateExcel('활동기록_업로드양식', {
        beneficiaries: beneficiaries.map(b => b.name),
        staffNames: employees.map(e => e.name || '').filter(Boolean),
        programs: programNames,
        timeSlots: DEFAULT_SLOTS,
        startDate,
        endDate,
        excludeWeekends,
        excludeHolidays,
        holidays,
        resolveSlots,
        onError: (msg) => toast.error(msg),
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
      const XLSX = await import('@e965/xlsx');
      const buffer = await selectedFile.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawData = XLSX.utils.sheet_to_json(ws) as Record<string, string | number>[];

      // 헤더 검증
      const firstRow = rawData[0];
      if (firstRow && (!('이용자' in firstRow) || !('시간대' in firstRow))) {
        setUploadErrors([
          '양식이 올바르지 않습니다. "이용자", "시간대" 열이 필요합니다.',
          '새 양식을 다운로드하여 다시 작성해주세요.',
        ]);
        return;
      }

      interface ParsedRow {
        ben: Beneficiary;
        date: string;
        timeSlot: string;
        program: string;
        startTime: string;
        endTime: string;
        isAbsent: boolean;
        subId: string | null;
        subName: string | null;
        note: string;
      }

      const parsed: ParsedRow[] = [];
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

        const isAbsent = statusKo === '결석';

        // 필수 누락 행은 무시 (날짜/이용자/시간대 없음). 단, 특이사항만 있는 행은 일일 메모로 살린다.
        if (!dateStr || !benName || !timeSlot) continue;
        // 완료인데 프로그램·특이사항 모두 없으면 의미 없는 빈 행 → 무시
        if (!isAbsent && !program && !note) continue;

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

        // 대체인력 매칭 (선택). 미등록(퇴사자 등) 이름은 그대로 저장해 출력지 서비스제공자에 표시한다.
        let subId: string | null = null;
        let subResolvedName: string | null = null;
        if (subName) {
          const staffMatches = staffByName.get(normName(subName));
          if (staffMatches && staffMatches.length > 1) {
            errors.push(`${rowNum}행: 대체인력 "${subName}" 동명이인이 있어 자동 매칭할 수 없습니다. (이름을 구분해 주세요)`);
            continue;
          }
          if (staffMatches && staffMatches.length === 1) {
            subId = staffMatches[0].id;
            subResolvedName = staffMatches[0].name || subName;
          } else {
            // 등록되지 않은 이름 → ID 없이 이름만 저장 (출력지 서비스제공자에 그대로 표시됨)
            subId = null;
            subResolvedName = subName;
          }
        }

        parsed.push({ ben, date: dateStr, timeSlot, program, startTime, endTime, isAbsent, subId, subName: subResolvedName, note });
      }

      if (errors.length > 0) {
        setUploadErrors(errors);
        return;
      }

      // (날짜 + 이용자)로 묶어 출력 모델에 맞는 기록을 생성한다.
      //  - 결석일: status='absent' 1건 (사유는 specialNote) → 하루 전체 결석 처리
      //  - 그 외: 슬롯별 programCategory 기록(완료) + 일일 종합 특이사항은 '기타' 기록의 activityNote
      const groups = new Map<string, ParsedRow[]>();
      parsed.forEach(p => {
        const key = `${p.date}__${p.ben.id}`;
        const arr = groups.get(key) || [];
        arr.push(p);
        groups.set(key, arr);
      });

      const newRecords: ActivityRecordFormData[] = [];
      for (const rows of groups.values()) {
        const first = rows[0];
        const notes = Array.from(new Set(rows.map(r => r.note).filter(Boolean)));
        const noteText = notes.join(' / ');
        const dayAbsent = rows.some(r => r.isAbsent);

        if (dayAbsent) {
          newRecords.push({
            beneficiaryId: first.ben.id,
            beneficiaryName: first.ben.name,
            date: first.date,
            timeSlot: '기타',
            programCategory: '',
            supportContent: '',
            specialNote: noteText || '결석',
            status: 'absent',
            paymentApproved: false,
            paymentModified: false,
          });
          continue;
        }

        // 슬롯별 실제 진행 기록
        rows.forEach(r => {
          if (!r.program) return;
          newRecords.push({
            beneficiaryId: r.ben.id,
            beneficiaryName: r.ben.name,
            date: r.date,
            timeSlot: r.timeSlot,
            programCategory: r.program,
            supportContent: '',
            // 시간을 비우면 출력 시 계획(활동계획) 시간이 자동 적용됨
            startTime: r.startTime || null,
            endTime: r.endTime || null,
            substituteStaffId: r.subId,
            substituteStaffName: r.subName,
            status: 'completed',
            paymentApproved: false,
            paymentModified: false,
          });
        });

        // 일일 종합 특이사항 → '기타' 기록의 activityNote (출력지 특이사항 칸)
        if (noteText) {
          newRecords.push({
            beneficiaryId: first.ben.id,
            beneficiaryName: first.ben.name,
            date: first.date,
            timeSlot: '기타',
            programCategory: '',
            supportContent: '',
            activityNote: noteText,
            status: 'completed',
            paymentApproved: false,
            paymentModified: false,
          });
        }
      }

      if (newRecords.length === 0) {
        toast.error('유효한 데이터가 없습니다. 엑셀 양식을 확인해주세요.');
        return;
      }

      const count = await uploadActivityRecordsBatch(organizationId, userId, newRecords);
      toast.success(`${count}건의 활동기록이 업로드되었습니다.`);
      resetAndClose();
      onSuccess?.();
    } catch (err) {
      logger.error(err);
      toast.error('엑셀 업로드에 실패했습니다. 양식을 확인해주세요.');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ModalShell isOpen={isOpen} maxWidthClass="max-w-lg">
      {/* 헤더 */}
      <div className="px-6 py-4 bg-primary-600 flex items-center justify-between">
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <FileSpreadsheet className="w-5 h-5" />
          실제 활동기록 엑셀 일괄 업로드
        </h2>
        <button onClick={resetAndClose} className="text-white/80 hover:text-white transition-colors">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-6 space-y-6 overflow-y-auto max-h-[70vh]">
        {/* Step 1: 양식 다운로드 */}
        <div className="flex gap-4">
          <div className="flex-shrink-0 w-7 h-7 rounded-full bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-400 flex items-center justify-center text-sm font-bold">1</div>
          <div className="flex-1 space-y-3">
            <p className="font-semibold text-surface-900 dark:text-surface-50">엑셀 양식 다운로드 (자동 생성)</p>
            <p className="text-sm text-surface-500 dark:text-surface-400">
              기간을 지정하면 각 이용자의 <span className="font-medium text-surface-700 dark:text-surface-300">활동계획·하루틀에 맞춘</span> 행이 미리 생성되고, 계획된 프로그램명도 채워집니다. (계획·하루틀이 없는 이용자는 기본 시간대로 생성) 탈퇴 이용자·퇴사 직원도 드롭다운에 포함됩니다.
            </p>

            <div className="bg-surface-50 dark:bg-surface-800/50 p-3 rounded-lg border border-surface-200 dark:border-surface-700 space-y-3">
              <div className="flex items-center gap-2">
                <input type="date" value={excelStartDate} onChange={(e) => setExcelStartDate(e.target.value)} className="input flex-1 text-sm py-1.5 px-2 bg-white dark:bg-surface-900" />
                <span className="text-surface-500 font-medium">~</span>
                <input type="date" value={excelEndDate} onChange={(e) => setExcelEndDate(e.target.value)} className="input flex-1 text-sm py-1.5 px-2 bg-white dark:bg-surface-900" />
              </div>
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
              disabled={loadingData || generating || beneficiaries.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:bg-surface-300 disabled:dark:bg-surface-700 text-white text-sm font-medium transition-colors shadow-sm"
            >
              {(loadingData || generating) ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              {loadingData ? '정보 불러오는 중...' : generating ? '양식 생성 중...' : '기간 지정 양식 받기'}
            </button>
          </div>
        </div>

        <div className="border-t border-surface-100 dark:border-surface-800" />

        {/* Step 2: 안내 */}
        <div className="flex gap-4">
          <div className="flex-shrink-0 w-7 h-7 rounded-full bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-400 flex items-center justify-center text-sm font-bold">2</div>
          <div className="flex-1 space-y-3">
            <p className="font-semibold text-surface-900 dark:text-surface-50">안내 사항</p>
            <ul className="text-xs text-surface-500 dark:text-surface-400 space-y-1 list-disc pl-4">
              <li>날짜·이용자·시간대는 필수입니다. (누락 행은 무시)</li>
              <li><span className="font-medium text-surface-700 dark:text-surface-300">프로그램·특이사항이 모두 빈 행은 업로드 시 무시</span>되므로 해당 없는 행은 지우지 않아도 됩니다. (진행하지 않은 시간대는 프로그램 칸을 비우세요)</li>
              <li>상태가 <code className="bg-surface-100 dark:bg-surface-800 px-1 rounded">결석</code>이면 프로그램은 비워도 됩니다.</li>
              <li>이용자/대체인력 이름은 등록된 이름과 정확히 같아야 하며, <span className="text-amber-600 dark:text-amber-400">동명이인이 있으면 해당 행은 차단</span>됩니다.</li>
              <li>같은 날짜·같은 이용자의 기존 기록은 새 내용으로 <span className="font-medium text-surface-700 dark:text-surface-300">교체(덮어쓰기)</span>됩니다.</li>
            </ul>
          </div>
        </div>

        <div className="border-t border-surface-100 dark:border-surface-800" />

        {/* Step 3: 업로드 */}
        <div className="flex gap-4">
          <div className="flex-shrink-0 w-7 h-7 rounded-full bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-400 flex items-center justify-center text-sm font-bold">3</div>
          <div className="flex-1 space-y-3">
            <p className="font-semibold text-surface-900 dark:text-surface-50">작성된 엑셀 업로드</p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`w-full rounded-xl border-2 border-dashed p-6 flex flex-col items-center gap-3 cursor-pointer transition-all ${
                selectedFile
                  ? 'border-primary-400 bg-primary-50 dark:bg-primary-900/20'
                  : 'border-surface-300 dark:border-surface-600 bg-surface-50 dark:bg-surface-800/50 hover:border-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/20'
              }`}
            >
              {selectedFile ? (
                <>
                  <FileSpreadsheet className="w-8 h-8 text-primary-500" />
                  <div className="text-center">
                    <p className="text-sm font-semibold text-primary-600 dark:text-primary-400">{selectedFile.name}</p>
                    <p className="text-xs text-primary-500 dark:text-primary-500 mt-0.5">클릭하여 다른 파일로 변경</p>
                  </div>
                </>
              ) : (
                <>
                  <Upload className="w-8 h-8 text-surface-400" />
                  <div className="text-center">
                    <p className="text-sm font-semibold text-surface-700 dark:text-surface-300">파일 첨부하기</p>
                    <p className="text-xs text-surface-400 mt-0.5">.xlsx 또는 .xls 파일을 클릭하여 선택하세요</p>
                  </div>
                </>
              )}
            </button>
            <input ref={fileInputRef} type="file" accept=".xlsx,.xls" onChange={handleFileSelect} className="hidden" />

            {uploadErrors.length > 0 && (
              <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3 space-y-1">
                <p className="text-sm font-semibold text-red-700 dark:text-red-400 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  업로드 오류 ({uploadErrors.length}건)
                </p>
                <ul className="text-xs text-red-600 dark:text-red-400 space-y-0.5 max-h-32 overflow-y-auto">
                  {uploadErrors.map((err, i) => (<li key={i}>• {err}</li>))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 푸터 */}
      <div className="px-6 py-4 border-t border-surface-100 dark:border-surface-800 bg-surface-50 dark:bg-surface-800/30 flex justify-end gap-3">
        <button type="button" onClick={resetAndClose} className="btn btn-outline" disabled={loading}>취소</button>
        <button
          type="button"
          onClick={handleExcelUpload}
          disabled={!selectedFile || loading || uploadErrors.length > 0}
          className="btn btn-primary"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Upload className="w-4 h-4 mr-2" />}
          {loading ? '업로드 중...' : '업로드'}
        </button>
      </div>
    </ModalShell>
  );
}
