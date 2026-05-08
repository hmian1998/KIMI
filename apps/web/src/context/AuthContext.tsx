import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { message, Modal } from 'antd';
import { api } from '../api/client';
import type { AuthUser, Shop } from '../types';

/** Decode the `exp` claim from a JWT without a library. Returns ms timestamp or null. */
function getTokenExpiryMs(token: string): number | null {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

const SESSION_WARN_BEFORE_MS = 5 * 60 * 1000; // warn 5 minutes before expiry
const SHOPS_STORAGE_KEY = 'bmp_shops_cache';

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  isRestoringSession: boolean;
  shops: Shop[];
  selectedShopId: string;
  setSelectedShopId: (shopId: string) => void;
  analyticsShopIds: string[];
  setAnalyticsShopIds: (shopIds: string[]) => void;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  reloadShops: () => Promise<void>;
  reloadUser: () => Promise<AuthUser | null>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function pickDefaultShopId(shops: Shop[]): string {
  return shops.find((shop) => shop.code === 'MAIN')?.id ?? shops[0]?.id ?? '';
}

function readStoredAnalyticsShopIds(): string[] {
  const raw = localStorage.getItem('bmp_analytics_shops');
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string' && value.trim().length > 0) : [];
  } catch {
    return [];
  }
}

function sanitizeStoredShops(value: unknown): Shop[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((entry): entry is Shop => {
    if (!entry || typeof entry !== 'object') {
      return false;
    }

    const candidate = entry as Partial<Shop>;
    return (
      typeof candidate.id === 'string' &&
      typeof candidate.code === 'string' &&
      typeof candidate.name === 'string' &&
      typeof candidate.supportsWholesalePricing === 'boolean' &&
      typeof candidate.supportsPurchasing === 'boolean' &&
      typeof candidate.supportsSales === 'boolean' &&
      typeof candidate.supportsServices === 'boolean' &&
      typeof candidate.supportsShowroom === 'boolean' &&
      typeof candidate.supportsInterShopTransfers === 'boolean' &&
      typeof candidate.maxPlatforms === 'number'
    );
  });
}

function readStoredShops(): Shop[] {
  const raw = localStorage.getItem(SHOPS_STORAGE_KEY);
  if (!raw) {
    return [];
  }

  try {
    return sanitizeStoredShops(JSON.parse(raw));
  } catch {
    return [];
  }
}

