/**
 * 에뮬레이터 테스트가 **유일한 검증**이 되지 않게 한다.
 *
 * ## 왜 필요한가
 *
 * `functions/package.json` 의 jest 설정이 `testPathIgnorePatterns: ["/node_modules/", "emulator"]`
 * 이므로, 경로에 `emulator` 가 들어간 파일은 `npm test`·pre-commit 에서 **제외된다.**
 * 2026-11 전에는 CI 도 그 `npm test` 만 돌려 `*.emulator.test.ts` 가 **한 번도 실행되지 않았다.**
 * 지금은 CI 의 별도 단계(`Functions emulator tests`)가 돌리지만, 이 표는 그대로 둔다 —
 * 커밋 전 훅과 로컬 `npm test` 는 여전히 에뮬레이터 없이 돌고, 미러 테스트(R14)는 통과해도
 * 배포 코드가 맞다는 근거가 못 되기 때문이다. 경계 판정은 에뮬레이터 없이도 지켜야 한다.
 *
 * 이 고장 방식은 조용하다. 파일은 존재하고, 이름은 그럴듯하고, 로컬에서
 * `npm run test:emulator` 로 돌리면 초록이다. 그래서 "이 함수는 테스트가 있다" 고 믿게 되는데
 * 관문은 하나도 없다 — 실제로 `reactivateUser` 가 그 상태였다(에뮬레이터 테스트가 유일한
 * 검증이었고 CI 에서 돌지 않았다). 게다가 `joinOrganization.emulator.test.ts` 는 실제 핸들러를
 * 부르지 않고 **로직을 복제한 미러**라, 통과해도 배포되는 코드가 맞다는 근거가 못 된다(R14).
 *
 * 그래서 산문 규칙 대신 이 표로 강제한다. 새 `*.emulator.test.ts` 를 추가하면 **CI 에서 도는
 * 대응 테스트를 함께 적어야** 이 테스트가 통과한다.
 *
 * ⚠️ **파일 이름에 `emulator` 를 넣지 말 것.** 제외 패턴은 파일명이 아니라 **경로 전체**에
 *    걸리므로, 이 게이트를 `emulatorTestCoverage.test.ts` 로 만들면 게이트 자신이 CI 에서
 *    제외된다 — 작성 중 실제로 그렇게 됐고, `npx jest` 가 "0 matches" 를 낸 덕에 알아챘다.
 *
 * ## 표를 채울 때
 *
 * - `ciTests` 는 **실제로 CI 에서 도는** 파일이어야 한다(경로에 `emulator` 가 없어야 한다).
 * - 대응 테스트가 에뮬레이터 테스트의 **모든** 케이스를 덮을 필요는 없다. 덮어야 하는 것은
 *   **경계**다 — 권한·격리·금액·파기처럼 틀리면 되돌릴 수 없는 판정.
 * - 덮지 못한 부분이 있으면 `note` 에 남긴다. 빈 문자열을 허용하지 않는 이유가 그것이다.
 */
import { readdirSync, existsSync } from "fs";
import { join } from "path";

const DIR = __dirname;

interface Counterpart {
    /** CI(`npm test`)에서 실제로 도는 대응 테스트 파일 */
    ciTests: string[];
    /** 대응 관계와 남은 공백 */
    note: string;
}

