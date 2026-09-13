/**
 * auditOrphanReferences — 주 1회 고아 참조 탐지 (ADR-0013).
 *
 * ## 왜 가드만으로 부족한가
 * 이용자 삭제 가드(`beneficiaryDeletionGuard`)는 **클라이언트 쪽**이다. `firestore.rules` 는
 * 다른 컬렉션을 질의할 수 없어서 "참조가 없어야 삭제 가능"을 규칙으로 강제하지 못한다.
 * 그래서 다음 경로는 가드를 그냥 통과한다:
 *
 *  - Firebase 콘솔에서 문서를 직접 삭제
 *  - admin SDK 운영 스크립트
 *  - 가드가 생기기 전에 이미 삭제된 이용자(과거 잔재)
 *  - `BENEFICIARY_REFERENCES` 에 등록을 빠뜨린 새 컬렉션
 *
 * 막는 것과 **발견하는 것**은 다른 일이다. 이 함수는 후자를 맡는다. 고아는 조용히 생기고,
 * 화면이 이상해 보일 때까지 아무도 모른다 — 실제로 이용자를 지운 기관의 대시보드에 삭제된
 * 사람 이름이 계속 떠 있었고, 그걸 사람이 눈으로 발견하기까지 시간이 걸렸다.
 *
 * ## 지우지 않는다 — 알리기만 한다
 * 활동기록은 서비스 제공 증빙이라 보존 의무 대상일 수 있다. 무엇을 지울지는 사람이 정한다.
 * 정리는 `scripts/cleanup-orphan-beneficiary-refs.ts`(백업 후 삭제)로 별도 수행한다.
 *
 * ## 개인정보를 국외 채널로 내보내지 않는다
 * Discord 웹훅은 국외 제3자 경로다. 그래서 **건수와 기관명만** 보낸다 — 이용자 이름도,
 * 문서 ID 도 싣지 않는다. 누구인지는 진단 스크립트로 국내에서 확인한다.
 *
 * ## 읽기 비용 — 매주는 최근 창만, 달에 한 번만 전체
 * `select()` 는 메모리·대역폭만 줄이고 **읽기 과금은 문서 수만큼** 발생한다(집계로 대체 불가 —
 * 어떤 id 가 죽었는지 알아야 한다). 전체 기간을 매주 훑으면 비용이 이력 총량에 비례해
 * 계속 커진다. ADR-0007 의 일 1회 대시보드 풀스캔과 합쳐 읽기 비용이 ∝ 전체 이력이 된다.
 *
 * 그래서 **주간 실행은 최근 13개월 창만** 본다. 다만 창만 보면 영구 공백이 생긴다 —
 * 오래된 이용자를 오늘 지우면 그 사람의 3년 전 기록은 창 밖이라 **영원히 보고되지 않는다**.
 * 그래서 **매월 첫 실행은 전체 기간**을 훑는다. 발견이 최대 한 달 늦어지는 대신 놓치지는 않는다.
 * 이 함수는 지우지 않고 알리기만 하므로 그 지연은 감당할 수 있다.
 *
 * 주기를 더 짧게 만들지 말 것. computeDashboardStats 가 6시간마다 같은 컬렉션을 훑는다.
 */
import { getFirestore } from "firebase-admin/firestore";
import { log } from "../utils/helpers";
import { sendDiscordAlert } from "../utils/discord";
import { BENEFICIARY_REFERENCES } from "../utils/beneficiaryReferences";

/** 기관명은 개인정보가 아니고 조치에 필요하다. 너무 많으면 알림이 넘치므로 상위 몇 곳만 싣는다. */
const MAX_LISTED_ORGS = 10;

/**
 * 주간 실행이 훑는 기간. 13개월 — 지난 회계연도 전체와 이번 달을 덮는다.
 * 이보다 오래된 고아는 월 1회 전체 스캔이 잡는다.
 */
const RECENT_MONTHS = 13;

/** 이 실행이 전체 기간을 훑어야 하는가 — 매월 첫 7일 안의 실행(주 1회이므로 월 1회가 된다). */
export function isFullScanRun(now: Date): boolean {
    // KST 기준으로 판단한다(스케줄이 Asia/Seoul).
    const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    return kst.getUTCDate() <= 7;
}

/**
 * 창의 시작 경계값을 각 컬렉션의 날짜 필드 형식에 맞춰 만든다.
 * `date` 는 'YYYY-MM-DD', `yearMonth` 는 'YYYY-MM' 이라 문자열 비교가 그대로 성립한다.
 */
export function windowStart(now: Date, dateField: string): string {
    const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const start = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() - (RECENT_MONTHS - 1), 1));
    const ym = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
    return dateField === "yearMonth" ? ym : `${ym}-01`;
}

interface OrgOrphanCount {
    orgId: string;
    orgName: string;
    total: number;
    /** 컬렉션 label → 건수 */
    perLabel: Record<string, number>;
}

