# Three-App Brand Assets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 세 장애인 서비스 앱에 서로 구분되면서 한 제품군으로 보이는 파비콘·PWA 아이콘·1200×630 Open Graph 이미지를 만들고, 모든 정적·동적 메타 태그가 올바른 이미지를 참조하게 한다.

**Architecture:** 각 저장소는 자체 SVG 원본과 Sharp 기반 생성 스크립트를 보유한다. 아이콘과 OG 이미지는 코드 기반 SVG에서 결정적으로 생성하며, 별도 검증 스크립트와 React 메타 태그 테스트로 크기·참조 경로를 확인한다.

**Tech Stack:** SVG, Sharp, TypeScript/tsx, Vite, React 19, react-helmet-async, Vitest

## Global Constraints

- 서비스명은 `장애인 주간활동`, `장애인 통합돌봄`, `장애 청소년 방과후 교실`을 사용한다.
- 세 아이콘은 동일한 둥근 사각형 타일, 중앙 정렬, 굵은 기하 도형, 3색 대비를 사용한다.
- 주간활동은 파랑+달력/체크, 통합돌봄은 보라+분절 고리, 방과후 교실은 주황+책/빛을 사용한다.
- 아이콘에는 글자, 이모지, 특정 장애 유형 하나를 대표하는 픽토그램을 사용하지 않는다.
- OG PNG는 정확히 1200×630이며 한글은 Pretendard로 조판한다.
- 새 라이브러리를 추가하지 않고 기존 `sharp`를 사용한다.
- Android/iOS 네이티브 런처 아이콘은 변경하지 않는다.
- 기존 사용자 변경은 각 저장소에서 그대로 보존하고 브랜드 관련 파일만 스테이징한다.

## File Map

세 저장소에 같은 책임 구조를 사용한다.

- `public/icons/icon-512.svg`: 일반 아이콘의 단일 벡터 원본
- `public/icons/icon-maskable.svg`: 마스커블 안전 영역을 확보한 벡터 원본
- `public/icons/icon-{180,192,512,1024}.png`: 생성된 일반 아이콘
- `public/icons/icon-maskable-512.png`: 생성된 마스커블 아이콘
- `public/og-image.svg`: 편집 가능한 OG 원본
- `public/og-image.png`: 크롤러가 사용하는 1200×630 결과물
- `scripts/generate-brand-assets.ts`: 모든 PNG 생성
- `scripts/verify-brand-assets.ts`: 이미지 크기와 메타 참조 검증
- `src/__tests__/components/SEOHead.test.tsx`: 페이지별 동적 OG/Twitter 메타 검증

---

### Task 1: 장애인 주간활동 브랜드 자산

**Repository:** `D:\apps\Disability_Weekly_Activity_Record_Management`

**Files:**
- Replace: `public/icons/icon-512.svg`
- Create: `public/icons/icon-maskable.svg`
- Create: `public/og-image.svg`
- Replace: `scripts/generate-icons.ts` → `scripts/generate-brand-assets.ts`
- Create: `scripts/verify-brand-assets.ts`
- Modify: `package.json`
- Generate: `public/icons/icon-180.png`
- Generate: `public/icons/icon-192.png`
- Generate: `public/icons/icon-512.png`
- Generate: `public/icons/icon-1024.png`
- Generate: `public/icons/icon-maskable-512.png`
- Generate: `public/og-image.png`

**Interfaces:**
- Consumes: `sharp`, repository root resolved from `import.meta.url`
- Produces: `npm run generate:brand-assets`, `npm run verify:brand-assets`

- [ ] **Step 1: Add the failing asset verifier**

Create `scripts/verify-brand-assets.ts` with exact dimension checks:

```ts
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
```

- [ ] **Step 2: Run the verifier and confirm the current assets fail**

Run: `npx tsx scripts/verify-brand-assets.ts`

Expected: FAIL because the current OG image is 1024×1024 and `icon-1024.png` or `icon-maskable-512.png` is missing.

- [ ] **Step 3: Create the approved weekly SVG sources**

Use these visual constants in both SVGs and the OG composition:

```ts
const weeklyPalette = {
  background: '#146BC2',
  backgroundDark: '#083D77',
  primaryLight: '#EAF6FF',
  accent: '#78D7FF',
  highlight: '#B7E36B',
};
```

