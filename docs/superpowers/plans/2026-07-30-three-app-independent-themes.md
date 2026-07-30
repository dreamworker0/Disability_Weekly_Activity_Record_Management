# Three-App Independent Themes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply three distinct, accessible visual themes to the weekly activity, integrated care, and after-school projects without changing layouts or application behavior.

**Architecture:** Keep the shared React component structure intact and use each project's Tailwind CSS v4 theme boundary in `src/index.css` as the customization point. Each project gets independent `primary-*`, `accent-*`, and `surface-*` scales plus canvas, card, border, and brand-shadow variables; a small Vitest regression test locks the key palette anchors and contrast requirements.

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4 CSS-first themes, Vitest, Vite

## Global Constraints

- Apply changes to all three original projects named in the design spec.
- Do not change layout, navigation, application behavior, Firebase configuration, copy, domain logic, favicon/OG composition, or native Android/iOS assets.
- Preserve red as the error/danger color and amber as the warning color.
- Preserve the existing print rule that forces white page backgrounds.
- Keep light and dark modes and maintain WCAG AA contrast for normal button text.
- Use only existing dependencies.
- Preserve unrelated user changes in every repository.
- Source of truth: `docs/superpowers/specs/2026-07-30-three-app-independent-themes-design.md`.

## File Map

- `D:\apps\Disability_Weekly_Activity_Record_Management\src\index.css` — weekly activity palette and visual effects.
- `D:\apps\Disability_Weekly_Activity_Record_Management\src\__tests__\themeTokens.test.ts` — weekly palette and contrast regression test.
- `D:\apps\Disability_Integrated_Care_Program_Management\src\index.css` — integrated care palette and visual effects.
- `D:\apps\Disability_Integrated_Care_Program_Management\src\__tests__\themeTokens.test.ts` — integrated care palette and contrast regression test.
- `D:\apps\Disability_After_School_Program_Management\src\index.css` — after-school palette and visual effects.
- `D:\apps\Disability_After_School_Program_Management\src\__tests__\themeTokens.test.ts` — after-school palette and contrast regression test.

---

### Task 1: Weekly Activity Theme

**Files:**

- Modify: `D:\apps\Disability_Weekly_Activity_Record_Management\src\index.css`
- Create: `D:\apps\Disability_Weekly_Activity_Record_Management\src\__tests__\themeTokens.test.ts`

**Interfaces:**

- Consumes: Existing Tailwind classes that reference `primary-*`, `accent-*`, `surface-*`, `.glass-card`, and `.btn-primary`.
- Produces: A blue/lime theme with `--app-canvas`, `--app-card-bg`, `--app-card-border`, `--app-brand-shadow`, and `--app-brand-shadow-hover`.

- [ ] **Step 1: Write the failing weekly theme regression test**

Create `src/__tests__/themeTokens.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

function readHexToken(name: string): string {
  const match = css.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!match) throw new Error(`Missing color token: ${name}`);
  return match[1].toUpperCase();
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [red, green, blue] = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastOnWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

describe('weekly activity theme', () => {
  it('uses the approved blue, lime, and cool-surface anchors', () => {
    expect(readHexToken('--color-primary-600')).toBe('#1B6FC0');
    expect(readHexToken('--color-accent-600')).toBe('#547F16');
    expect(readHexToken('--color-surface-50')).toBe('#F5F9FC');
    expect(css).toContain('--app-canvas: linear-gradient');
    expect(css).toContain('--app-card-bg: rgba(255, 255, 255, 0.9)');
    expect(css).not.toContain('--color-primary-600: #2563eb');
  });

  it('keeps solid brand buttons readable with white text', () => {
    expect(contrastOnWhite(readHexToken('--color-primary-600'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastOnWhite(readHexToken('--color-accent-600'))).toBeGreaterThanOrEqual(4.5);
  });
});
```

- [ ] **Step 2: Run the weekly test and verify it fails**

Run:

```powershell
npx vitest run src/__tests__/themeTokens.test.ts
```

Expected: FAIL because the current primary anchor is `#2563eb` and the app-effect variables do not exist.

- [ ] **Step 3: Replace the weekly theme scales**

In `src/index.css`, replace the existing `primary-*`, `accent-*`, and `surface-*` declarations with the exact weekly activity scales from the design spec:

