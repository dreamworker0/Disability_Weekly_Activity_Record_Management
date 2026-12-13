/**
 * PaymentFail — 결제 실패 안내 페이지
 *
 * 결제위젯 결제 요청 실패 시 리다이렉트되는 페이지.
 * 쿼리 파라미터의 에러 코드에 맞춰 정해 둔 안내 문구를 보여 준다(주소의 message 는 쓰지 않는다).
 */
import { useSearchParams, useNavigate } from 'react-router-dom';
import { XCircle } from 'lucide-react';

/**
 * 주소에 실려 온 문구는 보여 주지 않는다 — 누구나 `?message=환불은 010-…로 문의` 같은 링크를 만들어
 * 우리 도메인에 낚시 문구를 띄울 수 있었고, 잘못된 % 인코딩이면 decodeURIComponent 가 던져
 * 화면이 깨졌다(보안 점검 15번). 알려진 코드만 정해 둔 문구로 바꾸고 나머지는 공통 문구를 쓴다.
 */
const FAIL_MESSAGES: Record<string, string> = {
  PAY_PROCESS_CANCELED: '결제를 취소했습니다.',
  PAY_PROCESS_ABORTED: '결제가 중단되었습니다. 잠시 후 다시 시도해 주세요.',
  REJECT_CARD_COMPANY: '카드사에서 결제를 거절했습니다. 카드 정보나 한도를 확인해 주세요.',
  INVALID_CARD_EXPIRATION: '카드 유효기간을 확인해 주세요.',
  EXCEED_MAX_DAILY_PAYMENT_COUNT: '하루 결제 가능 횟수를 넘었습니다.',
  EXCEED_MAX_PAYMENT_AMOUNT: '결제 가능 금액을 넘었습니다.',
};
const DEFAULT_FAIL_MESSAGE = '결제 처리 중 문제가 발생했습니다.';

/** 에러 코드는 영문 대문자·숫자·밑줄만 보여 준다 — 임의 문구를 코드 칸에 싣지 못하게 */
function safeErrorCode(raw: string | null): string {
  return raw && /^[A-Z0-9_]{1,60}$/.test(raw) ? raw : 'UNKNOWN_ERROR';
}

export default function PaymentFail() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const errorCode = safeErrorCode(searchParams.get('code'));
  const errorMessage = FAIL_MESSAGES[errorCode] ?? DEFAULT_FAIL_MESSAGE;

  return (
    <div className="min-h-screen bg-surface-50 dark:bg-surface-900 flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white dark:bg-surface-800 rounded-2xl p-8 shadow-lg border border-surface-200 dark:border-surface-700 text-center space-y-6">
        {/* 아이콘 */}
        <div className="w-16 h-16 mx-auto rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
          <XCircle size={40} className="text-red-600 dark:text-red-400" />
        </div>

        {/* 메시지 */}
        <h2 className="text-xl font-bold text-surface-900 dark:text-surface-100">
          결제에 실패했습니다
        </h2>
        <p className="text-surface-500 dark:text-surface-400">
          {errorMessage}
        </p>

        {/* 에러 코드 */}
        <div className="bg-surface-50 dark:bg-surface-700/50 rounded-xl px-4 py-3">
          <p className="text-xs text-surface-500 dark:text-surface-400">에러 코드</p>
          <p className="text-sm font-mono text-surface-700 dark:text-surface-300">
            {errorCode}
          </p>
        </div>

        {/* 버튼 */}
        <div className="flex gap-3">
          <button
            onClick={() => navigate('/')}
            className="flex-1 py-3 rounded-xl font-semibold transition-colors
              bg-surface-100 hover:bg-surface-200 text-surface-700
              dark:bg-surface-700 dark:hover:bg-surface-600 dark:text-surface-200"
          >
            홈으로
          </button>
          <button
            onClick={() => navigate('/payment')}
            className="flex-1 py-3 rounded-xl font-semibold transition-colors
              bg-blue-600 hover:bg-blue-700 text-white
              dark:bg-blue-500 dark:hover:bg-blue-600"
          >
            다시 시도
          </button>
        </div>
      </div>
    </div>
  );
}
