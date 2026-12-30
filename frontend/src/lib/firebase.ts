import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../../firebase-applet-config.json';

const env = import.meta.env;

export const firebaseApp = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || firebaseConfig.authDomain,
  projectId: env.VITE_FIREBASE_PROJECT_ID || firebaseConfig.projectId,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || firebaseConfig.storageBucket,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseConfig.messagingSenderId,
  appId: env.VITE_FIREBASE_APP_ID || firebaseConfig.appId,
});

export const auth = getAuth(firebaseApp);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const db = getFirestore(
  firebaseApp,
  env.VITE_FIREBASE_DATABASE_ID || firebaseConfig.firestoreDatabaseId,
);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;
export type OperationType = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (err) {
    if (err instanceof Error && err.message.includes('the client is offline')) {
      console.error('Firestore client appears offline.');
    }
  }
}

export async function upsertUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
  activeOrgId?: string;
  theme?: 'dark' | 'light';
}): Promise<void> {
  const path = `users/${params.uid}`;
  const ref = doc(db, 'users', params.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: params.uid,
        email: params.email,
        displayName: params.displayName,
        activeOrgId: params.activeOrgId ?? '',
        theme: params.theme ?? 'dark',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: params.displayName,
        ...(params.activeOrgId !== undefined ? { activeOrgId: params.activeOrgId } : {}),
        ...(params.theme ? { theme: params.theme } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    // Non-fatal profile mirror error (server remains authoritative for auth & RBAC)
    console.warn('Firestore profile sync skipped:', path, err instanceof Error ? err.message : String(err));
  }
}

export async function syncOrgSummaryToFirestore(params: {
  orgId: string;
  name: string;
  slug: string;
  ownerId: string;
  displayName: string;
  retentionDays: number;
}): Promise<void> {
  const orgPath = `orgs/${params.orgId}`;
  const orgRef = doc(db, 'orgs', params.orgId);
  const memberRef = doc(db, 'orgs', params.orgId, 'members', params.ownerId);
  try {
    const snap = await getDoc(orgRef);
    if (!snap.exists()) {
      // Atomic batch satisfies firestore.rules cross-document existsAfter/getAfter checks.
      const batch = writeBatch(db);
      batch.set(orgRef, {
        id: params.orgId,
        name: params.name,
        slug: params.slug,
        ownerId: params.ownerId,
        plan: 'FREE',
        retentionDays: Math.max(7, Math.min(3650, params.retentionDays)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(memberRef, {
        userId: params.ownerId,
        orgId: params.orgId,
        displayName: params.displayName,
        role: 'OWNER',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } else {
      await updateDoc(orgRef, {
        name: params.name,
        slug: params.slug,
        retentionDays: Math.max(7, Math.min(3650, params.retentionDays)),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Firestore org sync skipped:', orgPath, err instanceof Error ? err.message : String(err));
  }
}

export async function syncIncidentToFirestore(params: {
  orgId: string;
  incidentId: string;
  title: string;
  severity: string;
  service: string;
  environment: string;
  status: string;
  source: string;
  createdBy: string;
  description?: string;
}): Promise<void> {
  const path = `orgs/${params.orgId}/incidents/${params.incidentId}`;
  const ref = doc(db, 'orgs', params.orgId, 'incidents', params.incidentId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: params.incidentId,
        orgId: params.orgId,
        title: params.title,
        severity: params.severity,
        serviceName: params.service,
        environment: params.environment,
        status: params.status,
        source: params.source,
        description: (params.description ?? '').slice(0, 4000),
        createdBy: params.createdBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        status: params.status,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Firestore incident sync skipped:', path, err instanceof Error ? err.message : String(err));
  }
}
