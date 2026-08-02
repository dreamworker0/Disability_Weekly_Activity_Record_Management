/**
 * 프로그램 참여 실적 엑셀 내보내기.
 *
 * 화면 표와 같은 값을 그대로 내려받는다 — 기관이 실적 보고서에 붙여 쓰는 용도라
 * 조회 조건(기간·선택 이용자)과 지표 정의를 시트 안에 함께 남긴다.
 * (서식이 필요 없는 단순 표라 @e965/xlsx 를 쓴다 — ExcelJS 는 기록지 서식용.)
 */
import type { ProgramPerformanceResult } from '../programPerformance';

export interface ProgramPerformanceExcelParams {
    result: ProgramPerformanceResult;
    /** 조회 기간 표기 (예: '2026년 1월 ~ 4월') */
    periodLabel: string;
    /** 선택한 이용자 이름 */
    beneficiaryNames: string[];
    filename?: string;
}

export async function downloadProgramPerformanceExcel({
    result,
    periodLabel,
    beneficiaryNames,
    filename = '프로그램_참여실적',
}: ProgramPerformanceExcelParams): Promise<void> {
    const XLSX = await import('@e965/xlsx');

    const rows: Record<string, string | number>[] = result.rows.map(row => ({
        '대분류': row.mainCategory,
        '중분류': row.midCategory,
        '건수': row.count,
        '실인원': row.uniquePeople,
        '연인원': row.cumulativePeople,
    }));
    rows.push({
        '대분류': '합계',
        '중분류': '',
        '건수': result.total.count,
        '실인원': result.total.uniquePeople,
        '연인원': result.total.cumulativePeople,
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 14 }, { wch: 24 }, { wch: 10 }, { wch: 10 }, { wch: 10 }];

    // 조회 조건 + 지표 정의 시트 — 표만 떼어 보관하면 나중에 무슨 기준이었는지 알 수 없다.
    const infoRows: Record<string, string>[] = [
        { '항목': '조회 기간', '내용': periodLabel },
        { '항목': '선택 이용자 수', '내용': `${beneficiaryNames.length}명` },
        { '항목': '선택 이용자', '내용': beneficiaryNames.join(', ') },
        { '항목': '', '내용': '' },
        { '항목': '건수', '내용': '선택 기간·선택 이용자의 프로그램 참여 기록 수 (한 사람이 여러 번 참여하면 그만큼 늘어남)' },
        { '항목': '실인원', '내용': '기간 내 한 번이라도 참여한 고유 이용자 수 (중복 제외)' },
        { '항목': '연인원', '내용': '기간 내 월별 실인원의 합 (3개월 모두 참여하면 3으로 계산)' },
        { '항목': '합계 기준', '내용': '합계는 각 열의 단순 합입니다. 한 사람이 여러 분류에 참여하면 분류마다 1명으로 세어집니다.' },
        {
            '항목': '합계 참고',
            '내용': `분류를 가로질러 중복을 제거하면 실인원 ${result.dedupedTotal.uniquePeople}명 · 연인원 ${result.dedupedTotal.cumulativePeople}명입니다 (기관 전체 기준 고유 인원).`,
        },
        { '항목': '집계 제외', '내용': '결석·빈 슬롯 기록과 프로그램명이 비어 있는 기록은 제외했습니다.' },
    ];
    if (result.unclassifiedPrograms.length > 0) {
        infoRows.push({
            '항목': '분류표 미등록',
            '내용': `${result.unclassifiedPrograms.join(', ')} — 프로그램 분류표에 없어 '미분류'로 집계했습니다.`,
        });
    }
    const wsInfo = XLSX.utils.json_to_sheet(infoRows);
    wsInfo['!cols'] = [{ wch: 16 }, { wch: 90 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '참여실적');
    XLSX.utils.book_append_sheet(wb, wsInfo, '조회조건');
    XLSX.writeFile(wb, `${filename}_${periodLabel.replace(/[\s~]+/g, '')}.xlsx`);
}
