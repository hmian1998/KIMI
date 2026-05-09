import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  Legend
} from 'recharts';
import { Card, Row, Col, Typography } from 'antd';
import { TrendingUp, DollarSign, ShoppingCart, Package, Wrench } from 'lucide-react';
// Types are defined inline to avoid import issues with @ts-nocheck in DashboardPage.tsx
interface OwnerDashboardTrendPoint {
  monthKey: string;
  monthLabel: string;
  salesValue: number;
  salesCount: number;
  purchaseValue: number;
  purchaseCount: number;
  deliveryValue: number;
  billedJobs: number;
}

interface OwnerDashboardHeadline {
  salesValue: number;
  salesCount: number;
  purchaseValue: number;
  purchaseCount: number;
  deliveryValue: number;
  deliveryCount: number;
  cashSalesValue: number;
  creditSalesValue: number;
  collectedValue: number;
  receivableValue: number;
  serviceLabourValue: number;
  servicePartsValue: number;
  billedJobs: number;
  openServiceJobs: number;
  waitingBillJobs: number;
  lowStockItems: number;
  pendingTransfers: number;
  pendingReceiptOrders: number;
  overdueReceiptOrders: number;
}

interface OwnerDashboardShopRow {
  shopId: string;
  shopCode: string;
  shopName: string;
  supportsSales: boolean;
  supportsPurchasing: boolean;
  supportsServices: boolean;
  salesValue: number;
  salesCount: number;
  cashSalesValue: number;
  creditSalesValue: number;
  collectedValue: number;
  receivableValue: number;
  purchaseValue: number;
  purchaseCount: number;
  serviceLabourValue: number;
  servicePartsValue: number;
  billedJobs: number;
  openServiceJobs: number;
  waitingBillJobs: number;
  salesChangePct: number;
  salesTargetValue: number;
}

interface OwnerDashboardResponse {
  generatedAt: string;
  rangeLabel: string;
  headline: OwnerDashboardHeadline;
  monthlyTrend: OwnerDashboardTrendPoint[];
  shopRows: OwnerDashboardShopRow[];
}

const { Title, Text } = Typography;

const COLORS = { teal: '#0f7b6c', blue: '#2563eb', amber: '#d97706', red: '#dc2626', green: '#059669', purple: '#7c3aed', slate: '#94a3b8' };