```css
  --color-primary-50: #EFF7FF;
  --color-primary-100: #DCEEFF;
  --color-primary-200: #B9DCFF;
  --color-primary-300: #86C4FF;
  --color-primary-400: #4AA7F2;
  --color-primary-500: #2788DA;
  --color-primary-600: #1B6FC0;
  --color-primary-700: #195A9B;
  --color-primary-800: #194D7E;
  --color-primary-900: #183F67;
  --color-primary-950: #102943;

  --color-accent-50: #F7FDEB;
  --color-accent-100: #ECFACF;
  --color-accent-200: #D9F5A4;
  --color-accent-300: #C1EB72;
  --color-accent-400: #A9DC45;
  --color-accent-500: #83BE24;
  --color-accent-600: #547F16;
  --color-accent-700: #456A17;
  --color-accent-800: #405E1A;
  --color-accent-900: #36501A;

  --color-surface-50: #F5F9FC;
  --color-surface-100: #EDF3F7;
  --color-surface-200: #DCE7EF;
  --color-surface-300: #C2D1DD;
  --color-surface-400: #8FA5B5;
  --color-surface-500: #667D8E;
  --color-surface-600: #4B6070;
  --color-surface-700: #374957;
  --color-surface-800: #23333F;
  --color-surface-900: #16242E;
  --color-surface-950: #0B141B;
```

Set the two shared shadow tokens inside `@theme`:

```css
  --shadow-glass: 0 8px 24px rgba(16, 41, 67, 0.08);
  --shadow-glass-lg: 0 14px 36px rgba(16, 41, 67, 0.13);
```

- [ ] **Step 4: Add the weekly canvas, card, and button effects**

After the `@theme` block, add:

```css
:root {
  --app-canvas: linear-gradient(180deg, rgba(255, 255, 255, 0.72) 0%, rgba(234, 243, 250, 0.88) 100%);
  --app-card-bg: rgba(255, 255, 255, 0.9);
  --app-card-border: rgba(185, 220, 255, 0.75);
  --app-brand-shadow: 0 4px 14px rgba(27, 111, 192, 0.2);
  --app-brand-shadow-hover: 0 7px 20px rgba(27, 111, 192, 0.28);
}

html.dark {
  --app-canvas: linear-gradient(180deg, rgba(24, 63, 103, 0.22) 0%, rgba(16, 33, 46, 0.72) 100%);
  --app-card-bg: rgba(35, 51, 63, 0.88);
  --app-card-border: rgba(74, 167, 242, 0.18);
  --app-brand-shadow: 0 4px 14px rgba(74, 167, 242, 0.14);
  --app-brand-shadow-hover: 0 7px 20px rgba(74, 167, 242, 0.2);
}
```

In the existing `body` rule, after its `@apply`, add:

```css
    background-image: var(--app-canvas);
    background-attachment: fixed;
```

At the end of the existing `.glass-card` rule, add:

```css
    background-color: var(--app-card-bg);
    border-color: var(--app-card-border);
```

After the existing `.btn-primary` rule, add:

```css
  .btn-primary {
    box-shadow: var(--app-brand-shadow);
  }

  .btn-primary:hover:not(:disabled) {
    box-shadow: var(--app-brand-shadow-hover);
  }
```

- [ ] **Step 5: Verify the weekly theme**

Run:

```powershell
npx vitest run src/__tests__/themeTokens.test.ts
npm run lint
npm run type-check
npm run build
```

Expected: all commands PASS.

- [ ] **Step 6: Commit the weekly theme**

```powershell
git add src/index.css src/__tests__/themeTokens.test.ts
git commit -m "feat(theme): distinguish weekly activity app"
```

---

### Task 2: Integrated Care Theme

**Files:**

- Modify: `D:\apps\Disability_Integrated_Care_Program_Management\src\index.css`
- Create: `D:\apps\Disability_Integrated_Care_Program_Management\src\__tests__\themeTokens.test.ts`

**Interfaces:**

- Consumes: Existing token-based components and common CSS classes.
- Produces: A violet/mint theme with layered canvas light and softer cards.

- [ ] **Step 1: Write the failing integrated-care theme test**

