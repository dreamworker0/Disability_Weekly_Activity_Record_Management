import { afterAll, beforeAll, beforeEach, describe } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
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

  // 초대코드 스쿼팅 차단 — 예전에는 재발급을 위해 admin 에게 열려 있었다. 그런데 값을
  // admin 이 정할 수 있으면 **남의 기관 코드와 같은 값**으로 자기 기관을 덮어쓸 수 있고,
  // joinOrganization 의 `where inviteCode == code limit(1)` 은 어느 문서가 잡힐지 보장하지
  // 않는다 → 피해 기관 직원이 공격자 기관으로 가입하고, 그가 등록하는 이용자 민감정보가
  // 공격자 테넌트에 쌓인다. 재발급은 Cloud Function(regenerateInviteCode)이 맡는다.
  it('admin CANNOT set inviteCode (invite-code squatting)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { inviteCode: 'NEWCDE' }),
    );
  });

  it('admin CANNOT sneak inviteCode in alongside an allowed field', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), {
        name: '새이름',
        inviteCode: 'NEWCDE',
      }),
    );
  });

  // 발급 시각도 테넌트가 못 고친다 — 관리자가 "이 코드가 언제 나갔나"를 보고 재발급을
  // 판단하는 근거인데, 고칠 수 있으면 오래된 코드를 방금 발급한 것처럼 보이게 만들 수 있다.
  it('admin CANNOT forge inviteCodeIssuedAt (fake a fresh code)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), {
        inviteCodeIssuedAt: new Date(),
      }),
    );
  });

  // superAdmin 은 organizations update 에 대해 규칙상 무제한이다(파일 전체가 그 패턴이다).
  // 승인·재발급 경로 자체는 이제 Cloud Function(Admin SDK)이 처리하므로 이 허용에 의존하지
  // 않는다 — superAdmin 이 여전히 플랫폼 운영자로서 직접 고칠 수 있음을 고정하는 것이다.
  it('superAdmin CAN still set inviteCode (platform-owner escape hatch)', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, SUPER.uid, SUPER.claims);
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

  // 자동승인 트리거는 같은 uniqueNumber 가 pending/approved 기관에 있으면 멈춘다 — admin 이 남의
  // 고유번호를 자기 기관에 써 넣으면 그 진짜 기관의 신청이 수동 심사에 묶인다.
  it.each([
    ['uniqueNumber', '123-82-45678'],
    ['uniqueNumberImageUrl', 'organizations/other/uniqueNumberImage.jpg'],
    ['certificateImageDeletedAt', null],
  ])('admin CANNOT change verification field %s', async (field, value) => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { [field]: value }),
    );
  });

  it('superAdmin CAN still set uniqueNumber', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(
      updateDoc(doc(ctx.firestore(), 'organizations', ORG_A), { uniqueNumber: '123-82-45678' }),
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

describe('organizations — 클라이언트 create 전면 차단', () => {
  // 정식 신청은 Admin SDK(submitOrgApplication)로 rules 를 우회하므로 이 차단과 무관하다.
  // 클라이언트 create 가 열려 있으면 notifyNewApplication 트리거가 생성마다 운영자 Gmail·
  // Discord 를 발송해, submitOrgApplication 의 App Check·레이트리밋을 건너뛴 스팸 경로가 된다.
  // 아래의 필드 주입 케이스들은 예전 필드 가드 시절의 회귀 방지로 남겨 둔다.
  const NEW_ORG = 'org-new';

  it('signed-in user CANNOT create even a plain pending org (notification spam path)', async () => {
    const ctx = authed(env, 'applicant-X', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '새기관',
        applicantUid: 'applicant-X',
        status: 'pending',
        createdAt: new Date(),
      }),
    );
  });

  // 퍼지된 기관 ID 로 문서를 다시 만들어 storage.rules 의 신청자 fallback 으로
  // 남아 있는 고유번호증 원본을 읽던 경로.
  it('CANNOT re-create a purged org id to claim applicantUid', async () => {
    const ctx = authed(env, 'former-employee', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', ORG_A), {
        name: '재생성',
        applicantUid: 'former-employee',
        status: 'pending',
      }),
    );
  });

  it('superAdmin also cannot create from the client (server-only collection)', async () => {
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '새기관',
        applicantUid: SUPER.uid,
        status: 'pending',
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

  it('CANNOT inject inviteCodeIssuedAt at create', async () => {
    const ctx = authed(env, 'attacker', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'organizations', NEW_ORG), {
        name: '기관',
        applicantUid: 'attacker',
        status: 'pending',
        inviteCodeIssuedAt: new Date(),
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

// 기관 문서를 클라이언트가 지우면 업무 데이터(이용자·활동기록 …)가 고아로 영구히 남는다 —
// 실제로 superAdmin 의 [영구 삭제]가 그렇게 했다. 영구 삭제는 서버(purgeOrganizationNow)만 한다.
describe('organizations — 문서 삭제는 서버 전용', () => {
  it('superAdmin 도 기관 문서를 직접 지울 수 없다', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(deleteDoc(doc(ctx.firestore(), 'organizations', ORG_A)));
  });

  it('기관 admin 도 자기 기관 문서를 지울 수 없다', async () => {
    await seedOrg(ORG_A, 'applicant-A');
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(deleteDoc(doc(ctx.firestore(), 'organizations', ORG_A)));
  });
});
