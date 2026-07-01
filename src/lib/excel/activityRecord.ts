import { toast } from 'react-hot-toast';
import { logger } from '../logger';
import { toLocalDateStr } from '../dateUtils';
import type { CitySplitSlot } from '../../hooks/monthlyActivityReport/utils';
import {
    fmtHours,
    sumFundOf,
    pctOf,
    type CityTotals,
} from '../../components/admin/MonthlyActivity/printViewShared';

export interface ExcelMonthlyActivityRecordRow {
    date: Date;
    dayStr: string;
    dayOfWeek: string;
    provider: string;
    planText: string;
    recordText: string;
    noteText: string;
    dailyInternal: number;
    dailyExternal: number;
    dailyCoop: number;
    dailyTrans: number;
}

export interface ExcelMonthlyActivityRecordData {
    month: string; // 'yyyy-MM'
    clientName: string;
    providerName: string;
    allottedHours: number;
    totalInternalTime: number;
    totalExternalTime: number;
    totalCoopTime: number;
    totalTransTime: number;
    totalPlannedTime: number;
    totalActivityTime: number;
    rows: ExcelMonthlyActivityRecordRow[];
}

// 요일 한글 약어 (일~토). getDay() 인덱스(0=일)와 일치한다.
const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

/** Date → 로컬 'YYYY-MM-DD'. 공용 dateUtils.toLocalDateStr 로 일원화 (기존 import 호환 위해 재노출). */
export const toLocalYmd = toLocalDateStr;

/**
 * 월별 활동기록지의 데이터 행 1건을, 엑셀 시트에 넣을 셀 배열로 변환한다.
 * 줄바꿈(\n)은 셀 가독성을 위해 ' / ' 로 치환한다. (순수 함수)
 */
export function monthlyRecordRowToCells(
    r: ExcelMonthlyActivityRecordRow,
): (string | number)[] {
    return [
        r.dayStr,
        r.dayOfWeek,
        r.provider,
        r.planText.replace(/\n/g, ' / '),
        r.recordText.replace(/\n/g, ' / '),
        r.noteText.replace(/\n/g, ' / '),
        r.dailyInternal,
        r.dailyExternal,
        r.dailyCoop,
        r.dailyTrans,
    ];
}

/** 양식 한 행의 슬롯 정보. program 이 있으면 프로그램 열을 미리 채운다. */
export interface TemplateSlotRow {
    slot: string;
    program?: string;
}

export interface BuildTemplateRowsOptions {
    beneficiaries: string[];
    timeSlots: string[];
    startDate?: Date;
    endDate?: Date;
    excludeWeekends?: boolean;
    excludeHolidays?: boolean;
    holidays?: Record<string, string>;
    /**
     * (이용자 인덱스, 'YYYY-MM-DD') → 그날 생성할 슬롯 행 목록.
     * - 배열 반환: 그 슬롯들로 행 생성 (빈 배열이면 그날 행 생성 안 함)
     * - null 반환: 기본 timeSlots 전체로 폴백
     * 미지정 시 모든 날에 timeSlots 전체를 생성한다 (기존 동작).
     */
    resolveSlots?: (beneficiaryIndex: number, dateYMD: string) => TemplateSlotRow[] | null;
}

/**
 * 활동기록 업로드 양식의 '이용자 × 날짜 × 시간대' 데이터 행을 미리 생성한다. (순수 함수)
 *
 * - 기간/이용자가 충분하지 않으면(startDate·endDate 누락 또는 이용자 0명) 빈 배열을 반환한다.
 *   → 호출 측은 이 경우 샘플 행을 대신 추가한다.
 * - excludeWeekends 가 true 면 토(6)·일(0) 을 건너뛴다.
 * - excludeHolidays 가 true 면 holidays 맵에 있는 날짜(YYYY-MM-DD)를 건너뛴다.
 * - 각 행은 날짜('YYYY-MM-DD (요일)')/이용자/시간대/상태(완료)를 채우고,
 *   resolveSlots 가 프로그램명을 주면 프로그램 열도 미리 채운다.
 */
export function buildActivityRecordTemplateRows({
    beneficiaries,
    timeSlots,
    startDate,
    endDate,
    excludeWeekends = false,
    excludeHolidays = false,
    holidays = {},
    resolveSlots,
}: BuildTemplateRowsOptions): string[][] {
    if (!startDate || !endDate || beneficiaries.length === 0) return [];

    const rows: string[][] = [];
    const end = new Date(endDate);
    for (const [benIndex, name] of beneficiaries.entries()) {
        const currentDate = new Date(startDate);
        while (currentDate <= end) {
            const day = currentDate.getDay();
            const isWeekend = day === 0 || day === 6;

            const dateYMD = toLocalYmd(currentDate);
            const isHoliday = !!holidays[dateYMD];

            const skipWeekend = excludeWeekends && isWeekend;
            const skipHoliday = excludeHolidays && isHoliday;

            if (!skipWeekend && !skipHoliday) {
                const dateString = `${dateYMD} (${DAY_NAMES[day]})`;
                const slotRows: TemplateSlotRow[] =
                    resolveSlots?.(benIndex, dateYMD) ?? timeSlots.map(slot => ({ slot }));
                for (const { slot, program } of slotRows) {
                    // 날짜/이용자/시간대/(계획 프로그램)/상태(완료)를 채우고 나머지는 작성자가 입력
                    rows.push([dateString, name, slot, program ?? '', '', '', '완료', '', '']);
                }
            }
            currentDate.setDate(currentDate.getDate() + 1);
        }
    }
    return rows;
}

