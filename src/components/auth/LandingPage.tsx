/**
 * LandingPage — 서비스 소개 (비로그인 첫 화면)
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useForceLightMode from '../../hooks/useForceLightMode';
import SEOHead from '../common/SEOHead';
import PublicNav from '../common/PublicNav';
import PublicFeedbackModal from '../common/PublicFeedbackModal';
import YouTubeEmbed from '../common/YouTubeEmbed';
import {
    UNIT_PRICE_PER_BENEFICIARY,
    FREE_PERIOD_END_LABEL,
    BILLING_START_LABEL,
} from '../../lib/billingPolicy';

/** 서비스 소개 영상 (https://youtu.be/n-eqg91jfec) */
const INTRO_VIDEO_ID = 'n-eqg91jfec';
const INTRO_VIDEO_TITLE = '장애인 주간활동 지원 시스템 소개 영상';

interface Feature {
    icon: string;
    title: string;
    desc: string;
}

const FEATURES: Feature[] = [
    {
        icon: '📅',
        title: '활동 계획 수립',
        desc: '당사자의 일정과 특성에 맞춘 주간/월간 활동 계획을 달력에서 손쉽게 생성하고 관리하세요.',
    },
    {
        icon: '📝',
        title: '실시간 활동 일지',
        desc: '모바일에서 바로 오늘의 활동 일지를 작성하세요. 시간, 진행 내용, 특이사항을 체계적으로 기록합니다.',
    },
    {
        icon: '👤',
        title: '당사자 맞춤 관리',
        desc: '당사자별 매칭된 담당 직원, 장애 유형, 보호자 정보 등 필수 정보를 안전하게 보관합니다.',
    },
    {
        icon: '💳',
        title: '바우처 결제 대조',
        desc: '결제승인 내역 엑셀을 올리면 활동 기록과 자동으로 대조합니다. 인정결제 기준 관리와 정산 통계까지 한 화면에서 확인하세요.',
    },
    {
        icon: '🏢',
        title: '기관 통합 모니터링',
        desc: '직원 초대, 당사자 매칭, 권한 분리로 기관 전체의 활동 내역과 통계·정산표까지 한눈에 파악하세요.',
    },
    {
        icon: '🔒',
        title: '데이터 완벽 격리',
        desc: '각 기관의 데이터는 철저히 분리되며, 담당 직원만 자신이 관리하는 계획과 일지를 작성할 수 있습니다.',
    },
    {
        icon: '📱',
        title: '모바일 최적화',
        desc: '현장에서 이동 중인 활동지원사도 직관적으로 일지를 입력할 수 있도록 모바일 중심으로 설계되었습니다.',
    },
];

interface Step {
    num: string;
    title: string;
    desc: string;
}

const STEPS: Step[] = [
    {
        num: '1',
        title: '기관 신청',
        desc: '고유번호증을 제출하면 관리자 확인 후 승인 처리됩니다.',
    },
    {
        num: '2',
        title: '등록 및 매칭',
        desc: '직원을 초대하고 당사자를 등록한 뒤 서로 매칭합니다.',
    },
    {
        num: '3',
        title: '활동 시작',
        desc: '계획을 수립하고 매일의 활동 내역을 일지로 남기세요.',
    },
];

interface SubFeature {
    icon: string;
    label: string;
}

const SUB_FEATURES: SubFeature[] = [
    { icon: '👥', label: '당사자 매칭' },
    { icon: '📅', label: '캘린더 스케줄링' },
    { icon: '📝', label: '모바일 일지 작성' },
    { icon: '🖨️', label: '월간 기록지 인쇄' },
    { icon: '📊', label: '엑셀 내보내기' },
    { icon: '🖋️', label: '기관 직인 출력' },
    { icon: '🗓️', label: '결석 관리' },
    { icon: '📴', label: '오프라인 캐시 지원' },
    { icon: '🌙', label: '다크 모드' },
    { icon: '🔠', label: '글꼴 크기 조절' },
    { icon: '🔒', label: '권한 및 데이터 격리' },
    { icon: '💾', label: '안전한 자동 백업' },
    { icon: '💬', label: '의견 보내기' },
];

