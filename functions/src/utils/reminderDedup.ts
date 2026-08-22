/**
 * reminderDedup — 미활성 기관 리마인더 알림톡의 기관별 중복 발송 가드.
 *
 * ## 왜 실행 단위가 아니라 기관 단위인가
 *
 * 같은 알림톡을 보내는 경로가 둘이다.
 *  - `sendInactiveOrgAlimtalkScheduled` — 매주 월~금 14시, **지난주 신규 가입** 기관 대상
 *  - `sendBulkReminder` — superAdmin 이 누르는 수동 발송, **모든** 멤버 없는 승인 기관 대상
 *
 * 스케줄러에는 "이번 주에 이미 돌았는가"를 보는 주간 실행 로그가 있지만, 대상 집합이 다른
 * 수동 발송은 그 로그로 막을 수 없다(막으면 애초에 필요한 캐치업 발송이 죽는다). 그래서
 * 겹치는 지점인 **기관**에 표식을 남긴다. 이 한 겹으로 세 가지가 함께 막힌다.
 *
 *  1. 스케줄러가 이미 보낸 주에 수동 발송을 눌러도 그 기관은 건너뛴다.
 *  2. superAdmin 이 버튼을 두 번 눌러도 두 번 가지 않는다.
 *  3. 순차 발송이 함수 타임아웃에 잘려도, 다시 호출하면 보낸 곳을 건너뛰고 **이어서** 보낸다.
 *     (잘린 지점을 기록하지 않으면 재시도가 처음부터 다시 보내는 중복 발송이 된다)
 *
 * ## 보내기 전에 선점한다
 *
 * 발송 후 기록이면 두 호출이 동시에 "아직 안 보냄"을 읽고 둘 다 보낸다. 그래서 트랜잭션으로
 * 먼저 선점하고, 발송이 실패하면 선점을 되돌린다 — 실패한 발송은 다시 시도해야 하므로.
 */
import { getFirestore, type Firestore } from "firebase-admin/firestore";

/**
 * 같은 기관에 다시 보내지 않는 기간. 스케줄러가 주 1회 발송을 전제하므로 7일이다.
 * 이보다 짧으면 같은 주에 스케줄러+수동이 겹쳐 두 번 가고, 길면 다음 주 정기 발송이 막힌다.
 */
export const REMINDER_DEDUP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** 발송 주체 — 로그에서 "어느 경로가 보냈는가"를 되짚기 위해 남긴다. */
export type ReminderSource = "scheduled" | "manual";

function slotRef(db: Firestore, orgId: string) {
    return db
        .collection("system").doc("alimtalkLogs")
        .collection("reminderByOrg").doc(orgId);
}

/**
 * 이 기관에 지금 보내도 되는지 확인하고, 보내도 되면 **선점**한다.
 *
 * @returns 선점 성공(= 발송해야 함) 시 `true`, 최근에 이미 보냈으면 `false`
 */
export async function claimReminderSlot(
    orgId: string,
    source: ReminderSource,
    now = Date.now()
): Promise<boolean> {
    const db = getFirestore();
    const ref = slotRef(db, orgId);

    try {
        return await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            const lastSentAt = snap.exists ? Number(snap.data()?.lastSentAt ?? 0) : 0;

            if (now - lastSentAt < REMINDER_DEDUP_WINDOW_MS) return false;

            tx.set(ref, { lastSentAt: now, lastSentBy: source }, { merge: true });
            return true;
        });
    } catch (err) {
        // Firestore 장애로 선점에 실패했다. 여기서 통과시키면 중복 발송(비용·민원)이 되고
        // 막으면 발송이 하루 밀린다. 알림톡은 재발송보다 미발송이 덜 나쁘므로 막는다.
        // (레이트리밋은 반대로 통과시킨다 — 기능 차단이 더 나쁜 쪽이라 판단이 갈린다)
        console.error(`[reminderDedup] 선점 실패 — 발송 보류 (${orgId}):`, (err as Error).message);
        return false;
    }
}

/**
 * 선점을 되돌린다. 발송이 실제로 실패했을 때만 부른다 — 실패한 발송은 다음 시도에서
 * 다시 가야 하는데, 선점이 남아 있으면 7일간 조용히 건너뛴다.
 */
export async function releaseReminderSlot(orgId: string): Promise<void> {
    try {
        await slotRef(getFirestore(), orgId).set({ lastSentAt: 0 }, { merge: true });
    } catch (err) {
        // 되돌리기 실패는 "다음 주까지 이 기관에 안 감"으로 끝난다. 발송 결과 자체는
        // 호출부가 이미 실패로 집계했으므로 여기서 던져 전체를 멈추지 않는다.
        console.error(`[reminderDedup] 선점 해제 실패 (${orgId}):`, (err as Error).message);
    }
}
