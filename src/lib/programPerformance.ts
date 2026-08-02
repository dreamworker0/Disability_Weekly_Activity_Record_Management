/**
 * 프로그램 참여 실적 집계 (순수 함수 — React/Firestore 비의존).
 *
 * 선택한 기간(연도 + 월 범위)과 선택한 이용자들을 기준으로
 * 대분류·중분류별 **건수 / 실인원 / 연인원** 을 낸다.
 *
 * 세 지표의 정의 (기관 요청 기준, 2026-08):
 *  - **건수**   그 분류에 속한 프로그램의 참여 기록 수. 한 사람이 여러 번 참여하면 그만큼 늘어난다.
 *  - **실인원** 기간 내 한 번이라도 참여한 **고유 이용자 수**(중복 제외).
 *  - **연인원** 기간 내 **월별 실인원의 합**. 3개월 모두 참여한 사람은 3으로 센다.
 *
 * **합계(`total`)는 각 열의 단순 합이다** (기관 요청, 2026-08-02). 한 사람이 여러 분류에
 * 참여하면 분류마다 1명씩 세어지므로 기관 전체 인원보다 커질 수 있다. 보고서 양식이 그렇게
 * 요구하는 경우가 많아 이 값을 표에 쓴다.
 *
 * 중복을 제거한 값(기관 전체 기준 고유 인원)은 `dedupedTotal` 로 함께 낸다 — 두 값이 다르면
 * 화면·엑셀에 참고로 보여, 담당자가 어느 기준을 쓸지 판단할 수 있게 한다. 기준이 확정되면
 * 표에 쓰는 값만 바꾸면 된다(행 계산은 어느 쪽이든 동일).
 */
import type { ProgramCategory } from './activityPlanProgramCategory';

/** 집계에 필요한 활동기록 최소 형태 (ActivityRecord 부분집합) */
export interface PerformanceRecord {
    beneficiaryId: string;
    /** 'YYYY-MM-DD' */
    date: string;
    /** 기록에 적힌 프로그램명 (= 분류표의 소분류) */
    programCategory: string;
    status?: string | null;
}

export interface ProgramPerformanceRow {
    mainCategory: string;
    midCategory: string;
    /** 건수 — 참여 기록 수 */
    count: number;
    /** 실인원 — 기간 내 고유 이용자 수 */
    uniquePeople: number;
    /** 연인원 — 월별 실인원의 합 */
    cumulativePeople: number;
}

export interface ProgramPerformanceResult {
    rows: ProgramPerformanceRow[];
    /** 합계 — 각 열의 단순 합 (표·엑셀에 쓰는 값) */
    total: ProgramPerformanceRow;
    /**
     * 분류를 가로질러 중복 제거한 합계 — 기관 전체 기준 고유 인원.
     * 한 사람이 여러 분류에 참여하면 `total` 보다 작다. 어느 기준을 쓸지 판단하도록 참고로 노출한다.
     * (건수는 기록 하나가 한 분류에만 속하므로 두 값이 항상 같다.)
     */
    dedupedTotal: ProgramPerformanceRow;
    /** 분류표에 없는 프로그램명 — 화면에서 '분류표를 채우라'고 안내하는 데 쓴다 */
    unclassifiedPrograms: string[];
}

/** 분류표에 없는 프로그램이 들어갈 대분류 */
export const UNCLASSIFIED_MAIN = '미분류';
/** 분류표에는 있으나 중분류가 비어 있을 때 표시할 값 */
export const EMPTY_MID = '(중분류 미지정)';

/** 대분류 표시 순서 — 분류표 상수와 같게 두고, 목록에 없는 값(신규 분류·미분류)은 뒤로 보낸다. */
const MAIN_ORDER = ['내부', '외부', '협력', '송영', '기타'];

/**
 * 이 기록을 '참여 1건'으로 볼 것인가.
 *
 * - `hidden` 은 슬롯을 비운 자리표시용 문서라 실적이 아니다.
 * - `absent` 는 결석이므로 참여가 아니다 (결석도 기록으로 남는다 — 실적에서만 뺀다).
 * - `pending_review`·`completed`·상태 없음(레거시 문서)은 실제 활동이 있었던 것으로 본다.
 *   미확인 기록을 빼면 확인 작업이 늦은 달의 실적이 통째로 빠져 보인다.
 * - 프로그램명이 비어 있으면 어느 분류로도 귀속시킬 수 없어 제외한다.
 */
export function isParticipationRecord(record: PerformanceRecord): boolean {
    if (!record.programCategory || !record.programCategory.trim()) return false;
    if (record.status === 'hidden' || record.status === 'absent') return false;
    return true;
}

/** 'YYYY-MM-DD' → 'YYYY-MM' */
function toYearMonth(date: string): string {
    return (date || '').substring(0, 7);
}

/** 연도 + 시작~종료 월 → ['YYYY-MM', ...] (시작>종료면 교환해 항상 오름차순) */
export function buildMonthRange(year: number, startMonth: number, endMonth: number): string[] {
    const from = Math.min(startMonth, endMonth);
    const to = Math.max(startMonth, endMonth);
    const months: string[] = [];
    for (let m = from; m <= to; m++) {
        months.push(`${year}-${String(m).padStart(2, '0')}`);
    }
    return months;
}

