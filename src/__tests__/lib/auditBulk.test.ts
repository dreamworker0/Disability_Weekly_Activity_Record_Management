import { describe, expect, it } from 'vitest';
import { AUDIT_BULK_FIELD, newAuditBulkId, stampAuditBulk } from '../../lib/auditBulk';

/**
 * auditBulk — 대량 생성 감사 요약용 배치 마커.
 * 이 마커가 어긋나면 트리거가 요약으로 접지 못해 accessLogs 가 다시 폭증한다(#7).
 */
describe('auditBulk', () => {
    it('필드명이 서버(functions/src/utils/auditLog.ts)와 약속한 값이다', () => {
        // 두 트리는 서로 import 할 수 없어 상수를 양쪽에 둔다 — 값이 바뀌면 요약이 조용히 깨진다.
        expect(AUDIT_BULK_FIELD).toBe('_auditBulk');
    });

    it('stampAuditBulk 는 모든 생성 데이터에 같은 id 와 총건수(n)를 심는다', () => {
        const datas: Record<string, unknown>[] = [{ a: 1 }, { a: 2 }, { a: 3 }];
        stampAuditBulk(datas, 'batch-1');

        for (const d of datas) {
            expect(d[AUDIT_BULK_FIELD]).toEqual({ id: 'batch-1', n: 3 });
        }
    });

    it('빈 목록은 아무것도 심지 않는다', () => {
        const datas: Record<string, unknown>[] = [];
        expect(() => stampAuditBulk(datas, 'batch-1')).not.toThrow();
    });

    it('newAuditBulkId 는 매번 다른 값을 낸다', () => {
        const a = newAuditBulkId();
        const b = newAuditBulkId();
        expect(a).toBeTruthy();
        expect(a).not.toBe(b);
    });
});