export async function downloadMonthlyActivityRecordExcel(
    data: ExcelMonthlyActivityRecordData,
    filename = '월별활동기록지',
    { onError }: { onError?: (msg: string) => void } = {},
) {
    if (!data.rows || data.rows.length === 0) {
        onError?.('다운로드할 데이터가 없습니다.');
        return false;
    }

    const XLSX = await import('@e965/xlsx');

    const summaryRows = [
        ['월별 활동계획 및 기록지'],
        ['수급자', data.clientName, '제공인력', data.providerName, '해당월', data.month],
        ['총계획시간(시간)', data.totalPlannedTime, '총활동시간(시간)', data.totalActivityTime],
        ['내부시간(시간)', data.totalInternalTime, '외부시간(시간)', data.totalExternalTime, '협력시간(시간)', data.totalCoopTime, '송영시간(시간)', data.totalTransTime],
        []
    ];

    const dataHeaders = ['날짜', '요일', '서비스제공자', '활동계획', '활동기록', '특이사항', '내부(h)', '외부(h)', '협력(h)', '송영(h)'];
    const rowData = data.rows.map(monthlyRecordRowToCells);

    const ws = XLSX.utils.aoa_to_sheet([...summaryRows, dataHeaders, ...rowData]);

    ws['!cols'] = [
        { wch: 8 },   // 날짜
        { wch: 6 },   // 요일
        { wch: 12 },  // 서비스제공자
        { wch: 40 },  // 활동계획
        { wch: 40 },  // 활동기록
        { wch: 25 },  // 특이사항
        { wch: 8 },   // 내부
        { wch: 8 },   // 외부
        { wch: 8 },   // 협력
        { wch: 8 },   // 송영
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '월별활동기록지');
    XLSX.writeFile(wb, `${filename}.xlsx`);
}

// ───────────────────────── 시비(국/시 분할) 월별 활동기록지 엑셀 ─────────────────────────

/** 시비 기록지 표의 1일 행 (화면 CityBody 가 쓰는 것과 동일한 필드) */
export interface ExcelCityRecordRow {
    dayStr: string;
    dayOfWeek: string;
    provider: string;
    noteText: string;
    planSlots: CitySplitSlot[];
    recordSlots: CitySplitSlot[];
}

export interface ExcelMonthlyCityActivityRecordData {
    /** 제목용 월 표기 (예: '6월') */
    monthLabel: string;
    /** 요약표 해당월 (예: '2026-06') */
    month: string;
    /** 작성일자 표기 문자열 (예: '2026. 06. 30.') — Date 생성은 호출 측(테스트 결정성) */
    todayStr: string;
    clientName: string;
    providerName: string;
    organizationName: string;
    /** 국비 수급시간(132/176 등) */
    allottedHours: number;
    /** 시비 수급시간 */
    cityHours: number;
    totalActivityTime: number;
    totalPlannedTime: number;
    programTime: number;
    transTime: number;
    reducedHoursReason: string;
    totals: CityTotals;
    rows: ExcelCityRecordRow[];
}

/** 시비 상세표 컬럼 수: 날짜/요일/제공자 + 계획5 + 기록5 + 특이사항 + 내부/외부/협력/송영/합계 = 19 */
const CITY_NCOL = 19;

/**
 * 시비 기록지 하루치를 엑셀 셀 2차원 배열로 변환한다. (순수 함수)
 * 화면 CityBody 와 동일하게 하루당 max(계획슬롯, 기록슬롯) 행을 만들고, 슬롯 j의 계획/기록을 같은 행에 둔다.
 * 날짜/요일/제공자/특이사항/합계는 첫 행에만 값(나머지는 빈칸) — 호출 측에서 세로 병합한다.
 * 카테고리 시간 4칸은 기록 슬롯의 카테고리에 해당하는 칸에만 값(그 외 0), 합계는 그날 기록시간 합.
 */
export function cityRecordDayToCells(row: ExcelCityRecordRow): (string | number)[][] {
    const len = Math.max(1, row.planSlots.length, row.recordSlots.length);
    const daySum = row.recordSlots.reduce((s, x) => s + x.hours, 0);
    const out: (string | number)[][] = [];
    for (let j = 0; j < len; j++) {
        const p = row.planSlots[j];
        const rec = row.recordSlots[j];
        const cat = rec?.category;
        const recHr = rec?.hours ?? 0;
        out.push([
            j === 0 ? row.dayStr : '',
            j === 0 ? row.dayOfWeek : '',
            j === 0 ? row.provider : '',
            p?.fund ?? '', p?.category ?? '', p?.startTime ?? '', p?.endTime ?? '', p?.program ?? '',
            rec?.fund ?? '', rec?.category ?? '', rec?.startTime ?? '', rec?.endTime ?? '', rec?.program ?? '',
            j === 0 ? row.noteText : '',
            cat === '내부' ? Number(fmtHours(recHr)) : 0,
            cat === '외부' ? Number(fmtHours(recHr)) : 0,
            cat === '협력' ? Number(fmtHours(recHr)) : 0,
            cat === '송영' ? Number(fmtHours(recHr)) : 0,
            j === 0 ? (daySum > 0 ? Number(fmtHours(daySum)) : '') : '',
        ]);
    }
    return out;
}

