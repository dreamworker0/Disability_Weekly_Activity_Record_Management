/**
 * 보안 감사 Low 항목 — 규칙 쪽 하드닝 회귀 방지.
 *
 *  - hourHistories 쓰기가 부모 이용자 문서의 orgId 에 묶이는가 (타 기관 경로에 위조 이력 주입 차단)
 *  - preRegistered(동료 이름·이메일) 읽기가 admin 한정인가
 *  - favorites update 로 소유자(userId)를 바꿀 수 없는가
 *  - orgApplications 이메일 대조 읽기가 인증된 이메일에서만 되는가
 */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, getDocs, collection, setDoc, updateDoc } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, ORG_A, ORG_B, authed, createTestEnv } from './setup';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createTestEnv();
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const orgId of [ORG_A, ORG_B]) {
      await setDoc(doc(ctx.firestore(), 'organizations', orgId), { name: orgId, status: 'approved' });
    }
    await setDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-b'), { orgId: ORG_B, name: 'B 이용자' });
    await setDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-a'), { orgId: ORG_A, name: 'A 이용자' });
  });
});

const seed = (path: string, data: Record<string, unknown>) =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), path), data);
  });

describe('hourHistories — 부모 이용자 orgId 에 묶임', () => {
  const history = { appliedYearMonth: '2026-10', allottedHours: 100 };

  it('자기 기관 이용자 아래에는 이력을 만들 수 있다', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'beneficiaries/ben-a/hourHistories/2026-10'), { ...history, orgId: ORG_A }),
    );
  });

  it('타 기관 이용자 경로 아래에 자기 orgId 로 이력을 만들 수 없다', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'beneficiaries/ben-b/hourHistories/2026-10'), { ...history, orgId: ORG_A }),
    );
  });

  it('부모가 없는 경로에는 만들 수 없다', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'beneficiaries/no-such/hourHistories/2026-10'), { ...history, orgId: ORG_A }),
    );
  });

  it('이미 주입된 위조 이력(문서 orgId≠부모 orgId)은 주입한 쪽도 고치거나 지울 수 없다', async () => {
    await seed('beneficiaries/ben-b/hourHistories/2026-09', { ...history, orgId: ORG_A });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    const ref = doc(ctx.firestore(), 'beneficiaries/ben-b/hourHistories/2026-09');
    await assertFails(updateDoc(ref, { allottedHours: 1 }));
    await assertFails(deleteDoc(ref));
  });

  it('정상 이력은 같은 기관 admin 이 고치고 지울 수 있다', async () => {
    await seed('beneficiaries/ben-b/hourHistories/2026-09', { ...history, orgId: ORG_B });
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    const ref = doc(ctx.firestore(), 'beneficiaries/ben-b/hourHistories/2026-09');
    await assertSucceeds(updateDoc(ref, { allottedHours: 120 }));
    await assertSucceeds(deleteDoc(ref));
  });

  it('부모가 이미 지워진 고아 이력은 지울 수 있다', async () => {
    await seed('beneficiaries/gone/hourHistories/2026-09', { ...history, orgId: ORG_A });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(deleteDoc(doc(ctx.firestore(), 'beneficiaries/gone/hourHistories/2026-09')));
  });
});

describe('preRegistered — admin 만 읽는다', () => {
  beforeEach(async () => {
    await seed(`organizations/${ORG_A}/preRegistered/p1`, { name: '김사전', email: 'pre@example.com' });
  });

  it('같은 기관 admin 은 읽을 수 있다', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(getDocs(collection(ctx.firestore(), `organizations/${ORG_A}/preRegistered`)));
  });

  it('같은 기관 employee 는 읽을 수 없다 (동료 이름·이메일)', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(getDocs(collection(ctx.firestore(), `organizations/${ORG_A}/preRegistered`)));
    await assertFails(getDoc(doc(ctx.firestore(), `organizations/${ORG_A}/preRegistered/p1`)));
  });
});

describe('favorites — 소유자 변경 금지', () => {
  beforeEach(async () => {
    await seed('favorites/f1', { userId: EMP_A.uid, target: 'x' });
  });

  // 보안 점검 9번 — 쓰는 화면이 없어 생성·수정을 닫았다(크기 검사 없이 무한정 쌓이던 길)
  it('본인 즐겨찾기도 고칠 수 없다', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(updateDoc(doc(ctx.firestore(), 'favorites/f1'), { target: 'y' }));
  });

  it('새 즐겨찾기를 만들 수 없다', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(setDoc(doc(ctx.firestore(), 'favorites/f2'), { userId: EMP_A.uid, target: 'x'.repeat(10) }));
  });

  it('남아 있는 본인 즐겨찾기는 지울 수 있다', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(deleteDoc(doc(ctx.firestore(), 'favorites/f1')));
  });

  it('userId 를 남으로 바꿀 수 없다', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(updateDoc(doc(ctx.firestore(), 'favorites/f1'), { userId: 'someone-else' }));
  });
});

describe('orgApplications — 인증된 이메일만 대조', () => {
  beforeEach(async () => {
    await seed('orgApplications/a1', { applicantEmail: 'owner@example.com', applicantPhone: '010-0000-0000' });
  });

  it('인증된 같은 이메일은 읽을 수 있다', async () => {
    const ctx = env.authenticatedContext('u1', { email: 'owner@example.com', email_verified: true });
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'orgApplications/a1')));
  });

  it('미인증 이메일은 같아도 읽을 수 없다', async () => {
    const ctx = env.authenticatedContext('u2', { email: 'owner@example.com', email_verified: false });
    await assertFails(getDoc(doc(ctx.firestore(), 'orgApplications/a1')));
  });
});
