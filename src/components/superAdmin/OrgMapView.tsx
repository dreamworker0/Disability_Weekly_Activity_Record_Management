/**
 * OrgMapView — 기관 위치 지도
 *
 * Leaflet + OpenStreetMap 타일을 쓴다. **API 키가 필요 없다** — 이 앱에는 지오코딩·경로
 * 공급자(TMAP 등) 키가 없고, 넣을 명분도 없다. Firestore `organizations` 에 이미 저장된
 * `lat`/`lng` 를 그대로 찍기만 하므로 외부 호출이 한 건도 없다.
 *
 * 주소 → 좌표 **자동 변환은 여기에 없다**. 좌표는 대시보드의 "좌표 미등록 기관" 폼이나
 * 이 지도의 마커 팝업에서 사람이 넣는다(기관 수가 두 자리라 자동화 이득이 없다).
 *
 * ## 이 컴포넌트가 스스로 지키는 것
 *
 * - 팝업을 **DOM API 로 조립**한다. 기관명·주소는 기관이 직접 입력한 값이 그대로 들어가는
 *   자리라, 문자열을 이어 붙여 `innerHTML` 로 넣으면 저장된 스크립트가 슈퍼관리자 화면에서
 *   실행된다(저장형 XSS). `textContent` 로만 넣는다.
 * - 저장 전에 한국 영역(위도 33~43, 경도 124~132)을 벗어나는 좌표를 막는다. 위경도를
 *   바꿔 넣는 실수가 흔한데, 그러면 마커가 지구 반대편으로 날아가 `fitBounds` 가 전체
 *   지도를 그쪽으로 끌고 간다.
 * - 저장 뒤에는 `onRefresh()` 로 부모 데이터만 다시 읽는다. **페이지를 새로고침하지 않는다**
 *   — 대시보드 전체 재적재는 Firestore 읽기를 크게 늘린다(R8 참고).
 */
import { useCallback, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Leaflet 기본 마커 아이콘 경로 보정 — 번들러가 해시 URL 로 바꾸므로
// Leaflet 이 내부에서 조립하는 상대경로(`_getIconUrl`)를 쓰면 아이콘이 깨진다.
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

import { updateOrganization } from '../../lib/firestore/organizations';
import { useToast } from '../../hooks/useToast';
import { useTheme } from '../../hooks/useTheme';
import { useSafeTimeout } from '../../hooks/useSafeTimeout';

delete (L.Icon.Default.prototype as unknown as Record<string, unknown>)._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: markerIcon2x,
    iconUrl: markerIcon,
    shadowUrl: markerShadow,
});

/** 대한민국 영역 — 위경도를 바꿔 넣은 좌표를 걸러낸다 */
const KOREA_BOUNDS = { minLat: 33, maxLat: 43, minLng: 124, maxLng: 132 };

export interface OrgLocation {
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
}

interface OrgMapViewProps {
    orgs: OrgLocation[];
    /** 좌표 저장 후 부모 데이터 재적재 */
    onRefresh: () => void;
}

function isInKorea(lat: number, lng: number): boolean {
    return (
        Number.isFinite(lat) && Number.isFinite(lng) &&
        lat >= KOREA_BOUNDS.minLat && lat <= KOREA_BOUNDS.maxLat &&
        lng >= KOREA_BOUNDS.minLng && lng <= KOREA_BOUNDS.maxLng
    );
}

