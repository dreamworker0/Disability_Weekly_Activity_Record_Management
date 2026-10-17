import { collection, getDocs, query, where, getCountFromServer, Timestamp } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import type { NotificationSetters } from './types';
import { logger } from '../../lib/logger';
import { logAuditViewByOrg } from '../../lib/auditLog';

const NOTIF_TYPE_LABELS_LOCAL: Record<string, string> = {
    admin_notice: '관리자 공지', notice: '공지사항',
    no_show_reminder: '노쇼 알림', approval: '승인', rejection: '반려',
    system: '시스템', legacy_other: '기타 알림',
};

const NOTIF_TYPE_COLORS_LOCAL: Record<string, string> = {
    admin_notice: '#8b5cf6', notice: '#a78bfa',
    no_show_reminder: '#3b82f6', approval: '#6b7280', rejection: '#9ca3af',
    system: '#64748b', legacy_other: '#6b7280',
};

/**
 * 이미 Firestore 에 저장돼 있는 옛 서비스의 알림 타입 — 통계에서 '기타 알림'으로 접는다.
 * 저장된 값과 글자 단위로 같아야 하므로 문자열을 그대로 적는다
 * (serviceIdentityHygiene 테스트가 이 파일을 레거시 정규화 지점으로 허용한다).
 */
const LEGACY_NOTIFICATION_TYPES = new Set([
    'drive_log_reminder',
    'reservation_cancelled_maintenance',
    'reservation_confirmed',
    'reservation_reminder',
    'reservation_cancelled',
    'reservation_changed',
    'maintenance',
    'drive',
]);

export function normalizeNotificationType(type: string): string {
    return LEGACY_NOTIFICATION_TYPES.has(type) ? 'legacy_other' : type;
}

/**
 * 알림 통계 로드
 */
export async function loadNotificationStats(
    setters: NotificationSetters,
): Promise<void> {
    const { setNotifSummary, setDailyNotifStats, setNotifTypeStats } = setters;

    try {
        const now = new Date();
        const thirtyDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
        const notifCol = collection(db, 'notifications');

        const [totalCountResult, readCountResult, notifRecentSnap] = await Promise.all([
            getCountFromServer(query(notifCol)),
            getCountFromServer(query(notifCol, where('read', '==', true))),
            getDocs(query(notifCol, where('createdAt', '>=', Timestamp.fromDate(thirtyDaysAgo)))),
        ]);

        // 접속기록(ADR-0006 T2) — 화면에는 집계만 보이지만 최근 30일 알림 문서(수신자·제목·본문)를
        // 통째로 내려받는다. 수신자 기관마다 1건씩 그 기관 접속기록에 남긴다.
        logAuditViewByOrg(
            notifRecentSnap.docs,
            d => {
                const data = d.data();
                return {
                    orgId: data.organizationId,
                    subjectId: typeof data.targetUid === 'string' ? data.targetUid : null,
                };
            },
            { resource: 'notifications', screen: 'SuperAdminDashboard', queryCond: '알림 통계(최근 30일)' },
        );

        const total = totalCountResult.data().count;
        const readCount = readCountResult.data().count;
        const unreadCount = total - readCount;

        const dailyMap: Record<string, { sent: number; read: number }> = {};
        const typeMap: Record<string, number> = {};

        for (let i = 0; i < 30; i++) {
            const d = new Date(thirtyDaysAgo);
            d.setDate(d.getDate() + i);
            const key = `${d.getMonth() + 1}/${d.getDate()}`;
            dailyMap[key] = { sent: 0, read: 0 };
        }

        notifRecentSnap.docs.forEach(doc => {
            const data = doc.data();

            const t = normalizeNotificationType(
                (data.type as string) || 'system',
            );
            typeMap[t] = (typeMap[t] || 0) + 1;

            const ts = data.createdAt?.toDate ? data.createdAt.toDate() : (data.createdAt ? new Date(data.createdAt) : null);
            if (ts && ts >= thirtyDaysAgo) {
                const dateKey = `${ts.getMonth() + 1}/${ts.getDate()}`;
                if (dailyMap[dateKey]) {
                    dailyMap[dateKey].sent++;
                    if (data.read) dailyMap[dateKey].read++;
                }
            }
        });

        setNotifSummary({
            total,
            read: readCount,
            unread: unreadCount,
            readRate: total > 0 ? Math.round((readCount / total) * 100) : 0,
        });

        setDailyNotifStats(
            Object.entries(dailyMap).map(([date, counts]) => ({ date, ...counts }))
        );

        const colorPalette = ['#8b5cf6', '#f59e0b', '#3b82f6', '#10b981', '#6b7280', '#ef4444', '#ec4899', '#06b6d4'];
        setNotifTypeStats(
            Object.entries(typeMap)
                .map(([type, cnt], idx) => ({
                    type: NOTIF_TYPE_LABELS_LOCAL[type] || type,
                    count: cnt,
                    color: NOTIF_TYPE_COLORS_LOCAL[type] || colorPalette[idx % colorPalette.length],
                }))
                .sort((a, b) => b.count - a.count)
        );
    } catch (err) {
        logger.error('알림 통계 로드 실패:', err);
        }
}
