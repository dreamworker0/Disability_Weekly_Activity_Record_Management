/**
 * 재도입 금지 목록(`.agent/rules/do-not-reintroduce.md`)의 기계 집행.
 *
 * ## 왜 이 파일이 있는가
 *
 * R 목록은 **장애·비용·보안 사고로 제거된 것들**의 기록인데, 대부분이 산문으로만 남아 있었다.
 * 산문 규칙은 그것을 읽은 사람에게만 작동한다 — 실제 사례:
 *
 *  - 2026-07 광범위 리팩터가 "정리" 명목으로 R4(`minInstances: 1`)를 되살려 Cloud Run
 *    상시 워밍 비용이 그대로 부활했다.
 *  - 문서 지침 자체가 `react-hot-toast`(R11)를 권하고 있어 32곳이 **무음 no-op** 인 채로
 *    방치됐다(저장 성공·실패 알림이 전혀 뜨지 않았다).
 *
 * import 로 잡히는 것(R1·R6·R11)은 `eslint.config.js` 의 `no-restricted-imports` 가 막고,
 * 그 밖의 "값·파일 존재" 형태는 여기서 단정한다. **각 단정에 R 번호를 주석으로 달아 두어**
 * 표와 테스트가 함께 드리프트하게 한다 — 표에서 항목을 지우면 여기도 지워야 눈에 띈다.
 *
 * 이 테스트가 실패하면 "테스트를 고칠" 것이 아니라 **왜 되살렸는지**를 먼저 확인한다.
 * 전제가 정말 바뀌었다면 표의 그 행에 해제 사유·날짜를 남기고(운영 원칙 참고) 여기도 함께 지운다.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

const root = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8');
const readJson = (rel: string) => JSON.parse(read(rel)) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const rootPkg = readJson('package.json');
const functionsPkg = readJson('functions/package.json');

const allDeps = (pkg: typeof rootPkg) => ({
  ...(pkg.dependencies ?? {}),
  ...(pkg.devDependencies ?? {}),
});

describe('의존성 — 되살아나면 안 되는 패키지', () => {
  it.each([
    // [패키지, R번호, 제거 사유 요약]
    ['html2canvas', 'R1', '비트맵 PDF 수십 MB · oklch 색 깨짐 · rowSpan 잘림 → 네이티브 인쇄'],
    ['html2pdf.js', 'R1', '위와 같음'],
    ['react-hot-toast', 'R11', '<Toaster/> 미마운트로 무음 no-op → useToast()/lib/notify'],
    ['xlsx', 'R6', 'SheetJS npm 발행 중단(보안 패치 없음) → @e965/xlsx 미러'],
  ])('루트에 %s 가 없다 (%s — %s)', (name) => {
    expect(allDeps(rootPkg)).not.toHaveProperty(name);
  });

  it('functions 에 googleapis 가 없다 (R7 — 미사용 전이 취약점·번들 비대)', () => {
    // 필요하면 개별 @google-cloud/* 클라이언트만 추가한다.
    expect(allDeps(functionsPkg)).not.toHaveProperty('googleapis');
  });

  it('functions 의 firebase-admin 은 v13 대다 (R5 — firebase-functions peer 상한)', () => {
    // 루트(devDependencies)는 14 가능하다 — peer 충돌이 없다. functions 만 제약이다.
    const version = allDeps(functionsPkg)['firebase-admin'];
    expect(version).toBeDefined();
    expect(version).toMatch(/^\^?13\./);
  });

  it('@e965/xlsx 미러를 쓰고 있다 (R6 의 대안이 살아 있는지)', () => {
    expect(allDeps(rootPkg)).toHaveProperty('@e965/xlsx');
  });
});

describe('빌드·런타임 설정 — 사고로 되돌린 값', () => {
  it('vite-plugin-pwa 에 includeAssets 가 없다 (R2 — SW 중복 프리캐시 리비전 장애)', () => {
    // 2026-06-12 SW 평가 실패 장애. globPatterns 가 이미 svg·png 를 프리캐시한다.
    const vite = read('vite.config.js');
    expect(vite).not.toMatch(/^\s*includeAssets\s*:/m);
  });

  it('ocrDocument 가 minInstances: 0 이다 (R4 — 월 청구액 87.5% 를 먹던 상시 워밍)', () => {
    const src = read('functions/src/api/ocrDocument.ts');
    expect(src).toMatch(/minInstances:\s*0/);
    expect(src).not.toMatch(/minInstances:\s*[1-9]/);
  });

  it('대시보드 스케줄이 every 6 hours 다 (R8 — 시간당 풀스캔이 읽기 폭증 주범이었다)', () => {
    // 실시간성이 필요하면 빈도를 올리지 말고 델타 캐시(ADR-0005)로 설계한다.
    expect(read('functions/src/scheduler/computeDashboardStatsScheduler.ts'))
      .toMatch(/schedule:\s*"every 6 hours"/);
  });

  it('Firestore 강제 롱 폴링을 쓰지 않는다 (R3 — WebChannel 정상 환경에서 성능 저하)', () => {
    expect(read('src/lib/firebase.ts')).not.toContain('experimentalForceLongPolling');
  });
});

describe('죽은 코드가 되살아나지 않았다', () => {
  it('src/lib/firestore/groups.ts 가 없다 (R12 — 호출부 0인 죽은 모듈)', () => {
    // deleteGroup 이 참조 검사 없는 맨 삭제라, 살아나면 ADR-0013 이 막은 고아를 만든다.
    // 실제 '반'은 organizations.beneficiaryGroups + classMatchings.group 으로 돌아간다.
    expect(existsSync(resolve(root, 'src/lib/firestore/groups.ts'))).toBe(false);
    expect(existsSync(resolve(root, 'src/types/group.ts'))).toBe(false);
  });

  it('클라이언트에 초대코드 생성 함수가 없다 (R15 — Math.random·중복검사 없음)', () => {
    // 발급은 서버 한 곳(functions/src/utils/inviteCode.ts)뿐이다.
    // `\b` 앞이 단어문자면 경계가 아니므로 `regenerateInviteCode`(서버 콜러블 래퍼, 정상)는
    // 걸리지 않는다 — 여기서 막는 것은 **클라이언트가 값을 만드는** 정의뿐이다.
    const hits = grepSrc(/\b(?:function|const|let|var)\s+generateInviteCode\b/);
    expect(hits).toEqual([]);
  });

  it('미활성 기관 리마인드 알림톡이 없다 (R16 — 발송량 0건, 기능 자체를 쓰지 않기로 함)', () => {
    const hits = grepFunctions(/sendInactiveOrgAlimtalkScheduled|sendReminderAlimtalk|sendBulkReminder/);
    expect(hits).toEqual([]);
  });
});

describe('rules — 닫아 둔 쓰기 경로', () => {
  it('storage.rules 의 organizations/** write 가 닫혀 있다 (R17 — 증빙 위조)', () => {
    // 실제 쓰기는 submitOrgApplication·cleanupCertificateImages 둘뿐이고 양쪽 다 Admin SDK 라
    // 이 규칙을 통과하지 않는다. 클라이언트 정상 경로가 없다.
    const rules = read('storage.rules');
    const start = rules.indexOf('match /organizations/');
    // 다음 match 블록 직전까지를 이 블록으로 본다(중괄호 세기 대신 — 규칙 파일이 평평하다).
    const end = rules.indexOf('match /feedbacks', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(rules.slice(start, end)).toMatch(/allow write:\s*if\s+false\s*;/);
  });
});

// ── 헬퍼 ──────────────────────────────────────────────────────────────────
// 파일을 다 읽는 대신 필요한 트리만 훑는다(테스트 시간 유지).

function walk(dir: string, out: string[] = []): string[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readdirSync } = require('fs') as typeof import('fs');
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const p = resolve(dir, d.name);
    if (d.isDirectory()) {
      if (d.name === 'node_modules' || d.name === '__tests__') continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(d.name)) {
      out.push(p);
    }
  }
  return out;
}

/** `src/` 에서 패턴에 걸리는 파일 목록(저장소 상대경로). */
function grepSrc(re: RegExp): string[] {
  return walk(resolve(root, 'src'))
    .filter((f) => re.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(root.length + 1).replace(/\\/g, '/'));
}

/** `functions/src/` 에서 패턴에 걸리는 파일 목록. */
function grepFunctions(re: RegExp): string[] {
  return walk(resolve(root, 'functions/src'))
    .filter((f) => re.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(root.length + 1).replace(/\\/g, '/'));
}
