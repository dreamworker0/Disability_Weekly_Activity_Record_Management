import { useId } from 'react';
import ModalShell from '../../common/ModalShell';

interface EmployeePreRegisterModalProps {
    show: boolean;
    onClose: () => void;
    newEmployee: { name: string; email: string };
    setNewEmployee: (emp: { name: string; email: string }) => void;
    onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}

export default function EmployeePreRegisterModal({
    show,
    onClose,
    newEmployee,
    setNewEmployee,
    onSubmit,
}: EmployeePreRegisterModalProps) {
    const titleId = useId();

    return (
        // 자유 입력 모달 — 초안 보존 장치가 없어 ESC/바깥 클릭 한 번에 입력이 날아가므로
        // closeOnEsc·closeOnBackdrop 을 둘 다 끈다(accessibility §3.2 예외). 닫기는 헤더 X·취소 버튼만.
        <ModalShell
            isOpen={show}
            onClose={onClose}
            maxWidthClass="max-w-md"
            containerClassName="animate-scale-in"
            ariaLabelledBy={titleId}
        >
            <div className="p-6">
                <div className="flex items-center justify-between mb-4">
                    <h3 id={titleId} className="text-lg font-semibold text-surface-900 dark:text-surface-100">직원 사전 등록</h3>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-surface-500 dark:text-surface-400 hover:text-surface-600 hover:bg-surface-100 dark:hover:text-surface-300 dark:hover:bg-surface-700 transition-colors"
                        aria-label="닫기"
                    >
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
                <p className="text-sm text-surface-500 dark:text-surface-400 mb-4">
                    직원 이름과 이메일을 미리 등록하면, 초대 코드로 가입 시 자동으로 이름이 설정됩니다.
                </p>
                <form onSubmit={onSubmit} className="space-y-4">
                    <div>
                        <label htmlFor={`${titleId}-name`} className="label">이름 <span className="text-red-500">*</span></label>
                        <input id={`${titleId}-name`} type="text" value={newEmployee.name} onChange={e => setNewEmployee({ ...newEmployee, name: e.target.value })} className="input" placeholder="홍길동" required />
                    </div>
                    <div>
                        <label htmlFor={`${titleId}-email`} className="label">이메일 <span className="text-red-500">*</span></label>
                        <input id={`${titleId}-email`} type="email" value={newEmployee.email} onChange={e => setNewEmployee({ ...newEmployee, email: e.target.value })} className="input" placeholder="example@gmail.com" required />
                    </div>
                    <div className="flex gap-3 pt-2">
                        <button type="button" onClick={onClose} className="btn-secondary flex-1">취소</button>
                        <button type="submit" className="btn-primary flex-1">등록</button>
                    </div>
                </form>
            </div>
        </ModalShell>
    );
}
