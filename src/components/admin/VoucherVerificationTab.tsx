import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { getVoucherPaymentsByYearMonth } from '../../lib/firestore';
import { getActivityPlansByMonth } from '../../lib/firestore/activityPlans';
import { getActivityRecordsByMonth } from '../../lib/firestore/activityRecords';
import { getBeneficiaries } from '../../lib/firestore/beneficiaries';
import { getClassMatchings } from '../../lib/firestore/classMatchings';
import { getOrganizationMembers } from '../../lib/firestore/users';
import { getOrganization } from '../../lib/firestore/organizations';
import { fetchPublicHolidays } from '../../lib/holidayApi';
import { getRecordDurationHours } from '../../lib/activityRecordTime';
import { format, isWeekend, parse, differenceInMinutes, eachDayOfInterval, startOfMonth, endOfMonth, parseISO } from 'date-fns';
import { Search, ClipboardCheck } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { logger } from '../../lib/logger';
import ErrorBoundary from '../common/ErrorBoundary';
import * as ReactWindowModule from 'react-window';

const resolveList = (module: any): any => {
  if (!module) return null;
  if (module['FixedSizeList']) return module['FixedSizeList'];
  if (module['default'] && module['default']['FixedSizeList']) return module['default']['FixedSizeList'];
  if (module['default'] && module['default']['default'] && module['default']['default']['FixedSizeList']) {
    return module['default']['default']['FixedSizeList'];
  }
  if (typeof module === 'function' || (module && module['$$typeof'])) {
    return module;
  }
  return module['FixedSizeList'] || (module['default'] ? module['default']['FixedSizeList'] : module);
};

const List = resolveList(ReactWindowModule);
interface AutoSizerProps {
  children: (size: { width: number; height: number }) => React.ReactNode;
}

const AutoSizer: React.FC<AutoSizerProps> = ({ children }) => {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!containerRef.current) return;

    const observer = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0) return;
      const { width, height } = entries[0].contentRect;
      setSize({ width, height });
    });

    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={containerRef} style={{ width: '100%', height: '100%', minHeight: 0 }}>
      {size.width > 0 && size.height > 0 && children(size)}
    </div>
  );
};

interface VerificationRow {
    date: string;
    beneficiaryName: string;
    voucherHours: number;
    activityHours: number;
    status: 'MATCH' | 'MISMATCH' | 'MISSING_RECORD' | 'MISSING_VOUCHER';
    employeeName?: string;
}

const REQUIRED_SLOTS = ['오전송영', '오전', '점심', '오후1', '오후2', '오후송영'];
const DEFAULT_TIMES: Record<string, { start: string, end: string }> = {
  '오전송영': { start: '09:00', end: '09:30' },
  '오전': { start: '09:30', end: '12:00' },
  '점심': { start: '12:00', end: '13:00' },
  '오후1': { start: '13:00', end: '15:00' },
  '오후2': { start: '15:00', end: '17:30' },
  '오후송영': { start: '17:30', end: '18:00' }
};

const calculateDurationHours = (start?: string, end?: string) => {
  if (!start || !end) return 0;
  try {
    const s = parse(start, 'HH:mm', new Date());
    const e = parse(end, 'HH:mm', new Date());
    const diff = differenceInMinutes(e, s);
    return diff > 0 ? diff / 60 : 0;
  } catch {
    return 0;
  }
};