export async function runAuditOrphanReferences(): Promise<void> {
        const db = getFirestore();

        try {
            // 1. 살아 있는 이용자 id 집합. 이 집합에 없는 beneficiaryId 가 고아다.
            const benSnap = await db.collection("beneficiaries").select("orgId").get();
            const aliveIds = new Set(benSnap.docs.map((d) => d.id));

            // 2. 기관명 — 알림에 "어느 기관을 봐야 하는지" 를 담기 위해서만 쓴다.
            const orgSnap = await db.collection("organizations").select("name").get();
            const orgNames = new Map(
                orgSnap.docs.map((d) => [d.id, String(d.data().name ?? "(이름 없음)")])
            );

            // 3. 참조 컬렉션을 전 기관 통째로 1회씩 훑는다.
            //    기관별로 나눠 질의하면 기관 수만큼 왕복이 늘 뿐 읽기 과금은 같다.
            const perOrg = new Map<string, OrgOrphanCount>();
            let total = 0;
            let scanned = 0;

            // 월 1회는 전체, 나머지 주는 최근 창만 (위 "읽기 비용" 참고)
            const now = new Date();
            const fullScan = isFullScanRun(now);
            // 스캔 건수가 주마다 달라지므로 어느 모드였는지 로그에 남긴다 —
            // 안 그러면 창 스캔의 낮은 건수가 데이터 유실처럼 보인다.
            const scanMode = fullScan ? "전체 기간" : `최근 ${RECENT_MONTHS}개월`;

            for (const spec of BENEFICIARY_REFERENCES) {
                // 범위 필터 하나뿐이라 Firestore 자동 단일 필드 색인으로 충분하다
                // (복합 색인이 필요 없다 — orderBy 를 걸지 않는다).
                const base = db.collection(spec.col).select(spec.orgField, "beneficiaryId");
                // dateField 가 없는 spec 은 창을 만들 수 없으므로 항상 전체를 훑는다 —
                // 창을 못 걸어 조용히 빠지는 것보다 비용을 치르고 보는 편이 낫다.
                const q = fullScan || !spec.dateField
                    ? base
                    : base.where(spec.dateField, ">=", windowStart(now, spec.dateField));
                const snap = await q.get();
                scanned += snap.size;

                for (const d of snap.docs) {
                    const data = d.data();
                    const benId = data.beneficiaryId ? String(data.beneficiaryId) : "";

                    // 활동계획의 '반 공통' 문서는 beneficiaryId 가 비어 있다 — 이용자를
                    // 참조하지 않으므로 고아가 아니다. 이걸 세면 정상 문서가 전부 잡힌다.
                    if (!benId) continue;
                    if (aliveIds.has(benId)) continue;

                    const orgId = String(data[spec.orgField] ?? "(미상)");
                    let entry = perOrg.get(orgId);
                    if (!entry) {
                        entry = {
                            orgId,
                            orgName: orgNames.get(orgId) ?? "(삭제된 기관)",
                            total: 0,
                            perLabel: {},
                        };
                        perOrg.set(orgId, entry);
                    }
                    entry.total++;
                    entry.perLabel[spec.label] = (entry.perLabel[spec.label] ?? 0) + 1;
                    total++;
                }
            }

            if (total === 0) {
                log("INFO", "auditOrphanReferences", `고아 참조 없음 (${scanMode}, 문서 ${scanned}건 스캔)`);
                return;
            }

            // 4. 알림 — 건수만. 이용자 이름·문서 ID 는 싣지 않는다.
            const ranked = [...perOrg.values()].sort((a, b) => b.total - a.total);
            const fields = ranked.slice(0, MAX_LISTED_ORGS).map((o) => ({
                name: `${o.orgName}`,
                value: Object.entries(o.perLabel)
                    .map(([label, n]) => `${label} ${n}건`)
                    .join(", "),
                inline: false,
            }));
            const rest = ranked.length > MAX_LISTED_ORGS
                ? `\n(기관 ${ranked.length - MAX_LISTED_ORGS}곳 더 있음)`
                : "";

            log(
                "WARNING",
                "auditOrphanReferences",
                `고아 참조 ${total}건 / 기관 ${ranked.length}곳 (${scanMode}, 문서 ${scanned}건 스캔)`
            );

            await sendDiscordAlert({
                title: "🧹 고아 참조 발견 — 삭제된 이용자를 가리키는 문서",
                description:
                    `총 **${total}건** 이 기관 ${ranked.length}곳에 남아 있습니다.${rest}\n\n` +
                    "누구의 자료인지는 `scripts/diagnose-orphan-beneficiary-refs.ts` 로 확인하고, " +
                    "정리는 `scripts/cleanup-orphan-beneficiary-refs.ts --execute`(백업 후 삭제)로 합니다.",
                color: 16225300, // amber — 함수 장애가 아니라 '정리 필요' 상태다
                fields,
            });
        } catch (err: unknown) {
            log("ERROR", "auditOrphanReferences", `감사 실패: ${(err as Error).message}`);
        }
}
