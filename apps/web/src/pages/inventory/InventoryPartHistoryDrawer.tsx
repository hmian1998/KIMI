import { Button, Card, Col, Drawer, Empty, Row, Space, Table, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';

interface SelectedPartRecord {
  id: string;
  isArchived?: boolean;
}

interface PartHistoryCombinedLink {
  shopId: string;
  shopCode: string;
  shopName: string;
  partId: string;
  code: string;
  uniquePartId: string;
  name: string;
  categoryName: string;
  quantity: number;
  reserved: number;
  purchasePrice: number;
  salePrice: number;
  wholesalePrice: number;
  shelf?: string | null;
  masterSyncDate?: string | null;
  updatedAt: string;
  isCurrent?: boolean;
}

interface Props {
  open: boolean;
  loading: boolean;
  selectedHistory: {
    part: {
      id: string;
      code: string;
      name: string;
      uniquePartId?: string | null;
      categoryName: string;
      reorderLevel: number;
      purchasePrice: number;
      salePrice: number;
      wholesalePrice: number;
      applicableModels?: string[];
      description?: string | null;
    };
    stock: {
      quantity: number;
      reserved: number;
      shelf?: string | null;
    };
    summary: {
      totalInQuantity: number;
      totalOutQuantity: number;
      lastInAt?: string | null;
      lastOutAt?: string | null;
    };
    combinedLinks: PartHistoryCombinedLink[];
    inbound: any[];
    outbound: any[];
  } | null;
  selectedPartRecord: SelectedPartRecord | null;
  isSystemAdmin: boolean;
  isMainStoreMaster: boolean;
  supportsWholesalePricing: boolean;
  onClose: () => void;
  onUnarchive: () => void;
  onRequestDelete: () => void;
  formatShelf: (value?: string | null) => string;
  formatApplicableModels: (values?: string[]) => string;
  formatDateTime: (value?: string | null) => string;
  renderHistoryColumn: (
    title: string,
    direction: 'IN' | 'OUT',
    entries: any[],
    emptyDescription: string
  ) => ReactNode;
}

export default function InventoryPartHistoryDrawer({
  open,
  loading,
  selectedHistory,
  selectedPartRecord,
  isSystemAdmin,
  isMainStoreMaster,
  supportsWholesalePricing,
  onClose,
  onUnarchive,
  onRequestDelete,
  formatShelf,
  formatApplicableModels,
  formatDateTime,
  renderHistoryColumn
}: Props) {
  return (
    <Drawer
      title={selectedHistory ? `${selectedHistory.part.code} - ${selectedHistory.part.name}` : 'Product History'}
      placement="right"
      width={1320}
      open={open}
      onClose={onClose}
      className="inventory-history-drawer"
      destroyOnHidden
    >
      {loading ? (
        <Typography.Text>Loading product movement history...</Typography.Text>
      ) : selectedHistory ? (
        <div className="inventory-history-layout">
          <Card size="small" className="inventory-history-action-card">
            <div className="inventory-history-action-stack">
              <Space wrap className="inventory-history-action-bar">
                {selectedPartRecord?.isArchived ? <Tag color="volcano">ARCHIVED</Tag> : <Tag color="green">ACTIVE</Tag>}
                {selectedPartRecord?.isArchived ? (
                  isSystemAdmin ? (
                    <Button onClick={onUnarchive}>Unarchive</Button>
                  ) : (
                    <Typography.Text type="secondary">Only System Admin can unarchive archived products.</Typography.Text>
                  )
                ) : isMainStoreMaster && selectedPartRecord ? (
                  <Button danger onClick={onRequestDelete}>
                    Request Delete / Archive
                  </Button>
                ) : (
                  <Typography.Text type="secondary">Delete requests are available only in MAIN Store.</Typography.Text>
                )}
              </Space>
              <Typography.Text type="secondary">
                If this product has stock or any history, admin approval will archive it instead of deleting it.
              </Typography.Text>
            </div>
          </Card>
          <Card className="inventory-history-summary-card">
            <div className="inventory-history-summary-grid">
              <div>
                <label>Combined Part ID</label>
                <div>{selectedHistory.part.uniquePartId}</div>
              </div>
              <div>
                <label>Category</label>
                <div>{selectedHistory.part.categoryName}</div>
              </div>
              <div>
                <label>Current Stock</label>
                <div>{selectedHistory.stock.quantity}</div>
              </div>
              <div>
                <label>Reserved</label>
                <div>{selectedHistory.stock.reserved}</div>
              </div>
              <div>
                <label>Shelf</label>
                <div>{formatShelf(selectedHistory.stock.shelf)}</div>
              </div>
              <div>
                <label>Reorder Level</label>
                <div>{selectedHistory.part.reorderLevel}</div>
              </div>
              <div>
                <label>Purchase Price</label>
                <div>{selectedHistory.part.purchasePrice.toFixed(2)}</div>
              </div>
              <div>
                <label>Retail Price</label>
                <div>{selectedHistory.part.salePrice.toFixed(2)}</div>
              </div>
              {supportsWholesalePricing ? (
                <div>
                  <label>Wholesale Price</label>
                  <div>{selectedHistory.part.wholesalePrice.toFixed(2)}</div>
                </div>
              ) : null}
              <div>
                <label>Applicable Models</label>
                <div>{formatApplicableModels(selectedHistory.part.applicableModels)}</div>
              </div>
              <div>
                <label>Total In</label>
                <div>{selectedHistory.summary.totalInQuantity}</div>
              </div>
              <div>
                <label>Total Out</label>
                <div>{selectedHistory.summary.totalOutQuantity}</div>
              </div>
              <div>
                <label>Last In</label>
                <div>{formatDateTime(selectedHistory.summary.lastInAt)}</div>
              </div>
              <div>
                <label>Last Out</label>
                <div>{formatDateTime(selectedHistory.summary.lastOutAt)}</div>
              </div>
            </div>
            {selectedHistory.part.description ? (
              <div className="inventory-history-description">
                <label>Description</label>
                <div>{selectedHistory.part.description}</div>
              </div>
            ) : null}
          </Card>

          <Card
            className="inventory-history-summary-card"
            title={`Combined Links (${selectedHistory.combinedLinks.length})`}
            extra={<Typography.Text type="secondary">Same Combined Part ID across accessible shops</Typography.Text>}
          >
            <Table
              rowKey="partId"
              size="small"
              pagination={false}
              scroll={{ x: 'max-content' }}
              dataSource={selectedHistory.combinedLinks}
              columns={[
                {
                  title: 'Shop',
                  render: (_, row: PartHistoryCombinedLink) => (
                    <Space wrap size={6}>
                      <Tag color={row.isCurrent ? 'green' : 'blue'}>{row.shopCode}</Tag>
                      <Typography.Text strong>{row.shopName}</Typography.Text>
                      {row.isCurrent ? <Tag color="gold">Current</Tag> : null}
                    </Space>
                  )
                },
                {
                  title: 'Part',
                  render: (_, row: PartHistoryCombinedLink) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{row.code}</Typography.Text>
                      <Typography.Text>{row.name}</Typography.Text>
                      <Typography.Text type="secondary">Combined {row.uniquePartId}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Category',
                  dataIndex: 'categoryName'
                },
                {
                  title: 'Stock',
                  render: (_, row: PartHistoryCombinedLink) => (
                    <Space wrap size={6}>
                      <Tag color={row.quantity > 0 ? 'green' : 'default'}>Qty {row.quantity}</Tag>
                      <Tag color={row.reserved > 0 ? 'gold' : 'default'}>Reserved {row.reserved}</Tag>
                    </Space>
                  )
                },
                {
                  title: 'Prices',
                  render: (_, row: PartHistoryCombinedLink) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text>Purchase {row.purchasePrice.toFixed(2)}</Typography.Text>
                      <Typography.Text>Retail {row.salePrice.toFixed(2)}</Typography.Text>
                      {supportsWholesalePricing ? <Typography.Text type="secondary">Wholesale {row.wholesalePrice.toFixed(2)}</Typography.Text> : null}
                    </Space>
                  )
                },
                {
                  title: 'Shelf',
                  render: (_, row: PartHistoryCombinedLink) => formatShelf(row.shelf)
                },
                {
                  title: 'Last Sync',
                  render: (_, row: PartHistoryCombinedLink) => formatDateTime(row.masterSyncDate)
                },
                {
                  title: 'Updated',
                  render: (_, row: PartHistoryCombinedLink) => formatDateTime(row.updatedAt)
                }
              ]}
            />
          </Card>

          <Row gutter={16} className="inventory-history-columns">
            <Col xs={24} xl={12}>
              {renderHistoryColumn('Stock In History', 'IN', selectedHistory.inbound, 'No inbound movement recorded for this product yet.')}
            </Col>
            <Col xs={24} xl={12}>
              {renderHistoryColumn('Stock Out History', 'OUT', selectedHistory.outbound, 'No outbound movement recorded for this product yet.')}
            </Col>
          </Row>
        </div>
      ) : (
        <Empty description="Select a product to view its movement history." />
      )}
    </Drawer>
  );
}
