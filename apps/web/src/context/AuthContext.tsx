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

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  shops: Shop[];
  selectedShopId: string;
  setSelectedShopId: (shopId: string) => void;
  analyticsShopIds: string[];
  setAnalyticsShopIds: (shopIds: string[]) => void;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  reloadShops: () => Promise<void>;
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('bmp_token'));
  const [shops, setShops] = useState<Shop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState<string>(localStorage.getItem('bmp_shop') || '');
  const [analyticsShopIds, setAnalyticsShopIdsState] = useState<string[]>(readStoredAnalyticsShopIds);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function reloadShops() {
    if (!token) {
      return;
    }

    const response = await api.get<Shop[]>('/shops');
    const allowed = response.data.filter((shop) => user?.roles.includes('System Admin') || user?.shopIds.includes(shop.id));
    setShops(allowed);

    if (allowed.length === 0) {
      setSelectedShopId('');
      localStorage.removeItem('bmp_shop');
      setAnalyticsShopIdsState([]);
      localStorage.removeItem('bmp_analytics_shops');
      return;
    }

    const hasValidSelectedShop = allowed.some((shop) => shop.id === selectedShopId);
    if (!selectedShopId || !hasValidSelectedShop) {
      const fallbackShopId = pickDefaultShopId(allowed);
      setSelectedShopId(fallbackShopId);
      localStorage.setItem('bmp_shop', fallbackShopId);
    }

    const validShopIds = new Set(allowed.map((shop) => shop.id));
    const nextAnalyticsShopIds = analyticsShopIds.filter((shopId) => validShopIds.has(shopId));
    if (nextAnalyticsShopIds.length === 0) {
      const fallbackAnalyticsShopIds =
        user?.roles.includes('System Admin') ? allowed.map((shop) => shop.id) : [pickDefaultShopId(allowed)];
      setAnalyticsShopIdsState(fallbackAnalyticsShopIds);
      localStorage.setItem('bmp_analytics_shops', JSON.stringify(fallbackAnalyticsShopIds));
    } else if (nextAnalyticsShopIds.length !== analyticsShopIds.length) {
      setAnalyticsShopIdsState(nextAnalyticsShopIds);
      localStorage.setItem('bmp_analytics_shops', JSON.stringify(nextAnalyticsShopIds));
    }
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
    const allowedShopSet = new Set(nextUser.shopIds);
    const defaultShop = await api
      .get<Shop[]>('/shops')
      .then((shopResponse) =>
        pickDefaultShopId(
          shopResponse.data.filter((shop) => nextUser.roles.includes('System Admin') || allowedShopSet.has(shop.id))
        )
      )
      .catch(() => nextUser.shopIds[0] ?? '');
    setSelectedShopId(defaultShop);
    localStorage.setItem('bmp_shop', defaultShop);
    const defaultAnalyticsShopIds =
      nextUser.roles.includes('System Admin') && nextUser.shopIds.length
        ? nextUser.shopIds
        : defaultShop
          ? [defaultShop]
          : [];
    setAnalyticsShopIdsState(defaultAnalyticsShopIds);
    localStorage.setItem('bmp_analytics_shops', JSON.stringify(defaultAnalyticsShopIds));
    message.success('Logged in successfully');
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
      setToken(null);
      setUser(null);
      setShops([]);
      setSelectedShopId('');
      setAnalyticsShopIdsState([]);
    }
  }

  useEffect(() => {
    if (!token) {
      return;
    }

    api
      .get<AuthUser>('/auth/me')
      .then((response) => {
        setUser(response.data);
        if (!selectedShopId && response.data.shopIds.length > 0) {
          api
            .get<Shop[]>('/shops')
            .then((shopResponse) => {
              const allowedShopSet = new Set(response.data.shopIds);
              const defaultShop = pickDefaultShopId(
                shopResponse.data.filter((shop) => response.data.roles.includes('System Admin') || allowedShopSet.has(shop.id))
              );
              setSelectedShopId(defaultShop);
              localStorage.setItem('bmp_shop', defaultShop);
            })
            .catch(() => {
              const fallbackShopId = response.data.shopIds[0];
              setSelectedShopId(fallbackShopId);
              localStorage.setItem('bmp_shop', fallbackShopId);
            });
        }
      })
      .catch(() => {
        localStorage.removeItem('bmp_token');
        localStorage.removeItem('bmp_shop');
        localStorage.removeItem('bmp_analytics_shops');
        setToken(null);
        setUser(null);
        setSelectedShopId('');
        setAnalyticsShopIdsState([]);
      });
  }, [token, selectedShopId]);

  useEffect(() => {
    if (!user || !token) {
      return;
    }

    reloadShops().catch(() => {
      message.error('Failed to load shops');
    });
  }, [user, token]);

  const value = useMemo(
    () => ({
      user,
      token,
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
      reloadShops
    }),
    [analyticsShopIds, user, token, shops, selectedShopId]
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
