// 녹화 도우미 — 사람이 조작하는 것처럼 보이게 하는 동작과, 편집용 고화질 소스(프레임·스틸) 저장.
//
// 산출물 (e2e/video/output/<장면>/):
//   frames/frame_00001.jpg …  30fps 고정 이미지 시퀀스 (CDP 스크린캐스트, JPEG q95)
//                             → 편집 툴에서 '이미지 시퀀스'로 불러온다
//   stills/<이름>.png          핵심 상태의 고해상도 정지 화면 (기기 배율 그대로 — 데스크톱 2배)
// 미리보기용 webm 은 Playwright 가 output/playwright/ 에 따로 남긴다.
import type { CDPSession, Locator, Page } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUTPUT_DIR } from './paths';

const FPS = 30;
/** 프레임 해상도 배율. 기본은 화면 크기(1920×1080) — 4K 프레임이 필요하면 VIDEO_FRAME_SCALE=2 */
const FRAME_SCALE = Number(process.env.VIDEO_FRAME_SCALE ?? '1');
/** 0 이면 가짜 커서·터치 표시를 끈다 (편집에서 직접 그릴 때) */
const SHOW_CURSOR = process.env.VIDEO_CURSOR !== '0';

// ───────────────────────── 커서 표시 ─────────────────────────

/**
 * 헤드리스 녹화에는 마우스 커서가 찍히지 않으므로 화면에 커서와 클릭 파문을 그린다.
 * 모든 페이지 로드마다 다시 붙도록 context.addInitScript 로 넣는다.
 */
export const CURSOR_INIT_SCRIPT = `(() => {
  if (window.__videoCursor) return;
  const mount = () => {
    const style = document.createElement('style');
    style.textContent = \`
      #__vc { position: fixed; left: 0; top: 0; width: 22px; height: 22px; margin: -11px 0 0 -11px;
        border-radius: 50%; background: rgba(39,136,218,.22); border: 2px solid rgba(39,136,218,.9);
        box-shadow: 0 1px 6px rgba(0,0,0,.18); pointer-events: none; z-index: 2147483647;
        transition: transform .12s ease-out, opacity .2s; transform: translate(-100px,-100px); }
      #__vc.down { background: rgba(39,136,218,.45); }
      .__vr { position: fixed; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%;
        border: 3px solid rgba(39,136,218,.8); pointer-events: none; z-index: 2147483646;
        animation: __vr .5s ease-out forwards; }
      @keyframes __vr { to { transform: scale(3.4); opacity: 0; } }
      html.__vc-hidden #__vc, html.__vc-hidden .__vr { display: none !important; }\`;
    document.head.appendChild(style);
    const dot = document.createElement('div');
    dot.id = '__vc';
    document.body.appendChild(dot);
    let x = -100, y = -100, down = false;
    const place = () => { dot.style.transform = 'translate(' + x + 'px,' + y + 'px)' + (down ? ' scale(.85)' : ''); };
    window.addEventListener('mousemove', e => { x = e.clientX; y = e.clientY; place(); }, true);
    window.addEventListener('pointerdown', e => {
      x = e.clientX; y = e.clientY; down = true; dot.classList.add('down'); place();
      const r = document.createElement('div');
      r.className = '__vr'; r.style.left = x + 'px'; r.style.top = y + 'px';
      document.body.appendChild(r); setTimeout(() => r.remove(), 600);
    }, true);
    window.addEventListener('pointerup', () => { down = false; dot.classList.remove('down'); place(); }, true);
    window.__videoCursor = {
      hide: () => document.documentElement.classList.add('__vc-hidden'),
      show: () => document.documentElement.classList.remove('__vc-hidden'),
    };
  };
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();`;

export const cursorEnabled = SHOW_CURSOR;

/**
 * 브라우저 시계를 offsetMs 만큼 옮긴다 — 시간은 정상으로 흐르고 타이머도 그대로 둔다.
 * Playwright clock.setFixedTime 으로 시계를 멈추면 Firestore 스트림이 꼬여 앱이 캐시 복구 새로고침을
 * 해 버린다(실제로 S5 도중 '로딩 중…' 으로 날아갔다). 날짜·시각 표시만 장면 시계에 맞추면 충분하다.
 */