const CI_COUNTERPARTS: Record<string, Counterpart> = {
    "setCustomClaims.emulator.test.ts": {
        ciTests: ["customClaims.test.ts", "setCustomClaimsWiring.test.ts"],
        note: "실제 syncCustomClaims 를 부르는 6개 시나리오(설정·변경·삭제·무변경·복구·계정없음)가 "
            + "customClaims.test.ts 에 1:1로 있다. 에뮬레이터 쪽이 더 보는 것은 실제 Auth SDK 왕복뿐.",
    },
    "disableUser.emulator.test.ts": {
        ciTests: ["disableUserPrivilegeGuard.test.ts", "ensureAccessRevoked.test.ts"],
        note: "권한 경계(교차 기관·비admin·superAdmin 대상)와 '실제 회수(claims 삭제 + Auth disable)' "
            + "호출을 disableUserPrivilegeGuard 가 고정한다. 회수 자체의 동작은 ensureAccessRevoked.",
    },
    "reactivateUser.emulator.test.ts": {
        ciTests: ["reactivateUserGuard.test.ts"],
        note: "2026-09 추가. 그 전에는 CI 관문이 전혀 없었다 — 접근을 되살리는 함수인데도.",
    },
    "joinOrganization.emulator.test.ts": {
        ciTests: ["joinOrganizationRoleElection.test.ts", "joinOrganizationInviteCode.test.ts"],
        note: "에뮬레이터 파일은 실제 핸들러가 아니라 로직 복제 미러다(R14) — 조건을 바꾸면 양쪽을 "
            + "같이 고쳐야 한다. 실제 핸들러 기준 검증은 이 두 파일이 한다(역할 선출 / 코드 조회·사전등록).",
    },
    "createOrder.emulator.test.ts": {
        ciTests: ["createOrderBillingGate.test.ts", "paymentBillingBasis.test.ts", "paymentRateLimit.test.ts"],
        note: "무료기간 게이트·청구 기준일·중복 결제·호출자 자격을 CI 에서 본다. "
            + "에뮬레이터 쪽이 더 보는 것은 billingSnapshots 문서가 실제로 남는지.",
    },
    "autoPurgeOrgs.emulator.test.ts": {
        ciTests: ["autoPurgeOrgs.test.ts", "orgDataPurgeCoverage.test.ts", "auditDataWrite.test.ts"],
        note: "단계 순서·실패 시 기관 문서 보존(재시도)은 autoPurgeOrgs.test, 파기 목록이 rules 의 모든 "
            + "컬렉션을 분류하는지는 orgDataPurgeCoverage, 파기 중 건별 감사로그 생략은 auditDataWrite 가 본다. "
            + "⚠️ 남은 공백: BulkWriter·recursiveDelete 가 실제로 하위 컬렉션까지 지우는지와 다른 기관을 "
            + "건드리지 않는지는 에뮬레이터에서만 확인된다.",
    },
    "computeDashboardStats.emulator.test.ts": {
        ciTests: ["computeDashboardStats.test.ts", "dashboardBuilder.test.ts", "dashboardScanPath.test.ts"],
        note: "집계 산식·스캔 경로는 CI 에서 본다. ⚠️ 남은 공백: 실제 Firestore 에 캐시 문서가 "
            + "스키마 v2 로 쓰이는지는 에뮬레이터에서만 확인된다(권한·금액 판정이 아니라 우선순위를 낮췄다).",
    },
};

function emulatorTestFiles(): string[] {
    return readdirSync(DIR).filter((f) => f.endsWith(".emulator.test.ts"));
}

describe("에뮬레이터 테스트 — CI 대응 관문", () => {
    it("모든 *.emulator.test.ts 가 표에 있다 (새로 추가하면 대응 테스트를 함께 적을 것)", () => {
        expect(emulatorTestFiles().sort()).toEqual(Object.keys(CI_COUNTERPARTS).sort());
    });

    it("표에 있는 에뮬레이터 파일이 실제로 존재한다 (지운 파일이 표에 남지 않게)", () => {
        for (const file of Object.keys(CI_COUNTERPARTS)) {
            expect(existsSync(join(DIR, file))).toBe(true);
        }
    });

    it.each(Object.entries(CI_COUNTERPARTS))(
        "%s 의 대응 테스트가 존재하고 CI 에서 돈다",
        (_emulatorFile, { ciTests }) => {
            expect(ciTests.length).toBeGreaterThan(0);
            for (const ci of ciTests) {
                // 경로에 'emulator' 가 들어가면 jest 가 제외하므로 대응 테스트가 될 수 없다.
                expect(ci).not.toMatch(/emulator/);
                expect(existsSync(join(DIR, ci))).toBe(true);
            }
        },
    );

    it.each(Object.entries(CI_COUNTERPARTS))(
        "%s 에 대응 관계 설명이 있다",
        (_emulatorFile, { note }) => {
            expect(note.trim().length).toBeGreaterThan(20);
        },
    );

    /**
     * 이 게이트 자체가 조용히 무력화되는 방식 — jest 설정에서 `emulator` 제외가 사라지면
     * 표는 의미가 없어진다(그때는 에뮬레이터 테스트가 CI 에서 돌기 시작하므로 좋은 변화지만,
     * 표를 그대로 두면 근거 없는 유지보수 부담이 된다). 설정을 고정해 함께 드리프트하게 한다.
     */
    it("jest 설정이 여전히 emulator 경로를 제외한다 (이 표의 전제)", () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const pkg = require("../../package.json");
        expect(pkg.jest.testPathIgnorePatterns).toContain("emulator");
    });
});
