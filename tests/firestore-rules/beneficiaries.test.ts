import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import {
  ADMIN_A,
  ADMIN_B,
  EMP_A,
  ORG_A,
  ORG_B,
  SUPER,
  authed,
  createTestEnv,
} from './setup';

let env: RulesTestEnvironment;

const seedBeneficiary = async (orgId: string, id: string) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'beneficiaries', id), {
      orgId,
      name: 'seed',
      createdAt: new Date(),
    });
    // organizations doc with employeeMenuPermissions (canWriteMenu 의존)
    await setDoc(doc(ctx.firestore(), 'organizations', orgId), {
      name: `org ${orgId}`,
      status: 'active',
      employeeMenuPermissions: {
        beneficiaries: 'write',
      },
    });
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

describe('beneficiaries — cross-org isolation', () => {
  it('admin of org A can read own org beneficiary', async () => {
    await seedBeneficiary(ORG_A, 'ben-1');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1')));
  });

  it('admin of org B cannot read org A beneficiary', async () => {
    await seedBeneficiary(ORG_A, 'ben-1');
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1')));
  });

  it('superAdmin can read any org beneficiary', async () => {
    await seedBeneficiary(ORG_A, 'ben-1');
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1')));
  });

  it('anonymous user cannot read beneficiaries', async () => {
    await seedBeneficiary(ORG_A, 'ben-1');
    const ctx = env.unauthenticatedContext();
    await assertFails(getDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1')));
  });
});

describe('beneficiaries — write authorization', () => {
  it('admin can create beneficiary in own org', async () => {
    await seedBeneficiary(ORG_A, 'preexisting');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'beneficiaries', 'new-ben'), {
        orgId: ORG_A,
        name: 'new',
      }),
    );
  });

  it('admin cannot create beneficiary in foreign org', async () => {
    await seedBeneficiary(ORG_B, 'preexisting');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'beneficiaries', 'cross-ben'), {
        orgId: ORG_B,
        name: 'attack',
      }),
    );
  });

  it('employee with write permission can update beneficiary', async () => {
    await seedBeneficiary(ORG_A, 'ben-1');
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1'), { name: 'changed' }),
    );
  });

  it('employee without permission cannot update beneficiary', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1'), {
        orgId: ORG_A,
        name: 'seed',
      });
      await setDoc(doc(ctx.firestore(), 'organizations', ORG_A), {
        name: 'org A',
        employeeMenuPermissions: { beneficiaries: 'read' },
      });
    });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1'), { name: 'changed' }),
    );
  });

  it('admin cannot delete beneficiary of foreign org', async () => {
    await seedBeneficiary(ORG_A, 'ben-1');
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(deleteDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1')));
  });
});
