import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 월별 활동기록지 엑셀 — 지금까지 테스트가 없었다.
 *
 * 이 산출물은 **지자체에 제출하는 서류**다. 잘못되면 서비스가 죽는 게 아니라 숫자가 틀린
 * 문서가 나가고, 그건 되돌리기 훨씬 비싸다. 게다가 실패 모드가 조용하다:
 *  - 데이터가 비면 빈 엑셀이 저장되는 게 아니라 **아무 일도 안 일어난다**(사용자는 클릭이
 *    먹지 않았다고 느낀다) — 그래서 `onError` 로 이유를 말해 줘야 한다.
 *  - 카테고리 칸을 잘못 채우면 합계는 맞는데 내부/외부/협력/송영 비율만 틀린다.
 *
 * 서식(테두리·병합·배경)은 ExcelJS 에 맡기고, 여기서는 **셀에 들어가는 값**과
 * **실패 시의 행동**을 고정한다.
 */

const mockSaveAs = vi.fn();
vi.mock('file-saver', () => ({ saveAs: (...a: unknown[]) => mockSaveAs(...a) }));

const mockWriteBuffer = vi.fn(async () => new ArrayBuffer(8));
let addedRows: unknown[][] = [];
let worksheetThrows = false;

vi.mock('exceljs', () => {
    class MockWorksheet {
        columns: unknown[] = [];
        private rowCount = 0;
        addRow(values: unknown[] = []) {
            if (worksheetThrows) throw new Error('exceljs boom');
            addedRows.push(values);
            this.rowCount += 1;
            return { number: this.rowCount, eachCell: () => {}, height: 0, font: {} };
        }
        mergeCells() {}
        getCell() {
            return { value: undefined, alignment: {}, font: {}, border: {}, fill: {} };
        }
        getRow() { return { height: 0, font: {}, eachCell: () => {} }; }
    }
    class MockWorkbook {
        xlsx = { writeBuffer: mockWriteBuffer };
        addWorksheet() { return new MockWorksheet(); }
    }
    return { default: { Workbook: MockWorkbook } };
});

const mockLoggerError = vi.fn();
vi.mock('../../../lib/logger', () => ({
    logger: { error: (...a: unknown[]) => mockLoggerError(...a), warn: vi.fn() },
}));

import {
    cityRecordDayToCells,
    downloadMonthlyCityActivityRecordExcel,
    type ExcelCityRecordRow,
    type ExcelMonthlyCityActivityRecordData,
} from '../../../lib/excel/cityActivityRecordExcel';
import {
    downloadMonthlyNationalActivityRecordExcel,
    type ExcelMonthlyNationalActivityRecordData,
} from '../../../lib/excel/nationalActivityRecordExcel';

type Slot = ExcelCityRecordRow['planSlots'][number];

function slot(over: Partial<Slot> = {}): Slot {
    return {
        fund: '국',
        category: '내부',
        startTime: '09:30',
        endTime: '12:00',
        program: '요리교실',
        hours: 2.5,
        ...over,
    } as Slot;
}

function cityRow(over: Partial<ExcelCityRecordRow> = {}): ExcelCityRecordRow {
    return {
        dayStr: '1',
        dayOfWeek: '월',
        provider: '김활동',
        noteText: '',
        planSlots: [slot()],
        recordSlots: [slot()],
        ...over,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    addedRows = [];
    worksheetThrows = false;
});

