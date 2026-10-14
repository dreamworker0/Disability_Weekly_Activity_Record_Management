// 촬영용 데이터 생성 — Firestore 에 쓰기 전의 순수 계산만 둔다(시드·녹화 양쪽에서 import).
//
// 두 달을 다룬다:
//  - 전월(prev): 다 끝난 한 달. 결제 업로드(S8)·대조(S9)·정산(S10)·기록지 출력(S11) 장면이 본다.
//  - 당월(cur) : 진행 중인 달. 계획 달력(S5)·오늘 일지(S6)·대시보드(S7) 장면이 본다.
// 날짜는 녹화하는 날 기준으로 계산되므로, 언제 돌려도 화면에 '이번 달'과 '지난달'이 채워진다.
import {
    BENEFICIARIES,
    DAY_MINUTES,
    GROUP_STAFF,
    HOLIDAYS,
    HOURLY_RATE,
    PROGRAMS,
    SCENE_CAST,
    TEMPLATE_SLOTS,
    VIDEO_USERS,
    WEEKLY_PROGRAMS,
    beneficiaryByName,
    type SlotName,
    type VideoBeneficiary,
} from './constants';
import { parseAmount, parseDateString, parseUsedHours, type VoucherRow } from '../../src/utils/voucherParserUtils';

// ───────────────────────── 날짜 ─────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
export const toDateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toYearMonth = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

function parseDateStr(dateStr: string): Date {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
}

export function isHoliday(dateStr: string): boolean {
    return Boolean(HOLIDAYS[dateStr.slice(0, 4)]?.[dateStr]);
}

export function isWorkingDay(dateStr: string): boolean {
    const dow = parseDateStr(dateStr).getDay();
    return dow >= 1 && dow <= 5 && !isHoliday(dateStr);
}

/** 해당 월의 평일(공휴일 제외) 목록 */
export function workingDaysOf(yearMonth: string): string[] {
    const [y, m] = yearMonth.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const days: string[] = [];
    for (let d = 1; d <= last; d++) {
        const ds = `${yearMonth}-${pad(d)}`;
        if (isWorkingDay(ds)) days.push(ds);
    }
    return days;
}

/**
 * 장면 시계 — 화면 속 '지금'.
 *  1. VIDEO_NOW 환경변수 (YYYY-MM-DDTHH:mm, 로컬 시각) — 반드시 실제 시각보다 과거여야 한다
 *  2. 평일 09~17시에 녹화하면 실제 시각
 *  3. 그 밖이면 실제 시각 이전의 가장 최근 평일 10:20
 * 실제보다 미래로 두면 브라우저가 로그인 토큰을 만료로 보고 갱신을 반복하므로 과거로만 돌린다.
 */
export function videoNow(real: Date = new Date()): Date {
    const fixed = process.env.VIDEO_NOW;
    if (fixed) {
        const d = new Date(fixed);
        if (Number.isNaN(d.getTime()) || d > real) throw new Error(`VIDEO_NOW 는 지금보다 과거의 로컬 시각이어야 합니다: ${fixed}`);
        return d;
    }
    const hour = real.getHours();
    if (isWorkingDay(toDateStr(real)) && hour >= 9 && hour < 17) return real;
    const d = new Date(real);
    d.setHours(10, 20, 0, 0);
    while (!isWorkingDay(toDateStr(d)) || d > real) {
        d.setDate(d.getDate() - 1);
        d.setHours(10, 20, 0, 0);
    }
    return d;
}

export interface VideoCalendar {
    today: string;
    /** 오늘이 평일이면 오늘 등원 기록을 시드한다 */
    todayIsWorkingDay: boolean;
    prevYearMonth: string;
    curYearMonth: string;
    prevDays: string[];
    curDays: string[];
    /** 당월 중 오늘 이전 평일 — 이미 일지가 쌓인 날 */
    curPastDays: string[];
    /** S5 — 햇살반 '오후' 계획을 비워 두는 날 */
    s5Day: string;
    /** S9 — 일지와 결제 시간이 다른 날 */
    mismatchDay: string;
    /** S10 — 결석 5일 */
    belowThresholdAbsentDays: string[];
    oneAbsenceDay: string;
    retroDay: string;
}

