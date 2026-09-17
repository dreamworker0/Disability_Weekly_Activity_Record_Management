/**
 * firebase.json 의 보안 헤더 회귀 방지.
 *
 * CSP·HSTS 같은 헤더는 **없어도 앱이 정상으로 보인다**. 그래서 리팩터나 병합 과정에서 한 줄이
 * 사라져도 아무 테스트도 실패하지 않고, 프로덕션에서만 조용히 보호가 꺼진다. 이 파일은 그
 * 침묵을 없앤다 — 각 항목에 "왜 있는가" 를 함께 남겨, 지우려는 사람이 근거를 보고 판단하게 한다.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

const firebaseJson = JSON.parse(
  readFileSync(resolve(__dirname, '../../firebase.json'), 'utf8'),
) as { hosting: { headers: HeaderRule[] } };

/** 모든 경로(`**`)에 적용되는 헤더 집합. */
const globalHeaders = new Map(
  (firebaseJson.hosting.headers.find(h => h.source === '**')?.headers ?? [])
    .map(h => [h.key, h.value] as const),
);

const csp = globalHeaders.get('Content-Security-Policy') ?? '';

/** CSP 디렉티브 하나의 값 목록. */
function directive(name: string): string[] {
  const found = csp.split(';').map(s => s.trim()).find(s => s === name || s.startsWith(`${name} `));
  if (!found) return [];
  return found.split(/\s+/).slice(1);
}

describe('firebase.json — 전역 보안 헤더', () => {
  it.each([
    // [헤더, 왜 있는가]
    ['Content-Security-Policy', 'XSS·데이터 유출 1차 방어'],
    ['Strict-Transport-Security', '평문 다운그레이드 차단'],
    ['X-Content-Type-Options', 'MIME 스니핑 차단'],
    ['X-Frame-Options', '클릭재킹 차단(구형 브라우저 — CSP frame-ancestors 와 이중)'],
    ['Referrer-Policy', '외부로 전체 URL(문서 id 포함) 유출 차단'],
    ['Cross-Origin-Opener-Policy', 'Google 로그인 팝업 유지하면서 크로스오리진 창 참조 차단'],
    ['Permissions-Policy', '쓰지 않는 강력 기능(마이크·위치)을 문서 단위로 끈다'],
  ])('%s 가 설정되어 있다 — %s', (key) => {
    expect(globalHeaders.get(key)).toBeTruthy();
  });

  it('HSTS 는 1년 + includeSubDomains 다', () => {
    expect(globalHeaders.get('Strict-Transport-Security')).toContain('max-age=31536000');
    expect(globalHeaders.get('Strict-Transport-Security')).toContain('includeSubDomains');
  });

  it('Permissions-Policy 가 마이크·위치를 완전히 끈다', () => {
    // 앱에 getUserMedia·geolocation 사용처가 없다(전수 확인). 나중에 생기면 이 테스트가
    // 먼저 걸려 "정말 필요한가" 를 묻게 된다.
    const pp = globalHeaders.get('Permissions-Policy') ?? '';
    expect(pp).toContain('microphone=()');
    expect(pp).toContain('geolocation=()');
    // 카메라는 파일 선택 UI 경로가 있어 same-origin 만 허용한다.
    expect(pp).toContain('camera=(self)');
  });
});

describe('CSP — 지켜야 하는 디렉티브', () => {
  it("script-src 에 'unsafe-inline'·'unsafe-eval' 이 없다", () => {
    // 인라인 테마 스크립트는 해시로 고정되어 있다. 여기에 unsafe-* 가 들어오면
    // CSP 가 XSS 방어로서 의미를 잃는다.
    expect(directive('script-src')).not.toContain("'unsafe-inline'");
    expect(directive('script-src')).not.toContain("'unsafe-eval'");
    expect(directive('script-src').some(v => v.startsWith("'sha256-"))).toBe(true);
  });

  it("object-src 'none' · base-uri 'self' · form-action 'self'", () => {
    expect(directive('object-src')).toEqual(["'none'"]);
    expect(directive('base-uri')).toEqual(["'self'"]);
    expect(directive('form-action')).toEqual(["'self'"]);
  });

  it("frame-ancestors 'self' — 이 앱을 남의 페이지에 끼워 넣을 수 없다", () => {
    // X-Frame-Options 는 구형 브라우저용이고, 현대 브라우저는 이쪽을 본다.
    // 없으면 X-Frame-Options 만 남아 일부 브라우저에서 iframe 삽입이 가능하다.
    expect(directive('frame-ancestors')).toEqual(["'self'"]);
  });

  it("default-src 'self' — 명시하지 않은 리소스 종류는 자기 출처만", () => {
    expect(directive('default-src')).toEqual(["'self'"]);
  });

  it('report-uri 가 살아 있다 (위반을 알 수 있어야 한다)', () => {
    expect(directive('report-uri')[0]).toContain('sentry.io');
  });

  /**
   * 2026-09-17: 기관 위치 지도의 타일이 프로덕션에서 한 장도 뜨지 않았다.
   *
   * `img-src` 에 `https:` 가 있어서 "이미지는 허용되니 CSP 문제는 아니다"로 판단하기 쉬운데,
   * **서비스워커가 타일 요청을 가로채 `fetch()` 로 다시 던진다**(sw.ts 의 map-tiles-cache
   * 런타임 캐싱). `fetch()` 는 `img-src` 가 아니라 **`connect-src`** 의 통제를 받으므로,
   * 여기에 타일 도메인이 없으면 SW 안에서 차단되고 Workbox 가 `no-response` 로 끝나
   * 이미지가 실패한다. 지도만 조용히 비어 보이고 다른 기능은 멀쩡하다.
   *
   * 하드 리프레시(Ctrl+Shift+R)는 SW 를 우회하므로 그때만 지도가 나와서 진단을 더 헷갈리게
   * 만든다 — "가끔 된다"는 제보가 오면 이 조합을 먼저 의심한다.
   */
  it('connect-src 에 지도 타일 도메인이 있다 — 서비스워커가 fetch 로 타일을 받는다', () => {
    expect(directive('connect-src')).toContain('https://*.tile.openstreetmap.org');
  });
});