/**
 * ExcelJS 워크시트에 테두리·배경·병합 등 서식을 입히는 공용 헬퍼 묶음.
 * 국비/시비 기록지 엑셀이 동일한 스타일(얇은 격자선·헤더 배경·소수 서식)을 공유한다.
 * (@e965/xlsx 커뮤니티 버전은 셀 서식을 파일에 기록하지 못해 ExcelJS 를 쓴다.)
 */
function makeSheetStyler(ws: import('exceljs').Worksheet) {
    type Align = Partial<import('exceljs').Alignment>;
    const GRAY = 'FFF3F4F6';
    const BLUE = 'FFEFF6FF';
    const PINK = 'FFFDECEF';
    const thin = { style: 'thin' as const, color: { argb: 'FF888888' } };
    const boxBorder = { top: thin, left: thin, bottom: thin, right: thin };
    const fillOf = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
    const midCenter: Align = { vertical: 'middle', horizontal: 'center', wrapText: true };
    const midLeft: Align = { vertical: 'middle', horizontal: 'left', wrapText: true };

    // 사각 영역에 서식 적용 (병합 셀도 테두리가 온전히 보이도록 범위 내 모든 셀에 건다)
    const eachInRange = (r1: number, c1: number, r2: number, c2: number, fn: (cell: import('exceljs').Cell) => void) => {
        for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) fn(ws.getCell(r, c));
    };
    const border = (r1: number, c1: number, r2: number, c2: number) => eachInRange(r1, c1, r2, c2, cell => { cell.border = boxBorder; });
    const fill = (r1: number, c1: number, r2: number, c2: number, argb: string) => eachInRange(r1, c1, r2, c2, cell => { cell.fill = fillOf(argb); });
    const align = (r1: number, c1: number, r2: number, c2: number, a: Align) => eachInRange(r1, c1, r2, c2, cell => { cell.alignment = a; });
    const bold = (r1: number, c1: number, r2: number, c2: number) => eachInRange(r1, c1, r2, c2, cell => { cell.font = { ...(cell.font ?? {}), bold: true }; });
    const decimal = (r1: number, c1: number, r2: number, c2: number) => eachInRange(r1, c1, r2, c2, cell => { if (typeof cell.value === 'number') cell.numFmt = '0.0'; });

    // 병합 셀에 값+서식을 한 번에 넣는 헬퍼 (단일 셀이면 병합 생략)
    const put = (
        r1: number, c1: number, r2: number, c2: number,
        value: string | number,
        opts: { fill?: string; bold?: boolean; align?: Align; numFmt?: string } = {},
    ) => {
        if (r2 > r1 || c2 > c1) ws.mergeCells(r1, c1, r2, c2);
        const cell = ws.getCell(r1, c1);
        cell.value = value;
        if (opts.fill) cell.fill = fillOf(opts.fill);
        if (opts.bold) cell.font = { ...(cell.font ?? {}), bold: true };
        cell.alignment = opts.align ?? midCenter;
        if (opts.numFmt && typeof value === 'number') cell.numFmt = opts.numFmt;
    };
    return { GRAY, BLUE, PINK, fillOf, midCenter, midLeft, border, fill, align, bold, decimal, put };
}

/**
 * 시비(국/시 분할) 월별 활동기록지를 화면 인쇄본과 동일한 서식으로 엑셀 저장한다.
 * 요약 블록 + 상세표(계획/기록 슬롯 분할) + 합계 행 + 서명란을 하나의 시트에 담고,
 * 하루가 여러 슬롯이면 날짜/요일/제공자/특이사항/합계 셀을 세로 병합한다.
 * 테두리·헤더 배경·가운데 정렬 등 서식이 필요해 ExcelJS 로 생성한다
 * (@e965/xlsx 커뮤니티 버전은 셀 서식을 파일에 기록하지 못함).
 * (직인 이미지는 인쇄 전용이라 엑셀에는 포함하지 않는다.)
 */
