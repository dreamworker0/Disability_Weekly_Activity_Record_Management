/**
 * zodConfig — Zod v4 JIT 컴파일 비활성화 (부수효과 전용 모듈)
 *
 * Zod v4는 스키마 검증을 빠르게 하려고 코드를 즉석 생성(JIT)하는데, 그게 가능한
 * 환경인지 확인하려고 `Function('')` 을 한 번 호출한다. 우리 CSP 에는
 * `script-src 'unsafe-eval'` 이 없으므로 이 탐침이 차단되고, 브라우저가
 * `report-uri` 로 Sentry 에 CSP 위반(`Blocked 'script' from 'eval:'`)을 보고한다.
 * try/catch 로 감싸여 있어 검증 자체는 비-JIT 경로로 정상 동작하지만, 리포트는 남는다.
 *
 * ⚠️ **이 모듈은 진입점(main.tsx)의 첫 번째 import 여야 한다.**
 * ES 모듈은 본문 코드보다 import 가 먼저 전부 평가된다. 그래서 진입점 본문에
 * `z.config(...)` 를 적어 두면 같은 파일의 다른 import 들이 그보다 먼저 실행되고,
 * 그중 하나라도 스키마를 만들어 쓰면 설정이 적용되기 전에 탐침이 돈다.
 * 설정을 별도 모듈로 빼서 맨 위에서 import 해야 순서가 보장된다.
 */
import { z } from 'zod';

z.config({ jitless: true });
