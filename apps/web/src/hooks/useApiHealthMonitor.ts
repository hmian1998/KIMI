import { message } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { probeApiHealth, type ApiHealthSnapshot } from '../api/client';

interface UseApiHealthMonitorOptions {
  enabled?: boolean;
  intervalMs?: number;
  notifyOnRecovery?: boolean;
}

const DEFAULT_HEALTH_STATE: ApiHealthSnapshot = {
  status: 'checking',
  message: 'Checking server connection…',
  checkedAt: Date.now(),
  retrying: false
};

export function useApiHealthMonitor(options: UseApiHealthMonitorOptions = {}) {
  const { enabled = true, intervalMs = 15000, notifyOnRecovery = false } = options;
  const [health, setHealth] = useState<ApiHealthSnapshot>(DEFAULT_HEALTH_STATE);
  const lastStatusRef = useRef<ApiHealthSnapshot['status']>('checking');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runCheck = useCallback(async () => {
    if (!enabled) {
      return;
    }

    const snapshot = await probeApiHealth();
    if (!mountedRef.current) {
      return;
    }

    if (
      notifyOnRecovery &&
      lastStatusRef.current !== 'healthy' &&
      snapshot.status === 'healthy'
    ) {
      message.success('Server connection restored.');
    }

    lastStatusRef.current = snapshot.status;
    setHealth(snapshot);
  }, [enabled, notifyOnRecovery]);

  useEffect(() => {
    if (!enabled) {
      setHealth(DEFAULT_HEALTH_STATE);
      lastStatusRef.current = 'checking';
      return;
    }

    void runCheck();
    const intervalId = window.setInterval(() => {
      void runCheck();
    }, intervalMs);

    const handleOnline = () => {
      void runCheck();
    };

    const handleOffline = () => {
      const snapshot: ApiHealthSnapshot = {
        status: 'api_offline',
        message: 'This device looks offline. Retrying server connection automatically.',
        checkedAt: Date.now(),
        retrying: true
      };
      lastStatusRef.current = snapshot.status;
      setHealth(snapshot);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [enabled, intervalMs, runCheck]);

  return {
    ...health,
    checkNow: runCheck
  };
}
