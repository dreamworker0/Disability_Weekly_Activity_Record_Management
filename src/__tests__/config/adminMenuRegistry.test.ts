import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import {
  ADMIN_MENU_REGISTRY,
  ADMIN_MENU_GROUPS,
  ADMIN_MENU_BY_KEY,
  findMenuByPath,
  type AdminMenuKey,
} from '../../config/adminMenuRegistry';

describe('adminMenuRegistry — 메뉴 그룹 정합성', () => {
  it('모든 그룹 키는 레지스트리에 존재하는 메뉴를 가리킨다', () => {
    const registryKeys = new Set(ADMIN_MENU_REGISTRY.map(m => m.key));
    const unknown = ADMIN_MENU_GROUPS.flatMap(g => g.keys).filter(k => !registryKeys.has(k));
    expect(unknown).toEqual([]);
  });

  it('모든 레지스트리 메뉴는 정확히 하나의 그룹에 속한다 (고아/중복 없음)', () => {
    const groupedKeys = ADMIN_MENU_GROUPS.flatMap(g => g.keys);

    // 고아: 어느 그룹에도 없는 메뉴 → 사이드바에서 "기타"로 빠지므로 방지
    const grouped = new Set(groupedKeys);
    const orphans = ADMIN_MENU_REGISTRY.map(m => m.key).filter(k => !grouped.has(k));
    expect(orphans).toEqual([]);

    // 중복: 한 메뉴가 두 그룹에 동시에 들어가면 사이드바에 두 번 노출
    const seen = new Set<string>();
    const duplicates = groupedKeys.filter(k => (seen.has(k) ? true : (seen.add(k), false)));
    expect(duplicates).toEqual([]);
  });

  it('레지스트리 메뉴 key 는 서로 중복되지 않는다', () => {
    const keys = ADMIN_MENU_REGISTRY.map(m => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('ADMIN_MENU_BY_KEY 는 모든 메뉴를 key 로 색인한다', () => {
    expect(Object.keys(ADMIN_MENU_BY_KEY).length).toBe(ADMIN_MENU_REGISTRY.length);
    for (const m of ADMIN_MENU_REGISTRY) {
      expect(ADMIN_MENU_BY_KEY[m.key]).toBe(m);
    }
  });

  it('조회 전용(viewOnly) 플래그는 쓰기 동작이 없는 화면에만 붙는다', () => {
    // viewOnly 는 '읽기 전용 위임 배너를 띄우지 않는다'는 뜻이다. 편집 화면에 잘못 붙으면
    // 읽기 위임 직원이 경고 없이 저장을 시도하게 되므로, 그쪽에 붙는 것을 막는 게 핵심이다.
    const EDITING_MENUS: AdminMenuKey[] = [
      'beneficiaries', 'classMatching', 'dailyPlanTemplates', 'programs',
      'activityPlans', 'activityRecords', 'vouchers', 'monthlyActivityReport',
      'employees', 'payment', 'settings',
    ];
    for (const key of EDITING_MENUS) {
      expect(ADMIN_MENU_BY_KEY[key].viewOnly, `${key} 는 편집 화면이라 viewOnly 일 수 없다`).toBeFalsy();
    }

    // 현재 조회 전용으로 판단된 화면 (늘리려면 그 화면에 쓰기 동작이 없음을 확인한 뒤 함께 갱신)
    const viewOnly = ADMIN_MENU_REGISTRY.filter(m => m.viewOnly).map(m => m.key).sort();
    expect(viewOnly).toEqual(['analytics', 'dashboard']);
  });

  it('모든 메뉴는 /admin 하위 절대경로(to)를 가진다', () => {
    for (const m of ADMIN_MENU_REGISTRY) {
      expect(m.to.startsWith('/admin/')).toBe(true);
    }
  });

  it('모든 메뉴 경로에 실제 라우트가 선언돼 있다', () => {
    // 2026-08-03: 접속기록 점검 화면을 **라우터에 없는 컴포넌트**(LogManager)에 넣어
    // 사용자가 도달할 수 없었다. 레지스트리·그룹 정합성만 검사하고 라우트는 안 봐서
    // 통과했다 — 메뉴와 화면이 어긋나는 것을 여기서 잡는다.
    const layout = readFileSync('src/components/admin/AdminLayout.tsx', 'utf8');
    const declared = new Set(
      [...layout.matchAll(/<Route\s+path="([^"]+)"/g)].map(m => m[1]),
    );
    const missing = ADMIN_MENU_REGISTRY
      .map(m => ({ key: m.key, path: m.to.replace('/admin/', '') }))
      .filter(m => !declared.has(m.path))
      .map(m => `${m.key} → ${m.path}`);

    expect(missing).toEqual([]);
  });

  it('접속기록 점검 화면은 관리자 전용이다 (로그도 개인정보 — 보안 규칙과 같은 선)', () => {
    expect(ADMIN_MENU_BY_KEY.logs.alwaysAdminOnly).toBe(true);
  });
});

describe('findMenuByPath', () => {
  it('경로로 메뉴를 찾는다', () => {
    expect(findMenuByPath('/admin/beneficiaries')?.key).toBe('beneficiaries');
    expect(findMenuByPath('/admin/class-matching')?.key).toBe('classMatching');
  });

  it('접두사가 겹치는 경로를 혼동하지 않는다', () => {
    // '/admin/activity-plans' 가 '/admin/activity-records' 의 접두사는 아니지만,
    // 등록 순서대로 startsWith 를 쓰면 유사 경로에서 오판이 나기 쉬운 구간이다.
    expect(findMenuByPath('/admin/activity-plans')?.key).toBe('activityPlans');
    expect(findMenuByPath('/admin/activity-records')?.key).toBe('activityRecords');
    expect(findMenuByPath('/admin/daily-plan-templates')?.key).toBe('dailyPlanTemplates');
  });

  it('하위 경로에서도 부모 메뉴로 판정한다', () => {
    expect(findMenuByPath('/admin/beneficiaries/ben-1/detail')?.key).toBe('beneficiaries');
  });

  it('레지스트리에 없는 경로는 undefined', () => {
    expect(findMenuByPath('/admin/unknown-page')).toBeUndefined();
    expect(findMenuByPath('/employee')).toBeUndefined();
  });

  it('경로 구분자 경계에서만 매칭한다 (접두사만 같은 경로는 매칭 안 됨)', () => {
    // 단순 startsWith 라면 아래가 모두 엉뚱한 메뉴로 잡힌다.
    // 이 판정은 위임 직원의 라우트 접근 가드에도 쓰이므로 경계 검사가 중요하다.
    expect(findMenuByPath('/admin/beneficiaries-v2')).toBeUndefined();
    expect(findMenuByPath('/admin/programsNew')).toBeUndefined();
    expect(findMenuByPath('/admin/settings-backup')).toBeUndefined();
    // 반대로 하위 경로는 정상 매칭
    expect(findMenuByPath('/admin/programs/new')?.key).toBe('programs');
  });

  it('모든 등록 메뉴는 자기 경로로 자신을 찾는다 (접두사 충돌 회귀 방지)', () => {
    for (const m of ADMIN_MENU_REGISTRY) {
      expect(findMenuByPath(m.to)?.key).toBe(m.key);
    }
  });
});
