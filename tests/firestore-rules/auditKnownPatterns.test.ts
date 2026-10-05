import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, SUPER, ORG_A, authed, createTestEnv } from './setup';

/**
 * 접속기록 점검의 정상 패턴(auditKnownPatterns) 규칙.
 *
 * 점검 판단의 근거이므로
 *  1. 기관 admin 만 만들고 지울 수 있다 — 직원이 자기 심야 접속을 "정상"으로 표시하면 점검이 무의미해진다.
 *  2. 등록자는 본인이어야 하고, 심야 접속(nightAccess)만 허용한다 — 권한 변경·반출은 건마다 확인한다.
 *  3. 내용은 고칠 수 없다 — 해제(삭제) 후 다시 등록한다.
 */
let env: RulesTestEnvironment;
type Actor = { uid: string; claims: Record<string, unknown> };
const db = (actor: Actor) => authed(env, actor.uid, actor.claims as never).firestore();

const pattern = (actor: Actor, override: Record<string, unknown> = {}) => ({
  kind: 'nightAccess',
  actorUid: EMP_A.uid,
  note: '본인 확인된 야간 계획 작업',
  createdBy: actor.uid,
  createdByName: '관리자',
  createdAt: serverTimestamp(),
  ...override,
});

let seq = 0;
const write = (actor: Actor, override: Record<string, unknown> = {}) =>
  setDoc(doc(db(actor), 'organizations', ORG_A, 'auditKnownPatterns', `p-${(seq += 1)}`), pattern(actor, override));

const SEEDED = `organizations/${ORG_A}/auditKnownPatterns/seeded`;

beforeAll(async () => { env = await createTestEnv(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), SEEDED), { kind: 'nightAccess', actorUid: EMP_A.uid, note: 'x', createdBy: ADMIN_A.uid });
  });
});
afterAll(async () => { await env.cleanup(); });

describe('auditKnownPatterns 규칙', () => {
  it('기관 admin 은 본인 명의로 심야 접속 패턴을 등록할 수 있다', async () => {
    await assertSucceeds(write(ADMIN_A));
  });

  it('직원은 등록할 수 없다 — 자기 징후를 스스로 정상 처리하면 점검이 무의미하다', async () => {
    await assertFails(write(EMP_A));
  });

  it('다른 기관 admin·남의 명의·심야 접속 외 징후·긴 메모는 거부한다', async () => {
    await assertFails(write(ADMIN_B));
    await assertFails(write(ADMIN_A, { createdBy: 'someone-else' }));
    await assertFails(write(ADMIN_A, { kind: 'permissionChange' }));
    await assertFails(write(ADMIN_A, { note: 'x'.repeat(201) }));
  });

  it('수정은 불가, 해제(삭제)는 기관 admin 만', async () => {
    await assertFails(updateDoc(doc(db(ADMIN_A), SEEDED), { note: 'changed' }));
    await assertFails(deleteDoc(doc(db(EMP_A), SEEDED)));
    await assertFails(deleteDoc(doc(db(ADMIN_B), SEEDED)));
    await assertSucceeds(deleteDoc(doc(db(ADMIN_A), SEEDED)));
  });

  it('읽기는 기관 admin·superAdmin 만', async () => {
    await assertSucceeds(getDoc(doc(db(ADMIN_A), SEEDED)));
    await assertSucceeds(getDoc(doc(db(SUPER), SEEDED)));
    await assertFails(getDoc(doc(db(EMP_A), SEEDED)));
  });
});
