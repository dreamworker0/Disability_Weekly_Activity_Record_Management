/**
 * 바우처 결제 행의 날짜 키('YYYY-MM-DD')를 정규화한다.
 *
 * - `startTime` 이 엑셀 직렬 숫자(예: '45000.5')면 1899-12-30 기준으로 날짜를 환산한다.
 *   (임계값 20000 초과만 직렬 숫자로 간주 — 그 이하 숫자형 문자열은 날짜로 취급하지 않는다)
 * - 문자열 날짜면 앞 10자리에서 구분자(`/`, `.`)를 `-`로 통일한다.
 * - `startTime` 으로 유효한 'YYYY-MM-DD' 를 못 얻으면 `approvedAt`(승인일시) 앞 10자리로 폴백한다.
 *
 * VoucherVerificationTab 의 인라인 파싱 로직을 분리한 것으로 동작은 동일하다.
 */
export function resolveVoucherDateKey(startTime: string, approvedAt: string): string {
  let startDateStr = '';
  if (startTime) {
    const stStr = String(startTime).trim();
    const numVal = Number(stStr);
    // 엑셀 숫자 포맷인 경우 (예: 45000.123)
    if (!isNaN(numVal) && numVal > 20000) {
      const excelEpoch = new Date(Date.UTC(1899, 11, 30));
      const dt = new Date(excelEpoch.getTime() + numVal * 86400000);
      startDateStr = dt.toISOString().split('T')[0];
    } else {
      // 구분자를 '-'로 통일
      startDateStr = stStr.substring(0, 10).replace(/[\\/.]/g, '-');
    }
  }
  const isDate = /^\d{4}-\d{2}-\d{2}/.test(startDateStr);
  // startTime 파싱 실패 시 approvedAt 사용 (승인일시도 첫 10자리만 추출)
  return isDate ? startDateStr : (approvedAt ? approvedAt.substring(0, 10).replace(/[\\/.]/g, '-') : '');
}
