/**
 * inviteCodeRotation — 직원 차단 직후 초대코드 재발급을 권하는 문구.
 *
 * ## 왜 이 시점인가
 *
 * 초대코드는 **"이 값을 아는 사람은 누구나 이 기관의 멤버가 된다"는 단일 자격증명**이고,
 * 만료·회전 정책이 없다(`functions/src/utils/inviteCode.ts` 참고 — 자동 만료는 온보딩을
 * 끊고 전 기관 재공지를 유발해 제품 결정으로 넣지 않았다).
 *
 * 그래서 퇴사·비활성 처리는 **반쪽짜리**다. 그 사람의 계정은 잠기지만(claims 회수 +
 * refresh token 폐기 + Auth 계정 disable), **그 사람이 알고 있는 코드는 그대로 유효**하다.
 * 새 구글 계정을 만들어 그 코드로 가입하면 다시 `employee` 가 되고, `firestore.rules` 의
 * `beneficiaries` 읽기는 소속만 보므로 **이용자 전원의 장애유형·복약·특이사항을 읽는다.**
 *
 * 관리자 화면은 코드의 나이(`formatInviteCodeIssuedAt`)를 이미 보여 주지만, 그건 관리자가
 * 스스로 들여다봐야 보이는 정보다. 정작 **재발급이 필요한 순간은 사람이 나가는 순간**인데
 * 그때 아무도 알려 주지 않았다. 이 문구가 그 자리를 메운다.
 *
 * ## 왜 자동 회전이 아닌가
 *
 * 차단할 때마다 코드를 조용히 갈아 끼우면, 아직 가입하지 않은 다른 신규 직원의 온보딩이
 * 말없이 끊긴다(그들이 받은 코드가 무효가 된다). 만료 정책을 넣지 않기로 한 것과 같은
 * 이유다. 그래서 **결정은 관리자에게 맡기고, 판단에 필요한 사실만 준다.**
 */

/** 확인 모달에 넘길 값 (useConfirm 의 옵션 중 이 용도에 쓰는 것만). */
export interface InviteCodeRotationPrompt {
    title: string;
    message: string;
    confirmText: string;
    confirmColor: 'warning';
}

/**
 * @param memberLabel 차단된 직원을 가리키는 표시 이름(이름 없으면 이메일)
 */
export function buildInviteCodeRotationPrompt(memberLabel: string): InviteCodeRotationPrompt {
    const who = memberLabel.trim() || '해당 직원';
    return {
        title: '초대 코드를 재발급할까요?',
        // 세 가지를 순서대로 말한다: 무엇이 끝났고 / 무엇이 안 끝났고 / 지금 누르면 무엇이 바뀌는가.
        // 마지막 줄이 없으면 관리자는 "눌러서 뭐가 깨지나" 를 몰라 그냥 닫게 된다.
        message:
            `${who} 님의 계정 접근은 차단됐습니다.\n\n`
            + '다만 이 직원이 가입할 때 쓴 **초대 코드는 그대로 유효**합니다. '
            + '초대 코드는 만료되지 않아서, 코드를 아는 사람은 새 계정으로 언제든 다시 가입할 수 있습니다. '
            + '가입하면 이용자 정보를 볼 수 있습니다.\n\n'
            + '지금 재발급하면 기존 코드는 즉시 쓸 수 없게 됩니다. '
            + '아직 가입하지 않은 직원이 있다면 새 코드를 다시 알려 주세요.',
        confirmText: '재발급',
        confirmColor: 'warning',
    };
}
