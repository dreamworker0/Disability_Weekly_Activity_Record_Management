/**
 * syncTerminatedBeneficiaries — 예정 종결일이 지난 이용자의 이용 상태를 매일 자정에 내린다.
 *
 * 종결일자를 미래로 미리 걸어둘 수 있게 되면서(예정 종결), "종결일은 지났는데 문서의 isActive 는
 * 아직 true" 인 구간이 생긴다. `isActive` 는 저장 시점에만 계산되는 **저장된 필드**라 아무도 그
 * 이용자를 다시 저장하지 않으면 영원히 이용 중으로 남기 때문이다. 화면 곳곳(56군데)이 `isActive`
 * 를 그대로 읽으므로, 읽는 쪽을 전부 고치는 대신 하루 한 번 저장값을 사실에 맞춘다.
 *
 * 판정은 프런트의 `isTerminatedAsOf` 와 같다 — **종결일 당일까지는 이용 중**, 그 다음 날부터 종결.
 * 그래서 기준일(오늘, KST)과 같거나 이전인 종결일자만 대상으로 잡는다.
 *
 * 멱등: 이미 isActive=false 인 문서는 쿼리에서 빠지므로 재실행해도 같은 결과다. 그래서 retryCount 0
 * 으로 두고, 하루 걸러도 다음 날 실행이 밀린 분까지 함께 정리한다.
 *
 * 조직을 가리지 않는 전역 쿼리다 — 종결 판정은 기관별 설정과 무관하고, 기관마다 쿼리를 나누면
 * 기관 수만큼 읽기가 늘기 때문이다.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { log } from "../utils/helpers";
import { toKstDateKey } from "../utils/payment";

/** Firestore 배치 쓰기 상한(500)보다 넉넉히 낮게 — 커밋 실패 시 재시도 부담을 줄인다. */
const BATCH_SIZE = 400;

export const syncTerminatedBeneficiaries = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적지 말 것.
        schedule: "5 0 * * *", // 매일 00:05 KST
        timeZone: "Asia/Seoul",
        retryCount: 0,
        timeoutSeconds: 300,
    },
    async function() {
        const db = getFirestore();
        const today = toKstDateKey();

        try {
            // 두 부등호가 모두 terminationDate 한 필드에 걸리므로 Firestore 제약에 걸리지 않는다.
            // '' 초과 조건이 핵심 — 종결일자가 빈 문자열인 기존 문서 수백 건이 문자열 비교상
            // ('' <= today) 참이 되어 통째로 비활성화되는 사고를 막는다.
            const snap = await db
                .collection("beneficiaries")
                .where("isActive", "==", true)
                .where("terminationDate", ">", "")
                .where("terminationDate", "<=", today)
                .get();

            if (snap.empty) {
                log("INFO", "syncTerminatedBeneficiaries", `전환 대상 없음 (기준일 ${today})`);
                return;
            }

            const docs = snap.docs;
            for (let i = 0; i < docs.length; i += BATCH_SIZE) {
                const batch = db.batch();
                docs.slice(i, i + BATCH_SIZE).forEach((d) => {
                    batch.update(d.ref, {
                        isActive: false,
                        updatedAt: FieldValue.serverTimestamp(),
                    });
                });
                await batch.commit();
            }

            log(
                "INFO",
                "syncTerminatedBeneficiaries",
                `${docs.length}명 종결 전환 (기준일 ${today})`
            );
        } catch (error) {
            // 던지지 않는다 — retryCount 0 이라 재시도가 없고, 다음 날 실행이 밀린 분까지 정리한다.
            log("ERROR", "syncTerminatedBeneficiaries", `전환 실패 (기준일 ${today})`, {
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
);
