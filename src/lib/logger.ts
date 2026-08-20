import { withSentry } from './sentryLazy';
import { isExpectedUserError } from './expectedUserError';

export const logger = {
  error: (message: unknown, ...args: unknown[]) => {
    console.error(message, ...args);

    const errorObj = message instanceof Error ? message : args.find(a => a instanceof Error) as Error | undefined;

    // 가드가 규칙대로 막은 것(삭제 불가·종결 차단·동시편집 충돌)은 앱 버그가 아니라 정상 경로다.
    // 호출부 catch 가 관행적으로 logger.error 를 부르므로 여기서 한 번에 걸러 낸다. 콘솔에는
    // 남기고 Sentry 보고만 건너뛴다 — 문구에 수급자 이름이 들어가 국외 이전 문제도 겸한다.
    // (사유·대상 목록: src/lib/expectedUserError.ts)
    if (errorObj && isExpectedUserError(errorObj)) return;

    if (errorObj) {
      withSentry(Sentry => Sentry.captureException(errorObj, {
        extra: {
          logMessage: typeof message === 'string' ? message : String(message),
          args
        }
      }));
    } else {
      withSentry(Sentry => Sentry.captureMessage(String(message), {
        level: 'error',
        extra: { args }
      }));
    }
  },
  warn: (message: unknown, ...args: unknown[]) => {
    console.warn(message, ...args);
    withSentry(Sentry => Sentry.captureMessage(String(message), 'warning'));
  },
  info: (message: unknown, ...args: unknown[]) => {
    console.log(message, ...args);
  }
};
