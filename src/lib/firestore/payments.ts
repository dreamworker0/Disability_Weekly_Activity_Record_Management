/**
 * Firestore — 결제 (Payments) 관련 함수
 */
import {
    collection, query, where, orderBy, getDocs, Timestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import { captureError } from '../sentry';

export interface PaymentData {
  id: string;
  paymentKey: string;
  orderId: string;
  totalAmount: number;
  method: string;
  status: string;
  requestedAt: string;
  approvedAt: string;
  uid: string;
  createdAt: Timestamp;
}

// 사용자의 결제 내역 조회
export const getUserPayments = async (uid: string): Promise<PaymentData[]> => {
    try {
        const q = query(
            collection(db, 'payments'),
            where('uid', '==', uid),
            orderBy('createdAt', 'desc')
        );
        const snap = await getDocs(q);
        return snap.docs.map(d => ({
            id: d.id,
            ...d.data()
        })) as PaymentData[];
    } catch (error) {
        captureError(error, { context: 'getUserPayments', uid });
        throw error;
    }
};
