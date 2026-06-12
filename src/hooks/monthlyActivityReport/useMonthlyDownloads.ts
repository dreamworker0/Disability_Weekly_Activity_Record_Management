import { format } from 'date-fns';
import toast from 'react-hot-toast';
import { logger } from '../../lib/logger';
import type { Beneficiary } from '../../types/beneficiary';
import type { User as AppUser } from '../../types/user';
import { computeReportData } from './monthlyReportCalculations';

/**
 * html2pdf.js가 생성 중 만드는 투명 오버레이 제거.
 * 생성이 실패/중단되면 오버레이가 남아 화면 전체 클릭(인쇄·닫기 포함)을 차단하므로,
 * 시도 전후로 반드시 청소한다.
 */
const removeHtml2PdfOverlays = () => {
  document.querySelectorAll('.html2pdf__overlay').forEach(el => el.remove());
};

/** PDF 생성 상한. 이 시간을 넘기면 멈춘 것으로 보고 오버레이를 치우고 에러를 띄운다. */
const PDF_TIMEOUT_MS = 60_000;

const hasModernColorFn = (value: string) =>
  value.includes('oklch(') || value.includes('oklab(') || value.includes('lch(') ||
  value.includes('lab(') || value.includes('color(');

/** 값 문자열 안의 최신 색상 함수 표기 (그라디언트·그림자 등 복합 값 포함 매칭) */
const MODERN_COLOR_RE = /(?:oklch|oklab|lch|lab|color)\((?:\([^)]*\)|[^)(])*\)/g;

interface StyleOverride {
  el: HTMLElement;
  prop: string;
  prevValue: string;
  prevPriority: string;
}

/**
 * Tailwind v4는 팔레트 색을 oklch()로 출력하는데, html2pdf 내부의 html2canvas는
 * oklch/oklab 등 최신 색상 함수를 파싱하지 못해 PDF 생성이 통째로 실패한다.
 *
 * 캡처 직전에 **실제 DOM**의 색상 속성을 캔버스 fillStyle 정규화(어떤 색이든
 * hex/rgba로 직렬화)로 변환해 인라인 지정한다. 인라인 스타일은 html2pdf의 내부
 * 클론에 그대로 복사되므로 onclone 전달 여부에 의존하지 않는다. 색 값은 동일해
 * 화면 변화는 없으며, 반환된 오버라이드 목록으로 캡처 후 원복한다.
 */
function inlineModernColors(root: HTMLElement): StyleOverride[] {
  const overrides: StyleOverride[] = [];
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const view = root.ownerDocument.defaultView;
  if (!ctx || !view) return overrides;

  // 1×1 캔버스에 실제로 칠한 뒤 픽셀을 읽어 rgb/rgba 로 변환한다.
  // (fillStyle 게터의 직렬화는 최신 Chromium에서 oklch 를 그대로 돌려주므로 쓸 수 없다)
  const toLegacyColor = (value: string): string | null => {
    try {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
    } catch {
      return null;
    }
  };
  // 복합 값(그라디언트·그림자 등) 안의 최신 색상 함수만 골라 치환한다. 하나라도
  // 변환에 실패하면 null (호출 측에서 속성별 폴백 처리).
  const convertValue = (value: string): string | null => {
    let failed = false;
    const out = value.replace(MODERN_COLOR_RE, match => {
      const legacy = toLegacyColor(match);
      if (!legacy) failed = true;
      return legacy ?? match;
    });
    return failed ? null : out;
  };
  const override = (el: HTMLElement, prop: string, next: string) => {
    overrides.push({
      el,
      prop,
      prevValue: el.style.getPropertyValue(prop),
      prevPriority: el.style.getPropertyPriority(prop),
    });
    el.style.setProperty(prop, next, 'important');
  };

  // html2canvas 는 캡처 대상 서브트리 외에 클론 문서의 <html>/<body> 배경색도
  // 별도로 파싱하므로 함께 변환 대상에 넣는다.
  const doc = root.ownerDocument;
  const elements = Array.from(new Set<HTMLElement>([
    doc.documentElement,
    doc.body,
    root,
    ...Array.from(root.querySelectorAll<HTMLElement>('*')),
  ]));
  for (const el of elements) {
    const computed = view.getComputedStyle(el);
    // 어떤 속성에 oklch 가 숨어 있을지 모르므로 계산된 모든 속성을 전수 검사한다.
    for (let i = 0; i < computed.length; i++) {
      const prop = computed[i];
      const value = computed.getPropertyValue(prop);
      if (!value || !hasModernColorFn(value)) continue;
      const legacy = convertValue(value);
      if (legacy && legacy !== value) {
        override(el, prop, legacy);
      } else if (prop === 'box-shadow') {
        // 변환 불가한 그림자는 제거 (캡처 문서는 그림자를 쓰지 않아 영향 없음)
        override(el, prop, 'none');
      }
    }
  }
  return overrides;
}

