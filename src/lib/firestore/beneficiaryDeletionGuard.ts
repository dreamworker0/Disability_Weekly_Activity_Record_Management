/**
 * 이용자 하드 삭제 가드.
 *
 * ## 왜 막는가
 * `deleteBeneficiary` 는 `beneficiaries/{id}` 와 서브컬렉션 `hourHistories` 만 지운다.
 * 활동기록·활동계획·월별활동·반매칭은 `beneficiaryId` 를 들고 그대로 남고, 서버에도
 * 캐스케이드 트리거가 없다. 그래서 기록이 있는 이용자를 지우면 **주인 없는 문서**가 남는다.
 *
 * 화면은 이를 알아채지 못한다. 대시보드 '검토 대기 기록'은 활동기록을 이용자 명단과
 * 조인하지 않고, 문서에 비정규화된 `beneficiaryName` 을 그대로 그린다. 결과적으로 이미
 * 삭제된 사람 이름이 계속 목록에 뜨고, 승인 대상이 없어 영원히 대기 상태로 남는다.
 *
 * ## 왜 캐스케이드 삭제가 아닌가
 * 활동기록은 서비스 제공 증빙이라 보존 의무 대상일 수 있다. 이용자 문서 하나를 지웠다고
 * 복지 기록을 트리거가 조용히 연쇄 삭제하는 건 되돌릴 수 없는 사고가 된다. 이용자의 정상
 * 생명주기는 이미 **종결 처리**(예정 종결일 + `terminationGuard`)로 갖춰져 있다. 하드 삭제는
 * "잘못 등록해서 기록이 0건인 경우"에만 열어 두고, 그 외에는 종결로 유도한다.
 *
 * ## 문서가 있다고 다 기록은 아니다
 * `classMatchings` 와 `beneficiaryMonthlyActivities` 는 사용자가 무언가를 적지 않아도 화면 조작
 * 만으로 문서가 생긴다(반 배정 해제, 계획틀 해제, 당사자 패널 저장 등). 그런 **빈 껍데기**까지
 * 세면 "월별 활동 기록을 쓴 적 없는데 월별 활동 1건 때문에 못 지운다" 같은 말이 안 되는 차단이
 * 생긴다. 그래서 이 두 컬렉션은 집계 대신 문서를 받아 와 내용 유무를 판정하고, 내용이 없는
 * 문서는 막지 않고 **이용자와 함께 지울 목록**으로 돌려준다.
 *
 * ## fail-closed — 확인 못 하면 막는다
 * {@link ../terminationGuard} 는 fail-open 이다(오프라인에서 기록을 못 남기면 안 되니까).
 * 여기는 **반대로 fail-closed** 다. 삭제는 되돌릴 수 없고, 잘못 허용하면 영구적인 고아
 * 데이터가 남는다. 반면 잘못 막으면 사용자는 잠시 후 다시 시도하면 그만이다. 비용이
 * 비대칭이므로 근거를 확인하지 못한 삭제는 통과시키지 않는다.
 */