function persistStoredShops(shops: Shop[]) {
  if (!shops.length) {
    localStorage.removeItem(SHOPS_STORAGE_KEY);
    return;
  }

  localStorage.setItem(SHOPS_STORAGE_KEY, JSON.stringify(shops));
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('bmp_token'));
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(Boolean(localStorage.getItem('bmp_token')));
  const [shops, setShops] = useState<Shop[]>(readStoredShops);
  const [selectedShopId, setSelectedShopId] = useState<string>(localStorage.getItem('bmp_shop') || '');
  const [analyticsShopIds, setAnalyticsShopIdsState] = useState<string[]>(readStoredAnalyticsShopIds);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function reloadUser() {
    if (!token) {
      return null;
    }

    const response = await api.get<AuthUser>('/auth/me');
    setUser(response.data);
    return response.data;
  }

  async function loadShops(nextUserOverride?: AuthUser | null) {
    const effectiveUser = nextUserOverride ?? user;
    if (!token || !effectiveUser) {
      return [];
    }

    const response = await api.get<Shop[]>('/shops');
    const allowed = response.data.filter(
      (shop) => effectiveUser.roles.includes('System Admin') || effectiveUser.shopIds.includes(shop.id)
    );
    setShops(allowed);
    persistStoredShops(allowed);

    if (allowed.length === 0) {
      setSelectedShopId('');
      localStorage.removeItem('bmp_shop');
      setAnalyticsShopIdsState([]);
      localStorage.removeItem('bmp_analytics_shops');
      localStorage.removeItem(SHOPS_STORAGE_KEY);
      return allowed;
    }

    const storedSelectedShopId = localStorage.getItem('bmp_shop') || selectedShopId;
    const hasValidSelectedShop = allowed.some((shop) => shop.id === storedSelectedShopId);
    if (!storedSelectedShopId || !hasValidSelectedShop) {
      const fallbackShopId = pickDefaultShopId(allowed);
      setSelectedShopId(fallbackShopId);
      localStorage.setItem('bmp_shop', fallbackShopId);
    }

    const storedAnalyticsShopIds = readStoredAnalyticsShopIds();
    const validShopIds = new Set(allowed.map((shop) => shop.id));
    const nextAnalyticsShopIds = storedAnalyticsShopIds.filter((shopId) => validShopIds.has(shopId));
    if (nextAnalyticsShopIds.length === 0) {
      const fallbackAnalyticsShopIds =
        effectiveUser.roles.includes('System Admin') ? allowed.map((shop) => shop.id) : [pickDefaultShopId(allowed)];
      setAnalyticsShopIdsState(fallbackAnalyticsShopIds);
      localStorage.setItem('bmp_analytics_shops', JSON.stringify(fallbackAnalyticsShopIds));
    } else if (nextAnalyticsShopIds.length !== storedAnalyticsShopIds.length) {
      setAnalyticsShopIdsState(nextAnalyticsShopIds);
      localStorage.setItem('bmp_analytics_shops', JSON.stringify(nextAnalyticsShopIds));
    }

    return allowed;
  }

  async function reloadShops() {
    await loadShops();
  }

  function scheduleExpiryWarning(nextToken: string) {
    if (expiryTimerRef.current) {
      clearTimeout(expiryTimerRef.current);
    }
    const expiryMs = getTokenExpiryMs(nextToken);
    if (!expiryMs) return;
    const warnIn = expiryMs - Date.now() - SESSION_WARN_BEFORE_MS;
    if (warnIn <= 0) return;
    expiryTimerRef.current = setTimeout(() => {
      Modal.warning({
        title: 'Session expiring soon',
        content: 'Your session will expire in 5 minutes. Please save your work and log in again.',
        okText: 'OK'
      });
    }, warnIn);
  }

  async function login(username: string, password: string) {
    setIsRestoringSession(true);
    const response = await api.post<{ token: string; user: AuthUser }>('/auth/login', {
      username: username.trim(),
      password
    });

    const nextToken = response.data.token;
    const nextUser = response.data.user;

    if (!nextToken || !nextUser) {
      throw new Error('Invalid login response from server');
    }

    localStorage.setItem('bmp_token', nextToken);
    setToken(nextToken);
    setUser(nextUser);
    scheduleExpiryWarning(nextToken);
    try {
      await loadShops(nextUser);
      message.success('Logged in successfully');
    } finally {
      setIsRestoringSession(false);
    }
  }

  async function logout() {
    if (expiryTimerRef.current) {
      clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }
    try {
      if (token) {
        await api.post('/auth/logout');
      }
    } finally {
      localStorage.removeItem('bmp_token');
      localStorage.removeItem('bmp_shop');
      localStorage.removeItem('bmp_analytics_shops');
      localStorage.removeItem(SHOPS_STORAGE_KEY);
      setToken(null);
      setUser(null);
      setShops([]);
      setSelectedShopId('');
      setAnalyticsShopIdsState([]);
      setIsRestoringSession(false);
    }
  }

  useEffect(() => {
    if (!token) {
      setIsRestoringSession(false);
      return;
    }

    let cancelled = false;
    setIsRestoringSession(true);

    reloadUser()
      .then((nextUser) => {
        if (!nextUser || cancelled) {
          return;
        }
        return loadShops(nextUser);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        localStorage.removeItem('bmp_token');
        localStorage.removeItem('bmp_shop');
        localStorage.removeItem('bmp_analytics_shops');
        localStorage.removeItem(SHOPS_STORAGE_KEY);
        setToken(null);
        setUser(null);
        setSelectedShopId('');
        setAnalyticsShopIdsState([]);
        setShops([]);
      })
      .finally(() => {
        if (!cancelled) {
          setIsRestoringSession(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const value = useMemo(
    () => ({
      user,
      token,
      isRestoringSession,
      shops,
      selectedShopId,
      setSelectedShopId: (shopId: string) => {
        setSelectedShopId(shopId);
        localStorage.setItem('bmp_shop', shopId);
      },
      analyticsShopIds,
      setAnalyticsShopIds: (shopIds: string[]) => {
        const nextShopIds = Array.from(new Set(shopIds.filter(Boolean)));
        setAnalyticsShopIdsState(nextShopIds);
        localStorage.setItem('bmp_analytics_shops', JSON.stringify(nextShopIds));
      },
      login,
      logout,
      reloadShops,
      reloadUser
    }),
    [analyticsShopIds, isRestoringSession, user, token, shops, selectedShopId]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return context;
}
