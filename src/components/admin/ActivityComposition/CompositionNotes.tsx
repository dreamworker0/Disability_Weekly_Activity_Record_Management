/**
 * 표 아래 계산 기준 각주.
 *
 * 장식이 아니다 — 왜 네 비율의 합이 101% 가 되는지, 왜 이 화면의 '기준 충족'이 사업지침보다
 * 느슨할 수 있는지를 여기서 밝히지 않으면 숫자가 틀린 것으로 오해된다.
 */
import { OUTSIDE_ACTIVITY_TARGET_RATIO } from '../../../lib/activityComposition';

export default function CompositionNotes() {
    return (
            <div className="text-xs text-surface-500 dark:text-surface-400 leading-relaxed space-y-1">
                <p>
                    · 비율은 월간 활동 기록지 출력화면의 요약표와 <strong>같은 계산기·같은 반올림</strong>을 씁니다 —
                    분모는 총 활동시간(내부+외부+협력+송영)이고, 활동기록이 없는 날은 계획을 기록으로 보고
                    결석일은 0으로 셉니다. 정수 반올림이라 네 비율의 합이 99% 또는 101%가 될 수 있습니다.
                </p>
                <p>
                    · 사업지침의 외부활동 기준은 <strong>월 급여시간</strong> 대비 비율입니다. 이 표의
                    ‘기준 충족’ 표시는 기록지 출력물과 수치를 일치시키기 위해 <strong>총 활동시간</strong>을
                    분모로 판정하므로, 급여시간을 다 쓰지 못한 달에는 지침 기준보다 느슨하게 나올 수 있습니다.
                </p>
                <p>
                    · 협력기관 이용 프로그램은 프로그램명에 <strong>(협)</strong> 표시가 있거나 프로그램 분류표의
                    대분류가 ‘협력 / 타기관(협력)’인 경우 집계됩니다. 비율이 예상과 다르면 프로그램 관리에서
                    분류를 확인해 주세요.
                </p>
        </div>
    );
}