`icon-512.svg` must contain a `512×512` rounded tile (`rx="100"`), a white calendar body, a sky-blue segmented week row, and a lime check mark. `icon-maskable.svg` must place the same mark inside the central 70% safe area.

`og-image.svg` must use `viewBox="0 0 1200 630"`, title `장애인 주간활동`, subtitle `계획부터 기록까지, 주간활동 업무를 한곳에서`, left-aligned copy, and a large calendar/check motif on the right.

- [ ] **Step 4: Implement deterministic generation**

Replace `scripts/generate-icons.ts` with `scripts/generate-brand-assets.ts`:

```ts
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = join(root, 'public', 'icons');
const iconSvg = await readFile(join(iconsDir, 'icon-512.svg'));
const maskableSvg = await readFile(join(iconsDir, 'icon-maskable.svg'));
const ogSvg = await readFile(join(root, 'public', 'og-image.svg'));

for (const size of [180, 192, 512, 1024] as const) {
  await sharp(iconSvg).resize(size, size).png().toFile(join(iconsDir, `icon-${size}.png`));
}
await sharp(maskableSvg).resize(512, 512).png().toFile(join(iconsDir, 'icon-maskable-512.png'));
await sharp(ogSvg).resize(1200, 630).png().toFile(join(root, 'public', 'og-image.png'));
```

Add package scripts:

```json
"generate:brand-assets": "tsx scripts/generate-brand-assets.ts",
"verify:brand-assets": "tsx scripts/verify-brand-assets.ts"
```

Change `prebuild` to:

```json
"prebuild": "npm run generate:brand-assets && tsx scripts/generate-sw-config.ts"
```

- [ ] **Step 5: Generate and verify**

Run:

```powershell
npm run generate:brand-assets
npm run verify:brand-assets
```

Expected: PASS.

- [ ] **Step 6: Commit only weekly asset files**

```powershell
git add public/icons/icon-512.svg public/icons/icon-maskable.svg public/icons/icon-180.png public/icons/icon-192.png public/icons/icon-512.png public/icons/icon-1024.png public/icons/icon-maskable-512.png public/og-image.svg public/og-image.png scripts/generate-brand-assets.ts scripts/verify-brand-assets.ts package.json
git commit -m "feat(brand): add weekly activity identity assets"
```

### Task 2: 장애인 주간활동 Open Graph 적용

**Repository:** `D:\apps\Disability_Weekly_Activity_Record_Management`

**Files:**
- Modify: `index.html`
- Modify: `public/manifest.json`
- Modify: `src/components/common/SEOHead.tsx`
- Create: `src/__tests__/components/SEOHead.test.tsx`

**Interfaces:**
- Consumes: `/icons/icon-512.svg`, `/icons/icon-maskable-512.png`, `/og-image.png`
- Produces: static and dynamic OG/Twitter metadata

- [ ] **Step 1: Write the failing SEOHead test**

```tsx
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
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run src/__tests__/components/SEOHead.test.tsx`

Expected: FAIL because `SEOHead` still uses `/icons/icon-512.png` and omits image dimensions/Twitter metadata.

- [ ] **Step 3: Apply static and dynamic metadata**

In `index.html`, replace the data-URI favicon with `/icons/icon-512.svg`. Set OG and Twitter image URLs to `https://disability-record-app.web.app/og-image.png` and add width, height, type, and alt tags.

In `manifest.json`, point the maskable entry to `/icons/icon-maskable-512.png`.

In `SEOHead.tsx`, use:

```ts
const BASE_URL = 'https://disability-record-app.web.app';
const DEFAULT_OG_IMAGE = `${BASE_URL}/og-image.png`;
const DEFAULT_OG_ALT = '장애인 주간활동 기록관리 서비스';
```

Render `og:image:width`, `og:image:height`, `og:image:type`, `og:image:alt`, `twitter:card`, `twitter:image`, and `twitter:image:alt`.

- [ ] **Step 4: Run focused and asset verification**

Run:

```powershell
npx vitest run src/__tests__/components/SEOHead.test.tsx
npm run verify:brand-assets
```

Expected: PASS.

- [ ] **Step 5: Commit weekly metadata**

```powershell
git add index.html public/manifest.json src/components/common/SEOHead.tsx src/__tests__/components/SEOHead.test.tsx
git commit -m "feat(seo): apply weekly activity Open Graph metadata"
```

