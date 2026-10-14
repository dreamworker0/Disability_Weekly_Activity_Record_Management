/**
 * useInviteCodeActions — 초대코드 복사·재발급, 그리고 직원 차단 직후의 재발급 권유.
 * useEmployeeManager 에서 추출한 서브훅. organization 상태는 부모가 소유하고 여기선 갱신만 한다.
 */
import { useState, useCallback } from 'react';
import { regenerateInviteCode } from '../../lib/firestore';
import type { Organization } from '../../types/organization';
import { useSafeTimeout } from '../useSafeTimeout';
import { buildInviteCodeRotationPrompt } from '../../lib/inviteCodeRotation';
import type { Confirm, RunWithRetry, ShowToast } from './types';

interface InviteCodeActionsDeps {
    orgId?: string | null;
    organization: Organization | null;
    setOrganization: React.Dispatch<React.SetStateAction<Organization | null>>;
    runWithRetry: RunWithRetry;
    showToast: ShowToast;
    confirm: Confirm;
}

export function useInviteCodeActions({
    orgId,
    organization,
    setOrganization,
    runWithRetry,
    showToast,
    confirm,
}: InviteCodeActionsDeps) {
    // 언마운트 시 자동 취소되는 타이머 (useSafeTimeout 주석 참고)
    const setSafeTimeout = useSafeTimeout();
    const [copiedType, setCopiedType] = useState<'none' | 'link' | 'code'>('none');
    const [regenerating, setRegenerating] = useState(false);

    const handleCopyInviteCode = useCallback(async (type: 'link' | 'code' = 'link') => {
        if (!organization?.inviteCode) return;
        const textToCopy = type === 'link'
            ? `https://disability-record-app.web.app?code=${organization.inviteCode}`
            : organization.inviteCode;

        try {
            await navigator.clipboard.writeText(textToCopy);
            setCopiedType(type);
            setSafeTimeout(() => setCopiedType('none'), 2000);
        } catch {
            const textArea = document.createElement('textarea');
            textArea.value = textToCopy;
            document.body.appendChild(textArea);
            textArea.select();
            document.execCommand('copy');
            document.body.removeChild(textArea);
            setCopiedType(type);
            setSafeTimeout(() => setCopiedType('none'), 2000);
        }
    }, [organization, setSafeTimeout]);

    const handleRegenerateCode = useCallback(async () => {
        if (!await confirm({ message: '초대 코드를 재발급하시겠습니까?\n기존 코드는 더 이상 사용할 수 없습니다.', confirmColor: 'warning' })) return;
        setRegenerating(true);
        await runWithRetry('regen-code', async () => {
            const { inviteCode, issuedAt } = await regenerateInviteCode(orgId!);
            setOrganization(prev => prev ? ({ ...prev, inviteCode, inviteCodeIssuedAt: issuedAt }) : null);
        }, { errorMessage: '코드 재발급에 실패했습니다.' });
        setRegenerating(false);
    }, [confirm, runWithRetry, orgId, setOrganization]);

    /**
     * 직원 접근을 차단한 **직후** 초대코드 재발급을 권한다.
     *
     * 차단은 그 사람의 계정만 잠근다. 그가 아는 초대코드는 만료가 없어 그대로 유효하고,
     * 새 계정으로 다시 가입하면 이용자 민감정보를 읽는다. 근거와 문구는
     * `lib/inviteCodeRotation.ts`.
     *
     * **차단 경로가 두 곳(편집 폼·목록 버튼)이라 반드시 양쪽에서 부른다.** 한쪽만 걸면
     * 다른 쪽으로 내보낸 직원에게는 아무 안내도 가지 않는다.
     * 고정 테스트: `src/__tests__/hooks/useEmployeeManager.inviteCodeRotation.test.tsx`.
     */
    const promptInviteCodeRotation = useCallback(async (memberLabel: string) => {
        if (!orgId) return;
        if (!await confirm(buildInviteCodeRotationPrompt(memberLabel))) return;

        await runWithRetry('regen-code-on-block', async () => {
            const { inviteCode, issuedAt } = await regenerateInviteCode(orgId);
            setOrganization(prev => prev ? ({ ...prev, inviteCode, inviteCodeIssuedAt: issuedAt }) : null);
            showToast('초대 코드를 재발급했습니다. 남은 직원에게 새 코드를 알려 주세요.', 'success');
        }, { errorMessage: '코드 재발급에 실패했습니다.' });
    }, [confirm, runWithRetry, orgId, showToast, setOrganization]);

    return { copiedType, regenerating, handleCopyInviteCode, handleRegenerateCode, promptInviteCodeRotation };
}
