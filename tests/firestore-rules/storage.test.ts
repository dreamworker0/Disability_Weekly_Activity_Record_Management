/**
 * storage.rules 검증.
 *
 * 두 가지를 고정한다:
 *  1. `organizations/{orgId}/**` 는 **클라이언트 쓰기 불가**다. 예전 규칙은
 *     `isOrgMember(orgId)` 여서 그 기관 employee 가 superAdmin 이 심사하는 증빙
 *     (`uniqueNumberImage.jpg/pdf`)을 자기 파일로 교체할 수 있었다. 승인 우회는 아니지만
 *     (트리거는 onCreate 뿐) 증빙 위조·심사자료 오염이다. 실제 쓰기는 서버(Admin SDK)뿐이라
 *     닫아도 잃는 기능이 없다.
 *  2. `feedbacks/…` 는 **본인 폴더만** 쓸 수 있다.
 *
 * 이 파일은 storage 에뮬레이터를 요구한다 — `npm run test:rules:ci`(그리고 ci.yml)가
 * `--only firestore,storage` 로 띄운다.
 */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { getBytes, ref, uploadBytes } from 'firebase/storage';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { ADMIN_A, EMP_A, EMP_B, ORG_A, SUPER } from './setup';
import { firestoreEmulator, storageEmulator } from './emulatorHosts';

let env: RulesTestEnvironment;

/** 1x1 PNG 대용 — 규칙은 크기·contentType 만 보므로 내용은 상관없다. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const META = { contentType: 'image/png' };

const APPLICANT = { uid: 'applicant-1', claims: {} };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'storage-rules-test-' + Math.random().toString(36).slice(2, 8),
    storage: {
      rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8'),
      ...storageEmulator(),
    },
    // read 규칙이 firestore.get(organizations/{orgId}) 로 applicantUid 를 본다 —
    // 그 fallback 경로를 실제로 타려면 Firestore 도 함께 있어야 한다.
    firestore: {
      rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'),
      ...firestoreEmulator(),
    },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearStorage();
  await env.clearFirestore();
  // 신청자 fallback 이 참조하는 기관 문서
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'organizations', ORG_A), {
      name: '테스트 복지관',
      applicantUid: APPLICANT.uid,
      status: 'approved',
    });
  });
});

/** 규칙을 우회해 파일을 미리 심는다(교체 시도의 대상). */
const seedFile = async (path: string) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadBytes(ref(ctx.storage(), path), PNG, META);
  });
};

const authed = (uid: string, claims: Record<string, unknown>) =>
  env.authenticatedContext(uid, { role: claims.role, orgId: claims.orgId ?? null } as Record<string, unknown>);

const CERT = `organizations/${ORG_A}/uniqueNumberImage.png`;

