/**
 * 주요 화면·공통 컴포넌트의 접근성 스모크 (jest-axe).
 *
 * 접근성은 이 앱에서 "타협 불가" 원칙이다(.agent/rules/accessibility.md) — 장애인 서비스 앱이다.
 * 그런데 axe 로 검사하는 곳이 `StaffMultiSelect` 한 곳뿐이라, 나머지 화면은 위반이 들어와도
 * CI 가 잡지 못했다. 여기서 **렌더 비용이 낮고 자주 손대는** 컴포넌트들을 한 파일로 묶어
 * 회귀 그물을 넓힌다.
 *
 * ⚠️ axe 가 잡는 것은 기계로 판정 가능한 항목뿐이다(잘못된 aria, 라벨 누락, 대비비 등).
 *    포커스 트랩·헤딩 계층·색상 단독 정보 전달은 여전히 수동 확인 대상이다
 *    (accessibility 룰 §5). 이 파일이 초록이라는 것과 "접근성 OK" 는 다르다.
 * ⚠️ 대비비(color-contrast) 규칙은 jsdom 에 실제 렌더 색이 없어 판정되지 않는다.
 *    그건 실기기·Storybook a11y 애드온 몫이다.
 */
import { render } from '@testing-library/react';
import { axe } from 'jest-axe';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

import ConfirmModal from '../../components/common/ConfirmModal';
import ModalShell from '../../components/common/ModalShell';
import MyStatsSummary from '../../components/employee/MyStatsSummary';
import OfflineBanner from '../../components/common/OfflineBanner';
import SearchableSelect from '../../components/common/SearchableSelect';
import SlotTimeInput from '../../components/admin/ActivityRecord/Editable/SlotTimeInput';
import YouTubeEmbed from '../../components/common/YouTubeEmbed';
import { SkeletonCard, SkeletonList, SkeletonStatCard, SkeletonTable } from '../../components/common/Skeleton';

/** 검사 대상을 감싸는 최소 컨테이너 — 라우터가 필요한 컴포넌트만 MemoryRouter 를 쓴다. */
const expectNoViolations = async (ui: React.ReactElement) => {
    const { container } = render(ui);
    expect(await axe(container)).toHaveNoViolations();
};

describe('접근성 스모크 — 공통 컴포넌트', () => {
    it('ModalShell — 기본 모달', async () => {
        await expectNoViolations(
            <ModalShell isOpen ariaLabel="테스트 모달">
                <h2>제목</h2>
                <p>내용</p>
                <button type="button">닫기</button>
            </ModalShell>
        );
    });

    it('ModalShell — 제목을 aria-labelledby 로 연결한 모달', async () => {
        await expectNoViolations(
            <ModalShell isOpen ariaLabelledBy="modal-title" closeOnBackdrop closeOnEsc onClose={() => {}}>
                <h2 id="modal-title">계획틀 편집</h2>
                <button type="button">저장</button>
            </ModalShell>
        );
    });

    it('ConfirmModal — 확인 다이얼로그', async () => {
        await expectNoViolations(
            <ConfirmModal
                open
                title="확인"
                message="삭제하시겠습니까?"
                confirmColor="danger"
                onConfirm={() => {}}
                onCancel={() => {}}
            />
        );
    });

    it('ConfirmModal — 입력형(label 연결 확인)', async () => {
        await expectNoViolations(
            <ConfirmModal
                open
                type="input"
                title="반려 사유"
                message="사유를 입력해 주세요."
                inputLabel="반려 사유"
                onConfirm={() => {}}
                onCancel={() => {}}
            />
        );
    });

    it('SearchableSelect — 닫힌 상태', async () => {
        await expectNoViolations(
            <SearchableSelect
                options={[{ value: 'a', label: '가나다' }, { value: 'b', label: '라마바' }]}
                value="a"
                onChange={() => {}}
            />
        );
    });

    it('SlotTimeInput — 시간 입력', async () => {
        await expectNoViolations(
            <SlotTimeInput ariaLabel="오전 시작 시간" value="09:00" onCommit={() => {}} />
        );
    });

    it('YouTubeEmbed — 재생 전 썸네일', async () => {
        await expectNoViolations(<YouTubeEmbed videoId="n-eqg91jfec" title="소개 영상" />);
    });

    it('OfflineBanner — 온라인 상태(배너 없음)', async () => {
        await expectNoViolations(<OfflineBanner />);
    });

    it('Skeleton 묶음 — 로딩 자리표시자', async () => {
        await expectNoViolations(
            <div>
                <SkeletonCard />
                <SkeletonStatCard />
                <SkeletonList count={3} />
                <SkeletonTable rows={3} cols={3} />
            </div>
        );
    });
});

describe('접근성 스모크 — 직원 화면', () => {
    beforeEach(() => {
        vi.useRealTimers();
    });

    it('MyStatsSummary — 기록 없음', async () => {
        await expectNoViolations(
            <MemoryRouter>
                <MyStatsSummary thisMonthRecords={[]} lastMonthRecords={[]} />
            </MemoryRouter>
        );
    });
});
