import {
  initializeTestEnvironment,
  RulesTestEnvironment,
  RulesTestContext,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { firestoreEmulator } from './emulatorHosts';

export const PROJECT_ID = 'rules-test-' + Math.random().toString(36).slice(2, 8);

export async function createTestEnv(): Promise<RulesTestEnvironment> {
  return await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'),
      // emulators:exec 가 넘긴 실제 주소(CI 는 전용 포트 대역) — 없으면 8080
      ...firestoreEmulator(),
    },
  });
}

type Claims = {
  role?: 'superAdmin' | 'admin' | 'employee';
  orgId?: string | null;
};

export function authed(
  env: RulesTestEnvironment,
  uid: string,
  claims: Claims = {},
): RulesTestContext {
  return env.authenticatedContext(uid, {
    role: claims.role,
    orgId: claims.orgId ?? null,
  } as Record<string, unknown>);
}

export function anon(env: RulesTestEnvironment): RulesTestContext {
  return env.unauthenticatedContext();
}

export const ORG_A = 'org-A';
export const ORG_B = 'org-B';

export const ADMIN_A = { uid: 'admin-A', claims: { role: 'admin' as const, orgId: ORG_A } };
export const EMP_A = { uid: 'emp-A', claims: { role: 'employee' as const, orgId: ORG_A } };
export const ADMIN_B = { uid: 'admin-B', claims: { role: 'admin' as const, orgId: ORG_B } };
export const EMP_B = { uid: 'emp-B', claims: { role: 'employee' as const, orgId: ORG_B } };
export const SUPER = { uid: 'super-1', claims: { role: 'superAdmin' as const } };
