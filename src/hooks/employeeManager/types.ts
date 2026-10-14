/**
 * employeeManager 서브훅들이 부모(useEmployeeManager)에게서 넘겨받는 함수들의 타입.
 * 서브훅이 useToast/useConfirm/useRetry 를 각자 부르지 않고 부모 것을 받는 이유는
 * 재시도 키 공간(runWithRetry)과 확인창 큐를 화면 하나가 공유해야 하기 때문이다.
 */
import type { useToast } from '../useToast';
import type { useConfirm } from '../useConfirm';
import type useRetry from '../useRetry';

export type ShowToast = ReturnType<typeof useToast>['showToast'];
export type Confirm = ReturnType<typeof useConfirm>['confirm'];
export type RunWithRetry = ReturnType<typeof useRetry>['runWithRetry'];