Create `src/__tests__/themeTokens.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

function readHexToken(name: string): string {
  const match = css.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!match) throw new Error(`Missing color token: ${name}`);
  return match[1].toUpperCase();
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [red, green, blue] = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastOnWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

describe('integrated care theme', () => {
  it('uses the approved violet, mint, and lavender-surface anchors', () => {
    expect(readHexToken('--color-primary-600')).toBe('#5740C8');
    expect(readHexToken('--color-accent-600')).toBe('#137765');
    expect(readHexToken('--color-surface-50')).toBe('#FAF9FF');
    expect(css).toMatch(/--app-canvas:\s*radial-gradient/);
    expect(css).toContain('--app-card-bg: rgba(255, 255, 255, 0.84)');
    expect(css).not.toContain('--color-primary-600: #2563eb');
  });

  it('keeps solid brand buttons readable with white text', () => {
    expect(contrastOnWhite(readHexToken('--color-primary-600'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastOnWhite(readHexToken('--color-accent-600'))).toBeGreaterThanOrEqual(4.5);
  });
});
```

- [ ] **Step 2: Run the integrated-care test and verify it fails**

Run `npx vitest run src/__tests__/themeTokens.test.ts`.

Expected: FAIL on the old blue anchor and missing visual-effect variables.

- [ ] **Step 3: Replace the integrated-care theme scales**

Use these exact declarations in `@theme`:

```css
  --color-primary-50: #F4F2FF;
  --color-primary-100: #E8E4FF;
  --color-primary-200: #D4CCFF;
  --color-primary-300: #B6A6FF;
  --color-primary-400: #9277F3;
  --color-primary-500: #7054E4;
  --color-primary-600: #5740C8;
  --color-primary-700: #4632A4;
  --color-primary-800: #3B2C85;
  --color-primary-900: #33276D;
  --color-primary-950: #1D1742;

  --color-accent-50: #EEFCF8;
  --color-accent-100: #D6F7EE;
  --color-accent-200: #AEEEDC;
  --color-accent-300: #7DE0C7;
  --color-accent-400: #4CCBAE;
  --color-accent-500: #29AF94;
  --color-accent-600: #137765;
  --color-accent-700: #105F52;
  --color-accent-800: #15594F;
  --color-accent-900: #154A43;

  --color-surface-50: #FAF9FF;
  --color-surface-100: #F2F0FA;
  --color-surface-200: #E5E1F0;
  --color-surface-300: #D2CCDF;
  --color-surface-400: #A79EB8;
  --color-surface-500: #7A718C;
  --color-surface-600: #5A526D;
  --color-surface-700: #433C55;
  --color-surface-800: #2C273B;
  --color-surface-900: #1D1929;
  --color-surface-950: #100D18;

  --shadow-glass: 0 10px 32px rgba(51, 39, 109, 0.1);
  --shadow-glass-lg: 0 18px 48px rgba(51, 39, 109, 0.16);
```

- [ ] **Step 4: Add integrated-care canvas, card, and button effects**

Add after `@theme`:

```css
:root {
  --app-canvas:
    radial-gradient(circle at 12% 0%, rgba(112, 84, 228, 0.1), transparent 34%),
    radial-gradient(circle at 92% 18%, rgba(41, 175, 148, 0.08), transparent 32%);
  --app-card-bg: rgba(255, 255, 255, 0.84);
  --app-card-border: rgba(212, 204, 255, 0.7);
  --app-brand-shadow: 0 5px 16px rgba(87, 64, 200, 0.22);
  --app-brand-shadow-hover: 0 9px 24px rgba(87, 64, 200, 0.3);
}

html.dark {
  --app-canvas:
    radial-gradient(circle at 12% 0%, rgba(112, 84, 228, 0.18), transparent 36%),
    radial-gradient(circle at 92% 18%, rgba(41, 175, 148, 0.08), transparent 34%);
  --app-card-bg: rgba(44, 39, 59, 0.86);
  --app-card-border: rgba(146, 119, 243, 0.22);
  --app-brand-shadow: 0 5px 16px rgba(146, 119, 243, 0.16);
  --app-brand-shadow-hover: 0 9px 24px rgba(146, 119, 243, 0.23);
}
```

In the existing `body` rule, after its `@apply`, add:

```css
    background-image: var(--app-canvas);
    background-attachment: fixed;
```

At the end of the existing `.glass-card` rule, add:

```css
    background-color: var(--app-card-bg);
    border-color: var(--app-card-border);
```