export function clockShiftScript(offsetMs: number): string {
    return `(() => {
  const offset = ${Math.round(offsetMs)};
  const RealDate = Date;
  class ShiftedDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
    static now() { return RealDate.now() + offset; }
  }
  globalThis.Date = ShiftedDate;
})();`;
}

interface CursorWindow {
    __videoCursor?: { hide: () => void; show: () => void };
}

async function setCursorVisible(page: Page, visible: boolean) {
    await page.evaluate(v => {
        const c = (window as CursorWindow).__videoCursor;
        if (c) (v ? c.show : c.hide)();
    }, visible).catch(() => undefined);
}

// ───────────────────────── 사람 같은 조작 ─────────────────────────

const lastMouse = new WeakMap<Page, { x: number; y: number }>();
const touchPages = new WeakSet<Page>();

/** 모바일(터치) 컨텍스트의 페이지로 표시 — humanClick 이 클릭 대신 탭한다 */
export function useTouch(page: Page) {
    touchPages.add(page);
}

/** 장면 사이 숨 고르기 — 편집에서 자를 여유를 준다 */
export const beat = (page: Page, ms = 1200) => page.waitForTimeout(ms);

/** 커서를 대상까지 천천히 옮긴 뒤 클릭한다 (모바일 컨텍스트면 탭) */
export async function humanClick(page: Page, target: Locator, opts: { pauseBefore?: number } = {}) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error(`클릭 대상이 화면에 없습니다: ${target}`);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (touchPages.has(page)) {
        await page.waitForTimeout(opts.pauseBefore ?? 350);
        await page.touchscreen.tap(x, y);
    } else {
        const from = lastMouse.get(page) ?? { x: x - 240, y: y + 160 };
        const dist = Math.hypot(x - from.x, y - from.y);
        await page.mouse.move(from.x, from.y);
        await page.mouse.move(x, y, { steps: Math.max(12, Math.min(45, Math.round(dist / 18))) });
        await page.waitForTimeout(opts.pauseBefore ?? 250);
        await page.mouse.down();
        await page.waitForTimeout(70);
        await page.mouse.up();
    }
    lastMouse.set(page, { x, y });
}

/** 커서만 옮긴다 (가리키기) */
export async function hover(page: Page, target: Locator) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) return;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const from = lastMouse.get(page) ?? { x: x - 200, y: y + 120 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.move(x, y, { steps: 25 });
    lastMouse.set(page, { x, y });
}

/** 사람 타자 속도로 입력 */
export async function humanType(page: Page, target: Locator, text: string, delay = 110) {
    await humanClick(page, target);
    await target.pressSequentially(text, { delay });
}

/** 부드러운 스크롤 (휠 여러 번) */
export async function smoothScroll(page: Page, deltaY: number, steps = 12) {
    for (let i = 0; i < steps; i++) {
        await page.mouse.wheel(0, deltaY / steps);
        await page.waitForTimeout(35);
    }
}

/**
 * 대상이 화면 위쪽 절반(기본 45%)에 올 때까지 휠로 천천히 내린다.
 * scrollIntoView 는 순간 이동이라 영상에서 화면이 튄다. 휠은 커서 아래의 스크롤 영역에 걸리므로
 * 안쪽 스크롤 영역(미리보기 모달 등)이 있으면 `over` 로 그 위에 커서를 둔다.
 */
export async function scrollUntil(page: Page, target: Locator, opts: { over?: Locator; ratio?: number } = {}) {
    const viewport = page.viewportSize();
    if (!viewport) return;
    if (opts.over) await hover(page, opts.over);
    const goal = viewport.height * (opts.ratio ?? 0.45);
    for (let i = 0; i < 80; i++) {
        const box = await target.boundingBox();
        if (box && box.y <= goal) return;
        await page.mouse.wheel(0, 90);
        await page.waitForTimeout(30);
    }
}

// ───────────────────────── 고화질 소스 저장 ─────────────────────────

/** 장면 출력 폴더 (매 녹화마다 비운다) */
export function sceneDir(scene: string): string {
    const dir = join(OUTPUT_DIR, scene);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, 'stills'), { recursive: true });
    return dir;
}

/** 핵심 상태 정지 화면 — 커서를 숨기고 찍는다 */
export async function still(page: Page, dir: string, name: string) {
    await setCursorVisible(page, false);
    await page.screenshot({ path: join(dir, 'stills', `${name}.png`) });
    await setCursorVisible(page, true);
}

