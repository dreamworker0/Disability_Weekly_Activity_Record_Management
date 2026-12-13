import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  ADMIN_A,
  EMP_A,
  ORG_A,
  ORG_B,
  SUPER,
  authed,
  createTestEnv,
} from './setup';

let env: RulesTestEnvironment;

// users 문서를 시드한다(알림 생성 시 수신자 동일-기관 검증에 필요).
const seedUser = async (uid: string, organizationId: string) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'users', uid), {
      email: `${uid}@example.com`,
      organizationId,
      role: 'employee',
    });
  });
};

const seedNotification = async (id: string, targetUid: string, organizationId: string) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'notifications', id), {
      targetUid,
      organizationId,
      title: 'seed',
      message: 'seed',
      read: false,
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

describe('notifications — create authorization', () => {
  // 보안 점검 5번 — 화면에서 알림을 만드는 것은 운영자만. 직원이 관리자에게 '운영자 답변'처럼
  // 꾸민 가짜 알림(피싱 링크)을 보내던 길을 닫는다.
  it('org member CANNOT create notification even for a recipient in the same org', async () => {
    await seedUser('recipient-A', ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n1'), {
        targetUid: 'recipient-A',
        organizationId: ORG_A,
        senderUid: EMP_A.uid,
        title: 'hi',
        message: 'same-org',
      }),
    );
  });

  it('org member CANNOT create notification for a recipient in another org (cross-tenant)', async () => {
    // 수신자는 ORG_B 소속인데 발신자(EMP_A, ORG_A)가 자기 org로 태깅해 꽂으려는 시도
    await seedUser('recipient-B', ORG_B);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n2'), {
        targetUid: 'recipient-B',
        organizationId: ORG_A,
        senderUid: EMP_A.uid,
        title: 'phish',
        message: 'cross-org delivery attempt',
      }),
    );
  });

  it('org member CANNOT create notification for an unknown recipient uid', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n3'), {
        targetUid: 'ghost-uid',
        organizationId: ORG_A,
        senderUid: EMP_A.uid,
        title: 'x',
        message: 'no such user',
      }),
    );
  });

  it('org member CANNOT spoof organizationId of another org', async () => {
    await seedUser('recipient-B', ORG_B);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n4'), {
        targetUid: 'recipient-B',
        organizationId: ORG_B,
        senderUid: EMP_A.uid,
        title: 'x',
        message: 'foreign org tag',
      }),
    );
  });

  it('superAdmin can create notification for any recipient regardless of org', async () => {
    await seedUser('recipient-B', ORG_B);
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'notifications', 'n5'), {
        targetUid: 'recipient-B',
        organizationId: ORG_B,
        title: 'approval',
        message: 'from platform',
      }),
    );
  });

  it('superAdmin 도 기관 격리 필드 없이는 만들 수 없다 (기관 파기 때 고아로 남는다)', async () => {
    await seedUser('recipient-B', ORG_B);
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n5b'), {
        targetUid: 'recipient-B',
        title: 'approval',
        message: 'no org tag',
      }),
    );
  });

  // 발신자 위장 — 같은 기관 안에서도 "관리자가 보낸 공지" 로 꾸며 링크를 누르게 하는 경로다.
  it('org member CANNOT spoof senderUid as another user', async () => {
    await seedUser('recipient-A', ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n7'), {
        targetUid: 'recipient-A',
        organizationId: ORG_A,
        senderUid: ADMIN_A.uid, // 남의 이름
        title: '[관리자] 확인 요청',
        message: 'spoofed sender',
      }),
    );
  });

  it('org member CANNOT omit senderUid (흔적 없는 발신 차단)', async () => {
    await seedUser('recipient-A', ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n8'), {
        targetUid: 'recipient-A',
        organizationId: ORG_A,
        title: 'x',
        message: 'no sender',
      }),
    );
  });

  it('org member CANNOT inject fields outside the schema', async () => {
    await seedUser('recipient-A', ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n9'), {
        targetUid: 'recipient-A',
        organizationId: ORG_A,
        senderUid: EMP_A.uid,
        title: 'x',
        message: 'y',
        isSystem: true, // 허용 목록 밖
      }),
    );
  });

  it('admin CANNOT create notification for a recipient in own org (server-only path)', async () => {
    await seedUser('recipient-A', ORG_A);
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n6'), {
        targetUid: 'recipient-A',
        organizationId: ORG_A,
        senderUid: ADMIN_A.uid,
        title: 'notice',
        message: 'team announcement',
      }),
    );
  });
});

describe('notifications — users without an org', () => {
  // 보안 점검 12번 — orgId 가 둘 다 null 이면 '같은 기관'으로 판정되던 길
  it('user without org CANNOT notify another user without org', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'lonely'), { email: 'l@x.com', organizationId: null });
    });
    const ctx = authed(env, 'no-org', {});
    await assertFails(
      setDoc(doc(ctx.firestore(), 'notifications', 'n9'), {
        targetUid: 'lonely',
        organizationId: null,
        senderUid: 'no-org',
        title: '운영자 답변',
        message: '다시 로그인하세요',
      }),
    );
  });
});

describe('notifications — read authorization', () => {
  it('recipient can read own notification', async () => {
    await seedNotification('n-read-1', EMP_A.uid, ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'notifications', 'n-read-1')));
  });

  it('non-recipient cannot read another user notification', async () => {
    await seedNotification('n-read-2', 'someone-else', ORG_A);
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'notifications', 'n-read-2')));
  });
});