export function buildCalendar(now: Date = videoNow()): VideoCalendar {
    const today = toDateStr(now);
    const curYearMonth = toYearMonth(now);
    const prevYearMonth = toYearMonth(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    const prevDays = workingDaysOf(prevYearMonth);
    const curDays = workingDaysOf(curYearMonth);
    const curPastDays = curDays.filter(d => d < today);

    if (prevDays.length < 15 || curDays.length < 10) {
        throw new Error(`평일이 너무 적은 달입니다 (전월 ${prevDays.length}일, 당월 ${curDays.length}일)`);
    }

    // S5 는 앞으로 다가올 날이 자연스럽다. 이번 달에 남은 평일이 없으면 지난 평일 중 마지막 날.
    const s5Day = curDays.find(d => d > today) ?? curDays[curDays.length - 1];

    return {
        today,
        todayIsWorkingDay: isWorkingDay(today),
        prevYearMonth,
        curYearMonth,
        prevDays,
        curDays,
        curPastDays,
        s5Day,
        mismatchDay: prevDays[2],
        belowThresholdAbsentDays: prevDays.slice(5, 10),
        oneAbsenceDay: prevDays[11],
        retroDay: prevDays[8],
    };
}

// ───────────────────────── 계획 · 기록 ─────────────────────────

const programByName = new Map(PROGRAMS.map(p => [p.subCategory, p]));

/** 이용자·날짜·시간대의 계획 프로그램 */
export function programFor(ben: VideoBeneficiary, dateStr: string, slot: SlotName): string {
    if (slot === '오전송영' || slot === '오후송영') return '송영서비스';
    if (slot === '점심') return '점심 및 휴식';
    const dow = parseDateStr(dateStr).getDay();
    const [am, pm] = WEEKLY_PROGRAMS[ben.group][dow];
    return slot === '오전' ? am : pm;
}

const CONTENT: Record<string, string[]> = {
    송영서비스: ['등원 송영. 승하차 시 안전벨트 착용을 스스로 확인함.', '하원 송영. 이동 중 창밖 풍경을 보며 대화함.'],
    '점심 및 휴식': ['점심 식사 후 양치 지도. 식판 정리를 스스로 함.', '점심 식사. 반찬을 골고루 먹도록 지원함.'],
    원예활동: ['화분에 상추 모종을 옮겨 심고 물 주는 순서를 익힘.', '텃밭 잡초 뽑기와 방울토마토 수확에 참여함.'],
    음악활동: ['리듬 악기로 박자 맞추기. 좋아하는 노래를 끝까지 따라 부름.', '핸드벨 합주 연습. 자기 순서를 기다렸다가 연주함.'],
    미술활동: ['수채화로 가을 나뭇잎 그리기. 색을 스스로 골라 칠함.', '점토로 컵 만들기. 손 힘 조절을 연습함.'],
    요리활동: ['샌드위치 만들기. 재료 순서를 그림 카드로 확인하며 완성함.', '과일 꼬치 만들기. 칼 대신 안전 도구 사용법을 익힘.'],
    체육활동: ['실내 볼링과 스트레칭. 차례 지키기를 잘 함.', '공 던지고 받기. 동료와 짝을 이뤄 참여함.'],
    '도서관 이용': ['구립도서관 방문. 읽고 싶은 책을 직접 고르고 대출함.', '도서관 그림책 코너 이용. 사서에게 인사하기 연습.'],
    '카페 이용': ['인근 카페에서 직접 주문하고 결제함.', '카페 이용. 메뉴판을 보고 음료를 고르는 연습.'],
    '복지관 수영교실': ['복지관 수영교실 참여. 킥판 잡고 발차기 연습.', '수영교실 참여. 탈의와 소지품 정리를 스스로 함.'],
};

export function supportContentFor(program: string, dateStr: string): string {
    const variants = CONTENT[program] ?? [`${program} 참여.`];
    return variants[parseDateStr(dateStr).getDate() % variants.length];
}

/** 이용자의 담당 인력 — 반의 두 인력이 이용자를 반씩 나눠 맡는다 */
export function staffFor(ben: VideoBeneficiary): string {
    const staff = GROUP_STAFF[ben.group];
    const idx = BENEFICIARIES.filter(b => b.group === ben.group).indexOf(ben);
    return staff[idx < 5 ? 0 : 1];
}

const userNameByUid = new Map<string, string>(Object.values(VIDEO_USERS).map(u => [u.uid, u.name]));
export const staffNameOf = (uid: string) => userNameByUid.get(uid) ?? '';

export interface PlanDoc {
    id: string;
    date: string;
    group: string;
    beneficiaryId: string;
    timeSlot: string;
    program: string;
    programMainCategory: string;
    programMidCategory: string;
}

export function buildPlans(cal: VideoCalendar): PlanDoc[] {
    const plans: PlanDoc[] = [];
    for (const ben of BENEFICIARIES) {
        for (const date of [...cal.prevDays, ...cal.curDays]) {
            for (const slot of TEMPLATE_SLOTS) {
                // S5: 햇살반 '오후'를 비워 달력에 'X' 를 띄운다 — 녹화 중에 채운다
                if (date === cal.s5Day && ben.group === '햇살' && slot.name === '오후') continue;
                const program = programFor(ben, date, slot.name);
                const prog = programByName.get(program);
                plans.push({
                    id: `vp-${ben.id}-${date}-${slot.id}`,
                    date,
                    group: ben.group,
                    beneficiaryId: ben.id,
                    timeSlot: slot.name,
                    program,
                    programMainCategory: prog?.mainCategory ?? '',
                    programMidCategory: prog?.midCategory ?? '',
                });
            }
        }
    }
    return plans;
}

export interface RecordDoc {
    id: string;
    date: string;
    beneficiaryId: string;
    beneficiaryName: string;
    timeSlot: string | null;
    programCategory: string;
    startTime: string;
    endTime: string;
    status: 'completed' | 'pending_review' | 'absent';
    supportContent: string;
    specialNote: string | null;
    bodyTemp: string | null;
    createdBy: string;
    /** 작성 시각 (로컬) */
    createdAt: Date;
}

function absentDaysOf(ben: VideoBeneficiary, cal: VideoCalendar): string[] {
    if (ben.name === SCENE_CAST.belowThreshold) return cal.belowThresholdAbsentDays;
    if (ben.name === SCENE_CAST.oneAbsence) return [cal.oneAbsenceDay];
    return [];
}

const at = (dateStr: string, hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    const d = parseDateStr(dateStr);
    d.setHours(h, m, 0, 0);
    return d;
};

/**
 * 전월: 관리자 방식의 시간대별 완료 기록 (기록지가 시간대마다 채워진다).
 * 당월: 활동지원사 방식의 하루 단위 기록 (등원·하원) — 지난 평일은 확인 완료, 오늘은 일부 검토 대기.
 */
export function buildRecords(cal: VideoCalendar, now: Date = videoNow()): RecordDoc[] {
    const records: RecordDoc[] = [];

    for (const ben of BENEFICIARIES) {
        const absent = new Set(absentDaysOf(ben, cal));
        const staff = staffFor(ben);
        for (const date of cal.prevDays) {
            if (absent.has(date)) {
                records.push({
                    id: `vr-${ben.id}-${date}-absent`,
                    date,
                    beneficiaryId: ben.id,
                    beneficiaryName: ben.name,
                    timeSlot: null,
                    programCategory: '',
                    startTime: '',
                    endTime: '',
                    status: 'absent',
                    supportContent: '',
                    specialNote: '감기 증상으로 결석 (보호자 연락)',
                    bodyTemp: null,
                    createdBy: staff,
                    createdAt: at(date, '08:50'),
                });
                continue;
            }
            for (const slot of TEMPLATE_SLOTS) {
                const program = programFor(ben, date, slot.name);
                records.push({
                    id: `vr-${ben.id}-${date}-${slot.id}`,
                    date,
                    beneficiaryId: ben.id,
                    beneficiaryName: ben.name,
                    timeSlot: slot.name,
                    programCategory: program,
                    startTime: slot.startTime,
                    endTime: slot.endTime,
                    status: 'completed',
                    supportContent: supportContentFor(program, date),
                    specialNote: null,
                    bodyTemp: '36.5',
                    createdBy: staff,
                    createdAt: at(date, '15:30'),
                });
            }
        }

        for (const date of cal.curPastDays) {
            const am = programFor(ben, date, '오전');
            const pm = programFor(ben, date, '오후');
            records.push({
                id: `vr-${ben.id}-${date}-day`,
                date,
                beneficiaryId: ben.id,
                beneficiaryName: ben.name,
                timeSlot: null,
                programCategory: '',
                startTime: '09:00',
                endTime: '15:00',
                status: 'completed',
                supportContent: `오전 ${am}, 오후 ${pm} 참여. ${supportContentFor(am, date)}`,
                specialNote: null,
                bodyTemp: '36.6',
                createdBy: staff,
                createdAt: at(date, '15:10'),
            });
        }
    }

    // 오늘: S6 주인공(오늘 일지 없음)과 결석 1명을 빼고 모두 등원. 최근 3건만 검토 대기.
    if (cal.todayIsWorkingDay) {
        const absentToday = beneficiaryByName('황다은');
        const present = BENEFICIARIES.filter(b => b.name !== SCENE_CAST.todayRecord && b.id !== absentToday.id);
        present.forEach((ben, i) => {
            records.push({
                id: `vr-${ben.id}-${cal.today}-day`,
                date: cal.today,
                beneficiaryId: ben.id,
                beneficiaryName: ben.name,
                timeSlot: null,
                programCategory: '',
                startTime: `09:${pad(i % 12)}`,
                endTime: '',
                status: i >= present.length - 3 ? 'pending_review' : 'completed',
                supportContent: '등원. 컨디션 양호, 오전 활동 준비 중.',
                specialNote: null,
                bodyTemp: '36.5',
                createdBy: staffFor(ben),
                createdAt: new Date(now.getTime() - (present.length - i) * 4 * 60_000),
            });
        });
        records.push({
            id: `vr-${absentToday.id}-${cal.today}-absent`,
            date: cal.today,
            beneficiaryId: absentToday.id,
            beneficiaryName: absentToday.name,
            timeSlot: null,
            programCategory: '',
            startTime: '',
            endTime: '',
            status: 'absent',
            supportContent: '',
            specialNote: '병원 진료로 결석 (보호자 연락)',
            bodyTemp: null,
            createdBy: staffFor(absentToday),
            createdAt: new Date(now.getTime() - 90 * 60_000),
        });
    }
    return records;
}

// ───────────────────────── 바우처 결제 ─────────────────────────

/** 결제승인 엑셀 한 행 — 헤더 이름이 곧 키다 (src/utils/voucherParser.worker.ts 가 읽는 열) */
export type VoucherExcelRow = Record<string, string | number>;

const hmm = (minutes: number) => Math.trunc(minutes / 60) * 100 + (minutes % 60);
const amountFor = (minutes: number) => Math.round((minutes / 60) * HOURLY_RATE);

function addMinutes(dateStr: string, hhmm: string, minutes: number): string {
    const d = at(dateStr, hhmm);
    d.setMinutes(d.getMinutes() + minutes);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 전월 결제승인 엑셀 행. 정렬은 승인일시 순.
 * - 결석일은 결제 없음
 * - S9 주인공은 하루만 6시간 30분 결제 (일지는 6시간) → '시간다름' 1건
 * - 소급결제 1건 — 실제 엑셀처럼 보이게 하는 장치이며 대조 결과는 '모두 일치'
 * 승인취소 후 재결제 쌍은 넣지 않는다: 일별 대조는 짝지어 상쇄하지만 월 합계(정산표·요약 카드)는
 * 원 정상결제까지 세어 그 이용자만 시간이 부풀어 보인다.
 */
export function buildVoucherExcelRows(cal: VideoCalendar): VoucherExcelRow[] {
    type Draft = { approvedAt: string; row: VoucherExcelRow };
    const drafts: Draft[] = [];

    for (const ben of BENEFICIARIES) {
        const absent = new Set(absentDaysOf(ben, cal));
        const staffName = staffNameOf(staffFor(ben));
        cal.prevDays.forEach((date, dayIdx) => {
            if (absent.has(date)) return;
            const minutes = ben.name === SCENE_CAST.mismatch && date === cal.mismatchDay ? DAY_MINUTES + 30 : DAY_MINUTES;
            const endHHmm = addMinutes(date, '09:00', minutes);
            const benIdx = BENEFICIARIES.indexOf(ben);
            const approvedHHmm = addMinutes(date, endHHmm, 2 + (benIdx % 10));
            const base = {
                '결제구분': '정상결제',
                '사업유형': '장애인주간활동',
                '서비스유형': '주간활동',
                '대상자명': ben.name,
                '대상자 인원': '1인',
                '제공인력명': staffName,
                '총금액': amountFor(minutes),
                '총시간': hmm(minutes),
                '시작시간': `${date} 09:00:00`,
                '종료시간': `${date} ${endHHmm}:00`,
                '결제방식': '단말기',
                '소급사유': '',
            };
            const isRetro = ben.name === SCENE_CAST.retro && date === cal.retroDay;
            if (isRetro) {
                // 다음 평일 오전에 소급 결제
                const next = cal.prevDays[dayIdx + 1] ?? date;
                drafts.push({
                    approvedAt: `${next} 10:${pad(10 + (benIdx % 10))}:00`,
                    row: { ...base, '결제구분': '소급결제', '소급사유': '단말기 통신 오류로 당일 결제 실패' },
                });
                return;
            }
            drafts.push({ approvedAt: `${date} ${approvedHHmm}:${pad((benIdx * 7) % 60)}`, row: base });
        });
    }

    drafts.sort((a, b) => a.approvedAt.localeCompare(b.approvedAt));
    return drafts.map(d => ({ '승인일시': d.approvedAt, ...d.row }));
}

/**
 * 엑셀 행 → 앱이 업로드 때 만드는 VoucherRow.
 * src/utils/voucherParser.worker.ts 의 매핑과 같아야 한다 — 시드한 결제와 S8 에서 엑셀로
 * 올린 결제가 같은 문서가 되어야 S9·S10 이 어느 쪽으로 찍어도 같은 화면이 나온다.
 */
export function toVoucherRows(rows: VoucherExcelRow[]): VoucherRow[] {
    return rows.map((r, i) => ({
        seq: i + 1,
        approvedAt: parseDateString(r['승인일시']),
        paymentType: String(r['결제구분'] || ''),
        businessType: String(r['사업유형'] || ''),
        serviceType: String(r['서비스유형'] || '주간활동'),
        beneficiaryName: String(r['대상자명'] || ''),
        headcount: String(r['대상자 인원'] || ''),
        staffName: String(r['제공인력명'] || ''),
        amount: parseAmount(r['총금액']),
        usedHours: parseUsedHours(r['총시간']),
        startTime: String(r['시작시간'] || ''),
        endTime: String(r['종료시간'] || ''),
        paymentMethod: String(r['결제방식'] || ''),
        retroReason: String(r['소급사유'] || ''),
    }));
}

/** 엑셀 파일 이름 — 녹화 스크립트가 업로드할 때도 같은 이름을 쓴다 */
export const voucherExcelFileName = (prevYearMonth: string) => `결제승인_${prevYearMonth}.xlsx`;
