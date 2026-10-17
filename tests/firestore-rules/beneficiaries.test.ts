import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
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

  // 2026-10-17 결정(29-C): superAdmin 은 기관 업무 데이터를 읽지 않는다. 예전에는 이 테스트가
  // 허용을 고정했다 — superAdmin 화면은 이 데이터를 조회하지 않아 기능 영향이 없다.
  // 테스트 모드(자기 기관)는 superAdminBusinessRead.test.ts 가 따로 고정한다.
  it('superAdmin CANNOT read another org beneficiary (29-C)', async () => {
    await seedBeneficiary(ORG_A, 'ben-1');
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'beneficiaries', 'ben-1')));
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

  /**
   * hourHistories 목록 조회 — 이용자 하드 삭제(deleteBeneficiary)가 이 서브컬렉션을 훑어 지운다.
   *
   * 규칙이 `resource.data.orgId` 만 보면 **list 평가에는 resource 가 없어서**
   * ("Property orgId is undefined on object") 목록 조회가 통째로 거부되고, 그 결과
   * 하드 삭제가 항상 permission-denied 로 실패했다. 목록은 부모 이용자 문서의 orgId 로 판정한다.
   */
  describe('hourHistories 목록 조회', () => {
    const hourHistoriesRef = (ctx: ReturnType<typeof authed>) =>
      collection(ctx.firestore(), 'beneficiaries/ben-1/hourHistories');

    const seedHistory = async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'beneficiaries/ben-1/hourHistories/2026-07'), {
          orgId: ORG_A,
          appliedYearMonth: '2026-07',
          allottedHours: 132,
        });
      });
    };

    it('같은 기관 admin 은 목록을 조회할 수 있다 (비어 있을 때도)', async () => {
      await seedBeneficiary(ORG_A, 'ben-1');
      const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
      await assertSucceeds(getDocs(hourHistoriesRef(ctx)));
    });

    it('같은 기관 admin 은 이력이 있어도 목록을 조회할 수 있다', async () => {
      await seedBeneficiary(ORG_A, 'ben-1');
      await seedHistory();
      const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
      await assertSucceeds(getDocs(hourHistoriesRef(ctx)));
    });

    it('타 기관 admin 은 목록을 조회할 수 없다', async () => {
      await seedBeneficiary(ORG_A, 'ben-1');
      await seedHistory();
      const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
      await assertFails(getDocs(hourHistoriesRef(ctx)));
    });

    // 29-C(2026-10-17): 예전에는 허용으로 고정돼 있었다.
    it('superAdmin 은 타 기관 이력 목록을 조회할 수 없다 (29-C)', async () => {
      await seedBeneficiary(ORG_A, 'ben-1');
      await seedHistory();
      const ctx = authed(env, SUPER.uid, SUPER.claims);
      await assertFails(getDocs(hourHistoriesRef(ctx)));
    });

    it('부모 이용자 문서가 없으면 목록 조회를 막는다 (판정 근거가 없다)', async () => {
      const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
      await assertFails(getDocs(collection(ctx.firestore(), 'beneficiaries/no-such/hourHistories')));
    });
  });
});
