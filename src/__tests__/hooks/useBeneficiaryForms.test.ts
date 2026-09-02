/**
 * `useBeneficiaryForms` 단위 테스트.
 *
 * ## 왜 이 파일이 생겼나
 * `useBeneficiaryManager`(617줄)를 쪼개면서 폼 상태를 떼어냈는데, **그 훅에는 테스트가
 * 하나도 없었다.** 개인정보 CRUD 를 안전망 없이 옮기는 것은 이 저장소가 이미 겪은
 * 리팩터 회귀(광범위 스윕이 조용히 동작을 바꿔 놓은 사례)와 같은 실수다.
 * 그래서 떼어낸 조각에는 테스트를 함께 붙인다.
 *
 * 여기서 지키는 것은 화면 규칙 세 가지다.
 *  1) 인라인 편집 두 개(기본정보·정책정보)가 **동시에 열리지 않는다**
 *  2) `cityGroupType` 은 문서 값이 아니라 **조회 월 기준 유효값**으로 채운다
 *  3) 신규 등록 폼은 기본값(오늘·이번 달·132시간)으로 열린다
 */
import { describe, it, expect } from 'vitest';
import { act } from 'react';
import { renderHook } from '@testing-library/react';
import { useBeneficiaryForms, emptyForm } from '../../hooks/beneficiary/useBeneficiaryForms';
import type { Beneficiary } from '../../types/beneficiary';

const CURRENT_YM = '2026-09';
const TODAY = '2026-09-02';

/**
 * 테스트용 이용자. `cityHoursHistory` 에 이번 달과 지난 달 값을 서로 다르게 넣어
 * "유효 월 기준으로 고른다"를 검증할 수 있게 한다.
 */
function makeBeneficiary(overrides: Partial<Beneficiary> = {}): Beneficiary {
    return {
        id: 'ben-1',
        orgId: 'org-1',
        name: '김이용',
        birthDate: '1990-01-01',
        gender: '남',
        disabilityType: '지적',
        allottedHours: 120,
        cityHours: 20,
        isActive: true,
        registrationDate: '2026-01-15',
        terminationDate: '',
        group: 'A반',
        note: '메모',
        assignedStaffUids: ['staff-1'],
        ...overrides,
    } as Beneficiary;
}

const setup = () => renderHook(() => useBeneficiaryForms({ currentYM: CURRENT_YM, today: TODAY }));

describe('emptyForm', () => {
    it('오늘·이번 달·기본 배정시간으로 채운다', () => {
        const form = emptyForm(TODAY, CURRENT_YM);
        expect(form.registrationDate).toBe(TODAY);
        expect(form.appliedYearMonth).toBe(CURRENT_YM);
        expect(form.allottedHours).toBe(132);
        expect(form.isActive).toBe(true);
        expect(form.terminationDate).toBe('');
        expect(form.assignedStaffUids).toEqual([]);
    });

    it('변경 사유는 비워 둔다 — 신규 등록은 이력 사유가 없다', () => {
        expect(emptyForm(TODAY, CURRENT_YM).changeReason).toBe('');
    });
});

describe('useBeneficiaryForms — 초기 상태', () => {
    it('아무 폼도 열려 있지 않다', () => {
        const { result } = setup();
        expect(result.current.editingId).toBeNull();
        expect(result.current.showAddForm).toBe(false);
        expect(result.current.editingBasicId).toBeNull();
        expect(result.current.editingAdditionalId).toBeNull();
    });

    it('폼 기본값이 오늘·이번 달 기준이다', () => {
        const { result } = setup();
        expect(result.current.formData.registrationDate).toBe(TODAY);
        expect(result.current.additionalFormData.appliedYearMonth).toBe(CURRENT_YM);
        expect(result.current.basicFormData.name).toBe('');
    });
});

describe('전체 편집 / 신규 등록', () => {
    it('편집을 시작하면 그 이용자의 값이 폼에 실리고 신규 폼은 닫힌다', () => {
        const { result } = setup();
        const b = makeBeneficiary({ name: '박이용', note: '특이사항' });

        act(() => result.current.startAddNew());
        expect(result.current.showAddForm).toBe(true);

        act(() => result.current.startEdit(b));
        expect(result.current.editingId).toBe('ben-1');
        expect(result.current.showAddForm).toBe(false);
        expect(result.current.formData.name).toBe('박이용');
        expect(result.current.formData.note).toBe('특이사항');
        expect(result.current.formData.assignedStaffUids).toEqual(['staff-1']);
    });

    it('편집 폼의 이력 사유는 기본 문구로 채워진다', () => {
        const { result } = setup();
        act(() => result.current.startEdit(makeBeneficiary()));
        expect(result.current.formData.changeReason).toBe('정책/배정 정보 수정');
        expect(result.current.formData.appliedYearMonth).toBe(CURRENT_YM);
    });

    it('값이 비어 있는 필드는 안전한 기본값으로 바꿔 담는다', () => {
        const { result } = setup();
        // registrationDate·group·note 가 없는 옛 문서를 그대로 폼에 넣으면 undefined 가 input 에 들어간다.
        const b = makeBeneficiary({ registrationDate: undefined, group: undefined, note: undefined });

        act(() => result.current.startEdit(b));
        expect(result.current.formData.registrationDate).toBe(TODAY);
        expect(result.current.formData.group).toBe('');
        expect(result.current.formData.note).toBe('');
    });

    it('신규 등록을 열면 편집 대상이 풀리고 폼이 빈 값으로 돌아온다', () => {
        const { result } = setup();
        act(() => result.current.startEdit(makeBeneficiary({ name: '박이용' })));

        act(() => result.current.startAddNew());
        expect(result.current.editingId).toBeNull();
        expect(result.current.showAddForm).toBe(true);
        expect(result.current.formData.name).toBe('');
        expect(result.current.formData.allottedHours).toBe(132);
    });

    it('취소하면 편집 대상과 신규 폼이 모두 닫힌다', () => {
        const { result } = setup();
        act(() => result.current.startEdit(makeBeneficiary()));

        act(() => result.current.cancelEdit());
        expect(result.current.editingId).toBeNull();
        expect(result.current.showAddForm).toBe(false);
    });
});

