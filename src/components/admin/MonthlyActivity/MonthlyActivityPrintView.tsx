import React, { useState } from 'react';
import { format } from 'date-fns';
import type { Beneficiary } from '../../../types/beneficiary';
import type { User as AppUser } from '../../../types/user';
import PrintViewShell from './PrintViewShell';
import {
  NationalSummaryTable,
  NationalTotalsRow,
  DailyHourCells,
  CitySlotHeaderCells,
  CitySlotCells,
  CityCategoryHourCells,
  CityTotalsRow,
  PrintFooter,
  SealToggle,
} from './printViewParts';
import {
  fmtHours,
  sumFundOf,
  pctOf,
  type MonthlyReportRow as ReportRow,
  type CityReportRowBase,
  type CityReportData as CityReportDataOf,
} from './printViewShared';

interface CityReportRow extends CityReportRowBase {
  noteText: string;
}
type CityReportData = CityReportDataOf<CityReportRow>;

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
  /** 기관 직인 data URI(PNG) — 있으면 '직인 포함' 토글이 노출되고 푸터에 합성된다. */
  sealImageDataUrl?: string;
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
  organizationName,
  sealImageDataUrl,
  printRef
}: Props) {
  const { rows, cityReportData } = reportData;
  const isCity = !!cityReportData;
  const staffName = assignedStaffName || assignedStaff?.name || '';
  // 기본 ON: 직인이 등록돼 있으면 출력물에 포함한다. 체크 해제 시 미표시.
  const [includeSeal, setIncludeSeal] = useState(true);
  const effectiveSeal = includeSeal ? sealImageDataUrl : undefined;

  return (
    <PrintViewShell
      title="활동 기록지 미리보기"
      headerClassName="relative z-10"
      printRef={printRef}
      onPdfDownload={() => handlePdfDownload(printRef)}
      onClose={onClose}
      headerExtras={sealImageDataUrl ? <SealToggle checked={includeSeal} onChange={setIncludeSeal} /> : undefined}
    >
      {isCity && cityReportData ? (
        <CityBody
          cityData={cityReportData}
          client={client}
          staffName={staffName}
          currentMonth={currentMonth}
          organizationName={organizationName}
          sealImageDataUrl={effectiveSeal}
        />
      ) : (<>
      <h1 className="text-center text-xl font-bold mb-4 tracking-tight">주간활동서비스 월별 활동계획 및 기록지({format(currentMonth, 'yyyy년 MM월')})</h1>

      <NationalSummaryTable
        client={client}
        staffName={staffName}
        currentMonth={currentMonth}
        summary={reportData}
      />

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
            <tr key={i} className={`h-[28px] ${r.hasIssue ? 'bg-[#ffebee]' : ''}`}>
              <td className="border border-black py-1 align-middle">{r.dayStr}</td>
              <td className="border border-black py-1 align-middle">{r.dayOfWeek}</td>
              <td className="border border-black py-1 align-middle">{r.provider}</td>
              <td className="border border-black text-left px-1.5 py-1 whitespace-pre-line align-middle">{r.planText}</td>
              <td className="border border-black text-left px-1.5 py-1 whitespace-pre-line align-middle">{r.recordText}</td>
              <td className="border border-black text-left px-1.5 py-1 whitespace-pre-line align-middle">{r.noteText}</td>
              <DailyHourCells row={r} />
            </tr>
            );
          })}
          <NationalTotalsRow labelColSpan={6} summary={reportData} />
        </tbody>
      </table>

      <PrintFooter
        textSizeClass="text-xs"
        confirmationText="(기관명)은 상기 기록지의 내용대로 서비스를 제공하였음을 확인합니다."
        organizationLabel={organizationName || '경기도지적발달장애인복지협회 파주시지부(파주시 발달장애인 주간활동센터)'}
        clientName={client?.name}
        sealImageDataUrl={effectiveSeal}
        showPaperSpec
      />
      </>)}
    </PrintViewShell>
  );
}

interface CityBodyProps {
  cityData: CityReportData;
  client: Beneficiary;
  staffName: string;
  currentMonth: Date;
  organizationName?: string;
  sealImageDataUrl?: string;
}

