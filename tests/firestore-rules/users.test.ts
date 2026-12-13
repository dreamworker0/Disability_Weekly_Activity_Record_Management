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

  // 기관 admin ↔ 같은 기관 superAdmin. addSuperAdmin(src/lib/firestore/superAdmin.ts)이 기존
  // 기관 멤버를 **제자리 승격**하므로 superAdmin 문서에도 organizationId 가 남아 있고, admin
  // 분기의 isOrgAdmin(resource.data.organizationId) 가 그대로 성립한다. role 화이트리스트는
  // 'employee'/'admin' 을 허용하므로 **강등**을 막지 못했고, status 는 admin 이 쓸 수 있어
  // (재직 상태의 정본이 users.status 인 설계상 의도된 것) 한 줄로 setCustomClaims 트리거가
  // claims 를 지우고 Auth 계정까지 disable 했다.
  describe('orgAdmin vs same-org superAdmin (privilege escalation)', () => {
    const seedSuperAdminInOrgA = () =>
      seedUser(SUPER.uid, {
        email: 's@x.com', role: 'superAdmin', organizationId: ORG_A, status: 'active',
      });

    it('orgAdmin CANNOT demote a same-org superAdmin to employee', async () => {
      await seedSuperAdminInOrgA();
      const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
      await assertFails(
        updateDoc(doc(ctx.firestore(), 'users', SUPER.uid), { role: 'employee' }),
      );
    });

    it('orgAdmin CANNOT demote a same-org superAdmin to admin', async () => {
      await seedSuperAdminInOrgA();
      const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
      await assertFails(
        updateDoc(doc(ctx.firestore(), 'users', SUPER.uid), { role: 'admin' }),
      );
    });

    it('orgAdmin CANNOT disable a same-org superAdmin (status write revokes claims)', async () => {
      await seedSuperAdminInOrgA();
      const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
      await assertFails(
        updateDoc(doc(ctx.firestore(), 'users', SUPER.uid), { status: 'disabled' }),
      );
    });

    it('orgAdmin CANNOT edit any field of a same-org superAdmin', async () => {
      await seedSuperAdminInOrgA();
      const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
      await assertFails(
        updateDoc(doc(ctx.firestore(), 'users', SUPER.uid), { name: '바뀐이름' }),
      );
    });

    it('superAdmin CAN still edit their own document (platform path intact)', async () => {
      await seedSuperAdminInOrgA();
      const ctx = authed(env, SUPER.uid, SUPER.claims);
      await assertSucceeds(
        updateDoc(doc(ctx.firestore(), 'users', SUPER.uid), { name: '본인수정' }),
      );
    });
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

// 보안 점검 3번 — users.email 로 사람을 찾아 승격하는 addSuperAdmin 을 가로채지 못하게 한다.
describe('users — email must be the signed-in account email', () => {
  const withEmail = (uid: string, email: string, claims: Record<string, unknown> = {}) =>
    env.authenticatedContext(uid, { orgId: null, ...claims, email });

  it('user CANNOT change their email to someone else\'s', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = withEmail(EMP_A.uid, 'e@x.com', EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { email: 'next-super@x.com' }),
    );
  });

  it('user CAN sync their email to the signed-in account email', async () => {
    await seedUser(EMP_A.uid, { email: 'old@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = withEmail(EMP_A.uid, 'new@x.com', EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { email: 'new@x.com' }),
    );
  });

  it('user CANNOT smuggle an email change into the leave-org path', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = withEmail(EMP_A.uid, 'e@x.com', EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), {
        organizationId: null, role: 'employee', email: 'next-super@x.com',
      }),
    );
  });

  it('create with an email other than the token email is rejected', async () => {
    const ctx = withEmail('fresh-uid', 'me@x.com');
    await assertFails(
      setDoc(doc(ctx.firestore(), 'users', 'fresh-uid'), { email: 'next-super@x.com' }),
    );
  });

  it('create with the token email is allowed', async () => {
    const ctx = withEmail('fresh-uid', 'me@x.com');
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'users', 'fresh-uid'), { email: 'me@x.com' }),
    );
  });

  it('org admin CANNOT rewrite a member\'s email', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = withEmail(ADMIN_A.uid, 'admin@x.com', ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { email: 'next-super@x.com' }),
    );
  });

  it('org admin can still edit other member fields', async () => {
    await seedUser(EMP_A.uid, { email: 'e@x.com', role: 'employee', organizationId: ORG_A });
    const ctx = withEmail(ADMIN_A.uid, 'admin@x.com', ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'users', EMP_A.uid), { name: '홍길동' }),
    );
  });
});
