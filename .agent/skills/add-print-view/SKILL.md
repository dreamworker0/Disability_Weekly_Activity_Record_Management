---
name: add-print-view
description: 화면 데이터를 A4 인쇄·PDF 출력용 React 뷰로 내보내는 기능(활동계획지/월별활동기록지 등)을 추가할 때 사용하는 패턴 가이드
---

# 인쇄 뷰 (Print View) 추가 스킬

`MonthlyActivityPlanPrintView`, `ActivityPlanPrintWrapper`, `MonthlyActivityPrintView` 등 **A4 출력물**을 만드는 기능의 공통 패턴이다. 화면을 캡처해 PDF로 저장하는 방식으로, `src/components/{role}/{Feature}/` 에 위치한다.

> ⚠️ 이 패턴은 [add-export-feature](../add-export-feature/SKILL.md)의 `window.open()` + `document.write()` 팝업 인쇄와 **다른 기법**이다. 표/서식이 복잡한 **A4 양식 출력물**은 이 스킬(React 컴포넌트 + `printRef` + `html2pdf.js`)을, 단순 텍스트/표 인쇄는 add-export-feature를 사용한다.

---

## 1. 구성 — Wrapper(모달) + PrintView(출력 본문) 2분리

| 컴포넌트 | 역할 |
|---|---|
| `{Feature}PrintWrapper.tsx` | 모달 컨테이너. 대상(이용자/월 등) **선택 UI** 제공 → 선택 완료 시 PrintView 렌더 |
| `{Feature}PrintView.tsx` | 실제 **A4 출력 본문**. 줌 컨트롤·다운로드/인쇄 버튼·`printRef` 보유 |

데이터·`handlePdfDownload`는 도메인 훅(예: `useMonthlyActivityReport`)에서 받아 Wrapper가 PrintView로 내려준다. PrintView는 표시 전용 — Firestore를 직접 호출하지 않는다 (D9).

```tsx
// {Feature}PrintWrapper.tsx — 선택 → PrintView 전환
export default function ActivityPlanPrintWrapper({ isOpen, onClose, initialMonth }: Props) {
  const { userData } = useAuth();
  const printRef = useRef<HTMLDivElement>(null);
  const [selectedClientId, setSelectedClientId] = useState('');
  const {
    loading, activeClients, client, assignedStaff, reportData,
    handlePdfDownload, setCurrentMonth, setSelectedClient, organization,
  } = useMonthlyActivityReport(userData?.organizationId ?? undefined);

  if (!isOpen) return null;

  // 1) 대상 미선택 → 선택 모달
  if (!selectedClientId || !client) {
    return (/* glass 모달 + <select> 로 activeClients 선택 */);
  }

  // 2) 선택 완료 → 출력 뷰 (printRef 전달)
  return (
    <MonthlyActivityPlanPrintView
      client={client}
      reportData={reportData}
      handlePdfDownload={() => handlePdfDownload(printRef)}
      printRef={printRef}
      onClose={() => { setSelectedClientId(''); setSelectedClient(''); onClose(); }}
      organizationName={organization?.name}
    />
  );
}
```

---

## 2. PDF 다운로드 — `html2pdf.js` 동적 import

PDF 생성 로직은 도메인 훅(예: `hooks/monthlyActivityReport/useMonthlyDownloads.ts`)에 두고, `printRef`를 인자로 받는다. `html2pdf.js`는 무겁기 때문에 **함수 내부에서 동적 import** 한다 (D15·번들 보호).

```ts
const handlePdfDownload = async (printRef: React.RefObject<HTMLDivElement | null>) => {
  if (!printRef.current) { toast.error('이용자를 먼저 선택해주세요.'); return; }

  // 줌 변형이 캡처에 끼지 않도록 캡처 직전 transform 해제 → finally 에서 복원
  const zoomContainer = document.getElementById('print-zoom-container');
  const originalTransform = zoomContainer?.style.transform;
  if (zoomContainer) zoomContainer.style.transform = 'none';

  const opt = {
    margin: 10,
    filename: `월별활동기록지_${client.name}_${format(currentMonth, 'yyyy-MM')}.pdf`,
    image: { type: 'jpeg' as const, quality: 1 },
    html2canvas: { scale: 2, useCORS: true, windowWidth: 794, width: 794 }, // A4 폭 794px(96dpi)
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' as const },
  };

  try {
    toast.loading('PDF를 생성하고 있습니다...', { id: 'pdf-toast' });
    const html2pdf = (await import('html2pdf.js')).default;
    await html2pdf().set(opt).from(printRef.current).save();
    toast.success('PDF 파일이 다운로드되었습니다.', { id: 'pdf-toast' });
  } catch {
    toast.error('PDF 생성에 실패했습니다.', { id: 'pdf-toast' });
  } finally {
    if (zoomContainer && originalTransform) zoomContainer.style.transform = originalTransform;
  }
};
```

> 토스트는 `lib`/훅 레이어이므로 `react-hot-toast`의 `toast`를 **직접 import** 한다 (`useToast` 훅 호출 불가 — [coding-conventions §5.5](../../rules/coding-conventions.md)).

---

## 3. 출력 본문 작성 규칙

- **A4 폭 고정 794px**: 출력 본문 컨테이너 폭을 `794px`로 두면 `html2canvas` 캡처와 1:1 정합. `windowWidth`/`width`와 반드시 일치시킨다.
- **줌은 별도 래퍼**: 화면 미리보기용 줌은 `id="print-zoom-container"`에 `transform: scale()`로 적용하고, `printRef`는 그 **안쪽 실제 본문**에 단다. (캡처 시 줌이 해제되도록 §2 참고)
- **다크모드 무관**: 출력물은 항상 흰 배경·검은 글씨. 본문 루트에 `bg-white text-black`을 명시하고 `dark:` 페어링을 두지 않는다. 단, **모달 셸·버튼 등 화면 UI**에는 D7/D8(커스텀 토큰 + `dark:`)을 정상 적용한다.
- **인쇄 시 숨길 요소**: 줌 버튼·닫기 버튼 등 컨트롤은 `printRef` **바깥**에 두어 PDF에 포함되지 않게 한다.

---

## 4. 체크리스트

- [ ] Wrapper(선택 UI) / PrintView(출력 본문) 2분리 구조
- [ ] 데이터·`handlePdfDownload`는 도메인 훅에서 주입 (PrintView는 표시 전용, Firestore 직접 호출 금지 → D9)
- [ ] `html2pdf.js` **함수 내부 동적 import**
- [ ] 출력 본문 폭 = `html2canvas.width`/`windowWidth` = `794px`
- [ ] 캡처 직전 줌 `transform` 해제, `finally`에서 복원
- [ ] 출력 본문은 라이트 고정(`bg-white text-black`), 컨트롤은 `printRef` 바깥
- [ ] 화면 UI(모달/버튼)는 D7·D8·터치타겟 48px(D16) 준수
- [ ] 자동 교정 루프 실행 (§2)