describe('인라인 편집은 동시에 열리지 않는다', () => {
    // 같은 이용자의 서로 다른 필드를 두 폼이 각자 들고 있으면, 나중에 저장한 쪽이 앞을 덮는다.
    it('정책정보를 열면 기본정보 편집이 닫힌다', () => {
        const { result } = setup();
        const b = makeBeneficiary();

        act(() => result.current.startEditBasic(b));
        expect(result.current.editingBasicId).toBe('ben-1');

        act(() => result.current.startEditAdditional(b));
        expect(result.current.editingAdditionalId).toBe('ben-1');
        expect(result.current.editingBasicId).toBeNull();
    });

    it('기본정보를 열면 정책정보 편집이 닫힌다', () => {
        const { result } = setup();
        const b = makeBeneficiary();

        act(() => result.current.startEditAdditional(b));
        act(() => result.current.startEditBasic(b));
        expect(result.current.editingBasicId).toBe('ben-1');
        expect(result.current.editingAdditionalId).toBeNull();
    });

    it('각 취소는 자기 폼만 닫는다', () => {
        const { result } = setup();
        act(() => result.current.startEditBasic(makeBeneficiary()));
        act(() => result.current.cancelEditBasic());
        expect(result.current.editingBasicId).toBeNull();

        act(() => result.current.startEditAdditional(makeBeneficiary()));
        act(() => result.current.cancelEditAdditional());
        expect(result.current.editingAdditionalId).toBeNull();
    });
});

describe('인라인 폼에 실리는 값', () => {
    it('기본정보 폼은 이름·생년·성별·장애유형·메모만 담는다', () => {
        const { result } = setup();
        act(() => result.current.startEditBasic(makeBeneficiary({ name: '이이용', note: '알레르기' })));

        expect(result.current.basicFormData).toEqual({
            name: '이이용',
            birthDate: '1990-01-01',
            gender: '남',
            disabilityType: '지적',
            emoji: undefined,
            note: '알레르기',
        });
    });

    it('정책정보 폼은 시간·종결일자와 이력 사유를 담는다', () => {
        const { result } = setup();
        act(() => result.current.startEditAdditional(makeBeneficiary({ terminationDate: '2026-08-31' })));

        expect(result.current.additionalFormData.allottedHours).toBe(120);
        expect(result.current.additionalFormData.terminationDate).toBe('2026-08-31');
        expect(result.current.additionalFormData.appliedYearMonth).toBe(CURRENT_YM);
        expect(result.current.additionalFormData.changeReason).toBe('정책 및 배정 정보 변경');
    });

    it('cityHours 가 없으면 null 로 담는다 (0 과 구분한다)', () => {
        const { result } = setup();
        act(() => result.current.startEditAdditional(makeBeneficiary({ cityHours: undefined })));
        expect(result.current.additionalFormData.cityHours).toBeNull();
    });
});

describe('cityGroupType 은 조회 월 기준 유효값이다', () => {
    // 문서의 최신 값을 그대로 넣으면 과거 이력의 값이 올라와 이번 달 정책을 잘못 덮어쓴다.
    it('이력에 이번 달 값이 있으면 그것을 쓴다', () => {
        const { result } = setup();
        // 이력 필드명은 `history` 다 (`getBeneficiaryHoursForMonth` 가 읽는 그 필드).
        // 조회 월 **이하**의 이력 중 가장 최근 것이 유효값이 된다.
        const b = makeBeneficiary({
            cityGroupType: '문서의 최신값',
            history: [
                { appliedYearMonth: '2026-01', allottedHours: 120, cityHours: 20, cityGroupType: '1월형', isActive: true },
                { appliedYearMonth: '2026-09', allottedHours: 120, cityHours: 30, cityGroupType: '9월형', isActive: true },
            ],
        } as Partial<Beneficiary>);

        act(() => result.current.startEdit(b));
        expect(result.current.formData.cityGroupType).toBe('9월형');

        act(() => result.current.startEditAdditional(b));
        expect(result.current.additionalFormData.cityGroupType).toBe('9월형');
    });

    it('유효값이 없으면 null 로 둔다 — 저장 시 지워지는 것이 의도다', () => {
        const { result } = setup();
        act(() => result.current.startEdit(makeBeneficiary({ cityGroupType: undefined })));
        expect(result.current.formData.cityGroupType).toBeNull();
    });
});