export async function downloadMonthlyCityActivityRecordExcel(
    data: ExcelMonthlyCityActivityRecordData,
    filename = '월별활동기록지',
    { onError }: { onError?: (msg: string) => void } = {},
) {
    if (!data.rows || data.rows.length === 0) {
        onError?.('다운로드할 데이터가 없습니다.');
        return false;
    }

    try {
        const ExcelJS = (await import('exceljs')).default;
        const { saveAs } = await import('file-saver');

        const num = (n: number) => Number(fmtHours(n));
        const fund = sumFundOf(data.totals);
        const pct = pctOf(data.totalActivityTime);
        const plannedStr = Number.isInteger(data.totalPlannedTime)
            ? String(data.totalPlannedTime)
            : data.totalPlannedTime.toFixed(1);

        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet('월별활동기록지');

        // 열 너비 (19열)
        ws.columns = [6, 5, 10, 5, 5, 6, 6, 20, 5, 5, 6, 6, 20, 22, 6, 6, 6, 6, 6].map(w => ({ width: w }));

        const { GRAY, BLUE, PINK, midCenter, midLeft, border, fill, align, bold, decimal, put } = makeSheetStyler(ws);
        const label = { fill: GRAY, bold: true, align: midCenter };
        const t = data.totals;
        // 재원별(오른쪽) 한 행: 라벨(I:N) + 합계(O) + 국비(P:Q) + 시비(R) + 비율(S)
        const catRight = (r: number, text: string, key: keyof CityTotals, ratio: number) => {
            put(r, 9, r, 14, text, { align: midLeft });
            put(r, 15, r, 15, num(t[key].합계), { align: midCenter, numFmt: '0.0' });
            put(r, 16, r, 17, num(t[key].국비), { align: midCenter, numFmt: '0.0' });
            put(r, 18, r, 18, num(t[key].시비), { align: midCenter, numFmt: '0.0' });
            put(r, 19, r, 19, `${ratio}%`, { align: midCenter, fill: GRAY });
        };

        // ── 제목 ──
        const T = ws.addRow([`주간활동서비스 월별 활동계획 및 기록지 (${data.monthLabel})`]).number;
        ws.mergeCells(T, 1, T, CITY_NCOL);
        ws.getCell(T, 1).font = { bold: true, size: 14 };
        ws.getCell(T, 1).alignment = midCenter;
        ws.getRow(T).height = 24;

        // ── 요약표 (화면과 동일: 왼쪽 메타 + 오른쪽 재원별 합계/국비/시비/비고) ──
        // 행1: 작성자/작성일자 + 오른쪽 헤더(합계·국비·시비·비고)
        put(2, 1, 2, 2, '작성자', label); put(2, 3, 2, 4, data.providerName, { align: midLeft });
        put(2, 5, 2, 6, '작성일자', label); put(2, 7, 2, 8, data.todayStr, { align: midLeft });
        put(2, 9, 2, 14, '', {});
        put(2, 15, 2, 15, '합계', label); put(2, 16, 2, 17, '국비', label); put(2, 18, 2, 18, '시비', label); put(2, 19, 2, 19, '비고', label);
        // 행2: 수급자/담당 + 전체프로그램 이용시간 (재원 합산이라 직접 채움, 비고=시비 비중)
        put(3, 1, 3, 2, '수급자(성명)', label); put(3, 3, 3, 4, data.clientName, { align: midLeft });
        put(3, 5, 3, 6, '담당 제공인력', label); put(3, 7, 3, 8, data.providerName, { align: midLeft });
        put(3, 9, 3, 14, '전체프로그램 이용시간', { align: midLeft });
        put(3, 15, 3, 15, num(fund('합계')), { align: midCenter, numFmt: '0.0' });
        put(3, 16, 3, 17, num(fund('국비')), { align: midCenter, numFmt: '0.0' });
        put(3, 18, 3, 18, num(fund('시비')), { align: midCenter, numFmt: '0.0' });
        put(3, 19, 3, 19, `${pct(fund('시비'))}%`, { align: midCenter, fill: GRAY });
        // 행3: 수급시간(국비/시비) + 자체 내부
        put(4, 1, 4, 2, '수급시간(국비)', label);
        put(4, 3, 4, 4, `${data.allottedHours === 132 ? '■' : '□'} 월 132시간\n${data.allottedHours === 176 ? '■' : '□'} 월 176시간`, { align: midLeft });
        put(4, 5, 4, 6, '수급시간(시비)', label); put(4, 7, 4, 8, `■ 월 ${data.cityHours}시간`, { align: midLeft });
        catRight(4, '자체 내부 프로그램 이용시간', '내부', pct(t.내부.합계));
        ws.getRow(4).height = 30;
        // 행4: 총 활동시간 + 자체 외부
        put(5, 1, 5, 2, '총 활동시간', label); put(5, 3, 5, 8, num(data.totalActivityTime), { align: midCenter, numFmt: '0.0', fill: PINK, bold: true });
        catRight(5, '자체 외부 프로그램 이용시간', '외부', pct(t.외부.합계));
        // 행5: 총 계획시간/프로그램 시간 + 협력기관
        put(6, 1, 6, 2, '총 계획시간', label); put(6, 3, 6, 4, `월 ( ${plannedStr} ) 시간`, { align: midLeft });
        put(6, 5, 6, 6, '프로그램 시간', label); put(6, 7, 6, 8, num(data.programTime), { align: midCenter, numFmt: '0.0' });
        catRight(6, '협력기관 이용시간', '협력', pct(t.협력.합계));
        // 행6: 계획시간 축소 사유/송영시간 + 송영서비스
        put(7, 1, 7, 2, '계획시간 축소 사유', label); put(7, 3, 7, 4, data.reducedHoursReason || '', { align: midLeft });
        put(7, 5, 7, 6, '송영시간', label); put(7, 7, 7, 8, num(data.transTime), { align: midCenter, numFmt: '0.0' });
        catRight(7, '송영서비스 이용시간', '송영', pct(t.송영.합계));
        border(2, 1, 7, CITY_NCOL);

        ws.addRow([]); // 빈 줄

        // ── 상세표 머리글 (2줄) ──
        const h1 = ws.addRow(['날짜', '요일', '서비스제공자', '활동계획', '', '', '', '', '활동기록', '', '', '', '', '개별 특이사항', '내부', '외부', '협력', '송영', '합계']).number;
        const h2 = ws.addRow(['', '', '', '재원', '구분', '시작', '종료', '프로그램', '재원', '구분', '시작', '종료', '프로그램', '', '', '', '', '', '']).number;
        ws.mergeCells(h1, 1, h2, 1);   // 날짜
        ws.mergeCells(h1, 2, h2, 2);   // 요일
        ws.mergeCells(h1, 3, h2, 3);   // 서비스제공자
        ws.mergeCells(h1, 4, h1, 8);   // 활동계획
        ws.mergeCells(h1, 9, h1, 13);  // 활동기록
        ws.mergeCells(h1, 14, h2, 14); // 개별 특이사항
        for (let c = 15; c <= 19; c++) ws.mergeCells(h1, c, h2, c); // 내부~합계
        fill(h1, 1, h2, CITY_NCOL, BLUE); bold(h1, 1, h2, CITY_NCOL); align(h1, 1, h2, CITY_NCOL, midCenter);

        // ── 상세표 본문 (하루당 슬롯 수만큼 행, 날짜/요일/제공자/특이사항/합계 세로 병합) ──
        const firstDataRow = h2 + 1;
        for (const row of data.rows) {
            const dayCells = cityRecordDayToCells(row);
            let start = firstDataRow;
            dayCells.forEach((cells, idx) => {
                const added = ws.addRow(cells);
                if (idx === 0) start = added.number;
            });
            if (dayCells.length > 1) {
                const end = start + dayCells.length - 1;
                for (const c of [1, 2, 3, 14, 19]) ws.mergeCells(start, c, end, c);
            }
        }

        // ── 합계 행 ──
        const totalsRow = ws.addRow([
            '합계', '', '', '', '', '', '', '', '', '', '', '', '', '',
            num(data.totals.내부.합계), num(data.totals.외부.합계), num(data.totals.협력.합계), num(data.totals.송영.합계), num(data.totalActivityTime),
        ]).number;
        ws.mergeCells(totalsRow, 1, totalsRow, 14);
        fill(totalsRow, 1, totalsRow, CITY_NCOL, GRAY); bold(totalsRow, 1, totalsRow, CITY_NCOL);

        // 상세표 전체 테두리 + 정렬 + 소수 서식
        border(h1, 1, totalsRow, CITY_NCOL);
        align(firstDataRow, 1, totalsRow, CITY_NCOL, midCenter);
        align(firstDataRow, 8, totalsRow, 8, midLeft);   // 계획-프로그램
        align(firstDataRow, 13, totalsRow, 13, midLeft); // 기록-프로그램
        align(firstDataRow, 14, totalsRow, 14, midLeft); // 개별 특이사항
        decimal(firstDataRow, 15, totalsRow, 19);        // 내부~합계 소수 한 자리
        // 합계 행 라벨 가운데
        ws.getCell(totalsRow, 1).alignment = midCenter;
        // 총 활동시간 헤더 강조와 통일감 위해 합계칸 살짝 강조
        fill(totalsRow, 19, totalsRow, 19, PINK);

        // ── 서명란 ──
        ws.addRow([]);
        const confirmRow = ws.addRow([`${data.organizationName || '(기관명)'}은 상기 기록지의 내용대로 서비스를 제공하였음을 확인합니다.`]).number;
        ws.mergeCells(confirmRow, 1, confirmRow, CITY_NCOL);
        ws.addRow([]);
        const orgRow = ws.addRow([]).number;
        ws.mergeCells(orgRow, 12, orgRow, CITY_NCOL);
        ws.getCell(orgRow, 12).value = `${data.organizationName || '(기관명)'} (인)`;
        ws.getCell(orgRow, 12).alignment = { horizontal: 'right' };
        const cliRow = ws.addRow([]).number;
        ws.mergeCells(cliRow, 12, cliRow, CITY_NCOL);
        ws.getCell(cliRow, 12).value = `${data.clientName} (인)`;
        ws.getCell(cliRow, 12).alignment = { horizontal: 'right' };

        const buffer = await wb.xlsx.writeBuffer();
        saveAs(new Blob([buffer]), `${filename}.xlsx`);
        return true;
    } catch (err) {
        logger.error('시비 활동기록지 엑셀 생성 오류:', err);
        onError?.('엑셀 생성 중 오류가 발생했습니다.');
        return false;
    }
}

