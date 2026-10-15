// 소개 영상 촬영용 시드 — Auth·Firestore 에뮬레이터를 비우고 가상 기관 한 곳을 채운다.
// 데이터 계획은 dataset.ts, 상수는 constants.ts. 실행 진입점은 seed-cli.ts.
//
// 운영 쓰기 함수(src/lib/firestore/*)가 남기는 모양을 그대로 따른다. 특히:
//  - updatedAt·createdAt 은 Timestamp — 월 델타 동기화와 대시보드 orderBy 가 이 필드로 걸러 낸다.
//  - 결제(voucherPayments)는 엑셀 업로드 경로(saveVoucherRows)와 같은 필드로 만든다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as XLSX from '@e965/xlsx';
import sharp from 'sharp';
import {
    AUTH_EMULATOR_HOST,
    BENEFICIARIES,
    FIRESTORE_EMULATOR_HOST,
    GROUP_STAFF,
    GROUPS,
    HOLIDAYS,
    ORG_ID,
    ORG_NAME,
    PROGRAMS,
    TEMPLATE_ID,
    TEMPLATE_LABEL,
    TEMPLATE_SLOTS,
    VIDEO_PROJECT_ID,
    VIDEO_USERS,
} from './constants';
import {
    buildCalendar,
    buildPlans,
    buildRecords,
    buildVoucherExcelRows,
    toVoucherRows,
    videoNow,
    voucherExcelFileName,
    type VideoCalendar,
} from './dataset';
import { getRowYearMonth } from '../../src/utils/voucherParserUtils';
import { OUTPUT_DIR } from './paths';

const BATCH_LIMIT = 450;

type Firestore = import('firebase-admin/firestore').Firestore;
type TimestampCtor = typeof import('firebase-admin/firestore').Timestamp;

async function connect() {
    // Admin SDK 가 에뮬레이터를 보도록 import 전에 환경변수를 정한다 (e2e/emulator/seed.ts 와 같은 이유).
    process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_EMULATOR_HOST;
    process.env.FIRESTORE_EMULATOR_HOST = FIRESTORE_EMULATOR_HOST;
    const { initializeApp, getApps } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
    const app = getApps()[0] ?? initializeApp({ projectId: VIDEO_PROJECT_ID });
    return { auth: getAuth(app), db: getFirestore(app), Timestamp };
}

async function clearEmulators() {
    const targets = [
        `http://${AUTH_EMULATOR_HOST}/emulator/v1/projects/${VIDEO_PROJECT_ID}/accounts`,
        `http://${FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${VIDEO_PROJECT_ID}/databases/(default)/documents`,
    ];
    for (const url of targets) {
        const res = await fetch(url, { method: 'DELETE' });
        if (!res.ok) throw new Error(`에뮬레이터 초기화 실패 (${url}): HTTP ${res.status}`);
    }
}

/** 문서 목록을 배치 한도로 나눠 쓴다 */
async function writeAll(db: Firestore, docs: Array<{ path: string; data: Record<string, unknown> }>) {
    for (let i = 0; i < docs.length; i += BATCH_LIMIT) {
        const batch = db.batch();
        for (const d of docs.slice(i, i + BATCH_LIMIT)) batch.set(db.doc(d.path), d.data);
        await batch.commit();
    }
}

