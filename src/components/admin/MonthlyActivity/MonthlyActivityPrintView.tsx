import React, { useState } from 'react';
import { format } from 'date-fns';
import { ZoomIn, ZoomOut, Download, Printer, X } from 'lucide-react';
import type { Beneficiary } from '../../../types/beneficiary';
import type { User as AppUser } from '../../../types/user';
import type { CitySplitSlot } from '../../../hooks/monthlyActivityReport/utils';

interface ReportRow {
  hasIssue?: boolean;
  date?: Date;
  dayStr?: string;
  dayOfWeek?: string;
  provider?: string;
  planText?: string;
  recordText?: string;
  noteText?: string;
  dailyInternal: number;
  dailyExternal: number;
  dailyCoop: number;
  dailyTrans: number;
}

interface CityCategoryTotals { 합계: number; 국비: number; 시비: number }
interface CityReportRow {
  dayStr: string;
  dayOfWeek: string;
  provider: string;
  noteText: string;
  planSlots: CitySplitSlot[];
  recordSlots: CitySplitSlot[];
}
interface CityReportData {
  rows: CityReportRow[];
  totals: { 내부: CityCategoryTotals; 외부: CityCategoryTotals; 협력: CityCategoryTotals; 송영: CityCategoryTotals };
  programTime: number;
  transTime: number;
  totalActivityTime: number;
  totalPlannedTime: number;
  allottedHours: number;
  cityHours: number;
  reducedHoursReason: string;
}

interface Props {
  client: Beneficiary;
  assignedStaff?: AppUser;
  /** 등록 직원이 없을 때 출력 담당자명(반편성 미등록 담당자명 폴백 포함) */
  assignedStaffName?: string;
  currentMonth: Date;
  reportData: {
    rows: ReportRow[];
    totalPlannedTime: number;
    totalInternalTime: number;
    totalExternalTime: number;
    totalCoopTime: number;
    totalTransTime: number;
    totalActivityTime: number;
    programTime: number;
    reducedHoursReason?: string;
    cityReportData?: CityReportData | null;
  };
  handlePdfDownload: (ref: React.RefObject<HTMLDivElement | null>) => void;
  onClose: () => void;
  userName?: string;
  organizationName?: string;
  printRef: React.RefObject<HTMLDivElement | null>;
}

