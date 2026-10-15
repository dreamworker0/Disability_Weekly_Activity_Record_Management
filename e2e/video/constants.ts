// 소개 영상 촬영용 에뮬레이터 데이터 상수.
// 전부 가상 데이터다 — 실존 기관·인물과 무관하며, 운영 데이터를 여기 옮겨 오면 안 된다
// (이용자 정보는 민감정보). demo- 접두사 프로젝트라 운영 백엔드에는 닿지 않는다.
//
// 테스트용 E2E(e2e/emulator)와 프로젝트·포트를 분리해 두 시드가 서로를 지우지 않게 한다.
export const VIDEO_PROJECT_ID = 'demo-intro-video';

export const AUTH_EMULATOR_HOST = '127.0.0.1:9099';
export const FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';

/** 촬영 전용 dev 서버 포트 (mock E2E 5173 · 에뮬레이터 E2E 5180 과 분리) */
export const VIDEO_DEV_SERVER_PORT = 5181;

export const ORG_ID = 'video-org';
export const ORG_NAME = '예시 주간활동센터';

/** 반 이름 — 앱이 화면에서 `${group}반` 으로 붙여 쓰므로 '반' 없이 저장한다 */
export const GROUPS = ['햇살', '새싹'] as const;
export type GroupName = (typeof GROUPS)[number];

export interface VideoUser {
    uid: string;
    email: string;
    password: string;
    name: string;
    role: 'admin' | 'employee';
}

/** 로그인 계정. `admin` 과 `employee` 가 영상의 두 주인공이다. */
export const VIDEO_USERS = {
    admin: { uid: 'video-admin', email: 'admin@video.test', password: 'video-Admin!234', name: '정은주', role: 'admin' },
    employee: { uid: 'video-emp-1', email: 'employee@video.test', password: 'video-Employee!234', name: '박지원', role: 'employee' },
    employee2: { uid: 'video-emp-2', email: 'employee2@video.test', password: 'video-Employee!234', name: '이도현', role: 'employee' },
    employee3: { uid: 'video-emp-3', email: 'employee3@video.test', password: 'video-Employee!234', name: '최수빈', role: 'employee' },
    employee4: { uid: 'video-emp-4', email: 'employee4@video.test', password: 'video-Employee!234', name: '한지호', role: 'employee' },
} as const satisfies Record<string, VideoUser>;

/** 반별 담당 인력 — 첫 번째가 classMatchings.staffId (대표 담당) */
export const GROUP_STAFF: Record<GroupName, string[]> = {
    햇살: [VIDEO_USERS.employee.uid, VIDEO_USERS.employee2.uid],
    새싹: [VIDEO_USERS.employee3.uid, VIDEO_USERS.employee4.uid],
};

export interface VideoBeneficiary {
    id: string;
    name: string;
    gender: '남' | '여';
    group: GroupName;
    /** 앱 저장값 그대로 — 화면이 뒤에 '장애'를 붙인다 ('지적' → 지적장애) */
    disabilityType: '지적' | '자폐성';
    birthDate: string;
    /** 월 배정시간(국비). 전원 132 — 정산표의 기준 미달(✗)이 S10 주인공 한 명에게만 뜨게 한다. */
    allottedHours: 132;
}

const NAMES: Array<[string, '남' | '여']> = [
    ['김민준', '남'], ['이서연', '여'], ['박도윤', '남'], ['최지우', '여'], ['정하준', '남'],
    ['강서윤', '여'], ['조시우', '남'], ['윤하은', '여'], ['장주원', '남'], ['임지아', '여'],
    ['한예준', '남'], ['오수아', '여'], ['서건우', '남'], ['신채원', '여'], ['권우진', '남'],
    ['황다은', '여'], ['안선우', '남'], ['송유나', '여'], ['류현우', '남'], ['전소율', '여'],
];

export const BENEFICIARIES: VideoBeneficiary[] = NAMES.map(([name, gender], i) => ({
    id: `video-ben-${String(i + 1).padStart(2, '0')}`,
    name,
    gender,
    group: i < 10 ? '햇살' : '새싹',
    disabilityType: i % 3 === 1 ? '자폐성' : '지적',
    birthDate: `${1988 + (i % 12)}-${String((i % 12) + 1).padStart(2, '0')}-${String((i * 7) % 27 + 1).padStart(2, '0')}`,
    allottedHours: 132,
}));

/** 이름으로 이용자를 찾는다 — 장면 스크립트가 특정 인물을 가리킬 때 쓴다 */
export function beneficiaryByName(name: string): VideoBeneficiary {
    const ben = BENEFICIARIES.find(b => b.name === name);
    if (!ben) throw new Error(`촬영 시드에 없는 이용자: ${name}`);
    return ben;
}

/**
 * 장면에 등장하는 특정 상황의 주인공.
 * 시드(seed.ts)와 녹화(record.spec.ts)가 같은 값을 봐야 하므로 여기 한 곳에 둔다.
 */
