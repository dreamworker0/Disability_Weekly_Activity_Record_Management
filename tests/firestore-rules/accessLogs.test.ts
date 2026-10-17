import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, ORG_A, ORG_B, SUPER, authed, createTestEnv } from './setup';

/**
 * 접속기록(accessLogs) 규칙 — 법정 보관 대상(ADR-0006).
 *
 * 세 가지가 핵심이다.
 *  1. **로그도 개인정보다.** 기관 admin·superAdmin 만 읽고 employee 는 못 읽는다.
 *  2. **누구도 고치거나 지울 수 없다.** 보관 의무가 있는 기록이다.
 *  3. **클라이언트도 열람 기록은 남긴다** — 읽기는 서버가 관측할 수 없기 때문이다(Phase 2).
 *     대신 행위자·시각·보관기간·행위 종류를 규칙이 못 박아 위조를 막는다. 여기서 규칙이
 *     느슨해지면 로그가 증거로서 의미를 잃고, 반대로 너무 좁으면 열람 기록이 통째로 사라진다.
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

  it('admin·superAdmin 도 기록을 수정할 수 없다 (불변)', async () => {
    await assertFails(updateDoc(doc(db(ADMIN_A), LOG_PATH), { action: 'login' }));
    await assertFails(updateDoc(doc(db(SUPER), LOG_PATH), { action: 'login' }));
  });

  it('admin·superAdmin 도 기록을 삭제할 수 없다 (보관 의무)', async () => {
    await assertFails(deleteDoc(doc(db(ADMIN_A), LOG_PATH)));
    await assertFails(deleteDoc(doc(db(SUPER), LOG_PATH)));
  });
});

/**
 * 클라이언트가 남기는 열람·다운로드·인쇄 기록의 위조 방지.
 * 필드 구성은 src/lib/auditLog.ts 의 flushAuditLog 가 실제로 쓰는 것과 같아야 한다 —
 * 어긋나면 배포 후 모든 열람 기록이 조용히 거부된다.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

type Actor = { uid: string; claims: { role: string; orgId?: string } };

const clientLog = (actor: Actor, override: Record<string, unknown> = {}) => ({
  actorUid: actor.uid,
  actorRole: actor.claims.role,
  sessionId: 'session-1',
  at: serverTimestamp(),
  yearMonth: '2026-08',
  action: 'read',
  resource: 'beneficiaries',
  screen: 'BeneficiaryManager',
  subjectIds: ['ben-1'],
  subjectCount: 1,
  queryCond: '',
  source: 'client',
  expireAt: Timestamp.fromMillis(Date.now() + 730 * DAY_MS),
  ...override,
});

describe('accessLogs 클라이언트 열람 기록 규칙', () => {
  // 한 테스트 안에서 같은 문서 ID 를 재사용하면 두 번째 쓰기가 create 가 아니라 update 로
  // 평가돼(=항상 거부) 검증이 무의미해진다. 쓰기마다 새 ID 를 쓴다.
  let seq = 0;
  const write = (
    actor: Actor,
    override: Record<string, unknown> = {},
    orgId = ORG_A,
    logId = `new-${(seq += 1)}`,
  ) =>
    setDoc(
      doc(authed(env, actor.uid, actor.claims as never).firestore(), `organizations/${orgId}/accessLogs/${logId}`),
      clientLog(actor, override),
    );

  it('제대로 채운 열람 기록은 남길 수 있다 (admin)', async () => {
    await assertSucceeds(write(ADMIN_A));
  });

  it('employee 도 열람 기록은 남긴다 — 개정 고시는 접속한 모든 자가 대상이다', async () => {
    await assertSucceeds(write(EMP_A));
  });

  it('다운로드·인쇄도 남길 수 있다', async () => {
    await assertSucceeds(write(ADMIN_A, { action: 'export' }));
    await assertSucceeds(write(ADMIN_A, { action: 'print' }));
  });

  it('남의 이름으로는 남길 수 없다', async () => {
    await assertFails(write(ADMIN_A, { actorUid: EMP_A.uid }));
  });

  it('권한을 부풀려 적을 수 없다 — actorRole 은 토큰과 대조한다', async () => {
    await assertFails(write(EMP_A, { actorRole: 'admin' }));
  });

  it('시각을 앞뒤로 옮길 수 없다 — at 은 서버 시각이어야 한다', async () => {
    await assertFails(write(ADMIN_A, { at: Timestamp.fromMillis(Date.now() - 60 * 60 * 1000) }));
  });

  it('보관기간을 짧게 잡아 자기 흔적을 조기 파기시킬 수 없다', async () => {
    await assertFails(write(ADMIN_A, { expireAt: Timestamp.fromMillis(Date.now() + DAY_MS) }));
  });

  it('보관기간을 과도하게 늘릴 수도 없다 (파기 의무)', async () => {
    await assertFails(write(ADMIN_A, { expireAt: Timestamp.fromMillis(Date.now() + 3650 * DAY_MS) }));
  });

  it('서버 전용 행위(login·update·delete)를 위조할 수 없다', async () => {
    await assertFails(write(ADMIN_A, { action: 'login' }));
    await assertFails(write(ADMIN_A, { action: 'update' }));
    await assertFails(write(ADMIN_A, { action: 'delete' }));
  });

  it('서버 기록인 척(source: trigger) 할 수 없다', async () => {
    await assertFails(write(ADMIN_A, { source: 'trigger' }));
  });

  it('서버 전용 필드(changedFields·ip)를 끼워 넣을 수 없다', async () => {
    await assertFails(write(ADMIN_A, { changedFields: ['disabilityType'] }));
    await assertFails(write(ADMIN_A, { ip: '1.2.3.4' }));
  });

  it('정보주체 ID 를 무제한으로 담을 수 없다 — 대량조회는 조회 조건으로 갈음한다', async () => {
    const many = Array.from({ length: 21 }, (_, i) => `ben-${i}`);
    await assertFails(write(ADMIN_A, { subjectIds: many, subjectCount: 21 }));
  });

  it('다른 기관 아래에는 남길 수 없다', async () => {
    await assertFails(write(ADMIN_A, {}, ORG_B));
  });

  it('superAdmin 은 열람한 기관 아래에 남길 수 있다 — 기관이 점검할 수 있어야 한다', async () => {
    await assertSucceeds(write(SUPER as Actor, {}, ORG_B));
  });

  // superAdmin 운영 화면의 열람 기록(29-B, 2026-10) — src/lib/auditLog.ts 의 logAuditViewByOrg 와
  // OrgCard·OrgAppCard·useFeedbackManagement·loadNotificationStats 가 실제로 만드는 모양이다.
  describe('superAdmin 운영 화면 열람 (29-B)', () => {
    const SUPER_IN_A: Actor = { uid: 'super-in-A', claims: { role: 'superAdmin', orgId: ORG_A } };
    const shapes: Array<[string, Record<string, unknown>]> = [
      ['기관 멤버·신청자 연락처', { resource: 'users', screen: 'SuperAdminOrgDetail', subjectIds: ['u-1', 'u-2'], subjectCount: 2, queryCond: '기관 멤버·신청자 연락처' }],
      ['증빙서류(기관 관리)', { resource: 'orgCertificates', screen: 'SuperAdminOrgDetail', subjectIds: [], subjectCount: 0, queryCond: '고유번호증 사본' }],
      ['증빙서류(신청 심사)', { resource: 'orgCertificates', screen: 'SuperAdminOrgApplications', subjectIds: [], subjectCount: 0, queryCond: '고유번호증 사본' }],
      ['피드백 목록', { resource: 'feedbacks', screen: 'SuperAdminFeedbacks', subjectIds: ['u-1'], subjectCount: 1, queryCond: '피드백 목록(최근 300건)' }],
      ['알림 통계', { resource: 'notifications', screen: 'SuperAdminDashboard', subjectIds: [], subjectCount: 25, queryCond: '알림 통계(최근 30일)' }],
    ];

    it.each(shapes)('기관이 없는 superAdmin 이 대상 기관에 남긴다 — %s', async (_label, shape) => {
      await assertSucceeds(write(SUPER as Actor, shape, ORG_B));
    });

    it.each(shapes)('기관에 속한 superAdmin 이 다른 기관에 남긴다 — %s', async (_label, shape) => {
      await assertSucceeds(write(SUPER_IN_A, shape, ORG_B));
    });

    it('기관을 알 수 없는 항목은 플랫폼 로그(_platform)에 남긴다', async () => {
      await assertSucceeds(write(SUPER as Actor, shapes[3][1], '_platform'));
    });

    it('superAdmin 이라도 남의 이름·다른 역할로는 남길 수 없다', async () => {
      await assertFails(write(SUPER as Actor, { ...shapes[0][1], actorUid: ADMIN_B.uid }, ORG_B));
      await assertFails(write(SUPER as Actor, { ...shapes[0][1], actorRole: 'admin' }, ORG_B));
    });

    it('기관 admin 은 플랫폼 로그에 남길 수 없다', async () => {
      await assertFails(write(ADMIN_A, shapes[3][1], '_platform'));
    });
  });

  it('한 번 쓴 열람 기록도 되돌려 지울 수 없다', async () => {
    await assertSucceeds(write(ADMIN_A, {}, ORG_A, 'to-delete'));
    await assertFails(deleteDoc(doc(db(ADMIN_A), `organizations/${ORG_A}/accessLogs/to-delete`)));
  });
});

/**
 * 점검 이력(auditReviews) — 감사에서 실제로 요구받는 것은 로그가 아니라 '점검했다는 기록'이다.
 * 점검 기록을 나중에 고칠 수 있으면 점검 자체의 증거력이 사라진다.
 */
