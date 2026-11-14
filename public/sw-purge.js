// 서비스 워커 강제 퍼지 (PURGE_VER을 바꾸면 재실행)
//
// ⚠️ 새로고침은 **이 페이지를 서비스워커가 제공했을 때만** 한다(navigator.serviceWorker.controller).
// 예전에는 PURGE_KEY 가 없으면 무조건 1초 뒤 새로고침했는데, 그러면 처음 온 브라우저(새 기기·시크릿 창·
// 저장소를 비운 브라우저)는 지울 것이 하나도 없는데도 페이지가 한 번 통째로 다시 로드됐다. 그 사이
// 로그인 중이면 화면이 "로딩 중..."으로 돌아갔고, 인증 E2E 는 테스트마다 빈 브라우저로 시작하므로 매번
// 이 새로고침을 맞아 로그인 직후 page.evaluate 가 "Execution context was destroyed" 로 간헐 실패했다
// (2026-11-14, master CI 배포 1회 건너뜀).
// 서비스워커가 제어하지 않는 페이지는 네트워크에서 받은 최신본이므로, 등록·캐시만 지우면 충분하다.
(function () {
    var PURGE_KEY = 'sw_purge_v';
    var PURGE_VER = '4';
    if (localStorage.getItem(PURGE_KEY) === PURGE_VER) return;
    var controlledBySw = !!('serviceWorker' in navigator && navigator.serviceWorker.controller);
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then(function (regs) {
            regs.forEach(function (r) { r.unregister(); });
        });
    }
    if ('caches' in window) {
        caches.keys().then(function (names) {
            names.forEach(function (n) { caches.delete(n); });
        });
    }
    // IndexedDB 선별 삭제 — Firestore/Firebase 오프라인 캐시는 보존
    if (indexedDB && indexedDB.databases) {
        indexedDB.databases().then(function (dbs) {
            dbs.forEach(function (d) {
                if (d.name &&
                    d.name.indexOf('firestore') === -1 &&
                    d.name.indexOf('firebase') === -1) {
                    indexedDB.deleteDatabase(d.name);
                }
            });
        });
    }
    localStorage.setItem(PURGE_KEY, PURGE_VER);
    if (controlledBySw) {
        setTimeout(function () { location.reload(); }, 1000);
    }
})();
