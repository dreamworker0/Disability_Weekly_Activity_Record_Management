/**
 * organizations 서브컬렉션의 감사 로그·설정 규칙.
 *
 * 세 가지를 고정한다:
 *  1. `employeeStatusLogs` 는 **쓰기 후 불변**이다. 예전에는 `allow write` 라 update·delete 가
 *     함께 열려 있었다 — 상태를 바꾼 그 admin 이 자기 흔적을 고치거나 지울 수 있으면 로그가 아니다.
 *  2. 두 감사 로그 모두 **행위자(changedByUid)가 토큰과 일치**해야 한다. 위조 가능한 행위자는
 *     없는 것만 못하다.
 *     읽기는 기관 admin·superAdmin 만이다 — 대상 직원·처리자 이메일과 퇴사·휴직 사유가 들어 있다.
 *  3. `customHolidays` read 에 `isSuperAdmin()` 이 빠져 있었다(형제 서브컬렉션은 모두 갖고 있고
 *     write 는 이미 허용해, "쓸 수는 있는데 읽을 수는 없는" 비대칭이었다).
 */
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { ADMIN_A, ADMIN_B, EMP_A, ORG_A, SUPER, authed, createTestEnv } from './setup';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createTestEnv();
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  // employeeMenuPermissions 를 보는 헬퍼(canWriteMenu)가 참조하는 기관 문서
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'organizations', ORG_A), {
      name: '테스트 복지관',
      status: 'approved',
      employeeMenuPermissions: {},
    });
  });
});

const seedLog = async (col: string, id: string, data: Record<string, unknown>) => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'organizations', ORG_A, col, id), data);
  });
};

const logRef = (ctx: ReturnType<typeof authed>, col: string, id: string) =>
  doc(ctx.firestore(), 'organizations', ORG_A, col, id);

describe('employeeStatusLogs — 쓰기 후 불변 + 행위자 고정', () => {
  const payload = (changedByUid: string) => ({
    employeeId: 'emp-1',
    employeeName: '홍길동',
    previousStatus: 'active',
    newStatus: 'on_leave',
    changedByUid,
    changedByName: '관리자',
    timestamp: new Date(),
  });

  it('admin 은 자기 이름으로 로그를 남길 수 있다 (정상 경로)', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(setDoc(logRef(ctx, 'employeeStatusLogs', 'l1'), payload(ADMIN_A.uid)));
  });

  it('admin 이 남의 이름(changedByUid)으로 남길 수 없다', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(setDoc(logRef(ctx, 'employeeStatusLogs', 'l2'), payload('someone-else')));
  });

  it('admin 이 기록된 로그를 수정할 수 없다 (예전 구멍)', async () => {
    await seedLog('employeeStatusLogs', 'l3', payload(ADMIN_A.uid));
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(updateDoc(logRef(ctx, 'employeeStatusLogs', 'l3'), { newStatus: 'active' }));
  });

  it('admin 이 기록된 로그를 지울 수 없다 (예전 구멍)', async () => {
    await seedLog('employeeStatusLogs', 'l4', payload(ADMIN_A.uid));
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(deleteDoc(logRef(ctx, 'employeeStatusLogs', 'l4')));
  });

  it('superAdmin 도 클라이언트에서는 지울 수 없다 (법정 보관 기록)', async () => {
    await seedLog('employeeStatusLogs', 'l5', payload(ADMIN_A.uid));
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(deleteDoc(logRef(ctx, 'employeeStatusLogs', 'l5')));
  });

  it('employee 는 남길 수 없다', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(setDoc(logRef(ctx, 'employeeStatusLogs', 'l6'), payload(EMP_A.uid)));
  });

  it('타 기관 admin 은 남길 수 없다', async () => {
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(setDoc(logRef(ctx, 'employeeStatusLogs', 'l7'), payload(ADMIN_B.uid)));
  });

  // 예전에는 '기관 멤버는 읽을 수 있다'(employee 허용)로 고정돼 있었다. 로그에 동료 이메일과
  // 퇴사·휴직 사유가 들어 있어 users 연락처 차단(role-based-access §1.2)의 우회 경로였다.
  // 앱에는 이 로그를 읽는 코드가 없다.
  it('employee 는 읽을 수 없다 — 동료 이메일·퇴사 사유 우회 경로 차단', async () => {
    await seedLog('employeeStatusLogs', 'l8', payload(ADMIN_A.uid));
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(getDoc(logRef(ctx, 'employeeStatusLogs', 'l8')));
  });

  it('employee 는 목록도 조회할 수 없다', async () => {
    await seedLog('employeeStatusLogs', 'l8', payload(ADMIN_A.uid));
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(getDocs(collection(ctx.firestore(), 'organizations', ORG_A, 'employeeStatusLogs')));
  });

  it('같은 기관 admin 은 읽을 수 있다', async () => {
    await seedLog('employeeStatusLogs', 'l8', payload(ADMIN_A.uid));
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(getDoc(logRef(ctx, 'employeeStatusLogs', 'l8')));
    await assertSucceeds(getDocs(collection(ctx.firestore(), 'organizations', ORG_A, 'employeeStatusLogs')));
  });

  it('타 기관 admin 은 읽을 수 없다', async () => {
    await seedLog('employeeStatusLogs', 'l8', payload(ADMIN_A.uid));
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(getDoc(logRef(ctx, 'employeeStatusLogs', 'l8')));
  });

  it('superAdmin 은 읽을 수 있다', async () => {
    await seedLog('employeeStatusLogs', 'l8', payload(ADMIN_A.uid));
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(getDoc(logRef(ctx, 'employeeStatusLogs', 'l8')));
  });
});

