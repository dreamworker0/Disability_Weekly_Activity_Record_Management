/**
 * YouTubeEmbed — 클릭하기 전에는 썸네일만 보여주는 경량 YouTube 임베드(파사드)
 *
 * 랜딩은 비로그인 경량 엔트리(`src/lightEntry.tsx`) 소속이라 첫 로드를 무겁게 만들면 안 된다.
 * 처음에는 이미지 한 장만 받고, 사용자가 재생을 누른 순간에만 iframe(YouTube 플레이어)을 붙인다.
 *
 * 도메인은 `youtube-nocookie.com` — 재생 전 추적 쿠키를 남기지 않는다.
 * ⚠️ `firebase.json`의 CSP `frame-src`에 이 도메인이 있어야 배포본에서 재생된다.
 */
import { useState } from 'react';

interface YouTubeEmbedProps {
    /** YouTube 영상 ID (예: https://youtu.be/<videoId>) */
    videoId: string;
    /** 영상 제목 — 재생 버튼과 iframe의 접근성 이름으로 쓰인다 */
    title: string;
    /** 썸네일 로딩 우선순위. 첫 화면 상단이면 'eager' */
    thumbnailLoading?: 'lazy' | 'eager';
}

/** 화질 높은 순 — 없는 화질은 onError로 다음 후보로 내려간다 */
const THUMBNAIL_QUALITIES = ['maxresdefault', 'hqdefault', 'mqdefault'] as const;

export default function YouTubeEmbed({ videoId, title, thumbnailLoading = 'lazy' }: YouTubeEmbedProps) {
    const [isPlaying, setIsPlaying] = useState(false);
    const [qualityIndex, setQualityIndex] = useState(0);
    // 모든 화질이 실패 = 썸네일 서버에 닿지 못하는 환경(사내망 차단 등). 깨진 이미지 아이콘 대신 배경으로 대체한다.
    const [thumbnailFailed, setThumbnailFailed] = useState(false);

    const thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/${THUMBNAIL_QUALITIES[qualityIndex]}.jpg`;
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;

    return (
        <div className="w-full">
            <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-surface-900 border border-white/10 shadow-[var(--app-brand-shadow)]">
                {isPlaying ? (
                    <iframe
                        className="absolute inset-0 w-full h-full"
                        src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
                        title={title}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        referrerPolicy="strict-origin-when-cross-origin"
                        allowFullScreen
                    />
                ) : (
                    <button
                        type="button"
                        onClick={() => setIsPlaying(true)}
                        aria-label={`${title} 재생`}
                        className="group absolute inset-0 w-full h-full flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface-950"
                    >
                        {thumbnailFailed ? (
                            <span className="absolute inset-0 bg-gradient-to-br from-primary-950 via-surface-900 to-surface-950" aria-hidden="true" />
                        ) : (
                            <img
                                src={thumbnailUrl}
                                alt=""
                                aria-hidden="true"
                                loading={thumbnailLoading}
                                decoding="async"
                                onError={() => {
                                    if (qualityIndex < THUMBNAIL_QUALITIES.length - 1) {
                                        setQualityIndex((i) => i + 1);
                                    } else {
                                        setThumbnailFailed(true);
                                    }
                                }}
                                className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                            />
                        )}
                        <span className="absolute inset-0 bg-gradient-to-t from-surface-950/70 via-surface-950/10 to-transparent" aria-hidden="true" />
                        <span
                            className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-primary-600/90 group-hover:bg-primary-500 flex items-center justify-center shadow-[var(--app-brand-shadow)] transition-all duration-300 group-hover:scale-110"
                            aria-hidden="true"
                        >
                            <svg className="w-7 h-7 sm:w-9 sm:h-9 text-white ml-1" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                <path d="M8 5.14v13.72a1 1 0 0 0 1.54.84l10.79-6.86a1 1 0 0 0 0-1.68L9.54 4.3A1 1 0 0 0 8 5.14Z" />
                            </svg>
                        </span>
                    </button>
                )}
            </div>
            {/* 영상 재생이 막힌 환경(사내망 차단 등)을 위한 대체 경로 — 플레이어 컨트롤과 겹치지 않도록 박스 밖에 둔다 */}
            <p className="mt-3 text-right">
                <a
                    href={watchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-surface-500 dark:text-surface-400 hover:text-primary-300 text-xs font-semibold underline underline-offset-4 transition-colors"
                >
                    YouTube에서 보기
                    <span aria-hidden="true">↗</span>
                </a>
            </p>
        </div>
    );
}