After the existing `.btn-primary` rule, add:

```css
  .btn-primary {
    box-shadow: var(--app-brand-shadow);
  }

  .btn-primary:hover:not(:disabled) {
    box-shadow: var(--app-brand-shadow-hover);
  }
```

- [ ] **Step 5: Verify the integrated-care theme**

Run:

```powershell
npx vitest run src/__tests__/themeTokens.test.ts
npm run lint
npm run type-check
npm run build
```

Expected: all commands PASS.

- [ ] **Step 6: Commit the integrated-care theme**

```powershell
git add src/index.css src/__tests__/themeTokens.test.ts
git commit -m "feat(theme): distinguish integrated care app"
```

---

### Task 3: After-School Theme

**Files:**

- Modify: `D:\apps\Disability_After_School_Program_Management\src\index.css`
- Create: `D:\apps\Disability_After_School_Program_Management\src\__tests__\themeTokens.test.ts`

**Interfaces:**

- Consumes: Existing token-based components and common CSS classes.
- Produces: A coral/mint theme with a warm cream canvas and warm card shadows.

- [ ] **Step 1: Write the failing after-school theme test**

Create `src/__tests__/themeTokens.test.ts`:

```ts
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');

function readHexToken(name: string): string {
  const match = css.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`));
  if (!match) throw new Error(`Missing color token: ${name}`);
  return match[1].toUpperCase();
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  const [red, green, blue] = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastOnWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

describe('after-school theme', () => {
  it('uses the approved coral, mint, and warm-surface anchors', () => {
    expect(readHexToken('--color-primary-600')).toBe('#C94325');
    expect(readHexToken('--color-accent-600')).toBe('#0F806F');
    expect(readHexToken('--color-surface-50')).toBe('#FFF9F2');
    expect(css).toMatch(/--app-canvas:\s*radial-gradient/);
    expect(css).toContain('--app-card-bg: rgba(255, 252, 247, 0.9)');
    expect(css).not.toContain('--color-primary-600: #2563eb');
  });

  it('keeps solid brand buttons readable with white text', () => {
    expect(contrastOnWhite(readHexToken('--color-primary-600'))).toBeGreaterThanOrEqual(4.5);
    expect(contrastOnWhite(readHexToken('--color-accent-600'))).toBeGreaterThanOrEqual(4.5);
  });
});
```

- [ ] **Step 2: Run the after-school test and verify it fails**

Run `npx vitest run src/__tests__/themeTokens.test.ts`.

Expected: FAIL on the old blue anchor and missing visual-effect variables.

- [ ] **Step 3: Replace the after-school theme scales**

Use these exact declarations in `@theme`:

```css
  --color-primary-50: #FFF5F1;
  --color-primary-100: #FFE5DA;
  --color-primary-200: #FFCAB8;
  --color-primary-300: #FFA181;
  --color-primary-400: #F47855;
  --color-primary-500: #E85D36;
  --color-primary-600: #C94325;
  --color-primary-700: #A73520;
  --color-primary-800: #872E20;
  --color-primary-900: #70291F;
  --color-primary-950: #3D130D;

  --color-accent-50: #EEFCF9;
  --color-accent-100: #D4F8F0;
  --color-accent-200: #AAF0E2;
  --color-accent-300: #75E0CF;
  --color-accent-400: #42C8B5;
  --color-accent-500: #22AA97;
  --color-accent-600: #0F806F;
  --color-accent-700: #12675B;
  --color-accent-800: #145249;
  --color-accent-900: #15443D;

  --color-surface-50: #FFF9F2;
  --color-surface-100: #F8EFE5;
  --color-surface-200: #EBDCCD;
  --color-surface-300: #D9C6B5;
  --color-surface-400: #AA9481;
  --color-surface-500: #7E6959;
  --color-surface-600: #5D4D42;
  --color-surface-700: #473A33;
  --color-surface-800: #302723;
  --color-surface-900: #211B18;
  --color-surface-950: #120E0C;

  --shadow-glass: 0 9px 28px rgba(112, 41, 31, 0.09);
  --shadow-glass-lg: 0 17px 44px rgba(112, 41, 31, 0.15);
