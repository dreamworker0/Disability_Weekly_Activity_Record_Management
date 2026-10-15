// 촬영 산출물 경로 — 시드(tsx)와 녹화(Playwright) 양쪽이 쓴다.
// firebase-admin 을 끌고 오지 않도록 seed.ts 와 분리해 둔다 (Playwright 로더에서 import 하면 깨진다).
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 녹화 프레임·스틸·결제승인 엑셀이 놓이는 폴더 (.gitignore 대상) */
export const OUTPUT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'output');
