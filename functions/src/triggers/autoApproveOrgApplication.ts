/**
 * autoApproveOrgApplication — 신규 기관 신청 자동 승인 (OCR 기반, 엄격 기준)
 *
 * submitOrgApplication 이 status:"pending" 문서를 생성하면 이 트리거가 증빙서류를 OCR 분석해
 * **엄격한 조건을 모두 만족할 때만** 자동 승인한다. 하나라도 불충족이면 status:"pending" 을 유지해
 * superAdmin 이 신청 관리 화면에서 수동 검토한다 (자동 거절은 하지 않는다 — fail-safe).
 *
 * 자동 승인 조건 (AND):
 *   1. 서류상 기관명 = 신청 기관명 (nameMatch)
 *   2. 고유번호(사업자/고유) 추출됨 + 검증번호(마지막 자리)가 맞음 (uniqueNumberValid)
 *   3. 비영리 문서로 판별됨 (고유번호증 또는 비영리 키워드/사업자번호 점수)
 *   4. 동일 고유번호의 pending/approved 기관이 존재하지 않음 (중복 방지)
 *
 * ⚠️ 멱등성·경합: onDocumentCreated 는 at-least-once 이므로 같은 생성 이벤트가 두 번 전달될 수 있고,
 *    OCR 중 superAdmin 이 수동 승인할 수도 있다. 이벤트 스냅샷만 믿고 승인하면 초대코드가 덮어써지고
 *    비멱등 알림톡이 중복 발송된다. 따라서 승인 확정은 **트랜잭션 안에서 라이브 문서를 재확인**하고
 *    (status 가 여전히 pending 일 때만) 확정하며, 중복 고유번호 검사도 같은 트랜잭션에서 수행해
 *    동시 신청 경합까지 직렬화한다. 비멱등 발송은 트랜잭션이 실제로 승인을 성사시킨 실행에서만 1회 한다.
 *    (cloud-functions 룰 §3.4 — 경합 가능한 쓰기는 runTransaction 안에서 재조회 후 검증)
 *
 * ⚠️ 자동 승인은 2026-06 대규모 리팩터에서 제거됐던 기능을, 엄격 기준(이름 불일치 시 승인 안 함)으로
 *    2026-07-22 재도입한 것이다. 예전 코드처럼 nameMatch 조건을 완화하지 말 것.
 */
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { analyzeOrgDocument, downloadFileAsBase64, parseOrgStoragePath, toOrgStoragePath } from "../utils/orgDocumentOcr";
import { sendApprovalSideEffects } from "../utils/sendApprovalSideEffects";
import { GEMINI_API_KEY, GMAIL_APP_PASSWORD, ALIMTALK_PROXY_TOKEN } from "../utils/secretParams";
import { captureError } from "../utils/sentry";
import { allocateInviteCode, inviteCodeFields } from "../utils/inviteCode";
import { businessNumberLookupKeys } from "../utils/businessNumber";

/**
 * 화면에 남길 실패 메시지 정리 — 길이 제한 + API 키 형태 마스킹.
 * `organizations/{orgId}` 문서는 해당 기관 구성원도 읽을 수 있으므로,
 * 예외 메시지에 자격증명이 섞여 들어갈 여지를 차단한다.
 */
function toSafeErrorMessage(err: Error): string {
    return (err.message || "알 수 없는 오류")
        .replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED]")
        .slice(0, 200);
}

