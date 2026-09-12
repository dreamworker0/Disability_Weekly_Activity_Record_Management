/**
 * maintenanceRunner — 여러 정비 작업을 한 스케줄 함수 안에서 순차 실행하는 공용 러너.
 *
 * ## 왜 합쳤나
 *
 * `onSchedule` 함수 하나가 Cloud Scheduler 작업 하나다. 작업은 3개까지 무료이고 그 뒤로는
 * **작업당 월 $0.10 의 고정비**가 붙는다 — 실행 빈도와 무관하다. 새벽·일요일 배치를 한
 * 함수로 묶으면 그 고정비가 줄고, 부수 효과로 배치끼리 겹치지 않는 것이 **시간을 어긋나게
 * 잡아 두는 관행이 아니라 구조로** 보장된다(예전 `reconcileRevokedAccess` 주석의
 * "다른 새벽 배치와 겹치지 않게"가 그 관행이었다).
 *
 * ## 대신 세 가지를 잃지 않아야 한다
 *
 * 1. **실패 격리** — 앞 작업이 던져 뒤 작업이 통째로 안 도는 일은 없어야 한다.
 *    작업마다 try/catch 로 감싸 나머지를 계속 돌린다.
 * 2. **실패 신호** — 그렇다고 조용히 삼키면, 합치기 전에 재시도·알림을 유발했던 예외가
 *    사라진다. 그래서 전부 돌린 뒤 실패가 하나라도 있으면 **집계 에러를 던진다** —
 *    스케줄러 재시도와 실패 알림이 종전처럼 걸린다.
 * 3. **선행 조건** — 격리는 "앞이 실패해도 뒤가 돈다"는 뜻인데, 그게 **곤란한 조합**이 있다.
 *    주간 정비의 `backupFirestore` → `autoPurgeOrgs` 가 그렇다: 되돌릴 근거가 없는데
 *    영구 삭제가 도는 것은 격리가 아니라 사고다. 그래서 {@link MaintenanceTask.requires} 로
 *    **명시적 선행 성공 조건**을 둔다. 배열 순서는 실행 순서일 뿐 보장이 아니다 —
 *    순서만 믿으면 목록을 재배열하거나 앞 작업이 "성공처럼 끝나는" 순간 조용히 깨진다.
 */
import { log } from "../utils/helpers";

export interface MaintenanceTask {
    /** 로그·알림에 쓰는 작업 이름. 합치기 전 함수 이름을 그대로 쓴다(로그 검색 연속성). */
    name: string;
    /**
     * 작업 본문. 반환값은 {@link MaintenanceTask.confirmSuccess} 판정에만 쓰인다 —
     * 값을 돌려주지 않는 작업은 그대로 `Promise<void>` 면 된다.
     */
    run: () => Promise<unknown>;
    /**
     * 이 작업을 돌리기 전에 **성공이 확인돼야 하는** 선행 작업 이름들.
     *
     * 선행이 실패했거나, 건너뛰어졌거나, 선행의 {@link MaintenanceTask.confirmSuccess} 판정이
     * 사유를 돌려주면 이 작업은 **건너뛴다**(default-deny). 목록에 없는 이름을 적으면
     * "아직 돌지 않은 선행" 으로 보고 역시 건너뛴다 — 오타가 조용한 통과가 되지 않게.
     */
    requires?: readonly string[];
    /**
     * 반환값이 "뒤 작업을 돌려도 좋은 성공" 인지 판정한다. 없으면 "던지지 않았으면 성공".
     * @returns 통과면 null, 막아야 하면 보류 사유(로그·알림에 그대로 실린다)
     */
    confirmSuccess?: (result: unknown) => string | null;
}

/** 일부 작업이 실패했을 때 던진다. 어느 작업이 깨졌는지 이름으로 알린다. */
export class MaintenancePartialFailureError extends Error {
    constructor(public readonly failed: readonly string[]) {
        super(`정비 작업 ${failed.length}건 실패: ${failed.join(", ")}`);
        this.name = "MaintenancePartialFailureError";
    }
}

