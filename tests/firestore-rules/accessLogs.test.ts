import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, ORG_A, SUPER, authed, createTestEnv } from './setup';

/**
 * 접속기록(accessLogs) 규칙 — 법정 보관 대상(ADR-0006).
 *
 * 두 가지가 핵심이다.
 *  1. **클라이언트는 절대 쓸 수 없다.** 기록은 서버(Admin SDK)만 남긴다 — 열어 두면
 *     행위자·시각을 위조할 수 있어 로그 자체가 증거로서 의미를 잃는다.
 *  2. **로그도 개인정보다.** 기관 admin·superAdmin 만 읽고 employee 는 못 읽는다.
 */

let env: RulesTestEnvironment;

const LOG_PATH = `organizations/${ORG_A}/accessLogs/log-1`;

const seedLog = async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'organizations', ORG_A), { name: 'org A' });
    await setDoc(doc(ctx.firestore(), LOG_PATH), {
      actorUid: EMP_A.uid,
      actorRole: 'employee',
      action: 'update',
      resource: 'activityRecords',
      yearMonth: '2026-08',
      changedFields: ['supportContent'],
      source: 'trigger',
    });
  });
};

beforeAll(async () => {
  env = await createTestEnv();
});

beforeEach(async () => {
  await env.clearFirestore();
  await seedLog();
});

afterAll(async () => {
  await env.cleanup();
});

const db = (actor: { uid: string; claims: Record<string, unknown> }) =>
  authed(env, actor.uid, actor.claims as never).firestore();

describe('accessLogs 규칙', () => {
  it('기관 admin 은 자기 기관 접속기록을 읽는다 (점검 주체)', async () => {
    await assertSucceeds(getDoc(doc(db(ADMIN_A), LOG_PATH)));
  });

  it('superAdmin 은 읽을 수 있다', async () => {
    await assertSucceeds(getDoc(doc(db(SUPER), LOG_PATH)));
  });

  it('employee 는 읽지 못한다 — 로그도 개인정보다', async () => {
    await assertFails(getDoc(doc(db(EMP_A), LOG_PATH)));
  });

  it('다른 기관 admin 은 읽지 못한다', async () => {
    await assertFails(getDoc(doc(db(ADMIN_B), LOG_PATH)));
  });

  it('클라이언트는 기록을 생성할 수 없다 — 행위자·시각 위조 차단', async () => {
    await assertFails(
      setDoc(doc(db(ADMIN_A), `organizations/${ORG_A}/accessLogs/forged`), {
        actorUid: 'someone-else',
        action: 'login',
      }),
    );
  });

  it('admin·superAdmin 도 기록을 수정할 수 없다 (불변)', async () => {
    await assertFails(updateDoc(doc(db(ADMIN_A), LOG_PATH), { action: 'login' }));
    await assertFails(updateDoc(doc(db(SUPER), LOG_PATH), { action: 'login' }));
  });

  it('admin·superAdmin 도 기록을 삭제할 수 없다 (보관 의무)', async () => {
    await assertFails(deleteDoc(doc(db(ADMIN_A), LOG_PATH)));
    await assertFails(deleteDoc(doc(db(SUPER), LOG_PATH)));
  });
});
