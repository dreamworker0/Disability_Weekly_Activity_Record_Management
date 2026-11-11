import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Firebase Admin 초기화
// gcloud auth application-default login 이 되어 있거나
// GOOGLE_APPLICATION_CREDENTIALS 환경 변수가 필요합니다.
// 사용자 ADC(gcloud)에는 프로젝트가 없을 수 있어 FIREBASE_PROJECT_ID 로 지정한다.
// firebase-admin v14 기본 내보내기에는 credential·firestore 네임스페이스가 없다 —
// 모듈 경로(firebase-admin/app, /firestore)로 가져온다.
if (getApps().length === 0) {
  try {
    initializeApp({
      credential: applicationDefault(),
      ...(process.env.FIREBASE_PROJECT_ID ? { projectId: process.env.FIREBASE_PROJECT_ID } : {}),
    });
  } catch (error) {
    console.error('❌ Firebase Admin 초기화 실패. GCP 인증(gcloud auth)을 확인하세요.', error);
    process.exit(1);
  }
}

const db = getFirestore();

// 백업할 대상 컬렉션 목록 (조직 핵심 데이터 — 컬렉션명은 .agent/rules/coding-conventions.md §3.3 대조표 기준)
// 주의: 서브컬렉션(예: organizations/{id}/cityHoursSettings)은 이 스크립트가 내려받지 않는다.
// 2026-11: 업무 컬렉션 beneficiaryMonthlyActivities·notifications, 결제 원장 orders·payments,
// 문의 feedbacks 가 빠져 있었다. groups 는 클라이언트 모듈이 제거됐지만(R12) 옛 문서가 남아 있을 수
// 있어 둔다. 접속기록(accessLogs)은 기관 하위 서브컬렉션이라 이 스크립트 대상이 아니다(위 주의).
const TARGET_COLLECTIONS = [
  'organizations',
  'users',
  'beneficiaries',
  'beneficiaryMonthlyActivities',
  'groups',
  'classMatchings',
  'programs',
  'activityPlans',
  'activityRecords',
  'voucherPayments',
  'notifications',
  'feedbacks',
  'orders',
  'payments',
  'billingSnapshots',
];

async function exportCollection(collectionName: string, outputDir: string) {
  const snapshot = await db.collection(collectionName).get();
  const data: Record<string, unknown> = {};

  snapshot.forEach((doc) => {
    // Firestore Timestamp 등의 특수 타입 처리도 필요하다면 직렬화 처리를 추가할 수 있습니다.
    data[doc.id] = doc.data();
  });

  const filePath = path.join(outputDir, `${collectionName}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  console.log(`✅ [${collectionName}] ${snapshot.size}개의 문서를 추출했습니다.`);
}

async function main() {
  console.log('🔄 Firestore 데이터 백업 시작...');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const seedsDir = path.resolve(__dirname, '../seeds', timestamp);

  if (!fs.existsSync(seedsDir)) {
    fs.mkdirSync(seedsDir, { recursive: true });
  }

  for (const collection of TARGET_COLLECTIONS) {
    try {
      await exportCollection(collection, seedsDir);
    } catch (error) {
      console.error(`❌ [${collection}] 추출 중 오류 발생:`, error);
    }
  }

  console.log(`\n🎉 모든 백업이 완료되었습니다!\n백업 경로: ${seedsDir}`);
}

main().catch(console.error);