### Task 3: 장애인 통합돌봄 브랜드 자산과 Open Graph

**Repository:** `D:\apps\Disability_Integrated_Care_Program_Management`

**Files:**
- Replace: `public/icons/icon-512.svg`
- Replace: `public/icons/icon-maskable.svg`
- Create: `public/og-image.svg`
- Replace: `scripts/generate-icons.ts` → `scripts/generate-brand-assets.ts`
- Create: `scripts/verify-brand-assets.ts`
- Modify: `package.json`
- Modify: `index.html`
- Modify: `public/manifest.json`
- Modify: `src/components/common/SEOHead.tsx`
- Create: `src/__tests__/components/SEOHead.test.tsx`
- Generate: `public/icons/icon-180.png`
- Generate: `public/icons/icon-192.png`
- Generate: `public/icons/icon-512.png`
- Generate: `public/icons/icon-1024.png`
- Generate: `public/icons/icon-maskable-512.png`
- Generate: `public/og-image.png`

**Interfaces:**
- Consumes: `SERVICE_BASE_URL` from `src/lib/serviceUrl.ts`
- Produces: purple integrated-ring icons and `https://disability-integrated-care.web.app/og-image.png`

- [ ] **Step 1: Add failing image and metadata checks**

Create `scripts/verify-brand-assets.ts`:

```ts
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
```

Create `src/__tests__/components/SEOHead.test.tsx`:

```tsx
import { render, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import SEOHead from '../../components/common/SEOHead';

test('uses the integrated-care Open Graph image and large-card metadata', async () => {
  render(
    <HelmetProvider>
      <SEOHead title="장애인 통합돌봄" description="통합돌봄 기록" path="/" isHome />
    </HelmetProvider>,
  );

  await waitFor(() => {
    expect(document.querySelector('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://disability-integrated-care.web.app/og-image.png',
    );
  });
  expect(document.querySelector('meta[property="og:image:width"]')).toHaveAttribute('content', '1200');
  expect(document.querySelector('meta[property="og:image:height"]')).toHaveAttribute('content', '630');
  expect(document.querySelector('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  expect(document.querySelector('meta[name="twitter:image"]')).toHaveAttribute(
    'content',
    'https://disability-integrated-care.web.app/og-image.png',
  );
});
```

- [ ] **Step 2: Run both checks and confirm failure**

Run:

```powershell
npx tsx scripts/verify-brand-assets.ts
npx vitest run src/__tests__/components/SEOHead.test.tsx
```

Expected: FAIL because the current image is square, the index points at `vehicle-drive-log.web.app`, and `SEOHead` uses the app icon.

- [ ] **Step 3: Create the approved B. 통합 고리 sources**

Use the selected visual constants:

```ts
const integratedPalette = {
  background: '#4936C8',
  backgroundDark: '#22145F',
  primaryLight: '#F4F1FF',
  accent: '#7BDDC1',
  highlight: '#F5C95B',
};
```

The icon must use six ring segments around a gold center. The OG must use title `장애인 통합돌봄`, subtitle `흩어진 계획과 기록을 하나의 흐름으로`, and an enlarged segmented ring on the right.

- [ ] **Step 4: Add generation and metadata**

Create `scripts/generate-brand-assets.ts`:

```ts
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = join(root, 'public', 'icons');
const iconSvg = await readFile(join(iconsDir, 'icon-512.svg'));
const maskableSvg = await readFile(join(iconsDir, 'icon-maskable.svg'));
const ogSvg = await readFile(join(root, 'public', 'og-image.svg'));

for (const size of [180, 192, 512, 1024] as const) {
  await sharp(iconSvg).resize(size, size).png().toFile(join(iconsDir, `icon-${size}.png`));
}
await sharp(maskableSvg).resize(512, 512).png().toFile(join(iconsDir, 'icon-maskable-512.png'));
await sharp(ogSvg).resize(1200, 630).png().toFile(join(root, 'public', 'og-image.png'));
```

In `package.json`, add `generate:brand-assets` and `verify:brand-assets`, and set:

```json
"prebuild": "npm run generate:brand-assets && tsx scripts/generate-sw-config.ts"
```

In `index.html`, use `/icons/icon-512.svg` as favicon and set both image URLs to `https://disability-integrated-care.web.app/og-image.png`. Add `og:image:width=1200`, `og:image:height=630`, `og:image:type=image/png`, `og:image:alt`, and `twitter:image:alt`.