export const autoApproveOrgApplication = onDocumentCreated(
    {
        document: "organizations/{orgId}",
        region: "asia-northeast3",
        memory: "512MiB",
        timeoutSeconds: 120,
        // minInstances 미지정 = 0 유지 (상시 워밍 512MiB 재도입 금지 — do-not-reintroduce R4)
        secrets: [GEMINI_API_KEY, GMAIL_APP_PASSWORD, ALIMTALK_PROXY_TOKEN],
    },
    async (event) => {
        const snap = event.data;
        const orgId = event.params.orgId;
        const after = snap?.data();
        if (!after) return;

        // 신규 pending 신청만 대상. 이미 결정났거나(승인/거절/탈퇴) 검증 완료면 무시.
        if (after.status !== "pending") return;
        if (after.aiVerified === true) return;

        const imageUrl = after.uniqueNumberImageUrl as string | undefined;
        if (!imageUrl) {
            // 증빙 없음 → 자동 판별 불가. pending 유지, superAdmin 수동 검토.
            console.log(`[AutoApprove] 증빙서류 없음 → pending 유지: ${orgId}`);
            return;
        }

        const orgName = (after.name as string) || "";
        const db = getFirestore();

        try {
            // 값싼 라이브 사전 확인 — 재전달/수동 승인이 이미 처리한 건이면 OCR 비용 없이 조기 종료.
            // (권위 있는 멱등성 보장은 아래 트랜잭션이 담당)
            const pre = await db.doc(`organizations/${orgId}`).get();
            const preData = pre.data();
            if (!preData || preData.status !== "pending" || preData.aiVerified === true) {
                console.log(`[AutoApprove] 이미 처리됨/대상 아님 → 스킵: ${orgId}`);
                return;
            }

            // 증빙 경로는 **반드시 이 기관 폴더 안**이어야 한다.
            //
            // 아래 다운로드는 Admin SDK 라 Storage 규칙을 우회하고, imageUrl 은 문서 필드다.
            // 로그인 사용자가 organizations 문서를 직접 만들 수 있는 이상(rules 의 create 경로),
            // 검증 없이 받으면 타 기관 증빙서류를 지목해 OCR 결과(기관명·고유번호·주소)를
            // 자기 문서의 aiVerifyDetail 로 되돌려 받을 수 있다 — ocrDocument 의
            // assertStoragePathAuthorized 가 막는 것과 같은 IDOR 이다.
            const storagePath = toOrgStoragePath(imageUrl);
            if (parseOrgStoragePath(storagePath) !== orgId) {
                console.warn(
                    `[AutoApprove] 기관 폴더 밖 증빙 경로 → OCR 중단, pending 유지: ${orgId}`,
                );
                return;
            }

            const { base64, mimeType } = await downloadFileAsBase64(storagePath);
            const ocr = await analyzeOrgDocument(base64, mimeType, orgName, GEMINI_API_KEY.value());

            // OCR 결과는 승인 여부와 무관하게 항상 기록 → 수동 검토 보조 + 재분석 결과 제공.
            // 자동 승인 조건 4가지(기관명 일치·고유번호·비영리·중복없음)를 모두 문서에 남긴다 —
            // 남기지 않으면 신청 관리 화면에서 "왜 자동승인이 안 됐는지"를 운영자가 색깔로 유추해야 한다.
            const buildDetailUpdate = (duplicateUniqueNumber: boolean): Record<string, unknown> => ({
                aiVerified: ocr.aiVerified,
                aiVerifyDetail: {
                    documentType: ocr.documentType,
                    uniqueNumber: ocr.uniqueNumber,
                    extractedName: ocr.extractedName,
                    nameMatch: ocr.nameMatch,
                    address: ocr.address,
                    nonProfit: ocr.nonProfit,
                    uniqueNumberValid: ocr.uniqueNumberValid,
                    duplicateUniqueNumber,
                },
                uniqueNumber: ocr.uniqueNumber || "",
                address: ocr.address || "",
                // 직전 실행이 남긴 실패 기록은 이번 성공으로 무효 — 화면에 유령 경고가 남지 않게 지운다.
                aiVerifyError: FieldValue.delete(),
            });

            // 엄격 기준: nameMatch + 검증번호가 맞는 고유번호(둘이 곧 ocr.aiVerified) + 비영리.
            // 하나라도 불충족이면 pending 유지.
            const wantApprove = ocr.aiVerified && ocr.nonProfit;

            // 승인 확정은 트랜잭션으로: 라이브 상태 재확인(멱등성) + 중복 고유번호 재확인(경합 직렬화) + 문서 쓰기.
            // 트랜잭션 콜백은 재시도될 수 있으므로 내부에서는 순수 Firestore read/write 만 수행한다(외부 I/O 금지).
            const outcome = await db.runTransaction(async (tx) => {
                const ref = db.doc(`organizations/${orgId}`);
                const cur = await tx.get(ref);
                if (!cur.exists) return { approved: false as const };
                // 재전달/수동 승인이 이미 상태를 바꿨으면 중단 (비멱등 발송·초대코드 덮어쓰기 방지)
                if (cur.data()?.status !== "pending") return { approved: false as const };

                if (!wantApprove) {
                    // 중복 검사는 아래에서만 수행하므로 여기서는 미확인(false) 으로 기록한다.
                    tx.update(ref, buildDetailUpdate(false)); // pending 유지 + 검증 상세 기록
                    return { approved: false as const };
                }

                // 중복 고유번호 재확인 — 트랜잭션 내 쿼리로 동시 신청 경합까지 직렬화한다.
                // 승인 경로에서는 aiVerified 가 검증번호까지 확인했으므로 uniqueNumber 는 이미
                // `000-00-00000` 표기다. 정규화 이전에 숫자만으로 저장된 문서도 함께 본다 —
                // 예전에는 문자열 그대로 비교해서 하이픈만 빼면 중복 검사를 피할 수 있었다.
                if (ocr.uniqueNumber) {
                    // 상태(pending/approved)는 메모리에서 거른다 — 한 쿼리에 in 절을 둘 두면
                    // (uniqueNumber in + status in) Firestore 가 거부할 수 있다. 같은 번호의 기관은
                    // 많아야 몇 건이라 읽기 비용 차이는 없다.
                    const dupSnap = await tx.get(
                        db.collection("organizations")
                            .where("uniqueNumber", "in", businessNumberLookupKeys(ocr.uniqueNumber)),
                    );
                    const isLive = (d: { data: () => Record<string, unknown> | undefined }) =>
                        ["pending", "approved"].includes(String(d.data()?.status));
                    if (dupSnap.docs.some((d) => d.id !== orgId && isLive(d))) {
                        tx.update(ref, buildDetailUpdate(true)); // 중복이면 승인 보류, pending 유지
                        return { approved: false as const, duplicate: true };
                    }
                }

                // 초대코드는 CSPRNG + 트랜잭션 내 중복 확인으로 확보한다. 예전에는
                // Math.random() 으로 만들고 중복 검사도 없었다 — 예측 가능한 코드는 그 기관의
                // 이용자 민감정보 전체를 열고, 중복 코드는 직원을 남의 기관으로 보낸다
                // (utils/inviteCode.ts 주석). 아래 tx.update 보다 앞이라 "쓰기 전 읽기" 제약도 지킨다.
                const inviteCode = await allocateInviteCode(tx, db.collection("organizations"), orgId);
                tx.update(ref, {
                    ...buildDetailUpdate(false),
                    status: "approved",
                    approvedAt: FieldValue.serverTimestamp(),
                    // 코드와 발급 시각은 항상 함께 쓴다(inviteCodeFields 주석)
                    ...inviteCodeFields(inviteCode),
                });
                return { approved: true as const, inviteCode };
            });

            if (outcome.approved) {
                // 초대코드는 남기지 않는다 — 새로 승인된 기관의 코드는 "처음 가입하는 사람이 관리자가
                // 되는" 자격증명이라, Cloud Logging 열람 권한만 있는 사람이 기관을 가로챌 수 있다.
                // 코드는 신청자에게 알림톡으로 가고, 필요하면 superAdmin 화면에서 확인한다.
                console.log(`[AutoApprove] 자동 승인 확정: ${orgName} (${orgId}), 초대코드 발급됨`);
                // 비멱등 발송(알림톡/이메일)은 승인을 실제로 성사시킨 이 실행에서만 1회 수행.
                await sendApprovalSideEffects(orgId, after, outcome.inviteCode, "AutoApprove");
            } else {
                console.log(
                    `[AutoApprove] 자동 승인 미충족/보류 → pending 유지: ${orgName} (${orgId}) ` +
                    `nameMatch=${ocr.nameMatch}, uniqueNumber=${!!ocr.uniqueNumber}, nonProfit=${ocr.nonProfit}` +
                    ("duplicate" in outcome && outcome.duplicate ? ", duplicate=true" : ""),
                );
            }
        } catch (err) {
            // OCR/발송 실패는 신청을 막지 않는다 — pending 유지, superAdmin 수동 검토로 진행.
            captureError(err as Error, { context: "autoApproveOrgApplication", orgId });
            console.error(`[AutoApprove] 처리 실패 → pending 유지: ${orgId}: ${(err as Error).message}`);

            // 실패를 문서에 남긴다. 이게 없으면 신청 관리 화면에서 "AI 분석 필요"(=아직 안 돌림)와
            // "분석을 돌렸는데 실패함"이 구분되지 않아, GEMINI_API_KEY BOM 사고(2026-07)처럼
            // 기능이 죽은 채로 몇 주간 방치된다.
            try {
                await db.runTransaction(async (tx) => {
                    const ref = db.doc(`organizations/${orgId}`);
                    const cur = await tx.get(ref);
                    // 그 사이 수동 승인·거절이 끝났으면 굳이 실패 흔적을 남기지 않는다.
                    if (!cur.exists || cur.data()?.status !== "pending") return;
                    tx.update(ref, {
                        aiVerifyError: {
                            message: toSafeErrorMessage(err as Error),
                            at: FieldValue.serverTimestamp(),
                        },
                    });
                });
            } catch (writeErr) {
                console.error(`[AutoApprove] 실패 기록 저장 실패: ${orgId}: ${(writeErr as Error).message}`);
            }
        }
    },
);