function CityBody({ cityData, client, staffName, currentMonth, organizationName, sealImageDataUrl }: CityBodyProps) {
  const { rows, totals, programTime, transTime, totalActivityTime, totalPlannedTime, allottedHours, cityHours, reducedHoursReason } = cityData;
  const sumFund = sumFundOf(totals);
  const fmt = fmtHours;
  const pct = pctOf(totalActivityTime);

  return (
    <>
      <h1 className="text-center text-xl font-bold mb-3 tracking-tight">
        주간활동서비스 월별 활동계획 및 기록지 ({format(currentMonth, 'M월')})
      </h1>

      <table className="w-full border-collapse border text-center text-[10px] mb-2">
        <colgroup>
          <col className="w-[8%]" />
          <col className="w-[10%]" />
          <col className="w-[9%]" />
          <col className="w-[12%]" />
          <col className="w-[3%]" />
          <col className="w-[5%]" />
          <col className="w-[21%]" />
          <col className="w-[10%]" />
          <col className="w-[7%]" />
          <col className="w-[7%]" />
          <col className="w-[8%]" />
        </colgroup>
        <tbody>
          <tr className="h-7">
            <th className="border border-black bg-gray-100">작성자</th>
            <td className="border border-black" colSpan={2}>{staffName}</td>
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
            <td className="border border-black" colSpan={2}>{staffName}</td>
            <td className="border border-black text-left pl-1">전체프로그램 이용시간</td>
            <td className="border border-black font-bold">{fmt(sumFund('합계'))}</td>
            <td className="border border-black">{fmt(sumFund('국비'))}</td>
            <td className="border border-black">{fmt(sumFund('시비'))}</td>
            <td className="border border-black bg-gray-100">{pct(sumFund('시비'))}%</td>
          </tr>
          <tr className="h-7">
            {/* html2canvas(PDF 다운로드)는 rowSpan 셀의 세로 가운데 정렬(td/th 기본 vertical-align:middle)
                콘텐츠를 첫 행 높이 기준으로 오프셋 계산해, 가운데/아래 줄('수급시간', '■ 월 132시간' 등)이
                캡처에서 통째로 누락된다(#44 회귀). align-top 으로 정렬 오프셋을 없애 콘텐츠를 항상 렌더되는
                위쪽(첫 행) 영역에 고정한다. 화면 미리보기는 셀이 늘어나 동일하게 보인다. */}
            <th className="border border-black bg-gray-100 align-top" rowSpan={2}>수급시간</th>
            <td className="border border-black align-top leading-tight" rowSpan={2}>
              <div className="text-[9px]">국비</div>
              <div>{allottedHours === 132 ? '■' : '□'} 월 132시간</div>
              <div>{allottedHours === 176 ? '■' : '□'} 월 176시간</div>
            </td>
            <td className="border border-black align-top leading-tight" rowSpan={2}>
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
            <CitySlotHeaderCells />
            <CitySlotHeaderCells />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const len = Math.max(1, r.planSlots.length, r.recordSlots.length);
            const daySum = r.recordSlots.reduce((s, x) => s + x.hours, 0);
            return Array.from({ length: len }).map((_, j) => {
              const p = r.planSlots[j];
              const rec = r.recordSlots[j];
              return (
                <tr key={`${i}-${j}`} className={`h-[31px] ${r.hasIssue ? 'bg-[#ffebee]' : ''}`}>
                  {j === 0 && <td className="border border-black align-middle" rowSpan={len}>{r.dayStr}</td>}
                  {j === 0 && <td className="border border-black align-middle" rowSpan={len}>{r.dayOfWeek}</td>}
                  {j === 0 && <td className="border border-black align-middle" rowSpan={len}>{r.provider}</td>}
                  <CitySlotCells slot={p} />
                  <CitySlotCells slot={rec} />
                  {j === 0 && <td className="border border-black align-middle text-left px-1 whitespace-pre-wrap" rowSpan={len}>{r.noteText}</td>}
                  <CityCategoryHourCells slot={rec} />
                  {j === 0 && <td className="border border-black align-middle font-bold" rowSpan={len}>{daySum > 0 ? fmt(daySum) : ''}</td>}
                </tr>
              );
            });
          })}
          <CityTotalsRow labelColSpan={14} totals={totals} totalActivityTime={totalActivityTime} />
        </tbody>
      </table>

      <PrintFooter
        textSizeClass="text-[10px]"
        confirmationText="(기관명)은 상기 기록지의 내용대로 서비스를 제공하였음을 확인합니다."
        organizationLabel={organizationName || ''}
        clientName={client?.name}
        sealImageDataUrl={sealImageDataUrl}
      />
    </>
  );
}
