import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteDoc, getDoc } from 'firebase/firestore';
import { ADMIN_A, EMP_A, ORG_A, ORG_B, authed, createTestEnv } from './setup';

let env: RulesTestEnvironment;

const OTHER_EMP = { uid: 'other-emp', claims: { role: 'employee' as const, orgId: ORG_A } };

const seedOrg = async (orgId: string, perms: Record<string, 'read' | 'write'> = {}) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'organizations', orgId), {
      name: `org ${orgId}`,
      employeeMenuPermissions: perms,
    });
  });
};

const seedRecord = async (
  id: string,
  orgId: string,
  createdBy: string,
) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'activityRecords', id), {
      orgId,
      createdBy,
      content: 'seed',
      date: '2026-05-21',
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

describe('activityRecords — ownership-based update', () => {
  it('any org member can create record in own org', async () => {
    await seedOrg(ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), {
        orgId: ORG_A,
        createdBy: EMP_A.uid,
        content: 'first',
      }),
    );
  });

  it('employee CANNOT create record in foreign org', async () => {
    await seedOrg(ORG_B);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'activityRecords', 'rec-x'), {
        orgId: ORG_B,
        createdBy: EMP_A.uid,
      }),
    );
  });

  it('employee CANNOT create record with a forged createdBy (another user)', async () => {
    await seedOrg(ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'activityRecords', 'rec-forge'), {
        orgId: ORG_A,
        createdBy: OTHER_EMP.uid, // 타인 명의로 작성권/자가수정 창 위조 시도
        content: 'forged',
      }),
    );
  });

  it('record owner can update own record without explicit permission', async () => {
    await seedOrg(ORG_A);
    await seedRecord('rec-1', ORG_A, EMP_A.uid);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { content: 'edited' }),
    );
  });

  it('OTHER employee in same org cannot update someone else record without permission', async () => {
    await seedOrg(ORG_A, { activityRecords: 'read' });
    await seedRecord('rec-1', ORG_A, EMP_A.uid);
    const ctx = authed(env, OTHER_EMP.uid, OTHER_EMP.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { content: 'tamper' }),
    );
  });

  it('OTHER employee with write permission CAN update other record', async () => {
    await seedOrg(ORG_A, { activityRecords: 'write' });
    await seedRecord('rec-1', ORG_A, EMP_A.uid);
    const ctx = authed(env, OTHER_EMP.uid, OTHER_EMP.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { content: 'edit' }),
    );
  });

  it('admin can always update any record in own org', async () => {
    await seedOrg(ORG_A);
    await seedRecord('rec-1', ORG_A, EMP_A.uid);
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { content: 'admin-edit' }),
    );
  });

  it('only users with delete permission can delete records (not record owner alone)', async () => {
    await seedOrg(ORG_A, { activityRecords: 'read' });
    await seedRecord('rec-1', ORG_A, EMP_A.uid);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(deleteDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1')));
  });
});
