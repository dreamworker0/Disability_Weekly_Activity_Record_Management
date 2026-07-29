/**
 * cleanSecret — 시크릿 값 정규화 (BOM·앞뒤 공백 제거)
 *
 * Secret Manager 에 값을 **파일로 주입**하면 값 맨 앞에 BOM(U+FEFF) 이 섞여 들어간다.
 * (PowerShell 의 `Out-File`/`>`/`Set-Content` 기본 UTF-8 이 BOM 을 붙인다 —
 *  `firebase functions:secrets:set KEY < file.txt` 가 전형적인 경로)
 * 파일 끝 개행도 같은 식으로 값에 딸려 들어간다.
 *
 * 이런 값을 그대로 HTTP 헤더에 넣으면 undici 가 던진다:
 *   "Cannot convert argument to a ByteString because the character at index 0
 *    has a value of 65279 which is greater than 255."
 * 헤더가 아니어도(SMTP 인증·웹훅 URL) 인증 실패로 이어진다.
 *
 * ⚠️ 실제 사고: 2026-06-06 등록된 `GEMINI_API_KEY` 값이 이 상태여서
 * askAI·ocrDocument·generateFeedbackDraft·regenerateFeedbackDraft·
 * autoApproveOrgApplication 이 전부 실패했고, 호출부의 try/catch 에 먹혀
 * 2026-07-29 까지 아무도 모르는 **무음 장애**로 남아 있었다.
 * 시크릿을 다시 등록하는 것이 근본 해결이지만, 같은 실수가 반복돼도
 * 기능이 죽지 않도록 소비 지점에서 한 번 더 걷어낸다.
 */

/**
 * BOM(U+FEFF). 소스에 보이지 않는 문자를 리터럴로 박아두면 편집기·도구를 거치며
 * 조용히 유실되므로, 코드포인트로만 표기한다.
 */
const BOM = String.fromCharCode(0xfeff);

/** 시크릿 문자열에서 선행 BOM 과 앞뒤 공백을 제거한다. */
export function cleanSecret(value: string | undefined | null): string {
    let out = value ?? "";
    while (out.startsWith(BOM)) {
        out = out.slice(1);
    }
    // trim() 은 U+FEFF 도 공백으로 취급하므로 뒤쪽 BOM·개행까지 함께 정리된다.
    return out.trim();
}