// ───────────────────────── 국비(비시비) 월별 활동기록지 엑셀 ─────────────────────────

/** 국비 상세표의 1일 행 (화면 국비 표와 동일한 필드) */
export interface ExcelMonthlyNationalRecordRow {
    dayStr: string;
    dayOfWeek: string;
    provider: string;
    planText: string;
    recordText: string;
    noteText: string;
    dailyInternal: number;
    dailyExternal: number;
    dailyCoop: number;
    dailyTrans: number;
}

export interface ExcelMonthlyNationalActivityRecordData {
    /** 제목용 월 표기 (예: '2026년 06월') */
    monthLabel: string;
    /** 요약표 해당월 (예: '2026-06') */
    month: string;
    /** 작성일자 표기 문자열 */
    todayStr: string;
    clientName: string;
    providerName: string;
    organizationName: string;
    allottedHours: number;
    totalInternalTime: number;
    totalExternalTime: number;
    totalCoopTime: number;
    totalTransTime: number;
    totalPlannedTime: number;
    totalActivityTime: number;
    programTime: number;
    reducedHoursReason: string;
    rows: ExcelMonthlyNationalRecordRow[];
}

/**
 * 국비(비시비) 월별 활동기록지를 화면 인쇄본과 동일한 서식으로 엑셀 저장한다.
 * 상단 요약표(왼쪽 메타 + 오른쪽 카테고리별 이용시간·비율) + 10열 상세표 + 합계 행 + 서명란.
 * 시비 함수와 동일하게 ExcelJS 로 테두리·병합·배경·정렬을 적용한다.
 */
