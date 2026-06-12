/**
 * 진단 스크립트(READ-ONLY) — 취소+인정결제 이중 차감 의심 조합의 실데이터 존재 여부 확인
 *
 * computeVoucherHours 는 paymentType(승인취소/매입취소 → −) 부호와
 * serviceType(인정결제 → −) 차감을 독립 적용해서, 두 조건이 겹치는 행은
 * −2×시간이 된다. 이 조합이 실제 업로드된 바우처 데이터에 존재하는지 센다. 쓰기 없음.
 *
 * 실행:
 *   FIREBASE_PROJECT_ID=disability-record-app npx tsx scripts/diagnose-voucher-cancel-combo.ts
 *   (GOOGLE_APPLICATION_CREDENTIALS 또는 gcloud ADC 필요)
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID;
if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 설정되지 않았습니다.');
initializeApp({ projectId: PROJECT_ID, credential: applicationDefault() });
const db = getFirestore();

function mask(name: unknown): string {
  const s = String(name ?? '');
  return s.length <= 1 ? s : s[0] + '*'.repeat(s.length - 1);
}

async function main() {
  const col = db.collection('voucherPayments');

  // 전체 개수 (집계 쿼리 — 저비용)
  const totalSnap = await col.count().get();
  console.log(`voucherPayments 전체: ${totalSnap.data().count}건`);

  // 1) 취소 행 전수 조회 (보통 소수)
  const cancelSnap = await col.where('paymentType', 'in', ['승인취소', '매입취소']).get();
  console.log(`\npaymentType 취소(승인취소·매입취소) 행: ${cancelSnap.size}건`);
  const stDist = new Map<string, number>();
  const combos: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  cancelSnap.docs.forEach(d => {
    const st = String(d.data().serviceType ?? '(없음)');
    stDist.set(st, (stDist.get(st) ?? 0) + 1);
    if (st === '인정결제') combos.push(d);
  });
  console.log('  취소 행의 serviceType 분포:', Object.fromEntries(stDist));

  // 2) 인정결제 행의 paymentType 분포
  const recogSnap = await col.where('serviceType', '==', '인정결제').get();
  console.log(`\nserviceType 인정결제 행: ${recogSnap.size}건`);
  const ptDist = new Map<string, number>();
  recogSnap.docs.forEach(d => {
    const pt = String(d.data().paymentType ?? '(없음)');
    ptDist.set(pt, (ptDist.get(pt) ?? 0) + 1);
  });
  console.log('  인정결제 행의 paymentType 분포:', Object.fromEntries(ptDist));

  // 3) 이중 차감 대상 조합
  console.log(`\n>>> 취소+인정결제 조합(−2× 대상): ${combos.length}건`);
  combos.slice(0, 5).forEach(d => {
    const v = d.data();
    console.log(`  - org=${v.orgId} ym=${v.yearMonth} 이용자=${mask(v.beneficiaryName)} ` +
      `paymentType=${v.paymentType} usedHours=${v.usedHours} amount=${v.amount} approvedAt=${v.approvedAt}`);
  });

  // 4) 음수 usedHours (파서 음수 HMM 버그 영향 범위)
  const negSnap = await col.where('usedHours', '<', 0).count().get();
  console.log(`\nusedHours < 0 행: ${negSnap.data().count}건`);

  console.log('\n완료 (읽기 전용 — 어떤 문서도 수정하지 않았습니다)');
}

main().catch(e => { console.error(e); process.exit(1); });
