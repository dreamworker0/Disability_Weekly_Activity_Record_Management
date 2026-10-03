/**
 * escapeHtml — 메일 HTML 본문에 사용자 입력을 넣기 전에 쓰는 이스케이프 헬퍼
 *
 * 기관명·신청자명·이메일·전화번호는 신청자가 마음대로 적는 값이다. 이스케이프 없이
 * 템플릿 리터럴로 HTML 에 넣으면 `<a href="https://evil/login">신청 관리 페이지로 이동</a>`
 * 같은 입력이 공식 발신자 명의 메일 안의 진짜 링크·버튼으로 렌더된다(운영자 대상 피싱).
 * 텍스트 노드와 따옴표로 감싼 속성값 양쪽에 안전하도록 & < > " ' 다섯 글자를 모두 바꾼다.
 */
const HTML_ESCAPES: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
};

/** null·undefined 는 빈 문자열, 그 밖의 값은 문자열로 바꾼 뒤 이스케이프한다. */
export function escapeHtml(value: unknown): string {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}