/** 실행 결과 — 선행 조건 때문에 건너뛴 작업까지 호출측(테스트·로그)이 볼 수 있게 돌려준다. */
export interface MaintenanceRunResult {
    /** 던지지 않았고 {@link MaintenanceTask.confirmSuccess} 도 통과한 작업 */
    succeeded: string[];
    /**
     * 던지지는 않았으나 성공으로 **확인되지 않은** 작업과 그 사유.
     * 이것 자체는 실패가 아니라서 집계 에러에 들어가지 않지만, 이 작업을 `requires` 로
     * 건 뒤 작업은 건너뛰어진다.
     */
    unconfirmed: { name: string; reason: string }[];
    failed: string[];
    /** 선행 조건 미충족으로 건너뛴 작업과 그 사유 */
    skipped: { name: string; reason: string }[];
}

type TaskOutcome = { ok: true } | { ok: false; reason: string };

/**
 * 작업을 **선언 순서대로** 실행한다. 순서에 의존하는 조합은 순서만이 아니라
 * {@link MaintenanceTask.requires} 로도 묶는다 — 병렬로 바꾸지 말 것.
 *
 * @throws {MaintenancePartialFailureError} 실패한 작업이 하나라도 있을 때
 */
export async function runMaintenanceTasks(
    label: string,
    tasks: readonly MaintenanceTask[],
): Promise<MaintenanceRunResult> {
    const outcomes = new Map<string, TaskOutcome>();
    const result: MaintenanceRunResult = { succeeded: [], unconfirmed: [], failed: [], skipped: [] };

    for (const task of tasks) {
        const blocked = firstUnmetRequirement(task, outcomes);
        if (blocked) {
            outcomes.set(task.name, { ok: false, reason: blocked });
            result.skipped.push({ name: task.name, reason: blocked });
            // 보류는 **조용하면 안 된다.** 파기 작업이 매주 말없이 미뤄지는 것도 사고다.
            // ERROR 로 올려 Sentry·Discord 에 사유와 함께 드러낸다(helpers.log).
            log("ERROR", label, `${task.name} 건너뜀 — 선행 조건 미충족: ${blocked}`, {
                task: task.name,
                reason: blocked,
                requires: [...(task.requires ?? [])].join(", "),
            });
            continue;
        }

        const startedAt = Date.now();
        try {
            const value = await task.run();
            const gateReason = task.confirmSuccess?.(value) ?? null;
            outcomes.set(task.name, gateReason ? { ok: false, reason: gateReason } : { ok: true });
            if (gateReason) {
                result.unconfirmed.push({ name: task.name, reason: gateReason });
                // 실패는 아니다(던지지 않았다) — 재시도를 태우지 않는다. 실제 알림은 이 작업을
                // 선행으로 건 뒤 작업의 "건너뜀" ERROR 가 사유와 함께 올린다.
                log("WARNING", label, `${task.name} 완료했으나 성공으로 확인되지 않음: ${gateReason}`, {
                    task: task.name,
                    reason: gateReason,
                });
            } else {
                result.succeeded.push(task.name);
                log("INFO", label, `${task.name} 완료 (${Date.now() - startedAt}ms)`);
            }
        } catch (err: unknown) {
            outcomes.set(task.name, { ok: false, reason: (err as Error).message });
            result.failed.push(task.name);
            log("ERROR", label, `${task.name} 실패 — 나머지 작업은 계속 진행`, {
                error: (err as Error).message,
            });
        }
    }

    if (result.failed.length > 0) throw new MaintenancePartialFailureError(result.failed);
    return result;
}

/** 충족되지 않은 첫 선행 조건의 사유. 없으면 null. */
function firstUnmetRequirement(
    task: MaintenanceTask,
    outcomes: ReadonlyMap<string, TaskOutcome>,
): string | null {
    for (const name of task.requires ?? []) {
        const outcome = outcomes.get(name);
        if (!outcome) return `선행 작업 ${name} 이(가) 실행되지 않았습니다.`;
        if (!outcome.ok) return `선행 작업 ${name}: ${outcome.reason}`;
    }
    return null;
}
