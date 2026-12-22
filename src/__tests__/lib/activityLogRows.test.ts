import { describe, it, expect } from 'vitest';
import { buildActivityLogRows } from '../../lib/activityLogRows';
import type { ActivityRecord } from '../../types/activityRecord';
import type { ClassMatching } from '../../types/classMatching';
import type { User } from '../../types/user';

const rec = (o: Partial<ActivityRecord>): ActivityRecord => ({
  id: 'r', orgId: 'o', beneficiaryId: 'b1', beneficiaryName: '곽예시', date: '2026-08-03',
  timeSlot: '오전', startTime: '09:30', endTime: '12:00', programCategory: '점핑', supportContent: '',
  paymentApproved: false, paymentModified: false, createdBy: '', createdAt: '', updatedAt: '',
  status: 'completed',
  ...o,
}) as unknown as ActivityRecord;
const matching = (o: Partial<ClassMatching>) => ({ beneficiaryId: 'b1', staffId: 'u1', ...o }) as unknown as ClassMatching;
const member = (id: string, name: string) => ({ id, name }) as unknown as User;

describe('buildActivityLogRows', () => {
  it('숨김(삭제된 시간대)·기타(일일 메모) 문서와 빈 껍데기 기록은 제외한다', () => {
    const rows = buildActivityLogRows([
      rec({ id: 'ok' }),
      rec({ id: 'hidden', status: 'hidden', programCategory: '' }),
      rec({ id: 'note', timeSlot: '기타', programCategory: '', startTime: '09:00', endTime: '18:00' }),
      rec({ id: 'empty', timeSlot: '추가', programCategory: '' }),
    ], [], []);
    expect(rows.map(r => r.id)).toEqual(['ok']);
  });

  it('같은 이용자·날짜 안에서는 시작시간순으로 정렬한다', () => {
    const rows = buildActivityLogRows([
      rec({ id: 'c', startTime: '15:00' }),
      rec({ id: 'a', startTime: '09:30' }),
      rec({ id: 'other', beneficiaryName: '김견본', startTime: '08:00' }),
      rec({ id: 'b', startTime: '12:00' }),
    ], [], []);
    expect(rows.map(r => r.id)).toEqual(['a', 'b', 'c', 'other']);
  });

  it('제공인력: 기록의 대체인력 › 그날 기타 문서의 대체인력 › 반 매칭 담당자 순', () => {
    const matchings = [matching({})];
    const members = [member('u1', '홍길동')];
    expect(buildActivityLogRows([rec({ substituteStaffName: '대체A' })], matchings, members)[0].staffName).toBe('대체A');
    expect(buildActivityLogRows([
      rec({}),
      rec({ id: 'n', timeSlot: '기타', programCategory: '', substituteStaffName: '대체B', substituteStaffNameOverride: '퇴사자' }),
    ], matchings, members)[0].staffName).toBe('대체B, 퇴사자');
    expect(buildActivityLogRows([rec({})], matchings, members)[0].staffName).toBe('홍길동');
    expect(buildActivityLogRows([rec({})], [matching({ staffId: '', staffNameOverride: '미등록' })], [])[0].staffName).toBe('미등록');
    expect(buildActivityLogRows([rec({})], [], [])[0].staffName).toBe('');
  });

  it('제공내용은 supportContent 가 비면 activityContent·activityNote 로 대체한다', () => {
    expect(buildActivityLogRows([rec({ activityContent: '줄넘기' })], [], [])[0].content).toBe('줄넘기');
    expect(buildActivityLogRows([rec({ activityNote: '메모' })], [], [])[0].content).toBe('메모');
  });

  it('결석 기록은 프로그램을 결석으로, 사유를 내용으로 보여준다', () => {
    const [row] = buildActivityLogRows([rec({ status: 'absent', programCategory: '', startTime: '', endTime: '', specialNote: '병원' })], [], []);
    expect(row).toMatchObject({ program: '결석', isAbsent: true, content: '병원' });
  });
});
