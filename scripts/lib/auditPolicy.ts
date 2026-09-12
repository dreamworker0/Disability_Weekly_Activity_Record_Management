/**
 * auditPolicy — `npm audit` 결과를 **차단할지 경고할지** 판정한다.
 *
 * ## 왜 프로덕션과 개발 의존성을 나누나
 *
 * 예전 규칙은 "Critical 이면 차단, High 면 경고" 하나였다. 그런데 High 가 경고인 이유는
 * **devDependency 의 High 가 흔해서** 였다 — 빌드 도구 체인에 권고가 하나 뜰 때마다 푸시가
 * 막히면 게이트를 꺼 버리게 된다. 문제는 그 완화가 **배포물에 들어가는 의존성에도 똑같이
 * 적용**됐다는 것이다.
 *
 * 실제로 2026-09-12 에 `functions` 의 프로덕션 의존성 `nodemailer` 에 High 4건(수신 도메인
 * 검증 우회 포함)이 있었는데, pre-push 가 경고만 찍고 통과시켰다. 그 메일 수신 주소는
 * 비로그인 기관 신청으로 들어온 외부 입력이라 실제 공격면이었다.
 *
 * 그래서 기준을 **어디에 들어가는가**로 나눈다:
 *
 * | 스코프 | Critical | High | 그 이하 |
 * |---|---|---|---|
 * | 프로덕션(`--omit=dev`) | 차단 | **차단** | 경고 |
 * | 개발 전용 | 차단 | 경고 | 경고 |
 *
 * 개발 전용 Critical 을 계속 차단하는 것은 **기존 동작을 그대로 남긴 것**이다. 이 변경은
 * 차단 범위를 넓히기만 하고 좁히지 않는다 — 게이트를 손볼 때 조용히 느슨해지는 쪽이
 * 가장 위험하기 때문이다.
 */

export type Severity = 'critical' | 'high' | 'moderate' | 'low';

export interface AuditCounts {
    critical: number;
    high: number;
    moderate: number;
    low: number;
}

export function emptyCounts(): AuditCounts {
    return { critical: 0, high: 0, moderate: 0, low: 0 };
}

/**
 * `npm audit --json` 출력에서 심각도별 개수를 센다.
 *
 * 파싱에 실패하면 **빈 값이 아니라 `null`** 을 돌려준다. 0건과 "못 읽었다"를 같은 값으로
 * 뭉개면 audit 이 깨진 날 게이트가 조용히 초록이 된다 — 호출부가 구분해서 다루도록 한다.
 */
export function parseAuditCounts(rawJson: string): AuditCounts | null {
    let audit: unknown;
    try {
        audit = JSON.parse(rawJson);
    } catch {
        return null;
    }
    const vulns = (audit as { vulnerabilities?: Record<string, { severity?: string }> })?.vulnerabilities;
    if (!vulns || typeof vulns !== 'object') return null;

    const counts = emptyCounts();
    for (const info of Object.values(vulns)) {
        const severity = (info?.severity ?? 'low') as Severity;
        if (severity in counts) counts[severity] += 1;
    }
    return counts;
}

/**
 * 개발 전용 취약점 수 = 전체 − 프로덕션.
 *
 * 프로덕션과 개발 양쪽에 걸린 패키지는 두 집계 모두에 한 번씩 잡히므로 차이가 0이 되고,
 * 개발에만 있는 것만 남는다. 음수는 0으로 접는다 — 두 audit 사이에 권고가 갱신되면 이론상
 * 어긋날 수 있는데, 그걸 음수로 보여 주는 것보다 0으로 두는 편이 읽기 쉽다.
 */
export function devOnlyCounts(all: AuditCounts, prod: AuditCounts): AuditCounts {
    return {
        critical: Math.max(0, all.critical - prod.critical),
        high: Math.max(0, all.high - prod.high),
        moderate: Math.max(0, all.moderate - prod.moderate),
        low: Math.max(0, all.low - prod.low),
    };
}

export interface AuditScope {
    /** 화면에 찍을 이름 (예: `Cloud Functions`) */
    label: string;
    /** 배포물에 들어가는 의존성 (`npm audit --omit=dev`) */
    prod: AuditCounts;
    /** 개발 전용 의존성 */
    dev: AuditCounts;
    /** audit 자체를 읽지 못했는가 */
    unreadable?: boolean;
}

export interface AuditOutcome {
    /** true 면 `process.exit(1)` — 푸시·CI 를 막는다 */
    block: boolean;
    /** 사람이 읽을 결론 (여러 줄) */
    lines: string[];
}

/**
 * 스코프별 집계로 최종 판정을 낸다.
 *
 * audit 을 읽지 못한 스코프는 **차단하지 않는다.** 오프라인·레지스트리 장애로 푸시가
 * 통째로 막히는 쪽이 더 나쁘고, 그 경우 취약점이 있다는 근거도 없다. 대신 눈에 띄게 알린다.
 */
export function decideAuditOutcome(scopes: AuditScope[]): AuditOutcome {
    const lines: string[] = [];
    const blockers: string[] = [];

    for (const scope of scopes) {
        if (scope.unreadable) {
            lines.push(`⚠️  ${scope.label}: audit 결과를 읽지 못했습니다 (판정 제외).`);
            continue;
        }
        // 프로덕션 — 배포물에 들어간다. Critical·High 모두 차단.
        if (scope.prod.critical > 0) {
            blockers.push(`${scope.label} 프로덕션 Critical ${scope.prod.critical}건`);
        }
        if (scope.prod.high > 0) {
            blockers.push(`${scope.label} 프로덕션 High ${scope.prod.high}건`);
        }
        // 개발 전용 — Critical 만 차단(기존 동작 유지). High 이하는 경고.
        if (scope.dev.critical > 0) {
            blockers.push(`${scope.label} 개발 의존성 Critical ${scope.dev.critical}건`);
        }
        if (scope.dev.high > 0) {
            lines.push(`⚠️  ${scope.label} 개발 의존성 High ${scope.dev.high}건 — 배포물에는 들어가지 않습니다. 여유 있을 때 정리하세요.`);
        }
    }

    if (blockers.length > 0) {
        return {
            block: true,
            lines: [
                '🚨 배포에 영향을 주는 취약점이 있어 중단합니다:',
                ...blockers.map((b) => `   · ${b}`),
                '',
                '   프로덕션 의존성은 사용자에게 그대로 나갑니다. `npm audit fix` 로 같은',
                '   메이저 안에서 해결되는지 먼저 보고, 안 되면 조치 계획을 남기세요.',
                ...lines,
            ],
        };
    }

    return {
        block: false,
        lines: lines.length > 0 ? lines : ['✅ 배포에 영향을 주는 취약점 없음'],
    };
}