export default function MonthlyActivityPrintView({

  client,
  assignedStaff,
  assignedStaffName,
  currentMonth,
  reportData,
  handlePdfDownload,
  onClose,
  userName,
  organizationName,
  printRef
}: Props) {
  const [zoom, setZoom] = useState(1);
  const { rows, totalPlannedTime, totalInternalTime, totalExternalTime, totalCoopTime, totalTransTime, totalActivityTime, programTime, reducedHoursReason, cityReportData } = reportData;
  const isCity = !!cityReportData;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-surface-900/80 backdrop-blur-sm print:static print:bg-white print:block print:inset-auto">
      {/* Header */}
      <div className="relative z-10 flex items-center justify-between px-4 py-3 bg-white dark:bg-surface-800 border-b border-surface-200 dark:border-surface-700 shadow-sm print:hidden">
        <div className="flex items-center gap-4">
          <h2 className="text-lg font-bold text-surface-900 dark:text-surface-100">행정 문서 미리보기</h2>
          <div className="flex items-center gap-1 bg-surface-100 dark:bg-surface-900 rounded-lg p-1 border border-surface-200 dark:border-surface-700">
            <button onClick={() => setZoom(z => Math.max(0.5, z - 0.1))} className="p-1 hover:bg-white dark:hover:bg-surface-800 rounded shadow-sm text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100"><ZoomOut className="w-4 h-4" /></button>
            <span className="text-sm font-medium w-12 text-center select-none text-surface-700 dark:text-surface-300">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom(z => Math.min(2, z + 0.1))} className="p-1 hover:bg-white dark:hover:bg-surface-800 rounded shadow-sm text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100"><ZoomIn className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => handlePdfDownload(printRef)} 
            className="btn bg-primary-600 hover:bg-primary-700 text-white font-bold py-2 flex items-center gap-2 transition-colors shadow-sm"
          >
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline">PDF 다운로드</span>
          </button>
          <button 
            onClick={handlePrint} 
            className="btn bg-surface-700 hover:bg-surface-800 text-white font-bold py-2 flex items-center gap-2 transition-colors shadow-sm"
          >
            <Printer className="w-4 h-4" />
            <span className="hidden sm:inline">인쇄</span>
          </button>
          <div className="w-px h-6 bg-surface-300 dark:bg-surface-600 mx-1"></div>
          <button 
            onClick={onClose} 
            className="p-2 bg-surface-100 hover:bg-surface-200 dark:bg-surface-800 dark:hover:bg-surface-700 rounded-full text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 transition-colors"
            title="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-auto p-4 sm:p-8 flex justify-center items-start print:p-0 print:overflow-visible relative" onClick={onClose}>
        <div 
          id="print-zoom-container"
          style={{ transform: `scale(${zoom})`, transformOrigin: 'top center', transition: 'transform 0.2s ease-out' }}
          className="bg-white shadow-2xl print:shadow-none print:transform-none origin-top print:m-0 my-4"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="bg-white p-10 overflow-hidden print:p-0 print:border-none print:overflow-visible">
            <style type="text/css" media="print">
              {`
                @page { size: A4 portrait; margin: 10mm; }
                #print-zoom-container { transform: none !important; margin: 0 !important; }
                * { -webkit-print-color-adjust: exact !important; color-adjust: exact !important; print-color-adjust: exact !important; }
              `}
            </style>
            {/* A4 용지 비율에 맞춘 컨테이너 (세로) */}
            <div ref={printRef} className="min-w-[794px] max-w-[794px] mx-auto bg-white text-black text-[11px] print:w-full print:max-w-none print:min-w-0 font-sans print-doc" style={{ fontFamily: '"Malgun Gothic", "Dotum", sans-serif' }}>
              <style type="text/css">
                {`
                  .print-doc, .print-doc * {
                    background-color: #ffffff !important;
                    color: #000000 !important;
                    border-color: #666666 !important;
                  }
                  .print-doc .bg-gray-100, .print-doc .bg-gray-100 * {
                    background-color: #f3f4f6 !important;
                  }
                  .print-doc .bg-gray-200, .print-doc .bg-gray-200 * {
                    background-color: #e5e7eb !important;
                  }
                  .print-doc .bg-blue-50, .print-doc .bg-blue-50 * {
                    background-color: #eff6ff !important;
                  }
                  .print-doc .bg-orange-50, .print-doc .bg-orange-50 * {
                    background-color: #fff7ed !important;
                  }
                  .print-doc .bg-orange-100, .print-doc .bg-orange-100 * {
                    background-color: #ffedd5 !important;
                  }
                  .print-doc .text-orange-600 {
                    color: #ea580c !important;
                  }
                  .print-doc .text-orange-700 {
                    color: #c2410c !important;
                  }
                  .print-doc .text-gray-500 {
                    color: #6b7280 !important;
                  }
                  .print-doc table, .print-doc th, .print-doc td { border-color: #666666 !important; }
                `}
              </style>
              
              {isCity && cityReportData ? (
                <CityBody
                  cityData={cityReportData}
                  client={client}
                  assignedStaff={assignedStaff}
                  assignedStaffName={assignedStaffName}
                  currentMonth={currentMonth}
                  organizationName={organizationName}
                />
              ) : (<>
              <h1 className="text-center text-xl font-bold mb-4 tracking-tight">주간활동서비스 월별 활동계획 및 기록지({format(currentMonth, 'yyyy년 MM월')})</h1>

              <table className="w-full border-collapse border text-center mb-2">
                <colgroup>
                  <col className="w-[12%]" />
                  <col className="w-[19%]" />
                  <col className="w-[11%]" />
                  <col className="w-[11%]" />
                  <col className="w-[23%]" />
                  <col className="w-[12%]" />
                  <col className="w-[12%]" />
                </colgroup>
                <tbody>
                  <tr className="h-8">
                    <th className="border border-black bg-gray-100 font-semibold">작성자</th>
                    <td className="border border-black">{assignedStaffName || assignedStaff?.name || ''}</td>
                    <th className="border border-black bg-gray-100 font-semibold">작성일자</th>
                    <td className="border border-black">{format(new Date(), 'yyyy-MM-dd')}</td>
                    <td className="border border-black bg-gray-100" colSpan={3}>{format(currentMonth, 'yyyy-MM')}</td>
                  </tr>
                  <tr className="h-8">
                    <th className="border border-black bg-gray-100 font-semibold">수급자(성명)</th>
                    <td className="border border-black">{client.name}</td>
                    <th className="border border-black bg-gray-100 font-semibold">담당 제공인력</th>
                    <td className="border border-black" colSpan={4}>{assignedStaffName || assignedStaff?.name || ''}</td>
                  </tr>
                  <tr className="h-8">
                    <th className="border border-black bg-gray-100 font-semibold" rowSpan={2}>수급시간</th>
                    <td className="border border-black" rowSpan={2}>
                      <div className="flex flex-col items-center text-[10px] gap-0.5">
                        <div className="font-semibold text-[9px] text-gray-500 mb-0.5">국비</div>
                        <div>
                          {client.allottedHours === 132 ? '■' : '□'} 월 132시간
                        </div>
                        <div>
                          {client.allottedHours === 176 ? '■' : '□'} 월 176시간
                        </div>
                      </div>
                    </td>
                    <th className="border border-black bg-orange-100 font-bold" colSpan={2}>총 활동시간</th>
                    <td className="border border-black text-left pl-2">자체 내부 프로그램 이용시간</td>
                    <td className="border border-black font-bold">{totalInternalTime.toFixed(1)}</td>
                    <td className="border border-black bg-gray-200 font-bold">{totalActivityTime > 0 ? Math.round((totalInternalTime / totalActivityTime) * 100) : 0}%</td>
                  </tr>
                  <tr className="h-8">
                    <td className="border border-black bg-orange-50 font-bold" colSpan={2}>{totalActivityTime.toFixed(1)}</td>
                    <td className="border border-black text-left pl-2">자체 외부 프로그램 이용시간</td>
                    <td className="border border-black font-bold">{totalExternalTime.toFixed(1)}</td>
                    <td className="border border-black bg-gray-200 font-bold">{totalActivityTime > 0 ? Math.round((totalExternalTime / totalActivityTime) * 100) : 0}%</td>
                  </tr>
                  <tr className="h-8">
                    <th className="border border-black bg-gray-100 font-semibold">총 계획시간</th>
                    <td className="border border-black font-bold">월 ( {Number.isInteger(totalPlannedTime) ? totalPlannedTime : totalPlannedTime.toFixed(1)} ) 시간</td>
                    <th className="border border-black bg-orange-100 font-semibold">프로그램 시간</th>
                    <th className="border border-black bg-orange-100 font-semibold">송영시간</th>
                    <td className="border border-black text-left pl-2">협력기관 이용시간</td>
                    <td className="border border-black font-bold bg-gray-50">{totalCoopTime.toFixed(1)}</td>
                    <td className="border border-black bg-gray-200 font-bold">{totalActivityTime > 0 ? Math.round((totalCoopTime / totalActivityTime) * 100) : 0}%</td>
                  </tr>
                  <tr className="h-8">
                    <th className="border border-black bg-gray-100 font-semibold text-[10px]">계획시간 축소 사유</th>
                    <td className="border border-black whitespace-pre-wrap px-1 text-left">{reducedHoursReason || ''}</td>
                    <td className="border border-black bg-orange-50 font-bold">{programTime.toFixed(1)}</td>
                    <td className="border border-black bg-orange-50 font-bold">{totalTransTime.toFixed(1)}</td>
                    <td className="border border-black text-left pl-2">송영서비스 이용시간</td>
                    <td className="border border-black font-bold">{totalTransTime.toFixed(1)}</td>
                    <td className="border border-black bg-gray-200 font-bold">{totalActivityTime > 0 ? Math.round((totalTransTime / totalActivityTime) * 100) : 0}%</td>
                  </tr>
                </tbody>
              </table>

              <table className="w-full border-collapse border text-center text-[10px] leading-relaxed">
                <colgroup>
                  <col className="w-[3%]" />
                  <col className="w-[3%]" />
                  <col className="w-[7%]" />
                  <col className="w-[22%]" />
                  <col className="w-[22%]" />
                  <col className="w-[23%]" />
                  <col className="w-[5%]" />
                  <col className="w-[5%]" />
                  <col className="w-[5%]" />
                  <col className="w-[5%]" />
                </colgroup>
                <thead>
                  <tr className="bg-gray-100">
                    <th className="border border-black py-1">날짜</th>
                    <th className="border border-black py-1">요일</th>
                    <th className="border border-black py-1">서비스<br/>제공자</th>
                    <th className="border border-black py-1">활동계획</th>
                    <th className="border border-black py-1">활동기록</th>
                    <th className="border border-black py-1">개별 특이사항</th>
                    <th className="border border-black py-1">내부</th>
                    <th className="border border-black py-1">외부</th>
                    <th className="border border-black py-1">협력</th>
                    <th className="border border-black py-1">송영</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r: ReportRow, i: number) => {
                    return (
                    <tr key={i} className={`min-h-[28px] ${r.hasIssue ? 'bg-[#ffebee]' : ''}`}>
                      <td className="border border-black py-1 align-middle">{r.dayStr}</td>
                      <td className="border border-black py-1 align-middle">{r.dayOfWeek}</td>
                      <td className="border border-black py-1 align-middle">{r.provider}</td>
                      <td className="border border-black text-left px-1.5 py-1 whitespace-pre-line align-middle">{r.planText}</td>
                      <td className="border border-black text-left px-1.5 py-1 whitespace-pre-line align-middle">{r.recordText}</td>
                      <td className="border border-black text-left px-1.5 py-1 whitespace-pre-line align-middle">{r.noteText}</td>
                      <td className="border border-black py-1 align-middle">{r.dailyInternal > 0 ? r.dailyInternal.toFixed(1) : '0.0'}</td>
                      <td className="border border-black py-1 align-middle">{r.dailyExternal > 0 ? r.dailyExternal.toFixed(1) : '0.0'}</td>
                      <td className="border border-black py-1 align-middle">{r.dailyCoop > 0 ? r.dailyCoop.toFixed(1) : '0.0'}</td>
                      <td className="border border-black py-1 align-middle">{r.dailyTrans > 0 ? r.dailyTrans.toFixed(1) : '0.0'}</td>
                    </tr>
                    );
                  })}
                  <tr className="bg-gray-100 h-6">
                    <td className="border border-black font-bold text-center" colSpan={6}>합계</td>
                    <td className="border border-black font-bold">{totalInternalTime > 0 ? totalInternalTime.toFixed(1) : '0.0'}</td>
                    <td className="border border-black font-bold">{totalExternalTime > 0 ? totalExternalTime.toFixed(1) : '0.0'}</td>
                    <td className="border border-black font-bold">{totalCoopTime > 0 ? totalCoopTime.toFixed(1) : '0.0'}</td>
                    <td className="border border-black font-bold">{totalTransTime > 0 ? totalTransTime.toFixed(1) : '0.0'}</td>
                  </tr>
                </tbody>
              </table>

              <div className="mt-2 text-xs">
                <p>※ 협력기관 이용 프로그램은 구분이 가능하도록 (협)표시 및 협력기관명을 표기해야 합니다.</p>
                <p className="mt-1">(기관명)은 상기 기록지의 내용대로 서비스를 제공하였음을 확인합니다.</p>
                
                <div className="flex justify-end items-end mt-4 pr-10">
                  <div className="text-right">
                    <div className="mb-2">{organizationName || '경기도지적발달장애인복지협회 파주시지부(파주시 발달장애인 주간활동센터)'} (인)</div>
                    <div>{client?.name} (인)</div>
                  </div>
                </div>
                <div className="text-right mt-2 text-[9px] text-gray-500">
                  210mm × 297mm[백상지 80g/㎡(재활용품)]
                </div>
              </div>
              </>)}

            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

