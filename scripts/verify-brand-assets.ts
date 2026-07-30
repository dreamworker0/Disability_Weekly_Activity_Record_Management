import { access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const expected = [
  ['public/icons/icon-180.png', 180, 180],
  ['public/icons/icon-192.png', 192, 192],
  ['public/icons/icon-512.png', 512, 512],
  ['public/icons/icon-1024.png', 1024, 1024],
  ['public/icons/icon-maskable-512.png', 512, 512],
  ['public/og-image.png', 1200, 630],
] as const;

for (const [relativePath, width, height] of expected) {
  const absolutePath = join(root, relativePath);
  await access(absolutePath);
  const metadata = await sharp(absolutePath).metadata();
  if (metadata.width !== width || metadata.height !== height) {
    throw new Error(`${relativePath}: expected ${width}x${height}, got ${metadata.width}x${metadata.height}`);
  }
}
