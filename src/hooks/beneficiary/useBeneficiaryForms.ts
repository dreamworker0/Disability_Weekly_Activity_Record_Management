/**
 * useBeneficiaryForms — 이용자 관리 화면의 **폼 상태와 편집 모드**.
 *
 * `useBeneficiaryManager` 에서 떼어낸 조각이다. 저장(Firestore 쓰기)은 본 훅이 계속 맡고,
 * 여기는 **어떤 폼이 열려 있고 그 안에 무엇이 들어 있는가**만 관리한다 — 순수 상태다.
 *
 * ## 폼이 세 개인 이유
 * 화면에 편집 진입점이 셋이다.
 *  - `formData` (`showAddForm`/`editingId`) — 신규 등록 · 전체 편집
 *  - `basicFormData` (`editingBasicId`) — 인라인 기본정보(이름·생년·성별·장애유형·메모)
 *  - `additionalFormData` (`editingAdditionalId`) — 인라인 정책정보(시간·그룹형태·종결일자)
 *
 * ## 지켜야 하는 규칙
 * - **인라인 편집 두 개는 동시에 열리지 않는다.** 하나를 열면 다른 쪽을 닫는다 —
 *   같은 이용자의 서로 다른 필드를 두 폼이 각자 들고 있으면 나중에 저장한 쪽이 앞을 덮는다.
 * - **`cityGroupType` 은 조회 월 기준 유효값을 실어 준다**(`getBeneficiaryHoursForMonth`).
 *   그냥 문서의 값을 넣으면 과거 이력의 값이 올라와 이번 달 정책을 잘못 덮어쓴다.
 *   비워 두면 저장 시 이력·문서에서 지워지는 것이 의도된 동작이다.
 * - `registrationDate` 기본값은 **오늘**, `appliedYearMonth` 기본값은 **이번 달**이다.
 */
import { useState } from 'react';
import { getBeneficiaryHoursForMonth } from '../../lib/beneficiaryUtils';
import type {
    Beneficiary,
    BeneficiaryFormData,
    BeneficiaryBasicFormData,
    BeneficiaryAdditionalFormData,
} from '../../types/beneficiary';

/**
 * 신규 등록/편집 폼 상태 — 이력 기록 필드(appliedYearMonth, changeReason)를 포함한다.
 *
 * `useBeneficiaryManager` 가 이 타입을 그대로 재수출한다 — 소비부
 * (`BeneficiaryFormFields`)가 예전부터 그 경로로 가져오고 있어 깨뜨리지 않는다.
 */
export type BeneficiaryFormState = BeneficiaryFormData & {
    assignedStaffUids: string[];
    appliedYearMonth: string;
    changeReason: string;
};

/** 기본 배정 시간 — 신규 등록 폼의 초기값 */
const DEFAULT_ALLOTTED_HOURS = 132;

export function emptyBasicForm(): BeneficiaryBasicFormData {
    return {
        name: '',
        birthDate: '',
        gender: '남',
        disabilityType: '지적',
        emoji: undefined,
        note: '',
    };
}

export function emptyAdditionalForm(today: string, currentYM: string): BeneficiaryAdditionalFormData {
    return {
        allottedHours: DEFAULT_ALLOTTED_HOURS,
        cityHours: null,
        cityGroupType: null,
        isActive: true,
        registrationDate: today,
        terminationDate: '',
        appliedYearMonth: currentYM,
        changeReason: '',
    };
}

export function emptyForm(today: string, currentYM: string): BeneficiaryFormState {
    return {
        name: '',
        birthDate: '',
        gender: '남',
        allottedHours: DEFAULT_ALLOTTED_HOURS,
        cityGroupType: null,
        disabilityType: '지적',
        group: '',
        emoji: undefined,
        note: '',
        registrationDate: today,
        terminationDate: '',
        isActive: true,
        assignedStaffUids: [],
        appliedYearMonth: currentYM,
        changeReason: '',
    };
}

