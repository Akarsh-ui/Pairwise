import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  signInWithGooglePopup,
  signOutFirebase,
} from '../lib/firebase';
import type { PublicUser, UserRole } from '../lib/types';

interface PendingGoogleOnboarding {
  email: string;
  name: string;
  idToken: string;
}

interface AuthContextValue {
  user: PublicUser | null;
  loading: boolean;
  pendingGoogle: PendingGoogleOnboarding | null;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (params: {
    name: string;
    email: string;
    password: string;
    confirmPassword: string;
    role: UserRole;
    acceptedTerms: boolean;
  }) => Promise<void>;
  startGoogleSignIn: () => Promise<'signed_in' | 'needs_role'>;
  completeGoogleRoleSelection: (role: UserRole, name?: string) => Promise<void>;
  cancelGoogleOnboarding: () => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  apiFetch: <T = unknown>(
    path: string,
    init?: RequestInit,
  ) => Promise<T>;
  getSocketToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingGoogle, setPendingGoogle] =
    useState<PendingGoogleOnboarding | null>(null);

  // Custom email/password JWT stored strictly in JS memory (never localStorage).
  const memoryTokenRef = useRef<string | null>(null);
  const authModeRef = useRef<'custom' | 'firebase' | null>(null);

  const getSocketToken = useCallback(async (): Promise<string | null> => {
    if (authModeRef.current === 'custom' && memoryTokenRef.current) {
      return memoryTokenRef.current;
    }
    const fbUser = auth.currentUser;
    if (fbUser) {
      return fbUser.getIdToken();
    }
    return memoryTokenRef.current;
  }, []);

  const apiFetch = useCallback(
    async <T = unknown,>(path: string, init: RequestInit = {}): Promise<T> => {
      const token = await getSocketToken();
      const headers = new Headers(init.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(path, { ...init, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : `Request failed (${res.status})`,
        );
      }
      return data as T;
    },
    [getSocketToken],
  );

  const syncFirebaseUser = useCallback(
    async (idToken: string): Promise<'signed_in' | 'needs_role'> => {
      const res = await fetch('/api/auth/google-sync', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not sign in with Google.');
      }
      if (data.needsRoleSelection) {
        setPendingGoogle({
          email: data.email,
          name: data.name,
          idToken,
        });
        setUser(null);
        return 'needs_role';
      }
      authModeRef.current = 'firebase';
      memoryTokenRef.current = null;
      setPendingGoogle(null);
      setUser(data.user);
      return 'signed_in';
    },
    [],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (authModeRef.current === 'custom' && memoryTokenRef.current) {
        setLoading(false);
        return;
      }
      if (!fbUser) {
        if (authModeRef.current === 'firebase') {
          authModeRef.current = null;
          setUser(null);
        }
        setLoading(false);
        return;
      }
      try {
        const token = await fbUser.getIdToken();
        await syncFirebaseUser(token);
      } catch (err) {
        console.error('Firebase session restore failed:', err);
        setUser(null);
      } finally {
        setLoading(false);
      }
    });
    return () => unsub();
  }, [syncFirebaseUser]);

  const refreshUser = useCallback(async () => {
    const token = await getSocketToken();
    if (!token) return;
    const data = await apiFetch<{ user: PublicUser }>('/api/auth/me');
    setUser(data.user);
  }, [apiFetch, getSocketToken]);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || 'Invalid email or password.');
    }
    memoryTokenRef.current = data.token;
    authModeRef.current = 'custom';
    setPendingGoogle(null);
    setUser(data.user);
  }, []);

  const registerWithEmail = useCallback(
    async (params: {
      name: string;
      email: string;
      password: string;
      confirmPassword: string;
      role: UserRole;
      acceptedTerms: boolean;
    }) => {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Registration failed.');
      }
      memoryTokenRef.current = data.token;
      authModeRef.current = 'custom';
      setPendingGoogle(null);
      setUser(data.user);
    },
    [],
  );

  const startGoogleSignIn = useCallback(async () => {
    const cred = await signInWithGooglePopup();
    const idToken = await cred.user.getIdToken();
    return syncFirebaseUser(idToken);
  }, [syncFirebaseUser]);

  const completeGoogleRoleSelection = useCallback(
    async (role: UserRole, name?: string) => {
      const fbUser = auth.currentUser;
      const token = fbUser ? await fbUser.getIdToken() : pendingGoogle?.idToken;
      if (!token) {
        throw new Error('Google sign-in expired. Please try again.');
      }
      const res = await fetch('/api/auth/google-sync', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role, name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not finish account setup.');
      }
      authModeRef.current = 'firebase';
      memoryTokenRef.current = null;
      setPendingGoogle(null);
      setUser(data.user);
    },
    [pendingGoogle],
  );

  const cancelGoogleOnboarding = useCallback(async () => {
    setPendingGoogle(null);
    await signOutFirebase().catch(() => undefined);
  }, []);

  const logout = useCallback(async () => {
    memoryTokenRef.current = null;
    authModeRef.current = null;
    setPendingGoogle(null);
    setUser(null);
    if (auth.currentUser) {
      await signOutFirebase().catch(() => undefined);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        pendingGoogle,
        loginWithEmail,
        registerWithEmail,
        startGoogleSignIn,
        completeGoogleRoleSelection,
        cancelGoogleOnboarding,
        logout,
        refreshUser,
        apiFetch,
        getSocketToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
