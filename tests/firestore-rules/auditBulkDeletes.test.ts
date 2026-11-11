import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, SUPER, ORG_A, ORG_B, authed, createTestEnv } from './setup';

/**
 * 일괄 삭제 요약 신청(auditBulkDeletes) 규칙.
 *
 * 감사 트리거는 이 신청을 보고 문서별 삭제 로그를 작업 1건으로 접는다. 그래서
 *  1. 신청자(actorUid)는 반드시 본인이어야 한다 — 남의 이름으로 신청하면 트리거 대조가 무의미해진다.
 *  2. 남긴 뒤에는 고칠 수도 지울 수도 없다 — 요약 로그의 근거 자료다.
 *  3. 읽기는 접속기록과 같이 기관 admin·superAdmin 만.
 */

let env: RulesTestEnvironment;
const DAY_MS = 24 * 60 * 60 * 1000;
type Actor = { uid: string; claims: Record<string, unknown> };
const db = (actor: Actor) => authed(env, actor.uid, actor.claims as never).firestore();

const intent = (actor: Actor, override: Record<string, unknown> = {}) => ({
  bulkId: '0f3c2b1a-9e8d-4c7b-a6f5-e4d3c2b1a090', // crypto.randomUUID() 형식
  actorUid: actor.uid,
  resource: 'activityPlans',
  docIds: ['p1', 'p2'],
  n: 2,
  createdAt: serverTimestamp(),
  expireAt: Timestamp.fromMillis(Date.now() + 730 * DAY_MS),
  ...override,
});

let seq = 0;
const write = (actor: Actor, override: Record<string, unknown> = {}, orgId = ORG_A) =>
  setDoc(doc(db(actor), 'organizations', orgId, 'auditBulkDeletes', `i-${(seq += 1)}`), intent(actor, override));

const SEEDED = `organizations/${ORG_A}/auditBulkDeletes/seeded`;

beforeAll(async () => { env = await createTestEnv(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), SEEDED), { bulkId: 'b', actorUid: EMP_A.uid, resource: 'activityPlans', docIds: ['x'] });
  });
});
afterAll(async () => { await env.cleanup(); });

describe('auditBulkDeletes 규칙', () => {
  it('기관 구성원은 본인 명의 신청을 남길 수 있다', async () => {
    await assertSucceeds(write(EMP_A));
    await assertSucceeds(write(ADMIN_A));
  });

  it('남의 이름으로는 신청할 수 없다', async () => {
    await assertFails(write(EMP_A, { actorUid: ADMIN_A.uid }));
  });

  it('다른 기관에는 신청할 수 없다', async () => {
    await assertFails(write(ADMIN_B, {}, ORG_A));
    await assertFails(write(EMP_A, {}, ORG_B));
  });

  it('docIds 가 목록이 아니거나 500건을 넘으면 거부한다', async () => {
    await assertFails(write(EMP_A, { docIds: 'p1' }));
    await assertFails(write(EMP_A, { docIds: Array.from({ length: 501 }, (_, i) => `p${i}`) }));
  });

  // bulkId 는 요약 로그의 문서 경로가 된다 — "a/b" 로 트리거 예외를 일으켜 기록을 0건으로 만들던 우회 차단
  it('bulkId 형식이 틀리면 거부한다 (경로 구분자·너무 짧거나 김)', async () => {
    await assertFails(write(EMP_A, { bulkId: 'a/b-0000000000000000' }));
    await assertFails(write(EMP_A, { bulkId: 'bulk-1' }));
    await assertFails(write(EMP_A, { bulkId: 'x'.repeat(65) }));
    await assertFails(write(EMP_A, { bulkId: 123 }));
  });

  it('정해진 필드 외에는 쓸 수 없다', async () => {
    await assertFails(write(EMP_A, { extra: true }));
  });

  it('시각은 서버 시각이어야 한다', async () => {
    await assertFails(write(EMP_A, { createdAt: Timestamp.fromMillis(Date.now() - DAY_MS) }));
  });

  it('보관기한을 짧게(또는 길게) 잡을 수 없다 — 요약의 근거를 조기 파기하지 못하게', async () => {
    await assertFails(write(EMP_A, { expireAt: Timestamp.fromMillis(Date.now() + DAY_MS) }));
    await assertFails(write(EMP_A, { expireAt: Timestamp.fromMillis(Date.now() + 800 * DAY_MS) }));
  });

  it('기기 시계가 몇 주 틀려도 일괄 삭제가 막히지 않는다 (신청은 삭제와 같은 배치)', async () => {
    await assertSucceeds(write(EMP_A, { expireAt: Timestamp.fromMillis(Date.now() + (730 - 20) * DAY_MS) }));
    await assertSucceeds(write(EMP_A, { expireAt: Timestamp.fromMillis(Date.now() + (730 + 20) * DAY_MS) }));
  });

  it('건수는 정수이고 docIds 수 이상이며, 최소 2건이다', async () => {
    await assertFails(write(EMP_A, { n: 1 }));
    await assertFails(write(EMP_A, { n: 2.5 }));
    await assertFails(write(EMP_A, { docIds: ['p1'], n: 1 }));
    await assertSucceeds(write(EMP_A, { n: 300 })); // 여러 배치에 걸친 작업의 전체 건수
  });

  it('고치거나 지울 수 없다 (superAdmin 포함)', async () => {
    await assertFails(updateDoc(doc(db(EMP_A), SEEDED), { n: 1 }));
    await assertFails(deleteDoc(doc(db(ADMIN_A), SEEDED)));
    await assertFails(deleteDoc(doc(db(SUPER), SEEDED)));
  });

  it('읽기는 기관 admin·superAdmin 만', async () => {
    await assertSucceeds(getDoc(doc(db(ADMIN_A), SEEDED)));
    await assertSucceeds(getDoc(doc(db(SUPER), SEEDED)));
    await assertFails(getDoc(doc(db(EMP_A), SEEDED)));
    await assertFails(getDoc(doc(db(ADMIN_B), SEEDED)));
  });
});
