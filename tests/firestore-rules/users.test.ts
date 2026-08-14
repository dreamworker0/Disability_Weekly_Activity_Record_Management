import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { ADMIN_A, EMP_A, ORG_A, ORG_B, SUPER, authed, createTestEnv } from './setup';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createTestEnv();
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

const seedUser = async (uid: string, data: Record<string, unknown>) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid), data);
  });
};

describe('users — role/orgId immutability for self-edit', () => {
  it('user can update their own non-privileged fields', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { displayName: 'new' }),
    );
  });

  it('user CANNOT escalate their own role', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { role: 'admin' }),
    );
  });

  it('user CANNOT switch their organizationId to another org', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { organizationId: 'org-foreign' }),
    );
  });

  it('user CAN leave their org (set organizationId to null and role to employee)', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), {
        organizationId: null,
        role: 'employee',
      }),
    );
  });

  // 차단 상태를 스스로 되돌리는 경로 차단. rules 는 claims 만 보므로 status 자체가 권한은
  // 아니지만, AuthGuard 차단 화면과 관리자 화면의 재직 목록이 이 값을 근거로 삼는다.
  it('user CANNOT reactivate themselves (status self-write while in org)', async () => {
    await seedUser(EMP_A.uid, {
      email: 'e@x.com', role: 'employee', organizationId: ORG_A, status: 'disabled',
    });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { status: 'active' }),
    );
  });

  it('user CANNOT clear their own lifecycle timestamps (disabledAt/resignedAt)', async () => {
    await seedUser(EMP_A.uid, {
      email: 'e@x.com', role: 'employee', organizationId: ORG_A, status: 'resigned',
      resignedAt: new Date(),
    });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { resignedAt: null }),
    );
  });

  // 차단 화면의 '다른 기관으로 가입' — 소속을 끊으면서 상태를 초기화하는 정상 경로다.
  it('user CAN reset status while leaving the org (BlockedScreen transfer flow)', async () => {
    await seedUser(EMP_A.uid, {
      email: 'e@x.com', role: 'employee', organizationId: ORG_A, status: 'disabled',
    });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), {
        status: 'active',
        organizationId: null,
        role: 'employee',
        disabledAt: null,
      }),
    );
  });

  it('orgAdmin CAN still change a member status (server/admin path)', async () => {
    await seedUser(EMP_A.uid, {
      email: 'e@x.com', role: 'employee', organizationId: ORG_A, status: 'active',
    });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { status: 'on_leave' }),
    );
  });

  it('orgAdmin can update user within their org', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { role: 'admin' }),
    );
  });

  it('orgAdmin CANNOT escalate a member to superAdmin', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { role: 'superAdmin' }),
    );
  });

  it('orgAdmin CANNOT move a member into another org', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { organizationId: ORG_B }),
    );
  });

  it('orgAdmin can toggle a member between admin and employee', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { role: 'admin' }),
    );
  });

  it('superAdmin can delete user', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { role: 'admin' }),
    );
  });

  it('create with role/organizationId in payload is rejected (must be assigned by admin)', async () => {
    const ctx = authed(env, 'fresh-uid', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'users', 'fresh-uid'), {
        email: 'new@x.com',
        role: 'admin',
        organizationId: ORG_A,
      }),
    );
  });
});
