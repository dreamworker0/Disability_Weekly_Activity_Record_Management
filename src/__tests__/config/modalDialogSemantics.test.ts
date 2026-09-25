import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, relative } from 'path';

/**
 * 모달 대화상자 시맨틱 가드 (accessibility 룰 §3.2).
 *
 * 한때 모달 25개 중 17개가 `fixed inset-0` 을 손으로 짠 div 라 `role="dialog"`·포커스 트랩·
 * 포커스 복귀가 없었다 — 활동지원사의 핵심 흐름인 기록 작성 모달(RecordModal)도 그랬다.
 * 화면은 멀쩡해 보여서 눈으로는 안 잡힌다. 그래서 두 가지를 정적으로 강제한다.
 *
 * 1. 화면 전체를 덮는 오버레이는 `ModalShell` 을 쓰거나, 쓸 수 없으면(인쇄 미리보기·라이트박스)
 *    `role="dialog"` 를 직접 달고 `useDialogFocus` 로 포커스를 관리한다.
 * 2. 자유 입력 모달은 `closeOnEsc`·`closeOnBackdrop` 을 켜지 않는다 — 초안 보존 장치가 없어
 *    ESC/바깥 클릭 한 번에 입력이 날아간다(§3.2 예외). 체크리스트만 보고 되살리는 것을 막는다.
 */
const COMPONENTS = join(__dirname, '..', '..', 'components');

/** 모달이 아닌 전체 화면 오버레이 — 모바일 사이드바를 닫는 반투명 버튼 */
const NON_DIALOG_OVERLAY = /aria-label="사이드바 닫기"/;
const DIALOG_ROLE = /role="(?:alert)?dialog"/;
/** role 속성과 `fixed inset-0` 클래스가 같은 요소에 있다고 볼 줄 간격 */
const WINDOW = 8;

/** 초안이 날아가면 안 되는 자유 입력 모달 — 닫기는 헤더 X·취소 버튼만 */
const FREE_TEXT_MODALS = [
  'employee/TodayDashboard/RecordModal.tsx',
  'admin/BulkAbsenceModal.tsx',
  'admin/AdminNotice.tsx',
  'admin/Employee/DepartmentManagerModal.tsx',
  'admin/Employee/EmployeePreRegisterModal.tsx',
  'admin/ActivityPlan/ActivityPlanCommonInputModal.tsx',
  'admin/ActivityRecord/ActivityRecordCommonProgramModal.tsx',
  'common/PublicFeedbackModal.tsx',
  'common/AskAIModal.tsx',
];

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(p);
    return e.name.endsWith('.tsx') ? [p] : [];
  });
}

/** 주석을 걷어 낸다 — "왜 껐는지" 주석에 prop 이름이 들어 있어도 켠 것으로 오인하지 않게 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('모달 대화상자 시맨틱', () => {
  it('전체 화면 오버레이는 ModalShell 이거나 role="dialog" 를 직접 단다', () => {
    const files = tsxFiles(COMPONENTS);
    expect(files.length).toBeGreaterThan(100);
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(COMPONENTS, file).replace(/\\/g, '/');
      if (rel === 'common/ModalShell.tsx') continue;
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!/\bfixed inset-0\b/.test(line)) return;
        const around = lines.slice(Math.max(0, i - WINDOW), i + WINDOW + 1).join('\n');
        if (!DIALOG_ROLE.test(around) && !NON_DIALOG_OVERLAY.test(around)) offenders.push(`${rel}:${i + 1}`);
      });
    }
    // 새 모달은 ModalShell 로 감싼다 — .agent/rules/accessibility.md §3.2
    expect(offenders).toEqual([]);
  });

  it.each(FREE_TEXT_MODALS)('%s — 자유 입력 모달은 ESC·바깥 클릭으로 닫지 않는다', (rel) => {
    const src = stripComments(readFileSync(join(COMPONENTS, rel), 'utf8'));
    expect(src).toContain('ModalShell');
    expect(src).not.toMatch(/\bcloseOn(?:Esc|Backdrop)\b/);
  });
});
