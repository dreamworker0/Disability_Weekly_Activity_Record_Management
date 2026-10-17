import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, deleteField, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  ADMIN_A,
  ADMIN_B,
  EMP_A,
  ORG_A,
  SUPER,
  authed,
  createTestEnv,
} from './setup';

// beneficiaryMonthlyActivities 는 두 메뉴가 공유하는 문서다.
//  - '이용자 관리'(beneficiaries) 권한: 전체 필드
//  - '반별 매칭'(classMatching) 권한: 하루 계획틀 배정 필드만
// 계획틀을 지정하는 UI가 반별 매칭 화면에만 있으므로, 그 메뉴만 위임받은 직원도 지정할 수 있어야 한다.
// 반대로 시비 적용(cityHoursEnabled)은 정산 직결이라 반 편성 담당자에게 열려선 안 된다.

let env: RulesTestEnvironment;

const DOC_ID = `${ORG_A}_ben-1_2026-07`;

/** 조직 권한 맵을 지정하고, 필요하면 월별 활동 문서를 미리 만들어 둔다 */
const seed = async (
  perms: Record<string, 'read' | 'write'>,
  existing?: Record<string, unknown>,
) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'organizations', ORG_A), {
      name: 'org A',
      status: 'active',
      employeeMenuPermissions: perms,
    });
    if (existing) {
      await setDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), existing);
    }
  });
};

const savedDoc = {
  orgId: ORG_A,
  beneficiaryId: 'ben-1',
  yearMonth: '2026-07',
  dailyPlanTemplateId: 'tmpl-1',
  note: '기존 특이사항',
  cityHoursEnabled: false,
  updatedAt: new Date(),
};

/** 앱의 saveDailyPlanTemplateAssignments 가 실제로 보내는 형태 (merge set) */
const templateAssignmentWrite = (templateId: string | ReturnType<typeof deleteField>) => ({
  orgId: ORG_A,
  beneficiaryId: 'ben-1',
  yearMonth: '2026-07',
  dailyPlanTemplateId: templateId,
  updatedAt: new Date(),
});

beforeAll(async () => {
  env = await createTestEnv();
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

describe('beneficiaryMonthlyActivities — 읽기', () => {
  it('같은 기관 구성원은 읽을 수 있다', async () => {
    await seed({}, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });

  it('다른 기관 관리자는 읽을 수 없다', async () => {
    await seed({}, savedDoc);
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });

  // 29-C(2026-10-17): 예전에는 허용으로 고정돼 있었다. superAdmin 은 기관 업무 데이터를 읽지 않는다.
  it('superAdmin 은 타 기관 문서를 읽을 수 없다 (29-C)', async () => {
    await seed({}, savedDoc);
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });
});

describe('beneficiaryMonthlyActivities — 관리자', () => {
  it('관리자는 전체 필드를 쓸 수 있다', async () => {
    await seed({});
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), savedDoc),
    );
  });

  it('다른 기관 문서는 만들 수 없다', async () => {
    await seed({});
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), savedDoc),
    );
  });
});

describe('beneficiaryMonthlyActivities — 반별 매칭 권한만 있는 직원', () => {
  const perms = { classMatching: 'write' as const };

  it('계획틀 배정 문서를 새로 만들 수 있다', async () => {
    await seed(perms);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      setDoc(
        doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID),
        templateAssignmentWrite('tmpl-1'),
        { merge: true },
      ),
    );
  });

  it('기존 문서의 계획틀을 바꿀 수 있다 (다른 필드는 보존)', async () => {
    await seed(perms, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      setDoc(
        doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID),
        templateAssignmentWrite('tmpl-2'),
        { merge: true },
      ),
    );
  });

  it('계획틀을 미지정으로 해제할 수 있다 (deleteField)', async () => {
    await seed(perms, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      setDoc(
        doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID),
        templateAssignmentWrite(deleteField()),
        { merge: true },
      ),
    );
  });

  it('시비 적용은 바꿀 수 없다 — 정산 직결 필드', async () => {
    await seed(perms, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), {
        cityHoursEnabled: true,
      }),
    );
  });

  it('특이사항도 바꿀 수 없다', async () => {
    await seed(perms, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), {
        note: '몰래 수정',
      }),
    );
  });

  it('계획틀과 시비를 한 번에 섞어 쓰는 것도 막힌다', async () => {
    await seed(perms, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), {
        dailyPlanTemplateId: 'tmpl-2',
        cityHoursEnabled: true,
      }),
    );
  });

  it('생성 시 계획틀 외 필드를 끼워 넣으면 막힌다', async () => {
    await seed(perms);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), {
        ...templateAssignmentWrite('tmpl-1'),
        cityHoursEnabled: true,
      }),
    );
  });

  it('내용이 있는 문서는 삭제할 수 없다', async () => {
    await seed(perms, savedDoc);   // 특이사항이 들어 있다
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(deleteDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });

  // 계획틀을 해제하면 식별 필드만 남은 껍데기가 되고, 그게 이용자 삭제를 막는다(ADR-0013 §8).
  // 그래서 해제는 필드만 비우지 않고 문서째 지운다 — 이 사람은 어차피 계획틀을 지울 수 있으므로
  // 빈 문서를 치우는 것으로 새로 사라지는 정보는 없다.
  it('계획틀 말고 아무 내용도 없는 문서는 지울 수 있다', async () => {
    // 계획틀 배정만으로 만들어진 문서 — note 필드 자체가 없다
    await seed(perms, {
      orgId: ORG_A,
      beneficiaryId: 'ben-1',
      yearMonth: '2026-07',
      dailyPlanTemplateId: 'tmpl-1',
      updatedAt: new Date(),
    });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(deleteDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });

  it('특이사항이 공백뿐이면 내용으로 보지 않는다 (앱 판정과 같은 기준)', async () => {
    await seed(perms, { ...savedDoc, note: '   ' });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(deleteDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });

  it('축소 사유가 남아 있으면 지울 수 없다', async () => {
    await seed(perms, { ...savedDoc, note: '', reducedHoursReason: '입원' });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(deleteDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });

  it('시비가 적용돼 있으면 지울 수 없다 — 정산 직결', async () => {
    await seed(perms, { ...savedDoc, note: '', cityHoursEnabled: true });
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(deleteDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });
});

describe('beneficiaryMonthlyActivities — 이용자 관리 권한이 있는 직원', () => {
  const perms = { beneficiaries: 'write' as const };

  it('시비 적용을 바꿀 수 있다', async () => {
    await seed(perms, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), {
        cityHoursEnabled: true,
      }),
    );
  });

  it('문서를 삭제할 수 있다', async () => {
    await seed(perms, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(deleteDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID)));
  });
});

describe('beneficiaryMonthlyActivities — 권한 없는 직원', () => {
  it('읽기 권한만 있으면 계획틀도 쓸 수 없다', async () => {
    await seed({ classMatching: 'read' }, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), {
        dailyPlanTemplateId: 'tmpl-2',
      }),
    );
  });

  it('아무 권한도 없으면 쓸 수 없다', async () => {
    await seed({}, savedDoc);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'beneficiaryMonthlyActivities', DOC_ID), {
        dailyPlanTemplateId: 'tmpl-2',
      }),
    );
  });
});
