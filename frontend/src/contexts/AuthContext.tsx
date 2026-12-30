import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { api, registerTokenGetter, setActiveOrgId } from '../api/client';
import {
  auth,
  googleProvider,
  syncOrgSummaryToFirestore,
  testFirestoreConnection,
  upsertUserProfile,
} from '../lib/firebase';
import type { MeResponse } from '../types/saas';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  me: MeResponse | null;
  loadingMe: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  refreshMe: () => Promise<void>;
  switchOrg: (orgId: string) => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadingMe, setLoadingMe] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    void testFirestoreConnection();
    registerTokenGetter(async () => {
      const current = auth.currentUser;
      if (!current) return null;
      return current.getIdToken();
    });
  }, []);

  const fetchMe = useCallback(async (firebaseUser: User) => {
    setLoadingMe(true);
    setAuthError(null);
    try {
      const data = await api.get<MeResponse>('/api/me');
      setMe(data);
      setActiveOrgId(data.organization.id);
      const currentTheme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
      void upsertUserProfile({
        uid: firebaseUser.uid,
        email: firebaseUser.email ?? data.user.email,
        displayName: firebaseUser.displayName ?? data.user.display_name,
        activeOrgId: data.organization.id,
        theme: currentTheme,
      }).catch(() => {});
      void syncOrgSummaryToFirestore({
        orgId: data.organization.id,
        name: data.organization.name,
        slug: data.organization.slug,
        ownerId: data.organization.owner_id,
        displayName: firebaseUser.displayName ?? data.user.display_name,
        retentionDays: data.organization.retention_days,
      });
    } catch (err) {
      // Default-deny: clear stale profile/role if /api/me fails so UI never grants unintended permissions.
      setMe(null);
      setAuthError(err instanceof Error ? err.message : 'Failed to load workspace profile.');
    } finally {
      setLoadingMe(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        void fetchMe(firebaseUser);
      } else {
        setMe(null);
        setActiveOrgId(null);
      }
    });
    return () => unsub();
  }, [fetchMe]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await fetchMe(cred.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      setAuthError(msg);
      throw err;
    }
  }, [fetchMe]);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setMe(null);
    setAuthError(null);
    setActiveOrgId(null);
  }, []);

  const refreshMe = useCallback(async () => {
    if (auth.currentUser) {
      await fetchMe(auth.currentUser);
    }
  }, [fetchMe]);

  const switchOrg = useCallback(
    async (orgId: string) => {
      setActiveOrgId(orgId);
      if (auth.currentUser) {
        await fetchMe(auth.currentUser);
      }
    },
    [fetchMe],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        me,
        loadingMe,
        authError,
        signInWithGoogle,
        signOutUser,
        refreshMe,
        switchOrg,
        clearError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
