/**
 * PaymentPage — 토스페이먼츠 API 개별 연동 V2 결제 페이지
 *
 * test_ck_... 키를 사용하는 API 개별 연동 방식.
 * 결제위젯(widgets)이 아닌 payment() 메서드로 직접 결제를 요청한다.
 * - 결제 성공 시 /payment/success 로 리다이렉트
 * - 결제 실패 시 /payment/fail 로 리다이렉트
 *
 * 무료 이용 기간(~2026-12-31)에는 결제 수단·결제 버튼 대신 안내 패널을 보여준다.
 * 실제 차단은 서버(createOrder)가 하며, 여기 가드는 불필요한 호출을 줄이기 위한 것이다.
 */
import { useEffect, useRef, useState } from 'react';
import { logger } from '../../lib/logger';
import { useAuth } from '../../hooks/useAuth';
import { useBeneficiaries } from '../../hooks/firestore/useBeneficiaries';
import { ArrowLeft, CreditCard, Building2, Smartphone, Users, Gift } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { callWithTokenRefresh } from '../../lib/callable';
import { useToast } from '../../hooks/useToast';
import {
  UNIT_PRICE_PER_BENEFICIARY,
  FREE_PERIOD_END_LABEL,
  BILLING_START_LABEL,
  isBillingActive,
  monthlyFeeFor,
  countEnrolledOn,
  billingBasisDate,
  toKstYearMonth,
} from '../../lib/billingPolicy';

// ─── 타입 선언 ────────────────────────────────────────────────
declare global {
  interface Window {
    TossPayments?: (clientKey: string) => {
      payment: (params: { customerKey: string }) => TossPaymentInstance;
    };
  }
}

interface TossPaymentInstance {
  requestPayment: (params: {
    method: string;
    amount: { value: number; currency: string };
    orderId: string;
    orderName: string;
    successUrl: string;
    failUrl: string;
    customerEmail?: string;
    customerName?: string;
    customerMobilePhone?: string;
  }) => Promise<void>;
}

// ─── 결제 수단 목록 ───────────────────────────────────────────
const PAYMENT_METHODS = [
  { id: 'CARD', label: '신용/체크카드', icon: CreditCard },
  { id: 'TRANSFER', label: '계좌이체', icon: Building2 },
  { id: 'MOBILE_PHONE', label: '휴대폰 결제', icon: Smartphone },
] as const;

type PaymentMethodId = typeof PAYMENT_METHODS[number]['id'];

/** createOrder Cloud Function 응답 — 서버가 확정한 주문 정보 */
interface CreateOrderResult {
  orderId: string;
  amount: number;
  orderName: string;
  beneficiaryCount: number;
  /** 청구 대상 월 ('YYYY-MM') */
  billingMonth: string;
  /** 인원을 센 기준일 ('YYYY-MM-01') */
  basisDate: string;
}

const CLIENT_KEY = import.meta.env.VITE_TOSS_CLIENT_KEY as string;

