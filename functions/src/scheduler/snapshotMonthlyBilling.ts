/**
 * snapshotMonthlyBilling — 매월 1일 기관별 청구 인원 스냅샷
 *
 * 과금 기준이 "청구월 1일 재적 인원"이므로, 그 1일에 인원을 세어 고정한다.
 * `createOrder` 는 이 스냅샷을 읽기만 하므로 관리자가 언제 결제하든 청구액이 같다.
 *
 * 유료 전환(2027-01) 전에도 스냅샷은 남긴다 — 결제는 막혀 있지만, 화면의 예상 이용료
 * 근거가 되고 무엇보다 실제 과금이 시작되기 전에 이 경로가 운영에서 검증된다.
 *
 * 멱등: 문서 ID 가 `{orgId}_{billingMonth}` 로 고정이고 판정 기준일도 그 달 1일로 고정이라,
 * 재실행하면 같은 값으로 덮어쓸 뿐이다. 그래서 retryCount 0 으로 두고, 실행이 통째로
 * 실패한 경우는 createOrder 의 `getOrCreateBillingSnapshot` 안전망이 대신 계산한다.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore } from "firebase-admin/firestore";
import { log } from "../utils/helpers";
import { computeBillingSnapshot, writeBillingSnapshot } from "../utils/billingSnapshot";
import { toKstYearMonth } from "../utils/payment";

/** 동시에 처리할 기관 수 — Firestore 동시 읽기를 적당히 제한한다. */
const ORG_CONCURRENCY = 10;

export const snapshotMonthlyBilling = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적지 말 것.
        schedule: "0 1 1 * *", // 매월 1일 01:00 KST
        timeZone: "Asia/Seoul",
        retryCount: 0,
        timeoutSeconds: 300,
        memory: "512MiB",
    },
    async function () {
        const db = getFirestore();
        const billingMonth = toKstYearMonth(Date.now());

        try {
            const orgsSnap = await db
                .collection("organizations")
                .where("status", "==", "approved")
                .get();

            if (orgsSnap.empty) {
                log("INFO", "snapshotMonthlyBilling", `대상 기관 없음 (${billingMonth})`);
                return;
            }

            const orgIds = orgsSnap.docs.map((doc) => doc.id);
            let totalBeneficiaries = 0;
            let failed = 0;

            for (let i = 0; i < orgIds.length; i += ORG_CONCURRENCY) {
                const chunk = orgIds.slice(i, i + ORG_CONCURRENCY);
                const results = await Promise.allSettled(
                    chunk.map(async (orgId) => {
                        const snapshot = await computeBillingSnapshot(orgId, billingMonth);
                        await writeBillingSnapshot(snapshot);
                        return snapshot.beneficiaryCount;
                    })
                );

                for (const [index, result] of results.entries()) {
                    if (result.status === "fulfilled") {
                        totalBeneficiaries += result.value;
                    } else {
                        // 한 기관이 실패해도 나머지는 계속 — 실패분은 결제 시 안전망이 계산한다.
                        failed += 1;
                        log("ERROR", "snapshotMonthlyBilling", "기관 스냅샷 실패", {
                            orgId: chunk[index],
                            billingMonth,
                            error: result.reason instanceof Error ? result.reason.message : String(result.reason), // Error 가 아닌 거부 사유도 남긴다
                        });
                    }
                }
            }

            log(
                "INFO",
                "snapshotMonthlyBilling",
                `${billingMonth} 스냅샷 완료: 기관 ${orgIds.length - failed}/${orgIds.length}, 청구 인원 ${totalBeneficiaries}명`
            );
        } catch (error) {
            log("ERROR", "snapshotMonthlyBilling", "스냅샷 작업 실패", {
                billingMonth,
                error: (error as Error).message,
            });
        }
    }
);
