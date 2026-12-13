import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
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
  extra: Record<string, unknown> = {},
) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'activityRecords', id), {
      orgId,
      createdBy,
      createdAt: new Date(),
      content: 'seed',
      date: '2026-05-21',
      ...extra,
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
        createdAt: serverTimestamp(),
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

// 직원(메뉴 쓰기 권한 없음)이 관리자 검토를 건너뛰고 확정 실적을 만들거나, 14일 수정 창을
// 위조하지 못하는지. 월별활동기록지는 status === 'completed' 만 실적으로 센다.
describe('activityRecords — 작성자 경로의 상태값·작성시각 제한', () => {
  const create = (actor: typeof EMP_A | typeof ADMIN_A, data: Record<string, unknown>) =>
    setDoc(doc(authed(env, actor.uid, actor.claims).firestore(), 'activityRecords', 'rec-new'), {
      orgId: ORG_A,
      createdBy: actor.uid,
      createdAt: serverTimestamp(),
      content: 'new',
      ...data,
    });

  it.each(['pending_review', 'absent'])('직원은 status=%s 로 만들 수 있다', async (status) => {
    await seedOrg(ORG_A);
    await assertSucceeds(create(EMP_A, { status }));
  });

  it('직원은 status 없이 만들 수 있다 (ActivityRecordTab 경로)', async () => {
    await seedOrg(ORG_A);
    await assertSucceeds(create(EMP_A, {}));
  });

  it('직원이 completed 로 바로 만들 수 없다 (관리자 검토 우회)', async () => {
    await seedOrg(ORG_A);
    await assertFails(create(EMP_A, { status: 'completed' }));
  });

  it('직원이 hidden 으로 만들 수 없다', async () => {
    await seedOrg(ORG_A);
    await assertFails(create(EMP_A, { status: 'hidden' }));
  });

  it('직원이 createdAt 을 미래 시각으로 넣을 수 없다 (수정 창 영구화)', async () => {
    await seedOrg(ORG_A);
    await assertFails(create(EMP_A, { status: 'pending_review', createdAt: new Date('2099-01-01') }));
  });

  it('직원이 createdAt 을 빼고 만들 수 없다', async () => {
    await seedOrg(ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'activityRecords', 'rec-new'), {
        orgId: ORG_A,
        createdBy: EMP_A.uid,
        status: 'pending_review',
      }),
    );
  });

  it('관리자는 completed 로 만들 수 있다', async () => {
    await seedOrg(ORG_A);
    await assertSucceeds(create(ADMIN_A, { status: 'completed' }));
  });

  it('activityRecords 쓰기를 위임받은 직원은 completed 로 만들 수 있다', async () => {
    await seedOrg(ORG_A, { activityRecords: 'write' });
    await assertSucceeds(create(EMP_A, { status: 'completed' }));
  });

  it('작성자가 자기 기록을 completed 로 올릴 수 없다', async () => {
    await seedOrg(ORG_A);
    await seedRecord('rec-1', ORG_A, EMP_A.uid, { status: 'pending_review' });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { status: 'completed' }),
    );
  });

  it('관리자가 확인한(completed) 기록을 작성자가 completed 그대로 고칠 수 없다', async () => {
    await seedOrg(ORG_A);
    await seedRecord('rec-1', ORG_A, EMP_A.uid, { status: 'completed' });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { content: 'tamper' }),
    );
  });

  it('확인된 기록을 작성자가 고치며 pending_review 로 되돌리는 것은 허용 (재검토)', async () => {
    await seedOrg(ORG_A);
    await seedRecord('rec-1', ORG_A, EMP_A.uid, { status: 'completed' });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), {
        content: 'fix',
        status: 'pending_review',
      }),
    );
  });

  it('createdAt 이 없는 기록은 작성자 수정 창이 열리지 않는다 (fail-closed)', async () => {
    await seedOrg(ORG_A);
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'activityRecords', 'rec-legacy'), {
        orgId: ORG_A,
        createdBy: EMP_A.uid,
        content: 'legacy',
      });
    });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-legacy'), { content: 'edit' }),
    );
  });

  it('14일이 지난 기록은 작성자가 고칠 수 없다', async () => {
    await seedOrg(ORG_A);
    await seedRecord('rec-1', ORG_A, EMP_A.uid, {
      createdAt: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000),
    });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { content: 'late' }),
    );
  });

  it('관리자는 확인(confirm) — pending_review → completed 가 가능하다', async () => {
    await seedOrg(ORG_A);
    await seedRecord('rec-1', ORG_A, EMP_A.uid, { status: 'pending_review' });
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'activityRecords', 'rec-1'), { status: 'completed' }),
    );
  });
});

// 보안 점검 12번 — 기관 없는 사용자끼리 null == null 로 '같은 기관'이 되던 길
describe('activityRecords — 기관이 없는 사용자', () => {
  it('기관 없는 사용자는 orgId 가 null 인 기록을 만들 수 없다', async () => {
    const ctx = authed(env, 'no-org-1', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'activityRecords', 'rec-null'), {
        orgId: null,
        createdBy: 'no-org-1',
        createdAt: serverTimestamp(),
        content: 'x',
      }),
    );
  });

  it('기관 없는 사용자는 orgId 가 null 인 남의 기록을 읽을 수 없다', async () => {
    await env.withSecurityRulesDisabled(async (c) => {
      await setDoc(doc(c.firestore(), 'activityRecords', 'rec-null2'), { orgId: null, createdBy: 'no-org-1' });
    });
    const ctx = authed(env, 'no-org-2', {});
    await assertFails(getDoc(doc(ctx.firestore(), 'activityRecords', 'rec-null2')));
  });
});
