/**
 * 정리 — 기관 증빙서류 파일의 다운로드 토큰을 지우고, 문서의 토큰 URL 을 객체 경로로 바꾼다.
 *
 * ## 왜
 * 2026-11 전에는 submitOrgApplication 이 고유번호증 파일에 다운로드 토큰(`firebaseStorageDownloadTokens`)을
 * 붙이고 그 토큰 URL 을 `organizations/{orgId}.uniqueNumberImageUrl` 에 저장했다. 토큰 URL 은 storage.rules 를
 * 거치지 않아 링크만 있으면 누구나 연다(do-not-reintroduce R20). 새 신청은 토큰 없이 저장되지만, **이미 저장된
 * 파일의 토큰은 그대로 살아 있다** — 파일 메타데이터에서 토큰을 지워야 예전 링크가 죽는다.
 *
 * ## 무엇을 하나
 *  1. Storage `organizations/` 아래 파일 중 토큰이 붙은 것 → 메타데이터에서 토큰을 지운다(파일은 그대로).
 *  2. 기관 문서 중 `uniqueNumberImageUrl` 이 토큰 URL 인 것 → 객체 경로로 바꾼다. 그 기관 폴더 밖을 가리키면
 *     건드리지 않고 보고만 한다(사람이 판단).
 *
 * ## 순서
 * **getOrgDocument 와 새 화면(DocumentViewer)이 배포된 뒤에** 돌린다. 먼저 돌리면 옛 화면은 `<img src>` 에
 * 경로를 넣어 서류가 깨져 보인다(데이터는 멀쩡하다).
 *
 * ## 안전장치
 *  - 기본은 미리보기(읽기 전용). `--execute` 일 때만 쓴다.
 *  - 운영 쓰기는 `FIREBASE_MIGRATION_PROD_CONFIRM=YES` 가 함께 필요하다.
 *  - 멱등 — 토큰이 없는 파일, 이미 경로인 문서는 건너뛴다. 파일 내용·다른 필드는 건드리지 않는다.
 *
 * ## 실행 — 레포 루트에서 (gcloud ADC 또는 GOOGLE_APPLICATION_CREDENTIALS)
 * PowerShell:
 *   $env:FIREBASE_PROJECT_ID = "disability-record-app"
 *   npx tsx scripts/revoke-org-document-tokens.ts              # 미리보기
 *   $env:FIREBASE_MIGRATION_PROD_CONFIRM = "YES"
 *   npx tsx scripts/revoke-org-document-tokens.ts --execute    # 적용
 * 버킷이 기본(`<project>.firebasestorage.app`)과 다르면 FIREBASE_STORAGE_BUCKET.
 * 에뮬레이터: FIRESTORE_EMULATOR_HOST · FIREBASE_STORAGE_EMULATOR_HOST 를 세팅하면 그쪽으로 붙는다.
 */
import { pathToFileURL } from 'node:url';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { parseOrgStoragePath, toOrgStoragePath } from '../functions/src/utils/orgDocumentOcr';

const EXECUTE = process.argv.includes('--execute');
const IS_EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID ?? (IS_EMULATOR ? 'demo-project' : undefined);
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET ?? `${PROJECT_ID}.firebasestorage.app`;
const TOKEN_KEY = 'firebaseStorageDownloadTokens';

async function main(): Promise<void> {
    if (!PROJECT_ID) throw new Error('FIREBASE_PROJECT_ID 환경변수가 필요합니다 (에뮬레이터면 FIRESTORE_EMULATOR_HOST).');
    if (EXECUTE && !IS_EMULATOR && process.env.FIREBASE_MIGRATION_PROD_CONFIRM !== 'YES') {
        console.error('🛑 운영 쓰기입니다. FIREBASE_MIGRATION_PROD_CONFIRM=YES 를 함께 세팅해야 합니다.');
        process.exit(1);
    }
    initializeApp(IS_EMULATOR
        ? { projectId: PROJECT_ID, storageBucket: BUCKET }
        : { projectId: PROJECT_ID, storageBucket: BUCKET, credential: applicationDefault() });
    const db = getFirestore();
    const bucket = getStorage().bucket();
    console.log(`${IS_EMULATOR ? 'ℹ️ 에뮬레이터' : '⚠️ 운영'} (${PROJECT_ID}, ${BUCKET}) · ${EXECUTE ? '⚡ 적용' : '🔍 미리보기'}\n`);

    // 1. Storage — 토큰이 붙은 파일
    const [files] = await bucket.getFiles({ prefix: 'organizations/' });
    const tokened = files.filter((f) => {
        const custom = f.metadata.metadata as Record<string, unknown> | undefined;
        return typeof custom?.[TOKEN_KEY] === 'string' && custom[TOKEN_KEY] !== '';
    });
    console.log(`Storage organizations/ 파일 ${files.length}개 · 다운로드 토큰 있음 ${tokened.length}개`);
    for (const f of tokened) console.log(`  - ${f.name}`);

    // 2. Firestore — 토큰 URL 이 저장된 기관 문서
    const orgs = await db.collection('organizations').select('uniqueNumberImageUrl').get();
    const plan: { ref: FirebaseFirestore.DocumentReference; path: string }[] = [];
    const outside: string[] = [];
    for (const d of orgs.docs) {
        const v = d.get('uniqueNumberImageUrl');
        if (typeof v !== 'string' || !/^https?:/.test(v)) continue;
        const path = toOrgStoragePath(v);
        if (parseOrgStoragePath(path) !== d.id) {
            outside.push(`${d.id} → ${path}`);
            continue;
        }
        plan.push({ ref: d.ref, path });
    }
    console.log(`\n기관 문서 ${orgs.size}건 · 토큰 URL 저장 ${plan.length + outside.length}건`);
    for (const { ref, path } of plan) console.log(`  - ${ref.id} → ${path}`);
    if (outside.length > 0) {
        console.log(`\n⚠️ 기관 폴더 밖을 가리켜 건드리지 않음 ${outside.length}건 — 사람이 확인해야 한다`);
        for (const line of outside) console.log(`  - ${line}`);
    }

    if (!EXECUTE) {
        console.log('\n미리보기만 했습니다. 적용하려면 --execute 를 붙이세요.');
        return;
    }

    // 파일 토큰을 먼저 지운다 — 링크를 죽이는 것이 이 정리의 목적이고, 문서 갱신은 표시 형식 정리다.
    for (const f of tokened) {
        await f.setMetadata({ metadata: { [TOKEN_KEY]: null } });
    }
    console.log(`\n✅ 파일 ${tokened.length}개의 다운로드 토큰을 지웠습니다.`);

    const batch = db.batch();
    for (const { ref, path } of plan) batch.update(ref, { uniqueNumberImageUrl: path });
    if (plan.length > 0) await batch.commit();
    console.log(`✅ 기관 문서 ${plan.length}건을 객체 경로로 바꿨습니다.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((err) => {
        console.error('❌ 실패:', err);
        process.exit(1);
    });
}