describe('programChangeLogs — 행위자 고정', () => {
  const payload = (changedByUid: string) => ({
    date: '2026-09-05',
    yearMonth: '2026-09',
    group: 'C반',
    timeSlots: ['1'],
    newProgram: '요리활동',
    reason: '강사 사정',
    affectedCount: 3,
    changedByUid,
    changedByName: '관리자',
    timestamp: new Date(),
  });

  it('admin 은 자기 이름으로 남길 수 있다 (정상 경로)', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertSucceeds(setDoc(logRef(ctx, 'programChangeLogs', 'p1'), payload(ADMIN_A.uid)));
  });

  it('admin 이 남의 이름으로 남길 수 없다 (예전 구멍)', async () => {
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(setDoc(logRef(ctx, 'programChangeLogs', 'p2'), payload('someone-else')));
  });

  it('기록된 로그는 여전히 불변이다', async () => {
    await seedLog('programChangeLogs', 'p3', payload(ADMIN_A.uid));
    const ctx = authed(env, ADMIN_A.uid, ADMIN_A.claims);
    await assertFails(updateDoc(logRef(ctx, 'programChangeLogs', 'p3'), { reason: '바뀜' }));
    await assertFails(deleteDoc(logRef(ctx, 'programChangeLogs', 'p3')));
  });
});

describe('customHolidays — superAdmin read', () => {
  beforeEach(async () => {
    await seedLog('customHolidays', 'h1', { date: '2026-09-05', name: '기관 창립일' });
  });

  it('superAdmin 이 읽을 수 있다 (형제 서브컬렉션과 동일 — 예전에 누락)', async () => {
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(getDoc(logRef(ctx, 'customHolidays', 'h1')));
  });

  it('기관 멤버는 계속 읽을 수 있다', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertSucceeds(getDoc(logRef(ctx, 'customHolidays', 'h1')));
  });

  it('타 기관 admin 은 읽을 수 없다', async () => {
    const ctx = authed(env, ADMIN_B.uid, ADMIN_B.claims);
    await assertFails(getDoc(logRef(ctx, 'customHolidays', 'h1')));
  });
});

describe('orgApplications — 레거시, 생성 차단', () => {
  it('로그인 사용자가 새 신청 문서를 만들 수 없다 (쓰기 경로 없음)', async () => {
    const ctx = authed(env, EMP_A.uid, EMP_A.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'orgApplications', 'a1'), {
        applicantEmail: `${EMP_A.uid}@example.com`,
        name: '아무 기관',
      }),
    );
  });

  it('superAdmin 도 클라이언트에서는 만들 수 없다', async () => {
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertFails(
      setDoc(doc(ctx.firestore(), 'orgApplications', 'a2'), { applicantEmail: 'x@y.z' }),
    );
  });

  it('과거 데이터 읽기는 유지된다 (superAdmin)', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'orgApplications', 'a3'), {
        applicantEmail: 'old@example.com',
        status: 'pending',
      });
    });
    const ctx = authed(env, SUPER.uid, SUPER.claims);
    await assertSucceeds(getDoc(doc(ctx.firestore(), 'orgApplications', 'a3')));
  });
});
