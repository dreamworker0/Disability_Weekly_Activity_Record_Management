/**
 * 「잠깐 기다리면 풀리는」 Firestore 읽기 실패인가.
 *
 * ## 왜 필요한가
 * 2026-11-30 프로덕션: 화면을 켜 둔 채 잠들었던 안드로이드 기기가 깨어나는 순간, Firestore
 * 연결이 끊기고 ID 토큰 갱신이 네트워크 오류로 재시도되는 몇 초 사이에 나간 읽기가 전부
 * `permission-denied` 를 받았다. 활동계획·활동기록 델타 동기화와 월 데이터 프리페치가 각각
 * Sentry warning 을 남겼고, 컬렉션·월이 메시지에 들어가 있어 매달 새 이슈·재발 메일이 왔다.
 * 사용자 화면은 대시보드의 토큰 갱신 재시도(`useAdminDashboardData`)로 정상이었다.
 *
 * ## 어디에만 쓰는가
 * **실패해도 뒤에 더 나은 경로가 있는 곳**에서만 Sentry 보고를 건너뛰는 데 쓴다.
 * - 델타 동기화 → 바로 전체 페치로 폴백하고, 그것마저 실패하면 호출 측이 보고한다.
 * - 프리페치 → 최선 노력일 뿐이고, 실제 메뉴 진입 로딩이 자기 실패를 보고한다.
 *
 * 최종 로딩 경로의 catch 에서는 쓰지 않는다. `permission-denied` 가 계속 나는 것은 rules
 * 회귀일 수 있으므로, 마지막 경로에서는 반드시 보여야 한다.
 */
const TRANSIENT_READ_CODES = new Set([
  // 토큰 만료~갱신 사이의 공백 (재시작·절전 복귀 직후)
  'permission-denied',
  'unauthenticated',
  // 네트워크·서버 측 일시 장애
  'unavailable',
  'deadline-exceeded',
  'aborted',
  'cancelled',
]);

export function isTransientReadError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code !== 'string') return false;
  // Firestore 는 'permission-denied', 일부 래퍼는 'firestore/permission-denied' 형태로 준다
  return TRANSIENT_READ_CODES.has(code.slice(code.lastIndexOf('/') + 1));
}
