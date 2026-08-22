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
 * ## 대신 두 가지를 잃지 않아야 한다
 *
 * 1. **실패 격리** — 앞 작업이 던져 뒤 작업이 통째로 안 도는 일은 없어야 한다.
 *    작업마다 try/catch 로 감싸 나머지를 계속 돌린다.
 * 2. **실패 신호** — 그렇다고 조용히 삼키면, 합치기 전에 재시도·알림을 유발했던 예외가
 *    사라진다. 그래서 전부 돌린 뒤 실패가 하나라도 있으면 **집계 에러를 던진다** —
 *    스케줄러 재시도와 실패 알림이 종전처럼 걸린다.
 */
import { log } from "../utils/helpers";

export interface MaintenanceTask {
    /** 로그·알림에 쓰는 작업 이름. 합치기 전 함수 이름을 그대로 쓴다(로그 검색 연속성). */
    name: string;
    run: () => Promise<void>;
}

/** 일부 작업이 실패했을 때 던진다. 어느 작업이 깨졌는지 이름으로 알린다. */
export class MaintenancePartialFailureError extends Error {
    constructor(public readonly failed: readonly string[]) {
        super(`정비 작업 ${failed.length}건 실패: ${failed.join(", ")}`);
        this.name = "MaintenancePartialFailureError";
    }
}

/**
 * 작업을 **선언 순서대로** 실행한다. 순서에 의존하는 조합이 있으므로 병렬로 바꾸지 말 것
 * (예: 주간 정비는 전체 백업이 끝난 뒤에 영구 삭제를 돌린다).
 */
export async function runMaintenanceTasks(
    label: string,
    tasks: readonly MaintenanceTask[],
): Promise<void> {
    const failed: string[] = [];

    for (const task of tasks) {
        const startedAt = Date.now();
        try {
            await task.run();
            log("INFO", label, `${task.name} 완료 (${Date.now() - startedAt}ms)`);
        } catch (err: unknown) {
            failed.push(task.name);
            log("ERROR", label, `${task.name} 실패 — 나머지 작업은 계속 진행`, {
                error: (err as Error).message,
            });
        }
    }

    if (failed.length > 0) throw new MaintenancePartialFailureError(failed);
}
