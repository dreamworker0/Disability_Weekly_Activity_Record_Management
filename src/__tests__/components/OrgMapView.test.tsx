/**
 * OrgMapView — 기관 위치 지도
 *
 * 지도 렌더 자체(Leaflet)는 목으로 대체하고, **이 컴포넌트가 스스로 판단하는 것**만 고정한다:
 *  - 팝업을 DOM API로 조립한다(기관명·주소를 innerHTML로 넣지 않는다) — 기관이 직접 입력한
 *    값이 그대로 들어가는 자리라, 문자열 연결로 만들면 저장된 스크립트가 슈퍼관리자 화면에서
 *    실행된다
 *  - 좌표 저장 전 한국 영역(위도 33~43, 경도 124~132)을 벗어나면 막는다
 *  - 좌표가 없는 기관은 마커를 만들지 않고, 표시 개수에도 세지 않는다
 *  - 저장 뒤 페이지를 새로고침하지 않고 `onRefresh()` 로 부모 데이터만 다시 읽는다
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockUpdateOrganization = vi.fn();
vi.mock('../../lib/firestore/organizations', () => ({
    updateOrganization: (...a: unknown[]) => mockUpdateOrganization(...a),
}));

const showToast = vi.fn();
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ showToast }) }));

const mockIsDark = { value: false };
vi.mock('../../hooks/useTheme', () => ({ useTheme: () => ({ isDark: mockIsDark.value }) }));

/** 마커에 넘어간 팝업 DOM을 테스트에서 꺼내 보기 위한 기록 */
const markers: { latlng: [number, number]; popup: HTMLElement | null }[] = [];
const fitBounds = vi.fn();
const invalidateSize = vi.fn();

/** Leaflet 이 캐시하는 컨테이너 크기. 0 이면 "아직 레이아웃 전" 상태를 흉내낸다. */
const mapSize = { x: 800, y: 640 };

/** ResizeObserver 콜백을 테스트에서 직접 발화시키기 위한 보관소 */
const resizeCallbacks: (() => void)[] = [];
vi.stubGlobal('ResizeObserver', class {
    constructor(cb: () => void) { resizeCallbacks.push(cb); }
    observe() {}
    disconnect() {}
    unobserve() {}
});

vi.mock('leaflet/dist/leaflet.css', () => ({}));
vi.mock('leaflet/dist/images/marker-icon-2x.png', () => ({ default: 'icon2x' }));
vi.mock('leaflet/dist/images/marker-icon.png', () => ({ default: 'icon' }));
vi.mock('leaflet/dist/images/marker-shadow.png', () => ({ default: 'shadow' }));

vi.mock('leaflet', () => {
    const marker = (latlng: [number, number]) => {
        const rec: { latlng: [number, number]; popup: HTMLElement | null } = { latlng, popup: null };
        const api = {
            addTo: () => api,
            bindPopup: (content: HTMLElement) => { rec.popup = content; markers.push(rec); return api; },
            remove: vi.fn(),
        };
        return api;
    };
    const L = {
        map: () => ({
            setView: vi.fn().mockReturnThis(),
            off: vi.fn(),
            remove: vi.fn(),
            fitBounds,
            invalidateSize,
            getSize: () => mapSize,
        }),
        tileLayer: () => ({ addTo: vi.fn() }),
        marker,
        featureGroup: () => ({ getBounds: () => ({ pad: () => 'bounds' }) }),
        Icon: { Default: { prototype: {}, mergeOptions: vi.fn() } },
    };
    return { default: L, ...L };
});

import OrgMapView from '../../components/superAdmin/OrgMapView';

const seoul = { id: 'o1', name: '서울복지관', address: '서울시 중구', lat: 37.5665, lng: 126.978 };
const onRefresh = vi.fn();

function renderMap(orgs: { id: string; name: string; address: string; lat: number; lng: number }[]) {
    return render(<OrgMapView orgs={orgs} onRefresh={onRefresh} />);
}

/** n번째 마커 팝업을 document에 붙여 조작할 수 있게 한다 */
function mountPopup(index = 0) {
    const popup = markers[index].popup!;
    document.body.appendChild(popup);
    return {
        lat: popup.querySelector<HTMLInputElement>('.coord-lat')!,
        lng: popup.querySelector<HTMLInputElement>('.coord-lng')!,
        save: popup.querySelector<HTMLButtonElement>('.coord-save')!,
        popup,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    markers.length = 0;
    resizeCallbacks.length = 0;
    document.body.innerHTML = '';
    mockIsDark.value = false;
    mapSize.x = 800;
    mapSize.y = 640;
    mockUpdateOrganization.mockResolvedValue(undefined);
});