/** inlineModernColors 가 적용한 인라인 오버라이드를 원래 값으로 되돌린다. */
function restoreInlineColors(overrides: StyleOverride[]) {
  for (const { el, prop, prevValue, prevPriority } of overrides) {
    if (prevValue) el.style.setProperty(prop, prevValue, prevPriority);
    else el.style.removeProperty(prop);
  }
}

interface DownloadParams {
  currentMonth: Date;
  selectedClient: string;
  client?: Beneficiary;
  assignedStaff?: AppUser;
  reportData: ReturnType<typeof computeReportData>;
}

export function useMonthlyDownloads({ currentMonth, selectedClient, client }: DownloadParams) {
  
  const handlePdfDownload = async (printRef: React.RefObject<HTMLDivElement | null>) => {
    if (!selectedClient || !printRef.current || !client) {
      toast.error('이용자를 먼저 선택해주세요.');
      return;
    }

    // 이전 시도가 남긴 오버레이가 있으면 이번 클릭 자체가 차단되므로 먼저 청소한다.
    removeHtml2PdfOverlays();

    const zoomContainer = document.getElementById('print-zoom-container');
    const originalTransform = zoomContainer?.style.transform;
    if (zoomContainer) {
      zoomContainer.style.transform = 'none';
    }

    const element = printRef.current;

    // Tailwind v4의 oklch 색상을 html2canvas가 파싱 가능한 rgb/hex로 미리 인라인 변환
    // (색 값은 동일해 화면 변화 없음 — finally 에서 원복)
    const colorOverrides = inlineModernColors(element);
    // 진단용: 이 로그가 안 보이면 브라우저가 수정 전 모듈을 실행 중인 것이다.
    logger.info(`[PDF] 최신 색상 함수 ${colorOverrides.length}건을 rgb로 인라인 변환했습니다.`);

    const opt = {
      margin:       10,
      filename:     `월별활동기록지_${client.name}_${format(currentMonth, 'yyyy-MM')}.pdf`,
      image:        { type: 'jpeg' as const, quality: 1 },
      html2canvas:  {
        scale: 2,
        useCORS: true,
        windowWidth: 794,
        width: 794,
        // 미지정 시 투명 캔버스가 JPEG 변환에서 검정으로 바뀐다 — 문서 배경은 항상 흰색
        backgroundColor: '#ffffff',
      },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' as const }
    };

    try {
      toast.loading('PDF를 생성하고 있습니다. 잠시만 기다려주세요...', { id: 'pdf-toast' });
      const html2pdf = (await import('html2pdf.js')).default;
      // 생성이 멈추면 promise가 영원히 안 끝나 finally(오버레이 청소)도 실행되지 않고
      // 화면 전체 클릭이 차단된 채 남는다 → 상한을 두고 멈춤을 실패로 처리한다.
      await Promise.race([
        html2pdf().set(opt).from(element).save(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`PDF 생성 ${PDF_TIMEOUT_MS / 1000}초 초과`)), PDF_TIMEOUT_MS)
        ),
      ]);
      toast.success('PDF 파일이 성공적으로 다운로드되었습니다.', { id: 'pdf-toast' });
    } catch (err) {
      logger.error('PDF 생성 실패:', err);
      toast.error('PDF 생성에 실패했습니다.', { id: 'pdf-toast' });
    } finally {
      restoreInlineColors(colorOverrides);
      if (zoomContainer && originalTransform) {
        zoomContainer.style.transform = originalTransform;
      }
      // html2pdf.js가 에러/타임아웃 시 투명 오버레이를 남겨 클릭을 차단하는 버그 방지
      removeHtml2PdfOverlays();
    }
  };

  return { handlePdfDownload };
}