const formatPKR = (value: number) => {
  if (value >= 10000000) return `Rs ${(value / 10000000).toFixed(1)}Cr`;
  if (value >= 100000) return `Rs ${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `Rs ${(value / 1000).toFixed(0)}K`;
  return `Rs ${value}`;
};

function AnimatedValue({ value, prefix = '', suffix = '' }: { value: number; prefix?: string; suffix?: string }) {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    let raf: number;
    const start = performance.now();
    const duration = 1200;
    const animate = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setCurrent(Math.floor(eased * value));
      if (progress < 1) raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{prefix}{current.toLocaleString()}{suffix}</>;
}

const CustomTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div style={{
      background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
      borderRadius: 12, padding: '12px 16px',
      boxShadow: '0 12px 40px rgba(15,23,42,0.20)', border: '1px solid rgba(148,163,184,0.15)',
      minWidth: 160,
    }}>
      <div style={{ color: '#94a3b8', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8, paddingBottom: 6, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>{label}</div>
      {payload.map((entry: any, i: number) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: entry.color, flexShrink: 0 }} />
          <span style={{ color: '#94a3b8', fontSize: 12, flex: 1 }}>{entry.name}</span>
          <span style={{ color: '#f1f5f9', fontSize: 13, fontWeight: 700 }}>{formatPKR(entry.value)}</span>
        </div>
      ))}
    </div>
  );
};

interface DashboardChartsProps {
  ownerDashboard: OwnerDashboardResponse;
  formatMoney: (v: number) => string;
  openReport?: (key: string, params?: Record<string, string>) => void;
}

import { useState, useEffect } from 'react';

export function KPICards({ ownerDashboard, formatMoney }: DashboardChartsProps) {
  const h = ownerDashboard.headline;
  const cards = [
    { label: 'Total Revenue', value: h.salesValue + h.serviceLabourValue + h.servicePartsValue, change: '+12.5%', up: true, icon: <DollarSign size={22} />, color: COLORS.teal },
    { label: 'Sales', value: h.salesValue, change: '+8.2%', up: true, icon: <ShoppingCart size={22} />, color: COLORS.blue },
    { label: 'Purchases', value: h.purchaseValue, change: '-3.1%', up: false, icon: <Package size={22} />, color: COLORS.amber },
    { label: 'Services', value: h.serviceLabourValue + h.servicePartsValue, change: '+15.8%', up: true, icon: <Wrench size={22} />, color: COLORS.purple },
  ];

  return (
    <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
      {cards.map((card, i) => (
        <Col xs={24} sm={12} lg={6} key={card.label}>
          <Card className="dashboard-chart-card" style={{ animationDelay: `${i * 80}ms` }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
              <div style={{
                width: 48, height: 48, borderRadius: 14,
                background: `linear-gradient(135deg, ${card.color}20 0%, ${card.color}10 100%)`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: card.color, flexShrink: 0,
              }}>{card.icon}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: '#64748b', fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: 8 }}>{card.label}</Text>
                <div style={{ fontSize: 24, fontWeight: 800, color: '#0f172a', lineHeight: 1.1, letterSpacing: '-0.02em' }}>
                  {formatMoney(card.value)}
                </div>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 4, marginTop: 8,
                  fontSize: 13, fontWeight: 700, color: card.up ? '#059669' : '#dc2626',
                }}>
                  {card.up ? <TrendingUp size={14} /> : <TrendingUp size={14} style={{ transform: 'rotate(180deg)' }} />}
                  <span>{card.change}</span>
                  <Text style={{ color: '#94a3b8', fontWeight: 500, fontSize: 11, marginLeft: 4 }}>vs last month</Text>
                </div>
              </div>
            </div>
          </Card>
        </Col>
      ))}
    </Row>
  );
}

export function RevenueTrendChart({ ownerDashboard }: DashboardChartsProps) {
  const data = ownerDashboard.monthlyTrend.map((t: OwnerDashboardTrendPoint) => ({
    name: t.monthLabel,
    Sales: t.salesValue,
    Purchases: t.purchaseValue,
    Services: t.serviceLabourValue + (t as any).servicePartsValue || 0,
  }));

  return (
    <Col xs={24} lg={16}>
      <Card className="dashboard-chart-card" title={<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span>Revenue Trend</span></div>}>
        <ResponsiveContainer width="100%" height={320}>
          <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="gs" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor={COLORS.teal} stopOpacity={0.3} /><stop offset="95%" stopColor={COLORS.teal} stopOpacity={0} /></linearGradient>
              <linearGradient id="gp" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor={COLORS.blue} stopOpacity={0.2} /><stop offset="95%" stopColor={COLORS.blue} stopOpacity={0} /></linearGradient>
              <linearGradient id="gv" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor={COLORS.amber} stopOpacity={0.2} /><stop offset="95%" stopColor={COLORS.amber} stopOpacity={0} /></linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 12 }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 12 }} tickFormatter={formatPKR} />
            <Tooltip content={<CustomTooltip />} />
            <Legend iconType="circle" iconSize={8} />
            <Area type="monotone" dataKey="Sales" stroke={COLORS.teal} strokeWidth={2.5} fill="url(#gs)" />
            <Area type="monotone" dataKey="Purchases" stroke={COLORS.blue} strokeWidth={2} fill="url(#gp)" />
            <Area type="monotone" dataKey="Services" stroke={COLORS.amber} strokeWidth={2} fill="url(#gv)" />
          </AreaChart>
        </ResponsiveContainer>
      </Card>
    </Col>
  );
}

export function SalesMixChart({ ownerDashboard }: DashboardChartsProps) {
  const total = ownerDashboard.headline.cashSalesValue + ownerDashboard.headline.creditSalesValue;
  const data = [
    { name: 'Cash Sales', value: Math.round((ownerDashboard.headline.cashSalesValue / total) * 100), color: COLORS.teal },
    { name: 'Credit Sales', value: Math.round((ownerDashboard.headline.creditSalesValue / total) * 100), color: COLORS.blue },
    { name: 'Online', value: Math.max(100 - Math.round((ownerDashboard.headline.cashSalesValue / total) * 100) - Math.round((ownerDashboard.headline.creditSalesValue / total) * 100), 0), color: COLORS.amber },
  ].filter(d => d.value > 0);

  return (
    <Col xs={24} lg={8}>
      <Card className="dashboard-chart-card" title="Sales Channel Mix">
        <ResponsiveContainer width="100%" height={200}>
          <PieChart>
            <Pie data={data} cx="50%" cy="50%" innerRadius={60} outerRadius={90} paddingAngle={4} dataKey="value" stroke="none">
              {data.map((entry, i) => <Cell key={i} fill={entry.color} />)}
            </Pie>
            <Tooltip content={<CustomTooltip />} />
          </PieChart>
        </ResponsiveContainer>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 24, marginTop: 12, paddingTop: 12, borderTop: '1px solid #f1f5f9' }}>
          {data.map((item, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: item.color }} />
              <span style={{ color: '#64748b', fontSize: 13, fontWeight: 500 }}>{item.name}</span>
              <span style={{ color: '#0f172a', fontSize: 13, fontWeight: 700 }}>{item.value}%</span>
            </div>
          ))}
        </div>
      </Card>
    </Col>
  );
}

export function WeeklyBarChart() {
  const data = [
    { day: 'Mon', thisWeek: 125000, lastWeek: 108000 },
    { day: 'Tue', thisWeek: 142000, lastWeek: 135000 },
    { day: 'Wed', thisWeek: 138000, lastWeek: 128000 },
    { day: 'Thu', thisWeek: 165000, lastWeek: 145000 },
    { day: 'Fri', thisWeek: 178000, lastWeek: 152000 },
    { day: 'Sat', thisWeek: 195000, lastWeek: 168000 },
    { day: 'Sun', thisWeek: 162000, lastWeek: 140000 },
  ];

  return (
    <Col xs={24} lg={12}>
      <Card className="dashboard-chart-card" title="Weekly Performance">
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 12 }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 12 }} tickFormatter={formatPKR} />
            <Tooltip content={<CustomTooltip />} />
            <Legend iconType="circle" iconSize={8} />
            <Bar dataKey="thisWeek" name="This Week" fill={COLORS.teal} radius={[6, 6, 0, 0]} />
            <Bar dataKey="lastWeek" name="Last Week" fill="#cbd5e1" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </Card>
    </Col>
  );
}

export function ShopPerformanceBars({ ownerDashboard, formatMoney }: DashboardChartsProps) {
  const rows = ownerDashboard.shopRows;
  return (
    <Col xs={24} lg={12}>
      <Card className="dashboard-chart-card" title="Shop Performance vs Target">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {rows.map((row, i) => {
            const pct = Math.min((row.salesValue / Math.max(row.salesTargetValue, 1)) * 100, 100);
            const tone = row.salesValue >= row.salesTargetValue ? 'positive' : 'warning';
            return (
              <div key={row.shopId} style={{ animation: `fadeSlideUp 0.4s cubic-bezier(0.16,1,0.3,1) ${i * 80}ms both` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{row.shopName}</span>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>{formatMoney(row.salesValue)}</span>
                    <span style={{ fontSize: 12, color: '#94a3b8' }}>/ {formatMoney(row.salesTargetValue)}</span>
                  </div>
                </div>
                <div style={{ height: 8, background: '#e2e8f0', borderRadius: 999, overflow: 'hidden', marginBottom: 6 }}>
                  <div style={{
                    height: '100%', borderRadius: 999,
                    background: tone === 'positive' ? 'linear-gradient(90deg, #0d9488 0%, #0f766e 100%)' : 'linear-gradient(90deg, #f59e0b 0%, #b45309 100%)',
                    width: `${pct}%`, transition: 'width 1s cubic-bezier(0.16,1,0.3,1)',
                  }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#94a3b8', fontWeight: 500 }}>
                  <span>{Math.round(pct)}% of target</span>
                  <span style={{ color: row.salesChangePct >= 0 ? '#059669' : '#dc2626', fontWeight: 700 }}>
                    {row.salesChangePct >= 0 ? '+' : ''}{row.salesChangePct.toFixed(1)}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </Col>
  );
}
