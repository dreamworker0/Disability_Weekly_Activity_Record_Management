/**
 * 종결일자 이후 입력 차단 가드.
 *
 * 종결일자를 미래로 미리 걸어둘 수 있게 되면서(예정 종결), "종결일이 지난 이용자에게 새 자료가
 * 들어가는" 경로를 실제로 막아야 한다. 화면마다 검사를 흩뿌리면 일괄 업로드·일괄 입력 같은
 * 우회로가 반드시 남으므로, **저장 계층 한 곳**에서 막는다.
 *
 * 판정 기준은 {@link isTerminatedOnDate} — 종결일 당일까지는 통과, 그 다음 날부터 차단.
 *
 * ## 못 읽으면 통과시킨다 (fail-open)
 * 이용자 명단을 읽지 못하는 상황(오프라인·일시적 권한 오류)에서 저장을 막으면, 오프라인 우선
 * 원칙을 정면으로 어기고 현장에서 기록을 못 남기게 된다. 그래서 **명단을 못 읽었거나 명단에 없는
 * id** 는 통과시키고, 종결이 확인된 건만 막는다. 차단은 근거가 있을 때만 한다.
 */
import { getBeneficiaries } from './beneficiaries';
import { isTerminatedOnDate } from '../beneficiaryUtils';
import { logger } from '../logger';
import { ExpectedUserError } from '../expectedUserError';

/** 차단된 항목 하나 — 사용자에게 "누구의 언제 자료가 왜 막혔는지" 그대로 보여주기 위한 형태. */
export interface TerminatedEntry {
  name: string;
  /** 저장하려던 자료의 날짜 (YYYY-MM-DD) */
  date: string;
  /** 그 이용자의 종결일자 (YYYY-MM-DD) */
  terminationDate: string;
}

/** 메시지에 이름을 몇 건까지 나열할지 — 일괄 업로드에서 수십 건이 걸려도 토스트가 넘치지 않게 한다. */
const MAX_LISTED = 3;

function buildMessage(entries: TerminatedEntry[]): string {
  const listed = entries
    .slice(0, MAX_LISTED)
    .map(e => `${e.name}(종결 ${e.terminationDate}) → ${e.date}`)
    .join(', ');
  const rest = entries.length > MAX_LISTED ? ` 외 ${entries.length - MAX_LISTED}건` : '';
  return `종결일자가 지난 이용자의 자료는 저장할 수 없습니다: ${listed}${rest}`;
}

/**
 * 종결일자 이후 저장 시도. 호출 측은 이 에러의 `message` 를 그대로 사용자에게 보여주면 된다
 * (누가·언제·왜 막혔는지 문구에 이미 들어 있다).
 *
 * {@link ExpectedUserError} 를 상속한다 — 규칙대로 막은 것이라 Sentry 보고 대상이 아니고,
 * 문구에 수급자 이름이 들어가므로 국외 전송도 막아야 한다(`src/lib/expectedUserError.ts`).
 */
export class BeneficiaryTerminatedError extends ExpectedUserError {
  constructor(public readonly entries: TerminatedEntry[]) {
    super('BeneficiaryTerminatedError', buildMessage(entries));
  }
}

/**
 * 저장 실패가 종결일 차단 때문이면 그 문구를, 아니면 null 을 돌려준다.
 *
 * 호출부의 catch 는 대부분 "저장 실패. 다시 시도해주세요." 같은 일반 문구를 띄우는데, 종결 차단은
 * 재시도해도 절대 성공하지 않으므로 이유가 그대로 보여야 한다.
 *
 * @example toast.error(terminationErrorMessage(err) ?? '저장에 실패했습니다.')
 */
export function terminationErrorMessage(err: unknown): string | null {
  return err instanceof BeneficiaryTerminatedError ? err.message : null;
}

/** 가드가 검사하는 최소 단위 — (이용자, 날짜) 쌍. 둘 중 하나라도 없으면 검사 대상이 아니다. */
export interface GuardTarget {
  beneficiaryId?: string | null;
  date?: string | null;
}

/**
 * 종결일자가 지난 (이용자, 날짜) 조합이 하나라도 있으면 {@link BeneficiaryTerminatedError} 를 던진다.
 *
 * 이용자 명단은 `getBeneficiaries` 의 1분 캐시를 태우므로, 이미 명단을 띄운 화면에서의 저장은
 * 보통 추가 읽기 없이 끝난다.
 *
 * @param orgId 조직 ID
 * @param targets 저장하려는 (이용자, 날짜) 쌍들. 반 공통 문서처럼 이용자가 없는 건은 그냥 통과한다.
 */
export async function assertNotTerminated(orgId: string, targets: GuardTarget[]): Promise<void> {
  const checkable = targets.filter(t => t.beneficiaryId && t.date);
  if (checkable.length === 0) return;

  let beneficiaries;
  try {
    beneficiaries = await getBeneficiaries(orgId);
  } catch (err) {
    // 근거를 못 읽었으므로 막지 않는다 — 오프라인에서 기록을 못 남기는 쪽이 더 큰 사고다.
    logger.warn('[termination-guard] 이용자 명단을 읽지 못해 종결일 검사를 건너뜁니다', err);
    return;
  }

  const byId = new Map(beneficiaries.map(b => [b.id, b]));
  const violations: TerminatedEntry[] = [];
  const seen = new Set<string>();

  for (const t of checkable) {
    const beneficiary = byId.get(t.beneficiaryId as string);
    if (!beneficiary) continue; // 명단에 없는 id — 판단 근거가 없으므로 통과
    const date = (t.date as string).substring(0, 10);
    if (!isTerminatedOnDate(beneficiary, date)) continue;

    // 같은 이용자·같은 날짜가 여러 시간대로 들어와도 메시지에는 한 번만 싣는다.
    const key = `${beneficiary.id}_${date}`;
    if (seen.has(key)) continue;
    seen.add(key);

    violations.push({
      name: beneficiary.name,
      date,
      terminationDate: (beneficiary.terminationDate ?? '').substring(0, 10),
    });
  }

  if (violations.length === 0) return;

  // 날짜 순으로 정렬해 메시지가 실행마다 흔들리지 않게 한다.
  violations.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  throw new BeneficiaryTerminatedError(violations);
}