import { collection, query, where, getCountFromServer, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { logger } from '../logger';
import { BENEFICIARY_REFERENCES } from './beneficiaryReferences';
import { ExpectedUserError } from '../expectedUserError';
import { isMeaningfulClassMatching } from '../classMatchingUtils';
import { isMeaningfulMonthlyActivity } from '../monthlyActivityUtils';

/** 남아 있는 참조 하나 — 사용자에게 "무엇이 몇 건 남아 막혔는지" 그대로 보여주기 위한 형태. */
export interface BeneficiaryReference {
  label: string;
  count: number;
}

/** 함께 지울 빈 껍데기 문서 하나 — 컬렉션마다 삭제 경로가 달라 컬렉션 이름을 함께 들고 다닌다. */
export interface DisposableRef {
  col: string;
  id: string;
}

/** 참조 스캔 결과 — 삭제를 막는 참조와, 함께 정리하면 되는 빈 문서를 나눠 담는다. */
export interface BeneficiaryReferenceScan {
  /** 삭제를 막는 참조들(0건 컬렉션은 제외) */
  refs: BeneficiaryReference[];
  /**
   * 내용이 없어 삭제를 막을 이유가 없는 문서들(반 매칭·월별 활동의 빈 껍데기).
   * 이용자와 함께 지워 고아로 남기지 않는다.
   */
  disposableRefs: DisposableRef[];
}

/**
 * **문서를 실제로 받아 와** 빈 껍데기와 진짜 내용을 구분해야 하는 컬렉션들.
 *
 * 집계 쿼리로는 걸러낼 수 없다 — "내용 없음"의 조건이 필드 여러 개에 걸쳐 있고, 부등호·부재
 * 필터는 복합 색인이 따로 필요하다. 한 이용자의 이 문서들은 이용한 달 수만큼이라 많아야
 * 수십 건이므로 페치 비용도 미미하다.
 *
 * 나머지 컬렉션(활동기록·활동계획)은 문서가 존재한다는 것 자체가 곧 내용이므로 집계로 센다.
 */
const CONTENT_CHECKED_COLS: Record<string, (data: Record<string, unknown>) => boolean> = {
  classMatchings: data => isMeaningfulClassMatching(data as Parameters<typeof isMeaningfulClassMatching>[0]),
  beneficiaryMonthlyActivities: data =>
    isMeaningfulMonthlyActivity(data as Parameters<typeof isMeaningfulMonthlyActivity>[0]),
};

function buildMessage(name: string, refs: BeneficiaryReference[]): string {
  const listed = refs.map(r => `${r.label} ${r.count}건`).join(', ');
  return `'${name}' 이용자는 삭제할 수 없습니다 — ${listed}이 남아 있습니다. 서비스를 마쳤다면 삭제 대신 종결 처리(종결일자 입력)를 사용하세요.`;
}

/**
 * 참조가 남아 있어 삭제가 거부됨. 호출 측은 이 에러의 `message` 를 그대로 사용자에게
 * 보여주면 된다(무엇이 몇 건 걸렸는지와 대안이 문구에 이미 들어 있다).
 *
 * {@link ExpectedUserError} 를 상속한다 — 가드가 설계대로 막은 것이지 앱이 고장난 게 아니므로
 * Sentry 에 error 로 올리지 않는다. 문구에 수급자 이름이 들어가는 만큼 국외 전송을 막는
 * 의미도 있다(사유는 `src/lib/expectedUserError.ts`).
 */
export class BeneficiaryHasReferencesError extends ExpectedUserError {
  constructor(
    public readonly beneficiaryId: string,
    public readonly references: BeneficiaryReference[],
    name: string,
  ) {
    super('BeneficiaryHasReferencesError', buildMessage(name, references));
  }
}

/** 참조 여부를 확인하지 못해 삭제가 보류됨(fail-closed). 재시도로 해소되는 종류의 실패다. */
export class BeneficiaryDeletionCheckFailedError extends Error {
  constructor(public readonly cause: unknown) {
    super('삭제 전 확인에 실패했습니다. 잠시 후 다시 시도해 주세요. (남은 활동기록을 확인하지 못해 삭제를 보류했습니다)');
    this.name = 'BeneficiaryDeletionCheckFailedError';
  }
}

/**
 * 내용 판정이 필요한 컬렉션 하나를 훑어, **내용이 있는 문서 수**와 **빈 껍데기 id** 로 나눈다.
 */
async function scanContentChecked(
  spec: { col: string; orgField: string },
  orgId: string,
  beneficiaryId: string,
  hasContent: (data: Record<string, unknown>) => boolean,
): Promise<{ count: number; disposableIds: string[] }> {
  const snap = await getDocs(
    query(
      collection(db, spec.col),
      where(spec.orgField, '==', orgId),
      where('beneficiaryId', '==', beneficiaryId),
    ),
  );
  const disposableIds: string[] = [];
  let count = 0;
  snap.docs.forEach(d => {
    if (hasContent(d.data() as Record<string, unknown>)) count += 1;
    else disposableIds.push(d.id);
  });
  return { count, disposableIds };
}

/**
 * 남아 있는 참조를 센다. {@link CONTENT_CHECKED_COLS} 를 뺀 나머지는 문서를 받아오지 않고
 * `getCountFromServer` 로 집계만 하므로 읽기 과금이 인덱스 1,000건당 1회로 끝난다
 * (전체 페치로 세면 기록 수만큼 과금된다).
 *
 * 하나라도 실패하면 전체를 실패로 본다 — 일부만 확인하고 "참조 없음"으로 판정하면
 * fail-closed 의 의미가 사라진다.
 */
export async function scanBeneficiaryReferences(
  orgId: string,
  beneficiaryId: string,
): Promise<BeneficiaryReferenceScan> {
  const disposableRefs: DisposableRef[] = [];
  const counts = await Promise.all(
    BENEFICIARY_REFERENCES.map(async spec => {
      const hasContent = CONTENT_CHECKED_COLS[spec.col];
      if (hasContent) {
        const { count, disposableIds } = await scanContentChecked(spec, orgId, beneficiaryId, hasContent);
        return { label: spec.label, count, disposable: disposableIds.map(id => ({ col: spec.col, id })) };
      }
      const snap = await getCountFromServer(
        query(
          collection(db, spec.col),
          where(spec.orgField, '==', orgId),
          where('beneficiaryId', '==', beneficiaryId),
        ),
      );
      return { label: spec.label, count: snap.data().count, disposable: [] as DisposableRef[] };
    }),
  );
  // 순서를 BENEFICIARY_REFERENCES 그대로 유지한다 — 사유 문구와 정리 로그가 매번 같은 순서로 나온다.
  counts.forEach(c => disposableRefs.push(...c.disposable));
  return { refs: counts.filter(c => c.count > 0).map(({ label, count }) => ({ label, count })), disposableRefs };
}

/** 삭제를 막는 참조만 필요할 때 쓰는 얇은 래퍼(진단 스크립트·테스트용). */
export async function countBeneficiaryReferences(
  orgId: string,
  beneficiaryId: string,
): Promise<BeneficiaryReference[]> {
  return (await scanBeneficiaryReferences(orgId, beneficiaryId)).refs;
}

/**
 * 삭제 가능 여부 확인. 참조가 하나라도 있으면 {@link BeneficiaryHasReferencesError},
 * 확인 자체가 실패하면 {@link BeneficiaryDeletionCheckFailedError} 를 던진다.
 *
 * @returns 이용자와 함께 지워야 할 빈 껍데기 문서들 (없으면 빈 배열)
 */
export async function assertBeneficiaryDeletable(
  orgId: string,
  beneficiaryId: string,
  name: string,
): Promise<DisposableRef[]> {
  let scan: BeneficiaryReferenceScan;
  try {
    scan = await scanBeneficiaryReferences(orgId, beneficiaryId);
  } catch (error) {
    logger.error('이용자 삭제 전 참조 확인 실패:', error);
    throw new BeneficiaryDeletionCheckFailedError(error);
  }

  if (scan.refs.length > 0) {
    throw new BeneficiaryHasReferencesError(beneficiaryId, scan.refs, name);
  }
  return scan.disposableRefs;
}