```

- [ ] **Step 4: Add after-school canvas, card, and button effects**

Add after `@theme`:

```css
:root {
  --app-canvas:
    radial-gradient(circle at 8% 0%, rgba(232, 93, 54, 0.1), transparent 34%),
    radial-gradient(circle at 94% 16%, rgba(34, 170, 151, 0.07), transparent 30%);
  --app-card-bg: rgba(255, 252, 247, 0.9);
  --app-card-border: rgba(255, 202, 184, 0.65);
  --app-brand-shadow: 0 5px 16px rgba(201, 67, 37, 0.2);
  --app-brand-shadow-hover: 0 9px 24px rgba(201, 67, 37, 0.28);
}

html.dark {
  --app-canvas:
    radial-gradient(circle at 8% 0%, rgba(232, 93, 54, 0.15), transparent 36%),
    radial-gradient(circle at 94% 16%, rgba(34, 170, 151, 0.06), transparent 32%);
  --app-card-bg: rgba(48, 39, 35, 0.88);
  --app-card-border: rgba(244, 120, 85, 0.2);
  --app-brand-shadow: 0 5px 16px rgba(244, 120, 85, 0.15);
  --app-brand-shadow-hover: 0 9px 24px rgba(244, 120, 85, 0.22);
}
```

In the existing `body` rule, after its `@apply`, add:

```css
    background-image: var(--app-canvas);
    background-attachment: fixed;
```

At the end of the existing `.glass-card` rule, add:

```css
    background-color: var(--app-card-bg);
    border-color: var(--app-card-border);
```

After the existing `.btn-primary` rule, add:

```css
  .btn-primary {
    box-shadow: var(--app-brand-shadow);
  }

  .btn-primary:hover:not(:disabled) {
    box-shadow: var(--app-brand-shadow-hover);
  }
```

- [ ] **Step 5: Verify the after-school theme**

Run:

```powershell
npx vitest run src/__tests__/themeTokens.test.ts
npm run lint
npm run type-check
npm run build
```

Expected: all commands PASS.

- [ ] **Step 6: Commit the after-school theme**

```powershell
git add src/index.css src/__tests__/themeTokens.test.ts
git commit -m "feat(theme): distinguish after-school app"
```

---

### Task 4: Cross-Project Visual and Regression Verification

**Files:**

- Inspect: all three `src/index.css` files.
- Inspect: representative desktop and mobile screens produced from each project.
- Do not modify production files unless verification exposes a defect.

**Interfaces:**

- Consumes: The three completed themes from Tasks 1–3.
- Produces: Evidence that the apps are visually distinct, accessible, and behaviorally unchanged.

- [ ] **Step 1: Confirm each repository contains only its intended theme changes**

Run `git status --short` and `git diff HEAD^ -- src/index.css src/__tests__/themeTokens.test.ts` in each repository.

Expected: theme CSS and its regression test are the only files in each task commit; pre-existing unrelated user changes remain untouched.

- [ ] **Step 2: Run final theme tests in all three repositories**

Run `npx vitest run src/__tests__/themeTokens.test.ts` in each repository.

Expected: six tests total PASS, two per project.

- [ ] **Step 3: Run final build verification in all three repositories**

Run `npm run lint`, `npm run type-check`, and `npm run build` in each repository.

Expected: every command PASS.

- [ ] **Step 4: Inspect representative light and dark screens**

Start each Vite app on a distinct localhost port and capture the same accessible route at desktop and mobile widths. Verify:

- Weekly activity reads as crisp blue/lime with a cool canvas and firm card edges.
- Integrated care reads as violet/mint with a soft layered canvas.
- After-school reads as coral/mint with a warm cream canvas.
- Primary buttons, active navigation, inputs, cards, success, warning, and error states remain legible.
- Dark mode preserves the three identities without low-contrast text.
- Layout dimensions and interaction targets do not change.

- [ ] **Step 5: Verify print behavior**

Inspect each compiled CSS output or print preview and confirm the existing `@media print` rule still forces `html, body { background: #fff !important; }`.

Expected: decorative canvas backgrounds do not print.

- [ ] **Step 6: Record completion**

No additional commit is required if verification finds no defects. If a defect is found, make the smallest correction in the affected project, rerun that project's theme test, lint, type-check, and build, then commit with:

```powershell
git add src/index.css src/__tests__/themeTokens.test.ts
git commit -m "fix(theme): correct visual regression"
```
