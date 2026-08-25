/**
 * 월별활동 쓰기 경로 단위 테스트 — **내용 없는 문서를 남기지 않는다.**
 *
 * 배경: `beneficiaryMonthlyActivities` 는 사용자가 아무것도 적지 않아도 문서가 생겼다.
 * 당사자 수정 패널을 열었다 그냥 저장하거나, 하루 계획틀을 지정했다 해제하면 식별 필드만 남은
 * 껍데기가 남는다. 그 껍데기가 이용자 삭제 가드에 "월별 활동 N건"으로 잡혀, 월별 활동을 쓴 적
 * 없는 종결 이용자를 지울 수 없었다(ADR-0013 §8).
 *
 * 가드 쪽에서 껍데기를 걸러내도록 이미 고쳤지만, 쓰기 쪽에서 애초에 만들지 않는 편이 낫다.
 * 여기서 검증하는 건 두 가지다:
 *  1. 저장 결과가 내용 없는 문서라면 **만들지 않는다.**
 *  2. 기존 문서가 이번 저장으로 내용이 없어지면 **문서째 지운다**(필드만 비워 두지 않는다).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetDoc = vi.fn();
const mockSetDoc = vi.fn();
const mockDeleteDoc = vi.fn();
const mockBatchSet = vi.fn();
const mockBatchDelete = vi.fn();
const mockBatchCommit = vi.fn();

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, col: string) => ({ col })),
  doc: vi.fn((_db: unknown, _col: string, id: string) => ({ id })),
  getDoc: (...args: unknown[]) => mockGetDoc(...args),
  getDocs: vi.fn(),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  query: vi.fn((base: unknown, ...rest: unknown[]) => ({ base, rest })),
  where: vi.fn((field: string, _op: string, value: unknown) => ({ field, value })),
  deleteField: () => 'DELETE_FIELD',
  serverTimestamp: () => 'SERVER_TIMESTAMP',
  writeBatch: () => ({ set: mockBatchSet, delete: mockBatchDelete, commit: mockBatchCommit }),
  Timestamp: class {
    static now() { return { toDate: () => new Date() }; }
    static fromDate(d: Date) { return { toDate: () => d }; }
    toDate() { return new Date(); }
  },
}));

vi.mock('../../../lib/firebase', () => ({ db: {} }));
vi.mock('../../../lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../../lib/firestore/parseDoc', () => ({
  createDocParser: () => (id: string, data: Record<string, unknown>) => ({ id, ...data }),
}));

import {
  upsertBeneficiaryMonthlyActivity,
  saveDailyPlanTemplateAssignments,
} from '../../../lib/firestore/beneficiaryMonthlyActivities';

/** 문서가 없는 상태 */
const noDoc = { exists: () => false };
/** 문서가 있는 상태 — snap.ref 는 배치 쓰기 대상이라 id 를 그대로 들고 있어야 한다 */
const withDoc = (id: string, data: Record<string, unknown>) => ({
  exists: () => true,
  id,
  ref: { id },
  data: () => data,
});

const DOC_ID = 'org1_ben1_2026-08';
const EMPTY_FORM = { note: '', reducedHoursReason: '', cityHoursEnabled: false };

describe('upsertBeneficiaryMonthlyActivity — 내용 없는 문서를 만들지 않는다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSetDoc.mockResolvedValue(undefined);
    mockDeleteDoc.mockResolvedValue(undefined);
  });

  it('내용이 있으면 기존 문서를 읽지 않고 바로 저장한다 (읽기 1회 절약)', async () => {
    await upsertBeneficiaryMonthlyActivity('org1', 'ben1', '2026-08', {
      ...EMPTY_FORM,
      note: '기관 행사 참여',
    });

    expect(mockGetDoc).not.toHaveBeenCalled();
    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    expect(mockSetDoc.mock.calls[0][1]).toMatchObject({ note: '기관 행사 참여' });
  });

  it('시비 적용만 켜도 내용으로 본다', async () => {
    await upsertBeneficiaryMonthlyActivity('org1', 'ben1', '2026-08', {
      ...EMPTY_FORM,
      cityHoursEnabled: true,
    });

    expect(mockSetDoc).toHaveBeenCalledTimes(1);
  });

  it('내용이 없고 문서도 없으면 아무것도 쓰지 않는다', async () => {
    // 당사자 수정 패널을 열었다 그냥 저장하는 경로 — 예전에는 여기서 껍데기가 생겼다.
    mockGetDoc.mockResolvedValue(noDoc);

    await upsertBeneficiaryMonthlyActivity('org1', 'ben1', '2026-08', EMPTY_FORM);

    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(mockDeleteDoc).not.toHaveBeenCalled();
  });

  it('내용을 모두 지우면 문서째 지운다 (필드만 비워 두지 않는다)', async () => {
    mockGetDoc.mockResolvedValue(withDoc(DOC_ID, { orgId: 'org1', note: '예전 특이사항' }));

    await upsertBeneficiaryMonthlyActivity('org1', 'ben1', '2026-08', EMPTY_FORM);

    expect(mockSetDoc).not.toHaveBeenCalled();
    expect(mockDeleteDoc).toHaveBeenCalledWith({ id: DOC_ID });
  });

  it('계획틀이 살아남으면 지우지 않고 저장한다 — 이 패널은 계획틀을 건드리지 않는다', async () => {
    // 패널은 dailyPlanTemplateId 를 undefined 로 넘겨 기존 값을 보존한다.
    // 그 값까지 없는 셈 치고 지우면 반별 매칭에서 지정한 계획틀이 사라진다.
    mockGetDoc.mockResolvedValue(withDoc(DOC_ID, { orgId: 'org1', dailyPlanTemplateId: 'tmpl1' }));

    await upsertBeneficiaryMonthlyActivity('org1', 'ben1', '2026-08', EMPTY_FORM);

    expect(mockDeleteDoc).not.toHaveBeenCalled();
    expect(mockSetDoc).toHaveBeenCalledTimes(1);
  });

  it('공백만 남은 특이사항은 내용으로 보지 않는다', async () => {
    mockGetDoc.mockResolvedValue(withDoc(DOC_ID, { orgId: 'org1', note: '예전 특이사항' }));

    await upsertBeneficiaryMonthlyActivity('org1', 'ben1', '2026-08', {
      ...EMPTY_FORM,
      note: '   ',
    });

    expect(mockDeleteDoc).toHaveBeenCalledWith({ id: DOC_ID });
  });
});

