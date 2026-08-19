import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import YouTubeEmbed from '../../components/common/YouTubeEmbed';

const VIDEO_ID = 'n-eqg91jfec';
const TITLE = '소개 영상';

describe('YouTubeEmbed', () => {
    it('재생 전에는 iframe 없이 썸네일과 재생 버튼만 렌더링한다', () => {
        const { container } = render(<YouTubeEmbed videoId={VIDEO_ID} title={TITLE} />);

        expect(container.querySelector('iframe')).toBeNull();
        expect(screen.getByRole('button', { name: `${TITLE} 재생` })).toBeInTheDocument();
        expect(container.querySelector('img')).toHaveAttribute(
            'src',
            `https://i.ytimg.com/vi/${VIDEO_ID}/maxresdefault.jpg`,
        );
    });

    it('재생 버튼을 누르면 youtube-nocookie iframe으로 교체된다', () => {
        const { container } = render(<YouTubeEmbed videoId={VIDEO_ID} title={TITLE} />);

        fireEvent.click(screen.getByRole('button', { name: `${TITLE} 재생` }));

        const iframe = container.querySelector('iframe');
        expect(iframe).not.toBeNull();
        expect(iframe).toHaveAttribute('title', TITLE);
        expect(iframe?.getAttribute('src')).toContain(
            `https://www.youtube-nocookie.com/embed/${VIDEO_ID}`,
        );
        expect(iframe?.getAttribute('src')).toContain('autoplay=1');
    });

    it('고화질 썸네일이 없으면 다음 화질로 대체한다', () => {
        const { container } = render(<YouTubeEmbed videoId={VIDEO_ID} title={TITLE} />);
        const img = container.querySelector('img')!;

        fireEvent.error(img);
        expect(img).toHaveAttribute('src', `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`);

        fireEvent.error(img);
        expect(img).toHaveAttribute('src', `https://i.ytimg.com/vi/${VIDEO_ID}/mqdefault.jpg`);

        // 마지막 후보까지 실패하면 깨진 이미지 대신 배경으로 대체한다
        fireEvent.error(img);
        expect(container.querySelector('img')).toBeNull();
        expect(screen.getByRole('button', { name: `${TITLE} 재생` })).toBeInTheDocument();
    });

    it('영상 재생이 막힌 환경을 위해 YouTube 원본 링크를 제공한다', () => {
        render(<YouTubeEmbed videoId={VIDEO_ID} title={TITLE} />);

        const link = screen.getByRole('link', { name: 'YouTube에서 보기' });
        expect(link).toHaveAttribute('href', `https://www.youtube.com/watch?v=${VIDEO_ID}`);
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });
});
