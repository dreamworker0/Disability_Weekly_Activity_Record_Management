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
 * ## fail-closed — 확인 못 하면 막는다
 * {@link ../terminationGuard} 는 fail-open 이다(오프라인에서 기록을 못 남기면 안 되니까).
 * 여기는 **반대로 fail-closed** 다. 삭제는 되돌릴 수 없고, 잘못 허용하면 영구적인 고아
 * 데이터가 남는다. 반면 잘못 막으면 사용자는 잠시 후 다시 시도하면 그만이다. 비용이
 * 비대칭이므로 근거를 확인하지 못한 삭제는 통과시키지 않는다.
 */
import { collection, query, where, getCountFromServer } from 'firebase/firestore';
import { db } from '../firebase';
import { logger } from '../logger';
import { BENEFICIARY_REFERENCES } from './beneficiaryReferences';

/** 남아 있는 참조 하나 — 사용자에게 "무엇이 몇 건 남아 막혔는지" 그대로 보여주기 위한 형태. */
export interface BeneficiaryReference {
  label: string;
  count: number;
}

function buildMessage(name: string, refs: BeneficiaryReference[]): string {
  const listed = refs.map(r => `${r.label} ${r.count}건`).join(', ');
  return `'${name}' 이용자는 삭제할 수 없습니다 — ${listed}이 남아 있습니다. 서비스를 마쳤다면 삭제 대신 종결 처리(종결일자 입력)를 사용하세요.`;
}

/**
 * 참조가 남아 있어 삭제가 거부됨. 호출 측은 이 에러의 `message` 를 그대로 사용자에게
 * 보여주면 된다(무엇이 몇 건 걸렸는지와 대안이 문구에 이미 들어 있다).
 */
export class BeneficiaryHasReferencesError extends Error {
  constructor(
    public readonly beneficiaryId: string,
    public readonly references: BeneficiaryReference[],
    name: string,
  ) {
    super(buildMessage(name, references));
    this.name = 'BeneficiaryHasReferencesError';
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
 * 남아 있는 참조를 센다. 문서를 받아오지 않고 `getCountFromServer` 로 집계만 하므로
 * 읽기 과금이 인덱스 1,000건당 1회로 끝난다(전체 페치로 세면 기록 수만큼 과금된다).
 *
 * 하나라도 실패하면 전체를 실패로 본다 — 일부만 확인하고 "참조 없음"으로 판정하면
 * fail-closed 의 의미가 사라진다.
 */
export async function countBeneficiaryReferences(
  orgId: string,
  beneficiaryId: string,
): Promise<BeneficiaryReference[]> {
  const counts = await Promise.all(
    BENEFICIARY_REFERENCES.map(async spec => {
      const snap = await getCountFromServer(
        query(
          collection(db, spec.col),
          where(spec.orgField, '==', orgId),
          where('beneficiaryId', '==', beneficiaryId),
        ),
      );
      return { label: spec.label, count: snap.data().count };
    }),
  );
  return counts.filter(c => c.count > 0);
}

/**
 * 삭제 가능 여부 확인. 참조가 하나라도 있으면 {@link BeneficiaryHasReferencesError},
 * 확인 자체가 실패하면 {@link BeneficiaryDeletionCheckFailedError} 를 던진다.
 * 정상(참조 0건)일 때만 조용히 반환한다.
 */
export async function assertBeneficiaryDeletable(
  orgId: string,
  beneficiaryId: string,
  name: string,
): Promise<void> {
  let refs: BeneficiaryReference[];
  try {
    refs = await countBeneficiaryReferences(orgId, beneficiaryId);
  } catch (error) {
    logger.error('이용자 삭제 전 참조 확인 실패:', error);
    throw new BeneficiaryDeletionCheckFailedError(error);
  }

  if (refs.length > 0) {
    throw new BeneficiaryHasReferencesError(beneficiaryId, refs, name);
  }
}
