import { useState, useEffect } from 'react';
import { useAuth } from './useAuth';
import { useAuditView } from './useAuditView';
import { getMonthlyMyActivityRecords } from '../lib/firestore/activityRecords';
import type { ActivityRecord } from '../types/activityRecord';
import { toast } from '../lib/notify';
import { logger } from '../lib/logger';

export function useMyRecords() {
  const { userData } = useAuth();
  const [thisMonthRecords, setThisMonthRecords] = useState<ActivityRecord[]>([]);
  const [lastMonthRecords, setLastMonthRecords] = useState<ActivityRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function loadRecords() {
      if (!userData?.organizationId || !userData?.id) {
        setIsLoading(false);
        return;
      }
      try {
        const now = new Date();
        const thisYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        
        const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const lastYearMonth = `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;

        const [thisMonth, lastMonth] = await Promise.all([
          getMonthlyMyActivityRecords(userData.organizationId, userData.id, thisYearMonth),
          getMonthlyMyActivityRecords(userData.organizationId, userData.id, lastYearMonth)
        ]);

        // '기록 추가'로 작성한 실제 일지(timeSlot 없음)만 노출.
        // timeSlot이 있는 기록은 계획/시간표에서 슬롯별로 깔린 항목이라 '내 기록'·통계('일지 기준')에서 제외.
        // (BeneficiaryList.tsx의 '오늘의 활동 기록' 필터 `!r.timeSlot`와 동일 컨벤션)
        const onlyDiaryRecords = (records: ActivityRecord[]) => records.filter(r => !r.timeSlot);

        setThisMonthRecords(onlyDiaryRecords(thisMonth));
        setLastMonthRecords(onlyDiaryRecords(lastMonth));
      } catch (err) {
        logger.error('내 활동 기록 불러오기 실패:', err);
        toast.error('활동 기록을 불러오는데 실패했습니다.');
      } finally {
        setIsLoading(false);
      }
    }
    loadRecords();
  }, [userData]);

  // 접속기록 — 활동지원사가 담당 이용자의 기록(건강·행동 서술)을 여는 지점이다.
  // 개정 고시는 "개인정보처리시스템에 접속한 모든 자"를 대상으로 하므로 employee 도 남긴다.
  useAuditView({
    resource: 'activityRecords',
    screen: 'MyRecords',
    subjectIds: [...new Set([...thisMonthRecords, ...lastMonthRecords].map(r => r.beneficiaryId).filter(Boolean))],
    queryCond: '본인 작성 기록 · 당월+전월',
    enabled: !isLoading && thisMonthRecords.length + lastMonthRecords.length > 0,
  });

  return { thisMonthRecords, lastMonthRecords, isLoading };
}
