import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const expectedBaseUrl = 'https://disability-record-app.web.app';
const expectedTitle = '장애인 주간활동';
const expectedPushTag = 'disability-weekly-activity';
const forbiddenRuntimeTerms = [
  'vehicle-drive-log',
  '차량운행일지',
  '차량 운행일지',
  'drive_log_reminder',
  'reservation_cancelled_maintenance',
  '차량',
  '운행',
  '주행',
  'vehicle',
  'driver',
  'reservation',
  'hipass',
  'fuel',
  'distance',
  ' km',
];
const checkedPaths = [
  'public',
  'src',
  'scripts',
  'functions/src',
  'functions/scripts',
  'e2e',
];
const thisTestPath = path.normalize('src/__tests__/serviceIdentityHygiene.test.ts');
/**
 * 레거시 데이터 정규화 지점 — Firestore 에 이미 저장된 옛 알림 타입 문자열을 글자 그대로
 * 적어야 하는 파일. 금지어 스캔에서 제외한다(제외하지 않으면 문자열을 쪼개 우회하는
 * 코드가 되어 테스트가 오히려 코드를 나쁘게 만든다). 새 기능이 차량 용어를 쓰는 것과는 다르다.
 */
const legacyDataNormalizationPaths = new Set([
  path.normalize('src/hooks/serviceDashboard/loadNotificationStats.ts'),
]);
const ignoredDirectoryNames = new Set([
  '__tests__',
  '.artifacts',
  'print-css-repro',
]);
/**
 * gitignore 된 생성물 폴더 — 저장소에 올라가지 않는 녹화 영상·스틸 이미지라 CI 에는 없다.
 * 로컬에선 이미지 바이트를 텍스트로 읽다가 ' km' 같은 우연한 바이트열이 걸려 오탐이 난다.
 * 이름이 흔한 'output' 이라 이름이 아니라 **경로**로 콕 집어 뺀다.
 */
const ignoredDirectoryPaths = new Set([
  path.normalize('e2e/video/output'),
]);
const legacyScreenshotHashes = new Set([
  'ef200b7f91a280a84e2d228c17ade9ac1adae342dbb190719f7e1214d83bdcf6',
  'a5cacc084f8a2d439f44cbda84e0cc0eaf71bd2951e40ffd6eb0452f05b61ad9',
]);

function findForbiddenMatches(directory: string): string[] {
  const matches: string[] = [];

  if (!existsSync(directory)) return matches;

  for (const entry of readdirSync(directory)) {
    const filePath = path.join(directory, entry);
    const relativePath = path.normalize(filePath);
    const stats = statSync(filePath);

    if (stats.isDirectory()) {
      if (ignoredDirectoryNames.has(entry) || ignoredDirectoryPaths.has(relativePath)) continue;
      matches.push(...findForbiddenMatches(filePath));
      continue;
    }

    if (relativePath === thisTestPath) continue;
    if (legacyDataNormalizationPaths.has(relativePath)) continue;

    const source = readFileSync(filePath, 'utf8').toLowerCase();
    const matchedTerms = forbiddenRuntimeTerms.filter((term) => source.includes(term));
    if (matchedTerms.length > 0) {
      matches.push(`${relativePath}: ${matchedTerms.join(', ')}`);
    }
  }

  return matches;
}

describe('service identity hygiene', () => {
  it('contains no former vehicle-domain terminology in runtime or public files', () => {
    const matches = checkedPaths.flatMap(findForbiddenMatches);

    expect(matches, `차량 도메인 잔재:\n${matches.join('\n')}`).toEqual([]);
  }, 30_000);

  it('publishes the weekly activity service identity assets', async () => {
    expect(readFileSync('public/robots.txt', 'utf8')).toContain(
      `Sitemap: ${expectedBaseUrl}/sitemap.xml`,
    );
    expect(readFileSync('public/sitemap.xml', 'utf8')).not.toContain('vehicle-drive-log');
    expect(await sharp('public/icons/screenshot-mobile.webp').metadata())
      .toMatchObject({ width: 390, height: 844, format: 'webp' });
    expect(await sharp('public/icons/screenshot-desktop.webp').metadata())
      .toMatchObject({ width: 1280, height: 800, format: 'webp' });
    for (const screenshotPath of [
      'public/icons/screenshot-mobile.webp',
      'public/icons/screenshot-desktop.webp',
    ]) {
      const hash = createHash('sha256').update(readFileSync(screenshotPath)).digest('hex');
      expect(legacyScreenshotHashes).not.toContain(hash);
    }
    expect(readFileSync('public/firebase-messaging-sw.template.js', 'utf8'))
      .toContain(`title || '${expectedTitle}'`);
    expect(readFileSync('public/firebase-messaging-sw.template.js', 'utf8'))
      .toContain(`tag: '${expectedPushTag}'`);
  });
});
