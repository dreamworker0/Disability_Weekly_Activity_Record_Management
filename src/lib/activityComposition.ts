/**
 * 활동 구성비 집계 (순수 함수 — React/Firestore 비의존).
 *
 * 월간 활동 기록지 상단 요약표에 이미 나오는 네 갈래(자체 내부 / 자체 외부 / 협력기관 /
 * 송영서비스) 시간과 비율을, 통계 화면에서 기관 전체·당사자별·기간 단위로 볼 수 있게 한다.
 *
 * 왜 필요한가 — 발달장애인 주간활동서비스 사업지침은 급여시간의 일정 비율 이상을 협력기관
 * 시설 등을 이용한 **외부활동**으로 구성하도록 하고, 지도·점검에서도 외부활동 비율과 협력기관
 * 이용 비율을 확인한다. 기록지는 당사자 한 명·한 달 단위로만 이 비율을 보여주므로, 기관 전체가
 * 기준을 충족하는지 상시 점검하려면 이용자별 출력물을 전부 열어 손으로 더해야 했다.
 *
 * ## 분모는 '총 활동시간'이다
 * 기록지 요약표와 **똑같이** 총 활동시간(= 내부+외부+협력+송영)을 분모로 쓴다. 급여시간(배정
 * 시간)을 분모로 쓰면 같은 사람·같은 달인데 기록지 출력물의 % 와 통계의 % 가 달라져 어느 쪽을
 * 관에 제출할지 알 수 없게 된다. 지침의 '급여시간 대비' 기준으로 보려면 배정시간이 분모여야
 * 하므로, 화면에서는 이 분모를 반드시 명시한다.
 *
 * ## 반올림도 기록지와 같다
 * 기록지는 `Math.round(x / total * 100)` 으로 정수 % 를 찍는다. 통계에서 소수 첫째 자리까지
 * 보여주면 같은 값이 67% / 66.7% 로 갈려 "숫자가 다르다"는 문의가 된다. 정수 반올림을 그대로
 * 따르므로, 네 비율의 합은 반올림 때문에 99% 나 101% 가 될 수 있다(기록지도 동일).
 */

/** 카테고리별 활동시간 합계 (시간 단위) */
export interface ActivityCompositionHours {
  /** 자체 내부 프로그램 이용시간 */
  internal: number;
  /** 자체 외부 프로그램 이용시간 */
  external: number;
  /** 협력기관 이용시간 */
  coop: number;
  /** 송영서비스 이용시간 */
  trans: number;
  /** 총 활동시간 = internal + external + coop + trans (기록지 요약표의 '총 활동시간') */
  total: number;
}

/** 총 활동시간을 분모로 한 구성비 (정수 %, 기록지 요약표와 같은 반올림) */
export interface ActivityCompositionRatios {
  internal: number;
  external: number;
  coop: number;
  trans: number;
  /**
   * 외부활동 계 = 자체 외부 + 협력기관.
   * 지침의 외부활동 기준은 자체 외부 프로그램과 협력기관 이용을 함께 본다 —
   * 두 값을 각각 보여주면서 합계도 함께 내야 기준 충족 여부를 판단할 수 있다.
   */
  outside: number;
}

/** 당사자 한 명의 기간 내 활동 구성 */
export interface BeneficiaryActivityComposition {
  beneficiaryId: string;
  beneficiaryName: string;
  hours: ActivityCompositionHours;
  ratios: ActivityCompositionRatios;
}

/** 한 달치 활동 구성 (기간 조회의 월별 추이용) */
export interface MonthActivityComposition {
  /** 'YYYY-MM' */
  yearMonth: string;
  hours: ActivityCompositionHours;
  ratios: ActivityCompositionRatios;
}

/** 기관 전체 + 당사자별 + 월별 구성비 (화면이 그대로 그리는 형태) */
export interface ActivityCompositionResult {
  hours: ActivityCompositionHours;
  ratios: ActivityCompositionRatios;
  /** 총 활동시간이 0 인 당사자는 제외. 외부활동 비율 낮은 순(점검 대상 우선) 정렬. */
  byBeneficiary: BeneficiaryActivityComposition[];
  /** 조회 기간의 월별 추이 (월 단위 조회면 1개) */
  monthly: MonthActivityComposition[];
}

/**
 * 지침상 외부활동 구성 기준(%).
 *
 * 발달장애인 주간활동서비스 사업지침의 '급여시간의 30% 이상 외부활동' 기준을 화면 배지에
 * 쓴다. 지침이 개정되면 이 상수만 바꾼다. 분모는 위 문서 주석대로 총 활동시간이므로,
 * 급여시간 기준과 완전히 같은 판정이 아니라는 점을 화면에서 함께 안내한다.
 */
