import { describe, it, expect } from 'vitest';
import { decideThemeSync } from '../../lib/themeSync';
import type { Theme } from '../../store/useThemeStore';

describe('decideThemeSync', () => {
  it('첫 동기화: DB 값이 있으면 DB 를 따른다', () => {
    expect(decideThemeSync('light', 'dark', null)).toMatchObject({ action: 'adopt', theme: 'dark', nextLastSynced: 'dark' });
    expect(decideThemeSync('dark', 'dark', null)).toMatchObject({ action: 'none', nextLastSynced: 'dark' });
  });

  it('첫 동기화: DB 값이 없으면 로컬 값을 저장한다', () => {
    expect(decideThemeSync('dark', undefined, null)).toMatchObject({ action: 'write', theme: 'dark' });
  });

  it('이 기기에서 바꾸면 저장한다', () => {
    expect(decideThemeSync('dark', 'light', 'light')).toMatchObject({ action: 'write', theme: 'dark', nextLastSynced: 'dark' });
  });

  it('다른 기기에서 바뀐 값은 덮어쓰지 않고 받아들인다', () => {
    expect(decideThemeSync('light', 'dark', 'light')).toMatchObject({ action: 'adopt', theme: 'dark' });
  });

  it('테마가 다른 기기 두 대가 열려 있어도 쓰기가 몇 번 안에 멈춘다 (무한 핑퐁 회귀 방지)', () => {
    // 기기 A·B 와 DB 를 흉내 낸다. A 가 다크로 바꾼 직후부터 시작.
    let db: Theme = 'light';
    const a = { local: 'dark' as Theme, last: 'light' as Theme | null };
    const b = { local: 'light' as Theme, last: 'light' as Theme | null };
    let writes = 0;
    const step = (d: typeof a) => {
      const r = decideThemeSync(d.local, db, d.last);
      d.last = r.nextLastSynced;
      if (r.action === 'adopt') d.local = r.theme;
      if (r.action === 'write') { db = r.theme; writes += 1; }
    };
    for (let i = 0; i < 50; i++) { step(a); step(b); }
    expect(writes).toBe(1);
    expect(a.local).toBe('dark');
    expect(b.local).toBe('dark');
  });
});
