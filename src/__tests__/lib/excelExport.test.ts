import { describe, it, expect, vi, beforeEach } from 'vitest';
import { downloadMonthlyActivityRecordExcel, type ExcelMonthlyActivityRecordData } from '../../lib/excel/activityRecord';

// xlsx 라이브러리 mock
const mockWriteFile = vi.fn();
const mockAoaToSheet = vi.fn().mockReturnValue({});
const mockBookNew = vi.fn().mockReturnValue({});
const mockBookAppendSheet = vi.fn();

vi.mock('@e965/xlsx', () => ({
    utils: {
        aoa_to_sheet: mockAoaToSheet,
        book_new: mockBookNew,
        book_append_sheet: mockBookAppendSheet,
    },
    writeFile: mockWriteFile,
}));

describe('excelExport - downloadMonthlyActivityRecordExcel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('데이터가 비어있을 경우 에러 콜백을 호출하고 false를 반환한다', async () => {
        const mockOnError = vi.fn();
        const emptyData: ExcelMonthlyActivityRecordData = {
            month: '2026-05',
            clientName: '홍길동',
            providerName: '이순신',
            allottedHours: 100,
            totalInternalTime: 0,
            totalExternalTime: 0,
            totalCoopTime: 0,
            totalTransTime: 0,
            totalPlannedTime: 0,
            totalActivityTime: 0,
            rows: [],
        };

        const result = await downloadMonthlyActivityRecordExcel(emptyData, '테스트', { onError: mockOnError });

        expect(result).toBe(false);
        expect(mockOnError).toHaveBeenCalledWith('다운로드할 데이터가 없습니다.');
        expect(mockWriteFile).not.toHaveBeenCalled();
    });

    it('데이터가 존재할 경우 xlsx를 통해 엑셀 파일을 생성하고 다운로드한다', async () => {
        const validData: ExcelMonthlyActivityRecordData = {
            month: '2026-05',
            clientName: '홍길동',
            providerName: '이순신',
            allottedHours: 120,
            totalInternalTime: 4,
            totalExternalTime: 2,
            totalCoopTime: 0,
            totalTransTime: 1,
            totalPlannedTime: 7,
            totalActivityTime: 7,
            rows: [
                {
                    date: new Date('2026-05-01'),
                    dayStr: '01',
                    dayOfWeek: '금',
                    provider: '이순신',
                    planText: '미술교실\n오후활동',
                    recordText: '미술 참여\n산책',
                    noteText: '특이사항 없음',
                    dailyInternal: 4,
                    dailyExternal: 2,
                    dailyCoop: 0,
                    dailyTrans: 1,
                }
            ],
        };

        await downloadMonthlyActivityRecordExcel(validData, '월별활동기록지_홍길동');

        // aoa_to_sheet 가 불렸는지 확인
        expect(mockAoaToSheet).toHaveBeenCalled();
        const aoaCallArgs = mockAoaToSheet.mock.calls[0][0];
        // 헤더 요약 5줄 + 데이터 헤더 1줄 + 데이터 행 1줄 = 7줄
        expect(aoaCallArgs.length).toBe(7);
        // 개행문자(\n)가 ' / ' 로 치환되었는지 검증
        expect(aoaCallArgs[6][3]).toBe('미술교실 / 오후활동'); // planText
        expect(aoaCallArgs[6][4]).toBe('미술 참여 / 산책'); // recordText
        
        expect(mockBookNew).toHaveBeenCalled();
        expect(mockBookAppendSheet).toHaveBeenCalled();
        expect(mockWriteFile).toHaveBeenCalledWith(expect.anything(), '월별활동기록지_홍길동.xlsx');
    });
});