describe('storage — organizations/** 는 클라이언트 쓰기 불가', () => {
  it('같은 기관 employee 가 증빙을 교체할 수 없다 (예전 구멍)', async () => {
    await seedFile(CERT);
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(uploadBytes(ref(ctx.storage(), CERT), PNG, META));
  });

  it('같은 기관 admin 도 쓸 수 없다 (정상 경로가 서버뿐이다)', async () => {
    const ctx = authed(ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(uploadBytes(ref(ctx.storage(), CERT), PNG, META));
  });

  it('신청자 본인도 쓸 수 없다 (submitOrgApplication 이 Admin SDK 로 올린다)', async () => {
    const ctx = authed(APPLICANT.uid, APPLICANT.claims);
    await assertFails(uploadBytes(ref(ctx.storage(), CERT), PNG, META));
  });

  it('superAdmin 도 클라이언트에서는 쓸 수 없다', async () => {
    const ctx = authed(SUPER.uid, SUPER.claims);
    await assertFails(uploadBytes(ref(ctx.storage(), CERT), PNG, META));
  });

  it('타 기관 멤버도 당연히 쓸 수 없다', async () => {
    const ctx = authed(EMP_B.uid, EMP_B.claims);
    await assertFails(uploadBytes(ref(ctx.storage(), CERT), PNG, META));
  });

  it('비로그인 쓰기도 거부된다', async () => {
    const ctx = env.unauthenticatedContext();
    await assertFails(uploadBytes(ref(ctx.storage(), CERT), PNG, META));
  });
});

describe('storage — organizations/** 읽기는 유지된다', () => {
  it('superAdmin 은 증빙을 읽는다 (승인 심사 화면)', async () => {
    await seedFile(CERT);
    const ctx = authed(SUPER.uid, SUPER.claims);
    await assertSucceeds(getBytes(ref(ctx.storage(), CERT)));
  });

  it('같은 기관 관리자는 읽는다', async () => {
    await seedFile(CERT);
    const ctx = authed(ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(getBytes(ref(ctx.storage(), CERT)));
  });

  // 보안 점검 17번 — 고유번호증 원본은 기관 관리 서류다
  it('같은 기관 직원은 읽을 수 없다', async () => {
    await seedFile(CERT);
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(getBytes(ref(ctx.storage(), CERT)));
  });

  // Storage 에뮬레이터는 storage.rules 안의 **크로스서비스 `firestore.get()` 을 구현하지
  // 않는다** — Firestore 에뮬레이터를 같은 프로젝트로 함께 띄우고 문서를 심어도
  // "storage.rules line [N]. Null value error." 로 평가가 실패한다(role 클레임을 줘도 같다).
  // 그래서 신청자 fallback 경로는 **에뮬레이터로 검증할 수 없다**. 이 규칙은 이 PR 에서
  // 손대지 않았으므로(read 는 그대로) 회귀 위험은 없지만, 자동 검증 공백으로 남는다.
  it.skip('신청자 본인은 claims 가 없어도 읽는다 (Firestore fallback — 에뮬레이터 미지원)', async () => {
    await seedFile(CERT);
    const ctx = authed(APPLICANT.uid, APPLICANT.claims);
    await assertSucceeds(getBytes(ref(ctx.storage(), CERT)));
  });

  // 위 fallback 이 평가되기 **전에** isSuperAdmin()/isOrgMember() 가 평가 예외를 내면 안 된다.
  // 예전 `request.auth.token.role` 직접 읽기는 클레임이 없는 사용자에서 예외를 냈고, `||` 로
  // 이어진 신청자 fallback 까지 통째로 거부됐다. 지금은 `.get(키, 기본값)` 이라 조용히 false 다.
  // (예외가 나면 아래는 거부가 아니라 **에러**로 끝나므로 assertFails 로는 구분되지 않아,
  //  '읽을 수 있는 사용자' 로 헬퍼가 정상 평가됨을 확인한다.)
  it('orgId 클레임이 없어도 헬퍼가 평가 예외를 내지 않는다 (기관 없는 superAdmin)', async () => {
    await seedFile(CERT);
    const ctx = env.authenticatedContext(SUPER.uid, { role: 'superAdmin' } as Record<string, unknown>);
    await assertSucceeds(getBytes(ref(ctx.storage(), CERT)));
  });

  it('타 기관 멤버는 읽을 수 없다 (테넌트 격리)', async () => {
    await seedFile(CERT);
    const ctx = authed(EMP_B.uid, EMP_B.claims);
    await assertFails(getBytes(ref(ctx.storage(), CERT)));
  });

  it('비로그인은 읽을 수 없다', async () => {
    await seedFile(CERT);
    const ctx = env.unauthenticatedContext();
    await assertFails(getBytes(ref(ctx.storage(), CERT)));
  });
});

describe('storage — feedbacks 사진은 기관 소속자만, 정해진 이름으로만 (보안 점검 9번)', () => {
  it('기관이 없는 계정은 본인 폴더라도 올릴 수 없다', async () => {
    const ctx = authed('stranger', {});
    await assertFails(
      uploadBytes(ref(ctx.storage(), 'feedbacks/stranger/1734000000000_0.jpg'), PNG, META),
    );
  });

  it('앱이 만들지 않는 파일 이름은 거부된다', async () => {
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(
      uploadBytes(ref(ctx.storage(), `feedbacks/${EMP_A.uid}/1.png`), PNG, META),
    );
    await assertFails(
      uploadBytes(ref(ctx.storage(), `feedbacks/${EMP_A.uid}/1734000000000_9.jpg`), PNG, META),
    );
  });

  it('같은 이름에 덮어쓸 수 없다', async () => {
    // 다른 테스트와 겹치지 않는 이름 — 이 파일은 테스트 사이에 Storage 를 비우지 않는다
    await seedFile(`feedbacks/${EMP_A.uid}/1734000000999_4.jpg`);
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(
      uploadBytes(ref(ctx.storage(), `feedbacks/${EMP_A.uid}/1734000000999_4.jpg`), PNG, META),
    );
  });
});

describe('storage — feedbacks 는 본인 폴더만', () => {
  it('본인 폴더에 이미지를 올릴 수 있다 (FeedbackForm 정상 경로)', async () => {
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertSucceeds(
      uploadBytes(ref(ctx.storage(), `feedbacks/${EMP_A.uid}/1734000000000_0.jpg`), PNG, META),
    );
  });

  it('남의 폴더에는 올릴 수 없다', async () => {
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(
      uploadBytes(ref(ctx.storage(), `feedbacks/${EMP_B.uid}/1734000000000_0.jpg`), PNG, META),
    );
  });

  it('남의 첨부는 읽을 수 없다 (superAdmin 만 열람)', async () => {
    await seedFile(`feedbacks/${EMP_B.uid}/1.png`);
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(getBytes(ref(ctx.storage(), `feedbacks/${EMP_B.uid}/1.png`)));
  });

  it('이미지가 아닌 파일은 거부된다', async () => {
    const ctx = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(
      uploadBytes(ref(ctx.storage(), `feedbacks/${EMP_A.uid}/x.html`), PNG, {
        contentType: 'text/html',
      }),
    );
  });

  // 보안 점검 9번 — 올리는 화면이 없는 경로라 쓰기를 닫았다
  it('OCR 신고 폴더는 본인 폴더라도 올릴 수 없다', async () => {
    const mine = authed(EMP_A.uid, EMP_A.claims);
    await assertFails(
      uploadBytes(ref(mine.storage(), `feedbacks/ocr-report/${EMP_A.uid}/1.png`), PNG, META),
    );
    await assertFails(
      uploadBytes(ref(mine.storage(), `feedbacks/ocr-report/${EMP_B.uid}/1.png`), PNG, META),
    );
  });
});
