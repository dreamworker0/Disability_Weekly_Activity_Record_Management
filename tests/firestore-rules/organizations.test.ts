import { afterAll, beforeAll, beforeEach, describe } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import {
  ADMIN_A,
  ADMIN_B,
  EMP_A,
  ORG_A,
  SUPER,
  anon,
  authed,
  createTestEnv,
} from './setup';

let env: RulesTestEnvironment;

// 승인된 기관 문서를 시드한다.
const seedOrg = async (orgId: string, applicantUid: string) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'organizations', orgId), {
      name: '기존기관',
      status: 'approved',
      applicantUid,
      inviteCode: 'OLDCDE',
      aiVerified: true,
      createdAt: new Date(),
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

describe('organizations — admin update field guard', () => {
  it('admin can update own org operational field (name)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { name: '새이름' }),
    );
  });

  it('admin can regenerate inviteCode (legitimate flow — not blocked)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { inviteCode: 'NEWCDE' }),
    );
  });

  it('admin CANNOT change lifecycle status (self-approve / un-delete)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { status: 'deleted' }),
    );
  });

  it('admin CANNOT forge OCR verification result (aiVerified)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    // 시드값(true)과 다른 값으로 바꿔 diff 가 변경을 감지하도록 한다.
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { aiVerified: false }),
    );
  });

  it('admin CANNOT clear the AI verification failure record (aiVerifyError)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    // 자동 검증 실패 흔적을 테넌트가 지워 "정상 검증됨"처럼 보이게 만들 수 없어야 한다.
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { aiVerifyError: null }),
    );
  });

  it('admin CANNOT tamper lifecycle timestamps (approvedAt)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { approvedAt: new Date() }),
    );
  });

  it('admin of another org CANNOT update org A', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { name: 'hijack' }),
    );
  });

  it('employee CANNOT update org operational field', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { name: 'emp-edit' }),
    );
  });

  it('superAdmin CAN change lifecycle status', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { status: 'deleted' }),
    );
  });
});

describe('organizations — create field guard', () => {
  // 클라이언트 create 경로(rules 적용 대상). 정식 신청은 Admin SDK(submitOrgApplication)로
  // rules 를 우회하므로 아래 제약은 그 경로에 영향을 주지 않는다.
  const NEW_ORG = 'org-new';

  it('signed-in user CAN create a pending org for themselves', async () => {
    const ctx = authed(env, 'applicant-X', {});
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '새기관',
        applicantUid: 'applicant-X',
        status: 'pending',
        createdAt: new Date(),
      }),
    );
  });

  it('anonymous (unauthenticated) user CANNOT create an org', async () => {
    const ctx = anon(env);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '새기관',
        applicantUid: 'whoever',
        status: 'pending',
      }),
    );
  });

  it('CANNOT self-provision an approved org (status bypass)', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '자가승인기관',
        applicantUid: 'attacker',
        status: 'approved',
      }),
    );
  });

  it('CANNOT inject inviteCode at create', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'attacker',
        status: 'pending',
        inviteCode: 'HACKED',
      }),
    );
  });

  it('CANNOT forge OCR verification (aiVerified) at create', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'attacker',
        status: 'pending',
        aiVerified: true,
      }),
    );
  });

  it('CANNOT inject employeeMenuPermissions at create', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'attacker',
        status: 'pending',
        employeeMenuPermissions: { all: true },
      }),
    );
  });

  // 자동승인 트리거(autoApproveOrgApplication)는 create 시점의 uniqueNumberImageUrl 을
  // Admin SDK 로 내려받아 OCR 하고, 조건을 만족하면 사람 심사 없이 승인 + 초대코드 발급 +
  // 알림톡 발송까지 간다. 클라이언트가 이 필드를 넣을 수 있으면 submitOrgApplication 의
  // App Check·레이트리밋·서류 사전확인을 전부 건너뛴 자동승인 경로가 열리고, 타 기관 폴더를
  // 지목해 그 기관 증빙서류의 OCR 결과를 자기 문서로 되돌려 받을 수 있다.
  it('CANNOT inject uniqueNumberImageUrl at create (auto-approval / OCR IDOR path)', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'attacker',
        status: 'pending',
        uniqueNumberImageUrl: 'organizations/org-a/uniqueNumberImage.jpg',
      }),
    );
  });

  it('CANNOT pre-seed OCR output fields (uniqueNumber/address) at create', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'attacker',
        status: 'pending',
        uniqueNumber: '123-82-45678',
      }),
    );
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'attacker',
        status: 'pending',
        address: '서울시 어딘가',
      }),
    );
  });

  it('CANNOT create an org owned by someone else (applicantUid mismatch)', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'someone-else',
        status: 'pending',
      }),
    );
  });
});
