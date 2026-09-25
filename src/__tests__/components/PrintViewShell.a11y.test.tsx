/**
 * PrintViewShell 의 대화상자 접근성 테스트.
 *
 * 인쇄 미리보기는 바깥 div 에 인쇄 CSS(`print:static` 등)가 걸려 있어 ModalShell 로 감쌀 수
 * 없다. 그래서 같은 포커스 로직(useDialogFocus)만 붙였고, 그것이 실제로 연결됐는지를 본다 —
 * 연결이 끊겨도 화면은 멀쩡해 보여 눈으로는 잡히지 않는다.
 */
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PrintViewShell from '../../components/admin/MonthlyActivity/PrintViewShell';

/**
 * jsdom 은 `<style media="print">` 의 media 를 무시하고 인쇄 CSS(`body * { visibility: hidden }`)를
 * 화면에도 적용한다. 그래서 헤더가 "숨김" 으로 판정돼 기본 쿼리에 안 잡힌다 — 브라우저에서는
 * 보인다. 숨김 판정된 요소는 접근 가능한 이름 계산에서도 빠지므로, 이름은 계산 결과 대신
 * aria 속성이 올바른 요소를 가리키는지로 확인한다.
 */
const ANY = { hidden: true } as const;

vi.mock('../../lib/auditLog', () => ({ logAuditPrint: vi.fn() }));

function renderShell() {
    return render(
        <PrintViewShell title="활동계획지 미리보기" audit={{ resource: 'activityPlans', screen: 'test' }} onClose={() => {}}>
            <p>문서 내용</p>
        </PrintViewShell>,
    );
}

describe('PrintViewShell — 대화상자 시맨틱', () => {
    it('제목으로 이름 붙은 modal dialog 다', () => {
        renderShell();
        const dialog = screen.getByRole('dialog', ANY);
        expect(dialog).toHaveAttribute('aria-modal', 'true');
        const labelId = dialog.getAttribute('aria-labelledby');
        expect(labelId && document.getElementById(labelId)?.textContent).toBe('활동계획지 미리보기');
    });

    it('열리면 포커스가 대화상자 안으로 들어온다', () => {
        renderShell();
        expect(screen.getByRole('dialog', ANY).contains(document.activeElement)).toBe(true);
    });

    it('아이콘뿐인 버튼도 스크린리더가 읽을 이름이 있다', () => {
        renderShell();
        for (const name of ['축소', '확대', '미리보기 닫기']) {
            expect(document.querySelector(`button[aria-label="${name}"]`)).not.toBeNull();
        }
    });
});