describe('표시 개수', () => {
    it('좌표가 있는 기관만 센다', () => {
        renderMap([seoul, { id: 'o2', name: '부산복지관', address: '부산시', lat: 0, lng: 0 }]);
        expect(screen.getByText('1개 기관 표시')).toBeInTheDocument();
    });

    it('기관이 없으면 마커를 만들지 않는다', () => {
        renderMap([]);
        expect(markers).toHaveLength(0);
        expect(screen.getByText('0개 기관 표시')).toBeInTheDocument();
    });

    it('좌표가 비어 있는 기관은 마커를 만들지 않는다', () => {
        renderMap([{ id: 'o2', name: '무좌표', address: '어딘가', lat: 0, lng: 0 }]);
        expect(markers).toHaveLength(0);
    });
});

describe('팝업 구성', () => {
    it('기관명·주소·좌표를 텍스트로 넣는다', () => {
        renderMap([seoul]);
        const { popup } = mountPopup();

        expect(popup.textContent).toContain('서울복지관');
        expect(popup.textContent).toContain('서울시 중구');
        expect(popup.textContent).toContain('좌표: 37.5665, 126.9780');
    });

    it('기관명에 태그가 들어 있어도 요소로 해석되지 않는다 — 저장된 XSS 차단', () => {
        renderMap([{
            ...seoul,
            name: '<img src=x onerror="alert(1)">악성기관',
            address: '<script>alert(2)</script>',
        }]);
        const { popup } = mountPopup();

        // textContent로 들어갔으므로 태그가 그대로 글자로 보인다
        expect(popup.textContent).toContain('<img src=x onerror="alert(1)">악성기관');
        expect(popup.querySelector('img')).toBeNull();
        expect(popup.querySelector('script')).toBeNull();
    });

    it('좌표 입력칸에 현재 값이 채워진다', () => {
        renderMap([seoul]);
        const { lat, lng } = mountPopup();

        expect(lat.value).toBe('37.5665');
        expect(lng.value).toBe('126.978');
    });
});

describe('좌표 저장', () => {
    it.each([
        ['위도가 남쪽으로 벗어남', '32', '127'],
        ['위도가 북쪽으로 벗어남', '44', '127'],
        ['경도가 서쪽으로 벗어남', '37', '123'],
        ['경도가 동쪽으로 벗어남', '37', '133'],
        ['숫자가 아님', 'abc', '127'],
        ['비어 있음', '', ''],
    ])('한국 영역 밖(%s)이면 저장하지 않고 오류를 알린다', async (_label, latV, lngV) => {
        renderMap([seoul]);
        const { lat, lng, save } = mountPopup();

        fireEvent.change(lat, { target: { value: latV } });
        fireEvent.change(lng, { target: { value: lngV } });
        fireEvent.click(save);

        await waitFor(() => expect(save.textContent).toBe('⚠️ 좌표 오류'));
        expect(mockUpdateOrganization).not.toHaveBeenCalled();
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('올바른 한국 좌표'), 'error');
        expect(save.disabled).toBe(false);
    });

    it('영역 안이면 저장한다', async () => {
        renderMap([seoul]);
        const { lat, lng, save } = mountPopup();

        fireEvent.change(lat, { target: { value: '35.1796' } });
        fireEvent.change(lng, { target: { value: '129.0756' } });
        fireEvent.click(save);

        await waitFor(() => expect(mockUpdateOrganization).toHaveBeenCalledWith('o1', { lat: 35.1796, lng: 129.0756 }));
    });

    it('저장에 성공하면 새로고침 대신 onRefresh로 부모 데이터를 다시 읽는다', async () => {
        renderMap([seoul]);
        const { save } = mountPopup();

        fireEvent.click(save);

        await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('좌표가 저장되었습니다'), 'success');
    });

    it('저장에 실패하면 다시 누를 수 있게 되돌린다', async () => {
        mockUpdateOrganization.mockRejectedValue(new Error('권한 없음'));
        renderMap([seoul]);
        const { save } = mountPopup();

        fireEvent.click(save);

        await waitFor(() => expect(save.textContent).toBe('❌ 실패'));
        expect(save.disabled).toBe(false);
        expect(onRefresh).not.toHaveBeenCalled();
    });
});

describe('지도 범위', () => {
    it('마커가 있으면 전체가 보이도록 범위를 맞춘다', () => {
        renderMap([seoul, { id: 'o2', name: '부산', address: '부산', lat: 35.1, lng: 129.0 }]);
        expect(markers).toHaveLength(2);
        expect(fitBounds).toHaveBeenCalledWith('bounds', { animate: false, maxZoom: 14 });
    });

    it('마커가 없으면 범위를 건드리지 않는다', () => {
        renderMap([{ id: 'o2', name: '무좌표', address: '어딘가', lat: 0, lng: 0 }]);
        expect(fitBounds).not.toHaveBeenCalled();
    });

    it('같은 좌표로 다시 렌더되면 범위를 다시 맞추지 않는다 — 운영자가 확대해 둔 화면을 지키기 위함', () => {
        const { rerender } = renderMap([seoul]);
        expect(fitBounds).toHaveBeenCalledTimes(1);

        rerender(<OrgMapView orgs={[{ ...seoul }]} onRefresh={onRefresh} />);
        expect(fitBounds).toHaveBeenCalledTimes(1);
    });

    it('기관이 하나뿐이어도 골목 단위까지 확대하지 않는다', () => {
        renderMap([seoul]);
        expect(fitBounds).toHaveBeenCalledWith('bounds', { animate: false, maxZoom: 14 });
    });
});

