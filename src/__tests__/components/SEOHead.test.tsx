import { render, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import SEOHead from '../../components/common/SEOHead';

test('uses the weekly Open Graph image and large-card metadata', async () => {
  render(
    <HelmetProvider>
      <SEOHead title="장애인 주간활동" description="주간활동 기록" path="/" isHome />
    </HelmetProvider>,
  );

  await waitFor(() => {
    expect(document.querySelector('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://disability-record-app.web.app/og-image.png',
    );
  });
  expect(document.querySelector('meta[property="og:image:width"]')).toHaveAttribute('content', '1200');
  expect(document.querySelector('meta[property="og:image:height"]')).toHaveAttribute('content', '630');
  expect(document.querySelector('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  expect(document.querySelector('meta[name="twitter:image"]')).toHaveAttribute(
    'content',
    'https://disability-record-app.web.app/og-image.png',
  );
});
