// staff-handover.spec.ts 전용 시드 정의 — 스펙·setup·teardown 이 같은 ID 를 쓰도록 한 곳에 둔다.
// (이 파일은 firebase-admin 을 import 하지 않으므로 playwright 로더에서 불러도 안전하다)
//
// 왜 전용 직원인가: 예전에는 공유 시드의 지원사(박지원)를 퇴사시키고 A반을 김관리에게 넘겼다.
// 그 뒤에 도는 지원사 화면 테스트(core-data · record-modal-a11y · auth-roles)가 퇴사자 상태를 보고
// 깨졌다. CI 는 워커 1개·파일 이름순이라 이 스펙이 맨 마지막에 돌아 드러나지 않았을 뿐,
// `--repeat-each` 나 워커 2개 이상에서는 재현됐다(2026-11-14).

/** 담당 반 이름 — 기관 반 목록(A반)에 넣지 않는다. 반별 매칭 화면의 반 카드·인원 수에 끼지 않게 하기 위함. */
export const HANDOVER_GROUP = '인계반';

/**
 * `--repeat-each` 로 이 파일의 사본 여러 개가 다른 워커에서 동시에 돌 수 있다.
 * 사본끼리 같은 직원을 퇴사시키면 서로의 전제를 깨므로 repeatEachIndex 로 ID 를 나눈다.
 */
export function handoverFixture(index: number) {
    return {
        staff: {
            uid: `e2e-handover-staff-${index}`,
            email: `handover-${index}@e2e.test`,
            name: `정인수${index}`,
        },
        beneficiary: { id: `e2e-handover-ben-${index}`, name: `인계이용자${index}` },
        matchingId: `e2e-handover-match-${index}`,
    };
}
