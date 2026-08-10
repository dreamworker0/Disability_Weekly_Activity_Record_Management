/**
 * billingSnapshot — 청구월 재적 인원 스냅샷 계산·저장
 *
 * 과금 기준은 "청구월 1일 재적 인원"이다(`utils/payment.ts` 주석 참고).
 * 매월 1일 스케줄러(`scheduler/snapshotMonthlyBilling.ts`)가 기관별로 한 건씩 기록하고,
 * `createOrder` 는 결제 시점에 다시 세지 않고 이 문서를 읽는다. 덕분에 관리자가
 * 1일에 결제하든 말일에 결제하든 그 달 청구액이 같다.
 *
 * 판정이 `basisDate`(그 달 1일)라는 **고정된 과거 시점** 기준이라 언제 실행해도 결과가
 * 같다 — 스케줄러가 실패해 나중에 다시 돌려도, createOrder 가 대신 계산해도 동일하다.
 * (그 사이 등록일자·종결일자를 정정하면 결과가 바뀌는데, 이는 정정 반영이므로 의도된 동작이다.)
 */
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { log } from "./helpers";
import {
    UNIT_PRICE_PER_BENEFICIARY,
    billingBasisDate,
    billingSnapshotId,
    countEnrolledOn,
    type BillingEnrollmentFields,
    type BillingSnapshotDoc,
} from "./payment";

export const BILLING_SNAPSHOTS_COLLECTION = "billingSnapshots";

/**
 * 기관의 청구월 재적 인원을 세어 스냅샷 값을 만든다(저장하지 않음).
 *
 * 재적 판정(등록일·종결일 양끝 포함)은 Firestore 쿼리로 표현할 수 없어 `count()` 집계를
 * 쓸 수 없다. 대신 `select()` 프로젝션으로 판정에 필요한 4개 필드만 받아 전송량을 줄인다.
 * (읽기 건수는 당사자 수만큼이지만 월 1회·기관당 수십 건 규모라 무시할 수준이다.)
 */
export async function computeBillingSnapshot(
    orgId: string,
    billingMonth: string
): Promise<BillingSnapshotDoc> {
    const db = getFirestore();
    const basisDate = billingBasisDate(billingMonth);

    const snap = await db
        .collection("beneficiaries")
        .where("orgId", "==", orgId)
        .select("registrationDate", "terminationDate", "isActive", "createdAt")
        .get();

    const beneficiaries = snap.docs.map((doc) => doc.data() as BillingEnrollmentFields);
    const beneficiaryCount = countEnrolledOn(beneficiaries, basisDate);

    return {
        orgId,
        billingMonth,
        basisDate,
        beneficiaryCount,
        unitPrice: UNIT_PRICE_PER_BENEFICIARY,
        amount: beneficiaryCount * UNIT_PRICE_PER_BENEFICIARY,
    };
}

/** 스냅샷을 저장한다. 문서 ID 가 기관·청구월로 고정돼 재실행은 덮어쓰기만 된다(멱등). */
export async function writeBillingSnapshot(snapshot: BillingSnapshotDoc): Promise<void> {
    await getFirestore()
        .collection(BILLING_SNAPSHOTS_COLLECTION)
        .doc(billingSnapshotId(snapshot.orgId, snapshot.billingMonth))
        .set({ ...snapshot, updatedAt: FieldValue.serverTimestamp() });
}

/**
 * 청구월 스냅샷을 읽고, 없으면 계산해 저장한 뒤 돌려준다.
 *
 * 스케줄러가 실패했거나 기관이 스냅샷 생성 이후에 승인된 경우에도 결제가 막히지 않게 하는
 * 안전망이다. 기준일이 고정 과거 시점이라 스케줄러가 만들었을 값과 같은 결과가 나온다.
 */
export async function getOrCreateBillingSnapshot(
    orgId: string,
    billingMonth: string
): Promise<BillingSnapshotDoc> {
    const ref = getFirestore()
        .collection(BILLING_SNAPSHOTS_COLLECTION)
        .doc(billingSnapshotId(orgId, billingMonth));

    const existing = await ref.get();
    if (existing.exists) {
        return existing.data() as BillingSnapshotDoc;
    }

    log("INFO", "billingSnapshot", `스냅샷 없음 — 즉석 계산: ${orgId} ${billingMonth}`, { orgId });
    const computed = await computeBillingSnapshot(orgId, billingMonth);
    await writeBillingSnapshot(computed);
    return computed;
}
