/**
 * mergeGroupTypes 단위 테스트 — 시비 그룹형태 이력의 '같은 적용 월' 병합 규칙.
 *
 * 1인·2인·3인은 보통 같은 달부터 함께 적용되는데, 한 적용 월 = 한 문서(groupTypes 배열)
 * 구조라 같은 달로 다시 추가하면 '이미 존재합니다'로 막혀 두 번째 그룹형태를 등록할 방법이
 * 없었다. 이제 같은 달로 추가하면 그 달의 목록에 합친다.
 */
import { describe, it, expect } from 'vitest';
import { mergeGroupTypes } from '../../hooks/useCityGroupTypeSettings';

describe('mergeGroupTypes — 같은 적용 월의 그룹형태 병합', () => {
  it('없는 이름은 뒤에 추가한다 (1인 + 2인 + 3인이 한 달에 공존)', () => {
    const merged = mergeGroupTypes(
      [{ label: '1인', unitPrice: 25910 }],
      [{ label: '2인', unitPrice: 17270 }],
    );
    expect(merged).toEqual([
      { label: '1인', unitPrice: 25910 },
      { label: '2인', unitPrice: 17270 },
    ]);
  });

  it('같은 이름은 방금 입력한 단가로 갱신한다', () => {
    const merged = mergeGroupTypes(
      [{ label: '3인', unitPrice: 13000 }],
      [{ label: '3인', unitPrice: 13820 }],
    );
    expect(merged).toEqual([{ label: '3인', unitPrice: 13820 }]);
  });

  it('여러 건을 한 번에 합칠 수 있다 (갱신 + 추가 혼합)', () => {
    const merged = mergeGroupTypes(
      [{ label: '2인', unitPrice: 17000 }],
      [{ label: '2인', unitPrice: 17270 }, { label: '3인', unitPrice: 13820 }],
    );
    expect(merged).toEqual([
      { label: '2인', unitPrice: 17270 },
      { label: '3인', unitPrice: 13820 },
    ]);
  });

  it('기존 배열을 변형하지 않는다', () => {
    const existing = [{ label: '1인', unitPrice: 25910 }];
    mergeGroupTypes(existing, [{ label: '2인', unitPrice: 17270 }]);
    expect(existing).toEqual([{ label: '1인', unitPrice: 25910 }]);
  });
});
