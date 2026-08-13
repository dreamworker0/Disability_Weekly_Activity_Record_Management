/**
 * 종결일자 이후 입력 차단 가드 테스트.
 *
 * 이 가드가 잘못되면 두 방향으로 사고가 난다:
 *  - 너무 세게 막음 → 오프라인이거나 명단을 못 읽는 상황에서 정상 기록까지 저장 실패
 *  - 안 막음 → 종결자에게 새 기록·계획이 계속 쌓인다(도입 전 상태)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getBeneficiaries = vi.fn();

vi.mock('@/lib/firestore/beneficiaries', () => ({
  getBeneficiaries: (orgId: string) => getBeneficiaries(orgId),
}));

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { assertNotTerminated, BeneficiaryTerminatedError } from '@/lib/firestore/terminationGuard';

const ORG = 'org1';

/** 명단 한 건 — 가드가 보는 필드만 채운다. */
function ben(id: string, name: string, terminationDate: string) {
  return { id, name, terminationDate, isActive: !terminationDate };
}

beforeEach(() => {
  getBeneficiaries.mockReset();
});

describe('assertNotTerminated', () => {
  it('종결일 다음 날짜면 막는다', async () => {
    getBeneficiaries.mockResolvedValue([ben('b1', '홍길동', '2026-08-31')]);

    await expect(
      assertNotTerminated(ORG, [{ beneficiaryId: 'b1', date: '2026-09-01' }])
    ).rejects.toBeInstanceOf(BeneficiaryTerminatedError);
  });

  it('종결일 당일·이전은 통과시킨다', async () => {
    getBeneficiaries.mockResolvedValue([ben('b1', '홍길동', '2026-08-31')]);

    await expect(
      assertNotTerminated(ORG, [
        { beneficiaryId: 'b1', date: '2026-08-31' },
        { beneficiaryId: 'b1', date: '2026-08-01' },
      ])
    ).resolves.toBeUndefined();
  });

  it('종결일자가 없는 이용자는 통과시킨다', async () => {
    getBeneficiaries.mockResolvedValue([ben('b1', '홍길동', '')]);

    await expect(
      assertNotTerminated(ORG, [{ beneficiaryId: 'b1', date: '2030-01-01' }])
    ).resolves.toBeUndefined();
  });

  it('한 건이라도 걸리면 배치 전체를 거부한다', async () => {
    getBeneficiaries.mockResolvedValue([
      ben('b1', '홍길동', ''),
      ben('b2', '김철수', '2026-08-31'),
    ]);

    await expect(
      assertNotTerminated(ORG, [
        { beneficiaryId: 'b1', date: '2026-09-01' },
        { beneficiaryId: 'b2', date: '2026-09-01' },
      ])
    ).rejects.toThrow(/김철수/);
  });

  it('메시지에 이름·종결일·저장하려던 날짜가 함께 담긴다', async () => {
    getBeneficiaries.mockResolvedValue([ben('b1', '홍길동', '2026-08-31')]);

    const err = await assertNotTerminated(ORG, [{ beneficiaryId: 'b1', date: '2026-09-02' }])
      .catch(e => e as BeneficiaryTerminatedError);

    expect(err).toBeInstanceOf(BeneficiaryTerminatedError);
    expect((err as BeneficiaryTerminatedError).message).toContain('홍길동');
    expect((err as BeneficiaryTerminatedError).message).toContain('2026-08-31');
    expect((err as BeneficiaryTerminatedError).message).toContain('2026-09-02');
    expect((err as BeneficiaryTerminatedError).entries).toHaveLength(1);
  });

  it('같은 이용자·같은 날짜가 여러 시간대로 들어와도 메시지에는 한 번만 싣는다', async () => {
    getBeneficiaries.mockResolvedValue([ben('b1', '홍길동', '2026-08-31')]);

    const err = await assertNotTerminated(ORG, [
      { beneficiaryId: 'b1', date: '2026-09-01' },
      { beneficiaryId: 'b1', date: '2026-09-01' },
      { beneficiaryId: 'b1', date: '2026-09-01' },
    ]).catch(e => e as BeneficiaryTerminatedError);

    expect((err as BeneficiaryTerminatedError).entries).toHaveLength(1);
  });

  it('4건 이상이면 3건만 나열하고 나머지는 건수로 줄인다', async () => {
    getBeneficiaries.mockResolvedValue([
      ben('b1', '가', '2026-08-31'),
      ben('b2', '나', '2026-08-31'),
      ben('b3', '다', '2026-08-31'),
      ben('b4', '라', '2026-08-31'),
    ]);

    const err = await assertNotTerminated(ORG, [
      { beneficiaryId: 'b1', date: '2026-09-01' },
      { beneficiaryId: 'b2', date: '2026-09-01' },
      { beneficiaryId: 'b3', date: '2026-09-01' },
      { beneficiaryId: 'b4', date: '2026-09-01' },
    ]).catch(e => e as BeneficiaryTerminatedError);

    expect((err as BeneficiaryTerminatedError).entries).toHaveLength(4);
    expect((err as BeneficiaryTerminatedError).message).toContain('외 1건');
  });

  // ── fail-open: 근거가 없으면 막지 않는다 ──────────────────────────

  it('명단을 못 읽으면(오프라인 등) 막지 않는다', async () => {
    getBeneficiaries.mockRejectedValue(new Error('offline'));

    await expect(
      assertNotTerminated(ORG, [{ beneficiaryId: 'b1', date: '2030-01-01' }])
    ).resolves.toBeUndefined();
  });

  it('명단에 없는 이용자 id 는 판단 근거가 없으므로 통과시킨다', async () => {
    getBeneficiaries.mockResolvedValue([ben('b1', '홍길동', '2026-08-31')]);

    await expect(
      assertNotTerminated(ORG, [{ beneficiaryId: 'unknown', date: '2030-01-01' }])
    ).resolves.toBeUndefined();
  });

  it('이용자나 날짜가 비어 있으면 검사하지 않는다 — 명단을 읽지도 않는다', async () => {
    await expect(
      assertNotTerminated(ORG, [
        { beneficiaryId: null, date: '2030-01-01' },
        { beneficiaryId: 'b1', date: '' },
        {},
      ])
    ).resolves.toBeUndefined();

    expect(getBeneficiaries).not.toHaveBeenCalled();
  });

  it('검사 대상이 없으면 명단 조회를 건너뛴다', async () => {
    await expect(assertNotTerminated(ORG, [])).resolves.toBeUndefined();
    expect(getBeneficiaries).not.toHaveBeenCalled();
  });
});