export default function OrgMapView({ orgs, onRefresh }: OrgMapViewProps) {
    const mapRef = useRef<HTMLDivElement>(null);
    const leafletMap = useRef<L.Map | null>(null);
    const markersRef = useRef<L.Marker[]>([]);
    /** 마지막으로 화면을 맞춘 좌표 조합 — 같은 좌표면 사용자의 확대/이동을 건드리지 않는다 */
    const fittedSignature = useRef<string>('');
    /** 아직 적용하지 못한 화면 맞추기 요청 (컨테이너 크기가 0일 때 보류된다) */
    const pendingFit = useRef<{ bounds: L.LatLngBounds; signature: string } | null>(null);

    /**
     * 보류된 화면 맞추기를 적용한다.
     *
     * Leaflet 은 `L.map()` 시점의 컨테이너 크기를 캐시하고 스스로 다시 재지 않는다. 지연 로드된
     * 이 컴포넌트가 아직 폭·높이를 못 받은 상태에서 초기화되면 그 크기로 굳어, 타일을 좁은
     * 띠에만 그리거나(개발 확인) 아예 그리지 않는다(프로덕션에서 관측). 그래서 크기가 0인
     * 동안에는 맞추지 않고 보류했다가, ResizeObserver 가 실제 크기를 알려줄 때 적용한다.
     */
    const applyPendingFit = useCallback(() => {
        const map = leafletMap.current;
        const target = pendingFit.current;
        if (!map || !target) return;

        const size = map.getSize();
        if (!size || size.x === 0 || size.y === 0) return;

        // animate:false — 비동기 줌 트랜지션 중 언마운트되면 Leaflet 내부가 터진다.
        // maxZoom — 좌표가 등록된 기관이 하나뿐이면 bounds 가 점 하나라 골목 단위(19)까지
        // 확대돼 "지도가 이상하게 나온다"로 보인다. 동네가 보이는 선에서 멈춘다.
        map.fitBounds(target.bounds, { animate: false, maxZoom: 14 });
        fittedSignature.current = target.signature;
        pendingFit.current = null;
    }, []);

    const { showToast } = useToast();
    const { isDark } = useTheme();
    const setSafeTimeout = useSafeTimeout();

    const placed = orgs.filter(o => o.lat && o.lng);
    // 마커를 다시 그릴지 판단하는 기준. `placed` 는 매 렌더 새 배열이라 의존성으로 쓸 수 없고,
    // 팝업에 기관명·주소가 들어가므로 좌표뿐 아니라 그 값들도 바뀌면 다시 그려야 한다.
    const markerSignature = placed.map(o => `${o.id}:${o.lat},${o.lng},${o.name},${o.address}`).join('|');
    const boundsSignature = placed.map(o => `${o.id}:${o.lat},${o.lng}`).join('|');

    useEffect(() => {
        if (!mapRef.current || leafletMap.current) return;
        const container = mapRef.current;

        // 초기 화면: 대한민국 전체. 마커가 붙으면 아래 effect 가 범위를 다시 맞춘다.
        const map = L.map(container).setView([36.5, 127.5], 7);
        leafletMap.current = map;

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
            maxZoom: 19,
        }).addTo(map);

        // 컨테이너 크기가 바뀔 때마다 Leaflet 에게 다시 재게 한다. 이게 없으면 초기화 시점의
        // 크기로 굳어 타일이 좁은 띠에만 그려지거나 아예 안 그려진다(위 applyPendingFit 주석).
        // 창 크기 변경·사이드바 접기 같은 나중의 변화에도 같은 이유로 필요하다.
        let observer: ResizeObserver | null = null;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(() => {
                map.invalidateSize({ animate: false });
                applyPendingFit();
            });
            observer.observe(container);
        }

        return () => {
            observer?.disconnect();
            map.off();
            map.remove();
            leafletMap.current = null;
        };
    }, [applyPendingFit]);

    useEffect(() => {
        if (!leafletMap.current) return;
        const map = leafletMap.current;

        markersRef.current.forEach(m => m.remove());
        markersRef.current = [];

        placed.forEach(org => {
            const wrapper = document.createElement('div');
            wrapper.style.minWidth = '200px';

            const nameEl = document.createElement('strong');
            nameEl.textContent = org.name;
            wrapper.appendChild(nameEl);
            wrapper.appendChild(document.createElement('br'));

            const addressEl = document.createElement('span');
            addressEl.style.cssText = 'font-size:12px;color:#666';
            addressEl.textContent = org.address;
            wrapper.appendChild(addressEl);
            wrapper.appendChild(document.createElement('br'));

            const coordEl = document.createElement('span');
            coordEl.style.cssText = 'font-size:11px;color:#999';
            coordEl.textContent = `좌표: ${org.lat.toFixed(4)}, ${org.lng.toFixed(4)}`;
            wrapper.appendChild(coordEl);

            const editSection = document.createElement('div');
            editSection.style.cssText = 'margin-top:8px;border-top:1px solid #eee;padding-top:8px';

            const editLabel = document.createElement('div');
            editLabel.style.cssText = 'font-size:11px;color:#666;margin-bottom:4px';
            editLabel.textContent = '좌표 수정:';
            editSection.appendChild(editLabel);

            const inputRow = document.createElement('div');
            inputRow.style.cssText = 'display:flex;gap:4px;align-items:center';

            const latInput = document.createElement('input');
            latInput.type = 'number';
            latInput.step = 'any';
            latInput.placeholder = '위도';
            latInput.value = String(org.lat);
            latInput.className = 'coord-lat';
            latInput.setAttribute('aria-label', `${org.name} 위도`);
            latInput.style.cssText = 'width:80px;padding:3px 6px;font-size:11px;border:1px solid #ddd;border-radius:4px';

            const lngInput = document.createElement('input');
            lngInput.type = 'number';
            lngInput.step = 'any';
            lngInput.placeholder = '경도';
            lngInput.value = String(org.lng);
            lngInput.className = 'coord-lng';
            lngInput.setAttribute('aria-label', `${org.name} 경도`);
            lngInput.style.cssText = 'width:80px;padding:3px 6px;font-size:11px;border:1px solid #ddd;border-radius:4px';

            const saveBtn = document.createElement('button');
            saveBtn.type = 'button';
            saveBtn.className = 'coord-save';
            saveBtn.textContent = '저장';
            saveBtn.setAttribute('aria-label', `${org.name} 좌표 저장`);
            saveBtn.style.cssText = 'padding:3px 8px;font-size:11px;background:#059669;color:white;border:none;border-radius:4px;cursor:pointer';

            inputRow.appendChild(latInput);
            inputRow.appendChild(lngInput);
            inputRow.appendChild(saveBtn);
            editSection.appendChild(inputRow);
            wrapper.appendChild(editSection);

            saveBtn.addEventListener('click', async () => {
                const lat = parseFloat(latInput.value);
                const lng = parseFloat(lngInput.value);

                if (!isInKorea(lat, lng)) {
                    saveBtn.textContent = '⚠️ 좌표 오류';
                    saveBtn.style.background = '#dc2626';
                    showToast('올바른 한국 좌표를 입력하세요. 위도: 33~43, 경도: 124~132', 'error');
                    setSafeTimeout(() => {
                        saveBtn.textContent = '저장';
                        saveBtn.style.background = '#059669';
                    }, 2000);
                    return;
                }

                saveBtn.disabled = true;
                saveBtn.textContent = '저장 중...';
                try {
                    await updateOrganization(org.id, { lat, lng });
                    saveBtn.textContent = '✅';
                    showToast(`${org.name} 좌표가 저장되었습니다.`, 'success');
                    onRefresh();
                } catch (err: unknown) {
                    saveBtn.textContent = '❌ 실패';
                    showToast('저장 실패: ' + (err instanceof Error ? err.message : '알 수 없는 오류'), 'error');
                    saveBtn.disabled = false;
                }
            });

            const marker = L.marker([org.lat, org.lng])
                .addTo(map)
                .bindPopup(wrapper, { maxWidth: 280 });
            markersRef.current.push(marker);
        });

        // 좌표 조합이 실제로 바뀐 경우에만 화면을 다시 맞춘다. 부모가 다른 이유로
        // 리렌더될 때마다 맞추면 운영자가 확대해 둔 지도가 매번 처음으로 되돌아간다.
        if (markersRef.current.length > 0 && boundsSignature !== fittedSignature.current) {
            const group = L.featureGroup(markersRef.current);
            pendingFit.current = { bounds: group.getBounds().pad(0.2), signature: boundsSignature };
            // 컨테이너 크기가 아직 0이면 여기서는 적용되지 않고 ResizeObserver 가 이어받는다.
            applyPendingFit();
        }
        // `placed` 대신 시그니처로 비교한다(위 주석 참고).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [markerSignature, boundsSignature, onRefresh, showToast, setSafeTimeout, applyPendingFit]);

    return (
        <div className="glass-card p-5">
            <div className="flex items-center justify-between mb-3">
                <h2 className="text-lg font-semibold text-surface-800 dark:text-surface-200">
                    📍 기관 위치 지도
                </h2>
                <span className="text-xs text-surface-400 dark:text-surface-500">
                    {placed.length}개 기관 표시
                </span>
            </div>
            {/*
                다크 모드 클래스는 **바깥 래퍼**에 붙인다. 지도 컨테이너에 직접 붙이면 안 된다 —
                Leaflet 이 그 DOM 노드에 자기 클래스(`leaflet-container`·`leaflet-grab` 등)를
                런타임에 추가하는데, React 는 className 을 통째로 덮어쓰기 때문에 테마를 토글하는
                순간 그 클래스들이 전부 지워진다. 그러면 Leaflet CSS 가 적용을 멈춰 타일이 DOM 에
                남아 있는데도 화면이 비어 보인다(2026-09-17 운영자 제보로 발견).

                아래 컨테이너의 className 은 **상수여야 한다**. 값이 변하지 않으면 React 는 DOM 에
                쓰지 않으므로 Leaflet 이 붙인 클래스가 살아남는다.
            */}
            <div className={isDark ? 'leaflet-dark' : undefined}>
                <div
                    ref={mapRef}
                    role="application"
                    aria-label={`기관 위치 지도 — ${placed.length}개 기관이 표시되어 있습니다. 마커를 선택하면 좌표를 수정할 수 있습니다.`}
                    className="h-[420px] sm:h-[640px] w-full rounded-xl overflow-hidden border border-surface-200 dark:border-surface-700"
                />
            </div>
            <p className="text-xs text-surface-400 dark:text-surface-500 mt-2">
                좌표가 등록된 승인 기관만 표시됩니다 · 마커 클릭 시 좌표 수정 가능 · © OpenStreetMap
            </p>
        </div>
    );
}