/**
 * 프로덕션에서 지도가 빈 화면으로 나온 회귀(2026-09-17).
 *
 * Leaflet 은 `L.map()` 시점의 컨테이너 크기를 캐시하고 스스로 다시 재지 않는다. 지연 로드된
 * 이 컴포넌트가 크기를 받기 전에 초기화되면 그 크기로 굳어, 타일을 좁은 띠에만 그리거나
 * 아예 그리지 않는다. 크기가 0인 동안에는 범위 맞추기를 보류했다가 ResizeObserver 가
 * 실제 크기를 알려줄 때 적용해야 한다.
 */
describe('컨테이너 크기를 늦게 받는 경우', () => {
    it('크기가 0이면 범위를 맞추지 않고 보류한다', () => {
        mapSize.x = 0;
        mapSize.y = 0;

        renderMap([seoul]);

        expect(markers).toHaveLength(1);        // 마커는 만들어 둔다
        expect(fitBounds).not.toHaveBeenCalled(); // 맞추기만 미룬다
    });

    it('크기가 생기면 다시 재고 보류분을 적용한다', () => {
        mapSize.x = 0;
        mapSize.y = 0;
        renderMap([seoul]);
        expect(fitBounds).not.toHaveBeenCalled();

        // 레이아웃이 끝나 컨테이너가 크기를 갖는다
        mapSize.x = 800;
        mapSize.y = 640;
        resizeCallbacks.forEach(cb => cb());

        expect(invalidateSize).toHaveBeenCalledWith({ animate: false });
        expect(fitBounds).toHaveBeenCalledTimes(1);
    });

    it('이미 맞춘 뒤의 크기 변경은 다시 재기만 하고 화면을 되돌리지 않는다', () => {
        renderMap([seoul]);
        expect(fitBounds).toHaveBeenCalledTimes(1);

        resizeCallbacks.forEach(cb => cb());

        expect(invalidateSize).toHaveBeenCalled();
        expect(fitBounds).toHaveBeenCalledTimes(1); // 운영자가 확대해 둔 화면 유지
    });
});

describe('다크 모드', () => {
    it('다크 모드에서만 타일 반전 클래스를 붙인다', () => {
        const { container, rerender } = renderMap([seoul]);
        expect(container.querySelector('.leaflet-dark')).toBeNull();

        mockIsDark.value = true;
        rerender(<OrgMapView orgs={[seoul]} onRefresh={onRefresh} />);
        expect(container.querySelector('.leaflet-dark')).not.toBeNull();
    });

    /**
     * 2026-09-17 운영자 제보: 테마를 한 번이라도 토글하면 지도가 빈 화면이 됐다(F5 로 다시
     * 들어가야 복구). 원인은 다크 클래스를 **지도 컨테이너의 className 에 직접** 넣은 것이었다.
     *
     * Leaflet 은 그 DOM 노드에 `leaflet-container`·`leaflet-grab` 같은 클래스를 런타임에
     * 추가하는데, React 는 className 이 바뀌면 **통째로 덮어쓴다**. 그래서 토글하는 순간
     * Leaflet 클래스가 전부 지워지고, 타일은 DOM 에 그대로 있는데(로드까지 끝난 상태) CSS 가
     * 적용되지 않아 화면만 비었다.
     *
     * 그래서 다크 클래스는 바깥 래퍼가 갖고, 컨테이너의 className 은 상수로 둔다.
     */
    it('테마를 바꿔도 지도 컨테이너의 className 은 변하지 않는다 — Leaflet 런타임 클래스 보존', () => {
        const { container, rerender } = renderMap([seoul]);
        const mapNode = () => container.querySelector('[role="application"]')!;
        const before = mapNode().className;

        // Leaflet 이 런타임에 붙이는 클래스를 흉내 낸다
        mapNode().classList.add('leaflet-container', 'leaflet-grab');

        mockIsDark.value = true;
        rerender(<OrgMapView orgs={[seoul]} onRefresh={onRefresh} />);

        expect(mapNode().classList.contains('leaflet-container')).toBe(true);
        expect(mapNode().classList.contains('leaflet-grab')).toBe(true);
        expect(before).not.toContain('leaflet-dark');
        // 다크 표시는 컨테이너가 아니라 바깥 래퍼가 갖는다
        expect(mapNode().classList.contains('leaflet-dark')).toBe(false);
        expect(container.querySelector('.leaflet-dark')).not.toBeNull();
    });
});
