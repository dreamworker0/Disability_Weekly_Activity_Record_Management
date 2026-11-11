import {
    AUDIT_RETENTION_DAYS,
    PERMISSION_RETENTION_DAYS,
    PLATFORM_LOG_ORG,
    diffChangedFields,
    expireAtFrom,
    isMeaningfulChange,
    isPermissionChange,
    pickBulkDeleteIntent,
    readBulkMarker,
    resolveLogOrgId,
    resolveSubjectIds,
    resolveWriteAction,
    retentionDaysFor,
    toYearMonthKst,
} from "../utils/auditLog";
import { buildArchiveUri, previousYearMonthKst } from "../scheduler/archiveAccessLogs";

describe("auditLog — 접속기록 공통 로직", () => {
    describe("diffChangedFields", () => {
        it("변경된 필드 '이름'만 낸다 — 값은 반환하지 않는다", () => {
            const before = { name: "홍길동", disabilityType: "지적장애", allottedHours: 132 };
            const after = { name: "홍길동", disabilityType: "자폐성장애", allottedHours: 140 };

            const changed = diffChangedFields(before, after);

            expect(changed).toEqual(["allottedHours", "disabilityType"]);
            // 민감정보 값이 어디에도 섞여 나오지 않아야 한다
            expect(JSON.stringify(changed)).not.toContain("자폐성장애");
            expect(JSON.stringify(changed)).not.toContain("홍길동");
        });

        it("생성·삭제는 그 시점 문서의 키 목록을 낸다", () => {
            expect(diffChangedFields(undefined, { a: 1, b: 2 })).toEqual(["a", "b"]);
            expect(diffChangedFields({ a: 1 }, undefined)).toEqual(["a"]);
        });

        it("중첩 객체도 값이 같으면 변경으로 보지 않는다", () => {
            const before = { history: [{ yearMonth: "2026-01", hours: 132 }] };
            const after = { history: [{ yearMonth: "2026-01", hours: 132 }] };
            expect(diffChangedFields(before, after)).toEqual([]);
        });
    });

    describe("isMeaningfulChange", () => {
        it("updatedAt 만 바뀐 재저장은 기록하지 않는다", () => {
            expect(isMeaningfulChange(["updatedAt"])).toBe(false);
            expect(isMeaningfulChange(["updatedAt", "syncSource"])).toBe(false);
        });

        it("실제 필드가 하나라도 바뀌면 기록한다", () => {
            expect(isMeaningfulChange(["updatedAt", "supportContent"])).toBe(true);
        });

        it("화면 설정(테마)·알림 토큰만 바뀐 건 기록하지 않는다 — 개인정보 처리가 아니다", () => {
            expect(isMeaningfulChange(["theme"])).toBe(false);
            expect(isMeaningfulChange(["lastSeenReleaseDate", "updatedAt"])).toBe(false);
            expect(isMeaningfulChange(["fcmToken"])).toBe(false);
            expect(isMeaningfulChange(["theme", "role"])).toBe(true);
        });
    });

    describe("resolveLogOrgId", () => {
        it("컬렉션마다 다른 조직 격리 필드(orgId / organizationId)를 모두 인식한다", () => {
            expect(resolveLogOrgId(undefined, { orgId: "org-a" })).toBe("org-a");
            expect(resolveLogOrgId(undefined, { organizationId: "org-b" })).toBe("org-b");
        });

        it("삭제된 문서는 before 에서 기관을 찾는다", () => {
            expect(resolveLogOrgId({ orgId: "org-c" }, undefined)).toBe("org-c");
        });

        it("기관을 찾을 수 없으면 플랫폼 로그로 보낸다 — 기록을 버리지 않는다", () => {
            expect(resolveLogOrgId(undefined, { name: "x" })).toBe(PLATFORM_LOG_ORG);
        });
    });

    describe("resolveSubjectIds", () => {
        it("이용자·사용자 문서는 자기 ID 가 정보주체다", () => {
            expect(resolveSubjectIds("beneficiaries", "ben-1", undefined, {})).toEqual(["ben-1"]);
            expect(resolveSubjectIds("users", "uid-1", undefined, {})).toEqual(["uid-1"]);
        });

        it("활동기록·계획은 beneficiaryId(구버전 clientId)를 정보주체로 잡는다", () => {
            expect(resolveSubjectIds("activityRecords", "rec-1", undefined, { beneficiaryId: "ben-9" }))
                .toEqual(["ben-9"]);
            expect(resolveSubjectIds("activityPlans", "plan-1", undefined, { clientId: "ben-8" }))
                .toEqual(["ben-8"]);
        });

        it("정보주체를 특정할 수 없으면 빈 배열", () => {
            expect(resolveSubjectIds("activityPlans", "plan-2", undefined, { group: "A반" })).toEqual([]);
        });
    });

    describe("resolveWriteAction", () => {
        it("before/after 존재 여부로 생성·수정·삭제를 가른다", () => {
            expect(resolveWriteAction(undefined, {})).toBe("create");
            expect(resolveWriteAction({}, {})).toBe("update");
            expect(resolveWriteAction({}, undefined)).toBe("delete");
            expect(resolveWriteAction(undefined, undefined)).toBeNull();
        });
    });

    describe("보관 기간", () => {
        it("민감정보 처리 시스템이라 2년(730일)을 쓴다", () => {
            expect(AUDIT_RETENTION_DAYS).toBe(730);
        });

        it("expireAt 은 기록 시각 + 보관 기간이다", () => {
            const at = new Date("2026-08-02T00:00:00.000Z");
            const expire = expireAtFrom(at);
            const days = (expire.toMillis() - at.getTime()) / (24 * 60 * 60 * 1000);
            expect(days).toBe(730);
        });
    });

    describe("접근권한 변경 — 3년 트랙 (고시 제5조)", () => {
        it("역할·계정상태·메뉴권한 변경을 권한 변경으로 본다", () => {
            expect(isPermissionChange(["role"])).toBe(true);
            expect(isPermissionChange(["status"])).toBe(true);
            expect(isPermissionChange(["isActive"])).toBe(true);
            expect(isPermissionChange(["employeeMenuPermissions"])).toBe(true);
        });

        it("일반 정보 수정은 권한 변경이 아니다", () => {
            expect(isPermissionChange(["name", "phone"])).toBe(false);
        });

        it("활동계획·활동기록의 status 는 권한이 아니다 — 계획 일괄 삭제가 권한 변경으로 쏟아지던 오분류", () => {
            expect(isPermissionChange(["date", "status"], "activityPlans")).toBe(false);
            expect(isPermissionChange(["status"], "activityRecords")).toBe(false);
            expect(retentionDaysFor(["status"], "activityPlans")).toBe(AUDIT_RETENTION_DAYS);
            expect(isPermissionChange(["status"], "users")).toBe(true);
            expect(isPermissionChange(["employeeMenuPermissions"], "organizations")).toBe(true);
        });

        it("권한 변경이 섞여 있으면 긴 쪽(3년)을 따른다 — 한 문서에 두 트랙을 담을 수 없다", () => {
            expect(retentionDaysFor(["name"])).toBe(AUDIT_RETENTION_DAYS);
            expect(retentionDaysFor(["name", "role"])).toBe(PERMISSION_RETENTION_DAYS);
            expect(PERMISSION_RETENTION_DAYS).toBe(1095);
        });

        it("expireAt 이 보관 기간을 그대로 반영한다", () => {
            const at = new Date("2026-08-02T00:00:00.000Z");
            const days = (expireAtFrom(at, PERMISSION_RETENTION_DAYS).toMillis() - at.getTime())
                / (24 * 60 * 60 * 1000);
            expect(days).toBe(1095);
        });
    });

    describe("previousYearMonthKst — 월간 아카이브 대상", () => {
        it("매월 1일에 돌아 직전 달을 가리킨다", () => {
            // KST 2026-09-01 03:10 (UTC 로는 8/31)
            expect(previousYearMonthKst(new Date("2026-08-31T18:10:00.000Z"))).toBe("2026-08");
        });

        it("연초에는 전년 12월로 넘어간다", () => {
            // KST 2027-01-02 03:10
            expect(previousYearMonthKst(new Date("2027-01-01T18:10:00.000Z"))).toBe("2026-12");
        });
    });

    /**
     * 버킷 이름 하드코딩 회귀 방지 — backupFirestore 와 같은 성질을 아카이브 쪽에도 고정한다.
     * `${projectId}.appspot.com` 을 박아 두면 기본 버킷이 `.firebasestorage.app` 인 프로젝트에서
     * export 가 `NOT_FOUND: bucket does not exist` 로 죽는다(2026-09-01 실제 장애).
     */
    describe("buildArchiveUri — 아카이브 대상 GCS 경로", () => {
        it("전달받은 기본 버킷 이름을 그대로 쓴다", () => {
            expect(buildArchiveUri("disability-record-app.firebasestorage.app", "2026-08"))
                .toBe("gs://disability-record-app.firebasestorage.app/audit-archive/accessLogs/2026-08");
        });

        it(".appspot.com 을 하드코딩하지 않는다 (없는 버킷 → NOT_FOUND 회귀 방지)", () => {
            expect(buildArchiveUri("disability-record-app.firebasestorage.app", "2026-08"))
                .not.toContain("appspot.com");
        });

        it("레거시 .appspot.com 기본 버킷 프로젝트도 그대로 지원한다", () => {
            expect(buildArchiveUri("legacy-project.appspot.com", "2026-08"))
                .toBe("gs://legacy-project.appspot.com/audit-archive/accessLogs/2026-08");
        });

        it("운영 백업(backups/firestore)과 경로가 겹치지 않는다", () => {
            const uri = buildArchiveUri("b", "2026-08");
            expect(uri).toMatch(/\/audit-archive\/accessLogs\/\d{4}-\d{2}$/);
            expect(uri).not.toContain("backups/firestore");
        });
    });

    describe("readBulkMarker — 대량 생성 배치 마커", () => {
        it("유효한 마커에서 id·n 을 읽는다", () => {
            expect(readBulkMarker({ _auditBulk: { id: "11111111-1111-4111-8111-111111111111", n: 120 } })).toEqual({ id: "11111111-1111-4111-8111-111111111111", n: 120 });
        });

        it("마커가 없으면 null (일반 단건 생성)", () => {
            expect(readBulkMarker({ beneficiaryId: "ben-1" })).toBeNull();
            expect(readBulkMarker(undefined)).toBeNull();
        });

        it("id 가 없거나 빈 문자열이면 null — 요약으로 접지 않는다", () => {
            expect(readBulkMarker({ _auditBulk: { n: 5 } })).toBeNull();
            expect(readBulkMarker({ _auditBulk: { id: "", n: 5 } })).toBeNull();
            expect(readBulkMarker({ _auditBulk: "bogus" })).toBeNull();
        });

        it("n 이 없거나 음수/비수치면 0 으로 방어한다", () => {
            expect(readBulkMarker({ _auditBulk: { id: "11111111-1111-4111-8111-111111111111" } })).toEqual({ id: "11111111-1111-4111-8111-111111111111", n: 0 });
            expect(readBulkMarker({ _auditBulk: { id: "11111111-1111-4111-8111-111111111111", n: -3 } })).toEqual({ id: "11111111-1111-4111-8111-111111111111", n: 0 });
            expect(readBulkMarker({ _auditBulk: { id: "11111111-1111-4111-8111-111111111111", n: "x" } })).toEqual({ id: "11111111-1111-4111-8111-111111111111", n: 0 });
        });
    });

    describe("toYearMonthKst", () => {
        it("UTC 가 아니라 KST 기준으로 월을 가른다 (점검은 한국 시간 월 단위)", () => {
            // UTC 로는 7월 31일이지만 KST 로는 8월 1일
            expect(toYearMonthKst(new Date("2026-07-31T15:30:00.000Z"))).toBe("2026-08");
            expect(toYearMonthKst(new Date("2026-07-31T14:00:00.000Z"))).toBe("2026-07");
        });
    });
});