describe('cityRecordDayToCells — 하루치 셀 변환', () => {
    // 컬럼 수가 흔들리면 병합 인덱스가 통째로 어긋나 표가 깨진다.
    it('행마다 19칸을 만든다', () => {
        const cells = cityRecordDayToCells(cityRow());
        expect(cells).toHaveLength(1);
        expect(cells[0]).toHaveLength(19);
    });

    it('계획·기록 슬롯을 같은 행의 좌우에 둔다', () => {
        const [row] = cityRecordDayToCells(cityRow({
            planSlots: [slot({ program: '계획프로그램', startTime: '09:00' })],
            recordSlots: [slot({ program: '기록프로그램', startTime: '09:30' })],
        }));
        expect(row.slice(3, 8)).toEqual(['국', '내부', '09:00', '12:00', '계획프로그램']);
        expect(row.slice(8, 13)).toEqual(['국', '내부', '09:30', '12:00', '기록프로그램']);
    });

    /**
     * 날짜·요일·제공자·특이사항·합계는 **첫 행에만** 값이 있어야 한다. 호출부가 그 칸들을
     * 세로 병합하는데, 아래 행에도 값이 있으면 병합 시 덮여 사라지거나 중복으로 보인다.
     */
    it('여러 슬롯이면 첫 행에만 날짜·제공자·합계가 있다', () => {
        const cells = cityRecordDayToCells(cityRow({
            noteText: '조퇴',
            planSlots: [slot(), slot({ startTime: '13:00' })],
            recordSlots: [slot({ hours: 1 }), slot({ startTime: '13:00', hours: 2 })],
        }));
        expect(cells).toHaveLength(2);
        expect([cells[0][0], cells[0][1], cells[0][2], cells[0][13]]).toEqual(['1', '월', '김활동', '조퇴']);
        expect([cells[1][0], cells[1][1], cells[1][2], cells[1][13]]).toEqual(['', '', '', '']);
        expect(cells[0][18]).toBe(3);   // 그날 기록시간 합
        expect(cells[1][18]).toBe('');
    });

    it('계획과 기록 슬롯 수가 다르면 많은 쪽에 맞춘다', () => {
        expect(cityRecordDayToCells(cityRow({
            planSlots: [slot(), slot(), slot()],
            recordSlots: [slot()],
        }))).toHaveLength(3);

        expect(cityRecordDayToCells(cityRow({
            planSlots: [],
            recordSlots: [slot(), slot()],
        }))).toHaveLength(2);
    });

    // 계획도 기록도 없는 날(휴관 등)도 달력에서 빠지면 안 된다 — 한 줄은 남는다.
    it('슬롯이 하나도 없어도 한 행은 만든다', () => {
        const cells = cityRecordDayToCells(cityRow({ planSlots: [], recordSlots: [] }));
        expect(cells).toHaveLength(1);
        expect(cells[0].slice(3, 13).every(v => v === '')).toBe(true);
        expect(cells[0][18]).toBe('');   // 합계는 0 이 아니라 빈칸
    });

    /**
     * 카테고리 4칸(내부/외부/협력/송영)은 **기록** 슬롯의 카테고리에만 값이 들어간다.
     * 여기가 틀리면 합계는 맞는데 구성비만 틀린 서류가 나간다 — 검산으로 안 잡힌다.
     */
    it.each([
        ['내부', 14],
        ['외부', 15],
        ['협력', 16],
        ['송영', 17],
    ])('기록 카테고리가 %s 면 그 칸에만 시간이 들어간다', (category, idx) => {
        const [row] = cityRecordDayToCells(cityRow({
            recordSlots: [slot({ category: category as Slot['category'], hours: 1.5 })],
        }));
        expect(row[idx]).toBe(1.5);
        [14, 15, 16, 17].filter(i => i !== idx).forEach(i => expect(row[i]).toBe(0));
    });

    it('계획만 있고 기록이 없는 슬롯은 카테고리 칸이 모두 0 이다', () => {
        const [row] = cityRecordDayToCells(cityRow({ planSlots: [slot()], recordSlots: [] }));
        expect(row.slice(14, 18)).toEqual([0, 0, 0, 0]);
    });
});

function cityData(over: Partial<ExcelMonthlyCityActivityRecordData> = {}): ExcelMonthlyCityActivityRecordData {
    return {
        monthLabel: '6월',
        month: '2026-06',
        todayStr: '2026. 06. 30.',
        clientName: '홍길동',
        providerName: '김활동',
        organizationName: '테스트 복지관',
        allottedHours: 132,
        cityHours: 20,
        totalActivityTime: 100,
        totalPlannedTime: 120,
        programTime: 90,
        transTime: 10,
        reducedHoursReason: '',
        // CityTotals 는 카테고리별 {합계, 국비, 시비} 다 — 평평한 숫자가 아니다.
        totals: {
            내부: { 합계: 50, 국비: 40, 시비: 10 },
            외부: { 합계: 20, 국비: 15, 시비: 5 },
            협력: { 합계: 20, 국비: 20, 시비: 0 },
            송영: { 합계: 10, 국비: 10, 시비: 0 },
        },
        rows: [cityRow()],
        ...over,
    };
}