interface CityBodyProps {
  cityData: CityReportData;
  client: Beneficiary;
  assignedStaff?: AppUser;
  assignedStaffName?: string;
  currentMonth: Date;
  organizationName?: string;
}

function CityBody({ cityData, client, assignedStaff, assignedStaffName, currentMonth, organizationName }: CityBodyProps) {
  const { rows, totals, programTime, transTime, totalActivityTime, totalPlannedTime, allottedHours, cityHours, reducedHoursReason } = cityData;
  const sumFund = (k: '합계' | '국비' | '시비') =>
    totals.내부[k] + totals.외부[k] + totals.협력[k] + totals.송영[k];
  const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
  const pct = (n: number) => (totalActivityTime > 0 ? Math.round((n / totalActivityTime) * 100) : 0);

  return (
    <>
      <h1 className="text-center text-xl font-bold mb-3 tracking-tight">
        주간활동서비스 월별 활동계획 및 기록지 ({format(currentMonth, 'M월')})
      </h1>

      <table className="w-full border-collapse border text-center text-[10px] mb-2">
        <colgroup>
          <col className="w-[8%]" />
          <col className="w-[7%]" />
          <col className="w-[7%]" />
          <col className="w-[12%]" />
          <col className="w-[8%]" />
          <col className="w-[8%]" />
          <col className="w-[18%]" />
          <col className="w-[10%]" />
          <col className="w-[7%]" />
          <col className="w-[7%]" />
          <col className="w-[8%]" />
        </colgroup>
        <tbody>
          <tr className="h-7">
            <th className="border border-black bg-gray-100">작성자</th>
            <td className="border border-black" colSpan={2}>{assignedStaffName || assignedStaff?.name || ''}</td>
            <th className="border border-black bg-gray-100">작성일자</th>
            <td className="border border-black" colSpan={2}>{format(new Date(), 'yyyy. MM. dd.')}</td>
            <td className="border border-black"></td>
            <th className="border border-black bg-gray-100">합계</th>
            <th className="border border-black bg-gray-100">국비</th>
            <th className="border border-black bg-gray-100">시비</th>
            <th className="border border-black bg-gray-100">비고</th>
          </tr>
          <tr className="h-7">
            <th className="border border-black bg-gray-100">수급자(성명)</th>
            <td className="border border-black" colSpan={2}>{client.name}</td>
            <th className="border border-black bg-gray-100">담당 제공인력</th>
            <td className="border border-black" colSpan={2}>{assignedStaffName || assignedStaff?.name || ''}</td>
            <td className="border border-black text-left pl-1">전체프로그램 이용시간</td>
            <td className="border border-black font-bold">{fmt(sumFund('합계'))}</td>
            <td className="border border-black">{fmt(sumFund('국비'))}</td>
            <td className="border border-black">{fmt(sumFund('시비'))}</td>
            <td className="border border-black bg-gray-100">{pct(sumFund('시비'))}%</td>
          </tr>
          <tr className="h-7">
            <th className="border border-black bg-gray-100" rowSpan={2}>수급시간</th>
            <td className="border border-black" rowSpan={2}>
              <div className="text-[9px]">국비</div>
              <div>{allottedHours === 132 ? '■' : '□'} 월 132시간</div>
              <div>{allottedHours === 176 ? '■' : '□'} 월 176시간</div>
            </td>
            <td className="border border-black" rowSpan={2}>
              <div className="text-[9px]">시비</div>
              <div>■ 월 {cityHours}시간</div>
            </td>
            <th className="border border-black bg-pink-100" colSpan={3} rowSpan={2}>총 활동시간<br/><span className="font-bold">{fmt(totalActivityTime)}</span></th>
            <td className="border border-black text-left pl-1">자체 내부 프로그램 이용시간</td>
            <td className="border border-black">{fmt(totals.내부.합계)}</td>
            <td className="border border-black">{fmt(totals.내부.국비)}</td>
            <td className="border border-black">{fmt(totals.내부.시비)}</td>
            <td className="border border-black bg-gray-100">{pct(totals.내부.합계)}%</td>
          </tr>
          <tr className="h-7">
            <td className="border border-black text-left pl-1">자체 외부 프로그램 이용시간</td>
            <td className="border border-black">{fmt(totals.외부.합계)}</td>
            <td className="border border-black">{fmt(totals.외부.국비)}</td>
            <td className="border border-black">{fmt(totals.외부.시비)}</td>
            <td className="border border-black bg-gray-100">{pct(totals.외부.합계)}%</td>
          </tr>
          <tr className="h-7">
            <th className="border border-black bg-gray-100">총 계획시간</th>
            <td className="border border-black" colSpan={2}>월 ( {Number.isInteger(totalPlannedTime) ? totalPlannedTime : totalPlannedTime.toFixed(1)} )시간</td>
            <th className="border border-black bg-pink-100">프로그램 시간</th>
            <th className="border border-black bg-pink-100" colSpan={2}>송영시간</th>
            <td className="border border-black text-left pl-1">협력기관 이용시간</td>
            <td className="border border-black">{fmt(totals.협력.합계)}</td>
            <td className="border border-black">{fmt(totals.협력.국비)}</td>
            <td className="border border-black">{fmt(totals.협력.시비)}</td>
            <td className="border border-black bg-gray-100">{pct(totals.협력.합계)}%</td>
          </tr>
          <tr className="h-7">
            <th className="border border-black bg-gray-100">계획시간 축소 사유</th>
            <td className="border border-black text-left px-1 whitespace-pre-wrap" colSpan={2}>{reducedHoursReason || ''}</td>
            <td className="border border-black bg-pink-50 font-bold">{fmt(programTime)}</td>
            <td className="border border-black bg-pink-50 font-bold" colSpan={2}>{fmt(transTime)}</td>
            <td className="border border-black text-left pl-1">송영서비스 이용시간</td>
            <td className="border border-black">{fmt(totals.송영.합계)}</td>
            <td className="border border-black">{fmt(totals.송영.국비)}</td>
            <td className="border border-black">{fmt(totals.송영.시비)}</td>
            <td className="border border-black bg-gray-100">{pct(totals.송영.합계)}%</td>
          </tr>
        </tbody>
      </table>

      <table className="w-full border-collapse border text-center text-[9px] leading-snug">
        <colgroup>
          <col className="w-[3%]" />
          <col className="w-[3%]" />
          <col className="w-[6%]" />
          <col className="w-[3%]" />
          <col className="w-[4%]" />
          <col className="w-[5%]" />
          <col className="w-[5%]" />
          <col className="w-[13%]" />
          <col className="w-[3%]" />
          <col className="w-[4%]" />
          <col className="w-[5%]" />
          <col className="w-[5%]" />
          <col className="w-[13%]" />
          <col className="w-[10%]" />
          <col className="w-[4%]" />
          <col className="w-[4%]" />
          <col className="w-[4%]" />
          <col className="w-[4%]" />
          <col className="w-[5%]" />
        </colgroup>
        <thead>
          <tr className="bg-blue-50">
            <th className="border border-black py-1" rowSpan={2}>날짜</th>
            <th className="border border-black py-1" rowSpan={2}>요일</th>
            <th className="border border-black py-1" rowSpan={2}>서비스<br/>제공자</th>
            <th className="border border-black py-1" colSpan={5}>활동계획</th>
            <th className="border border-black py-1" colSpan={5}>활동기록</th>
            <th className="border border-black py-1" rowSpan={2}>개별 특이사항</th>
            <th className="border border-black py-1" rowSpan={2}>내부</th>
            <th className="border border-black py-1" rowSpan={2}>외부</th>
            <th className="border border-black py-1" rowSpan={2}>협력</th>
            <th className="border border-black py-1" rowSpan={2}>송영</th>
            <th className="border border-black py-1" rowSpan={2}>합계</th>
          </tr>
          <tr className="bg-blue-50">
            <th className="border border-black py-0.5">재원</th>
            <th className="border border-black py-0.5">구분</th>
            <th className="border border-black py-0.5">시작</th>
            <th className="border border-black py-0.5">종료</th>
            <th className="border border-black py-0.5">프로그램</th>
            <th className="border border-black py-0.5">재원</th>
            <th className="border border-black py-0.5">구분</th>
            <th className="border border-black py-0.5">시작</th>
            <th className="border border-black py-0.5">종료</th>
            <th className="border border-black py-0.5">프로그램</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const len = Math.max(1, r.planSlots.length, r.recordSlots.length);
            const daySum = r.recordSlots.reduce((s, x) => s + x.hours, 0);
            return Array.from({ length: len }).map((_, j) => {
              const p = r.planSlots[j];
              const rec = r.recordSlots[j];
              const hr = rec?.hours || 0;
              const cat = rec?.category;
              return (
                <tr key={`${i}-${j}`} className="min-h-[24px]">
                  {j === 0 && <td className="border border-black align-middle" rowSpan={len}>{r.dayStr}</td>}
                  {j === 0 && <td className="border border-black align-middle" rowSpan={len}>{r.dayOfWeek}</td>}
                  {j === 0 && <td className="border border-black align-middle" rowSpan={len}>{r.provider}</td>}
                  <td className="border border-black">{p?.fund || ''}</td>
                  <td className="border border-black">{p?.category || ''}</td>
                  <td className="border border-black">{p?.startTime || ''}</td>
                  <td className="border border-black">{p?.endTime || ''}</td>
                  <td className="border border-black text-left px-1">{p?.program || ''}</td>
                  <td className="border border-black">{rec?.fund || ''}</td>
                  <td className="border border-black">{rec?.category || ''}</td>
                  <td className="border border-black">{rec?.startTime || ''}</td>
                  <td className="border border-black">{rec?.endTime || ''}</td>
                  <td className="border border-black text-left px-1">{rec?.program || ''}</td>
                  {j === 0 && <td className="border border-black align-middle text-left px-1 whitespace-pre-wrap" rowSpan={len}>{r.noteText}</td>}
                  <td className="border border-black">{cat === '내부' ? fmt(hr) : '0.0'}</td>
                  <td className="border border-black">{cat === '외부' ? fmt(hr) : '0.0'}</td>
                  <td className="border border-black">{cat === '협력' ? fmt(hr) : '0.0'}</td>
                  <td className="border border-black">{cat === '송영' ? fmt(hr) : '0.0'}</td>
                  {j === 0 && <td className="border border-black align-middle font-bold" rowSpan={len}>{daySum > 0 ? fmt(daySum) : ''}</td>}
                </tr>
              );
            });
          })}
          <tr className="bg-gray-100 h-6">
            <td className="border border-black font-bold" colSpan={14}>합계</td>
            <td className="border border-black font-bold">{fmt(totals.내부.합계)}</td>
            <td className="border border-black font-bold">{fmt(totals.외부.합계)}</td>
            <td className="border border-black font-bold">{fmt(totals.협력.합계)}</td>
            <td className="border border-black font-bold">{fmt(totals.송영.합계)}</td>
            <td className="border border-black font-bold">{fmt(totalActivityTime)}</td>
          </tr>
        </tbody>
      </table>

      <div className="mt-2 text-[10px]">
        <p>※ 협력기관 이용 프로그램은 구분이 가능하도록 (협)표시 및 협력기관명을 표기해야 합니다.</p>
        <p className="mt-1">(기관명)은 상기 기록지의 내용대로 서비스를 제공하였음을 확인합니다.</p>
        <div className="flex justify-end items-end mt-4 pr-10">
          <div className="text-right">
            <div className="mb-2">{organizationName || ''} (인)</div>
            <div>{client?.name} (인)</div>
          </div>
        </div>
      </div>
    </>
  );
}
