/**
 * Firestore — 결제 (Payments) 관련 함수
 */
import {
    collection, query, where, orderBy, getDocs
} from 'firebase/firestore';
import { db } from '../firebase';
import { captureError } from '../sentry';
import { paymentSchema, type Payment } from '../../schemas/payment';
import { createDocParser } from './parseDoc';

// AI_RULES.md: Firestore 데이터는 `as` 캐스팅 없이 safeParse 로 검증한다.
export type PaymentData = Payment;

const fromDoc = createDocParser(paymentSchema, 'Payment');

// 기관의 결제 내역 조회 — 결제 원장의 주인은 결제한 사람이 아니라 기관이다.
// 예전에는 uid 로 조회해 후임 관리자는 전임자가 결제한 내역을 볼 수 없었다.
// firestore.rules 가 isOrgAdmin(resource.data.orgId) 로 판정하므로 쿼리도 orgId 로 걸러야 한다.
export const getOrgPayments = async (orgId: string): Promise<PaymentData[]> => {
    try {
        const q = query(
            collection(db, 'payments'),
            where('orgId', '==', orgId),
            orderBy('createdAt', 'desc')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => fromDoc(d.id, d.data()));
    } catch (error) {
        captureError(error, { context: 'getOrgPayments', orgId });
        throw error;
    }
};
