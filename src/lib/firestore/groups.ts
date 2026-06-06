import {
  collection, doc, getDocs, addDoc, updateDoc, deleteDoc,
  query, where, orderBy, serverTimestamp
} from 'firebase/firestore';
import { db } from '../firebase';
import type { Group, GroupFormData } from '../../types/group';
import { GroupSchema } from '../../types/group';
import { createDocParser } from './parseDoc';

const COL = 'groups';

// Timestamp→ISO 변환 및 필드별 폴백은 GroupSchema 가 담당한다.
const fromDoc = createDocParser(GroupSchema, 'Group');

/** 월별 반 목록 조회 */
export async function getGroupsByMonth(orgId: string, yearMonth: string): Promise<Group[]> {
  const q = query(
    collection(db, COL),
    where('orgId', '==', orgId),
    where('yearMonth', '==', yearMonth),
    orderBy('groupName')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => fromDoc(d.id, d.data()));
}

export async function addGroup(orgId: string, data: GroupFormData): Promise<string> {
  const ref = await addDoc(collection(db, COL), {
    ...data,
    orgId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateGroup(id: string, data: Partial<GroupFormData>): Promise<void> {
  await updateDoc(doc(db, COL, id), {
    ...data,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteGroup(id: string): Promise<void> {
  await deleteDoc(doc(db, COL, id));
}
