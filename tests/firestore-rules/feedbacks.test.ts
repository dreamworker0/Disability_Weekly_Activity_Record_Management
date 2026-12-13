import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  EMP_A,
  ORG_A,
  SUPER,
  authed,
  createTestEnv,
} from './setup';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createTestEnv();
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

describe('feedbacks — create authorization', () => {
  it('signed-in user can create feedback authored by themselves with allowed keys', async () => {
    const ctx = env.authenticatedContext(EMP_A.uid, { ...EMP_A.claims, email: 'emp-a@example.com' });
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'f1'), {
        authorUid: EMP_A.uid,
        message: '의견입니다',
        imageUrls: [],
        userEmail: 'emp-a@example.com',
        userName: '직원A',
        organizationId: ORG_A,
        status: 'unread',
        createdAt: new Date(),
      }),
    );
  });

  it('user CANNOT create feedback spoofing another author', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'f2'), {
        authorUid: 'someone-else',
        message: '사칭 시도',
        organizationId: ORG_A,
        status: 'unread',
        createdAt: new Date(),
      }),
    );
  });

  it('user CANNOT inject disallowed keys', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'f3'), {
        authorUid: EMP_A.uid,
        message: '필드 주입',
        status: 'unread',
        createdAt: new Date(),
        reply: '관리자 답변 위조', // superAdmin 전용 필드 — 허용 목록 외
      }),
    );
  });

  // imageUrls 는 서버가 읽어 Gemini 요청에 싣는 값이다. 원소 패턴 검사는 rules 로는 한계가
  // 있어 주 방어가 서버(functions/src/utils/feedbackImage.ts)에 있지만, 개수 상한만은 저장
  // 단계에서 막아 한 문서로 첨부 수백 개를 밀어 넣는 비용 남용을 끊는다.
  it('user CAN attach up to 5 imageUrls', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'f5'), {
        authorUid: EMP_A.uid,
        message: '첨부 5개',
        organizationId: ORG_A,
        imageUrls: ['a', 'b', 'c', 'd', 'e'],
        status: 'unread',
        createdAt: new Date(),
      }),
    );
  });

  it('user CANNOT attach more than 5 imageUrls', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'f6'), {
        authorUid: EMP_A.uid,
        message: '첨부 6개',
        imageUrls: ['a', 'b', 'c', 'd', 'e', 'f'],
        status: 'unread',
        createdAt: new Date(),
      }),
    );
  });

  it('imageUrls must be a list', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'f7'), {
        authorUid: EMP_A.uid,
        message: '리스트 아님',
        imageUrls: 'https://evil.example.com/a.jpg',
        status: 'unread',
        createdAt: new Date(),
      }),
    );
  });

  it('anonymous (unauthenticated) cannot create feedback', async () => {
    const ctx = env.unauthenticatedContext();
    await assertFails(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'f4'), {
        authorUid: 'anon',
        message: 'x',
        status: 'unread',
        createdAt: new Date(),
      }),
    );
  });
});

// message 는 생성 트리거가 Gemini 프롬프트·Discord 알림에 그대로 싣는다. 상한이 없으면
// 문서 한도(1MB) 가까운 본문으로 호출당 비용을 키울 수 있었다. 화면 상한(2000자)과 맞춘다.
describe('feedbacks — message 길이 상한', () => {
  const create = (message: unknown) =>
    setDoc(doc(authed(env, EMP_A.uid, EMP_A.claims).firestore(), 'feedbacks', 'fm'), {
      authorUid: EMP_A.uid,
      message,
      organizationId: ORG_A,
      status: 'unread',
      createdAt: new Date(),
    });

  it('2000자까지는 허용', async () => {
    await assertSucceeds(create('가'.repeat(2000)));
  });

  it('2001자는 거부', async () => {
    await assertFails(create('가'.repeat(2001)));
  });

  it('문자열이 아닌 message 는 거부', async () => {
    await assertFails(create({ text: 'x' }));
  });

  it('message 없이 만들 수 없다', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'feedbacks', 'fm2'), {
        authorUid: EMP_A.uid,
        status: 'unread',
        createdAt: new Date(),
      }),
    );
  });
});

describe('feedbacks — read authorization', () => {
  const seedFeedback = async (id: string) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'feedbacks', id), {
        authorUid: EMP_A.uid,
        message: 'seed',
        status: 'unread',
        createdAt: new Date(),
      });
    });
  };

  it('author (non-superAdmin) CANNOT read feedbacks', async () => {
    await seedFeedback('fr1');
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(getDoc(doc(ctx.firestore(), 'feedbacks', 'fr1')));
  });

  it('superAdmin CAN read feedbacks', async () => {
    await seedFeedback('fr2');
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'feedbacks', 'fr2')));
  });
});

// 보안 점검 9번·13번 — 기관 소속자만, 자기 기관·자기 이메일로만, 칸마다 길이 제한
describe('feedbacks — 기관·이메일·칸 크기', () => {
  const base = { authorUid: EMP_A.uid, message: '의견', organizationId: ORG_A, status: 'unread' };
  const as = (claims: Record<string, unknown>) =>
    env.authenticatedContext(EMP_A.uid, { email: 'emp-a@example.com', ...claims });

  it('기관이 없는 계정은 만들 수 없다', async () => {
    await assertFails(
      setDoc(doc(as({}).firestore(), 'feedbacks', 'g1'), { ...base, organizationId: '' }),
    );
  });

  it('다른 기관인 척 만들 수 없다', async () => {
    await assertFails(
      setDoc(doc(as(EMP_A.claims).firestore(), 'feedbacks', 'g2'), { ...base, organizationId: 'org-B' }),
    );
  });

  it('남의 이메일을 적을 수 없다', async () => {
    await assertFails(
      setDoc(doc(as(EMP_A.claims).firestore(), 'feedbacks', 'g3'), { ...base, userEmail: 'boss@x.com' }),
    );
  });

  it('이름이 100자를 넘으면 거부된다', async () => {
    await assertFails(
      setDoc(doc(as(EMP_A.claims).firestore(), 'feedbacks', 'g4'), { ...base, userName: '가'.repeat(101) }),
    );
  });

  it('상태를 unread 가 아닌 값으로 만들 수 없다', async () => {
    await assertFails(
      setDoc(doc(as(EMP_A.claims).firestore(), 'feedbacks', 'g5'), { ...base, status: 'resolved' }),
    );
  });
});