export async function downloadMonthlyNationalActivityRecordExcel(
    data: ExcelMonthlyNationalActivityRecordData,
    filename = '월별활동기록지',
    { onError }: { onError?: (msg: string) => void } = {},
) {
    if (!data.rows || data.rows.length === 0) {
        onError?.('다운로드할 데이터가 없습니다.');
        return false;
    }

    try {
        const ExcelJS = (await import('exceljs')).default;
        const { saveAs } = await import('file-saver');

        const num = (n: number) => Number(fmtHours(n));
        const pct = pctOf(data.totalActivityTime);
        const plannedStr = Number.isInteger(data.totalPlannedTime)
            ? String(data.totalPlannedTime)
            : data.totalPlannedTime.toFixed(1);

        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet('월별활동기록지');
        const NCOL = 10;
        ws.columns = [8, 6, 12, 40, 40, 25, 8, 8, 8, 8].map(w => ({ width: w }));

        const { GRAY, BLUE, PINK, midCenter, midLeft, border, fill, align, bold, decimal, put } = makeSheetStyler(ws);
        const label = { fill: GRAY, bold: true, align: midCenter };
        const ORANGE = 'FFFFEDD5';

        // ── 제목 ──
        const T = ws.addRow([`주간활동서비스 월별 활동계획 및 기록지 (${data.monthLabel})`]).number;
        ws.mergeCells(T, 1, T, NCOL);
        ws.getCell(T, 1).font = { bold: true, size: 14 };
        ws.getCell(T, 1).alignment = midCenter;
        ws.getRow(T).height = 24;

        // ── 요약표 (화면과 동일: 왼쪽 메타 + 오른쪽 카테고리별 이용시간/비율) ──
        put(2, 1, 2, 2, '작성자', label); put(2, 3, 2, 3, data.providerName, { align: midLeft });
        put(2, 4, 2, 4, '작성일자', label); put(2, 5, 2, 5, data.todayStr, { align: midLeft });
        put(2, 6, 2, 10, data.month, { align: midCenter });

        put(3, 1, 3, 2, '수급자(성명)', label); put(3, 3, 3, 3, data.clientName, { align: midLeft });
        put(3, 4, 3, 4, '담당 제공인력', label); put(3, 5, 3, 10, data.providerName, { align: midLeft });

        // 수급시간(행4-5 병합) / 총 활동시간(헤더 행4, 값 행5) + 자체 내부·외부(오른쪽)
        put(4, 1, 5, 2, '수급시간', label);
        put(4, 3, 5, 3, `${data.allottedHours === 132 ? '■' : '□'} 월 132시간\n${data.allottedHours === 176 ? '■' : '□'} 월 176시간`, { align: midLeft });
        put(4, 4, 4, 5, '총 활동시간', { fill: ORANGE, bold: true });
        put(5, 4, 5, 5, num(data.totalActivityTime), { fill: PINK, bold: true, numFmt: '0.0' });
        put(4, 6, 4, 6, '자체 내부 프로그램 이용시간', { align: midLeft });
        put(4, 7, 4, 8, num(data.totalInternalTime), { numFmt: '0.0' });
        put(4, 9, 4, 10, `${pct(data.totalInternalTime)}%`, { fill: GRAY });
        put(5, 6, 5, 6, '자체 외부 프로그램 이용시간', { align: midLeft });
        put(5, 7, 5, 8, num(data.totalExternalTime), { numFmt: '0.0' });
        put(5, 9, 5, 10, `${pct(data.totalExternalTime)}%`, { fill: GRAY });

        // 총 계획시간 / 프로그램·송영시간 헤더 + 협력기관(오른쪽)
        put(6, 1, 6, 2, '총 계획시간', label); put(6, 3, 6, 3, `월 ( ${plannedStr} ) 시간`, { align: midCenter });
        put(6, 4, 6, 4, '프로그램 시간', { fill: ORANGE, bold: true }); put(6, 5, 6, 5, '송영시간', { fill: ORANGE, bold: true });
        put(6, 6, 6, 6, '협력기관 이용시간', { align: midLeft });
        put(6, 7, 6, 8, num(data.totalCoopTime), { numFmt: '0.0' });
        put(6, 9, 6, 10, `${pct(data.totalCoopTime)}%`, { fill: GRAY });

        // 계획시간 축소 사유 / 프로그램·송영 값 + 송영서비스(오른쪽)
        put(7, 1, 7, 2, '계획시간 축소 사유', label); put(7, 3, 7, 3, data.reducedHoursReason || '', { align: midLeft });
        put(7, 4, 7, 4, num(data.programTime), { numFmt: '0.0' }); put(7, 5, 7, 5, num(data.totalTransTime), { numFmt: '0.0' });
        put(7, 6, 7, 6, '송영서비스 이용시간', { align: midLeft });
        put(7, 7, 7, 8, num(data.totalTransTime), { numFmt: '0.0' });
        put(7, 9, 7, 10, `${pct(data.totalTransTime)}%`, { fill: GRAY });
        border(2, 1, 7, NCOL);
        ws.getRow(4).height = 30;

        ws.addRow([]); // 빈 줄

        // ── 상세표 머리글 (1줄) ──
        const h = ws.addRow(['날짜', '요일', '서비스제공자', '활동계획', '활동기록', '개별 특이사항', '내부', '외부', '협력', '송영']).number;
        fill(h, 1, h, NCOL, BLUE); bold(h, 1, h, NCOL); align(h, 1, h, NCOL, midCenter);

        // ── 상세표 본문 (하루 1행) ──
        const firstDataRow = h + 1;
        for (const r of data.rows) {
            ws.addRow([
                r.dayStr, r.dayOfWeek, r.provider,
                r.planText, r.recordText, r.noteText,
                num(r.dailyInternal), num(r.dailyExternal), num(r.dailyCoop), num(r.dailyTrans),
            ]);
        }
        const lastDataRow = firstDataRow + data.rows.length - 1;

        // ── 합계 행 ──
        const totalsRow = ws.addRow([
            '합계', '', '', '', '', '',
            num(data.totalInternalTime), num(data.totalExternalTime), num(data.totalCoopTime), num(data.totalTransTime),
        ]).number;
        ws.mergeCells(totalsRow, 1, totalsRow, 6);
        fill(totalsRow, 1, totalsRow, NCOL, GRAY); bold(totalsRow, 1, totalsRow, NCOL);
        ws.getCell(totalsRow, 1).alignment = midCenter;

        // 상세표 전체 테두리 + 정렬 + 소수 서식
        border(h, 1, totalsRow, NCOL);
        align(firstDataRow, 1, lastDataRow, NCOL, midCenter);
        align(firstDataRow, 4, lastDataRow, 4, midLeft); // 활동계획
        align(firstDataRow, 5, lastDataRow, 5, midLeft); // 활동기록
        align(firstDataRow, 6, lastDataRow, 6, midLeft); // 개별 특이사항
        decimal(firstDataRow, 7, totalsRow, NCOL);       // 내부~송영 소수 한 자리

        // ── 서명란 ──
        ws.addRow([]);
        const confirmRow = ws.addRow([`${data.organizationName || '(기관명)'}은 상기 기록지의 내용대로 서비스를 제공하였음을 확인합니다.`]).number;
        ws.mergeCells(confirmRow, 1, confirmRow, NCOL);
        ws.addRow([]);
        const orgRow = ws.addRow([]).number;
        ws.mergeCells(orgRow, 6, orgRow, NCOL);
        ws.getCell(orgRow, 6).value = `${data.organizationName || '(기관명)'} (인)`;
        ws.getCell(orgRow, 6).alignment = { horizontal: 'right' };
        const cliRow = ws.addRow([]).number;
        ws.mergeCells(cliRow, 6, cliRow, NCOL);
        ws.getCell(cliRow, 6).value = `${data.clientName} (인)`;
        ws.getCell(cliRow, 6).alignment = { horizontal: 'right' };

        const buffer = await wb.xlsx.writeBuffer();
        saveAs(new Blob([buffer]), `${filename}.xlsx`);
        return true;
    } catch (err) {
        logger.error('국비 활동기록지 엑셀 생성 오류:', err);
        onError?.('엑셀 생성 중 오류가 발생했습니다.');
        return false;
    }
}

