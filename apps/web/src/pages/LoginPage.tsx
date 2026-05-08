import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Form, Input, Typography, message } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useApiHealthMonitor } from '../hooks/useApiHealthMonitor';

interface LoginForm {
  username: string;
  password: string;
}

function sanitizeLoginReturnPath(value: string | null | undefined) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/login')) {
    return null;
  }
  return trimmed;
}

function getLoginErrorMessage(error: any): string {
  const status = error?.response?.status as number | undefined;
  const messageText =
    (typeof error?.response?.data?.message === 'string' && error.response.data.message.trim()) ||
    (typeof error?.message === 'string' && error.message.trim()) ||
    '';

  if (!error?.response) {
    return getApiErrorMessage(error, 'Unable to reach server. Please try again.');
  }

  if (status === 401 || status === 403 || status === 400) {
    return messageText || 'Login failed. Please check your details.';
  }

  if (status && status >= 500) {
    return messageText || 'Server error while signing in. Please retry.';
  }

  return messageText || 'Login failed due to an unexpected error.';
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login, token } = useAuth();
  const apiHealth = useApiHealthMonitor({ enabled: true, intervalMs: 12000 });
  const [loading, setLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  const stateFrom = (location.state as { from?: { pathname?: string; search?: string } } | undefined)?.from;
  const queryFrom = new URLSearchParams(location.search).get('from');
  const from =
    sanitizeLoginReturnPath(queryFrom) ??
    sanitizeLoginReturnPath(`${stateFrom?.pathname ?? ''}${stateFrom?.search ?? ''}`) ??
    '/dashboard';

  useEffect(() => {
    if (token) {
      navigate(from, { replace: true });
    }
  }, [from, token, navigate]);

  const onFinish = async (values: LoginForm) => {
    setLoginError(null);
    setLoading(true);
    try {
      await login(values.username, values.password);
      navigate(from, { replace: true });
    } catch (error: unknown) {
      const detail = getLoginErrorMessage(error);
      setLoginError(detail);
      message.error(detail);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: 'linear-gradient(135deg, #f6fbff 0%, #fef8f2 100%)'
      }}
    >
      <Card style={{ width: 420 }}>
        <Typography.Title level={3} style={{ marginBottom: 0 }}>
          Business Management Platform
        </Typography.Title>
        <Typography.Paragraph type="secondary">Sign in to continue</Typography.Paragraph>

        {apiHealth.status === 'api_offline' ? (
          <Alert
            type="error"
            showIcon
            message="Backend Offline"
            description={apiHealth.message}
            action={
              <Button size="small" onClick={() => void apiHealth.checkNow()}>
                Retry Now
              </Button>
            }
            style={{ marginBottom: 12 }}
          />
        ) : null}

        {apiHealth.status === 'database_unavailable' ? (
          <Alert
            type="warning"
            showIcon
            message="Database Unavailable"
            description={apiHealth.message}
            action={
              <Button size="small" onClick={() => void apiHealth.checkNow()}>
                Retry Now
              </Button>
            }
            style={{ marginBottom: 12 }}
          />
        ) : null}

        {loginError ? <Alert type="error" showIcon message={loginError} style={{ marginBottom: 12 }} /> : null}

        <Form
          layout="vertical"
          onFinish={onFinish}
          onFinishFailed={({ errorFields }) => {
            const firstError = errorFields[0]?.errors?.[0] ?? 'Please enter username and password';
            setLoginError(firstError);
            message.error(firstError);
          }}
          onValuesChange={() => {
            if (loginError) {
              setLoginError(null);
            }
          }}
          initialValues={{ username: 'admin', password: 'Pass@12345' }}
        >
          <Form.Item name="username" label="Username" rules={[{ required: true }]}>
            <Input prefix={<UserOutlined />} />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true }]}>
            <Input.Password prefix={<LockOutlined />} />
          </Form.Item>
          <Button
            loading={loading}
            disabled={apiHealth.status === 'api_offline' || apiHealth.status === 'database_unavailable'}
            htmlType="submit"
            type="primary"
            block
          >
            Login
          </Button>
        </Form>
      </Card>
    </div>
  );
}
