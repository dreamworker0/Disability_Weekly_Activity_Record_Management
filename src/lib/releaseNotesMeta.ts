/**
 * releaseNotesMeta — 업데이트 소식의 "최신 날짜"만 담는 초경량 모듈.
 *
 * 로그인 후 화면의 '새 소식' 배지는 최신 릴리스 날짜 하나만 알면 된다.
 * 그 판단을 위해 releaseNotes.ts 전체(릴리스가 쌓일수록 계속 커진다)를 앱 번들에
 * 끌어들이지 않으려고 상수만 분리했다. 본문은 배지를 눌렀을 때 lazy 로 받는다.
 *
 * ⚠️ RELEASE_NOTES 맨 앞 항목을 추가/수정하면 이 값도 같이 고쳐야 한다.
 *    어긋나면 `src/__tests__/lib/releaseNotesMeta.test.ts` 가 CI 에서 잡는다.
 */
export const LATEST_RELEASE_DATE = '2026-08-13';
