import { useEffect, useRef } from 'react';
import { useThemeStore, type Theme } from '../store/useThemeStore';
import { decideThemeSync } from '../lib/themeSync';
import { useFontSizeStore } from '../store/useFontSizeStore';
import { useAuth } from './useAuth';
import { useOrientationLock } from './useOrientationLock';
import { updateUser } from '../lib/firestore/users';
import { logger } from '../lib/logger';
import { toast } from '../lib/notify';

export function useAppInitialization() {
  const theme = useThemeStore(state => state.theme);
  const setTheme = useThemeStore(state => state.setTheme);
  const fontSize = useFontSizeStore(state => state.fontSize);
  const { user, userData } = useAuth();
  useOrientationLock();

  // <html>에 dark 클래스 토글 + theme-color 메타 태그 동기화
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    // Android 상태바 색상을 테마 배경색과 통일
    const themeColor = theme === 'dark' ? '#020617' : '#f8fafc';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', themeColor);
    }
  }, [theme]);

  // 시스템 설정 변경 감지 (사용자가 수동 설정한 경우 무시)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => {
      const stored = localStorage.getItem('theme-preference');
      if (!stored) {
        setTheme(e.matches ? 'dark' : 'light');
      }
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [setTheme]);

  // <html>에 font-size class 적용
  useEffect(() => {
    const root = document.documentElement;
    // 이전 class 제거
    root.classList.remove('font-small', 'font-normal', 'font-large');
    // 새 class 추가
    root.classList.add(`font-${fontSize}`);
  }, [fontSize]);

  // (오프라인 쓰기는 Firestore 네이티브 영속성으로 처리 — 명시적 큐 인프라는 제거됨)

  // Firestore DB <-> 로컬 테마 상태 양방향 동기화.
  // 어느 쪽이 바뀌었는지는 「마지막으로 맞춘 값」과 비교해 가린다 — 판단은 decideThemeSync 참고
  // (기기 두 대가 서로 덮어쓰던 무한 핑퐁 사고의 재발 방지).
  const lastSyncedTheme = useRef<Theme | null>(null);

  useEffect(() => {
    if (!user || !userData) {
      lastSyncedTheme.current = null;
      return;
    }

    const decision = decideThemeSync(theme, userData.theme, lastSyncedTheme.current);
    lastSyncedTheme.current = decision.nextLastSynced;
    if (decision.action === 'adopt') {
      setTheme(decision.theme);
    } else if (decision.action === 'write') {
      updateUser(user.uid, { theme: decision.theme }).catch(err => {
        logger.error('테마 설정 DB 동기화 실패:', err);
        toast.error('테마 설정을 저장하지 못했습니다. 잠시 후 다시 시도해주세요.');
      });
    }
  }, [user, userData, theme, setTheme]);

  // 서비스 워커의 알림 클릭 postMessage 수신 → 네비게이션
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.data?.type === 'NOTIFICATION_CLICK' && event.data?.url) {
        window.location.href = event.data.url;
      }
    };
    navigator.serviceWorker?.addEventListener('message', handler);
    return () => navigator.serviceWorker?.removeEventListener('message', handler);
  }, []);
}