describe("pickBulkDeleteIntent", () => {
    it("신청자·자료 종류가 맞는 신청만 고른다", () => {
        const c = [
            { bulkId: "22222222-2222-4222-8222-222222222222", actorUid: "other", resource: "activityPlans", n: 5 },
            { bulkId: "33333333-3333-4333-8333-333333333333", actorUid: "me", resource: "activityRecords", n: 5 },
            { bulkId: "11111111-1111-4111-8111-111111111111", actorUid: "me", resource: "activityPlans", n: 7 },
        ];
        expect(pickBulkDeleteIntent(c, "me", "activityPlans")).toEqual({ bulkId: "11111111-1111-4111-8111-111111111111", n: 7 });
        expect(pickBulkDeleteIntent(c, "nobody", "activityPlans")).toBeNull();
    });
    it("n 이 없으면 docIds 수를 쓰고, bulkId 가 없으면 무시한다", () => {
        expect(pickBulkDeleteIntent([{ bulkId: "44444444-4444-4444-8444-444444444444", actorUid: "me", resource: "r", docIds: ["1", "2"] }], "me", "r")).toEqual({ bulkId: "44444444-4444-4444-8444-444444444444", n: 2 });
        expect(pickBulkDeleteIntent([{ actorUid: "me", resource: "r", n: 3 }], "me", "r")).toBeNull();
    });
});
