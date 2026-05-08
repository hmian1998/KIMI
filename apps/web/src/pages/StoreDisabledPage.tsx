import { Alert, Card, Typography } from 'antd';

export function StoreDisabledPage() {
  return (
    <div style={{ padding: 24, maxWidth: 720, margin: '0 auto' }}>
      <Card>
        <Typography.Title level={3}>Online Shop Temporarily Disabled</Typography.Title>
        <Typography.Paragraph type="secondary">
          The internal online shop is turned off for now. We can bring it back later once the next workflow pass is ready.
        </Typography.Paragraph>
        <Alert
          type="info"
          showIcon
          message="Store access is paused"
          description="Use the main ERP modules for sales, services, purchases, and reporting. This storefront route is intentionally unavailable right now."
        />
      </Card>
    </div>
  );
}