export const OUTSIDE_ACTIVITY_TARGET_RATIO = 30;

export function emptyActivityCompositionHours(): ActivityCompositionHours {
  return { internal: 0, external: 0, coop: 0, trans: 0, total: 0 };
}

/** 두 합계를 더한다 (여러 달을 하나의 기간 합계로 누적할 때 사용) */
export function addActivityCompositionHours(
  a: ActivityCompositionHours,
  b: ActivityCompositionHours,
): ActivityCompositionHours {
  return {
    internal: a.internal + b.internal,
    external: a.external + b.external,
    coop: a.coop + b.coop,
    trans: a.trans + b.trans,
    total: a.total + b.total,
  };
}

/** 여러 합계를 하나로 더한다 (당사자별 합계 → 기관 전체 합계 등) */
export function sumActivityCompositionHours(
  values: Iterable<ActivityCompositionHours>,
): ActivityCompositionHours {
  let acc = emptyActivityCompositionHours();
  for (const v of values) acc = addActivityCompositionHours(acc, v);
  return acc;
}

/**
 * 총 활동시간을 분모로 한 구성비를 낸다. 총 활동시간이 0 이면 모두 0% (0 나눗셈 방지).
 * 반올림은 기록지 요약표와 동일한 정수 반올림.
 */
export function computeActivityCompositionRatios(hours: ActivityCompositionHours): ActivityCompositionRatios {
  const total = hours.total;
  if (total <= 0) return { internal: 0, external: 0, coop: 0, trans: 0, outside: 0 };
  const pct = (v: number) => Math.round((v / total) * 100);
  return {
    internal: pct(hours.internal),
    external: pct(hours.external),
    coop: pct(hours.coop),
    trans: pct(hours.trans),
    // 외부+협력을 먼저 더한 뒤 한 번만 반올림한다 — 각각 반올림해 더하면 최대 1%p 어긋난다.
    outside: pct(hours.external + hours.coop),
  };
}

/** 외부활동(자체 외부 + 협력기관) 구성이 지침 기준을 채웠는지 */
export function meetsOutsideActivityTarget(ratios: ActivityCompositionRatios): boolean {
  return ratios.outside >= OUTSIDE_ACTIVITY_TARGET_RATIO;
}

/** 시간을 표에 찍을 문자열로 (기록지와 같은 소수 1자리) */
export function formatCompositionHours(hours: number): string {
  return hours.toFixed(1);
}

/**
 * 월별 카테고리 합계와 당사자별 합계를 화면이 쓰는 결과 형태로 조립한다.
 *
 * @param monthlyHours 조회한 달 순서대로의 월별 합계
 * @param beneficiaryHours 당사자 id → 기간 누적 합계 (이름 포함)
 */
export function buildActivityCompositionResult(
  monthlyHours: Array<{ yearMonth: string; hours: ActivityCompositionHours }>,
  beneficiaryHours: Array<{ beneficiaryId: string; beneficiaryName: string; hours: ActivityCompositionHours }>,
): ActivityCompositionResult {
  const hours = monthlyHours.reduce(
    (acc, m) => addActivityCompositionHours(acc, m.hours),
    emptyActivityCompositionHours(),
  );

  const byBeneficiary = beneficiaryHours
    // 기간 내 활동이 전혀 없는 당사자는 표에서 뺀다 — 0h/0% 행만 길어지고 점검에 쓸 정보가 없다.
    .filter(b => b.hours.total > 0)
    .map(b => ({
      beneficiaryId: b.beneficiaryId,
      beneficiaryName: b.beneficiaryName,
      hours: b.hours,
      ratios: computeActivityCompositionRatios(b.hours),
    }))
    // 외부활동 비율이 낮은 사람이 위로 온다 — 지도·점검에서 먼저 확인해야 할 대상이다.
    // 비율이 같으면 총 활동시간이 많은 쪽을 먼저(영향이 큰 순), 그마저 같으면 이름순.
    .sort((a, b) =>
      a.ratios.outside - b.ratios.outside
      || b.hours.total - a.hours.total
      || a.beneficiaryName.localeCompare(b.beneficiaryName, 'ko'),
    );

  return {
    hours,
    ratios: computeActivityCompositionRatios(hours),
    byBeneficiary,
    monthly: monthlyHours.map(m => ({
      yearMonth: m.yearMonth,
      hours: m.hours,
      ratios: computeActivityCompositionRatios(m.hours),
    })),
  };
}

/** 로딩·오류 상태에서 화면이 그릴 빈 결과 */
export function emptyActivityCompositionResult(): ActivityCompositionResult {
  return {
    hours: emptyActivityCompositionHours(),
    ratios: computeActivityCompositionRatios(emptyActivityCompositionHours()),
    byBeneficiary: [],
    monthly: [],
  };
}