In `manifest.json`, keep `/icons/icon-maskable-512.png` as the maskable source.

In `SEOHead.tsx`, set:

```ts
const DEFAULT_OG_IMAGE = `${BASE_URL}/og-image.png`;
const DEFAULT_OG_ALT = '장애인 통합돌봄 기록관리 서비스';
```

Render `og:image:width`, `og:image:height`, `og:image:type`, `og:image:alt`, `twitter:card`, `twitter:image`, and `twitter:image:alt`.

- [ ] **Step 5: Generate, test, and verify**

Run:

```powershell
npm run generate:brand-assets
npx vitest run src/__tests__/components/SEOHead.test.tsx
npm run verify:brand-assets
```

Expected: PASS.

- [ ] **Step 6: Commit only integrated-care brand files**

```powershell
git add public/icons/icon-512.svg public/icons/icon-maskable.svg public/icons/icon-180.png public/icons/icon-192.png public/icons/icon-512.png public/icons/icon-1024.png public/icons/icon-maskable-512.png public/og-image.svg public/og-image.png scripts/generate-brand-assets.ts scripts/verify-brand-assets.ts package.json index.html public/manifest.json src/components/common/SEOHead.tsx src/__tests__/components/SEOHead.test.tsx
git commit -m "feat(brand): apply integrated care identity"
```

### Task 4: 장애 청소년 방과후 교실 브랜드 자산과 Open Graph

**Repository:** `D:\apps\Disability_After_School_Program_Management`

**Files:**
- Replace: `public/icons/icon-512.svg`
- Create: `public/icons/icon-maskable.svg`
- Create: `public/og-image.svg`
- Replace: `scripts/generate-icons.ts` → `scripts/generate-brand-assets.ts`
- Create: `scripts/verify-brand-assets.ts`
- Modify: `package.json`
- Modify: `index.html`
- Modify: `public/manifest.json`
- Modify: `src/components/common/SEOHead.tsx`
- Create: `src/__tests__/components/SEOHead.test.tsx`
- Generate: `public/icons/icon-180.png`
- Generate: `public/icons/icon-192.png`
- Generate: `public/icons/icon-512.png`
- Generate: `public/icons/icon-1024.png`
- Generate: `public/icons/icon-maskable-512.png`
- Generate: `public/og-image.png`

**Interfaces:**
- Consumes: `SERVICE_BASE_URL` from `src/lib/serviceUrl.ts`
- Produces: orange book/light icons and `https://disability-after-school.web.app/og-image.png`

- [ ] **Step 1: Add failing image and metadata checks**

Create `scripts/verify-brand-assets.ts`:

```ts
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
```

Create `src/__tests__/components/SEOHead.test.tsx`:

```tsx
import { render, waitFor } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import SEOHead from '../../components/common/SEOHead';

test('uses the after-school Open Graph image and large-card metadata', async () => {
  render(
    <HelmetProvider>
      <SEOHead title="장애 청소년 방과후 교실" description="방과후 활동 기록" path="/" isHome />
    </HelmetProvider>,
  );

  await waitFor(() => {
    expect(document.querySelector('meta[property="og:image"]')).toHaveAttribute(
      'content',
      'https://disability-after-school.web.app/og-image.png',
    );
  });
  expect(document.querySelector('meta[property="og:image:width"]')).toHaveAttribute('content', '1200');
  expect(document.querySelector('meta[property="og:image:height"]')).toHaveAttribute('content', '630');
  expect(document.querySelector('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  expect(document.querySelector('meta[name="twitter:image"]')).toHaveAttribute(
    'content',
    'https://disability-after-school.web.app/og-image.png',
  );
});
```

- [ ] **Step 2: Run both checks and confirm failure**

Run:

```powershell
npx tsx scripts/verify-brand-assets.ts
npx vitest run src/__tests__/components/SEOHead.test.tsx
```

Expected: FAIL because the current OG image is square, icons still contain a vehicle, and `SEOHead` uses the app icon.

- [ ] **Step 3: Create the approved family-matched sources**

Use:

```ts
const afterSchoolPalette = {
  background: '#E8673D',
  backgroundDark: '#8F2F24',
  primaryLight: '#FFF4E8',
  accent: '#FFCB66',
  highlight: '#79D8C5',
};
```

