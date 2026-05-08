import axios from 'axios';

const configuredBaseUrl = import.meta.env.VITE_API_URL?.trim();

function resolveApiBaseUrl() {
  if (configuredBaseUrl && (configuredBaseUrl.startsWith('http://') || configuredBaseUrl.startsWith('https://'))) {
    return configuredBaseUrl;
  }

  // In local/LAN usage we prefer talking to the API directly instead of relying
  // on the web server to proxy `/api`, which keeps login and health checks
  // working even when the app is served over LAN via preview or another static host.
  if (typeof window !== 'undefined' && (import.meta.env.DEV || !configuredBaseUrl || configuredBaseUrl.length === 0)) {
    const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
    // Force IPv4 for localhost because browsers may resolve `localhost` to `::1`
    // while the local API is commonly bound only on IPv4 during local setups.
    const hostname = window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname || '127.0.0.1';
    return `${protocol}//${hostname}:4310/api`;
  }

  return configuredBaseUrl && configuredBaseUrl.length > 0 ? configuredBaseUrl : '/api';
}

export const apiBaseUrl = resolveApiBaseUrl();

export function buildApiUrl(path: string) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (apiBaseUrl.startsWith('http://') || apiBaseUrl.startsWith('https://')) {
    return `${apiBaseUrl}${normalizedPath}`;
  }
  return `${window.location.origin}${apiBaseUrl}${normalizedPath}`;
}

export const api = axios.create({
  baseURL: apiBaseUrl,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json'
  }
});

interface ApiHealthResponsePayload {
  ok?: boolean;
  api?: {
    ok?: boolean;
    status?: string;
  };
  database?: {
    ok?: boolean;
    status?: string;
    message?: string;
  };
  checkedAt?: string;
  message?: string;
}

export type ApiHealthStatus = 'checking' | 'healthy' | 'api_offline' | 'database_unavailable';

export interface ApiHealthSnapshot {
  status: ApiHealthStatus;
  message: string;
  checkedAt: number;
  retrying: boolean;
}

function extractMessageFromResponseData(data: unknown): string | null {
  if (typeof data === 'string') {
    const trimmed = data.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (!data || typeof data !== 'object') {
    return null;
  }

  const payload = data as Record<string, unknown>;

  if (typeof payload.message === 'string' && payload.message.trim().length > 0) {
    return payload.message.trim();
  }

  if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
    return payload.error.trim();
  }

  if (payload.error && typeof payload.error === 'object') {
    const nestedError = payload.error as Record<string, unknown>;
    if (typeof nestedError.message === 'string' && nestedError.message.trim().length > 0) {
      return nestedError.message.trim();
    }
  }

  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    const firstError = payload.errors.find(
      (entry): entry is { message?: unknown } => Boolean(entry) && typeof entry === 'object'
    );
    if (firstError && typeof firstError.message === 'string' && firstError.message.trim().length > 0) {
      return firstError.message.trim();
    }
  }

  return null;
}

export function getApiErrorMessage(error: unknown, fallback = 'Request failed. Please retry.'): string {
  if (axios.isAxiosError(error)) {
    const detail = extractMessageFromResponseData(error.response?.data);
    if (detail) {
      return detail;
    }

    if (error.code === 'ECONNABORTED') {
      return 'Server is taking too long to respond. Please retry.';
    }

    if (error.response?.status === 503) {
      return 'Database unavailable. Backend is reachable, but the database is not responding.';
    }

    if (error.code === 'ERR_NETWORK' || !error.response) {
      return 'Unable to reach server. Please check connection and try again.';
    }

    if (typeof error.message === 'string') {
      const trimmed = error.message.trim();
      const normalized = trimmed.toLowerCase();
      if (normalized === 'request failed') {
        return 'Unable to complete the request. Please refresh once and try again.';
      }

      if (trimmed.length > 0 && !normalized.includes('status code')) {
        return trimmed;
      }
    }
  } else if (error instanceof Error) {
    const trimmed = error.message.trim();
    if (trimmed.length > 0) {
      if (trimmed.toLowerCase() === 'request failed') {
        return 'Unable to complete the request. Please refresh once and try again.';
      }
      return trimmed;
    }
  }

  return fallback;
}

export async function probeApiHealth(): Promise<ApiHealthSnapshot> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'api_offline',
      message: 'This device looks offline. Retrying server connection automatically.',
      checkedAt: Date.now(),
      retrying: true
    };
  }

  try {
    const response = await axios.get<ApiHealthResponsePayload>(buildApiUrl('/health'), {
      timeout: 4000,
      headers: {
        'Cache-Control': 'no-cache'
      }
    });

    if (response.data?.database?.ok === false) {
      return {
        status: 'database_unavailable',
        message:
          response.data.database.message?.trim() ||
          'Database unavailable. Backend is reachable, but the database is not responding.',
        checkedAt: Date.now(),
        retrying: true
      };
    }

    return {
      status: 'healthy',
      message: 'Server connection is healthy.',
      checkedAt: Date.now(),
      retrying: false
    };
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 503) {
      return {
        status: 'database_unavailable',
        message:
          extractMessageFromResponseData(error.response?.data) ||
          'Database unavailable. Backend is reachable, but the database is not responding.',
        checkedAt: Date.now(),
        retrying: true
      };
    }

    return {
      status: 'api_offline',
      message: getApiErrorMessage(error, 'Backend offline. Retrying server connection automatically.'),
      checkedAt: Date.now(),
      retrying: true
    };
  }
}

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('bmp_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const detailedMessage = getApiErrorMessage(error, 'Request failed');
    if (detailedMessage) {
      (error as Error).message = detailedMessage;
    }

    const status = error?.response?.status as number | undefined;
    const requestUrl = String(error?.config?.url ?? '');
    const isLoginAttempt = requestUrl.includes('/auth/login');

    // If session is missing/expired, force re-auth to avoid stale UIs that keep polling.
    if (status === 401 && !isLoginAttempt) {
      localStorage.removeItem('bmp_token');
      localStorage.removeItem('bmp_shop');
      if (window.location.pathname !== '/login') {
        window.location.assign('/login');
      }
    }

    return Promise.reject(error);
  }
);