export const SCENE_CAST = {
    /** S9 — 전월 하루, 일지 6시간 · 결제 6.5시간 (시간다름 1건) */
    mismatch: '이서연',
    /** S10 — 전월 결석 5일, 인정결제 기준 미달(✗) */
    belowThreshold: '강서윤',
    /** 전월 결석 1일 (기준은 달성) */
    oneAbsence: '오수아',
    /** 전월 소급결제 1건 */
    retro: '서건우',
    /** S6 — 활동지원사가 오늘 일지를 새로 쓰는 이용자 (오늘 기록 없음) */
    todayRecord: '김민준',
} as const;

/** 하루 계획틀 — 하루 6시간. org.dailyPlanTemplate 과 이용자 배정 계획틀로 함께 쓴다. */
export const TEMPLATE_ID = 'video-tmpl-basic';
export const TEMPLATE_LABEL = '기본형';
export const TEMPLATE_SLOTS = [
    { id: 'slot-am-bus', name: '오전송영', startTime: '09:00', endTime: '09:30' },
    { id: 'slot-am', name: '오전', startTime: '09:30', endTime: '12:00' },
    { id: 'slot-lunch', name: '점심', startTime: '12:00', endTime: '13:00' },
    { id: 'slot-pm', name: '오후', startTime: '13:00', endTime: '14:30' },
    { id: 'slot-pm-bus', name: '오후송영', startTime: '14:30', endTime: '15:00' },
] as const;
export type SlotName = (typeof TEMPLATE_SLOTS)[number]['name'];

/** 하루 이용 시간(분) — 결제 1건의 총시간과 같아야 대조가 '모두 일치'가 된다 */
export const DAY_MINUTES = 360;

/** 시간당 바우처 단가 (원). 앱의 MyStatsSummary 예시 단가와 맞춘다. */
export const HOURLY_RATE = 16150;

export interface VideoProgram {
    id: string;
    subCategory: string;
    midCategory: string;
    mainCategory: '내부' | '외부' | '협력' | '송영';
}

export const PROGRAMS: VideoProgram[] = [
    { id: 'video-prog-bus', subCategory: '송영서비스', midCategory: '이동지원', mainCategory: '송영' },
    { id: 'video-prog-lunch', subCategory: '점심 및 휴식', midCategory: '일상생활', mainCategory: '내부' },
    { id: 'video-prog-garden', subCategory: '원예활동', midCategory: '여가', mainCategory: '내부' },
    { id: 'video-prog-music', subCategory: '음악활동', midCategory: '여가', mainCategory: '내부' },
    { id: 'video-prog-art', subCategory: '미술활동', midCategory: '여가', mainCategory: '내부' },
    { id: 'video-prog-cook', subCategory: '요리활동', midCategory: '일상생활', mainCategory: '내부' },
    { id: 'video-prog-sport', subCategory: '체육활동', midCategory: '건강', mainCategory: '내부' },
    { id: 'video-prog-library', subCategory: '도서관 이용', midCategory: '지역사회', mainCategory: '외부' },
    { id: 'video-prog-cafe', subCategory: '카페 이용', midCategory: '지역사회', mainCategory: '외부' },
    { id: 'video-prog-swim', subCategory: '복지관 수영교실', midCategory: '건강', mainCategory: '협력' },
];

/** 요일(1=월 … 5=금)별 [오전, 오후] 프로그램. 반마다 순서를 조금 다르게 한다. */
export const WEEKLY_PROGRAMS: Record<GroupName, Record<number, [string, string]>> = {
    햇살: {
        1: ['원예활동', '체육활동'],
        2: ['음악활동', '도서관 이용'],
        3: ['미술활동', '요리활동'],
        4: ['복지관 수영교실', '카페 이용'],
        5: ['체육활동', '음악활동'],
    },
    새싹: {
        1: ['음악활동', '카페 이용'],
        2: ['원예활동', '체육활동'],
        3: ['복지관 수영교실', '미술활동'],
        4: ['요리활동', '도서관 이용'],
        5: ['미술활동', '원예활동'],
    },
};

/** S5 — 달력에서 한 날짜의 '오후' 계획을 비워 두고 녹화 중에 채운다. 그때 입력할 프로그램. */
export const S5_FILL_PROGRAM = '체육활동';

/**
 * 공휴일 (system/holidays). 운영에서는 서버 스케줄러가 공공데이터로 채우지만
 * 에뮬레이터에는 없으므로 촬영 기간에 걸리는 날짜만 넣는다.
 */
export const HOLIDAYS: Record<string, Record<string, string>> = {
    '2026': {
        '2026-01-01': '신정',
        '2026-02-16': '설날',
        '2026-02-17': '설날',
        '2026-02-18': '설날',
        '2026-03-01': '삼일절',
        '2026-03-02': '대체공휴일',
        '2026-05-05': '어린이날',
        '2026-05-24': '부처님오신날',
        '2026-05-25': '대체공휴일',
        '2026-06-03': '전국동시지방선거',
        '2026-06-06': '현충일',
        '2026-08-15': '광복절',
        '2026-08-17': '대체공휴일',
        '2026-09-24': '추석',
        '2026-09-25': '추석',
        '2026-09-26': '추석',
        '2026-10-03': '개천절',
        '2026-10-05': '대체공휴일',
        '2026-10-09': '한글날',
        '2026-12-25': '기독탄신일',
    },
};
