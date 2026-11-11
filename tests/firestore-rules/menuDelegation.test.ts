import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, EMP_B, ORG_A, ORG_B, SUPER, authed, createTestEnv } from './setup';

/**
 * 직원 메뉴 위임 매트릭스 — canWriteMenu(orgId, menuKey).
 *
 * 기관 관리자는 `organizations/{orgId}.employeeMenuPermissions` 로 메뉴별 'read' | 'write' 를
 * 직원에게 위임한다('none' 은 화면 전용 — 키를 지운다). 아래 네 컬렉션은 그 위임만으로 쓰기가 열리므로
 * 위임 상태마다 **생성·수정·삭제가 정확히 갈리는지**, 다른 기관에는 새지 않는지, 기관 필드를 옮길 수
 * 없는지를 못 박는다. (이용자·활동기록은 beneficiaries·activityRecords 테스트가 따로 본다.)
 */

interface Target {
  collection: string;
  /** 기관 격리 필드 — AGENTS_SHARED.md §4 */
  orgField: 'orgId' | 'organizationId';
  menuKey: string;
}

const TARGETS: Target[] = [
  { collection: 'classMatchings', orgField: 'organizationId', menuKey: 'classMatching' },
  { collection: 'programs', orgField: 'orgId', menuKey: 'programs' },
  { collection: 'activityPlans', orgField: 'orgId', menuKey: 'activityPlans' },
  { collection: 'voucherPayments', orgField: 'orgId', menuKey: 'vouchers' },
];

type Actor = { uid: string; claims: Record<string, unknown> };
let env: RulesTestEnvironment;
const db = (actor: Actor) => authed(env, actor.uid, actor.claims as never).firestore();

/** 두 기관 문서(위임 상태 지정)와 각 기관의 기존 문서를 깔아 둔다 */
async function seed(t: Target, permA: 'read' | 'write' | null, permB: 'read' | 'write' | null = 'write') {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fs = ctx.firestore();
    await setDoc(doc(fs, 'organizations', ORG_A), {
      name: 'org A', status: 'approved',
      employeeMenuPermissions: permA ? { [t.menuKey]: permA } : {},
    });
    await setDoc(doc(fs, 'organizations', ORG_B), {
      name: 'org B', status: 'approved',
      employeeMenuPermissions: permB ? { [t.menuKey]: permB } : {},
    });
    await setDoc(doc(fs, t.collection, 'a-1'), { [t.orgField]: ORG_A, title: 'A 문서' });
    await setDoc(doc(fs, t.collection, 'b-1'), { [t.orgField]: ORG_B, title: 'B 문서' });
  });
}

const create = (actor: Actor, t: Target, orgId = ORG_A) =>
  setDoc(doc(db(actor), t.collection, `new-${Math.random().toString(36).slice(2, 8)}`), { [t.orgField]: orgId, title: '새 문서' });
const update = (actor: Actor, t: Target, id = 'a-1') => updateDoc(doc(db(actor), t.collection, id), { title: '고침' });
const remove = (actor: Actor, t: Target, id = 'a-1') => deleteDoc(doc(db(actor), t.collection, id));

beforeAll(async () => { env = await createTestEnv(); });
beforeEach(async () => { await env.clearFirestore(); });
afterAll(async () => { await env.cleanup(); });

describe.each(TARGETS)('$collection — 메뉴 위임($menuKey)', (t) => {
  it("위임 'write' 인 직원은 자기 기관 문서를 만들고 고치고 지운다", async () => {
    await seed(t, 'write');
    await assertSucceeds(create(EMP_A, t));
    await assertSucceeds(update(EMP_A, t));
    await assertSucceeds(remove(EMP_A, t));
  });

  it("위임 'read' 인 직원은 읽기만 한다", async () => {
    await seed(t, 'read');
    await assertSucceeds(getDoc(doc(db(EMP_A), t.collection, 'a-1')));
    await assertFails(create(EMP_A, t));
    await assertFails(update(EMP_A, t));
    await assertFails(remove(EMP_A, t));
  });

  it('위임이 없는 직원은 쓸 수 없다', async () => {
    await seed(t, null);
    await assertFails(create(EMP_A, t));
    await assertFails(update(EMP_A, t));
    await assertFails(remove(EMP_A, t));
  });

  it('기관 관리자·superAdmin 은 위임과 무관하게 쓴다', async () => {
    await seed(t, null);
    await assertSucceeds(create(ADMIN_A, t));
    await assertSucceeds(update(ADMIN_A, t));
    await assertSucceeds(create(SUPER, t));
  });

  it("다른 기관의 'write' 위임은 이 기관 문서에 통하지 않는다 (테넌트 격리)", async () => {
    await seed(t, null, 'write');
    await assertFails(create(EMP_B, t, ORG_A));
    await assertFails(update(EMP_B, t, 'a-1'));
    await assertFails(remove(EMP_B, t, 'a-1'));
    await assertFails(update(ADMIN_B, t, 'a-1'));
  });

  it("위임 'write' 여도 다른 기관 이름으로 만들거나 기관 필드를 옮길 수 없다", async () => {
    await seed(t, 'write');
    await assertFails(create(EMP_A, t, ORG_B));
    await assertFails(updateDoc(doc(db(EMP_A), t.collection, 'a-1'), { [t.orgField]: ORG_B }));
  });

  it('다른 기관 문서는 읽을 수 없다', async () => {
    await seed(t, 'write', 'write');
    await assertFails(getDoc(doc(db(EMP_A), t.collection, 'b-1')));
  });
});