interface Params {
    /** `YYYY-MM` — 이력 적용 월의 기본값이자 유효 정책을 고르는 기준 */
    currentYM: string;
    /** `YYYY-MM-DD` — 등록일자 기본값 */
    today: string;
}

export function useBeneficiaryForms({ currentYM, today }: Params) {
    const [editingId, setEditingId] = useState<string | null>(null);
    const [showAddForm, setShowAddForm] = useState(false);
    const [editingBasicId, setEditingBasicId] = useState<string | null>(null);
    const [editingAdditionalId, setEditingAdditionalId] = useState<string | null>(null);

    const [formData, setFormData] = useState<BeneficiaryFormState>(() => emptyForm(today, currentYM));
    const [basicFormData, setBasicFormData] = useState<BeneficiaryBasicFormData>(emptyBasicForm);
    const [additionalFormData, setAdditionalFormData] = useState<BeneficiaryAdditionalFormData>(
        () => emptyAdditionalForm(today, currentYM)
    );

    /** 전체 편집 폼을 이 이용자의 값으로 채우고 편집 모드로 들어간다 */
    const startEdit = (b: Beneficiary) => {
        setEditingId(b.id);
        setFormData({
            name: b.name,
            birthDate: b.birthDate,
            gender: b.gender,
            allottedHours: b.allottedHours,
            cityHours: b.cityHours,
            // 조회 월 기준 유효 그룹형태를 폼에 실어 준다. 비워 두면 저장 시 이력·문서에서 지워진다.
            cityGroupType: getBeneficiaryHoursForMonth(b, currentYM).cityGroupType ?? null,
            disabilityType: b.disabilityType,
            group: b.group || '',
            emoji: b.emoji || undefined,
            note: b.note || '',
            registrationDate: b.registrationDate || today,
            terminationDate: b.terminationDate || '',
            isActive: b.isActive,
            assignedStaffUids: b.assignedStaffUids || [],
            appliedYearMonth: currentYM,
            changeReason: '정책/배정 정보 수정',
        });
        setShowAddForm(false);
    };

    /** 신규 등록 폼을 빈 값으로 열고 편집 대상을 비운다 */
    const startAddNew = () => {
        setEditingId(null);
        setFormData(emptyForm(today, currentYM));
        setShowAddForm(true);
    };

    const cancelEdit = () => {
        setEditingId(null);
        setShowAddForm(false);
    };

    /** 인라인 기본정보 편집 — 정책정보 편집은 닫는다(동시 편집 금지) */
    const startEditBasic = (b: Beneficiary) => {
        setEditingBasicId(b.id);
        setEditingAdditionalId(null);
        setBasicFormData({
            name: b.name,
            birthDate: b.birthDate,
            gender: b.gender,
            disabilityType: b.disabilityType,
            emoji: b.emoji || undefined,
            note: b.note || '',
        });
    };

    const cancelEditBasic = () => setEditingBasicId(null);

    /** 인라인 정책정보 편집 — 기본정보 편집은 닫는다(동시 편집 금지) */
    const startEditAdditional = (b: Beneficiary) => {
        setEditingAdditionalId(b.id);
        setEditingBasicId(null);
        setAdditionalFormData({
            allottedHours: b.allottedHours,
            cityHours: b.cityHours || null,
            cityGroupType: getBeneficiaryHoursForMonth(b, currentYM).cityGroupType ?? null,
            isActive: b.isActive,
            registrationDate: b.registrationDate || today,
            terminationDate: b.terminationDate || '',
            appliedYearMonth: currentYM,
            changeReason: '정책 및 배정 정보 변경',
        });
    };

    const cancelEditAdditional = () => setEditingAdditionalId(null);

    return {
        editingId, setEditingId,
        showAddForm, setShowAddForm,
        editingBasicId, setEditingBasicId,
        editingAdditionalId, setEditingAdditionalId,
        formData, setFormData,
        basicFormData, setBasicFormData,
        additionalFormData, setAdditionalFormData,
        startEdit,
        startAddNew,
        cancelEdit,
        startEditBasic,
        cancelEditBasic,
        startEditAdditional,
        cancelEditAdditional,
    };
}