interface PricingPhase {
    badge: string;
    period: string;
    price: string;
    note: string;
    points: string[];
    highlighted: boolean;
}

const PRICING_PHASES: PricingPhase[] = [
    {
        badge: '지금 이용 중',
        period: `${FREE_PERIOD_END_LABEL}까지`,
        price: '무료',
        note: '기능 제한 없음',
        points: [
            '모든 기능을 요금 없이 이용합니다.',
            '결제 수단을 등록하실 필요가 없습니다.',
            '무료 기간에 남긴 기록은 그대로 이어집니다.',
        ],
        highlighted: true,
    },
    {
        badge: '예정',
        period: `${BILLING_START_LABEL}부터`,
        price: `당사자 1인당 월 ${UNIT_PRICE_PER_BENEFICIARY.toLocaleString()}원`,
        note: `예) 1일 현원 20명 기관 → 월 ${(UNIT_PRICE_PER_BENEFICIARY * 20).toLocaleString()}원`,
        points: [
            '매월 1일 재적 인원만큼만 부과됩니다.',
            '월 중간 등록·종결은 일할 계산하지 않습니다.',
            `결제 기능은 ${BILLING_START_LABEL}에 열립니다.`,
            '시행 전에 공지사항으로 다시 안내해 드립니다.',
        ],
        highlighted: false,
    },
];

interface UpcomingService {
    icon: string;
    title: string;
    desc: string;
}

const UPCOMING_SERVICES: UpcomingService[] = [
    {
        icon: '🤝',
        title: '장애인 통합돌봄',
        desc: '통합돌봄 사업의 대상자 관리와 서비스 제공 기록에 맞춘 별도 서비스를 만들고 있습니다.',
    },
    {
        icon: '🎒',
        title: '장애 청소년 방과후교실',
        desc: '방과후 프로그램 운영과 출결·활동 기록에 맞춘 별도 서비스를 만들고 있습니다.',
    },
];