function getYearMonth() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function VoucherVerificationTab() {
    const location = useLocation();
    const { userData } = useAuth();
    const orgId = userData?.organizationId || '';
    
    const initialYearMonth = location.state?.yearMonth || getYearMonth();
    const initialSearchName = location.state?.clientName || '';

    const [yearMonth, setYearMonth] = useState(initialYearMonth);
    const [searchName, setSearchName] = useState(initialSearchName);
    const [showAutocomplete, setShowAutocomplete] = useState(false);
    const [selectedIndex, setSelectedIndex] = useState(-1);
    const searchRef = useRef<HTMLDivElement>(null);
    
    const [loading, setLoading] = useState(false);
    const [rows, setRows] = useState<VerificationRow[]>([]);

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
                setShowAutocomplete(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const uniqueBeneficiaryNames = useMemo(() => {
        const names = Array.from(new Set(rows.map(r => r.beneficiaryName)));
        return names.sort((a, b) => a.localeCompare(b));
    }, [rows]);

    const autocompleteOptions = useMemo(() => {
        if (!searchName.trim()) return uniqueBeneficiaryNames;
        return uniqueBeneficiaryNames.filter(name => name.includes(searchName.trim()));
    }, [searchName, uniqueBeneficiaryNames]);

    useEffect(() => {
        setSelectedIndex(-1);
    }, [autocompleteOptions]);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (!showAutocomplete && e.key === 'ArrowDown') {
            setShowAutocomplete(true);
            return;
        }

        if (!showAutocomplete) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSelectedIndex(prev => (prev < autocompleteOptions.length - 1 ? prev + 1 : prev));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSelectedIndex(prev => (prev > 0 ? prev - 1 : -1));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (selectedIndex >= 0 && selectedIndex < autocompleteOptions.length) {
                setSearchName(autocompleteOptions[selectedIndex]);
                setShowAutocomplete(false);
                setSelectedIndex(-1);
            }
        } else if (e.key === 'Escape') {
            setShowAutocomplete(false);
            setSelectedIndex(-1);
        }
    };
    
    const filteredRows = useMemo(() => {
        if (!searchName.trim()) return rows;
        return rows.filter(r => r.beneficiaryName.includes(searchName.trim()));
    }, [rows, searchName]);

    const displayStats = useMemo(() => {
        let matchCount = 0;
        let mismatchCount = 0;
        let missingRecordCount = 0;
        let missingVoucherCount = 0;
        
        filteredRows.forEach(r => {
            if (r.status === 'MATCH') matchCount++;
            else if (r.status === 'MISMATCH') mismatchCount++;
            else if (r.status === 'MISSING_RECORD') missingRecordCount++;
            else if (r.status === 'MISSING_VOUCHER') missingVoucherCount++;
        });

        return { matchCount, mismatchCount, missingRecordCount, missingVoucherCount };
    }, [filteredRows]);

    const fetchData = async () => {
        if (!orgId) return;
        setLoading(true);
        try {
            // 1. 바우처 데이터 로드
            const vouchers = await getVoucherPaymentsByYearMonth(orgId, yearMonth);

            // 2. Activity Plans 기반 데이터 로드
            const yYear = parseInt(yearMonth.split('-')[0]);
            const [plans, records, beneficiaries, classMatchings, employees, holidays, orgData] = await Promise.all([
                getActivityPlansByMonth(orgId, yearMonth),
                getActivityRecordsByMonth(orgId, yearMonth),
                getBeneficiaries(orgId),
                getClassMatchings(orgId, yearMonth),
                getOrganizationMembers(orgId),
                fetchPublicHolidays(yYear),
                getOrganization(orgId)
            ]);

            const template = (orgData as { dailyPlanTemplate?: Array<{ name: string, startTime: string, endTime: string }> })?.dailyPlanTemplate || [
                { name: '오전송영', startTime: '09:00', endTime: '09:30' },
                { name: '오전', startTime: '09:30', endTime: '12:00' },
                { name: '점심', startTime: '12:00', endTime: '13:00' },
                { name: '오후1', startTime: '13:00', endTime: '15:00' },
                { name: '오후2', startTime: '15:00', endTime: '17:30' },
                { name: '오후송영', startTime: '17:30', endTime: '18:00' }
            ];

            const activeClients = beneficiaries.filter(b => b.isActive);

            // 3. 매핑 로직 (수급자명 + 날짜)
            const map = new Map<string, VerificationRow>();

            // 3-1. 바우처 기준 맵 구성
            vouchers.forEach(v => {
                let startDateStr = '';
                if (v.startTime) {
                    const stStr = String(v.startTime).trim();
                    const numVal = Number(stStr);
                    // 엑셀 숫자 포맷인 경우 (예: 45000.123)
                    if (!isNaN(numVal) && numVal > 20000) {
                        const excelEpoch = new Date(Date.UTC(1899, 11, 30));
                        const dt = new Date(excelEpoch.getTime() + numVal * 86400000);
                        startDateStr = dt.toISOString().split('T')[0];
                    } else {
                        // 구분자를 '-'로 통일
                        startDateStr = stStr.substring(0, 10).replace(/[\\/.]/g, '-');
                    }
                }
                const isDate = /^\d{4}-\d{2}-\d{2}/.test(startDateStr);
                // startTime 파싱 실패 시 approvedAt 사용 (승인일시도 첫 10자리만 추출)
                const dateKey = isDate ? startDateStr : (v.approvedAt ? v.approvedAt.substring(0, 10).replace(/[\\/.]/g, '-') : '');
                
                const bName = v.beneficiaryName.trim();
                const key = `${dateKey}_${bName}`;
                
                if (!map.has(key)) {
                    map.set(key, {
                        date: dateKey,
                        beneficiaryName: bName,
                        voucherHours: 0,
                        activityHours: 0,
                        status: 'MISSING_RECORD'
                    });
                }
                const row = map.get(key)!;
                
                // Excel formula: +정상결제 +소급결제 -승인취소 -매입취소 -인정결제(serviceType)
                const baseMins = Math.abs(v.totalMinutes || (v.usedHours ? v.usedHours * 60 : 0));
                const baseHours = baseMins / 60;
                let hours = 0;
                if (v.paymentType === '정상결제' || v.paymentType === '소급결제') {
                    hours += baseHours;
                } else if (v.paymentType === '승인취소' || v.paymentType === '매입취소') {
                    hours -= baseHours;
                }
                if (v.serviceType === '인정결제') {
                    hours -= baseHours;
                }

                row.voucherHours += hours;
            });

            // 3-2. 해당 월의 모든 수급자별, 일자별 일지 활동시간 산출
            const currentMonthDate = parseISO(`${yearMonth}-01`);
            const daysInMonth = eachDayOfInterval({
                start: startOfMonth(currentMonthDate),
                end: endOfMonth(currentMonthDate)
            });

            activeClients.forEach(client => {
                const clientId = client.id;
                const bName = client.name.trim();
                const matching = classMatchings.find(m => m.beneficiaryId === clientId);
                
                let defaultEmpName = '';
                if (matching?.staffId) {
                    const emp = employees.find(e => e.id === matching.staffId);
                    if (emp) defaultEmpName = emp.name;
                }

                daysInMonth.forEach(day => {
                    const dateStr = format(day, 'yyyy-MM-dd');
                    const key = `${dateStr}_${bName}`;
                    const dayPlans = plans.filter(p => p.date === dateStr);
                    const dayRecords = records.filter(r => r.date === dateStr);
                    const holidayName = holidays[dateStr];
                    const hasRealRecord = dayRecords.some(r => r.beneficiaryId === clientId && r.status === 'completed') || 
                                          dayPlans.some(p => p.clientId === clientId && (p.status === 'completed' || p.note));

                    if ((isWeekend(day) || holidayName) && !hasRealRecord) {
                        return; // 주말/공휴일인데 실제 기록 없으면 패스
                    }

                    let dailyTotal = 0;
                    let employeeName = '';
                    const dailyNoteRecord = dayRecords.find(r => r.timeSlot === '기타' && r.beneficiaryId === clientId);
                    if (dailyNoteRecord?.substituteStaffName) {
                        employeeName = dailyNoteRecord.substituteStaffName;
                    }

                    const consumedIds = new Set<string>();
                    template.forEach((slotInfo: { name: string, startTime: string, endTime: string }) => {
                        const slot = slotInfo.name;
                        const record = dayRecords.find(r => r.timeSlot === slot && r.beneficiaryId === clientId);
                        const planRecord = dayPlans.find(p => p.timeSlot === slot && p.clientId === clientId);
                        const groupPlan = dayPlans.find(p => p.timeSlot === slot && p.group === matching?.group && !p.clientId);

                        if (record?.id) consumedIds.add(record.id);
                        if (!record && !groupPlan && !planRecord) return;
                        if (record?.status === 'hidden') return;

                        const planStartTime = groupPlan?.startTime || planRecord?.startTime || slotInfo.startTime;
                        const planEndTime = groupPlan?.endTime || planRecord?.endTime || slotInfo.endTime;

                        const recStartTime = record?.startTime || planStartTime;
                        const recEndTime = record?.endTime || planEndTime;

                        dailyTotal += calculateDurationHours(recStartTime, recEndTime);
                    });

                    // 템플릿 슬롯에 잡히지 않은 추가 기록(삽입/분할 조각)도 활동 시간에 가산
                    dayRecords.forEach(r => {
                        if (r.beneficiaryId !== clientId || r.status === 'hidden' || r.timeSlot === '기타') return;
                        if (r.id && consumedIds.has(r.id)) return;
                        dailyTotal += getRecordDurationHours(r, template);
                    });

                    if (dailyTotal > 0) {
                        if (!map.has(key)) {
                            map.set(key, {
                                date: dateStr,
                                beneficiaryName: bName,
                                voucherHours: 0,
                                activityHours: 0,
                                status: 'MISSING_VOUCHER',
                                employeeName: employeeName || defaultEmpName,
                            });
                        }
                        const row = map.get(key)!;
                        row.activityHours += dailyTotal;
                        if (!row.employeeName) {
                            row.employeeName = employeeName || defaultEmpName;
                        }
                    }
                });
            });

            // 4. 상태 판별
            const resultList = Array.from(map.values()).map(r => {
                const diff = Math.abs(r.voucherHours - r.activityHours);
                
                if (r.voucherHours > 0 && r.activityHours === 0) {
                    r.status = 'MISSING_RECORD';
                } else if (r.voucherHours === 0 && r.activityHours > 0) {
                    r.status = 'MISSING_VOUCHER';
                } else if (diff < 0.1) { // 약간의 분 단위 오차는 MATCH로 처리
                    r.status = 'MATCH';
                } else {
                    r.status = 'MISMATCH';
                }
                return r;
            });

            // 정렬: 날짜 역순, 그다음 이름
            resultList.sort((a, b) => b.date.localeCompare(a.date) || a.beneficiaryName.localeCompare(b.beneficiaryName));

            setRows(resultList);
            
        } catch (error) {
            logger.error('검증 데이터 로드 실패:', error);
        toast.error('검증 데이터 로드 실패:');} finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [orgId, yearMonth]);

    const handlePrevMonth = () => {
        const [y, m] = yearMonth.split('-').map(Number);
        const d = new Date(y, m - 2, 1);
        setYearMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    };

    const handleNextMonth = () => {
        const [y, m] = yearMonth.split('-').map(Number);
        const d = new Date(y, m, 1);
        setYearMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    };

    const getStatusBadge = (status: VerificationRow['status']) => {
        switch (status) {
            case 'MATCH':
                return <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-800 text-xs font-bold">일치</span>;
            case 'MISMATCH':
                return <span className="px-2 py-1 rounded bg-amber-100 text-amber-800 text-xs font-bold">시간 다름</span>;
            case 'MISSING_RECORD':
                return <span className="px-2 py-1 rounded bg-red-100 text-red-800 text-xs font-bold">일지 누락</span>;
            case 'MISSING_VOUCHER':
                return <span className="px-2 py-1 rounded bg-purple-100 text-purple-800 text-xs font-bold">결제 누락</span>;
        }
    };

    return (
        <div className="animate-fade-in w-full mx-auto pb-10">
            <div className="flex flex-col mb-6 gap-4">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 relative">
                    <div className="sm:w-full">
                        <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-50 flex items-center gap-2">
                            <ClipboardCheck className="w-6 h-6 text-primary-500" />
                            바우처 대조 검수
                        </h1>
                        <p className="text-sm text-surface-500 dark:text-surface-400 mt-1">업로드된 결제 내역과 직원이 제출한 일지 시간을 비교합니다.</p>
                    </div>
                </div>
                
                <div className="flex flex-wrap items-center justify-start gap-6 mt-4">
                    <div className="flex items-center gap-4">
                        <button 
                            onClick={handlePrevMonth}
                            className="p-2 rounded-full hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors text-surface-500 hover:text-surface-900 dark:hover:text-surface-100"
                        >
                            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
                            </svg>
                        </button>
                        <input
                            type="month"
                            value={yearMonth}
                            onChange={(e) => setYearMonth(e.target.value)}
                            className="input-field text-xl font-bold text-center w-auto min-w-[180px] px-4 py-2 bg-transparent hover:bg-surface-50 dark:hover:bg-surface-800/50 border border-surface-200 dark:border-surface-700 rounded-xl text-surface-900 dark:text-surface-100 [color-scheme:light] dark:[color-scheme:dark] cursor-pointer transition-colors"
                        />
                        <button 
                            onClick={handleNextMonth}
                            className="p-2 rounded-full hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors text-surface-500 hover:text-surface-900 dark:hover:text-surface-100"
                        >
                            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                            </svg>
                        </button>
                    </div>

                    <div className="relative z-[100] w-full max-w-xs" ref={searchRef}>
                        <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
                        <input
                            type="text"
                            placeholder="수급자명 검색..."
                            value={searchName}
                            onChange={(e) => {
                                setSearchName(e.target.value);
                                setShowAutocomplete(true);
                            }}
                            onFocus={() => setShowAutocomplete(true)}
                            onKeyDown={handleKeyDown}
                            className="input-field w-full pl-10 pr-4 py-2 bg-transparent hover:bg-surface-50 dark:hover:bg-surface-800/50 border border-surface-200 dark:border-surface-700 rounded-xl text-surface-900 dark:text-surface-100 transition-colors focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                        />
                        {showAutocomplete && autocompleteOptions.length > 0 && (
                            <div className="absolute z-[110] w-full mt-1 bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-xl shadow-lg max-h-60 overflow-y-auto">
                                <ul className="py-1">
                                    {autocompleteOptions.map((name, index) => (
                                        <li 
                                            key={name}
                                            onClick={() => {
                                                setSearchName(name);
                                                setShowAutocomplete(false);
                                                setSelectedIndex(-1);
                                            }}
                                            className={`px-4 py-2 cursor-pointer text-sm transition-colors ${
                                                selectedIndex === index 
                                                    ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-900 dark:text-primary-100' 
                                                    : 'hover:bg-surface-50 dark:hover:bg-surface-700 text-surface-900 dark:text-surface-100'
                                            }`}
                                        >
                                            {name}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* 통계 요약 카드 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
                <div className="glass-card p-4 border-l-4 border-emerald-500">
                    <p className="text-xs text-surface-500 mb-1">정상 일치</p>
                    <p className="text-2xl font-bold text-surface-900 dark:text-surface-100">{displayStats.matchCount}건</p>
                </div>
                <div className="glass-card p-4 border-l-4 border-amber-500">
                    <p className="text-xs text-surface-500 mb-1">시간 불일치</p>
                    <p className="text-2xl font-bold text-surface-900 dark:text-surface-100">{displayStats.mismatchCount}건</p>
                </div>
                <div className="glass-card p-4 border-l-4 border-red-500">
                    <p className="text-xs text-surface-500 mb-1">일지 누락</p>
                    <p className="text-2xl font-bold text-surface-900 dark:text-surface-100">{displayStats.missingRecordCount}건</p>
                </div>
                <div className="glass-card p-4 border-l-4 border-purple-500">
                    <p className="text-xs text-surface-500 mb-1">결제 미발생</p>
                    <p className="text-2xl font-bold text-surface-900 dark:text-surface-100">{displayStats.missingVoucherCount}건</p>
                </div>
            </div>

            {loading ? (
                <div className="flex justify-center py-20"><div className="w-8 h-8 spinner border-primary-500" /></div>
            ) : rows.length === 0 ? (
                <div className="glass-card p-10 text-center text-surface-500">해당 월에 비교할 데이터가 없습니다.</div>
            ) : filteredRows.length === 0 ? (
                <div className="glass-card p-10 text-center text-surface-500">'{searchName}' 검색 결과가 없습니다.</div>
            ) : (
                <div className="glass-card flex flex-col h-[600px] overflow-hidden">
                    <div className="flex text-xs uppercase text-surface-500 bg-surface-50 dark:bg-surface-800/50 font-semibold border-b border-surface-200 dark:border-surface-700 shrink-0 pr-[10px]">
                        <div className="px-4 py-3 w-32 shrink-0">일자</div>
                        <div className="px-4 py-3 w-32 shrink-0">수급자명</div>
                        <div className="px-4 py-3 flex-1">지원사명 (추정)</div>
                        <div className="px-4 py-3 w-28 text-right shrink-0">결제 시간</div>
                        <div className="px-4 py-3 w-28 text-right shrink-0">일지 시간</div>
                        <div className="px-4 py-3 w-32 text-center shrink-0">상태</div>
                    </div>
                    
                    <div className="flex-1 relative bg-white dark:bg-surface-900">
                        <AutoSizer>
                            {({ height, width }: { height: number; width: number }) => (
                                <List
                                    height={height}
                                    width={width}
                                    itemCount={filteredRows.length}
                                    itemSize={48}
                                >
                                    {({ index, style }: { index: number; style: React.CSSProperties }) => {
                                        const row = filteredRows[index];
                                        return (
                                            <div 
                                                style={style} 
                                                className="flex items-center text-sm text-surface-600 dark:text-surface-300 border-b border-surface-100 dark:border-surface-800 hover:bg-surface-50 dark:hover:bg-surface-800/30 transition-colors"
                                            >
                                                <div className="px-4 w-32 shrink-0 whitespace-nowrap">{row.date}</div>
                                                <div className="px-4 w-32 shrink-0 font-medium text-surface-900 dark:text-surface-100">{row.beneficiaryName}</div>
                                                <div className="px-4 flex-1 truncate">{row.employeeName || '-'}</div>
                                                <div className="px-4 w-28 text-right shrink-0 font-medium text-primary-600 dark:text-primary-400">
                                                    {row.voucherHours > 0 ? `${row.voucherHours.toFixed(1)}h` : '-'}
                                                </div>
                                                <div className="px-4 w-28 text-right shrink-0 font-medium text-emerald-600 dark:text-emerald-400">
                                                    {row.activityHours > 0 ? `${row.activityHours.toFixed(1)}h` : '-'}
                                                </div>
                                                <div className="px-4 w-32 text-center shrink-0">
                                                    {getStatusBadge(row.status)}
                                                </div>
                                            </div>
                                        );
                                    }}
                                </List>
                            )}
                        </AutoSizer>
                    </div>
                </div>
            )}
        </div>
    );
}



export default function VoucherVerificationTabWrapped() {
  return (
    <ErrorBoundary>
      <VoucherVerificationTab />
    </ErrorBoundary>
  );
}
