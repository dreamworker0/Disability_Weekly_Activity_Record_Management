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
 * ## 읽기 비용
 * 참조 컬렉션을 전 기관 통째로 1회 훑는다. `select()` 로 필요한 두 필드만 받아 메모리·대역폭을
 * 줄이지만 **읽기 과금은 문서 수만큼** 발생한다(집계로 대체 불가 — 어떤 id 가 죽었는지 알아야
 * 한다). 주 1회로 잡은 이유다. computeDashboardStats 가 6시간마다 같은 컬렉션을 훑으므로
 * (ADR-0007) 그쪽 예산과 함께 본다. 주기를 더 짧게 만들지 말 것.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { getFirestore } from "firebase-admin/firestore";
import { log } from "../utils/helpers";
import { sendDiscordAlert } from "../utils/discord";
import { BENEFICIARY_REFERENCES } from "../utils/beneficiaryReferences";

/** 기관명은 개인정보가 아니고 조치에 필요하다. 너무 많으면 알림이 넘치므로 상위 몇 곳만 싣는다. */
const MAX_LISTED_ORGS = 10;

interface OrgOrphanCount {
    orgId: string;
    orgName: string;
    total: number;
    /** 컬렉션 label → 건수 */
    perLabel: Record<string, number>;
}

export const auditOrphanReferences = onSchedule(
    {
        // Cloud Scheduler 는 cron 을 timeZone(KST) 기준으로 해석한다 — UTC 로 변환해 적지 말 것.
        // 일요일 05:00 KST — 03:00 전체 백업, 04:00 기관 파기 뒤로 비켜 둔다.
        schedule: "0 5 * * 0",
        timeZone: "Asia/Seoul",
        retryCount: 0,
        // 전 기관 스캔이라 기본값(256MiB/120s)으로는 부족해질 수 있다.
        memory: "512MiB",
        timeoutSeconds: 300,
    },
    async function () {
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

            for (const spec of BENEFICIARY_REFERENCES) {
                const snap = await db
                    .collection(spec.col)
                    .select(spec.orgField, "beneficiaryId")
                    .get();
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
                log("INFO", "auditOrphanReferences", `고아 참조 없음 (문서 ${scanned}건 스캔)`);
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
                `고아 참조 ${total}건 / 기관 ${ranked.length}곳 (문서 ${scanned}건 스캔)`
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
);
