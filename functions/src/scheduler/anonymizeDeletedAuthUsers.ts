/**
 * anonymizeDeletedAuthUsers — Auth 계정이 삭제된 사용자의 users 문서를 매일 익명화한다.
 *
 * ## 왜 트리거가 아니라 정기 작업인가
 *
 * 예전에는 1세대 Auth 삭제 트리거 `onUserDelete`(`firebase-functions/v1` `auth.user().onDelete`)가
 * 이 일을 했다. 그런데 Auth 삭제 트리거는 **2세대 대응이 없고**, 1세대는 `nodejs24` 를 지원하지
 * 않는다. 런타임은 코드베이스 단위라 이 함수 하나 때문에 전체 Functions 가 Node 22 에 묶였다
 * (2026-12-07 #449 배포 실패 → R21). `nodejs22` 지원 중단(2027-04-30) 전에 Gen1 을 없애려고
 * 하루 한 번 대조하는 방식으로 바꿨다.
 *
 * 실시간일 필요는 없다 — 앱 코드에는 Auth 계정을 삭제하는 경로가 **없고**(탈퇴·퇴사는 disable),
 * 삭제는 운영자가 Firebase 콘솔에서 직접 할 때만 일어난다. 하루 안에 익명화되면 충분하다.
 *
 * ## 판정
 *
 * users 문서 ID 는 항상 Auth uid 다(`createUser(uid)`·`joinOrganization`·`restoreUser`).
 * 그래서 "문서는 있는데 `getUsers` 가 notFound 로 돌려준 uid" 가 곧 삭제된 계정이다.
 * 이미 익명화된 문서(`deletedAt` 있음)는 Auth 조회 대상에서 뺀다 — 매일 같은 문서를 다시 쓰지 않게.
 * 비활성(disabled) 계정은 Auth 에 **존재하므로** 건드리지 않는다.
 *
 * ## 안전장치
 *
 * 한 번에 {@link MAX_ANONYMIZE_PER_RUN} 건을 넘으면 **하나도 쓰지 않고** 경보만 낸다.
 * 정상 상태에서는 하루 0~몇 건이다. 그보다 많다는 것은 판정 전제(문서 ID = uid)가 깨졌거나
 * 엉뚱한 프로젝트의 Auth 를 보고 있다는 뜻일 수 있고, 익명화는 되돌릴 수 없다.
 *
 * ## 실패 처리
 *
 * 스케줄 작업은 throw 하지 않는다(cloud-functions.md §4). 한 건이 실패해도 나머지는 처리하고,
 * 실패 건수는 ERROR 로그로 남긴다 — 다음 실행이 같은 문서를 다시 잡는다(멱등).
 * "대상 0건" 도 INFO 로 남겨 "실행 안 됨" 과 구분한다(add-retention-job §4).
 */
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { log } from "../utils/helpers";
import { sendDiscordAlert } from "../utils/discord";

const TASK = "anonymizeDeletedAuthUsers";

/** `auth.getUsers` 한 번에 넘길 수 있는 식별자 최대 개수(Admin SDK 제한). */
const AUTH_LOOKUP_BATCH = 100;

/** 이보다 많으면 쓰지 않고 경보만 낸다 — 위 "안전장치" 참고. */
export const MAX_ANONYMIZE_PER_RUN = 20;

/**
 * 익명화 값. 예전 `onUserDelete` 와 **같은 값**이다 — 화면·쿼리가 이 모양을 전제한다.
 * role/organizationId 를 비워 삭제된 사용자가 기관 멤버 쿼리(`where organizationId == ...`)나
 * admin 존재 판정에 잡히지 않게 한다. deletedAt 은 Timestamp 로 저장한다(다른 생명주기 필드와
 * 타입 일관성 — 문자열/Timestamp 혼재 시 범위 쿼리 누락).
 */
export function anonymizedFields(uid: string) {
    return {
        name: "*** (탈퇴된 사용자)",
        email: `deleted-user-${uid}@example.com`,
        phone: "***-****-****",
        status: "disabled",
        role: null,
        organizationId: null,
        photoURL: "",
        deletedAt: FieldValue.serverTimestamp(),
    };
}

