/**
 * generate-brand-assets — 소스 SVG에서 PWA 아이콘·OG 이미지를 생성한다 (prebuild에서 실행).
 *
 * **멱등성이 핵심이다.** sharp 래스터화는 실행 환경(폰트, libvips 버전)에 따라 출력 바이트가
 * 달라진다. 과거에는 매 빌드 무조건 재생성해서, git이 추적하는 public/og-image.png가
 * 빌드(특히 pre-push의 build)마다 더러워졌다 — 커밋하면 특정 환경에서 렌더된 이미지가
 * 저장소에 박히고, 커밋 안 하면 매번 원복해야 하는 노이즈였다(.agent/rules/cloud-session.md D21).
 *
 * 그래서 소스 SVG의 해시를 scripts/brand-assets.manifest.json에 기록해 두고,
 * **소스가 실제로 바뀌었거나 산출물이 없을 때만** 재생성한다. SVG를 수정하면 다음 빌드가
 * PNG와 매니페스트를 함께 다시 쓰므로, 그 둘을 같은 커밋으로 올리면 된다.
 * 렌더링 레시피(크기·포맷)를 바꿀 때는 RECIPE_VERSION을 올려 강제 재생성한다.
 */
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = join(root, 'public', 'icons');
const manifestPath = join(root, 'scripts', 'brand-assets.manifest.json');

const RECIPE_VERSION = 1;

const SOURCES = [
  'public/icons/icon-512.svg',
  'public/icons/icon-maskable.svg',
  'public/og-image.svg',
] as const;

const OUTPUTS = [
  'public/icons/icon-180.png',
  'public/icons/icon-192.png',
  'public/icons/icon-512.png',
  'public/icons/icon-1024.png',
  'public/icons/icon-maskable-512.png',
  'public/og-image.png',
] as const;

const sourceBuffers = new Map<string, Buffer>();
for (const rel of SOURCES) {
  sourceBuffers.set(rel, await readFile(join(root, rel)));
}

const currentManifest = {
  recipeVersion: RECIPE_VERSION,
  sources: Object.fromEntries(
    SOURCES.map((rel) => [rel, createHash('sha256').update(sourceBuffers.get(rel)!).digest('hex')]),
  ),
};

async function isUpToDate(): Promise<boolean> {
  let saved: unknown;
  try {
    saved = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    return false; // 매니페스트가 없거나 깨짐 → 재생성
  }
  if (JSON.stringify(saved) !== JSON.stringify(currentManifest)) return false;
  try {
    await Promise.all(OUTPUTS.map((rel) => access(join(root, rel))));
  } catch {
    return false; // 산출물이 하나라도 없음 → 재생성
  }
  return true;
}

if (await isUpToDate()) {
  console.log('[brand-assets] 소스 SVG 변경 없음 — 재생성 생략 (매니페스트 일치)');
} else {
  const iconSvg = sourceBuffers.get('public/icons/icon-512.svg')!;
  const maskableSvg = sourceBuffers.get('public/icons/icon-maskable.svg')!;
  const ogSvg = sourceBuffers.get('public/og-image.svg')!;

  for (const size of [180, 192, 512, 1024] as const) {
    await sharp(iconSvg).resize(size, size).png().toFile(join(iconsDir, `icon-${size}.png`));
  }
  await sharp(maskableSvg).resize(512, 512).png().toFile(join(iconsDir, 'icon-maskable-512.png'));
  await sharp(ogSvg).resize(1200, 630).png().toFile(join(root, 'public', 'og-image.png'));

  await writeFile(manifestPath, JSON.stringify(currentManifest, null, 2) + '\n');
  console.log('[brand-assets] 소스 SVG 변경(또는 산출물 누락) 감지 — PNG 재생성 및 매니페스트 갱신 완료.');
  console.log('[brand-assets] 재생성된 PNG와 scripts/brand-assets.manifest.json을 같은 커밋으로 올리세요.');
}