interface Bucket {
    mainCategory: string;
    midCategory: string;
    count: number;
    /** 기간 전체 고유 이용자 */
    people: Set<string>;
    /** 월(YYYY-MM) → 그 달 고유 이용자 */
    peopleByMonth: Map<string, Set<string>>;
}

function addPerson(bucket: Bucket, yearMonth: string, beneficiaryId: string): void {
    bucket.count += 1;
    bucket.people.add(beneficiaryId);
    const monthSet = bucket.peopleByMonth.get(yearMonth);
    if (monthSet) monthSet.add(beneficiaryId);
    else bucket.peopleByMonth.set(yearMonth, new Set([beneficiaryId]));
}

/** 월별 실인원의 합 = 연인원 */
function sumMonthlyPeople(peopleByMonth: Map<string, Set<string>>): number {
    let sum = 0;
    for (const set of peopleByMonth.values()) sum += set.size;
    return sum;
}

function compareRows(a: ProgramPerformanceRow, b: ProgramPerformanceRow): number {
    const ai = MAIN_ORDER.indexOf(a.mainCategory);
    const bi = MAIN_ORDER.indexOf(b.mainCategory);
    // 목록에 없는 대분류(신규 분류·미분류)는 뒤로
    const ao = ai === -1 ? MAIN_ORDER.length : ai;
    const bo = bi === -1 ? MAIN_ORDER.length : bi;
    if (ao !== bo) return ao - bo;
    if (a.mainCategory !== b.mainCategory) return a.mainCategory.localeCompare(b.mainCategory, 'ko');
    return a.midCategory.localeCompare(b.midCategory, 'ko');
}

export interface AggregateParams {
    records: PerformanceRecord[];
    /** 프로그램명 → {대분류, 중분류} — buildProgramCategoryMap 결과 */
    categoryMap: Map<string, ProgramCategory>;
    /** 선택한 이용자 ID. 비어 있으면 아무도 선택하지 않은 것으로 보고 빈 결과를 낸다. */
    beneficiaryIds: Iterable<string>;
    /** 집계 대상 월 목록 ('YYYY-MM') — buildMonthRange 결과 */
    months: string[];
}

export function aggregateProgramPerformance({
    records,
    categoryMap,
    beneficiaryIds,
    months,
}: AggregateParams): ProgramPerformanceResult {
    const selected = new Set(beneficiaryIds);
    const monthSet = new Set(months);
    const buckets = new Map<string, Bucket>();
    const totalBucket: Bucket = {
        mainCategory: '합계',
        midCategory: '',
        count: 0,
        people: new Set(),
        peopleByMonth: new Map(),
    };
    const unclassified = new Set<string>();

    for (const record of records) {
        if (!selected.has(record.beneficiaryId)) continue;
        const yearMonth = toYearMonth(record.date);
        if (!monthSet.has(yearMonth)) continue;
        if (!isParticipationRecord(record)) continue;

        const programName = record.programCategory.trim();
        const category = categoryMap.get(programName);
        // 분류표에 없는 프로그램은 버리지 않는다 — 버리면 건수가 조용히 줄어 실적이 축소된다.
        // 프로그램명을 중분류 자리에 그대로 드러내 기관이 분류표를 고칠 수 있게 한다.
        const mainCategory = category?.main?.trim() || UNCLASSIFIED_MAIN;
        const midCategory = category
            ? (category.mid?.trim() || EMPTY_MID)
            : programName;
        if (!category) unclassified.add(programName);

        const key = JSON.stringify([mainCategory, midCategory]);
        let bucket = buckets.get(key);
        if (!bucket) {
            bucket = { mainCategory, midCategory, count: 0, people: new Set(), peopleByMonth: new Map() };
            buckets.set(key, bucket);
        }
        addPerson(bucket, yearMonth, record.beneficiaryId);
        addPerson(totalBucket, yearMonth, record.beneficiaryId);
    }

    const rows = Array.from(buckets.values())
        .map<ProgramPerformanceRow>(b => ({
            mainCategory: b.mainCategory,
            midCategory: b.midCategory,
            count: b.count,
            uniquePeople: b.people.size,
            cumulativePeople: sumMonthlyPeople(b.peopleByMonth),
        }))
        .sort(compareRows);

    // 표에 쓰는 합계 = 각 열의 단순 합 (기관 요청)
    const sumOf = (pick: (row: ProgramPerformanceRow) => number) =>
        rows.reduce((sum, row) => sum + pick(row), 0);

    return {
        rows,
        total: {
            mainCategory: '합계',
            midCategory: '',
            count: sumOf(r => r.count),
            uniquePeople: sumOf(r => r.uniquePeople),
            cumulativePeople: sumOf(r => r.cumulativePeople),
        },
        dedupedTotal: {
            mainCategory: '합계(중복 제거)',
            midCategory: '',
            count: totalBucket.count,
            uniquePeople: totalBucket.people.size,
            cumulativePeople: sumMonthlyPeople(totalBucket.peopleByMonth),
        },
        unclassifiedPrograms: Array.from(unclassified).sort((a, b) => a.localeCompare(b, 'ko')),
    };
}