export default function LandingPage() {
    const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
    useForceLightMode();
    const navigate = useNavigate();

    return (
        <div className="min-h-screen flex flex-col bg-surface-950 text-surface-100 font-sans selection:bg-primary-500/30 selection:text-primary-200 overflow-x-hidden relative">
            <SEOHead
                title="장애인 주간활동 · 바우처 결제 관리 앱 - 사회복지기관 전용"
                description="장애인 주간활동서비스와 바우처 결제 대조에 최적화된 기록 관리 서비스. 활동 계획 수립부터 일지 기록, 결제 내역 검수까지 한 곳에서. 2027년 12월 31일까지 무료."
                path="/"
                isHome
            />
            {/* 배경 장식 - 네온 글로우 구체 */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
                <div className="absolute -top-40 -right-40 w-[500px] h-[500px] bg-primary-600/10 rounded-full blur-[128px] animate-pulse-soft" />
                <div className="absolute top-1/4 -left-20 w-[400px] h-[400px] bg-primary-500/10 rounded-full blur-[110px]" />
                <div className="absolute bottom-10 right-10 w-[600px] h-[600px] bg-primary-950/20 rounded-full blur-[140px]" />
                <div className="absolute top-1/2 left-1/3 w-[350px] h-[350px] bg-accent-600/5 rounded-full blur-[100px]" />
            </div>

            {/* ─── 상단 네비게이션 ─── */}
            <PublicNav variant="overlay" />

            {/* ─── 히어로 ─── */}
            <header className="relative z-10 flex-1 flex flex-col items-center justify-center text-center px-4 py-20 sm:py-32 max-w-4xl mx-auto">
                <div className="w-20 h-20 mx-auto mb-8 bg-white/5 backdrop-blur-xl rounded-2xl flex items-center justify-center border border-primary-500/25 shadow-[var(--app-brand-shadow)] hover:border-primary-500/40 hover:shadow-[var(--app-brand-shadow-hover)] transition-all duration-500 transform hover:scale-105 animate-scale-in" aria-hidden="true">
                    <svg className="w-10 h-10 text-primary-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" />
                    </svg>
                </div>

                <h1 className="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight mb-4 animate-fade-in bg-clip-text text-transparent bg-gradient-to-b from-white via-surface-100 to-primary-200">
                    장애인 주간활동 지원
                </h1>
                <p className="text-primary-300 text-lg sm:text-xl font-medium max-w-md mb-3 animate-fade-in">
                    사회복지기관 · 비영리단체 전용 시스템
                </p>
                <p className="text-surface-500 dark:text-surface-400 text-sm sm:text-base max-w-lg mb-10 leading-relaxed animate-fade-in">
                    <strong className="text-surface-200 font-semibold">장애인 주간활동서비스</strong>와{' '}
                    <strong className="text-surface-200 font-semibold">바우처 결제</strong> 상황에 맞춰 설계했습니다.<br className="hidden sm:inline" />
                    활동 계획 수립부터 일지 기록, 결제 내역 대조까지 하나로 해결합니다.
                </p>

                <div className="flex flex-col sm:flex-row gap-4 w-full max-w-xs sm:max-w-xl justify-center items-center animate-fade-in z-20">
                    <button
                        onClick={() => navigate('/apply')}
                        className="w-full sm:w-48 h-12 flex items-center justify-center bg-gradient-to-r from-primary-600 to-primary-700 text-white font-bold rounded-xl shadow-[var(--app-brand-shadow)] hover:shadow-[var(--app-brand-shadow-hover)] hover:from-primary-500 hover:to-primary-600 transition-all duration-300 transform hover:-translate-y-0.5"
                    >
                        서비스 도입 신청
                    </button>
                    <button
                        onClick={() => navigate('/login')}
                        className="w-full sm:w-48 h-12 flex items-center justify-center bg-white/5 text-white font-bold rounded-xl border border-white/10 hover:bg-white/10 hover:border-primary-500/30 backdrop-blur-md transition-all duration-300 transform hover:-translate-y-0.5"
                    >
                        직원 로그인
                    </button>
                </div>

                <div className="mt-6 flex flex-col items-center gap-3 animate-fade-in">
                    <p className="inline-flex items-center gap-1.5 px-4 py-2 bg-accent-600/10 text-accent-300 border border-accent-600/25 rounded-full text-xs font-semibold tracking-wide">
                        🎉 {FREE_PERIOD_END_LABEL}까지 전면 무료
                    </p>
                    <p className="text-surface-500 text-xs tracking-wider">광고 없음 · 클라우드 백업 · 설치 없이 바로 사용</p>
                    <button 
                        onClick={() => setIsFeedbackModalOpen(true)}
                        className="text-primary-400/90 hover:text-primary-300 text-sm font-medium underline underline-offset-4 transition-colors"
                    >
                        이용 문의하기
                    </button>
                </div>
            </header>

            {/* ─── 소개 영상 ─── */}
            <section className="relative z-10 bg-surface-950 px-4 pb-16 sm:pb-20" aria-labelledby="intro-video-heading">
                <div className="max-w-3xl mx-auto">
                    <h2 id="intro-video-heading" className="text-2xl sm:text-3xl font-extrabold text-center mb-3 tracking-tight text-white">
                        영상으로 먼저 보기
                    </h2>
                    <p className="text-surface-500 dark:text-surface-400 text-sm text-center mb-8">
                        계획 수립부터 일지 작성까지, 실제 화면이 어떻게 움직이는지 확인해 보세요.
                    </p>
                    <YouTubeEmbed videoId={INTRO_VIDEO_ID} title={INTRO_VIDEO_TITLE} thumbnailLoading="eager" />
                </div>
            </section>

            {/* ─── 3단계로 시작하세요 ─── */}
            <section className="relative z-10 bg-surface-900/40 border-y border-white/5 backdrop-blur-sm px-4 py-16 sm:py-20">
                <div className="max-w-4xl mx-auto">
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-center mb-12 tracking-tight text-white">3단계로 시작하세요</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-8">
                        {STEPS.map((s) => (
                            <div key={s.num} className="text-center group">
                                <div className="w-12 h-12 mx-auto mb-5 bg-gradient-to-br from-primary-500 to-primary-700 text-white rounded-full flex items-center justify-center text-xl font-black shadow-[var(--app-brand-shadow)] group-hover:scale-110 transition-transform duration-300">
                                    {s.num}
                                </div>
                                <h3 className="text-lg font-bold mb-2.5 text-surface-100">{s.title}</h3>
                                <p className="text-surface-500 dark:text-surface-400 text-sm leading-relaxed max-w-xs mx-auto">{s.desc}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* ─── 요금 안내 ─── */}
            <section className="relative z-10 bg-surface-950 text-surface-100 px-4 py-20 sm:py-28" aria-labelledby="pricing-heading">
                <div className="max-w-4xl mx-auto">
                    <h2 id="pricing-heading" className="text-2xl sm:text-3xl font-extrabold text-center mb-3 tracking-tight">요금 안내</h2>
                    <p className="text-surface-500 dark:text-surface-400 text-sm text-center mb-12">
                        {FREE_PERIOD_END_LABEL}까지는 요금 없이 이용하시고, {BILLING_START_LABEL}부터 유료로 전환됩니다.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        {PRICING_PHASES.map((p) => (
                            <div
                                key={p.period}
                                className={`rounded-2xl p-7 border transition-all duration-300 ${
                                    p.highlighted
                                        ? 'bg-accent-600/10 border-accent-600/30 shadow-[var(--app-brand-shadow)]'
                                        : 'bg-surface-900/40 border-surface-900'
                                }`}
                            >
                                <span
                                    className={`inline-block px-3 py-1 rounded-full text-xs font-bold mb-4 ${
                                        p.highlighted
                                            ? 'bg-accent-600/20 text-accent-300 border border-accent-600/30'
                                            : 'bg-primary-950/40 text-primary-300 border border-primary-500/20'
                                    }`}
                                >
                                    {p.badge}
                                </span>
                                <p className="text-surface-500 dark:text-surface-400 text-sm mb-1">{p.period}</p>
                                <p className="text-2xl font-extrabold text-surface-100 mb-1.5">{p.price}</p>
                                <p className="text-surface-500 text-xs mb-5">{p.note}</p>
                                <ul className="space-y-2.5 text-sm text-surface-500 dark:text-surface-400">
                                    {p.points.map((point) => (
                                        <li key={point} className="flex gap-2 leading-relaxed">
                                            <span className="text-primary-400 shrink-0" aria-hidden="true">·</span>
                                            <span>{point}</span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>
                    <p className="text-surface-500 text-xs text-center mt-8 leading-relaxed">
                        ※ 결제 기능은 {BILLING_START_LABEL}에 열립니다. 그 전까지는 결제가 진행되지 않습니다.
                    </p>
                </div>
            </section>

            {/* ─── 주요 기능 ─── */}
            <section className="relative z-10 bg-surface-900/40 border-y border-white/5 backdrop-blur-sm text-surface-100 px-4 py-20 sm:py-28">
                <div className="max-w-5xl mx-auto">
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-center mb-12 tracking-tight">주요 기능</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                        {FEATURES.map((f) => (
                            <div
                                key={f.title}
                                className="bg-surface-900/40 border border-surface-900 hover:border-primary-500/25 rounded-2xl p-7 text-center hover:shadow-[var(--app-brand-shadow)] hover:-translate-y-1 transition-all duration-300 group"
                            >
                                <div className="w-14 h-14 mx-auto mb-5 bg-primary-500/10 rounded-full flex items-center justify-center border border-primary-500/10 shadow-[var(--app-brand-shadow)] group-hover:bg-primary-500/20 group-hover:scale-105 transition-all duration-300">
                                    <span className="text-3xl" role="img" aria-label={f.title}>{f.icon}</span>
                                </div>
                                <h3 className="text-lg font-bold mb-3 text-surface-100">{f.title}</h3>
                                <p className="text-sm text-surface-500 dark:text-surface-400 leading-relaxed">{f.desc}</p>
                            </div>
                        ))}
                    </div>

                    {/* 부가 기능 칩 */}
                    <div className="flex flex-wrap justify-center gap-2.5 mt-14 max-w-3xl mx-auto">
                        {SUB_FEATURES.map((s) => (
                            <span
                                key={s.label}
                                className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary-950/30 text-primary-300 border border-primary-500/15 rounded-full text-xs font-semibold hover:bg-primary-900/40 hover:border-primary-500/25 transition-all duration-200 cursor-default"
                            >
                                <span role="img" aria-label={s.label}>{s.icon}</span> {s.label}
                            </span>
                        ))}
                    </div>
                </div>
            </section>

            {/* ─── 준비 중인 서비스 ─── */}
            <section className="relative z-10 bg-surface-950 text-surface-100 px-4 py-20 sm:py-24" aria-labelledby="upcoming-heading">
                <div className="max-w-4xl mx-auto">
                    <h2 id="upcoming-heading" className="text-2xl sm:text-3xl font-extrabold text-center mb-3 tracking-tight">준비 중인 서비스</h2>
                    <p className="text-surface-500 dark:text-surface-400 text-sm text-center mb-12">
                        아래 두 서비스는 현재 만드는 중이며, 준비되는 대로 안내해 드립니다.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                        {UPCOMING_SERVICES.map((s) => (
                            <div
                                key={s.title}
                                className="relative bg-surface-900/40 border border-dashed border-surface-800 rounded-2xl p-7"
                            >
                                <span className="absolute top-5 right-5 px-2.5 py-1 bg-surface-800 text-surface-400 rounded-full text-[11px] font-bold">
                                    준비 중
                                </span>
                                <div className="w-14 h-14 mb-5 bg-surface-900 rounded-full flex items-center justify-center border border-surface-800">
                                    <span className="text-3xl opacity-60" role="img" aria-label={s.title}>{s.icon}</span>
                                </div>
                                <h3 className="text-lg font-bold mb-3 text-surface-300">{s.title}</h3>
                                <p className="text-sm text-surface-500 leading-relaxed">{s.desc}</p>
                            </div>
                        ))}
                    </div>
                </div>
            </section>

            {/* ─── CTA ─── */}
            <section className="relative z-10 bg-gradient-to-r from-primary-950/40 via-surface-900 to-primary-950/40 border-t border-white/5 text-white px-4 py-16 sm:py-20 text-center">
                <div className="max-w-2xl mx-auto">
                    <h2 className="text-2xl sm:text-3xl font-extrabold mb-3 tracking-tight">지금 바로 시작하세요</h2>
                    <p className="text-surface-500 dark:text-surface-400 text-sm sm:text-base mb-8">
                        신청부터 승인까지 보통 1~2 영업일이면 완료됩니다.<br className="hidden sm:inline" />
                        {FREE_PERIOD_END_LABEL}까지는 요금 없이 이용하실 수 있습니다.
                    </p>
                    <button
                        onClick={() => navigate('/apply')}
                        className="h-12 px-8 inline-flex items-center justify-center bg-gradient-to-r from-primary-600 to-primary-700 text-white font-bold rounded-xl shadow-[var(--app-brand-shadow)] hover:shadow-[var(--app-brand-shadow-hover)] hover:from-primary-500 hover:to-primary-600 transition-all duration-300 transform hover:-translate-y-0.5"
                    >
                        기관 사용 신청하기
                    </button>
                </div>
            </section>

            {/* ─── 푸터 ─── */}
            <footer className="relative z-10 bg-surface-950 border-t border-surface-900 text-surface-500 text-center text-xs px-4 py-8 space-y-3" role="contentinfo">
                <nav className="space-x-3" aria-label="법적 고지">
                    <a href="/terms" className="hover:text-surface-300 underline underline-offset-4 transition-colors">이용약관</a>
                    <span className="text-surface-800" aria-hidden="true">|</span>
                    <a href="/privacy" className="hover:text-surface-300 underline underline-offset-4 transition-colors">개인정보 처리방침</a>
                </nav>
                <p>© 2026 장애인 주간활동 지원 시스템. All rights reserved.</p>
            </footer>
            {/* 피드백(문의하기) 모달 */}
            <PublicFeedbackModal 
                isOpen={isFeedbackModalOpen} 
                onClose={() => setIsFeedbackModalOpen(false)} 
            />

        </div>
    );
}