describe('auditReviews 규칙 — 점검 이력', () => {
  let n = 0;
  const review = (actor: Actor, override: Record<string, unknown> = {}) => ({
    targetYearMonth: '2026-08',
    reviewedBy: actor.uid,
    reviewedAt: serverTimestamp(),
    reviewedByName: '김점검',
    logCount: 120,
    anomalyCount: 2,
    note: '심야 접속 2건 본인 확인 완료',
    actionTaken: '해당 없음',
    ...override,
  });
  const save = (actor: Actor, override: Record<string, unknown> = {}, orgId = ORG_A) =>
    setDoc(
      doc(authed(env, actor.uid, actor.claims as never).firestore(), `organizations/${orgId}/auditReviews/r-${(n += 1)}`),
      review(actor, override),
    );

  it('기관 admin 은 점검 기록을 남길 수 있다', async () => {
    await assertSucceeds(save(ADMIN_A));
  });

  it('superAdmin 도 남길 수 있다', async () => {
    await assertSucceeds(save(SUPER as Actor));
  });

  it('employee 는 남길 수 없다 — 점검 주체가 아니다', async () => {
    await assertFails(save(EMP_A));
  });

  it('남의 이름으로 점검했다고 남길 수 없다', async () => {
    await assertFails(save(ADMIN_A, { reviewedBy: EMP_A.uid }));
  });

  it('점검 시각을 앞뒤로 옮길 수 없다', async () => {
    await assertFails(save(ADMIN_A, { reviewedAt: Timestamp.fromMillis(Date.now() - 86400000) }));
  });

  it('다른 기관의 점검 기록을 남길 수 없다', async () => {
    await assertFails(save(ADMIN_A, {}, ORG_B));
  });

  it('남긴 점검 기록은 수정·삭제할 수 없다', async () => {
    await assertSucceeds(save(ADMIN_A, {}, ORG_A));
    const path = `organizations/${ORG_A}/auditReviews/r-${n}`;
    await assertFails(updateDoc(doc(db(ADMIN_A), path), { note: '고쳐 쓰기' }));
    await assertFails(deleteDoc(doc(db(ADMIN_A), path)));
  });

  it('기관 admin 은 자기 기관 점검 이력을 읽는다', async () => {
    await assertSucceeds(save(ADMIN_A, {}, ORG_A));
    await assertSucceeds(getDoc(doc(db(ADMIN_A), `organizations/${ORG_A}/auditReviews/r-${n}`)));
  });
});
