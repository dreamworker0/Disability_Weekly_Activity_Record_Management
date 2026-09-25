/**
 * AdminWorkflowGuide — 운영 순서 가이드
 * "이용자 → 반편성 → 활동계획 → 활동기록 → 기록지 출력" 순서를 데이터로 자동 감지해
 * 지금 어디까지 됐는지/다음에 뭘 해야 하는지 안내한다.
 *
 * ## 기관 단위 안내다 (직원 단위가 아니다)
 * 이용자 등록·반편성·활동계획은 담당자가 각자 하는 일이 아니라 **기관이 일괄로** 하는
 * 일이다. 그래서 진행 상태(데이터 신호)도, 닫기·완료 표시도 기관 단위로 공유한다.
 * 예전에는 닫기·완료가 브라우저 localStorage 에 있어서 (1) 담당자마다 따로 놀았고,
 * (2) 기관 구분이 없어 슈퍼관리자가 한 기관에서 완료하면 다른 기관에서도 안 떴다.
 *
 * 숨김은 **그 달에만** 적용한다('YYYY-MM' 저장). 월별로 계획·기록을 새로 준비하는
 * 업무라, 달이 바뀌면 그 달 준비를 다시 안내하는 편이 맞다. 실수로 닫아도 영구히
 * 사라지지 않는다.
 */
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { CheckCircle2, Circle, ArrowRight, ListChecks, X } from 'lucide-react';
import { getClassMatchings } from '../../lib/firestore/classMatchings';
import { getActivityPlansByMonth } from '../../lib/firestore/activityPlans';
import { getActivityRecordsByMonth } from '../../lib/firestore/activityRecords';
import { getOrganization, updateOrganization } from '../../lib/firestore';
import { logger } from '../../lib/logger';

interface Props {
  organizationId?: string | null;
  beneficiaryCount: number;
  /** 최초 설정 위자드가 떠 있는 동안에는 숨긴다 */
  hidden?: boolean;
}

