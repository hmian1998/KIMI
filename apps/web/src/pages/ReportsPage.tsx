import { Suspense, lazy } from 'react';
import { Card, Typography } from 'antd';

const ReportsPageContent = lazy(() => import('./ReportsPageContent'));

export function ReportsPage() {
  return (
    <Suspense
      fallback={
        <Card>
          <Typography.Text type="secondary">Loading reports workspace…</Typography.Text>
        </Card>
      }
    >
      <ReportsPageContent />
    </Suspense>
  );
}
