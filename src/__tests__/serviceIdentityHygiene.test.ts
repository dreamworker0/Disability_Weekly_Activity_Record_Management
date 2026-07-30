import { readFileSync, readdirSync, statSync } from 'node:fs';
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

function findForbiddenMatches(directory: string): string[] {
  const matches: string[] = [];

  for (const entry of readdirSync(directory)) {
    const filePath = path.join(directory, entry);
    const relativePath = path.normalize(filePath);
    const stats = statSync(filePath);

    if (stats.isDirectory()) {
      matches.push(...findForbiddenMatches(filePath));
      continue;
    }

    if (relativePath === thisTestPath) continue;

    const source = readFileSync(filePath, 'utf8');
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
  });

  it('publishes the weekly activity service identity assets', async () => {
    expect(readFileSync('public/robots.txt', 'utf8')).toContain(
      `Sitemap: ${expectedBaseUrl}/sitemap.xml`,
    );
    expect(readFileSync('public/sitemap.xml', 'utf8')).not.toContain('vehicle-drive-log');
    expect(await sharp('public/icons/screenshot-mobile.webp').metadata())
      .toMatchObject({ width: 390, height: 844, format: 'webp' });
    expect(await sharp('public/icons/screenshot-desktop.webp').metadata())
      .toMatchObject({ width: 1280, height: 800, format: 'webp' });
    expect(readFileSync('public/firebase-messaging-sw.template.js', 'utf8'))
      .toContain(`title || '${expectedTitle}'`);
    expect(readFileSync('public/firebase-messaging-sw.template.js', 'utf8'))
      .toContain(`tag: '${expectedPushTag}'`);
  });
});