function nationalData(over: Partial<ExcelMonthlyNationalActivityRecordData> = {}): ExcelMonthlyNationalActivityRecordData {
    return {
        monthLabel: '6월',
        month: '2026-06',
        todayStr: '2026. 06. 30.',
        clientName: '홍길동',
        providerName: '김활동',
        organizationName: '테스트 복지관',
        allottedHours: 132,
        totalInternalTime: 50,
        totalExternalTime: 20,
        totalCoopTime: 20,
        totalTransTime: 10,
        totalActivityTime: 100,
        totalPlannedTime: 120,
        programTime: 90,
        reducedHoursReason: '',
        rows: [{
            dayStr: '1', dayOfWeek: '월', provider: '김활동',
            planText: '09:30~12:00 요리교실', recordText: '09:30~12:00 요리교실',
            noteText: '', dailyInternal: 2.5, dailyExternal: 0, dailyCoop: 0, dailyTrans: 0,
        }],
        ...over,
    };
}

describe.each([
    ['시비', (d: unknown, f?: string, o?: unknown) => downloadMonthlyCityActivityRecordExcel(d as ExcelMonthlyCityActivityRecordData, f, o as never), cityData],
    ['국비', (d: unknown, f?: string, o?: unknown) => downloadMonthlyNationalActivityRecordExcel(d as ExcelMonthlyNationalActivityRecordData, f, o as never), nationalData],
])('%s 기록지 다운로드', (_label, download, makeData) => {
    it('정상 데이터는 파일을 저장하고 true 를 돌려준다', async () => {
        const ok = await download(makeData(), '6월기록지');
        expect(ok).toBe(true);
        expect(mockSaveAs).toHaveBeenCalledWith(expect.any(Blob), '6월기록지.xlsx');
    });

    it('파일명을 안 주면 기본 이름을 쓴다', async () => {
        await download(makeData());
        expect(mockSaveAs).toHaveBeenCalledWith(expect.any(Blob), '월별활동기록지.xlsx');
    });

    /**
     * 빈 데이터로 빈 엑셀을 저장하지 않는다 — 하지만 **아무 말도 없이** 끝나면 사용자는
     * 버튼이 고장난 줄 안다. 그래서 false 를 돌려주는 것만으로 부족하고 onError 가 필요하다.
     */
    it('행이 없으면 저장하지 않고 이유를 알린다', async () => {
        const onError = vi.fn();
        expect(await download(makeData({ rows: [] } as never), undefined, { onError })).toBe(false);
        expect(onError).toHaveBeenCalledWith('다운로드할 데이터가 없습니다.');
        expect(mockSaveAs).not.toHaveBeenCalled();
    });

    it('rows 자체가 없어도 터지지 않는다', async () => {
        const onError = vi.fn();
        expect(await download(makeData({ rows: undefined } as never), undefined, { onError })).toBe(false);
        expect(onError).toHaveBeenCalled();
    });

    // 생성 중 예외를 삼켜 조용히 실패하면, 사용자는 다운로드가 됐다고 믿고 넘어간다.
    it('생성 중 오류는 로그와 사용자 알림을 남기고 false 를 돌려준다', async () => {
        worksheetThrows = true;
        const onError = vi.fn();
        expect(await download(makeData(), undefined, { onError })).toBe(false);
        expect(mockLoggerError).toHaveBeenCalled();
        expect(onError).toHaveBeenCalledWith('엑셀 생성 중 오류가 발생했습니다.');
        expect(mockSaveAs).not.toHaveBeenCalled();
    });

    it('onError 를 안 넘겨도 예외가 새지 않는다', async () => {
        worksheetThrows = true;
        await expect(download(makeData())).resolves.toBe(false);
    });
});
