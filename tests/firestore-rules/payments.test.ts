import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, ORG_A, ORG_B, SUPER, anon, authed, createTestEnv } from './setup';

/**
 * 결제 원장(orders · payments)의 기관 격리.
 *
 * 원장의 주인은 결제한 **사람이 아니라 기관**이다. 예전 규칙은 `uid == resource.data.uid` 로 열려 있어
 *  - 결제한 관리자가 퇴사·이직한 뒤에도(다른 기관 소속이 돼도) 옛 기관 결제 내역을 볼 수 있었고
 *  - 정작 그 기관의 후임 관리자는 전임자가 결제한 내역을 볼 수 없었다.
 * 또 payments 는 superAdmin 클라이언트 쓰기가 열려 있어 금액·상태를 화면 밖에서 고칠 수 있었다.
 */

let env: RulesTestEnvironment;
type Actor = { uid: string; claims: Record<string, unknown> };
const db = (actor: Actor) => authed(env, actor.uid, actor.claims as never).firestore();

/** 전임 관리자 — A 기관에서 결제한 뒤 B 기관으로 옮겼다 */
const FORMER_PAYER = { uid: 'payer-1', claims: { role: 'admin' as const, orgId: ORG_B } };
/** A 기관의 후임 관리자 — 결제한 사람은 아니다 */
const SUCCESSOR = ADMIN_A;

beforeAll(async () => { env = await createTestEnv(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fs = ctx.firestore();
    await setDoc(doc(fs, 'orders/order-A'), { orgId: ORG_A, uid: FORMER_PAYER.uid, amount: 5000, status: 'PAID' });
    await setDoc(doc(fs, 'payments/order-A'), { orgId: ORG_A, uid: FORMER_PAYER.uid, totalAmount: 5000, status: 'DONE', createdAt: new Date() });
    await setDoc(doc(fs, 'payments/order-B'), { orgId: ORG_B, uid: ADMIN_B.uid, totalAmount: 7000, status: 'DONE', createdAt: new Date() });
  });
});
afterAll(async () => { await env.cleanup(); });

describe.each(['orders', 'payments'])('%s — 읽기', (col) => {
  it('그 기관의 현재 관리자(후임)는 읽는다', async () => {
    await assertSucceeds(getDoc(doc(db(SUCCESSOR), `${col}/order-A`)));
  });

  it('결제한 본인이라도 다른 기관으로 옮겼으면 읽지 못한다', async () => {
    await assertFails(getDoc(doc(db(FORMER_PAYER), `${col}/order-A`)));
  });

  it('다른 기관 관리자는 읽지 못한다', async () => {
    await assertFails(getDoc(doc(db(ADMIN_B), `${col}/order-A`)));
  });

  it('같은 기관 직원(employee)은 읽지 못한다 — 결제는 관리자 업무', async () => {
    await assertFails(getDoc(doc(db(EMP_A), `${col}/order-A`)));
  });

  it('superAdmin 은 읽는다', async () => {
    await assertSucceeds(getDoc(doc(db(SUPER), `${col}/order-A`)));
  });

  it('비로그인은 읽지 못한다', async () => {
    await assertFails(getDoc(doc(anon(env).firestore(), `${col}/order-A`)));
  });
});

describe('payments — 결제 내역 화면의 목록 조회', () => {
  it('자기 기관 orgId 로 거른 목록은 읽는다 (PaymentHistoryPage)', async () => {
    const q = query(collection(db(SUCCESSOR), 'payments'), where('orgId', '==', ORG_A), orderBy('createdAt', 'desc'));
    await assertSucceeds(getDocs(q));
  });

  it('다른 기관 orgId 로는 목록을 읽지 못한다', async () => {
    const q = query(collection(db(SUCCESSOR), 'payments'), where('orgId', '==', ORG_B));
    await assertFails(getDocs(q));
  });

  it('예전 방식(uid 로 거른 목록)은 더는 통하지 않는다', async () => {
    const q = query(collection(db(FORMER_PAYER), 'payments'), where('uid', '==', FORMER_PAYER.uid));
    await assertFails(getDocs(q));
  });
});

describe.each(['orders', 'payments'])('%s — 쓰기는 서버 전용', (col) => {
  it('superAdmin 도 클라이언트에서 만들거나 고치거나 지울 수 없다', async () => {
    await assertFails(setDoc(doc(db(SUPER), `${col}/new`), { orgId: ORG_A, uid: SUPER.uid, totalAmount: 1 }));
    await assertFails(updateDoc(doc(db(SUPER), `${col}/order-A`), { status: 'CANCELED' }));
    await assertFails(deleteDoc(doc(db(SUPER), `${col}/order-A`)));
  });

  it('기관 관리자도 쓸 수 없다', async () => {
    await assertFails(updateDoc(doc(db(ADMIN_A), `${col}/order-A`), { totalAmount: 0 }));
  });
});