// ─── 컴포넌트 ────────────────────────────────────────────────
export default function PaymentPage() {
  const { user, userData } = useAuth();
  const { beneficiaries, loading: benLoading } = useBeneficiaries(userData?.organizationId || undefined);
  const navigate = useNavigate();
  const { showToast } = useToast();
  const paymentRef = useRef<TossPaymentInstance | null>(null);

  const [sdkReady, setSdkReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodId>('CARD');

  // 표시용 금액 — 실제 결제 금액은 서버(createOrder)가 확정한 값을 사용한다.
  // 과금 기준이 "청구월 1일 재적 인원"이라 전체 등록 인원이 아니라 기준일 재적 인원을 센다.
  // (서버는 그 달 1일에 찍어 둔 스냅샷을 쓰므로, 월 중 등록·종결이 있으면 여기 미리보기와
  //  실제 청구액이 다를 수 있다 — 기준일이 같으므로 스냅샷 이후 변동분만큼만 차이 난다.)
  const basisDate = billingBasisDate(toKstYearMonth());
  const beneficiaryCount = countEnrolledOn(beneficiaries, basisDate);
  const amount = monthlyFeeFor(beneficiaryCount);
  const billingActive = isBillingActive();

  // SDK 초기화 — 무료 기간에는 결제를 시작할 수 없으므로 SDK 도 띄우지 않는다.
  useEffect(() => {
    if (!user || !CLIENT_KEY || !billingActive) return;

    const init = () => {
      if (!window.TossPayments) return;
      try {
        const tossPayments = window.TossPayments(CLIENT_KEY);
        paymentRef.current = tossPayments.payment({ customerKey: user.uid });
        setSdkReady(true);
      } catch (err) {
        logger.error('[PaymentPage] 토스 SDK 초기화 실패', err);
      }
    };

    if (window.TossPayments) {
      init();
      return;
    }

    // SDK 를 **여기서 주입한다.** 예전에는 index.html 이 로드해 랜딩을 포함한 모든 방문자가
    // 외부 도메인에서 받았다 — 쓰는 화면은 이 페이지 하나뿐이다.
    // (CSP `script-src` 의 js.tosspayments.com 허용은 그대로라 별도 변경이 필요 없다.)
    const SRC = 'https://js.tosspayments.com/v2/standard';
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = SRC;
      script.async = true;
      document.head.appendChild(script);
    }
    // 이미 붙어 있던 스크립트가 로드 중일 수도 있으므로 load 이벤트와 폴링을 함께 건다.
    // (load 는 '이미 로드 완료' 인 경우 다시 발화하지 않는다.)
    const onLoad = () => init();
    script.addEventListener('load', onLoad);
    const timer = setInterval(() => {
      if (window.TossPayments) {
        clearInterval(timer);
        init();
      }
    }, 200);
    return () => {
      script?.removeEventListener('load', onLoad);
      clearInterval(timer);
    };
  }, [user, billingActive]);

  // 결제 요청
  const handlePayment = async () => {
    if (!billingActive) return; // 무료 기간 — 서버도 거부한다
    if (!paymentRef.current || loading) return;
    setLoading(true);

    try {
      // 1. 서버에 주문 사전 생성 요청 — 금액·orderId 를 서버가 확정한다.
      const { data: order } = await callWithTokenRefresh<Record<string, never>, CreateOrderResult>(
        'createOrder',
        {},
      );

      // 2. 서버가 확정한 orderId·amount 로 토스 결제 요청
      const origin = window.location.origin;
      await paymentRef.current.requestPayment({
        method: selectedMethod,
        amount: { value: order.amount, currency: 'KRW' },
        orderId: order.orderId,
        orderName: order.orderName,
        successUrl: `${origin}/payment/success`,
        failUrl: `${origin}/payment/fail`,
        customerEmail: user?.email || undefined,
        customerName: userData?.name || undefined,
      });
    } catch (err) {
      // 주문 생성 실패 / 사용자 취소 등
      logger.error('[PaymentPage] 결제 요청 실패', err);
      const message = err instanceof Error ? err.message : '';
      // 토스 SDK 의 사용자 취소(코드: USER_CANCEL 등)는 토스트 생략, 그 외만 안내
      if (message && !/cancel/i.test(message)) {
        showToast(message || '결제를 시작할 수 없습니다. 잠시 후 다시 시도해 주세요.', 'error');
      }
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface-50 dark:bg-surface-900">
      {/* 헤더 */}
      <header className="sticky top-0 z-10 flex items-center gap-3 bg-white/80 dark:bg-surface-800/80 backdrop-blur-md border-b border-surface-200 dark:border-surface-700 px-4 py-3">
        <button
          onClick={() => navigate(-1)}
          className="p-2 rounded-lg hover:bg-surface-100 dark:hover:bg-surface-700 transition-colors"
          aria-label="뒤로가기"
        >
          <ArrowLeft size={20} />
        </button>
        <h1 className="text-lg font-bold text-surface-900 dark:text-surface-100">결제하기</h1>
      </header>

      <div className="max-w-lg mx-auto px-4 py-6 space-y-5">
        {/* 무료 이용 기간 안내 */}
        {!billingActive && (
          <div
            className="bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800 rounded-2xl p-5"
            role="status"
          >
            <h2 className="text-base font-bold text-primary-700 dark:text-primary-300 mb-2 flex items-center gap-2">
              <Gift size={18} aria-hidden="true" /> {FREE_PERIOD_END_LABEL}까지 무료입니다
            </h2>
            <p className="text-sm text-primary-700/90 dark:text-primary-300/90 leading-relaxed">
              지금은 모든 기능을 요금 없이 이용하실 수 있으며, 결제가 진행되지 않습니다.
              유료 이용료는 {BILLING_START_LABEL}부터 당사자 1인당 월{' '}
              {UNIT_PRICE_PER_BENEFICIARY.toLocaleString()}원으로 시작될 예정입니다.
            </p>
          </div>
        )}

        {/* 주문 요약 */}
        <div className="bg-white dark:bg-surface-800 rounded-2xl p-5 shadow-sm border border-surface-200 dark:border-surface-700">
          <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 mb-3 flex items-center gap-2">
            <Users size={18} className="text-surface-500" />{' '}
            {billingActive ? '주문 요약' : '예상 이용료 미리보기'}
          </h2>
          <div className="space-y-3 mb-4 text-sm">
            <div className="flex justify-between items-center text-surface-600 dark:text-surface-400">
              <span>서비스 이용료 (1인당 월)</span>
              <span>{UNIT_PRICE_PER_BENEFICIARY.toLocaleString()}원</span>
            </div>
            <div className="flex justify-between items-center text-surface-600 dark:text-surface-400">
              <span>{basisDate} 기준 재적 인원</span>
              <span>{benLoading ? '조회 중...' : `${beneficiaryCount}명`}</span>
            </div>
          </div>
          <p className="-mt-1 mb-4 text-xs text-surface-500 dark:text-surface-400">
            요금은 매월 1일에 재적 중인 당사자 수로 계산합니다. 월 중간에 등록·종결하셔도
            일할 계산은 하지 않습니다.
          </p>
          <div className="pt-4 border-t border-surface-100 dark:border-surface-700 flex justify-between items-center">
            <span className="font-medium text-surface-900 dark:text-surface-100">
              {billingActive ? '총 결제 금액' : `${BILLING_START_LABEL} 예상 월 이용료`}
            </span>
            <span className="text-xl font-bold text-primary-600 dark:text-primary-400">
              {amount.toLocaleString()}원
            </span>
          </div>
          {!billingActive && (
            <p className="mt-3 text-xs text-surface-500 dark:text-surface-400">
              {basisDate} 기준 재적 인원으로 계산한 참고 금액입니다. 지금은 청구되지 않습니다.
            </p>
          )}
        </div>

        {billingActive ? (
          <>
            {/* 결제 수단 선택 */}
            <div className="bg-white dark:bg-surface-800 rounded-2xl p-5 shadow-sm border border-surface-200 dark:border-surface-700">
              <h2 className="text-base font-semibold text-surface-900 dark:text-surface-100 mb-4">
                결제 수단
              </h2>
              <div className="grid grid-cols-3 gap-3">
                {PAYMENT_METHODS.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    onClick={() => setSelectedMethod(id)}
                    className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all ${
                      selectedMethod === id
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400'
                        : 'border-surface-200 dark:border-surface-600 text-surface-500 dark:text-surface-400 hover:border-surface-300 dark:hover:border-surface-500'
                    }`}
                  >
                    <Icon size={22} />
                    <span className="text-xs font-medium text-center leading-tight">{label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 결제 버튼 */}
            <button
              onClick={handlePayment}
              disabled={!sdkReady || loading}
              className="w-full py-4 rounded-2xl text-white font-semibold text-lg transition-all
                bg-blue-600 hover:bg-blue-700 active:scale-[0.98]
                disabled:bg-surface-300 disabled:dark:bg-surface-600 disabled:cursor-not-allowed
                dark:bg-blue-500 dark:hover:bg-blue-600"
            >
              {loading
                ? '결제 처리 중...'
                : !sdkReady || benLoading
                ? '준비 중...'
                : amount > 0 ? `${amount.toLocaleString()}원 결제하기` : '결제할 금액이 없습니다'}
            </button>

            <p className="text-center text-xs text-surface-500 dark:text-surface-400">
              테스트 모드에서는 실제 결제가 이루어지지 않습니다.
            </p>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="w-full py-4 rounded-2xl font-semibold text-lg bg-surface-200 dark:bg-surface-700 text-surface-500 dark:text-surface-400 cursor-not-allowed"
            >
              {BILLING_START_LABEL} 결제 시작 예정
            </button>
            <p className="text-center text-xs text-surface-500 dark:text-surface-400">
              무료 이용 기간에는 결제 수단을 등록하거나 결제를 진행할 수 없습니다.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