The icon must contain a cream open book, a gold light/spark above its center, and a mint accent. The OG must use title `장애 청소년 방과후 교실`, subtitle `방과후 활동의 계획과 기록을 한눈에`, and an enlarged book/light motif on the right.

- [ ] **Step 4: Add generation and metadata**

Create `scripts/generate-brand-assets.ts`:

```ts
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const iconsDir = join(root, 'public', 'icons');
const iconSvg = await readFile(join(iconsDir, 'icon-512.svg'));
const maskableSvg = await readFile(join(iconsDir, 'icon-maskable.svg'));
const ogSvg = await readFile(join(root, 'public', 'og-image.svg'));

for (const size of [180, 192, 512, 1024] as const) {
  await sharp(iconSvg).resize(size, size).png().toFile(join(iconsDir, `icon-${size}.png`));
}
await sharp(maskableSvg).resize(512, 512).png().toFile(join(iconsDir, 'icon-maskable-512.png'));
await sharp(ogSvg).resize(1200, 630).png().toFile(join(root, 'public', 'og-image.png'));
```

In `package.json`, add `generate:brand-assets` and `verify:brand-assets`, and set:

```json
"prebuild": "npm run generate:brand-assets && tsx scripts/generate-sw-config.ts"
```

In `index.html`, use `/icons/icon-512.svg` as favicon and set both image URLs to `https://disability-after-school.web.app/og-image.png`. Add `og:image:width=1200`, `og:image:height=630`, `og:image:type=image/png`, `og:image:alt`, and `twitter:image:alt`.

In `manifest.json`, change the maskable source to `/icons/icon-maskable-512.png`.

In `SEOHead.tsx`, set:

```ts
const DEFAULT_OG_IMAGE = `${BASE_URL}/og-image.png`;
const DEFAULT_OG_ALT = '장애 청소년 방과후 교실 기록관리 서비스';
```

Render `og:image:width`, `og:image:height`, `og:image:type`, `og:image:alt`, `twitter:card`, `twitter:image`, and `twitter:image:alt`.

- [ ] **Step 5: Generate, test, and verify**

Run:

```powershell
npm run generate:brand-assets
npx vitest run src/__tests__/components/SEOHead.test.tsx
npm run verify:brand-assets
```

Expected: PASS.

- [ ] **Step 6: Commit only after-school brand files**

```powershell
git add public/icons/icon-512.svg public/icons/icon-maskable.svg public/icons/icon-180.png public/icons/icon-192.png public/icons/icon-512.png public/icons/icon-1024.png public/icons/icon-maskable-512.png public/og-image.svg public/og-image.png scripts/generate-brand-assets.ts scripts/verify-brand-assets.ts package.json index.html public/manifest.json src/components/common/SEOHead.tsx src/__tests__/components/SEOHead.test.tsx
git commit -m "feat(brand): apply after-school identity"
```

### Task 5: Three-Project Visual and Build Verification

**Files:**
- Inspect: all generated icons and OG PNGs
- No new production files

**Interfaces:**
- Consumes: completed outputs from Tasks 1–4
- Produces: verified three-app brand family

- [ ] **Step 1: Generate a temporary contact sheet**

Use Sharp from the weekly repository to compose:

- top row: three `icon-512.png` files
- bottom row: three `og-image.png` files

Save the temporary review image under the active writable visualization directory, not in a repository.

- [ ] **Step 2: Inspect visual invariants**

Verify:

- all icons share corner radius, mark scale, and optical weight;
- 16px and 32px versions remain distinguishable;
- no Korean text is clipped in any OG image;
- each OG title and symbol match its app;
- the three palettes are distinct but share contrast and saturation.

- [ ] **Step 3: Run each repository’s complete verification**

For each repository, run:

```powershell
npm run verify:brand-assets
npm run lint
npm run type-check
npm run build
npx vitest run src/__tests__/components/SEOHead.test.tsx
```

Expected: all commands exit 0.

- [ ] **Step 4: Review Git scope**

Run `git status --short` and `git diff --stat` in each repository. Confirm that unrelated pre-existing changes remain unstaged and unchanged.

- [ ] **Step 5: Report exact outputs**

Report the final paths for all three `public/og-image.png` files and the icon directories, plus the verification commands and results.