/**
 * 실제 활동기록 일괄 업로드용 엑셀 양식을 생성/다운로드한다.
 * 활동계획 양식(activityPlan.ts)과 동일한 구조(본 시트 + 숨김 Data 시트 + 작성안내 시트)를 따른다.
 *
 * 1~5월 과거 데이터 이관이 주 용도이므로, 이용자/대체인력 드롭다운에는
 * **비활성(탈퇴) 이용자·퇴사 직원도 포함**하여 전달해야 한다(호출 측 책임).
 */
export async function downloadActivityRecordTemplateExcel(
    filename = '활동기록_업로드양식',
    {
        onError,
        beneficiaries = [],
        staffNames = [],
        programs = [],
        timeSlots = ['오전송영', '오전', '점심', '오후1', '오후2', '오후송영'],
        statuses = ['완료', '결석'],
        startDate,
        endDate,
        excludeWeekends = false,
        excludeHolidays = false,
        holidays = {},
        resolveSlots,
    }: {
        onError?: (msg: string) => void;
        beneficiaries?: string[];
        staffNames?: string[];
        programs?: string[];
        timeSlots?: string[];
        statuses?: string[];
        startDate?: Date;
        endDate?: Date;
        excludeWeekends?: boolean;
        excludeHolidays?: boolean;
        holidays?: Record<string, string>;
        /** 이용자·날짜별 슬롯 결정 (buildActivityRecordTemplateRows 참고) */
        resolveSlots?: (beneficiaryIndex: number, dateYMD: string) => TemplateSlotRow[] | null;
    } = {},
) {
    try {
        const ExcelJS = (await import('exceljs')).default;
        const { saveAs } = await import('file-saver');

        // 드롭다운에서 찾기 쉽도록 프로그램명을 ㄱ-ㅎ 순으로 정렬
        programs = [...programs].sort((a, b) => a.localeCompare(b, 'ko'));

        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet('활동기록');

        // 헤더 (9열). 프로그램=실제 진행 활동(활동기록 칸), 시작/종료=실제 시간(비우면 계획 시간 적용)
        ws.addRow(['날짜', '이용자', '시간대', '프로그램', '시작', '종료', '상태', '대체인력', '특이사항']);

        // ── 이용자 × 날짜 × 시간대 행 미리 생성 ──
        const templateRows = buildActivityRecordTemplateRows({
            beneficiaries,
            timeSlots,
            startDate,
            endDate,
            excludeWeekends,
            excludeHolidays,
            holidays,
            resolveSlots,
        });

        if (templateRows.length > 0) {
            for (const row of templateRows) ws.addRow(row);
        } else if (startDate && endDate && beneficiaries.length > 0) {
            // 기간·이용자는 있으나 주말/공휴일 제외로 생성된 행이 0건인 경우:
            // 원래 동작과 동일하게 데이터 행을 추가하지 않는다(샘플도 넣지 않음).
        } else {
            // ── 샘플 행 ──
            const defaultName = beneficiaries.length > 0 ? beneficiaries[0] : '홍길동';
            const defaultProg = programs.length > 0 ? programs[0] : '미술교실';
            ws.addRow(['2026-01-02 (목)', defaultName, '오전', defaultProg, '10:00', '11:30', '완료', '', '']);
            ws.addRow(['2026-01-02 (목)', defaultName, '오후1', '', '', '', '결석', '', '컨디션 저하로 결석']);
        }

        // 열 너비 (9열)
        ws.columns = [
            { width: 16 }, // 날짜 (A)
            { width: 12 }, // 이용자 (B)
            { width: 12 }, // 시간대 (C)
            { width: 24 }, // 프로그램 (D)
            { width: 9 },  // 시작 (E)
            { width: 9 },  // 종료 (F)
            { width: 10 }, // 상태 (G)
            { width: 12 }, // 대체인력 (H)
            { width: 34 }, // 특이사항 (I)
        ];

        // ── Data 시트 (드롭다운 소스) ──
        const wsData = wb.addWorksheet('Data');
        wsData.state = 'hidden';

        timeSlots.forEach((slot, i) => { wsData.getCell(`A${i + 1}`).value = slot; });       // A: 시간대
        beneficiaries.forEach((name, i) => { wsData.getCell(`B${i + 1}`).value = name; });    // B: 이용자
        programs.forEach((prog, i) => { wsData.getCell(`C${i + 1}`).value = prog; });         // C: 프로그램
        statuses.forEach((s, i) => { wsData.getCell(`D${i + 1}`).value = s; });               // D: 상태
        staffNames.forEach((name, i) => { wsData.getCell(`E${i + 1}`).value = name; });       // E: 대체인력

        // ── 데이터 검증 (드롭다운) ──
        for (let i = 2; i <= 2000; i++) {
            if (beneficiaries.length > 0) {
                ws.getCell(`B${i}`).dataValidation = {
                    type: 'list', allowBlank: true, formulae: [`Data!$B$1:$B$${beneficiaries.length}`],
                };
            }
            ws.getCell(`C${i}`).dataValidation = {
                type: 'list', allowBlank: true, formulae: [`Data!$A$1:$A$${timeSlots.length}`],
            };
            if (programs.length > 0) {
                ws.getCell(`D${i}`).dataValidation = {
                    type: 'list', allowBlank: true, formulae: [`Data!$C$1:$C$${programs.length}`],
                };
            }
            ws.getCell(`G${i}`).dataValidation = {
                type: 'list', allowBlank: true, formulae: [`Data!$D$1:$D$${statuses.length}`],
            };
            if (staffNames.length > 0) {
                ws.getCell(`H${i}`).dataValidation = {
                    type: 'list', allowBlank: true, formulae: [`Data!$E$1:$E$${staffNames.length}`],
                };
            }
        }

        // ── 작성안내 시트 ──
        const wsGuide = wb.addWorksheet('작성안내');
        wsGuide.addRow(['※ 과거 실제 활동기록을 일괄 등록하기 위한 양식입니다.']);
        wsGuide.addRow(['※ 행은 각 이용자의 활동계획·하루틀(계획틀)에 맞춰 생성되며, 계획에 있는 프로그램명은 미리 채워져 있습니다. (계획·하루틀이 없는 이용자는 기본 시간대로 생성)']);
        wsGuide.addRow(['※ 프로그램·특이사항이 모두 빈 행은 업로드 시 무시됩니다. 해당 없는 행은 지우지 않고 그대로 두셔도 됩니다.']);
        wsGuide.addRow(['※ 날짜는 2026-01-02 처럼 입력하면 요일은 자동으로 표시됩니다.']);
        wsGuide.addRow(['※ [프로그램] 그 시간대에 실제 진행한 활동/프로그램명을 적습니다. → 기록지의 "활동기록" 칸에 출력됩니다. (미리 채워진 내용은 실제와 다르면 수정하세요)']);
        wsGuide.addRow(['※ [시작/종료] 실제 활동 시간을 09:30 처럼 적습니다. 비우면 계획(활동계획)의 시간이 그대로 적용됩니다. (조퇴·부분이용 등 계획과 다른 날만 입력)']);
        wsGuide.addRow(['※ [상태] 결석한 날은 "결석"을 선택하세요. 결석이면 프로그램은 비워도 됩니다. (그 날은 하루 전체가 결석 처리)']);
        wsGuide.addRow(['※ [대체인력] 그날 담당이 바뀌어 대신 지원한 직원이 있을 때만 입력합니다. (평소 담당은 반편성에서 자동 표기)']);
        wsGuide.addRow(['※ [특이사항] 그날의 종합 특이사항·결석 사유를 적습니다. → 기록지의 "특이사항" 칸에 출력됩니다. (같은 날 여러 줄에 적으면 합쳐집니다)']);
        wsGuide.addRow(['※ [이용자] 반드시 등록된 이름과 정확히 같아야 합니다. (미등록 이름은 해당 행이 차단됨)']);
        wsGuide.addRow(['※ [대체인력] 등록 직원이면 자동 연결되고, 미등록(퇴사자 등)이면 이름만 그대로 기록됩니다. (동명이인은 차단)']);
        wsGuide.addRow(['※ 업로드 시, 같은 날짜/같은 이용자의 기존 기록은 모두 새 내용으로 교체됩니다.']);
        wsGuide.getColumn(1).width = 110;

        const buffer = await wb.xlsx.writeBuffer();
        saveAs(new Blob([buffer]), `${filename}.xlsx`);
    } catch (err) {
        logger.error('엑셀 생성 오류:', err);
        toast.error('엑셀 생성 오류:');
        if (onError) onError('엑셀 양식 생성 중 오류가 발생했습니다.');
    }
}