export default function AdminWorkflowGuide({ organizationId, beneficiaryCount, hidden }: Props) {
  const navigate = useNavigate();
  const [signals, setSignals] = useState<{ matching: boolean; plan: boolean; record: boolean } | null>(null);
  // 기관 공유 상태를 못 쓰는 경우(권한 없는 위임 직원)에도 닫기는 눌리도록 하는 세션 한정 숨김
  const [dismissedLocally, setDismissedLocally] = useState(false);
  const yearMonth = format(new Date(), 'yyyy-MM');

  /**
   * 기관 문서에 상태를 남긴다. `organizations` 업데이트는 admin·superAdmin 만 가능하므로
   * (firestore.rules) 위임 직원이 눌렀을 때는 조용히 실패시키고 화면만 닫는다 —
   * 안내를 못 닫는 것보다는 이 사람 화면에서만 닫히는 편이 낫다.
   */
  const saveGuideState = useCallback(async (patch: { dismissedYearMonth?: string; completedYearMonth?: string }) => {
    if (!organizationId) return;
    try {
      const org = await getOrganization(organizationId);
      await updateOrganization(organizationId, {
        workflowGuide: { ...(org?.workflowGuide ?? {}), ...patch },
      });
    } catch (err) {
      logger.error('운영 가이드 상태 저장 실패(화면만 닫음)', err);
    }
  }, [organizationId]);

  useEffect(() => {
    if (!organizationId || hidden) return;

    let cancelled = false;
    (async () => {
      try {
        // 기관이 이 달 안내를 닫았거나 이미 끝냈으면 신호 조회(쿼리 3회)를 건너뛴다.
        const org = await getOrganization(organizationId);
        const guide = org?.workflowGuide;
        if (cancelled) return;
        if (guide?.dismissedYearMonth === yearMonth || guide?.completedYearMonth === yearMonth) return;

        const [matchings, plans, records] = await Promise.all([
          getClassMatchings(organizationId, yearMonth),
          getActivityPlansByMonth(organizationId, yearMonth),
          getActivityRecordsByMonth(organizationId, yearMonth),
        ]);
        if (cancelled) return;
        setSignals({
          matching: matchings.some(m => m.group),
          plan: plans.length > 0,
          record: records.length > 0,
        });
      } catch (err) {
        logger.error('운영 가이드 신호 조회 실패', err);
      }
    })();
    return () => { cancelled = true; };
  }, [organizationId, hidden, yearMonth]);

  const handleDismiss = () => {
    setDismissedLocally(true);
    void saveGuideState({ dismissedYearMonth: yearMonth });
  };

  const coreDone = signals !== null
    && beneficiaryCount > 0 && signals.matching && signals.plan && signals.record;

  // 핵심 단계가 끝나면 기관 문서에 표시해 다음 진입부터 신호 조회를 건너뛴다.
  // 렌더 도중이 아니라 effect 에서 쓴다 — 렌더마다 쓰기가 나가면 안 된다.
  useEffect(() => {
    if (!coreDone) return;
    void saveGuideState({ completedYearMonth: yearMonth });
  }, [coreDone, saveGuideState, yearMonth]);

  if (hidden || dismissedLocally || !signals || coreDone) return null;

  const steps = [
    { n: 1, title: '이용자 등록', desc: '서비스 이용자(당사자)를 등록합니다.', done: beneficiaryCount > 0, path: '/admin/beneficiaries' },
    { n: 2, title: '반편성', desc: '이용자를 반에 배정하고 담당 직원을 지정합니다.', done: signals.matching, path: '/admin/class-matching' },
    { n: 3, title: '활동계획', desc: '월별 활동계획을 입력하거나 일괄 업로드합니다.', done: signals.plan, path: '/admin/activity-plans' },
    { n: 4, title: '활동기록', desc: '실제 활동기록을 입력하거나 일괄 업로드합니다.', done: signals.record, path: '/admin/activity-records' },
    { n: 5, title: '기록지 출력', desc: '월별 활동계획 및 기록지를 검수하고 출력합니다.', done: false, path: '/admin/monthly-activity-report' },
  ];

  // 다음에 해야 할 단계 = 아직 안 된 첫 단계
  const nextStep = steps.find(s => !s.done)?.n ?? 5;

  return (
    <div className="glass-card border-2 border-primary-200 dark:border-primary-800/40 p-6 mb-6 animate-fade-in">
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-lg font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-primary-100 dark:bg-primary-900/30 flex items-center justify-center">
            <ListChecks className="w-4 h-4 text-primary-600 dark:text-primary-400" />
          </span>
          운영 순서 가이드
        </h2>
        <button
          onClick={handleDismiss}
          className="text-surface-500 dark:text-surface-400 hover:text-surface-600 dark:hover:text-surface-300 transition-colors"
          aria-label="이번 달 안내 닫기"
          title="이번 달에는 기관 전체에서 숨깁니다"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <p className="text-xs text-surface-500 dark:text-surface-400 mb-4">
        기록지를 출력하려면 아래 순서로 준비하세요. <span className="text-surface-500 dark:text-surface-400">(이번 달 기준)</span>
        <br className="sm:hidden" />
        <span className="text-surface-500 dark:text-surface-400"> 기관 전체가 함께 보는 안내입니다 — 닫으면 이번 달 동안 기관의 모든 담당자에게 숨겨집니다.</span>
      </p>

      <ol className="space-y-2">
        {steps.map(s => {
          const isNext = s.n === nextStep;
          return (
            <li
              key={s.n}
              className={`flex items-center gap-3 rounded-lg border p-3 transition-colors ${
                isNext
                  ? 'border-primary-300 dark:border-primary-700/60 bg-primary-50/60 dark:bg-primary-900/15'
                  : 'border-surface-200 dark:border-surface-700 bg-white/50 dark:bg-surface-800/30'
              }`}
            >
              {s.done
                ? <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                : <Circle className={`w-5 h-5 shrink-0 ${isNext ? 'text-primary-500' : 'text-surface-300 dark:text-surface-600'}`} />}
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-semibold ${s.done ? 'text-surface-500 dark:text-surface-400' : 'text-surface-900 dark:text-surface-100'}`}>
                  STEP {s.n}. {s.title}
                  {isNext && <span className="ml-2 text-[10px] font-bold text-primary-600 dark:text-primary-400 bg-primary-100 dark:bg-primary-900/40 px-1.5 py-0.5 rounded">다음 할 일</span>}
                </p>
                <p className="text-xs text-surface-500 dark:text-surface-400 mt-0.5">{s.desc}</p>
              </div>
              <button
                type="button"
                onClick={() => navigate(s.path)}
                className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors shadow-sm ${
                  isNext
                    ? 'bg-primary-600 hover:bg-primary-700 text-white'
                    : 'bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-700 text-surface-700 dark:text-surface-200 hover:bg-surface-50 dark:hover:bg-surface-700'
                }`}
              >
                바로가기 <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