/** 실행 결과 — 테스트와 로그가 같은 숫자를 본다. */
export interface AnonymizeRunResult {
    /** users 문서 전체 수 */
    scanned: number;
    /** 아직 익명화되지 않아 Auth 를 조회한 문서 수 */
    checked: number;
    /** Auth 계정이 없는 문서 수(익명화 대상) */
    orphaned: number;
    anonymized: number;
    failed: number;
    /** 안전장치에 걸려 쓰기를 하지 않았으면 true */
    aborted: boolean;
}

export async function runAnonymizeDeletedAuthUsers(): Promise<AnonymizeRunResult> {
    const result: AnonymizeRunResult = {
        scanned: 0, checked: 0, orphaned: 0, anonymized: 0, failed: 0, aborted: false,
    };
    try {
        const db = getFirestore();
        // deletedAt 만 읽는다 — 판정에 필요한 것은 문서 ID 와 익명화 여부뿐이다.
        const snap = await db.collection("users").select("deletedAt").get();
        result.scanned = snap.size;

        const pending = snap.docs.filter((d) => !d.get("deletedAt")).map((d) => d.id);
        result.checked = pending.length;

        const orphaned: string[] = [];
        const auth = getAuth();
        for (let i = 0; i < pending.length; i += AUTH_LOOKUP_BATCH) {
            const batch = pending.slice(i, i + AUTH_LOOKUP_BATCH);
            const { notFound } = await auth.getUsers(batch.map((uid) => ({ uid })));
            for (const id of notFound) {
                if ("uid" in id && typeof id.uid === "string") orphaned.push(id.uid);
            }
        }
        result.orphaned = orphaned.length;

        if (orphaned.length === 0) {
            log("INFO", TASK, `대상 없음: users ${result.scanned}건 중 미익명화 ${result.checked}건 모두 Auth 계정 있음`);
            return result;
        }

        if (orphaned.length > MAX_ANONYMIZE_PER_RUN) {
            result.aborted = true;
            log("ERROR", TASK, `Auth 계정 없는 users 문서가 ${orphaned.length}건 — 상한 ${MAX_ANONYMIZE_PER_RUN}건 초과로 익명화하지 않았다`, {
                sample: orphaned.slice(0, 5),
            });
            await sendDiscordAlert({
                title: "🛑 탈퇴 사용자 익명화 보류 — 대상이 비정상적으로 많음",
                description:
                    `Auth 계정이 없는 users 문서가 **${orphaned.length}건** 입니다(1회 상한 ${MAX_ANONYMIZE_PER_RUN}건).\n` +
                    "익명화는 되돌릴 수 없어 아무것도 쓰지 않았습니다. 문서 ID 가 Auth uid 가 아닌 문서가 " +
                    "있는지, Auth 대량 삭제가 실제로 있었는지 확인한 뒤 처리하세요.",
                color: 16225300, // amber — 함수 장애가 아니라 사람 확인이 필요한 상태
            });
            return result;
        }

        // 한 건이 실패해도 나머지는 처리한다 — 남은 문서는 다음 실행이 다시 잡는다.
        const outcomes = await Promise.allSettled(
            orphaned.map((uid) => db.collection("users").doc(uid).update(anonymizedFields(uid))),
        );
        outcomes.forEach((o, i) => {
            if (o.status === "fulfilled") {
                result.anonymized++;
                log("INFO", TASK, "유저 익명화 처리 완료", { uid: orphaned[i] });
            } else {
                result.failed++;
                log("ERROR", TASK, "유저 익명화 실패", { uid: orphaned[i], error: String(o.reason) });
            }
        });

        log(
            result.failed > 0 ? "ERROR" : "INFO",
            TASK,
            `익명화 완료: users ${result.scanned}건 / 대상 ${result.orphaned}건 (성공 ${result.anonymized}, 실패 ${result.failed})`,
        );
        return result;
    } catch (err: unknown) {
        // 스케줄 작업은 throw 하지 않는다. 다음 실행이 같은 대상을 다시 잡는다.
        log("ERROR", TASK, "익명화 대조 실패", { error: (err as Error).message });
        result.failed++;
        return result;
    }
}
