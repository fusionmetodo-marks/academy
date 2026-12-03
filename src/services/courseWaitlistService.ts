import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { auth, db } from '../firebase';
import {
  isDailyReadAccessDisabledSync,
  isSimulatedQuotaError,
} from './firestoreReadGuardState';
import {
  isQuotaExhaustedError,
  markFirestoreQuotaExhausted,
  recordMeteredFirestoreReads,
  recordMeteredFirestoreWrites,
} from './firestoreQuotaService';
import { getCachedUserProfile } from './sharedFirestoreStore';

export interface CourseWaitlistEntry {
  courseId: string;
  courseTitle?: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  createdAtMs: number;
  createdAt?: any;
  notifiedAt?: any;
  notifiedAtMs?: number;
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function reserveCourseLaunchNotification(params: {
  courseId: string;
  courseTitle?: string;
  user: User;
}): Promise<boolean> {
  const { courseId, courseTitle, user } = params;
  if (!courseId || !user?.uid) return false;

  const entryPath = `courses/${courseId}/waitlist/${user.uid}`;
  const entryRef = doc(db, 'courses', courseId, 'waitlist', user.uid);

  try {
    const existingSnap = await getDoc(entryRef);
    recordMeteredFirestoreReads(1);
    if (existingSnap.exists()) {
      return true;
    }

    let resolvedName = (user.displayName || '').trim();
    if (!resolvedName) {
      const profile = await getCachedUserProfile(user.uid).catch(() => null);
      if (profile) {
        resolvedName =
          String(
            profile.fullName ||
              profile.name ||
              `${profile.firstName || ''} ${profile.lastName || ''}`.trim()
          ).trim();
      }
    }
    if (!resolvedName && user.email) {
      resolvedName = user.email.split('@')[0];
    }

    const payload: Record<string, any> = {
      courseId,
      courseTitle: (courseTitle || '').slice(0, 250),
      userId: user.uid,
      userName: resolvedName.slice(0, 200),
      userEmail: (user.email || '').trim().toLowerCase().slice(0, 200),
      createdAtMs: Date.now(),
      createdAt: serverTimestamp(),
    };

    await setDoc(entryRef, payload);
    recordMeteredFirestoreWrites(1);
    return true;
  } catch (error) {
    if (isQuotaExhaustedError(error)) {
      markFirestoreQuotaExhausted();
    }
    if (isSimulatedQuotaError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, entryPath);
  }
}

export async function cancelCourseLaunchNotification(
  courseId: string,
  userId: string
): Promise<void> {
  if (!courseId || !userId) return;
  const entryPath = `courses/${courseId}/waitlist/${userId}`;
  try {
    await deleteDoc(doc(db, 'courses', courseId, 'waitlist', userId));
    recordMeteredFirestoreWrites(1);
  } catch (error) {
    if (isQuotaExhaustedError(error)) {
      markFirestoreQuotaExhausted();
    }
    if (isSimulatedQuotaError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, entryPath);
  }
}

export function subscribeCourseWaitlistReservation(
  courseId: string,
  userId: string | null | undefined,
  onChange: (isReserved: boolean) => void
): () => void {
  if (!courseId || !userId || isDailyReadAccessDisabledSync()) {
    onChange(false);
    return () => {};
  }

  const entryPath = `courses/${courseId}/waitlist/${userId}`;
  const unsub = onSnapshot(
    doc(db, 'courses', courseId, 'waitlist', userId),
    (snap) => {
      recordMeteredFirestoreReads(1);
      onChange(snap.exists());
    },
    (error) => {
      if (isQuotaExhaustedError(error)) {
        markFirestoreQuotaExhausted();
      }
      if (!isSimulatedQuotaError(error)) {
        console.warn(`Erro ao monitorizar reserva em ${entryPath}:`, error);
      }
      onChange(false);
    }
  );

  return () => unsub();
}

export function subscribeCourseWaitlistCount(
  courseId: string,
  onCount: (count: number, entries: CourseWaitlistEntry[]) => void
): () => void {
  if (!courseId || isDailyReadAccessDisabledSync()) {
    onCount(0, []);
    return () => {};
  }

  const listPath = `courses/${courseId}/waitlist`;
  const unsub = onSnapshot(
    collection(db, 'courses', courseId, 'waitlist'),
    (snap) => {
      recordMeteredFirestoreReads(Math.max(1, snap.size));
      const entries = snap.docs.map((d) => d.data() as CourseWaitlistEntry);
      onCount(snap.size, entries);
    },
    (error) => {
      if (isQuotaExhaustedError(error)) {
        markFirestoreQuotaExhausted();
      }
      if (!isSimulatedQuotaError(error)) {
        console.warn(`Erro ao listar reservas de ${listPath}:`, error);
      }
      onCount(0, []);
    }
  );

  return () => unsub();
}

export async function getCourseWaitlistEntries(
  courseId: string
): Promise<CourseWaitlistEntry[]> {
  if (!courseId || isDailyReadAccessDisabledSync()) return [];
  const listPath = `courses/${courseId}/waitlist`;
  try {
    const snap = await getDocs(collection(db, 'courses', courseId, 'waitlist'));
    recordMeteredFirestoreReads(Math.max(1, snap.size));
    return snap.docs.map((d) => d.data() as CourseWaitlistEntry);
  } catch (error) {
    if (isQuotaExhaustedError(error)) {
      markFirestoreQuotaExhausted();
    }
    if (isSimulatedQuotaError(error)) return [];
    console.warn(`Erro ao obter lista de reservas de ${listPath}:`, error);
    return [];
  }
}

export async function markWaitlistEntriesNotified(
  courseId: string,
  userIds: string[]
): Promise<void> {
  if (!courseId || !Array.isArray(userIds) || userIds.length === 0) return;
  const nowMs = Date.now();
  await Promise.allSettled(
    userIds.map(async (uid) => {
      try {
        await updateDoc(doc(db, 'courses', courseId, 'waitlist', uid), {
          notifiedAt: serverTimestamp(),
          notifiedAtMs: nowMs,
        });
        recordMeteredFirestoreWrites(1);
      } catch (err) {
        console.warn(`Não foi possível marcar notifiedAt para ${uid}:`, err);
      }
    })
  );
}