/** '예시 견본 직인' 붉은 사각 직인 PNG (data URI) — 견본임이 글자로 드러나야 한다 */
async function buildSealDataUrl(): Promise<string> {
    const chars = [['예', '시'], ['견', '본'], ['직', '인']];
    const text = chars
        .flatMap((row, r) => row.map((c, col) => `<text x="${84 + col * 72}" y="${86 + r * 66}">${c}</text>`))
        .join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
<rect x="12" y="12" width="216" height="216" rx="10" fill="none" stroke="#d1242f" stroke-width="12"/>
<g font-family="Malgun Gothic, Apple SD Gothic Neo, Noto Sans KR, sans-serif" font-weight="700" fill="#d1242f" font-size="60" text-anchor="middle">${text}</g>
</svg>`;
    const png = await sharp(Buffer.from(svg)).png().toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
}

/** 전월 결제승인 엑셀을 output/ 에 쓴다 — S8 에서 업로드할 파일 */
export function writeVoucherExcel(cal: VideoCalendar): string {
    const rows = buildVoucherExcelRows(cal);
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = Object.keys(rows[0]).map(k => ({ wch: k === '승인일시' || k.endsWith('시간') ? 20 : 12 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '결제승인');
    mkdirSync(OUTPUT_DIR, { recursive: true });
    const file = join(OUTPUT_DIR, voucherExcelFileName(cal.prevYearMonth));
    writeFileSync(file, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer);
    return file;
}

function voucherDocs(cal: VideoCalendar, Timestamp: TimestampCtor) {
    const rows = toVoucherRows(buildVoucherExcelRows(cal));
    const uploadedAt = Timestamp.fromDate(videoNow());
    return rows.map(row => ({
        path: `voucherPayments/vv-${cal.prevYearMonth}-${String(row.seq).padStart(4, '0')}`,
        // saveVoucherRows 와 같은 모양 (감사 배치 마커는 감사 트리거용이라 생략)
        data: {
            ...row,
            totalMinutes: Math.round((row.usedHours ?? 0) * 60),
            orgId: ORG_ID,
            yearMonth: getRowYearMonth(row, cal.prevYearMonth),
            uploadedBy: VIDEO_USERS.admin.name,
            createdAt: uploadedAt,
        },
    }));
}

export interface SeedOptions {
    /** false 면 전월 결제를 넣지 않는다 (S8 에서 엑셀로 올리는 장면부터 찍을 때) */
    withVouchers?: boolean;
}

export async function seedVideoData(opts: SeedOptions = {}): Promise<VideoCalendar> {
    const { withVouchers = true } = opts;
    await clearEmulators();
    const { auth, db, Timestamp } = await connect();
    const now = videoNow();
    const cal = buildCalendar(now);
    // useUserSync 는 생성 5초 이내 계정을 신규가입으로 보고 기관 감시를 미루므로 과거 시각을 쓴다
    const longAgo = Timestamp.fromDate(new Date('2026-01-02T09:00:00+09:00'));
    const ts = (d: Date) => Timestamp.fromDate(d);

    // 1. 계정 + Custom Claims (firestore.rules 가 token.role/orgId 로 판정)
    for (const u of Object.values(VIDEO_USERS)) {
        await auth.createUser({ uid: u.uid, email: u.email, password: u.password, displayName: u.name, emailVerified: true });
        await auth.setCustomUserClaims(u.uid, { role: u.role, orgId: ORG_ID });
    }

    const docs: Array<{ path: string; data: Record<string, unknown> }> = [];

    // 2. 사용자 문서 (organizationId 격리 필드)
    for (const u of Object.values(VIDEO_USERS)) {
        docs.push({
            path: `users/${u.uid}`,
            data: { name: u.name, email: u.email, role: u.role, organizationId: ORG_ID, status: 'active', createdAt: longAgo },
        });
    }

    // 3. 기관 — 하루 계획틀·주말/공휴일 제외·직인
    docs.push({
        path: `organizations/${ORG_ID}`,
        data: {
            name: ORG_NAME,
            status: 'approved',
            applicantUid: VIDEO_USERS.admin.uid,
            applicantEmail: VIDEO_USERS.admin.email,
            inviteCode: 'VIDEO1',
            beneficiaryGroups: [...GROUPS],
            groupHistory: [{ yearMonth: cal.prevYearMonth, groups: [...GROUPS] }],
            employeeMenuPermissions: {},
            dailyPlanTemplate: TEMPLATE_SLOTS.map(s => ({ ...s })),
            excludeWeekends: true,
            excludeHolidays: true,
            sealImageDataUrl: await buildSealDataUrl(),
            createdAt: longAgo,
        },
    });
    docs.push({
        path: `organizations/${ORG_ID}/dailyPlanTemplates/${TEMPLATE_ID}`,
        data: { label: TEMPLATE_LABEL, slots: TEMPLATE_SLOTS.map(s => ({ ...s })), createdAt: longAgo, updatedAt: longAgo },
    });

    // 4. 공휴일 캐시 (운영에선 서버 스케줄러가 채운다)
    docs.push({ path: 'system/holidays', data: HOLIDAYS });

    // 5. 프로그램 분류표
    for (const p of PROGRAMS) {
        docs.push({
            path: `programs/${p.id}`,
            data: { orgId: ORG_ID, subCategory: p.subCategory, midCategory: p.midCategory, mainCategory: p.mainCategory, isActive: true, createdAt: longAgo },
        });
    }

    // 6. 이용자 · 반편성 · 월별 계획틀 배정 (전월·당월)
    for (const ben of BENEFICIARIES) {
        docs.push({
            path: `beneficiaries/${ben.id}`,
            data: {
                orgId: ORG_ID,
                name: ben.name,
                birthDate: ben.birthDate,
                gender: ben.gender,
                allottedHours: ben.allottedHours,
                disabilityType: ben.disabilityType,
                group: ben.group,
                isActive: true,
                assignedStaffUids: GROUP_STAFF[ben.group],
                history: [],
                createdAt: longAgo,
                updatedAt: longAgo,
            },
        });
        for (const ym of [cal.prevYearMonth, cal.curYearMonth]) {
            const matchId = `vm-${ym}-${ben.id}`;
            docs.push({
                path: `classMatchings/${matchId}`,
                data: {
                    id: matchId,
                    organizationId: ORG_ID,
                    yearMonth: ym,
                    group: ben.group,
                    beneficiaryId: ben.id,
                    staffId: GROUP_STAFF[ben.group][0],
                    staffIds: GROUP_STAFF[ben.group],
                    createdAt: longAgo.toDate().toISOString(),
                },
            });
            docs.push({
                path: `beneficiaryMonthlyActivities/${ORG_ID}_${ben.id}_${ym}`,
                data: { orgId: ORG_ID, beneficiaryId: ben.id, yearMonth: ym, dailyPlanTemplateId: TEMPLATE_ID, cityHoursEnabled: false, updatedAt: longAgo },
            });
        }
    }

    // 7. 활동계획 (시간대별 1문서 — ADR-0002)
    const plans = buildPlans(cal);
    for (const { id, ...p } of plans) {
        const planTs = ts(new Date(`${p.date.slice(0, 7)}-01T09:00:00`));
        docs.push({
            path: `activityPlans/${id}`,
            data: { ...p, orgId: ORG_ID, programId: null, createdBy: VIDEO_USERS.admin.uid, createdAt: planTs, updatedAt: planTs },
        });
    }

    // 8. 활동기록
    const records = buildRecords(cal, now);
    for (const { id, createdAt, ...r } of records) {
        docs.push({
            path: `activityRecords/${id}`,
            data: {
                ...r,
                orgId: ORG_ID,
                yearMonth: r.date.slice(0, 7),
                activityNote: null,
                paymentApproved: false,
                paymentModified: false,
                createdAt: ts(createdAt),
                updatedAt: ts(createdAt),
            },
        });
    }

    // 9. 전월 바우처 결제
    const vouchers = withVouchers ? voucherDocs(cal, Timestamp) : [];
    docs.push(...vouchers);

    await writeAll(db, docs);
    const excel = writeVoucherExcel(cal);

    console.info(
        `[video-seed] 완료 — 이용자 ${BENEFICIARIES.length}명, 계획 ${plans.length}건, 기록 ${records.length}건, 결제 ${vouchers.length}건\n` +
        `  장면 시계 ${now.toLocaleString('ko-KR')} · 전월 ${cal.prevYearMonth} (평일 ${cal.prevDays.length}일) · 당월 ${cal.curYearMonth} · 오늘 ${cal.today}${cal.todayIsWorkingDay ? '' : ' (휴일 — 오늘 등원 기록 없음)'}\n` +
        `  S5 계획 미입력일 ${cal.s5Day} · S9 시간다름 ${cal.mismatchDay}\n` +
        `  결제승인 엑셀: ${excel}`
    );
    return cal;
}

/** S8 직전 — 전월 결제를 지워 엑셀 업로드 전 상태로 되돌린다 */
export async function clearPrevMonthVouchers(): Promise<number> {
    const { db } = await connect();
    const cal = buildCalendar();
    const snap = await db.collection('voucherPayments')
        .where('orgId', '==', ORG_ID)
        .where('yearMonth', '==', cal.prevYearMonth)
        .get();
    for (let i = 0; i < snap.docs.length; i += BATCH_LIMIT) {
        const batch = db.batch();
        snap.docs.slice(i, i + BATCH_LIMIT).forEach(d => batch.delete(d.ref));
        await batch.commit();
    }
    console.info(`[video-seed] ${cal.prevYearMonth} 결제 ${snap.size}건 삭제`);
    return snap.size;
}

/**
 * 장면 시계가 실제보다 과거일 때, 녹화 중에 쓴 일지의 작성 시각(serverTimestamp = 실제 시각)을
 * 장면 시계 직후로 당긴다 — 대시보드의 '작성: …' 이 장면 속 오늘과 어긋나지 않게 (S7 직전).
 */
export async function retimeFreshRecords(): Promise<number> {
    const { db, Timestamp } = await connect();
    const now = videoNow();
    const cal = buildCalendar(now);
    const snap = await db.collection('activityRecords')
        .where('orgId', '==', ORG_ID)
        .where('date', '==', cal.today)
        .get();
    const fresh = snap.docs.filter(d => {
        const created = d.get('createdAt');
        return created instanceof Timestamp && created.toMillis() > now.getTime() + 60_000;
    });
    const at = Timestamp.fromDate(new Date(now.getTime() + 60_000));
    for (const d of fresh) await d.ref.update({ createdAt: at, updatedAt: at });
    console.info(`[video-seed] 방금 쓴 일지 ${fresh.length}건의 작성 시각을 장면 시계로 맞춤`);
    return fresh.length;
}
