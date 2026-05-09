import { Alert, Button, Card, Space, Typography } from 'antd';
import type { ErrorInfo, ReactNode } from 'react';
import { Component } from 'react';

interface AppCrashBoundaryProps {
  children: ReactNode;
}

interface AppCrashBoundaryState {
  hasError: boolean;
  errorName?: string;
  errorMessage?: string;
  errorStack?: string;
  componentStack?: string;
}

const STALE_DEPLOYMENT_RELOAD_KEY = 'bmp_stale_deployment_auto_reload';
const STALE_DEPLOYMENT_RELOAD_WINDOW_MS = 5 * 60 * 1000;

function isStaleDeploymentError(error: Error) {
  const errorText = `${error.name || ''} ${error.message || ''}`.toLowerCase();
  return (
    errorText.includes('chunkloaderror') ||
    errorText.includes('loading chunk') ||
    errorText.includes('failed to fetch dynamically imported module') ||
    errorText.includes('error loading dynamically imported module') ||
    errorText.includes('importing a module script failed') ||
    errorText.includes('css_chunk_load_failed')
  );
}

function shouldAutoReloadForStaleDeployment() {
  try {
    const raw = sessionStorage.getItem(STALE_DEPLOYMENT_RELOAD_KEY);
    const now = Date.now();
    const path = `${window.location.pathname}${window.location.search}`;
    if (raw) {
      const previous = JSON.parse(raw) as { at?: number; path?: string };
      if (previous.path === path && typeof previous.at === 'number' && now - previous.at < STALE_DEPLOYMENT_RELOAD_WINDOW_MS) {
        return false;
      }
    }
    sessionStorage.setItem(STALE_DEPLOYMENT_RELOAD_KEY, JSON.stringify({ at: now, path }));
    return true;
  } catch {
    return false;
  }
}

export class AppCrashBoundary extends Component<AppCrashBoundaryProps, AppCrashBoundaryState> {
  state: AppCrashBoundaryState = {
    hasError: false
  };

  static getDerivedStateFromError(error: Error): AppCrashBoundaryState {
    return {
      hasError: true,
      errorName: error.name || 'Error',
      errorMessage: error.message || 'Unknown application error',
      errorStack: error.stack
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Application crash boundary caught an error', error, errorInfo);
    const diagnostic = {
      name: error.name || 'Error',
      message: error.message || 'Unknown application error',
      stack: error.stack,
      componentStack: errorInfo.componentStack,
      path: `${window.location.pathname}${window.location.search}`,
      capturedAt: new Date().toISOString()
    };
    try {
      localStorage.setItem('bmp_last_crash_diagnostic', JSON.stringify(diagnostic, null, 2));
    } catch {
      // Ignore storage failures; the on-screen diagnostic is still available.
    }
    this.setState({
      errorName: diagnostic.name,
      errorMessage: diagnostic.message,
      errorStack: diagnostic.stack,
      componentStack: diagnostic.componentStack
    });
    if (isStaleDeploymentError(error) && shouldAutoReloadForStaleDeployment()) {
      window.setTimeout(() => window.location.reload(), 250);
    }
  }

  handleReload = () => {
    sessionStorage.removeItem(STALE_DEPLOYMENT_RELOAD_KEY);
    window.location.reload();
  };

  handleResetSession = () => {
    sessionStorage.removeItem(STALE_DEPLOYMENT_RELOAD_KEY);
    localStorage.removeItem('bmp_token');
    localStorage.removeItem('bmp_shop');
    localStorage.removeItem('bmp_analytics_shops');
    localStorage.removeItem('bmp_shops_cache');
    window.location.assign('/login');
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const diagnosticText = [
      `${this.state.errorName ?? 'Error'}: ${this.state.errorMessage ?? 'Unknown application error'}`,
      this.state.errorStack,
      this.state.componentStack ? `Component stack:\n${this.state.componentStack}` : null
    ]
      .filter(Boolean)
      .join('\n\n');

    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: 'linear-gradient(180deg, #f7faf9 0%, #eef4f2 100%)'
        }}
      >
        <Card style={{ maxWidth: 560, width: '100%' }}>
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <div>
              <Typography.Title level={3} style={{ marginBottom: 8 }}>
                We hit a loading problem
              </Typography.Title>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                The page did not finish loading correctly. This usually happens after a fresh deployment or a stale saved session.
              </Typography.Paragraph>
            </div>
            <Alert
              type="warning"
              showIcon
              message="Recovery options"
              description="Start with Reload Page. If that still loops, use Reset Session and sign in again."
            />
            {this.state.errorMessage ? (
              <Alert
                type="error"
                showIcon
                message={`${this.state.errorName ?? 'Error'}: ${this.state.errorMessage}`}
                description="This technical detail is also saved in localStorage as bmp_last_crash_diagnostic for admin support."
              />
            ) : null}
            {diagnosticText ? (
              <pre
                style={{
                  maxHeight: 180,
                  overflow: 'auto',
                  margin: 0,
                  padding: 12,
                  borderRadius: 8,
                  background: '#0f172a',
                  color: '#dbeafe',
                  fontSize: 12,
                  whiteSpace: 'pre-wrap'
                }}
              >
                {diagnosticText}
              </pre>
            ) : null}
            <Space wrap>
              <Button type="primary" onClick={this.handleReload}>
                Reload Page
              </Button>
              <Button onClick={this.handleResetSession}>Reset Session</Button>
            </Space>
          </Space>
        </Card>
      </div>
    );
  }
}
