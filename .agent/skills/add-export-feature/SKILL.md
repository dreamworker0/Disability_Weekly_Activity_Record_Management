---
name: add-export-feature
description: 화면의 데이터를 엑셀(Excel) 또는 PDF로 내보내는 기능을 추가할 때 사용하는 패턴 가이드
---

# 데이터 내보내기 (Excel / PDF) 모듈 추가 스킬

장애인활동지원앱의 데이터 내보내기 로직은 `src/lib/excel/` 및 `src/lib/pdf/` 디렉터리에 도메인별로 분리되어 있습니다. 새로운 내보내기 기능을 추가할 때 아래의 패턴을 엄수하여 일관성을 유지하고 번들 사이즈 최적화를 달성하세요.

## 1. 엑셀(Excel) 내보내기 패턴

### 1.1 함수 구조 (`src/lib/excel/{도메인명}.ts`)

1. **파일 분리**: 도메인별로 별도의 파일 생성 (예: `exportMonthlyReport.ts`)
2. **동적 임포트 필수**: `xlsx` 패키지의 크기가 매우 크므로 반드시 **함수 내부에서 동적으로 import**해야 합니다. (초기 로딩 속도 방어)

```typescript
export async function downloadDataExcel(
    records: ActivityRecord[],
    filename = '내보내기',
    { onError }: { onError?: (msg: string) => void } = {},
) {
    // 1. 빈 데이터 체크
    if (!records || records.length === 0) {
        onError?.('다운로드할 데이터가 없습니다.');
        return false;
    }

    // 2. xlsx 동적 import (번들 최적화) ★매우 중요
    // 실제 설치 패키지는 @e965/xlsx (미러). bare 'xlsx'는 vite alias로 여기 해석되지만, 신규 코드는 @e965/xlsx 명시 권장.
    const XLSX = await import('@e965/xlsx');

    // 3. 데이터 매핑 (사용자가 보기 편하게 한글 헤더 사용)
    const rows = records.map((rec) => ({
        '일자': rec.activityDate || '',
        '당사자명': rec.beneficiaryName || '',
        '활동내용': rec.details || '',
    }));

    // 4. 워크시트 생성 및 열 너비 설정
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [{ wch: 12 }, { wch: 14 }, { wch: 30 }];

    // 5. 다운로드 트리거
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '데이터');
    XLSX.writeFile(wb, `${filename}.xlsx`);
}
```

## 2. PDF 내보내기 패턴

PDF 다운로드는 브라우저 인쇄(`window.print()`) 기능을 사용하여 구현합니다.

### 2.1 함수 구조 (`src/lib/pdf/{도메인명}.ts`)

```typescript
import { formatDate, formatNumber } from './pdfStyles'; // 공통 CSS 및 유틸 활용

const ROWS_PER_PAGE = 25;

export function downloadDataPdf(
    records: RecordType[],
    options: { onError?: (msg: string) => void; orgName?: string; } = {},
) {
    if (!records || records.length === 0) {
        options.onError?.('다운로드할 데이터가 없습니다.');
        return false;
    }

    // 1. 페이지 분할 처리 로직
    const pages = [];
    for (let i = 0; i < records.length; i += ROWS_PER_PAGE) {
        pages.push(records.slice(i, i + ROWS_PER_PAGE));
    }

    // 2. HTML 문자열 빌드
    const htmlContent = buildPdfHtml(pages, options.orgName);

    // 3. 팝업 창 생성 및 인쇄 호출
    const printWindow = window.open('', '_blank', 'width=1100,height=800');
    if (!printWindow) {
        options.onError?.('팝업이 차단되었습니다. 팝업 차단 해제 후 시도해주세요.');
        return false;
    }

    printWindow.document.write(htmlContent);
    printWindow.document.close();

    // 렌더링 후 인쇄 다이얼로그 호출
    printWindow.onload = () => {
        setTimeout(() => { printWindow.print(); }, 300);
    };
}

function buildPdfHtml(pages, orgName) {
    // pdfStyles.ts의 공통 테이블 스타일(.log-table, @page 등) 사용
    return `
      <html>
      <head>
        <title>인쇄</title>
        <style> /* 공통 스타일 주입 */ </style>
      </head>
      <body>
         ${pages.map(page => `
            <div class="page-break">
                <!-- 테이블 및 결재란 HTML -->
            </div>
         `).join('')}
      </body>
      </html>
    `;
}
```

## 3. 공통 체크리스트
- [ ] 엑셀: `import('xlsx')`를 함수 내부에 배치하여 **동적 임포트(Dynamic Import)**를 준수했는가?
- [ ] 엑셀: Firestore Timestamp 데이터가 섞여있다면 `?.toDate?.()`를 통해 순수 Date로 변환했는가?
- [ ] PDF: 브라우저 팝업 차단 방지(window.open 결과가 null인지)에 대한 에러 처리가 되었는가?
- [ ] 공통: 컴포넌트 레벨에서 `onError`를 주입하여 에러 시 Toast(스낵바) 알림이 표출되도록 연결했는가?