export interface MarkerBox {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** <장면>/markers.json — 편집 프로젝트(D:\apps\모션이팩트모음 src/videos/weekly-activity/)가 읽는다 */
export interface SceneMarkers {
    fps: number;
    frames: number;
    seconds: number;
    /** CSS 픽셀 (마커 box 의 좌표계) */
    viewport: { width: number; height: number };
    /** at: 시퀀스 첫 프레임 기준 초 */
    markers: Array<{ label: string; at: number; box?: MarkerBox }>;
}

interface ScreencastFrame {
    data: string;
    sessionId: number;
}

/**
 * CDP 스크린캐스트로 프레임을 받아 30fps 고정 시퀀스로 저장한다.
 * 크롬은 화면이 바뀔 때만 프레임을 보내므로, 빈 구간은 직전 프레임을 반복해 채운다.
 */
export class FrameRecorder {
    private cdp?: CDPSession;
    /** t: 프레임을 받은 벽시계 시각(초) */
    private frames: Array<{ t: number; buf: Buffer }> = [];
    private marks: Array<{ label: string; t: number; box?: MarkerBox }> = [];

    /**
     * @param pixelRatio 프레임 해상도 = 화면 크기 × pixelRatio. 데스크톱 1(=1920×1080), 모바일 3(기기 해상도).
     *                   VIDEO_FRAME_SCALE 이 곱해진다.
     */
    constructor(private page: Page, private dir: string, private pixelRatio = 1) {}

    async start() {
        const viewport = this.page.viewportSize();
        if (!viewport) throw new Error('viewport 가 없는 페이지는 녹화할 수 없습니다');
        this.cdp = await this.page.context().newCDPSession(this.page);
        this.cdp.on('Page.screencastFrame', (frame: ScreencastFrame) => {
            this.frames.push({ t: Date.now() / 1000, buf: Buffer.from(frame.data, 'base64') });
            this.cdp?.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined);
        });
        const ratio = this.pixelRatio * FRAME_SCALE;
        await this.cdp.send('Page.startScreencast', {
            format: 'jpeg',
            quality: 95,
            maxWidth: Math.round(viewport.width * ratio),
            maxHeight: Math.round(viewport.height * ratio),
            everyNthFrame: 1,
        });
    }

    /**
     * 편집용 마커 — 이 순간의 시각과 (주면) 요소의 화면 위치를 남긴다.
     * 편집(D:\apps\모션이팩트모음 src/videos/weekly-activity/)이 마커를 따라 구간을 자르고 그 위치로 줌하므로, 다시 녹화해도 편집이 따라온다.
     */
    async mark(label: string, target?: Locator | MarkerBox | null) {
        const t = Date.now() / 1000;
        let box: MarkerBox | null | undefined;
        if (target && 'boundingBox' in target) box = await target.boundingBox().catch(() => null);
        else box = target;
        this.marks.push({ label, t, box: box ? { x: box.x, y: box.y, width: box.width, height: box.height } : undefined });
    }

    /** 녹화를 멈추고 시퀀스를 쓴다. 반환값은 프레임 수. */
    async stop(): Promise<number> {
        const stoppedAt = Date.now() / 1000;
        await this.cdp?.send('Page.stopScreencast').catch(() => undefined);
        await this.cdp?.detach().catch(() => undefined);
        if (this.frames.length === 0) return 0;

        const framesDir = join(this.dir, 'frames');
        mkdirSync(framesDir, { recursive: true });
        const t0 = this.frames[0].t;
        const total = Math.max(1, Math.round((stoppedAt - t0) * FPS));
        let idx = 0;
        for (let k = 0; k < total; k++) {
            const target = t0 + k / FPS;
            while (idx + 1 < this.frames.length && this.frames[idx + 1].t <= target) idx++;
            writeFileSync(join(framesDir, `frame_${String(k + 1).padStart(5, '0')}.jpg`), this.frames[idx].buf);
        }
        const markers: SceneMarkers = {
            fps: FPS,
            frames: total,
            seconds: total / FPS,
            viewport: this.page.viewportSize() ?? { width: 0, height: 0 },
            markers: this.marks.map(m => ({ label: m.label, at: Math.max(0, m.t - t0), box: m.box })),
        };
        writeFileSync(join(this.dir, 'markers.json'), JSON.stringify(markers, null, 2));
        return total;
    }
}
