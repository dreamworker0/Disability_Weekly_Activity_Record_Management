import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  ADMIN_A,
  ADMIN_B,
  EMP_A,
  ORG_A,
  SUPER,
  authed,
  createTestEnv,
} from './setup';

let env: RulesTestEnvironment;

/** 청구 근거 문서 — 스케줄러(Admin SDK)가 쓰는 모양 그대로. */
const SNAPSHOT = {
  orgId: ORG_A,
  billingMonth: '2027-01',
  basisDate: '2027-01-01',
  beneficiaryCount: 3,
  unitPrice: 5000,
  amount: 15000,
};

const seedSnapshot = async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`), SNAPSHOT);
  });
};

beforeAll(async () => {
  env = await createTestEnv();
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

describe('billingSnapshots — 읽기 권한', () => {
  it('기관 관리자는 자기 기관의 청구 근거를 읽을 수 있다', async () => {
    await seedSnapshot();
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`)));
  });

  it('superAdmin 은 읽을 수 있다', async () => {
    await seedSnapshot();
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`)));
  });

  it('다른 기관 관리자는 읽을 수 없다', async () => {
    await seedSnapshot();
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`)));
  });

  it('같은 기관이어도 활동지원사(employee)는 읽을 수 없다 — 요금은 기관 관리 영역이다', async () => {
    await seedSnapshot();
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`)));
  });
});

describe('billingSnapshots — 쓰기 차단', () => {
  it('기관 관리자도 청구 인원을 직접 쓸 수 없다', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`), SNAPSHOT),
    );
  });

  it('기관 관리자는 이미 있는 청구 인원을 고칠 수 없다 — 금액 조작 방지', async () => {
    await seedSnapshot();
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`), {
        ...SNAPSHOT,
        beneficiaryCount: 1,
        amount: 5000,
      }),
    );
  });

  it('superAdmin 도 쓸 수 없다 — Cloud Functions 전용이다', async () => {
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'billingSnapshots', `${ORG_A}_2027-01`), SNAPSHOT),
    );
  });
});