describe('saveDailyPlanTemplateAssignments — 계획틀 해제가 껍데기를 남기지 않는다', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatchCommit.mockResolvedValue(undefined);
  });

  it('지정은 기존대로 merge 저장한다 (문서가 없으면 만든다)', async () => {
    await saveDailyPlanTemplateAssignments('org1', '2026-08', [
      { beneficiaryId: 'ben1', dailyPlanTemplateId: 'tmpl1' },
    ]);

    expect(mockGetDoc).not.toHaveBeenCalled();   // 지정은 읽을 필요가 없다
    expect(mockBatchSet).toHaveBeenCalledWith(
      { id: DOC_ID },
      {
        orgId: 'org1',
        beneficiaryId: 'ben1',
        yearMonth: '2026-08',
        dailyPlanTemplateId: 'tmpl1',
        updatedAt: 'SERVER_TIMESTAMP',
      },
      { merge: true },
    );
  });

  it('문서가 없는 사람의 해제는 아무것도 쓰지 않는다', async () => {
    mockGetDoc.mockResolvedValue(noDoc);

    await saveDailyPlanTemplateAssignments('org1', '2026-08', [
      { beneficiaryId: 'ben1', dailyPlanTemplateId: '' },
    ]);

    expect(mockBatchSet).not.toHaveBeenCalled();
    expect(mockBatchDelete).not.toHaveBeenCalled();
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('계획틀 말고 남는 내용이 없으면 문서째 지운다', async () => {
    mockGetDoc.mockResolvedValue(
      withDoc(DOC_ID, { orgId: 'org1', dailyPlanTemplateId: 'tmpl1', cityHoursEnabled: false }),
    );

    await saveDailyPlanTemplateAssignments('org1', '2026-08', [
      { beneficiaryId: 'ben1', dailyPlanTemplateId: '' },
    ]);

    expect(mockBatchDelete).toHaveBeenCalledWith({ id: DOC_ID });
    expect(mockBatchSet).not.toHaveBeenCalled();
  });

  it('특이사항이 남아 있으면 필드만 떨군다', async () => {
    mockGetDoc.mockResolvedValue(
      withDoc(DOC_ID, { orgId: 'org1', dailyPlanTemplateId: 'tmpl1', note: '기관 행사 참여' }),
    );

    await saveDailyPlanTemplateAssignments('org1', '2026-08', [
      { beneficiaryId: 'ben1', dailyPlanTemplateId: '' },
    ]);

    expect(mockBatchDelete).not.toHaveBeenCalled();
    // rules 의 templateOnlyUpdate() 가 이 두 키만 허용한다
    expect(mockBatchSet).toHaveBeenCalledWith(
      { id: DOC_ID },
      expect.objectContaining({ dailyPlanTemplateId: 'DELETE_FIELD', updatedAt: 'SERVER_TIMESTAMP' }),
      { merge: true },
    );
  });

  it('시비가 켜져 있으면 필드만 떨군다 — 정산 정보를 문서째 지우지 않는다', async () => {
    mockGetDoc.mockResolvedValue(
      withDoc(DOC_ID, { orgId: 'org1', dailyPlanTemplateId: 'tmpl1', cityHoursEnabled: true }),
    );

    await saveDailyPlanTemplateAssignments('org1', '2026-08', [
      { beneficiaryId: 'ben1', dailyPlanTemplateId: '' },
    ]);

    expect(mockBatchDelete).not.toHaveBeenCalled();
    expect(mockBatchSet).toHaveBeenCalledTimes(1);
  });

  it('지정과 해제가 섞여 있어도 각각 맞게 처리한다', async () => {
    mockGetDoc.mockResolvedValue(withDoc('org1_ben2_2026-08', { orgId: 'org1', dailyPlanTemplateId: 'tmpl9' }));

    await saveDailyPlanTemplateAssignments('org1', '2026-08', [
      { beneficiaryId: 'ben1', dailyPlanTemplateId: 'tmpl1' },
      { beneficiaryId: 'ben2', dailyPlanTemplateId: '' },
    ]);

    expect(mockBatchSet).toHaveBeenCalledTimes(1);
    expect(mockBatchSet.mock.calls[0][0]).toEqual({ id: DOC_ID });
    expect(mockBatchDelete).toHaveBeenCalledWith({ id: 'org1_ben2_2026-08' });
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
  });
});
