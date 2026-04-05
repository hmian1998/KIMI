import { Alert, Button, Card, Col, DatePicker, Empty, Row, Select, Space, Typography, message } from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ReportRoleKey } from '../../../api/src/modules/reports/access.ts';
import { canAccessReportByRole } from '../../../api/src/modules/reports/access.ts';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { openPrintHtmlDocument } from '../utils/print';
import './ReportsPage.css';

const LazyReportsClassicContent = lazy(() => import('./reports/ReportsClassicContent'));
const LazyReportsVisualContent = lazy(() => import('./reports/ReportsVisualContent'));
const LazyReportsDetailedDataCard = lazy(() => import('./reports/ReportsDetailedDataCard'));

const reportOptions: Array<{ value: ReportRoleKey; label: string }> = [
  { value: 'sales', label: 'Sales Report' },
  { value: 'customer-sales-history', label: 'Customer Sales History' },
  { value: 'today-in-out', label: "Today's In / Out (Per Shop)" },
  { value: 'incoming-items', label: 'Incoming Items' },
  { value: 'outgoing-items', label: 'Outgoing Items' },
  { value: 'sale-invoices', label: 'Sale Invoices' },
  { value: 'stock-edit-report', label: 'Stock Edit Report' },
  { value: 'purchase-invoices', label: 'Purchase Invoices' },
  { value: 'store-warranties', label: 'Store Warranties' },
  { value: 'sales-profit', label: 'Sales Profit' },
  { value: 'cash-ledger', label: 'Cash Ledger' },
  { value: 'sales-ledger', label: 'Sales Ledger' },
  { value: 'ledger-summary', label: 'Ledger Summary' },
  { value: 'ledger-summary-last-payment', label: 'Ledger Summary with Last Payment' },
  { value: 'tyres-customer-wise', label: 'Tyres Report (Customer-wise)' },
  { value: 'tyres-invoice-wise', label: 'Tyres Report (Invoice-wise)' },
  { value: 'tyres-graphics', label: 'Tyres Report (Graphics)' },
  { value: 'sale-trend', label: 'Sale Trend' },
  { value: 'salesman-sale', label: 'Salesman Sale' },
  { value: 'cost-of-goods-sold', label: 'Cost of Goods Sold' },
  { value: 'bike-wash-report', label: 'Bike Wash' },
  { value: 'service-cash-profit-expense', label: 'Cash In Hand / Daily Profit Report / Expense' },
  { value: 'commission-report', label: 'Commission Report' },
  { value: 'credit-outstanding-dues', label: 'Credit / Outstanding Dues Report' },
  { value: 'daily-labour-amount', label: 'Daily Labour Amount Total' },
  { value: 'labour-over-500', label: 'Labours >= 500' },
  { value: 'daily-invoices-sales', label: 'Daily Number of Invoices / Daily Sales Report' },
  { value: 'discount-report', label: 'Discount' },
  { value: 'electrician-labour', label: 'Electrician Labour' },
  { value: 'liftwise-percentage', label: 'Lift-wise Percentage %' },
  { value: 'liftwise-report-details', label: 'Lift-wise Report Details' },
  { value: 'liftwise-totals', label: 'Lift-wise Totals Report' },
  { value: 'machining-amount', label: 'Machining Amount' },
  { value: 'customers-data-bank', label: 'Number of Customers / Customers Data Bank' },
  { value: 'service-parts-sale-report', label: 'Parts Sale Report' },
  { value: 'service-parts-sale-liftwise', label: 'Parts Sale (Lift-wise)' },
  { value: 'seat-poshish', label: 'Seat Poshish' },
  { value: 'wheel-balancing-report', label: 'Wheel Balancing Report' },
  { value: 'returns-report', label: 'Returns Report' },
  { value: 'time-consumed', label: 'Time Consumed' },
  { value: 'liftwise-targets', label: 'Lift-wise Targets' },
  { value: 'multiple-visits', label: 'Multiple Visits' },
  { value: 'wheel-balancing-new', label: 'Wheel Balancing New' },
  { value: 'service-parts-sale', label: 'Parts Sale' },
  { value: 'incentive-calculation', label: 'Incentive Calculation' },
  { value: 'average-bikes', label: 'Average Bikes' },
  { value: 'computer-fee', label: 'Computer Fee' },
  { value: 'old-new-customers', label: 'Old / New Customers' },
  { value: 'leftout-customers', label: 'Leftout Customers' },
  { value: 'inventory-stock', label: 'Inventory Stock Report' },
  { value: 'inventory-movement', label: 'Inventory Movement Report' },
  { value: 'service-bookings', label: 'Service Booking Report' },
  { value: 'service-jobs-status', label: 'Service Job Status Report' },
  { value: 'supplier-purchases', label: 'Supplier Purchase Report' },
  { value: 'inter-shop-transfers', label: 'Inter Shop Transfer Report' },
  { value: 'warranty', label: 'Warranty Report' },
  { value: 'employee', label: 'Employee Report' },
  { value: 'payroll', label: 'Payroll Report' },
  { value: 'financial-summary', label: 'Financial Summary Report' },
  { value: 'shop-operations', label: 'Shop Wise Operational Report' }
];

type ReportKey = ReportRoleKey;
const ALL_SHOPS_REPORT_KEYS = new Set<ReportKey>([
  'shop-operations',
  'sales',
  'sales-profit',
  'sales-ledger',
  'cost-of-goods-sold',
  'cash-ledger',
  'ledger-summary',
  'ledger-summary-last-payment',
  'sale-trend',
  'salesman-sale',
  'inventory-stock',
  'inventory-movement',
  'supplier-purchases',
  'financial-summary',
  'inter-shop-transfers',
  'warranty',
  'employee',
  'payroll'
]);

const MULTI_SCOPE_UNSAFE_FILTERS: Partial<Record<ReportKey, FilterKey[]>> = {
  sales: ['customerId', 'categoryId', 'partId'],
  'sales-profit': ['customerId', 'categoryId', 'partId'],
  'sales-ledger': ['customerId', 'categoryId', 'partId'],
  'cost-of-goods-sold': ['customerId', 'categoryId', 'partId'],
  'inventory-movement': ['categoryId', 'partId'],
  'supplier-purchases': ['supplierId'],
  warranty: ['customerId', 'partId'],
  employee: ['employeeId'],
  payroll: ['employeeId'],
  'cash-ledger': ['accountHeadId'],
  'ledger-summary': ['accountHeadId'],
  'ledger-summary-last-payment': ['accountHeadId'],
  'salesman-sale': ['employeeId']
};

const DEFAULT_KEY_PRIORITY = [
  'requestNo',
  'orderNo',
  'invoiceNo',
  'jobNo',
  'subCategory',
  'bookingNo',
  'status',
  'customer',
  'supplier',
  'employee',
  'serviceType',
  'assignedTo',
  'platform',
  'fromShop',
  'toShop',
  'part',
  'accountHead',
  'customerName',
  'vehicleRegistrationNo',
  'vehicleType',
  'vehicleMake',
  'vehicleModel',
  'saleDate',
  'orderDate',
  'preferredDate',
  'transactionDate',
  'payrollMonth',
  'amount',
  'totalAmount',
  'subTotal',
  'discountTotal',
  'taxTotal',
  'netTotal',
  'paidTotal',
  'dueTotal',
  'quantity',
  'lineTotal',
  'txnType',
  'source',
  'notes'
] as const;

const REPORT_KEY_PRIORITY: Record<string, readonly string[]> = {
  sales: ['shop', 'invoiceNo', 'saleDate', 'status', 'customer', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal'],
  'customer-sales-history': ['invoiceNo', 'saleDate', 'status', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal'],
  'today-in-out': ['partCode', 'partName', 'model', 'openingQty', 'inQty', 'outQty', 'closingQty', 'physicalQty', 'difference', 'shelf'],
  'incoming-items': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'outgoing-items': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'sale-invoices': ['invoiceNo', 'saleDate', 'status', 'subCategory', 'customer', 'items', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal', 'createdBy'],
  'stock-edit-report': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'purchase-invoices': ['orderNo', 'orderDate', 'status', 'supplier', 'ahlOrderNo', 'totalAmount', 'prepaymentAmount', 'paymentStatus', 'orderedQty', 'receivedQty', 'pendingQty', 'deliveries', 'lastDo'],
  'store-warranties': ['customer', 'part', 'invoiceNo', 'jobNo', 'warrantyProvider', 'startDate', 'endDate', 'status', 'claims'],
  'sales-profit': ['shop', 'invoiceNo', 'saleDate', 'customer', 'items', 'revenue', 'costOfGoodsSold', 'grossProfit', 'marginPct'],
  'cash-ledger': ['shop', 'transactionNo', 'transactionDate', 'accountHead', 'source', 'description', 'debit', 'credit', 'balance', 'createdBy'],
  'sales-ledger': ['shop', 'invoiceNo', 'saleDate', 'customer', 'items', 'netTotal', 'paidTotal', 'dueTotal', 'runningDue', 'createdBy'],
  'ledger-summary': ['shop', 'accountHead', 'type', 'entries', 'debitTotal', 'creditTotal', 'netBalance'],
  'ledger-summary-last-payment': ['shop', 'accountHead', 'type', 'entries', 'debitTotal', 'creditTotal', 'netBalance', 'lastPaymentDate', 'lastPaymentAmount'],
  'tyres-customer-wise': ['customer', 'invoices', 'qty', 'amount'],
  'tyres-invoice-wise': ['invoiceNo', 'saleDate', 'customer', 'items', 'qty', 'amount'],
  'tyres-graphics': ['part', 'qty', 'amount', 'invoices'],
  'sale-trend': ['shop', 'period', 'invoices', 'netTotal', 'paidTotal', 'dueTotal'],
  'salesman-sale': ['shop', 'salesman', 'invoices', 'netTotal', 'paidTotal', 'dueTotal', 'avgInvoice'],
  'cost-of-goods-sold': ['shop', 'invoiceNo', 'saleDate', 'customer', 'part', 'quantitySold', 'unitCost', 'unitPrice', 'costOfGoodsSold', 'revenue', 'grossProfit'],
  'bike-wash-report': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'service-cash-profit-expense': ['date', 'invoices', 'sales', 'paid', 'expenses', 'cashInHand', 'dailyProfit'],
  'commission-report': ['technician', 'jobs', 'labourAmount', 'partsAmount', 'billedAmount', 'dueAmount', 'commissionBase'],
  'credit-outstanding-dues': ['invoiceNo', 'date', 'jobNo', 'customer', 'technician', 'netTotal', 'paidTotal', 'dueTotal'],
  'daily-labour-amount': ['date', 'jobs', 'labourAmount'],
  'labour-over-500': ['invoiceNo', 'jobNo', 'date', 'customer', 'platform', 'technician', 'labourAmount', 'partsAmount', 'totalAmount'],
  'daily-invoices-sales': ['date', 'invoices', 'sales', 'paid', 'due'],
  'discount-report': ['invoiceNo', 'date', 'jobNo', 'customer', 'subTotal', 'discountTotal', 'netTotal'],
  'electrician-labour': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'liftwise-percentage': ['platform', 'jobs', 'revenue', 'jobsPct', 'revenuePct'],
  'liftwise-report-details': ['platform', 'jobNo', 'invoiceNo', 'customer', 'technician', 'openedAt', 'endedAt', 'timeMinutes', 'labourAmount', 'partsAmount', 'totalAmount'],
  'liftwise-totals': ['platform', 'jobs', 'labourAmount', 'partsAmount', 'totalAmount', 'avgMinutes'],
  'machining-amount': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'customers-data-bank': ['customer', 'phone', 'visits', 'firstVisit', 'lastVisit', 'totalSpend'],
  'service-parts-sale-report': ['invoiceNo', 'date', 'jobNo', 'customer', 'platform', 'part', 'qty', 'unitPrice', 'amount'],
  'service-parts-sale-liftwise': ['platform', 'invoices', 'qty', 'amount'],
  'seat-poshish': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'wheel-balancing-report': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'returns-report': ['invoiceNo', 'date', 'jobNo', 'customer', 'amount', 'notes'],
  'time-consumed': ['invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'openedAt', 'endedAt', 'timeMinutes', 'labourAmount', 'totalAmount'],
  'liftwise-targets': ['platform', 'actualJobs', 'targetJobs', 'achievementPct'],
  'multiple-visits': ['customer', 'vehicleRegistrationNo', 'visits', 'firstVisit', 'lastVisit'],
  'wheel-balancing-new': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'service-parts-sale': ['part', 'invoices', 'qty', 'amount'],
  'incentive-calculation': ['technician', 'jobs', 'labourAmount', 'partsAmount', 'billedAmount', 'averageBill', 'incentiveBase'],
  'average-bikes': ['date', 'bikes'],
  'computer-fee': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'old-new-customers': ['customer', 'firstVisit', 'currentVisit', 'customerType'],
  'leftout-customers': ['jobNo', 'customer', 'platform', 'technician', 'status', 'openedAt', 'waitingMinutes', 'totalAmount'],
  'inventory-stock': ['shop', 'part', 'quantity', 'reserved', 'updatedAt'],
  'inventory-movement': ['shop', 'createdAt', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'notes'],
  'service-bookings': ['bookingNo', 'preferredDate', 'status', 'customer', 'serviceType', 'vehicleRegistrationNo', 'vehicleType', 'source'],
  'service-jobs-status': [
    'jobNo',
    'status',
    'customer',
    'serviceType',
    'assignedTo',
    'platform',
    'customerNotes',
    'vehicleRegistrationNo',
    'vehicleType',
    'vehicleMake',
    'vehicleModel',
    'unassignedMinutes',
    'onLiftMinutes',
    'inspectionMinutes',
    'grandTotal',
    'openedAt'
  ],
  'supplier-purchases': ['shop', 'supplier', 'totalOrders', 'totalAmount'],
  'inter-shop-transfers': ['requestNo', 'requestDate', 'status', 'fromShop', 'toShop', 'items', 'notes'],
  warranty: ['shop', 'status', 'customer', 'part', 'startDate', 'endDate', 'claims', 'notes'],
  employee: ['shop', 'employeeNo', 'fullName', 'department', 'designation', 'basicSalary', 'isActive', 'joinDate'],
  payroll: ['shop', 'payrollNo', 'payrollMonth', 'employee', 'grossSalary', 'allowances', 'deductions', 'netSalary', 'generatedAt'],
  'financial-summary': ['shop', 'transactionNo', 'transactionDate', 'accountHead', 'source', 'direction', 'amount', 'description'],
  'shop-operations': ['shopName', 'salesCount', 'salesNet', 'purchasesCount', 'servicesCount', 'stockLines', 'employeesCount']
};

const SERVICE_REG_PRIMARY_REPORT_KEYS = new Set<ReportKey>([
  'store-warranties',
  'bike-wash-report',
  'service-cash-profit-expense',
  'commission-report',
  'credit-outstanding-dues',
  'daily-labour-amount',
  'labour-over-500',
  'daily-invoices-sales',
  'discount-report',
  'electrician-labour',
  'liftwise-percentage',
  'liftwise-report-details',
  'liftwise-totals',
  'machining-amount',
  'service-parts-sale-report',
  'service-parts-sale-liftwise',
  'seat-poshish',
  'wheel-balancing-report',
  'returns-report',
  'time-consumed',
  'liftwise-targets',
  'multiple-visits',
  'wheel-balancing-new',
  'service-parts-sale',
  'incentive-calculation',
  'average-bikes',
  'computer-fee',
  'leftout-customers',
  'service-bookings',
  'service-jobs-status'
]);

type ReportRow = Record<string, unknown>;
type ReportMeta = Record<string, unknown>;
type ServiceSuiteTabKey = 'reports' | 'sms' | 'expenses' | 'claim' | 'parts-stock';

interface ChartDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  meta?: string;
}

interface MixDatum {
  label: string;
  value: number;
  helper?: string;
}

interface ReportVisualMetric {
  label: string;
  value: string;
  helper?: string;
  tone?: 'emerald' | 'ink' | 'blue' | 'gold';
}

interface ReportVisualTable {
  title: string;
  columns: string[];
  rows: string[][];
  note?: string;
}

interface ReportVisualPresentation {
  eyebrow: string;
  title: string;
  subtitle: string;
  metrics: ReportVisualMetric[];
  barChart?: {
    primaryLabel: string;
    secondaryLabel?: string;
    data: ChartDatum[];
  };
  donutChart?: {
    title: string;
    totalLabel: string;
    data: MixDatum[];
  };
  tables: ReportVisualTable[];
}

interface SelectOptionRow {
  id: string;
  code?: string;
  name?: string;
  fullName?: string;
  platformNo?: number;
  categoryId?: string;
  department?: string;
  designation?: string;
}

type FilterKey =
  | 'from'
  | 'to'
  | 'customerId'
  | 'supplierId'
  | 'categoryId'
  | 'partId'
  | 'serviceTypeId'
  | 'platformId'
  | 'employeeId'
  | 'accountHeadId'
  | 'status'
  | 'saleType'
  | 'txnType'
  | 'direction'
  | 'source'
  | 'payrollMonth'
  | 'lowStockOnly'
  | 'fromShopId'
  | 'toShopId'
  | 'department'
  | 'designation'
  | 'isActive';

interface ReportFilters {
  from: Dayjs | null;
  to: Dayjs | null;
  customerId?: string;
  supplierId?: string;
  categoryId?: string;
  partId?: string;
  serviceTypeId?: string;
  platformId?: string;
  employeeId?: string;
  accountHeadId?: string;
  status?: string;
  saleType?: string;
  txnType?: string;
  direction?: string;
  source?: string;
  payrollMonth?: string;
  lowStockOnly?: string;
  fromShopId?: string;
  toShopId?: string;
  department?: string;
  designation?: string;
  isActive?: string;
}

const REPORT_FILTERS: Record<string, FilterKey[]> = {
  sales: ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'customer-sales-history': ['customerId', 'from', 'to', 'categoryId', 'partId'],
  'today-in-out': ['from', 'to', 'categoryId', 'partId'],
  'incoming-items': ['from', 'to', 'categoryId', 'partId'],
  'outgoing-items': ['from', 'to', 'categoryId', 'partId'],
  'sale-invoices': ['from', 'to', 'customerId', 'status', 'saleType', 'categoryId', 'partId'],
  'stock-edit-report': ['from', 'to', 'categoryId', 'partId'],
  'purchase-invoices': ['from', 'to', 'supplierId'],
  'store-warranties': ['customerId', 'partId', 'status'],
  'sales-profit': ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'cash-ledger': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'sales-ledger': ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'ledger-summary': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'ledger-summary-last-payment': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'tyres-customer-wise': ['from', 'to', 'customerId'],
  'tyres-invoice-wise': ['from', 'to'],
  'tyres-graphics': ['from', 'to'],
  'sale-trend': ['from', 'to'],
  'salesman-sale': ['from', 'to', 'employeeId'],
  'cost-of-goods-sold': ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'bike-wash-report': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'service-cash-profit-expense': ['from', 'to', 'customerId'],
  'commission-report': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'credit-outstanding-dues': ['from', 'to', 'customerId'],
  'daily-labour-amount': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'labour-over-500': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'daily-invoices-sales': ['from', 'to', 'customerId'],
  'discount-report': ['from', 'to', 'customerId'],
  'electrician-labour': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-percentage': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-report-details': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-totals': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'machining-amount': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'customers-data-bank': ['from', 'to'],
  'service-parts-sale-report': ['from', 'to', 'customerId'],
  'service-parts-sale-liftwise': ['from', 'to', 'customerId'],
  'seat-poshish': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'wheel-balancing-report': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'returns-report': ['from', 'to', 'customerId'],
  'time-consumed': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-targets': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'multiple-visits': ['from', 'to'],
  'wheel-balancing-new': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'service-parts-sale': ['from', 'to', 'customerId'],
  'incentive-calculation': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'average-bikes': ['from', 'to'],
  'computer-fee': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'old-new-customers': ['from', 'to'],
  'leftout-customers': ['from', 'to'],
  'inventory-stock': ['categoryId', 'partId', 'lowStockOnly'],
  'inventory-movement': ['from', 'to', 'txnType', 'categoryId', 'partId'],
  'service-bookings': ['from', 'to', 'serviceTypeId', 'status'],
  'service-jobs-status': ['from', 'to', 'customerId', 'serviceTypeId', 'platformId', 'employeeId', 'status'],
  'supplier-purchases': ['from', 'to', 'supplierId'],
  'inter-shop-transfers': ['fromShopId', 'toShopId', 'status', 'partId'],
  warranty: ['customerId', 'partId', 'status'],
  employee: ['employeeId', 'department', 'designation', 'isActive'],
  payroll: ['payrollMonth', 'employeeId'],
  'financial-summary': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'shop-operations': []
};

const STATUS_OPTIONS: Record<string, Array<{ value: string; label: string }>> = {
  sales: [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sale-invoices': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sales-profit': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sales-ledger': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'cost-of-goods-sold': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'service-bookings': [
    { value: 'NEW', label: 'New' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'service-jobs-status': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  warranty: [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'VOID', label: 'Void' }
  ],
  'store-warranties': [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'VOID', label: 'Void' }
  ],
  'inter-shop-transfers': [
    { value: 'REQUESTED', label: 'Requested' },
    { value: 'APPROVED', label: 'Approved' },
    { value: 'REJECTED', label: 'Rejected' },
    { value: 'DISPATCHED', label: 'Dispatched' },
    { value: 'RECEIVED', label: 'Received' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ]
};

const SALE_TYPE_OPTIONS = [
  { value: 'CASH', label: 'Cash Sale' },
  { value: 'CREDIT', label: 'Credit Sale' }
] as const;

const TXN_TYPE_OPTIONS = [
  { value: 'PURCHASE_IN', label: 'Purchase In' },
  { value: 'SALE_OUT', label: 'Sale Out' },
  { value: 'SERVICE_OUT', label: 'Service Out' },
  { value: 'ADJUSTMENT_IN', label: 'Adjustment In' },
  { value: 'ADJUSTMENT_OUT', label: 'Adjustment Out' },
  { value: 'TRANSFER_IN', label: 'Transfer In' },
  { value: 'TRANSFER_OUT', label: 'Transfer Out' },
  { value: 'INITIAL_STOCK', label: 'Initial Stock' },
  { value: 'RETURN_IN', label: 'Return In' },
  { value: 'RETURN_OUT', label: 'Return Out' }
];

const DIRECTION_OPTIONS = [
  { value: 'DEBIT', label: 'Debit' },
  { value: 'CREDIT', label: 'Credit' }
];

const SOURCE_OPTIONS = [
  { value: 'SALE', label: 'Sale' },
  { value: 'PURCHASE', label: 'Purchase' },
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'PAYROLL', label: 'Payroll' },
  { value: 'WARRANTY', label: 'Warranty' },
  { value: 'OTHER', label: 'Other' }
];

const LOW_STOCK_OPTIONS = [
  { value: 'true', label: 'Low stock only' },
  { value: 'false', label: 'All stock lines' }
];

const IS_ACTIVE_OPTIONS = [
  { value: 'true', label: 'Active only' },
  { value: 'false', label: 'Inactive only' }
];

/**
 * Reports available to any shop that performs sales (supportsSales OR supportsServices).
 * These are NO LONGER restricted to the MAIN store only.
 */
const SALES_REPORT_KEYS = new Set<ReportKey>([
  'today-in-out',
  'incoming-items',
  'outgoing-items',
  'sale-invoices',
  'stock-edit-report',
  'store-warranties',
  'sales-profit',
  'cash-ledger',
  'sales-ledger',
  'ledger-summary',
  'ledger-summary-last-payment',
  'sale-trend',
  'salesman-sale',
  'cost-of-goods-sold'
]);

/** Reports requiring purchasing capability. */
const PURCHASING_REPORT_KEYS = new Set<ReportKey>(['purchase-invoices']);

/** Reports truly limited to the MAIN store (specialty product line). */
const MAIN_ONLY_REPORT_KEYS = new Set<ReportKey>([
  'tyres-customer-wise',
  'tyres-invoice-wise',
  'tyres-graphics'
]);

const SERVICE_SECTION_REPORT_KEYS = new Set<ReportKey>([
  'bike-wash-report',
  'service-cash-profit-expense',
  'commission-report',
  'credit-outstanding-dues',
  'daily-labour-amount',
  'labour-over-500',
  'daily-invoices-sales',
  'discount-report',
  'electrician-labour',
  'liftwise-percentage',
  'liftwise-report-details',
  'liftwise-totals',
  'machining-amount',
  'customers-data-bank',
  'service-parts-sale-report',
  'service-parts-sale-liftwise',
  'seat-poshish',
  'wheel-balancing-report',
  'returns-report',
  'time-consumed',
  'liftwise-targets',
  'multiple-visits',
  'wheel-balancing-new',
  'service-parts-sale',
  'incentive-calculation',
  'average-bikes',
  'computer-fee',
  'old-new-customers',
  'leftout-customers'
]);

const REPORT_GROUPS: Array<{ label: string; keys: ReportKey[] }> = [
  {
    label: 'Sales & Inventory Reports',
    keys: [
      'today-in-out',
      'incoming-items',
      'outgoing-items',
      'sale-invoices',
      'stock-edit-report',
      'purchase-invoices',
      'store-warranties',
      'sales-profit',
      'cost-of-goods-sold',
      'cash-ledger',
      'sales-ledger',
      'ledger-summary',
      'ledger-summary-last-payment',
      'sale-trend',
      'salesman-sale',
      'tyres-customer-wise',
      'tyres-invoice-wise',
      'tyres-graphics'
    ]
  },
  {
    label: 'Sales & Stock Reports',
    keys: ['sales', 'customer-sales-history', 'inventory-stock', 'inventory-movement', 'supplier-purchases', 'inter-shop-transfers']
  },
  {
    label: 'Service Operations Reports',
    keys: ['service-bookings', 'service-jobs-status', 'warranty']
  },
  {
    label: 'Service Section Reports',
    keys: [...SERVICE_SECTION_REPORT_KEYS]
  },
  {
    label: 'HR & Finance Reports',
    keys: ['employee', 'payroll', 'financial-summary']
  },
  {
    label: 'Executive Reports',
    keys: ['shop-operations']
  }
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatDateLabel(value: unknown): string {
  const parsed = dayjs(value as string);
  if (!parsed.isValid()) {
    return String(value ?? '-');
  }
  return parsed.format('DD MMM YYYY, hh:mm A');
}

function formatStatus(value: string): string {
  if (!value) {
    return value;
  }
  if (/^[A-Z0-9_ ]+$/.test(value)) {
    return value
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }
  return value;
}

function shouldHideColumnKey(key: string): boolean {
  if (key === 'id' || key === 'shopId' || key === 'sortKey') {
    return true;
  }
  if (key.endsWith('Id') && key !== 'referenceId') {
    return true;
  }
  return false;
}

function sortColumnKeys(keys: string[], reportKey: string): string[] {
  let preferred = REPORT_KEY_PRIORITY[reportKey] ?? DEFAULT_KEY_PRIORITY;
  if (SERVICE_REG_PRIMARY_REPORT_KEYS.has(reportKey as ReportKey)) {
    preferred = ['vehicleRegistrationNo', ...preferred.filter((key) => key !== 'customer')];
  }
  const preferredSet = new Set(preferred);
  const front = preferred.filter((key) => keys.includes(key));
  const rest = keys
    .filter((key) => !preferredSet.has(key))
    .sort((a, b) => humanizeKey(a).localeCompare(humanizeKey(b)));
  return [...front, ...rest];
}

function flattenValue(value: unknown, key?: string): string | number {
  if (value === null || value === undefined) {
    return '-';
  }

  if (typeof value === 'number') {
    return Number.isInteger(value) ? value : Number(value.toFixed(2));
  }

  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  if (typeof value === 'string') {
    if (/\d{4}-\d{2}-\d{2}/.test(value) && dayjs(value).isValid()) {
      return formatDateLabel(value);
    }
    if (key === 'status' || key?.endsWith('Status')) {
      return formatStatus(value);
    }
    return value;
  }

  if (Array.isArray(value)) {
    return `${value.length} item${value.length === 1 ? '' : 's'}`;
  }

  if (isRecord(value)) {
    if ('code' in value && 'name' in value) {
      return `${String(value.code ?? '-')}${value.name ? ` - ${String(value.name)}` : ''}`;
    }
    if ('platformNo' in value && 'name' in value) {
      return `P-${String(value.platformNo).padStart(2, '0')} - ${String(value.name ?? '')}`;
    }
    if ('fullName' in value) {
      return String(value.fullName ?? '-');
    }
    if ('name' in value) {
      return String(value.name ?? '-');
    }
    if ('code' in value) {
      return String(value.code ?? '-');
    }

    return Object.entries(value)
      .slice(0, 2)
      .map(([nestedKey, nestedValue]) => `${humanizeKey(nestedKey)}: ${flattenValue(nestedValue, nestedKey)}`)
      .join(' | ');
  }

  return String(value);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isIsoDateString(value: string): boolean {
  return /\d{4}-\d{2}-\d{2}/.test(value) && dayjs(value).isValid();
}

function getVisibleColumnKeys(rows: ReportRow[], reportKey: string): string[] {
  if (!rows.length) {
    return [];
  }

  const discoveredKeys = Array.from(new Set(rows.slice(0, 20).flatMap((row) => Object.keys(row))));
  const visibleKeys = discoveredKeys.filter((key) => !shouldHideColumnKey(key));
  return sortColumnKeys(visibleKeys.length ? visibleKeys : discoveredKeys, reportKey).slice(0, 12);
}

function shouldOmitPrintableKey(key: string): boolean {
  if (key === 'id' || key === 'shopId' || key === 'sortKey' || key === 'createdAt' || key === 'updatedAt') {
    return true;
  }
  return key.endsWith('Id');
}

function renderPrintableValue(value: unknown, key?: string): string {
  if (value === null || value === undefined) {
    return '-';
  }

  if (typeof value === 'string') {
    if (isIsoDateString(value)) {
      return formatDateLabel(value);
    }
    if (key === 'status' || key?.endsWith('Status')) {
      return formatStatus(value);
    }
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(flattenValue(value, key));
  }

  if (Array.isArray(value)) {
    if (!value.length) {
      return '-';
    }
    return value
      .map((entry, index) => `${index + 1}. ${renderPrintableValue(entry, key)}`)
      .join('\n');
  }

  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([nestedKey]) => !shouldOmitPrintableKey(nestedKey));
    if (!entries.length) {
      return flattenValue(value, key).toString();
    }
    return entries
      .map(([nestedKey, nestedValue]) => `${humanizeKey(nestedKey)}: ${renderPrintableValue(nestedValue, nestedKey)}`)
      .join('\n');
  }

  return String(value);
}

function getPrintableRecordEntries(record: ReportRow): Array<{ key: string; label: string; value: string }> {
  return Object.entries(record)
    .filter(([key]) => !shouldOmitPrintableKey(key))
    .map(([key, value]) => ({
      key,
      label: humanizeKey(key),
      value: renderPrintableValue(value, key)
    }));
}

function buildReportSearchText(record: ReportRow): string {
  return getPrintableRecordEntries(record)
    .map((entry) => `${entry.label} ${entry.value}`.toLowerCase())
    .join(' ');
}

function getPrimaryReportTotal(reportKey: ReportKey, meta: ReportMeta): { key: string; label: string; value: string } | null {
  switch (reportKey) {
    case 'sales': {
      if (typeof meta.totalNet === 'number') {
        return { key: 'totalNet', label: 'Grand Total', value: String(flattenValue(meta.totalNet, 'totalNet')) };
      }
      return null;
    }
    case 'customer-sales-history': {
      if (typeof meta.totalSpent === 'number') {
        return { key: 'totalSpent', label: 'Grand Total', value: String(flattenValue(meta.totalSpent, 'totalSpent')) };
      }
      return null;
    }
    case 'payroll': {
      if (typeof meta.total === 'number') {
        return { key: 'total', label: 'Grand Total', value: String(flattenValue(meta.total, 'total')) };
      }
      return null;
    }
    case 'financial-summary': {
      if (typeof meta.net === 'number') {
        return { key: 'net', label: 'Net Total', value: String(flattenValue(meta.net, 'net')) };
      }
      return null;
    }
    case 'sales-profit': {
      if (typeof meta.grossProfit === 'number') {
        return { key: 'grossProfit', label: 'Gross Profit', value: String(flattenValue(meta.grossProfit, 'grossProfit')) };
      }
      return null;
    }
    case 'cash-ledger': {
      if (typeof meta.closingBalance === 'number') {
        return { key: 'closingBalance', label: 'Closing Balance', value: String(flattenValue(meta.closingBalance, 'closingBalance')) };
      }
      return null;
    }
    case 'ledger-summary':
    case 'ledger-summary-last-payment': {
      if (typeof meta.netBalance === 'number') {
        return { key: 'netBalance', label: 'Net Balance', value: String(flattenValue(meta.netBalance, 'netBalance')) };
      }
      return null;
    }
    case 'sale-trend':
    case 'sales-ledger':
    case 'sale-invoices': {
      if (typeof meta.totalNet === 'number') {
        return { key: 'totalNet', label: 'Grand Total', value: String(flattenValue(meta.totalNet, 'totalNet')) };
      }
      return null;
    }
    case 'tyres-customer-wise':
    case 'tyres-invoice-wise':
    case 'tyres-graphics': {
      if (typeof meta.totalAmount === 'number') {
        return { key: 'totalAmount', label: 'Grand Total', value: String(flattenValue(meta.totalAmount, 'totalAmount')) };
      }
      return null;
    }
    case 'cost-of-goods-sold': {
      if (typeof meta.totalCogs === 'number') {
        return { key: 'totalCogs', label: 'Total COGS', value: String(flattenValue(meta.totalCogs, 'totalCogs')) };
      }
      return null;
    }
    default:
      return null;
  }
}

function toNumberValue(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toDateValue(value: unknown): dayjs.Dayjs | null {
  if (typeof value !== 'string') {
    return null;
  }
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed : null;
}

function formatAmount(value: number): string {
  return `PKR ${Math.round(value).toLocaleString('en-PK')}`;
}

function formatClassicNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const normalized = Math.abs(value % 1) < 0.001 ? Math.round(value) : Number(value.toFixed(2));
  return normalized.toLocaleString('en-PK');
}

function isNumericColumnKey(key: string): boolean {
  return /qty|quantity|amount|total|rate|price|cost|sale|profit|balance|margin|invoices|entries/i.test(key);
}

function getClassicColumnLabel(key: string): string {
  const labels: Record<string, string> = {
    invoiceNo: 'Invoice #',
    subCategory: 'Sub Category',
    orderNo: 'Order #',
    transactionDate: 'Date',
    saleDate: 'Date',
    orderDate: 'Date',
    period: 'Date',
    part: 'Part Name',
    customer: 'Customer',
    vehicleRegistrationNo: 'Reg Number',
    vehicleChassisNo: 'Chassis Number',
    vehicleEngineNo: 'Engine Number',
    supplier: 'Supplier',
    salesman: 'Salesman',
    txnType: 'Type',
    quantity: 'Qty',
    quantitySold: 'Qty',
    qty: 'Qty',
    partCode: 'Part Code',
    partName: 'Part Name',
    model: 'Model',
    openingQty: 'Opening Qty',
    inQty: 'In Qty',
    outQty: 'Out Qty',
    closingQty: 'Closing Qty',
    physicalQty: 'Physical Qty',
    difference: 'Difference',
    shelf: 'Shelf',
    unitPrice: 'Unit Rate',
    unitCost: 'Cost Rate',
    revenue: 'Sale',
    totalAmount: 'Amount',
    amount: 'Amount',
    costOfGoodsSold: 'Cost',
    grossProfit: 'Profit',
    avgInvoice: 'Avg Inv.',
    runningDue: 'Running Due',
    debitTotal: 'Debit',
    creditTotal: 'Credit',
    lastPaymentAmount: 'Last Payment',
    customerNotes: 'Customer Notes',
    unassignedMinutes: 'Unassigned Mins',
    onLiftMinutes: 'On Lift Mins',
    inspectionMinutes: 'Inspection Mins'
  };
  return labels[key] ?? humanizeKey(key);
}

function getClassicCellValue(value: unknown, key: string): string {
  if (typeof value === 'number') {
    return formatClassicNumber(value);
  }
  return String(flattenValue(value, key));
}

function sumNumericRowKey(rows: ReportRow[], key: string): number {
  return rows.reduce((sum, row) => sum + toNumberValue(row[key]), 0);
}

function getClassicFooterValues(reportKey: ReportKey, rows: ReportRow[]): Record<string, string> {
  switch (reportKey) {
    case 'sale-invoices':
    case 'sales':
    case 'customer-sales-history':
    case 'sales-ledger':
    case 'sale-trend':
      return {
        netTotal: formatClassicNumber(sumNumericRowKey(rows, 'netTotal')),
        paidTotal: formatClassicNumber(sumNumericRowKey(rows, 'paidTotal')),
        dueTotal: formatClassicNumber(sumNumericRowKey(rows, 'dueTotal'))
      };
    case 'purchase-invoices':
      return {
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount')),
        prepaymentAmount: formatClassicNumber(sumNumericRowKey(rows, 'prepaymentAmount')),
        orderedQty: formatClassicNumber(sumNumericRowKey(rows, 'orderedQty')),
        receivedQty: formatClassicNumber(sumNumericRowKey(rows, 'receivedQty')),
        pendingQty: formatClassicNumber(sumNumericRowKey(rows, 'pendingQty'))
      };
    case 'sales-profit':
      return {
        revenue: formatClassicNumber(sumNumericRowKey(rows, 'revenue')),
        costOfGoodsSold: formatClassicNumber(sumNumericRowKey(rows, 'costOfGoodsSold')),
        grossProfit: formatClassicNumber(sumNumericRowKey(rows, 'grossProfit'))
      };
    case 'cash-ledger': {
      const lastBalance = rows.length ? toNumberValue(rows[rows.length - 1]?.balance) : 0;
      return {
        debit: formatClassicNumber(sumNumericRowKey(rows, 'debit')),
        credit: formatClassicNumber(sumNumericRowKey(rows, 'credit')),
        balance: formatClassicNumber(lastBalance)
      };
    }
    case 'ledger-summary':
    case 'ledger-summary-last-payment':
      return {
        debitTotal: formatClassicNumber(sumNumericRowKey(rows, 'debitTotal')),
        creditTotal: formatClassicNumber(sumNumericRowKey(rows, 'creditTotal')),
        netBalance: formatClassicNumber(sumNumericRowKey(rows, 'netBalance'))
      };
    case 'tyres-customer-wise':
    case 'tyres-invoice-wise':
      return {
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      };
    case 'tyres-graphics':
      return {
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount')),
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices'))
      };
    case 'salesman-sale':
      return {
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices')),
        netTotal: formatClassicNumber(sumNumericRowKey(rows, 'netTotal')),
        paidTotal: formatClassicNumber(sumNumericRowKey(rows, 'paidTotal')),
        dueTotal: formatClassicNumber(sumNumericRowKey(rows, 'dueTotal'))
      };
    case 'cost-of-goods-sold':
      return {
        quantitySold: formatClassicNumber(sumNumericRowKey(rows, 'quantitySold')),
        revenue: formatClassicNumber(sumNumericRowKey(rows, 'revenue')),
        costOfGoodsSold: formatClassicNumber(sumNumericRowKey(rows, 'costOfGoodsSold')),
        grossProfit: formatClassicNumber(sumNumericRowKey(rows, 'grossProfit'))
      };
    case 'incoming-items':
    case 'outgoing-items':
    case 'stock-edit-report':
      return {
        quantity: formatClassicNumber(sumNumericRowKey(rows, 'quantity'))
      };
    case 'today-in-out':
      return {
        openingQty: formatClassicNumber(sumNumericRowKey(rows, 'openingQty')),
        inQty: formatClassicNumber(sumNumericRowKey(rows, 'inQty')),
        outQty: formatClassicNumber(sumNumericRowKey(rows, 'outQty')),
        closingQty: formatClassicNumber(sumNumericRowKey(rows, 'closingQty'))
      };
    default:
      return {};
  }
}

function formatPercent(value: number): string {
  return `${Number(value.toFixed(1))}%`;
}

function getCustomerLabel(row: ReportRow): string {
  if (isRecord(row.customer)) {
    return String(row.customer.fullName ?? row.customer.name ?? row.customer.code ?? 'Walk-in');
  }
  if (typeof row.customerName === 'string' && row.customerName) {
    return row.customerName;
  }
  if (typeof row.customer === 'string' && row.customer) {
    return row.customer;
  }
  return 'Walk-in';
}

function getPartLabel(part: Record<string, unknown> | null, item: Record<string, unknown>): string {
  if (part) {
    const code = part.code ? String(part.code) : '';
    const name = part.name ? String(part.name) : '';
    if (code && name) {
      return `${code} - ${name}`;
    }
    if (name) {
      return name;
    }
    if (code) {
      return code;
    }
  }
  if (item.description && String(item.description).trim()) {
    return String(item.description);
  }
  return 'Item';
}

function formatWholeNumber(value: number): string {
  return Math.round(value).toLocaleString('en-PK');
}

function getMetricTone(index: number): ReportVisualMetric['tone'] {
  const tones: Array<NonNullable<ReportVisualMetric['tone']>> = ['emerald', 'ink', 'blue', 'gold'];
  return tones[index % tones.length];
}

function capRows(rows: string[][], limit = 6): string[][] {
  return rows.slice(0, limit);
}

function getReportRowKey(row: ReportRow, index: number): string {
  const preferredKey = row.id ?? row.code ?? row.invoiceNo ?? row.orderNo ?? row.jobNo ?? row.requestNo;
  return typeof preferredKey === 'string' && preferredKey ? preferredKey : `row-${index}`;
}

function getReportRowLabel(row: ReportRow, index: number): string {
  const preferredLabel = row.invoiceNo ?? row.jobNo ?? row.requestNo ?? row.orderNo ?? row.code;
  return typeof preferredLabel === 'string' && preferredLabel ? preferredLabel : `Row ${index + 1}`;
}

export default function ReportsPageContent() {
  const navigate = useNavigate();
  const { selectedShopId, shops, user, analyticsShopIds } = useAuth();
  const [reportKey, setReportKey] = useState<ReportKey>('sales');
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [meta, setMeta] = useState<ReportMeta>({});
  const [reportGeneratedAt, setReportGeneratedAt] = useState<Dayjs | null>(null);
  const [reportSearch, setReportSearch] = useState('');
  const deferredReportSearch = useDeferredValue(reportSearch);
  const [selectedReportRowKey, setSelectedReportRowKey] = useState<string | null>(null);
  const [reportLoadError, setReportLoadError] = useState<string | null>(null);
  const [serviceSuiteTab, setServiceSuiteTab] = useState<ServiceSuiteTabKey>('reports');

  const [customers, setCustomers] = useState<SelectOptionRow[]>([]);
  const [suppliers, setSuppliers] = useState<SelectOptionRow[]>([]);
  const [categories, setCategories] = useState<SelectOptionRow[]>([]);
  const [parts, setParts] = useState<SelectOptionRow[]>([]);
  const [serviceTypes, setServiceTypes] = useState<SelectOptionRow[]>([]);
  const [platforms, setPlatforms] = useState<SelectOptionRow[]>([]);
  const [employees, setEmployees] = useState<SelectOptionRow[]>([]);
  const [accountHeads, setAccountHeads] = useState<SelectOptionRow[]>([]);

  const [filters, setFilters] = useState<ReportFilters>({
    from: dayjs().startOf('month'),
    to: dayjs(),
    payrollMonth: dayjs().format('YYYY-MM')
  });

  const userRoles = useMemo(() => user?.roles ?? [], [user?.roles]);
  const isSystemAdmin = userRoles.includes('System Admin');
  const normalizedReportScopeShopIds = useMemo(() => {
    const validShopIds = new Set(shops.map((shop) => shop.id));
    if (isSystemAdmin) {
      const nextIds = analyticsShopIds.filter((shopId) => validShopIds.has(shopId));
      return nextIds.length ? nextIds : shops.map((shop) => shop.id);
    }
    return selectedShopId && validShopIds.has(selectedShopId) ? [selectedShopId] : [];
  }, [analyticsShopIds, isSystemAdmin, selectedShopId, shops]);
  const selectedSingleReportShopId = normalizedReportScopeShopIds.length === 1 ? normalizedReportScopeShopIds[0] : '';
  const isMultiShopsReportScope = isSystemAdmin && normalizedReportScopeShopIds.length !== 1;
  const isAllShopsReportScope = isSystemAdmin && normalizedReportScopeShopIds.length === shops.length;
  const selectedShop = useMemo(
    () => shops.find((shop) => shop.id === selectedSingleReportShopId) ?? null,
    [selectedSingleReportShopId, shops]
  );
  const isMainStoreSelected = selectedShop?.code === 'MAIN';
  const isServiceShopSelected = selectedShop?.supportsServices === true;
  /** True for any shop that performs sales — parts shops OR service shops */
  const shopHasSales = selectedShop?.supportsSales === true || selectedShop?.supportsServices === true;
  const shopHasPurchasing = selectedShop?.supportsPurchasing === true;
  const showSuperAdminServiceSuite = isSystemAdmin && isServiceShopSelected;

  const resetReportState = useCallback((nextReportKey: ReportKey) => {
    setReportKey(nextReportKey);
    setRows([]);
    setMeta({});
    setReportGeneratedAt(null);
    setReportSearch('');
    setSelectedReportRowKey(null);
    setReportLoadError(null);
  }, []);

  const serviceSuiteReportKeys = useMemo<Record<Exclude<ServiceSuiteTabKey, 'sms'>, ReportKey[]>>(
    () => ({
      reports: [
        'service-bookings',
        'service-jobs-status',
        'bike-wash-report',
        'credit-outstanding-dues',
        'daily-invoices-sales',
        'liftwise-report-details',
        'liftwise-totals',
        'liftwise-percentage',
        'time-consumed',
        'multiple-visits',
        'average-bikes',
        'old-new-customers',
        'leftout-customers'
      ],
      expenses: [
        'service-cash-profit-expense',
        'daily-labour-amount',
        'labour-over-500',
        'discount-report',
        'commission-report',
        'machining-amount',
        'electrician-labour',
        'seat-poshish',
        'computer-fee',
        'incentive-calculation',
        'cash-ledger',
        'sales-ledger',
        'ledger-summary',
        'ledger-summary-last-payment',
        'sale-trend',
        'salesman-sale'
      ],
      claim: ['warranty'],
      'parts-stock': [
        'today-in-out',
        'incoming-items',
        'outgoing-items',
        'sale-invoices',
        'stock-edit-report',
        'sales-profit',
        'cost-of-goods-sold',
        'service-parts-sale-report',
        'service-parts-sale-liftwise',
        'service-parts-sale',
        'returns-report',
        'inventory-stock',
        'inventory-movement'
      ]
    }),
    []
  );

  const visibleReportOptions = useMemo(
    () =>
      reportOptions.filter((option) => {
        if (!canAccessReportByRole(userRoles, option.value)) {
          return false;
        }
        if (isMultiShopsReportScope) {
          return ALL_SHOPS_REPORT_KEYS.has(option.value);
        }
        // Sales/inventory reports: visible to any shop that does sales (parts or service)
        if (SALES_REPORT_KEYS.has(option.value) && !shopHasSales) {
          return false;
        }
        // Purchase reports: only for shops with purchasing enabled
        if (PURCHASING_REPORT_KEYS.has(option.value) && !shopHasPurchasing) {
          return false;
        }
        // Tyres/specialty reports: still MAIN store only
        if (MAIN_ONLY_REPORT_KEYS.has(option.value) && !isMainStoreSelected) {
          return false;
        }
        // Service suite reports: only for service shops
        if (SERVICE_SECTION_REPORT_KEYS.has(option.value) && !isServiceShopSelected) {
          return false;
        }
        return true;
      }),
    [isMainStoreSelected, isMultiShopsReportScope, isServiceShopSelected, shopHasPurchasing, shopHasSales, userRoles]
  );

  const suiteScopedVisibleReportOptions = useMemo(() => {
    if (!showSuperAdminServiceSuite || serviceSuiteTab === 'sms') {
      return visibleReportOptions;
    }
    const allowedKeys = new Set(serviceSuiteReportKeys[serviceSuiteTab]);
    return visibleReportOptions.filter((option) => allowedKeys.has(option.value));
  }, [serviceSuiteReportKeys, serviceSuiteTab, showSuperAdminServiceSuite, visibleReportOptions]);

  const groupedVisibleReportOptions = useMemo(() => {
    const visibleMap = new Map(suiteScopedVisibleReportOptions.map((option) => [option.value, option]));
    return REPORT_GROUPS.map((group) => ({
      label: group.label,
      options: group.keys
        .map((key) => visibleMap.get(key))
        .filter((option): option is (typeof reportOptions)[number] => Boolean(option))
    })).filter((group) => group.options.length > 0);
  }, [suiteScopedVisibleReportOptions]);

  const activeFilterKeys = useMemo<FilterKey[]>(() => {
    const keys = REPORT_FILTERS[reportKey] ?? [];
    const withoutServiceCustomerFilter = SERVICE_REG_PRIMARY_REPORT_KEYS.has(reportKey)
      ? keys.filter((key) => key !== 'customerId')
      : keys;
    const unsafeMultiScopeFilters = isMultiShopsReportScope ? new Set(MULTI_SCOPE_UNSAFE_FILTERS[reportKey] ?? []) : null;
    return unsafeMultiScopeFilters
      ? withoutServiceCustomerFilter.filter((key) => !unsafeMultiScopeFilters.has(key))
      : withoutServiceCustomerFilter;
  }, [isMultiShopsReportScope, reportKey]);
  const useClassicReportLayout = true;
  const requiredMasterLoads = useMemo(
    () => ({
      customers: activeFilterKeys.includes('customerId'),
      suppliers: activeFilterKeys.includes('supplierId'),
      categories: activeFilterKeys.includes('categoryId'),
      parts: activeFilterKeys.includes('partId') || activeFilterKeys.includes('categoryId'),
      serviceTypes: activeFilterKeys.includes('serviceTypeId'),
      platforms: activeFilterKeys.includes('platformId'),
      employees: activeFilterKeys.includes('employeeId'),
      accountHeads: activeFilterKeys.includes('accountHeadId')
    }),
    [activeFilterKeys]
  );

  useEffect(() => {
    if (visibleReportOptions.length === 0) {
      return;
    }
    if (!suiteScopedVisibleReportOptions.some((option) => option.value === reportKey) && suiteScopedVisibleReportOptions[0]) {
      resetReportState(suiteScopedVisibleReportOptions[0].value);
    }
  }, [reportKey, resetReportState, suiteScopedVisibleReportOptions, visibleReportOptions.length]);

  useEffect(() => {
    if (!showSuperAdminServiceSuite) {
      if (serviceSuiteTab !== 'reports') {
        setServiceSuiteTab('reports');
      }
      return;
    }
    if (serviceSuiteTab === 'sms') {
      return;
    }
    const allowedKeys = new Set(serviceSuiteReportKeys[serviceSuiteTab]);
    if (!allowedKeys.has(reportKey) && suiteScopedVisibleReportOptions[0]) {
      resetReportState(suiteScopedVisibleReportOptions[0].value);
    }
  }, [reportKey, resetReportState, serviceSuiteReportKeys, serviceSuiteTab, showSuperAdminServiceSuite, suiteScopedVisibleReportOptions]);

  useEffect(() => {
    if (reportKey !== 'today-in-out') {
      return;
    }

    setFilters((prev) => ({
      ...prev,
      from: dayjs().startOf('day'),
      to: dayjs().endOf('day')
    }));
  }, [reportKey]);

  const departmentOptions = useMemo(() => {
    const unique = Array.from(new Set(employees.map((employee) => employee.department).filter(Boolean)));
    return unique.map((department) => ({ value: String(department), label: String(department) }));
  }, [employees]);

  const designationOptions = useMemo(() => {
    const unique = Array.from(new Set(employees.map((employee) => employee.designation).filter(Boolean)));
    return unique.map((designation) => ({ value: String(designation), label: String(designation) }));
  }, [employees]);

  const filteredPartOptions = useMemo(() => {
    if (!filters.categoryId) {
      return parts;
    }
    return parts.filter((part) => part.categoryId === filters.categoryId);
  }, [filters.categoryId, parts]);
  const shopFilterOptions = useMemo(
    () =>
      shops.map((shop) => ({
        value: shop.id,
        label: `${shop.code} - ${shop.name}`
      })),
    [shops]
  );
  const customerFilterOptions = useMemo(
    () =>
      customers.map((customer) => ({
        value: customer.id,
        label: `${customer.code ?? 'CUS'} - ${customer.fullName ?? customer.name ?? 'Customer'}`
      })),
    [customers]
  );
  const supplierFilterOptions = useMemo(
    () =>
      suppliers.map((supplier) => ({
        value: supplier.id,
        label: `${supplier.code ?? 'SUP'} - ${supplier.name ?? 'Supplier'}`
      })),
    [suppliers]
  );
  const categoryFilterOptions = useMemo(
    () => categories.map((category) => ({ value: category.id, label: category.name ?? 'Category' })),
    [categories]
  );
  const partFilterSelectOptions = useMemo(
    () =>
      filteredPartOptions.map((part) => ({
        value: part.id,
        label: `${part.code ?? 'PRD'} - ${part.name ?? 'Product'}`
      })),
    [filteredPartOptions]
  );
  const serviceTypeFilterOptions = useMemo(
    () => serviceTypes.map((type) => ({ value: type.id, label: type.name ?? 'Service Type' })),
    [serviceTypes]
  );
  const platformFilterOptions = useMemo(
    () =>
      platforms.map((platform) => ({
        value: platform.id,
        label: platform.platformNo
          ? `P-${String(platform.platformNo).padStart(2, '0')} - ${platform.name ?? 'Platform'}`
          : platform.name ?? 'Platform'
      })),
    [platforms]
  );
  const employeeFilterOptions = useMemo(
    () =>
      employees.map((employee) => ({
        value: employee.id,
        label: `${employee.fullName ?? 'Employee'}${employee.designation ? ` (${employee.designation})` : ''}`
      })),
    [employees]
  );
  const accountHeadFilterOptions = useMemo(
    () =>
      accountHeads.map((head) => ({
        value: head.id,
        label: `${head.code ?? 'ACC'} - ${head.name ?? 'Account Head'}`
      })),
    [accountHeads]
  );

  useEffect(() => {
    if (!selectedSingleReportShopId) {
      setCustomers([]);
      setSuppliers([]);
      setCategories([]);
      setParts([]);
      setServiceTypes([]);
      setPlatforms([]);
      setEmployees([]);
      setAccountHeads([]);
      return;
    }

    const loadMasters = async () => {
      const settled = await Promise.allSettled([
        requiredMasterLoads.customers ? api.get('/customers', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] }),
        requiredMasterLoads.suppliers ? api.get('/suppliers', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] }),
        requiredMasterLoads.categories ? api.get('/inventory/categories', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] }),
        requiredMasterLoads.parts ? api.get('/inventory/parts', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] }),
        requiredMasterLoads.serviceTypes ? api.get('/services/types', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] }),
        requiredMasterLoads.platforms ? api.get('/services/platforms', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] }),
        requiredMasterLoads.employees ? api.get('/hr/employees', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] }),
        requiredMasterLoads.accountHeads ? api.get('/finance/account-heads', { params: { shopId: selectedSingleReportShopId } }) : Promise.resolve({ data: [] })
      ]);

      const nextCustomers = settled[0].status === 'fulfilled' ? settled[0].value.data : [];
      const nextSuppliers = settled[1].status === 'fulfilled' ? settled[1].value.data : [];
      const nextCategories = settled[2].status === 'fulfilled' ? settled[2].value.data : [];
      const nextParts = settled[3].status === 'fulfilled' ? settled[3].value.data : [];
      const nextServiceTypes = settled[4].status === 'fulfilled' ? settled[4].value.data : [];
      const nextPlatforms = settled[5].status === 'fulfilled' ? settled[5].value.data : [];
      const nextEmployees = settled[6].status === 'fulfilled' ? settled[6].value.data : [];
      const nextAccountHeads = settled[7].status === 'fulfilled' ? settled[7].value.data : [];

      setCustomers(nextCustomers);
      setSuppliers(nextSuppliers);
      setCategories(nextCategories);
      setParts(nextParts);
      setServiceTypes(nextServiceTypes);
      setPlatforms(nextPlatforms);
      setEmployees(nextEmployees);
      setAccountHeads(nextAccountHeads);

      setFilters((prev) => ({
        ...prev
      }));
    };

    loadMasters().catch(() => {
      setCustomers([]);
      setSuppliers([]);
      setCategories([]);
      setParts([]);
      setServiceTypes([]);
      setPlatforms([]);
      setEmployees([]);
      setAccountHeads([]);
    });
  }, [requiredMasterLoads, selectedSingleReportShopId]);

  const buildReportParams = () => {
    const params: Record<string, unknown> = {};

    if (selectedSingleReportShopId) {
      params.shopId = selectedSingleReportShopId;
    } else if (isMultiShopsReportScope) {
      params.shopIds = normalizedReportScopeShopIds.join(',');
    }

    if (activeFilterKeys.includes('from') && filters.from) {
      params.from = filters.from.startOf('day').toISOString();
    }
    if (activeFilterKeys.includes('to') && filters.to) {
      params.to = filters.to.endOf('day').toISOString();
    }

    if (activeFilterKeys.includes('customerId') && filters.customerId) {
      params.customerId = filters.customerId;
    }
    if (activeFilterKeys.includes('supplierId') && filters.supplierId) {
      params.supplierId = filters.supplierId;
    }
    if (activeFilterKeys.includes('categoryId') && filters.categoryId) {
      params.categoryId = filters.categoryId;
    }
    if (activeFilterKeys.includes('partId') && filters.partId) {
      params.partId = filters.partId;
    }
    if (activeFilterKeys.includes('serviceTypeId') && filters.serviceTypeId) {
      params.serviceTypeId = filters.serviceTypeId;
    }
    if (activeFilterKeys.includes('platformId') && filters.platformId) {
      params.platformId = filters.platformId;
    }
    if (activeFilterKeys.includes('employeeId') && filters.employeeId) {
      if (reportKey === 'service-jobs-status') {
        params.assignedToId = filters.employeeId;
      } else {
        params.employeeId = filters.employeeId;
      }
    }
    if (activeFilterKeys.includes('accountHeadId') && filters.accountHeadId) {
      params.accountHeadId = filters.accountHeadId;
    }
    if (activeFilterKeys.includes('status') && filters.status) {
      params.status = filters.status;
    }
    if (activeFilterKeys.includes('saleType') && filters.saleType) {
      params.saleType = filters.saleType;
    }
    if (activeFilterKeys.includes('txnType') && filters.txnType) {
      params.txnType = filters.txnType;
    }
    if (activeFilterKeys.includes('direction') && filters.direction) {
      params.direction = filters.direction;
    }
    if (activeFilterKeys.includes('source') && filters.source) {
      params.source = filters.source;
    }
    if (activeFilterKeys.includes('payrollMonth') && filters.payrollMonth) {
      params.month = filters.payrollMonth;
    }
    if (activeFilterKeys.includes('lowStockOnly') && filters.lowStockOnly) {
      params.lowStockOnly = filters.lowStockOnly === 'true';
    }
    if (activeFilterKeys.includes('fromShopId') && filters.fromShopId) {
      params.fromShopId = filters.fromShopId;
    }
    if (activeFilterKeys.includes('toShopId') && filters.toShopId) {
      params.toShopId = filters.toShopId;
    }
    if (activeFilterKeys.includes('department') && filters.department) {
      params.department = filters.department;
    }
    if (activeFilterKeys.includes('designation') && filters.designation) {
      params.designation = filters.designation;
    }
    if (activeFilterKeys.includes('isActive') && filters.isActive) {
      params.isActive = filters.isActive === 'true';
    }

    return params;
  };

  const loadReport = async () => {
    if (!selectedSingleReportShopId && !isMultiShopsReportScope && reportKey !== 'shop-operations') {
      return;
    }

    if (!canAccessReportByRole(userRoles, reportKey)) {
      const detail = 'No role access for this report';
      setReportLoadError(detail);
      message.error(detail);
      return;
    }

    try {
      setReportLoadError(null);
      const params = buildReportParams();

      if (reportKey === 'shop-operations') {
        const res = await api.get('/reports/shop-operations', { params });
        setRows(res.data.rows || []);
        setMeta({ count: res.data.rows?.length || 0 });
        setReportGeneratedAt(dayjs());
        setSelectedReportRowKey(null);
        return;
      }

      if (reportKey === 'customer-sales-history') {
        if (!filters.customerId) {
          const detail = 'Select customer before running Customer Sales History.';
          setReportLoadError(detail);
          message.error(detail);
          return;
        }

        const res = await api.get(`/reports/customer-sales-history/${filters.customerId}`, { params });
        setRows(res.data.rows || []);
        const copy = { ...res.data };
        delete copy.rows;
        delete copy.sales;
        setMeta(copy);
        setReportGeneratedAt(dayjs());
        setSelectedReportRowKey(null);
        return;
      }

      const res = await api.get(`/reports/${reportKey}`, { params });
      setRows(res.data.rows || []);
      const copy = { ...res.data };
      delete copy.rows;
      setMeta(copy);
      setReportGeneratedAt(dayjs());
      setSelectedReportRowKey(null);
    } catch (error: unknown) {
      const detail = getApiErrorMessage(error, 'Failed to load report');
      setReportLoadError(detail);
      message.error(detail);
    }
  };

  const selectedReportLabel = useMemo(
    () => reportOptions.find((option) => option.value === reportKey)?.label ?? 'Report',
    [reportKey]
  );

  const columnKeys = useMemo(() => {
    if (!rows.length) {
      return [];
    }

    return getVisibleColumnKeys(rows, reportKey);
  }, [reportKey, rows]);

  const reportRowSearchIndex = useMemo(
    () =>
      rows.map((row) => ({
        row,
        searchText: buildReportSearchText(row)
      })),
    [rows]
  );

  const filteredRows = useMemo(() => {
    const searchTerm = deferredReportSearch.trim().toLowerCase();
    if (!searchTerm) {
      return rows;
    }

    return reportRowSearchIndex
      .filter((entry) => entry.searchText.includes(searchTerm))
      .map((entry) => entry.row);
  }, [deferredReportSearch, reportRowSearchIndex, rows]);

  const selectedReportRowIndex = useMemo(
    () => filteredRows.findIndex((row, index) => getReportRowKey(row, index) === selectedReportRowKey),
    [filteredRows, selectedReportRowKey]
  );

  const selectedReportRow = selectedReportRowIndex >= 0 ? filteredRows[selectedReportRowIndex] : null;

  useEffect(() => {
    if (selectedReportRowKey && selectedReportRowIndex === -1) {
      setSelectedReportRowKey(null);
    }
  }, [selectedReportRowIndex, selectedReportRowKey]);

  const summaryItems = useMemo(() => {
    const items: Array<{ key: string; label: string; value: string | number; numeric: boolean }> = [];

    Object.entries(meta).forEach(([key, value]) => {
      if (value === null || value === undefined) {
        return;
      }

      if (key === 'from' || key === 'to' || key === 'month') {
        return;
      }

      if (typeof value === 'number') {
        items.push({ key, label: humanizeKey(key), value, numeric: true });
        return;
      }

      if (typeof value === 'string' || typeof value === 'boolean') {
        items.push({ key, label: humanizeKey(key), value: flattenValue(value), numeric: false });
        return;
      }

      if (Array.isArray(value)) {
        items.push({
          key,
          label: `${humanizeKey(key)} Count`,
          value: value.length,
          numeric: true
        });
        return;
      }

      if (isRecord(value)) {
        if (key === 'customer') {
          items.push({ key, label: 'Customer', value: flattenValue(value), numeric: false });
          return;
        }

        Object.entries(value).forEach(([nestedKey, nestedValue]) => {
          if (nestedValue === null || nestedValue === undefined) {
            return;
          }

          if (typeof nestedValue === 'number') {
            const label =
              key === 'grouped'
                ? `${formatStatus(nestedKey)} Jobs`
                : `${humanizeKey(key)} ${humanizeKey(nestedKey)}`;
            items.push({
              key: `${key}.${nestedKey}`,
              label,
              value: nestedValue,
              numeric: true
            });
            return;
          }

          if (typeof nestedValue === 'string' || typeof nestedValue === 'boolean') {
            items.push({
              key: `${key}.${nestedKey}`,
              label: `${humanizeKey(key)} ${humanizeKey(nestedKey)}`,
              value: flattenValue(nestedValue),
              numeric: false
            });
          }
        });
      }
    });

    return items;
  }, [meta]);

  const primaryTotal = useMemo(() => getPrimaryReportTotal(reportKey, meta), [meta, reportKey]);

  const classicSummaryItems = useMemo(() => {
    const entries: Array<{ key: string; label: string; value: string | number; numeric: boolean }> = [];
    const seen = new Set<string>();

    if (primaryTotal) {
      entries.push({ key: primaryTotal.key, label: primaryTotal.label, value: primaryTotal.value, numeric: false });
      seen.add(primaryTotal.key);
    }

    summaryItems.forEach((item) => {
      if (seen.has(item.key) || entries.length >= 6) {
        return;
      }
      entries.push(item);
      seen.add(item.key);
    });

    if (!entries.length) {
      entries.push({ key: 'rows', label: 'Rows', value: rows.length, numeric: true });
    }

    return entries;
  }, [primaryTotal, rows.length, summaryItems]);

  const periodLabel = useMemo(() => {
    if (meta.from && meta.to) {
      return `${formatDateLabel(meta.from)} to ${formatDateLabel(meta.to)}`;
    }
    if (meta.month) {
      return `Month: ${String(meta.month)}`;
    }
    if (activeFilterKeys.includes('from') || activeFilterKeys.includes('to')) {
      if (filters.from || filters.to) {
        return `${filters.from ? filters.from.format('DD MMM YYYY') : '...'} to ${filters.to ? filters.to.format('DD MMM YYYY') : '...'}`;
      }
    }
    return '';
  }, [activeFilterKeys, filters.from, filters.to, meta]);

  const renderFilterControl = (key: FilterKey) => {
    switch (key) {
      case 'from':
        return (
          <DatePicker
            style={{ width: '100%' }}
            format="DD/MM/YYYY"
            value={filters.from}
            disabledDate={(current) => Boolean(current && current.isAfter(dayjs().endOf('day')))}
            onChange={(value) => setFilters((prev) => ({ ...prev, from: value }))}
          />
        );
      case 'to':
        return (
          <DatePicker
            style={{ width: '100%' }}
            format="DD/MM/YYYY"
            value={filters.to}
            disabledDate={(current) => Boolean(current && current.isAfter(dayjs().endOf('day')))}
            onChange={(value) => setFilters((prev) => ({ ...prev, to: value }))}
          />
        );
      case 'customerId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All parties"
            value={filters.customerId}
            onChange={(value) => setFilters((prev) => ({ ...prev, customerId: value, supplierId: undefined }))}
            options={customerFilterOptions}
          />
        );
      case 'supplierId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All parties"
            value={filters.supplierId}
            onChange={(value) => setFilters((prev) => ({ ...prev, supplierId: value, customerId: undefined }))}
            options={supplierFilterOptions}
          />
        );
      case 'categoryId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All categories"
            value={filters.categoryId}
            onChange={(value) =>
              setFilters((prev) => ({
                ...prev,
                categoryId: value,
                partId: prev.partId && filteredPartOptions.some((part) => part.id === prev.partId) ? prev.partId : undefined
              }))
            }
            options={categoryFilterOptions}
          />
        );
      case 'partId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All products"
            value={filters.partId}
            onChange={(value) => setFilters((prev) => ({ ...prev, partId: value }))}
            options={partFilterSelectOptions}
          />
        );
      case 'serviceTypeId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All service types"
            value={filters.serviceTypeId}
            onChange={(value) => setFilters((prev) => ({ ...prev, serviceTypeId: value }))}
            options={serviceTypeFilterOptions}
          />
        );
      case 'platformId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All platforms"
            value={filters.platformId}
            onChange={(value) => setFilters((prev) => ({ ...prev, platformId: value }))}
            options={platformFilterOptions}
          />
        );
      case 'employeeId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All employees"
            value={filters.employeeId}
            onChange={(value) => setFilters((prev) => ({ ...prev, employeeId: value }))}
            options={employeeFilterOptions}
          />
        );
      case 'accountHeadId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All account heads"
            value={filters.accountHeadId}
            onChange={(value) => setFilters((prev) => ({ ...prev, accountHeadId: value }))}
            options={accountHeadFilterOptions}
          />
        );
      case 'status':
        return (
          <Select
            allowClear
            placeholder="All statuses"
            value={filters.status}
            onChange={(value) => setFilters((prev) => ({ ...prev, status: value }))}
            options={STATUS_OPTIONS[reportKey] ?? []}
          />
        );
      case 'saleType':
        return (
          <Select
            allowClear
            placeholder="All sale types"
            value={filters.saleType}
            onChange={(value) => setFilters((prev) => ({ ...prev, saleType: value }))}
            options={SALE_TYPE_OPTIONS as unknown as Array<{ value: string; label: string }>}
          />
        );
      case 'txnType':
        return (
          <Select
            allowClear
            placeholder="All movement types"
            value={filters.txnType}
            onChange={(value) => setFilters((prev) => ({ ...prev, txnType: value }))}
            options={TXN_TYPE_OPTIONS}
          />
        );
      case 'direction':
        return (
          <Select
            allowClear
            placeholder="All directions"
            value={filters.direction}
            onChange={(value) => setFilters((prev) => ({ ...prev, direction: value }))}
            options={DIRECTION_OPTIONS}
          />
        );
      case 'source':
        return (
          <Select
            allowClear
            placeholder="All sources"
            value={filters.source}
            onChange={(value) => setFilters((prev) => ({ ...prev, source: value }))}
            options={SOURCE_OPTIONS}
          />
        );
      case 'payrollMonth':
        return (
          <DatePicker
            picker="month"
            style={{ width: '100%' }}
            format="MM/YYYY"
            value={filters.payrollMonth ? dayjs(`${filters.payrollMonth}-01`) : null}
            disabledDate={(current) => Boolean(current && current.endOf('month').isAfter(dayjs().endOf('day')))}
            onChange={(value) => setFilters((prev) => ({ ...prev, payrollMonth: value ? value.format('YYYY-MM') : undefined }))}
          />
        );
      case 'lowStockOnly':
        return (
          <Select
            allowClear
            placeholder="All stock lines"
            value={filters.lowStockOnly}
            onChange={(value) => setFilters((prev) => ({ ...prev, lowStockOnly: value }))}
            options={LOW_STOCK_OPTIONS}
          />
        );
      case 'fromShopId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All requesting shops"
            value={filters.fromShopId}
            onChange={(value) => setFilters((prev) => ({ ...prev, fromShopId: value }))}
            options={shopFilterOptions}
          />
        );
      case 'toShopId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All supplying shops"
            value={filters.toShopId}
            onChange={(value) => setFilters((prev) => ({ ...prev, toShopId: value }))}
            options={shopFilterOptions}
          />
        );
      case 'department':
        return (
          <Select
            allowClear
            placeholder="All departments"
            value={filters.department}
            onChange={(value) => setFilters((prev) => ({ ...prev, department: value }))}
            options={departmentOptions}
          />
        );
      case 'designation':
        return (
          <Select
            allowClear
            placeholder="All designations"
            value={filters.designation}
            onChange={(value) => setFilters((prev) => ({ ...prev, designation: value }))}
            options={designationOptions}
          />
        );
      case 'isActive':
        return (
          <Select
            allowClear
            placeholder="All staff"
            value={filters.isActive}
            onChange={(value) => setFilters((prev) => ({ ...prev, isActive: value }))}
            options={IS_ACTIVE_OPTIONS}
          />
        );
      default:
        return null;
    }
  };

  const getFilterLabel = (key: FilterKey): string => {
    switch (key) {
      case 'from':
        return 'From Date';
      case 'to':
        return 'To Date';
      case 'customerId':
        return 'Party';
      case 'supplierId':
        return 'Party';
      case 'categoryId':
        return 'Product Category';
      case 'partId':
        return 'Product';
      case 'serviceTypeId':
        return 'Service Type';
      case 'platformId':
        return 'Platform';
      case 'employeeId':
        return 'Employee';
      case 'accountHeadId':
        return 'Account Head';
      case 'status':
        return 'Status';
      case 'txnType':
        return 'Movement Type';
      case 'direction':
        return 'Direction';
      case 'source':
        return 'Source';
      case 'payrollMonth':
        return 'Payroll Month';
      case 'lowStockOnly':
        return 'Stock View';
      case 'fromShopId':
        return 'Requesting Shop';
      case 'toShopId':
        return 'Supplying Shop';
      case 'department':
        return 'Department';
      case 'designation':
        return 'Designation';
      case 'isActive':
        return 'Employee State';
      default:
        return humanizeKey(key);
    }
  };

  const resolveOptionLabel = (
    options: ReadonlyArray<{ value: string; label: string }>,
    value: string | undefined,
    fallback = 'All'
  ): string => {
    if (!value) {
      return fallback;
    }
    return options.find((option) => option.value === value)?.label ?? value;
  };

  const resolveShopLabel = (shopId: string | undefined): string => {
    if (!shopId) {
      return 'All shops';
    }
    const foundShop = shops.find((shop) => shop.id === shopId);
    if (!foundShop) {
      return shopId;
    }
    return `${foundShop.code} - ${foundShop.name}`;
  };

  const resolveFilterValueLabel = (key: FilterKey): string => {
    switch (key) {
      case 'from':
        return filters.from ? filters.from.format('DD/MM/YYYY') : 'Any';
      case 'to':
        return filters.to ? filters.to.format('DD/MM/YYYY') : 'Any';
      case 'customerId': {
        if (!filters.customerId) {
          return 'All customers';
        }
        const customer = customers.find((row) => row.id === filters.customerId);
        return customer ? `${customer.code ?? 'CUS'} - ${customer.fullName ?? customer.name ?? 'Customer'}` : filters.customerId;
      }
      case 'supplierId': {
        if (!filters.supplierId) {
          return 'All suppliers';
        }
        const supplier = suppliers.find((row) => row.id === filters.supplierId);
        return supplier ? `${supplier.code ?? 'SUP'} - ${supplier.name ?? 'Supplier'}` : filters.supplierId;
      }
      case 'categoryId': {
        if (!filters.categoryId) {
          return 'All categories';
        }
        const category = categories.find((row) => row.id === filters.categoryId);
        return category?.name ?? filters.categoryId;
      }
      case 'partId': {
        if (!filters.partId) {
          return 'All products';
        }
        const part = parts.find((row) => row.id === filters.partId);
        return part ? `${part.code ?? 'PRD'} - ${part.name ?? 'Product'}` : filters.partId;
      }
      case 'serviceTypeId': {
        if (!filters.serviceTypeId) {
          return 'All service types';
        }
        const serviceType = serviceTypes.find((row) => row.id === filters.serviceTypeId);
        return serviceType?.name ?? filters.serviceTypeId;
      }
      case 'platformId': {
        if (!filters.platformId) {
          return 'All platforms';
        }
        const platform = platforms.find((row) => row.id === filters.platformId);
        return platform
          ? platform.platformNo
            ? `P-${String(platform.platformNo).padStart(2, '0')} - ${platform.name ?? 'Platform'}`
            : platform.name ?? filters.platformId
          : filters.platformId;
      }
      case 'employeeId': {
        if (!filters.employeeId) {
          return 'All employees';
        }
        const employee = employees.find((row) => row.id === filters.employeeId);
        return employee?.fullName ?? filters.employeeId;
      }
      case 'accountHeadId': {
        if (!filters.accountHeadId) {
          return 'All account heads';
        }
        const head = accountHeads.find((row) => row.id === filters.accountHeadId);
        return head ? `${head.code ?? 'ACC'} - ${head.name ?? 'Account Head'}` : filters.accountHeadId;
      }
      case 'status':
        return resolveOptionLabel(STATUS_OPTIONS[reportKey] ?? [], filters.status, 'All statuses');
      case 'saleType':
        return resolveOptionLabel(SALE_TYPE_OPTIONS, filters.saleType, 'All sale types');
      case 'txnType':
        return resolveOptionLabel(TXN_TYPE_OPTIONS, filters.txnType, 'All movement types');
      case 'direction':
        return resolveOptionLabel(DIRECTION_OPTIONS, filters.direction, 'All directions');
      case 'source':
        return resolveOptionLabel(SOURCE_OPTIONS, filters.source, 'All sources');
      case 'payrollMonth':
        return filters.payrollMonth ? dayjs(`${filters.payrollMonth}-01`).format('MMMM YYYY') : 'All months';
      case 'lowStockOnly':
        return resolveOptionLabel(LOW_STOCK_OPTIONS, filters.lowStockOnly, 'All stock lines');
      case 'fromShopId':
        return resolveShopLabel(filters.fromShopId);
      case 'toShopId':
        return resolveShopLabel(filters.toShopId);
      case 'department':
        return filters.department || 'All departments';
      case 'designation':
        return filters.designation || 'All designations';
      case 'isActive':
        return resolveOptionLabel(IS_ACTIVE_OPTIONS, filters.isActive, 'All staff');
      default:
        return '-';
    }
  };

  const selectedShopLabel =
    isAllShopsReportScope
      ? 'All shops'
      : isMultiShopsReportScope
        ? `${normalizedReportScopeShopIds.length} shops selected`
        : resolveShopLabel(selectedSingleReportShopId);
  const hiddenMultiScopeFilters = useMemo(
    () => (isMultiShopsReportScope ? MULTI_SCOPE_UNSAFE_FILTERS[reportKey] ?? [] : []),
    [isMultiShopsReportScope, reportKey]
  );
  const generatedAtLabel = (reportGeneratedAt ?? dayjs()).format('DD MMM YYYY, hh:mm:ss A');

  const visualPresentation = useMemo<ReportVisualPresentation | null>(() => {
    if (useClassicReportLayout) {
      return null;
    }
    if (!rows.length && !summaryItems.length) {
      return null;
    }

    const baseSubtitleParts = [selectedShopLabel];
    if (periodLabel) {
      baseSubtitleParts.push(periodLabel);
    }
    const baseSubtitle = baseSubtitleParts.join(' • ');

    const fallbackMetrics: ReportVisualMetric[] = summaryItems.slice(0, 4).map((item, index) => ({
      label: item.label,
      value: item.numeric ? formatWholeNumber(Number(item.value)) : String(item.value),
      tone: getMetricTone(index)
    }));

    const fallbackTable: ReportVisualTable = {
      title: 'Operational Snapshot',
      columns: columnKeys.slice(0, 5).map((key) => humanizeKey(key)),
      rows: capRows(
        rows.map((row) => columnKeys.slice(0, 5).map((key) => String(flattenValue(row[key], key)))),
        6
      ),
      note: rows.length > 6 ? `Showing 6 of ${rows.length} rows here. Full detail remains below.` : undefined
    };

    const buildFallback = (): ReportVisualPresentation => ({
      eyebrow: 'Business ERP Intelligence',
      title: selectedReportLabel,
      subtitle: baseSubtitle,
      metrics: fallbackMetrics.length
        ? fallbackMetrics
        : [{ label: 'Rows', value: formatWholeNumber(rows.length), tone: 'emerald' }],
      tables: fallbackTable.columns.length && fallbackTable.rows.length ? [fallbackTable] : []
    });

    if (reportKey === 'sales' || reportKey === 'customer-sales-history') {
      const totalRevenue = toNumberValue(meta.totalNet ?? meta.totalSpent) || rows.reduce((sum, row) => sum + toNumberValue(row.netTotal), 0);
      const totalPaid = toNumberValue(meta.totalPaid) || rows.reduce((sum, row) => sum + toNumberValue(row.paidTotal), 0);
      const totalDue = toNumberValue(meta.totalDue) || rows.reduce((sum, row) => sum + toNumberValue(row.dueTotal), 0);
      const invoiceCount = toNumberValue(meta.invoiceCount ?? meta.totalOrders) || rows.length;
      const averageTicket = invoiceCount ? totalRevenue / invoiceCount : 0;
      const collectionRate = totalRevenue > 0 ? (totalPaid / totalRevenue) * 100 : 0;

      const periodMap = new Map<string, { sortKey: number; revenue: number; invoices: number; paid: number; due: number }>();
      const customerMap = new Map<string, { revenue: number; invoices: number }>();
      const productMap = new Map<string, { qty: number; revenue: number; invoices: number }>();

      rows.forEach((row) => {
        const saleDate = toDateValue(row.saleDate) ?? toDateValue(row.createdAt);
        const bucket = saleDate ?? dayjs();
        const bucketLabel = bucket.startOf('week').format('DD MMM');
        const existingPeriod = periodMap.get(bucketLabel) ?? {
          sortKey: bucket.startOf('week').valueOf(),
          revenue: 0,
          invoices: 0,
          paid: 0,
          due: 0
        };
        existingPeriod.revenue += toNumberValue(row.netTotal);
        existingPeriod.invoices += 1;
        existingPeriod.paid += toNumberValue(row.paidTotal);
        existingPeriod.due += toNumberValue(row.dueTotal);
        periodMap.set(bucketLabel, existingPeriod);

        const customerLabel = getCustomerLabel(row);
        const customerEntry = customerMap.get(customerLabel) ?? { revenue: 0, invoices: 0 };
        customerEntry.revenue += toNumberValue(row.netTotal);
        customerEntry.invoices += 1;
        customerMap.set(customerLabel, customerEntry);

        const items = Array.isArray(row.items) ? row.items.filter(isRecord) : [];
        items.forEach((item) => {
          const part = isRecord(item.part) ? item.part : null;
          const itemLabel = getPartLabel(part, item);
          const productEntry = productMap.get(itemLabel) ?? { qty: 0, revenue: 0, invoices: 0 };
          productEntry.qty += toNumberValue(item.quantity);
          productEntry.revenue += toNumberValue(item.lineTotal);
          productEntry.invoices += 1;
          productMap.set(itemLabel, productEntry);
        });
      });

      const trendData = Array.from(periodMap.entries())
        .sort((a, b) => a[1].sortKey - b[1].sortKey)
        .slice(-6)
        .map(([label, value]) => ({
          label,
          value: value.revenue,
          secondaryValue: value.invoices,
          meta: `${value.invoices} inv`
        }));

      const mixSource = reportKey === 'customer-sales-history' ? productMap : customerMap;
      const mixTitle = reportKey === 'customer-sales-history' ? 'Product Revenue Mix' : 'Customer Revenue Mix';
      const mixData = Array.from(mixSource.entries())
        .sort((a, b) => b[1].revenue - a[1].revenue)
        .slice(0, 5)
        .map(([label, value]) => ({
          label,
          value: value.revenue,
          helper: reportKey === 'customer-sales-history' ? formatAmount(value.revenue) : `${value.invoices} invoices`
        }));

      const trendTable: ReportVisualTable = {
        title: 'Sales Breakdown',
        columns: ['Period', 'Revenue', 'Invoices', 'Collected %', 'Due'],
        rows: capRows(
          Array.from(periodMap.entries())
            .sort((a, b) => a[1].sortKey - b[1].sortKey)
            .map(([label, value]) => [
              label,
              formatAmount(value.revenue),
              formatWholeNumber(value.invoices),
              formatPercent(value.revenue > 0 ? (value.paid / value.revenue) * 100 : 0),
              formatAmount(value.due)
            ]),
          6
        )
      };

      const itemTable: ReportVisualTable = {
        title: reportKey === 'customer-sales-history' ? 'Top Purchased Items' : 'Top Performing Items',
        columns: ['Item', 'Qty', 'Revenue', 'Invoices'],
        rows: capRows(
          Array.from(productMap.entries())
            .sort((a, b) => b[1].revenue - a[1].revenue)
            .map(([label, value]) => [
              label,
              formatWholeNumber(value.qty),
              formatAmount(value.revenue),
              formatWholeNumber(value.invoices)
            ]),
          6
        ),
        note: productMap.size === 0 ? 'No line-item data found for the current filters.' : undefined
      };

      const customerName =
        reportKey === 'customer-sales-history' && isRecord(meta.customer)
          ? String(meta.customer.fullName ?? meta.customer.name ?? 'Customer')
          : null;

      return {
        eyebrow: reportKey === 'customer-sales-history' ? 'Customer Revenue Story' : 'Business ERP Intelligence',
        title: customerName ? `${customerName} Sales History` : 'Sales Performance Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Total Revenue', value: formatAmount(totalRevenue), helper: `${formatWholeNumber(invoiceCount)} invoices`, tone: 'emerald' },
          { label: 'Average Invoice', value: formatAmount(averageTicket), helper: 'Average billed amount', tone: 'ink' },
          { label: 'Collections', value: formatPercent(collectionRate), helper: `${formatAmount(totalPaid)} received`, tone: 'blue' },
          { label: 'Outstanding', value: formatAmount(totalDue), helper: totalDue > 0 ? 'Pending collection' : 'Fully settled', tone: 'gold' }
        ],
        barChart: {
          primaryLabel: 'Revenue',
          secondaryLabel: 'Invoices',
          data: trendData
        },
        donutChart: mixData.length
          ? {
              title: mixTitle,
              totalLabel: 'PKR',
              data: mixData
            }
          : undefined,
        tables: [trendTable, itemTable].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'inventory-stock') {
      const totalQty = rows.reduce((sum, row) => sum + toNumberValue(row.quantity), 0);
      const totalReserved = rows.reduce((sum, row) => sum + toNumberValue(row.reserved), 0);
      const lowStockCount = toNumberValue(meta.lowStockCount) || rows.filter((row) => {
        const part = isRecord(row.part) ? row.part : null;
        return part ? toNumberValue(row.quantity) <= toNumberValue(part.reorderLevel) : false;
      }).length;
      const outOfStockCount = rows.filter((row) => toNumberValue(row.quantity) <= 0).length;

      const topStockRows = rows
        .map((row) => {
          const part = isRecord(row.part) ? row.part : null;
          const label = part ? getPartLabel(part, {}) : String(flattenValue(row.part, 'part'));
          const qty = toNumberValue(row.quantity);
          const reserved = toNumberValue(row.reserved);
          const reorderLevel = part ? toNumberValue(part.reorderLevel) : 0;
          const stockValue = qty * (part ? toNumberValue(part.purchasePrice ?? part.salePrice) : 0);
          return { label, qty, reserved, reorderLevel, stockValue };
        })
        .sort((a, b) => b.qty - a.qty);

      return {
        eyebrow: 'Stock Control Studio',
        title: 'Inventory Stock Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'On Hand Qty', value: formatWholeNumber(totalQty), helper: `${formatWholeNumber(rows.length)} stock lines`, tone: 'emerald' },
          { label: 'Reserved Qty', value: formatWholeNumber(totalReserved), helper: 'Allocated against active demand', tone: 'ink' },
          { label: 'Low Stock', value: formatWholeNumber(lowStockCount), helper: 'Reached reorder threshold', tone: 'gold' },
          { label: 'Out of Stock', value: formatWholeNumber(outOfStockCount), helper: 'Immediate replenishment needed', tone: 'blue' }
        ],
        barChart: {
          primaryLabel: 'Qty',
          secondaryLabel: 'Reserved',
          data: topStockRows.slice(0, 6).map((item) => ({
            label: item.label.length > 12 ? `${item.label.slice(0, 12)}…` : item.label,
            value: item.qty,
            secondaryValue: item.reserved
          }))
        },
        donutChart: {
          title: 'Stock Health Mix',
          totalLabel: 'lines',
          data: [
            { label: 'Healthy', value: rows.filter((row) => {
              const part = isRecord(row.part) ? row.part : null;
              return part ? toNumberValue(row.quantity) > toNumberValue(part.reorderLevel) : false;
            }).length },
            { label: 'Low Stock', value: lowStockCount },
            { label: 'Out of Stock', value: outOfStockCount }
          ].filter((item) => item.value > 0)
        },
        tables: [
          {
            title: 'Low Stock Watchlist',
            columns: ['Part', 'On Hand', 'Reserved', 'Reorder Level'],
            rows: capRows(
              topStockRows
                .filter((item) => item.qty <= item.reorderLevel)
                .sort((a, b) => a.qty - b.qty)
                .map((item) => [
                  item.label,
                  formatWholeNumber(item.qty),
                  formatWholeNumber(item.reserved),
                  formatWholeNumber(item.reorderLevel)
                ]),
              6
            )
          },
          {
            title: 'Highest Stock Value',
            columns: ['Part', 'Qty', 'Approx. Value'],
            rows: capRows(
              [...topStockRows]
                .sort((a, b) => b.stockValue - a.stockValue)
                .map((item) => [item.label, formatWholeNumber(item.qty), formatAmount(item.stockValue)]),
              6
            )
          }
        ].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'inventory-movement') {
      const movementByType = new Map<string, { qty: number; count: number }>();
      const partMap = new Map<string, number>();
      let inboundQty = 0;
      let outboundQty = 0;

      rows.forEach((row) => {
        const txnType = typeof row.txnType === 'string' ? formatStatus(row.txnType) : 'Other';
        const qty = Math.abs(toNumberValue(row.quantity));
        const existing = movementByType.get(txnType) ?? { qty: 0, count: 0 };
        existing.qty += qty;
        existing.count += 1;
        movementByType.set(txnType, existing);

        if (typeof row.txnType === 'string' && /_IN$/.test(row.txnType)) {
          inboundQty += qty;
        } else {
          outboundQty += qty;
        }

        const partLabel = String(flattenValue(row.part, 'part'));
        partMap.set(partLabel, (partMap.get(partLabel) ?? 0) + qty);
      });

      return {
        eyebrow: 'Inventory Flow Monitor',
        title: 'Inventory Movement Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Movement Entries', value: formatWholeNumber(rows.length), helper: 'Logged stock transactions', tone: 'emerald' },
          { label: 'Inbound Qty', value: formatWholeNumber(inboundQty), helper: 'Receipts and positive adjustments', tone: 'blue' },
          { label: 'Outbound Qty', value: formatWholeNumber(outboundQty), helper: 'Sales, service, transfers and issues', tone: 'gold' },
          { label: 'Unique Parts', value: formatWholeNumber(partMap.size), helper: 'Distinct moving items', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Quantity',
          secondaryLabel: 'Entries',
          data: Array.from(movementByType.entries())
            .sort((a, b) => b[1].qty - a[1].qty)
            .slice(0, 6)
            .map(([label, value]) => ({ label, value: value.qty, secondaryValue: value.count }))
        },
        donutChart: {
          title: 'Movement Direction Mix',
          totalLabel: 'qty',
          data: [
            { label: 'Inbound', value: inboundQty, helper: formatWholeNumber(inboundQty) },
            { label: 'Outbound', value: outboundQty, helper: formatWholeNumber(outboundQty) }
          ].filter((item) => item.value > 0)
        },
        tables: [
          {
            title: 'Most Moved Parts',
            columns: ['Part', 'Moved Qty'],
            rows: capRows(
              Array.from(partMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'service-bookings') {
      const statusMap = new Map<string, number>();
      const serviceMap = new Map<string, number>();
      const bookingTrend = new Map<string, { sortKey: number; count: number }>();

      rows.forEach((row) => {
        const status = typeof row.status === 'string' ? formatStatus(row.status) : 'Unknown';
        statusMap.set(status, (statusMap.get(status) ?? 0) + 1);
        const serviceType = String(flattenValue(row.serviceType, 'serviceType'));
        serviceMap.set(serviceType, (serviceMap.get(serviceType) ?? 0) + 1);
        const bookingDate = toDateValue(row.preferredDate) ?? toDateValue(row.createdAt) ?? dayjs();
        const label = bookingDate.format('DD MMM');
        const bucket = bookingTrend.get(label) ?? { sortKey: bookingDate.valueOf(), count: 0 };
        bucket.count += 1;
        bookingTrend.set(label, bucket);
      });

      return {
        eyebrow: 'Service Demand Monitor',
        title: 'Service Booking Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Bookings', value: formatWholeNumber(rows.length), helper: 'Total scheduled requests', tone: 'emerald' },
          { label: 'Confirmed', value: formatWholeNumber(statusMap.get('Confirmed') ?? 0), helper: 'Ready to convert into job cards', tone: 'blue' },
          { label: 'New', value: formatWholeNumber(statusMap.get('New') ?? 0), helper: 'Awaiting confirmation', tone: 'ink' },
          { label: 'Jobs Opened', value: formatWholeNumber(toNumberValue(meta.completedJobs)), helper: 'Bookings already linked to jobs', tone: 'gold' }
        ],
        barChart: {
          primaryLabel: 'Bookings',
          data: Array.from(bookingTrend.entries())
            .sort((a, b) => a[1].sortKey - b[1].sortKey)
            .slice(-6)
            .map(([label, value]) => ({ label, value: value.count }))
        },
        donutChart: {
          title: 'Status Mix',
          totalLabel: 'jobs',
          data: Array.from(statusMap.entries()).map(([label, value]) => ({ label, value }))
        },
        tables: [
          {
            title: 'Demand by Service Type',
            columns: ['Service Type', 'Bookings'],
            rows: capRows(
              Array.from(serviceMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'service-jobs-status') {
      const statusMap = new Map<string, number>();
      const serviceMap = new Map<string, number>();
      const mechanicMap = new Map<string, number>();
      const platformMap = new Map<string, number>();
      let billTotal = 0;
      let unassignedMinutesTotal = 0;
      let onLiftMinutesTotal = 0;
      let inspectionMinutesTotal = 0;

      rows.forEach((row) => {
        const status = typeof row.status === 'string' ? formatStatus(row.status) : 'Unknown';
        statusMap.set(status, (statusMap.get(status) ?? 0) + 1);
        const serviceType = String(flattenValue(row.serviceType, 'serviceType'));
        serviceMap.set(serviceType, (serviceMap.get(serviceType) ?? 0) + 1);
        const mechanic = String(flattenValue(row.assignedTo, 'assignedTo'));
        mechanicMap.set(mechanic, (mechanicMap.get(mechanic) ?? 0) + 1);
        const platform = String(flattenValue(row.platform, 'platform'));
        platformMap.set(platform, (platformMap.get(platform) ?? 0) + 1);
        billTotal += toNumberValue(row.grandTotal);
        unassignedMinutesTotal += toNumberValue(row.unassignedMinutes);
        onLiftMinutesTotal += toNumberValue(row.onLiftMinutes);
        inspectionMinutesTotal += toNumberValue(row.inspectionMinutes);
      });

      const averageJobs = rows.length || 1;

      return {
        eyebrow: 'Workshop Operations Monitor',
        title: 'Service Job Status Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Open Jobs', value: formatWholeNumber(rows.length), helper: 'Jobs currently in system', tone: 'emerald' },
          { label: 'In Progress', value: formatWholeNumber(statusMap.get('In Progress') ?? 0), helper: 'Vehicles active on platforms', tone: 'blue' },
          {
            label: 'Inspection / Billing',
            value: formatWholeNumber((statusMap.get('Inspection') ?? 0) + (statusMap.get('Waiting Bill') ?? 0)),
            helper: 'Jobs past platform stage',
            tone: 'gold'
          },
          { label: 'Bill Value', value: formatAmount(billTotal), helper: 'Current total value in open jobs', tone: 'ink' },
          {
            label: 'Avg Unassigned',
            value: `${formatWholeNumber(Math.round(unassignedMinutesTotal / averageJobs))} min`,
            helper: 'Time before lift assignment',
            tone: 'blue'
          },
          {
            label: 'Avg On Lift',
            value: `${formatWholeNumber(Math.round(onLiftMinutesTotal / averageJobs))} min`,
            helper: 'Time spent on platform',
            tone: 'emerald'
          },
          {
            label: 'Avg Inspection',
            value: `${formatWholeNumber(Math.round(inspectionMinutesTotal / averageJobs))} min`,
            helper: 'Inspection duration',
            tone: 'gold'
          }
        ],
        barChart: {
          primaryLabel: 'Jobs',
          data: Array.from(statusMap.entries()).map(([label, value]) => ({ label, value }))
        },
        donutChart: {
          title: 'Service Mix',
          totalLabel: 'jobs',
          data: Array.from(serviceMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([label, value]) => ({ label, value, helper: `${value} jobs` }))
        },
        tables: [
          {
            title: 'Team Load',
            columns: ['Technician', 'Jobs Assigned'],
            rows: capRows(
              Array.from(mechanicMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          },
          {
            title: 'Platform Load',
            columns: ['Platform', 'Jobs'],
            rows: capRows(
              Array.from(platformMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'supplier-purchases') {
      const supplierRows = rows.map((row) => ({
        supplier: String(flattenValue(row.supplier, 'supplier')),
        totalOrders: toNumberValue(row.totalOrders),
        totalAmount: toNumberValue(row.totalAmount)
      }));
      const totalSpend = supplierRows.reduce((sum, row) => sum + row.totalAmount, 0);
      const totalOrders = supplierRows.reduce((sum, row) => sum + row.totalOrders, 0);

      return {
        eyebrow: 'Procurement Intelligence',
        title: 'Supplier Purchase Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Supplier Spend', value: formatAmount(totalSpend), helper: `${formatWholeNumber(totalOrders)} orders`, tone: 'emerald' },
          { label: 'Suppliers Active', value: formatWholeNumber(supplierRows.length), helper: 'Suppliers in current range', tone: 'ink' },
          { label: 'Average Order', value: formatAmount(totalOrders ? totalSpend / totalOrders : 0), helper: 'Average PO size', tone: 'blue' },
          { label: 'Top Supplier Share', value: formatPercent(totalSpend ? (Math.max(...supplierRows.map((row) => row.totalAmount), 0) / totalSpend) * 100 : 0), helper: 'Largest spend concentration', tone: 'gold' }
        ],
        barChart: {
          primaryLabel: 'Spend',
          secondaryLabel: 'Orders',
          data: supplierRows
            .sort((a, b) => b.totalAmount - a.totalAmount)
            .slice(0, 6)
            .map((row) => ({ label: row.supplier, value: row.totalAmount, secondaryValue: row.totalOrders }))
        },
        donutChart: {
          title: 'Supplier Spend Mix',
          totalLabel: 'PKR',
          data: supplierRows
            .sort((a, b) => b.totalAmount - a.totalAmount)
            .slice(0, 5)
            .map((row) => ({ label: row.supplier, value: row.totalAmount, helper: formatAmount(row.totalAmount) }))
        },
        tables: [
          {
            title: 'Supplier Leaderboard',
            columns: ['Supplier', 'Orders', 'Spend'],
            rows: capRows(
              supplierRows
                .sort((a, b) => b.totalAmount - a.totalAmount)
                .map((row) => [row.supplier, formatWholeNumber(row.totalOrders), formatAmount(row.totalAmount)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'warranty') {
      const totalWarranties = toNumberValue(meta.totalWarranties) || rows.length;
      const totalClaims = toNumberValue(meta.totalClaims);
      const activeCount = toNumberValue(meta.active);
      const expiredCount = toNumberValue(meta.expired);
      const partMap = new Map<string, number>();

      rows.forEach((row) => {
        const partLabel = String(flattenValue(row.part, 'part'));
        partMap.set(partLabel, (partMap.get(partLabel) ?? 0) + 1);
      });

      return {
        eyebrow: 'Warranty Coverage Monitor',
        title: 'Warranty Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Active Warranties', value: formatWholeNumber(activeCount), helper: `${formatWholeNumber(totalWarranties)} total records`, tone: 'emerald' },
          { label: 'Claims Logged', value: formatWholeNumber(totalClaims), helper: totalWarranties ? formatPercent((totalClaims / totalWarranties) * 100) : '0%', tone: 'blue' },
          { label: 'Expired', value: formatWholeNumber(expiredCount), helper: 'Coverage already closed', tone: 'gold' },
          { label: 'Open Coverage', value: formatWholeNumber(totalWarranties - expiredCount), helper: 'Still within warranty window', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Coverage',
          data: [
            { label: 'Active', value: activeCount },
            { label: 'Expired', value: expiredCount },
            { label: 'Claims', value: totalClaims }
          ]
        },
        donutChart: {
          title: 'Coverage by Part',
          totalLabel: 'records',
          data: Array.from(partMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([label, value]) => ({ label, value }))
        },
        tables: [
          {
            title: 'Top Warranty Parts',
            columns: ['Part', 'Warranty Lines'],
            rows: capRows(
              Array.from(partMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'employee') {
      const activeCount = rows.filter((row) => !!row.isActive).length;
      const inactiveCount = rows.length - activeCount;
      const departmentMap = new Map<string, number>();
      const designationMap = new Map<string, number>();
      let salaryTotal = 0;

      rows.forEach((row) => {
        departmentMap.set(String(flattenValue(row.department, 'department')), (departmentMap.get(String(flattenValue(row.department, 'department'))) ?? 0) + 1);
        designationMap.set(String(flattenValue(row.designation, 'designation')), (designationMap.get(String(flattenValue(row.designation, 'designation'))) ?? 0) + 1);
        salaryTotal += toNumberValue(row.basicSalary);
      });

      return {
        eyebrow: 'People & Capacity',
        title: 'Employee Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Total Employees', value: formatWholeNumber(rows.length), helper: `${formatWholeNumber(activeCount)} active`, tone: 'emerald' },
          { label: 'Inactive', value: formatWholeNumber(inactiveCount), helper: 'Offboarded or paused staff', tone: 'gold' },
          { label: 'Departments', value: formatWholeNumber(departmentMap.size), helper: 'Operational spread', tone: 'ink' },
          { label: 'Avg Basic Salary', value: formatAmount(rows.length ? salaryTotal / rows.length : 0), helper: 'Base monthly salary average', tone: 'blue' }
        ],
        barChart: {
          primaryLabel: 'Employees',
          data: Array.from(departmentMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([label, value]) => ({ label, value }))
        },
        donutChart: {
          title: 'Designation Mix',
          totalLabel: 'staff',
          data: Array.from(designationMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([label, value]) => ({ label, value }))
        },
        tables: [
          {
            title: 'Department Strength',
            columns: ['Department', 'Employees'],
            rows: capRows(
              Array.from(departmentMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'payroll') {
      const totalNet = toNumberValue(meta.total) || rows.reduce((sum, row) => sum + toNumberValue(row.netSalary), 0);
      const allowanceTotal = rows.reduce((sum, row) => sum + toNumberValue(row.allowances), 0);
      const deductionTotal = rows.reduce((sum, row) => sum + toNumberValue(row.deductions), 0);
      const departmentMap = new Map<string, number>();

      rows.forEach((row) => {
        const employee = isRecord(row.employee) ? row.employee : null;
        const department = employee ? String(employee.department ?? 'Unassigned') : 'Unassigned';
        departmentMap.set(department, (departmentMap.get(department) ?? 0) + toNumberValue(row.netSalary));
      });

      return {
        eyebrow: 'Payroll Control Panel',
        title: 'Payroll Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Net Payroll', value: formatAmount(totalNet), helper: `${formatWholeNumber(rows.length)} payroll slips`, tone: 'emerald' },
          { label: 'Allowances', value: formatAmount(allowanceTotal), helper: 'Additions paid this month', tone: 'blue' },
          { label: 'Deductions', value: formatAmount(deductionTotal), helper: 'Recoveries and penalties', tone: 'gold' },
          { label: 'Average Net Pay', value: formatAmount(rows.length ? totalNet / rows.length : 0), helper: 'Mean payout per employee', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Net Salary',
          secondaryLabel: 'Gross Salary',
          data: rows
            .map((row) => ({
              label: String(flattenValue(row.employee, 'employee')),
              value: toNumberValue(row.netSalary),
              secondaryValue: toNumberValue(row.grossSalary)
            }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 6)
        },
        donutChart: {
          title: 'Department Payroll Mix',
          totalLabel: 'PKR',
          data: Array.from(departmentMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([label, value]) => ({ label, value, helper: formatAmount(value) }))
        },
        tables: [
          {
            title: 'Top Payroll Cost Centers',
            columns: ['Department', 'Net Payroll'],
            rows: capRows(
              Array.from(departmentMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatAmount(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'financial-summary') {
      const income = toNumberValue(meta.income);
      const expense = toNumberValue(meta.expense);
      const net = toNumberValue(meta.net);
      const sourceMap = new Map<string, number>();

      rows.forEach((row) => {
        const source = typeof row.source === 'string' ? formatStatus(row.source) : 'Other';
        sourceMap.set(source, (sourceMap.get(source) ?? 0) + toNumberValue(row.amount));
      });

      return {
        eyebrow: 'Finance Command Center',
        title: 'Financial Summary Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Income', value: formatAmount(income), helper: 'Credit transactions', tone: 'emerald' },
          { label: 'Expense', value: formatAmount(expense), helper: 'Debit transactions', tone: 'gold' },
          { label: 'Net Position', value: formatAmount(net), helper: net >= 0 ? 'Positive operating balance' : 'Negative operating balance', tone: 'blue' },
          { label: 'Transactions', value: formatWholeNumber(rows.length), helper: 'Ledger lines in current range', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Amount',
          data: Array.from(sourceMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([label, value]) => ({ label, value }))
        },
        donutChart: {
          title: 'Income vs Expense',
          totalLabel: 'PKR',
          data: [
            { label: 'Income', value: income, helper: formatAmount(income) },
            { label: 'Expense', value: expense, helper: formatAmount(expense) }
          ].filter((item) => item.value > 0)
        },
        tables: [
          {
            title: 'Source Breakdown',
            columns: ['Source', 'Amount'],
            rows: capRows(
              Array.from(sourceMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatAmount(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'inter-shop-transfers') {
      const totals = isRecord(meta.totals) ? meta.totals : {};
      const grouped = isRecord(meta.grouped) ? meta.grouped : {};
      const receivingMap = new Map<string, number>();

      rows.forEach((row) => {
        const toShop = String(flattenValue(row.toShop, 'toShop'));
        const items = Array.isArray(row.items) ? row.items.filter(isRecord) : [];
        const totalRequested = items.reduce((sum, item) => sum + toNumberValue(item.quantityRequested), 0);
        receivingMap.set(toShop, (receivingMap.get(toShop) ?? 0) + totalRequested);
      });

      return {
        eyebrow: 'Inter-Branch Fulfillment',
        title: 'Inter Shop Transfer Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Requested Qty', value: formatWholeNumber(toNumberValue(totals.requested)), helper: 'Total requested across lines', tone: 'emerald' },
          { label: 'Approved Qty', value: formatWholeNumber(toNumberValue(totals.approved)), helper: 'Ready for dispatch', tone: 'blue' },
          { label: 'Received Qty', value: formatWholeNumber(toNumberValue(totals.received)), helper: 'Successfully completed transfers', tone: 'gold' },
          { label: 'Transfer Requests', value: formatWholeNumber(rows.length), helper: 'Requests matching filters', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Requests',
          data: Object.entries(grouped).map(([label, value]) => ({ label: formatStatus(label), value: toNumberValue(value) }))
        },
        donutChart: {
          title: 'Demand by Receiving Shop',
          totalLabel: 'qty',
          data: Array.from(receivingMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([label, value]) => ({ label, value }))
        },
        tables: [
          {
            title: 'Transfer Load by Shop',
            columns: ['Receiving Shop', 'Requested Qty'],
            rows: capRows(
              Array.from(receivingMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'shop-operations') {
      const totalSales = rows.reduce((sum, row) => sum + toNumberValue(row.salesNet), 0);
      const totalPurchases = rows.reduce((sum, row) => sum + toNumberValue(row.purchasesCount), 0);
      const totalServices = rows.reduce((sum, row) => sum + toNumberValue(row.servicesCount), 0);
      const totalEmployees = rows.reduce((sum, row) => sum + toNumberValue(row.employeesCount), 0);

      return {
        eyebrow: 'Executive Network View',
        title: 'Shop Operations Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Active Shops', value: formatWholeNumber(rows.length), helper: 'Visible under current scope', tone: 'emerald' },
          { label: 'Sales Net', value: formatAmount(totalSales), helper: 'Combined sales value', tone: 'blue' },
          { label: 'Purchase Orders', value: formatWholeNumber(totalPurchases), helper: 'Orders raised across shops', tone: 'gold' },
          { label: 'Employees', value: formatWholeNumber(totalEmployees), helper: `${formatWholeNumber(totalServices)} service jobs in data`, tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Sales Net',
          secondaryLabel: 'Services',
          data: rows
            .map((row) => ({
              label: String(flattenValue(row.shopName, 'shopName')),
              value: toNumberValue(row.salesNet),
              secondaryValue: toNumberValue(row.servicesCount)
            }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 6)
        },
        donutChart: {
          title: 'Sales Share by Shop',
          totalLabel: 'PKR',
          data: rows
            .map((row) => ({
              label: String(flattenValue(row.shopName, 'shopName')),
              value: toNumberValue(row.salesNet),
              helper: formatAmount(toNumberValue(row.salesNet))
            }))
            .filter((item) => item.value > 0)
            .sort((a, b) => b.value - a.value)
            .slice(0, 5)
        },
        tables: [
          {
            title: 'Shop Performance',
            columns: ['Shop', 'Sales Net', 'Purchases', 'Services', 'Employees'],
            rows: capRows(
              rows.map((row) => [
                String(flattenValue(row.shopName, 'shopName')),
                formatAmount(toNumberValue(row.salesNet)),
                formatWholeNumber(toNumberValue(row.purchasesCount)),
                formatWholeNumber(toNumberValue(row.servicesCount)),
                formatWholeNumber(toNumberValue(row.employeesCount))
              ]),
              6
            )
          }
        ]
      };
    }

    return buildFallback();
  }, [
    columnKeys,
    meta,
    periodLabel,
    reportGeneratedAt,
    reportKey,
    rows,
    selectedReportLabel,
    selectedShopLabel,
    summaryItems
  ]);

  const getPrintableFilters = () =>
    [
      ...activeFilterKeys
        .map((key) => ({
          label: getFilterLabel(key),
          value: resolveFilterValueLabel(key)
        }))
        .filter((filter) => filter.value !== 'Any' && !filter.value.startsWith('All ')),
      ...(reportSearch.trim() ? [{ label: 'Search', value: reportSearch.trim() }] : [])
    ];

  const printCurrentReport = () => {
    if (!filteredRows.length && !summaryItems.length) {
      message.warning('Run report first to print report data.');
      return;
    }

    const activeFilters = getPrintableFilters();

    const filterRowsHtml = activeFilters.length
      ? activeFilters
          .map(
            (filter) =>
              `<tr><th style="width: 35%;">${escapeHtml(filter.label)}</th><td>${escapeHtml(filter.value)}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="2">No filters applied</td></tr>';

    const primaryTotal = getPrimaryReportTotal(reportKey, meta);

    if (useClassicReportLayout) {
      if (reportKey === 'today-in-out') {
        const reportDateRange = `${filters.from ? filters.from.format('DD MMM YYYY') : '-'} to ${filters.to ? filters.to.format('DD MMM YYYY') : '-'}`;
        const stockSheetRows = filteredRows;
        const firstPageRowCount = 12;
        const subsequentPageRowCount = 14;
        const summaryCards = [
          { label: 'Opening Qty', value: classicFooterValues.openingQty ?? '0' },
          { label: 'In Qty', value: classicFooterValues.inQty ?? '0' },
          { label: 'Out Qty', value: classicFooterValues.outQty ?? '0' },
          { label: 'Closing Qty', value: classicFooterValues.closingQty ?? '0' }
        ];

        const buildStockSheetRows = (pageRows: ReportRow[]) =>
          pageRows.length
            ? pageRows
                .map((row) => {
                  const partCode = escapeHtml(getClassicCellValue(row.partCode, 'partCode'));
                  const partName = escapeHtml(getClassicCellValue(row.partName, 'partName'));
                  const model = escapeHtml(getClassicCellValue(row.model, 'model'));
                  const openingQty = escapeHtml(getClassicCellValue(row.openingQty, 'openingQty'));
                  const inQty = escapeHtml(getClassicCellValue(row.inQty, 'inQty'));
                  const outQty = escapeHtml(getClassicCellValue(row.outQty, 'outQty'));
                  const closingQty = escapeHtml(getClassicCellValue(row.closingQty, 'closingQty'));
                  const shelf = escapeHtml(getClassicCellValue(row.shelf, 'shelf'));

                  return `
                    <tr>
                      <td class="code-cell">${partCode}</td>
                      <td class="name-cell">${partName}</td>
                      <td class="model-cell">${model}</td>
                      <td class="num">${openingQty}</td>
                      <td class="num">${inQty}</td>
                      <td class="num">${outQty}</td>
                      <td class="num">${closingQty}</td>
                      <td class="write-cell"><span class="write-space"></span></td>
                      <td class="write-cell"><span class="write-space"></span></td>
                      <td class="shelf-cell">${shelf || '-'}</td>
                    </tr>
                  `;
                })
                .join('')
            : `
                <tr>
                  <td colspan="10" class="empty">No rows returned for this report.</td>
                </tr>
              `;

        const pageChunks: ReportRow[][] = [];
        if (stockSheetRows.length === 0) {
          pageChunks.push([]);
        } else {
          pageChunks.push(stockSheetRows.slice(0, firstPageRowCount));
          let index = firstPageRowCount;
          while (index < stockSheetRows.length) {
            pageChunks.push(stockSheetRows.slice(index, index + subsequentPageRowCount));
            index += subsequentPageRowCount;
          }
        }
        const totalPages = pageChunks.length;

        const summaryStripHtml = summaryCards
          .map(
            (item) => `
              <div class="stock-sheet-summary-card">
                <span>${escapeHtml(item.label)}</span>
                <strong>${escapeHtml(item.value)}</strong>
              </div>
            `
          )
          .join('');

        const stockSheetFooter = `
          <div class="stock-sheet-footer">
            <div class="sign-box">
              <span>Counted By</span>
              <strong></strong>
            </div>
            <div class="sign-box">
              <span>Verified By</span>
              <strong></strong>
            </div>
            <div class="sign-box">
              <span>Count Time</span>
              <strong></strong>
            </div>
          </div>
          <div class="stock-sheet-approval-footer">
            <div class="sign-box approval-box">
              <span>Store Incharge Signature / Stamp</span>
              <strong></strong>
            </div>
            <div class="sign-box approval-box">
              <span>Accounts Signature / Stamp</span>
              <strong></strong>
            </div>
            <div class="sign-box approval-box">
              <span>Auditor Signature / Stamp</span>
              <strong></strong>
            </div>
          </div>
        `;

        const pageHtml = pageChunks
          .map((pageRows, pageIndex) => {
            const isFirstPage = pageIndex === 0;
            const isLastPage = pageIndex === totalPages - 1;
            return `
              <section class="stock-sheet-page">
                <div class="stock-sheet-header">
                  <div>
                    <h1>${escapeHtml(selectedReportLabel)}</h1>
                    <p>Shop: ${escapeHtml(selectedShopLabel)}</p>
                    <p>Period: ${escapeHtml(reportDateRange)}</p>
                  </div>
                  <div class="stock-sheet-meta">
                    <span>Generated: ${escapeHtml(generatedAtLabel)}</span>
                    <span>Rows: ${escapeHtml(String(stockSheetRows.length))}</span>
                    <span>Page ${escapeHtml(String(pageIndex + 1))} of ${escapeHtml(String(totalPages))}</span>
                  </div>
                </div>
                <div class="stock-sheet-context-row">
                  <div class="topline-field">
                    <span>Prepared By Shop</span>
                    <strong>${escapeHtml(selectedShopLabel)}</strong>
                  </div>
                  <div class="topline-field">
                    <span>Date</span>
                    <strong>${escapeHtml(filters.to ? filters.to.format('DD MMM YYYY') : dayjs().format('DD MMM YYYY'))}</strong>
                  </div>
                  <div class="topline-field">
                    <span>Shift</span>
                    <strong></strong>
                  </div>
                </div>
                <div class="stock-sheet-topline">
                  <div class="topline-field">
                    <span>Section / Counter Name</span>
                    <strong></strong>
                  </div>
                  <div class="topline-field">
                    <span>Count Date</span>
                    <strong>${escapeHtml(filters.to ? filters.to.format('DD MMM YYYY') : dayjs().format('DD MMM YYYY'))}</strong>
                  </div>
                </div>
                ${
                  isFirstPage
                    ? `
                      <div class="stock-sheet-summary-strip">${summaryStripHtml}</div>
                      ${
                        activeFilters.length
                          ? `<div class="stock-sheet-filter-line">${activeFilters.map((filter) => `<span><strong>${escapeHtml(filter.label)}:</strong> ${escapeHtml(filter.value)}</span>`).join('')}</div>`
                          : ''
                      }
                    `
                    : ''
                }
                <table class="stock-sheet-table">
                  <thead>
                    <tr>
                      <th class="code-cell">Part Code</th>
                      <th class="name-cell">Part Name</th>
                      <th class="model-cell">Model</th>
                      <th class="qty-cell">Opening Qty</th>
                      <th class="qty-cell">In Qty</th>
                      <th class="qty-cell">Out Qty</th>
                      <th class="qty-cell">Closing Qty</th>
                      <th class="physical-cell">Physical Qty</th>
                      <th class="difference-cell">Difference</th>
                      <th class="shelf-cell">Shelf</th>
                    </tr>
                  </thead>
                  <tbody>${buildStockSheetRows(pageRows)}</tbody>
                  ${
                    isLastPage
                      ? `
                        <tfoot>
                          <tr>
                            <td class="footer-label" colspan="3">Totals</td>
                            <td class="num">${escapeHtml(classicFooterValues.openingQty ?? '0')}</td>
                            <td class="num">${escapeHtml(classicFooterValues.inQty ?? '0')}</td>
                            <td class="num">${escapeHtml(classicFooterValues.outQty ?? '0')}</td>
                            <td class="num">${escapeHtml(classicFooterValues.closingQty ?? '0')}</td>
                            <td></td>
                            <td></td>
                            <td></td>
                          </tr>
                        </tfoot>
                      `
                      : ''
                  }
                </table>
                ${isLastPage ? stockSheetFooter : ''}
              </section>
            `;
          })
          .join('');

        const bodyHtml = `
          <section class="stock-sheet-print">
            ${pageHtml}
          </section>
        `;

        openPrintHtmlDocument({
          title: `${selectedReportLabel} - ${selectedShopLabel}`,
          bodyHtml,
          extraStyles: `
            body { font-family: Arial, Helvetica, sans-serif; padding: 8px; color: #111; }
            .stock-sheet-page { page-break-after: always; }
            .stock-sheet-page:last-child { page-break-after: auto; }
            .stock-sheet-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 8px; }
            .stock-sheet-header h1 { margin: 0 0 4px; font-size: 20px; font-weight: 700; }
            .stock-sheet-header p { margin: 2px 0; font-size: 11px; }
            .stock-sheet-meta { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; font-size: 11px; }
            .stock-sheet-context-row { display: grid; grid-template-columns: 1.4fr 0.8fr 0.8fr; gap: 16px; margin-bottom: 8px; }
            .stock-sheet-topline { display: grid; grid-template-columns: 2fr 1fr; gap: 16px; margin-bottom: 8px; }
            .topline-field { display: flex; flex-direction: column; gap: 6px; }
            .topline-field span { font-size: 10px; font-weight: 700; text-transform: uppercase; }
            .topline-field strong { border-bottom: 1px solid #000; min-height: 18px; font-size: 11px; font-weight: 600; }
            .stock-sheet-summary-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 8px 0; }
            .stock-sheet-summary-card { border: 1px solid #000; padding: 6px 8px; }
            .stock-sheet-summary-card span { display: block; font-size: 10px; text-transform: uppercase; color: #444; }
            .stock-sheet-summary-card strong { display: block; margin-top: 3px; font-size: 14px; }
            .stock-sheet-filter-line { display: flex; flex-wrap: wrap; gap: 8px 14px; font-size: 10px; margin-bottom: 8px; }
            .stock-sheet-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
            .stock-sheet-table th, .stock-sheet-table td {
              border: 1px solid #000;
              padding: 5px 6px;
              font-size: 10px;
              vertical-align: middle;
              white-space: normal;
              word-break: normal;
              overflow-wrap: break-word;
            }
            .stock-sheet-table th { background: #fff; font-weight: 700; text-align: center; }
            .stock-sheet-table tbody tr { height: 44px; }
            .stock-sheet-table .num { text-align: right; }
            .stock-sheet-table .empty { text-align: center; padding: 18px 8px; }
            .stock-sheet-table .footer-label { font-weight: 700; text-align: left; }
            .stock-sheet-table tfoot td { font-weight: 700; border-top: 2px solid #000; }
            .stock-sheet-table .code-cell { width: 11%; }
            .stock-sheet-table .name-cell { width: 19%; }
            .stock-sheet-table .model-cell { width: 15%; }
            .stock-sheet-table .qty-cell { width: 7%; }
            .stock-sheet-table .physical-cell { width: 12%; }
            .stock-sheet-table .difference-cell { width: 11%; }
            .stock-sheet-table .shelf-cell { width: 9%; }
            .stock-sheet-table .write-cell { background: #fff; }
            .write-space { display: block; min-height: 30px; }
            .stock-sheet-footer { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 14px; }
            .stock-sheet-approval-footer { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 18px; }
            .sign-box { display: flex; flex-direction: column; gap: 22px; }
            .sign-box span { font-size: 10px; font-weight: 600; text-transform: uppercase; }
            .sign-box strong { border-bottom: 1px solid #000; min-height: 16px; }
            .approval-box { gap: 28px; }
            .approval-box strong { min-height: 24px; }
            @page { size: A4 landscape; margin: 8mm; }
          `
        });
        return;
      }

      const footerValues = getClassicFooterValues(reportKey, filteredRows);
      const reportDateRange = `${filters.from ? filters.from.format('M/D/YYYY') : '-'}   To: ${filters.to ? filters.to.format('M/D/YYYY') : '-'}`;
      const visibleRows = filteredRows;
      const tableHeaders = columnKeys.map((key) => `<th class="${isNumericColumnKey(key) ? 'num' : ''}">${escapeHtml(getClassicColumnLabel(key))}</th>`).join('');
      const tableBody = visibleRows.length
        ? visibleRows
            .map((row) => {
              const cells = columnKeys
                .map((key) => `<td class="${isNumericColumnKey(key) ? 'num' : ''}">${escapeHtml(getClassicCellValue(row[key], key))}</td>`)
                .join('');
              return `<tr>${cells}</tr>`;
            })
            .join('')
        : `<tr><td colspan="${Math.max(columnKeys.length, 1)}" class="empty">No rows returned for this report.</td></tr>`;

      const footerHtml =
        columnKeys.length && Object.keys(footerValues).length
          ? `<tfoot><tr>${columnKeys
              .map((key, index) => {
                if (index === 0) {
                  return `<td class="footer-label">Total</td>`;
                }
                return `<td class="${isNumericColumnKey(key) ? 'num' : ''} footer-value">${escapeHtml(footerValues[key] ?? '')}</td>`;
              })
              .join('')}</tr></tfoot>`
          : '';

      const summaryStripHtml = classicSummaryItems
        .map(
          (item) => `
            <div class="classic-summary-card">
              <span>${escapeHtml(item.label)}</span>
              <strong>${escapeHtml(item.numeric ? formatClassicNumber(Number(item.value)) : String(item.value))}</strong>
            </div>
          `
        )
        .join('');

      const bodyHtml = `
        <section class="classic-report-print">
          <div class="classic-report-header">
            <h1>${escapeHtml(selectedReportLabel)} <span>From: ${escapeHtml(reportDateRange)}</span></h1>
            <div class="classic-report-subline">
              <span>Shop: ${escapeHtml(selectedShopLabel)}</span>
              <span>Generated: ${escapeHtml(generatedAtLabel)}</span>
              <span>Rows: ${escapeHtml(String(filteredRows.length))}</span>
            </div>
          </div>
          <div class="classic-summary-strip">${summaryStripHtml}</div>
          ${
            activeFilters.length
              ? `<div class="classic-filter-line">${activeFilters.map((filter) => `<span><strong>${escapeHtml(filter.label)}:</strong> ${escapeHtml(filter.value)}</span>`).join('')}</div>`
              : ''
          }
          <table class="classic-report-table">
            <thead><tr>${tableHeaders || '<th>Data</th>'}</tr></thead>
            <tbody>${tableBody}</tbody>
            ${footerHtml}
          </table>
        </section>
      `;

      openPrintHtmlDocument({
        title: `${selectedReportLabel} - ${selectedShopLabel}`,
        bodyHtml,
        extraStyles: `
          body { font-family: Arial, Helvetica, sans-serif; padding: 10px; color: #111; }
          .classic-report-header { margin-bottom: 8px; }
          .classic-report-header h1 { margin: 0; text-align: center; font-size: 20px; font-weight: 700; }
          .classic-report-header h1 span { font-size: 15px; font-weight: 500; }
          .classic-report-subline { display: flex; justify-content: space-between; gap: 10px; font-size: 11px; margin-top: 4px; border-bottom: 1px solid #111; padding-bottom: 4px; }
          .classic-summary-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 8px 0; }
          .classic-summary-card { border: 1px solid #bfbfbf; padding: 6px 8px; }
          .classic-summary-card span { display: block; font-size: 10px; text-transform: uppercase; color: #555; }
          .classic-summary-card strong { display: block; font-size: 14px; margin-top: 2px; }
          .classic-filter-line { display: flex; flex-wrap: wrap; gap: 10px 16px; font-size: 11px; margin-bottom: 8px; }
          .classic-report-table th, .classic-report-table td { border: 1px solid #000; padding: 4px 6px; font-size: 11px; }
          .classic-report-table th { background: #fff; font-weight: 700; }
          .classic-report-table .num { text-align: right; }
          .classic-report-table .empty { text-align: center; }
          .classic-report-table tfoot td { font-weight: 700; border-top: 2px solid #000; }
          .classic-report-table .footer-label { text-align: left; }
          @page { size: A4 landscape; margin: 8mm; }
        `
      });
      return;
    }

    const summaryRowsHtml = summaryItems.length
      ? summaryItems
          .map(
            (item) => `<tr><th style="width: 35%;">${escapeHtml(item.label)}</th><td>${escapeHtml(String(item.value))}</td></tr>`
          )
          .join('') +
        (primaryTotal ? `<tr><th style="width: 35%;">${escapeHtml(primaryTotal.label)}</th><td>${escapeHtml(primaryTotal.value)}</td></tr>` : '')
      : '<tr><td colspan="2">No summary metrics</td></tr>';

    const dataHeaderHtml = columnKeys
      .map((key) => `<th>${escapeHtml(humanizeKey(key))}</th>`)
      .join('');

    const dataRowsHtml = filteredRows.length
      ? filteredRows
          .map((row) => {
            const cells = columnKeys
              .map((key) => `<td>${escapeHtml(String(flattenValue(row[key], key)))}</td>`)
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('')
      : `<tr><td colspan="${Math.max(columnKeys.length, 1)}">No rows returned for this report.</td></tr>`;

    const printablePeriod = periodLabel || 'N/A';

    const bodyHtml = `
      <section>
        <h2 style="margin: 0 0 6px 0;">${escapeHtml(selectedReportLabel)}</h2>
        <p style="margin: 0 0 2px 0;"><strong>Shop:</strong> ${escapeHtml(selectedShopLabel)}</p>
        <p style="margin: 0 0 2px 0;"><strong>Period:</strong> ${escapeHtml(printablePeriod)}</p>
        <p style="margin: 0;"><strong>Generated:</strong> ${escapeHtml(generatedAtLabel)}</p>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Applied Filters</h3>
        <table>
          <tbody>${filterRowsHtml}</tbody>
        </table>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Report Summary</h3>
        <table>
          <tbody>${summaryRowsHtml}</tbody>
        </table>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Report Data (${filteredRows.length} rows)</h3>
        <table>
          <thead>
            <tr>${dataHeaderHtml || '<th>Data</th>'}</tr>
          </thead>
          <tbody>${dataRowsHtml}</tbody>
        </table>
      </section>
    `;

    openPrintHtmlDocument({
      title: `${selectedReportLabel} - ${selectedShopLabel}`,
      bodyHtml
    });
  };

  const printSingleEntry = useCallback((row: ReportRow, rowIndex: number) => {
    const rowCode = getReportRowLabel(row, rowIndex);

    const activeFilters = getPrintableFilters();

    const filterRowsHtml = activeFilters.length
      ? activeFilters
          .map(
            (filter) =>
              `<tr><th style="width: 35%;">${escapeHtml(filter.label)}</th><td>${escapeHtml(filter.value)}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="2">No filters applied</td></tr>';

    const isSalesEntry = reportKey === 'sales' || reportKey === 'customer-sales-history';

    let entrySectionHtml = '';

    if (isSalesEntry) {
      const customer = isRecord(row.customer) ? row.customer : null;
      const items = Array.isArray(row.items) ? row.items.filter(isRecord) : [];
      const summaryRows = [
        ['Invoice No', String(flattenValue(row.invoiceNo, 'invoiceNo'))],
        ['Sale Date', String(flattenValue(row.saleDate, 'saleDate'))],
        ['Status', String(flattenValue(row.status, 'status'))],
        ['Customer', customer ? String(flattenValue(customer, 'customer')) : String(flattenValue(row.customer, 'customer'))],
        ['Sub Total', String(flattenValue(row.subTotal, 'subTotal'))],
        ['Discount', String(flattenValue(row.discountTotal, 'discountTotal'))],
        ['Tax', String(flattenValue(row.taxTotal, 'taxTotal'))],
        ['Net Total', String(flattenValue(row.netTotal, 'netTotal'))],
        ['Paid', String(flattenValue(row.paidTotal, 'paidTotal'))],
        ['Due', String(flattenValue(row.dueTotal, 'dueTotal'))]
      ];

      if (row.notes && String(row.notes) !== '-') {
        summaryRows.push(['Notes', String(flattenValue(row.notes, 'notes'))]);
      }

      const customerRows = customer
        ? [
            ['Customer Name', String(flattenValue(customer.fullName ?? customer.name, 'fullName'))],
            ['Phone', String(flattenValue(customer.phone, 'phone'))],
            ['Email', String(flattenValue(customer.email, 'email'))],
            ['Address', String(flattenValue(customer.address, 'address'))]
          ].filter(([, value]) => value !== '-')
        : [];

      const summaryHtml = summaryRows
        .map(
          ([label, value]) => `<tr><th style="width: 35%;">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`
        )
        .join('');

      const customerHtml = customerRows.length
        ? `
          <section>
            <h3 style="margin: 0 0 6px 0;">Customer</h3>
            <table>
              <tbody>
                ${customerRows
                  .map(
                    ([label, value]) => `<tr><th style="width: 35%;">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </section>
        `
        : '';

      const itemsHtml = items.length
        ? `
          <section>
            <h3 style="margin: 0 0 6px 0;">Items</h3>
            <table>
              <thead>
                <tr>
                  <th style="width: 14%;">Code</th>
                  <th>Item</th>
                  <th style="width: 10%;">Qty</th>
                  <th style="width: 14%;">Unit Price</th>
                  <th style="width: 14%;">Discount</th>
                  <th style="width: 14%;">Line Total</th>
                  <th style="width: 12%;">Warranty</th>
                </tr>
              </thead>
              <tbody>
                ${items
                  .map((item) => {
                    const part = isRecord(item.part) ? item.part : null;
                    const description =
                      item.description && String(item.description) !== '-'
                        ? String(flattenValue(item.description, 'description'))
                        : part
                          ? String(flattenValue(part.name, 'name'))
                          : '-';
                    const warranty =
                      item.warrantyMonths && Number(item.warrantyMonths) > 0 ? `${Number(item.warrantyMonths)} Month` : '-';
                    return `
                      <tr>
                        <td>${escapeHtml(part ? String(flattenValue(part.code, 'code')) : '-')}</td>
                        <td>${escapeHtml(description)}</td>
                        <td>${escapeHtml(String(flattenValue(item.quantity, 'quantity')))}</td>
                        <td>${escapeHtml(String(flattenValue(item.unitPrice, 'unitPrice')))}</td>
                        <td>${escapeHtml(String(flattenValue(item.discount, 'discount')))}</td>
                        <td>${escapeHtml(String(flattenValue(item.lineTotal, 'lineTotal')))}</td>
                        <td>${escapeHtml(warranty)}</td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </section>
        `
        : '';

      entrySectionHtml = `
        <section>
          <h3 style="margin: 0 0 6px 0;">Invoice Summary</h3>
          <table>
            <tbody>${summaryHtml}</tbody>
          </table>
        </section>
        ${customerHtml}
        ${itemsHtml}
      `;
    } else {
      const printableEntries = getPrintableRecordEntries(row);
      const rowDetailsHtml = printableEntries.length
        ? printableEntries
            .map(
              (entry) =>
                `<tr><th style="width: 35%;">${escapeHtml(entry.label)}</th><td style="white-space: pre-wrap;">${escapeHtml(
                  entry.value
                )}</td></tr>`
            )
            .join('')
        : `<tr><th style="width: 35%;">Data</th><td>${escapeHtml(JSON.stringify(row))}</td></tr>`;

      entrySectionHtml = `
        <section>
          <h3 style="margin: 0 0 6px 0;">Entry Data</h3>
          <table>
            <tbody>${rowDetailsHtml}</tbody>
          </table>
        </section>
      `;
    }

    const bodyHtml = `
      <section>
        <h2 style="margin: 0 0 6px 0;">${escapeHtml(selectedReportLabel)} - Single Entry</h2>
        <p style="margin: 0 0 2px 0;"><strong>Entry:</strong> ${escapeHtml(rowCode)}</p>
        <p style="margin: 0 0 2px 0;"><strong>Shop:</strong> ${escapeHtml(selectedShopLabel)}</p>
        <p style="margin: 0;"><strong>Generated:</strong> ${escapeHtml(generatedAtLabel)}</p>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Applied Filters</h3>
        <table>
          <tbody>${filterRowsHtml}</tbody>
        </table>
      </section>
      ${entrySectionHtml}
    `;

    openPrintHtmlDocument({
      title: `${selectedReportLabel} - ${rowCode}`,
      bodyHtml
    });
  }, [
    activeFilterKeys,
    filters.accountHeadId,
    filters.categoryId,
    filters.customerId,
    filters.department,
    filters.designation,
    filters.direction,
    filters.employeeId,
    filters.from,
    filters.fromShopId,
    filters.isActive,
    filters.lowStockOnly,
    filters.partId,
    filters.payrollMonth,
    filters.serviceTypeId,
    filters.source,
    filters.status,
    filters.supplierId,
    filters.to,
    filters.toShopId,
    filters.txnType,
    generatedAtLabel,
    reportKey,
    reportSearch,
    selectedReportLabel,
    selectedShopLabel,
    serviceTypes,
    customers,
    suppliers,
    categories,
    parts,
    employees,
    accountHeads
  ]);

  const classicFooterValues = useMemo(() => getClassicFooterValues(reportKey, filteredRows), [filteredRows, reportKey]);
  const classicPreviewRows = useMemo(() => filteredRows.slice(0, 18), [filteredRows]);
  const activeFilters = getPrintableFilters();
  const selectedReportRowLabel = selectedReportRow ? getReportRowLabel(selectedReportRow, selectedReportRowIndex) : null;

  const reportPrintMenuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'report',
        label: 'Print Report',
        disabled: !filteredRows.length && !summaryItems.length
      },
      {
        key: 'selected-entry',
        label: selectedReportRowLabel ? `Print Selected Entry (${selectedReportRowLabel})` : 'Print Selected Entry',
        disabled: !selectedReportRow
      }
    ],
    [filteredRows.length, selectedReportRow, selectedReportRowLabel, summaryItems.length]
  );

  const handleReportPrintMenuClick: MenuProps['onClick'] = useCallback(
    (info: Parameters<NonNullable<MenuProps['onClick']>>[0]) => {
      const key = String(info.key);
      if (key === 'report') {
        printCurrentReport();
        return;
      }

      if (key === 'selected-entry' && selectedReportRow && selectedReportRowIndex >= 0) {
        printSingleEntry(selectedReportRow, selectedReportRowIndex);
      }
    },
    [printCurrentReport, printSingleEntry, selectedReportRow, selectedReportRowIndex]
  );

  return (
    <>
      <Typography.Title level={3}>Reporting & Analytics</Typography.Title>

      <Card>
        {showSuperAdminServiceSuite ? (
          <div className="reports-admin-suite">
            <div className="reports-admin-suite-copy">
              <strong>Super Admin Service Menu</strong>
              <span>Quick buckets for service reporting. SMS opens Communications, while the others filter the report selector below.</span>
            </div>
            <Space wrap className="reports-admin-suite-buttons">
              <Button type={serviceSuiteTab === 'reports' ? 'primary' : 'default'} onClick={() => setServiceSuiteTab('reports')}>
                Reports
              </Button>
              <Button
                type={serviceSuiteTab === 'sms' ? 'primary' : 'default'}
                onClick={() => {
                  setServiceSuiteTab('sms');
                  navigate('/communications');
                }}
              >
                SMS
              </Button>
              <Button
                type={serviceSuiteTab === 'expenses' ? 'primary' : 'default'}
                onClick={() => {
                  const allowedKeys = new Set(serviceSuiteReportKeys.expenses);
                  const firstAllowed = visibleReportOptions.find((option) => allowedKeys.has(option.value));
                  setServiceSuiteTab('expenses');
                  if (firstAllowed) {
                    resetReportState(firstAllowed.value);
                  }
                }}
              >
                Expenses
              </Button>
              <Button
                type={serviceSuiteTab === 'claim' ? 'primary' : 'default'}
                onClick={() => {
                  const allowedKeys = new Set(serviceSuiteReportKeys.claim);
                  const firstAllowed = visibleReportOptions.find((option) => allowedKeys.has(option.value));
                  setServiceSuiteTab('claim');
                  if (firstAllowed) {
                    resetReportState(firstAllowed.value);
                  }
                }}
              >
                Claim
              </Button>
              <Button
                type={serviceSuiteTab === 'parts-stock' ? 'primary' : 'default'}
                onClick={() => {
                  const allowedKeys = new Set(serviceSuiteReportKeys['parts-stock']);
                  const firstAllowed = visibleReportOptions.find((option) => allowedKeys.has(option.value));
                  setServiceSuiteTab('parts-stock');
                  if (firstAllowed) {
                    resetReportState(firstAllowed.value);
                  }
                }}
              >
                Parts Stock
              </Button>
            </Space>
          </div>
        ) : null}
        {isSystemAdmin && isMultiShopsReportScope ? (
          <Alert
            style={{ marginBottom: 10 }}
            type="info"
            showIcon
            message={isAllShopsReportScope ? 'All Shops mode is active' : `${normalizedReportScopeShopIds.length} shops selected`}
            description="Use the single header shop menu to change report scope. Cross-shop reporting is available in Shop Wise Operational Report, Sales Report, Sales Profit, Sales Ledger, Cost of Goods Sold, Inventory Stock Report, Inventory Movement Report, Supplier Purchase Report, Financial Summary Report, Inter Shop Transfer Report, Warranty Report, Employee Report, and Payroll Report. Select one shop in the header for the remaining detailed reports."
          />
        ) : null}
        {hiddenMultiScopeFilters.length > 0 ? (
          <Alert
            style={{ marginBottom: 10 }}
            type="warning"
            showIcon
            message="Some filters are hidden in multi-shop mode"
            description={`Customer / product filters are shop-specific, so they are hidden here to keep ${selectedReportLabel} accurate across multiple shops.`}
          />
        ) : null}
        <Row gutter={[12, 12]} align="middle">
          <Col xs={24} lg={18}>
            <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
              {showSuperAdminServiceSuite
                ? 'Super Admin service menu is active. The report selector below follows the bucket selected above.'
                : isMainStoreSelected
                ? 'Reports are grouped. Main Store reports appear in their own dedicated section.'
                : 'Reports are grouped by operational area.'}
            </Typography.Text>
            <Select
              value={reportKey}
              style={{ width: '100%' }}
              options={groupedVisibleReportOptions}
              disabled={suiteScopedVisibleReportOptions.length === 0}
              showSearch
              optionFilterProp="label"
              placeholder="Select report"
              onChange={(value) => {
                resetReportState(value as ReportKey);
              }}
            />
          </Col>
          <Col xs={24} lg={6} style={{ textAlign: 'right' }}>
            <Button type="primary" onClick={loadReport}>
              Run Report
            </Button>
          </Col>
        </Row>

        {activeFilterKeys.length > 0 ? (
          <Row gutter={[12, 12]} style={{ marginTop: 10 }}>
            {activeFilterKeys.map((key) => (
              <Col xs={24} sm={12} lg={8} key={key}>
                <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                  {getFilterLabel(key)}
                </Typography.Text>
                {renderFilterControl(key)}
              </Col>
            ))}
          </Row>
        ) : null}

        {suiteScopedVisibleReportOptions.length === 0 ? (
          <Empty
            style={{ marginTop: 16 }}
            description={
              showSuperAdminServiceSuite && serviceSuiteTab === 'sms'
                ? 'SMS is managed from Communications. Use the SMS menu above to open it.'
                : 'No report access is assigned to your role. Contact System Admin.'
            }
          />
        ) : null}
      </Card>

      {reportLoadError ? (
        <Alert
          type="error"
          showIcon
          message={reportLoadError}
          style={{ marginTop: 12 }}
        />
      ) : null}

      <Card style={{ marginTop: 12 }} bodyStyle={{ padding: 0 }}>
        {useClassicReportLayout ? (
          rows.length ? (
            <Suspense
              fallback={
                <div className="reports-empty-shell">
                  <Typography.Text type="secondary">Loading report preview…</Typography.Text>
                </div>
              }
            >
              <LazyReportsClassicContent
                rowsLength={rows.length}
                filteredRowsLength={filteredRows.length}
                selectedReportLabel={selectedReportLabel}
                fromLabel={filters.from ? filters.from.format('M/D/YYYY') : '-'}
                toLabel={filters.to ? filters.to.format('M/D/YYYY') : '-'}
                selectedShopLabel={selectedShopLabel}
                generatedAtLabel={generatedAtLabel}
                classicSummaryItems={classicSummaryItems}
                activeFilters={activeFilters}
                columnKeys={columnKeys}
                classicPreviewRows={classicPreviewRows}
                classicFooterValues={classicFooterValues}
                getClassicColumnLabel={getClassicColumnLabel}
                isNumericColumnKey={isNumericColumnKey}
                getClassicCellValue={getClassicCellValue}
              />
            </Suspense>
          ) : (
            <div className="reports-empty-shell">
              <Empty description="Run a report to view the report preview." />
            </div>
          )
        ) : visualPresentation ? (
          <Suspense
            fallback={
              <div className="reports-empty-shell">
                <Typography.Text type="secondary">Loading report summary…</Typography.Text>
              </div>
            }
          >
            <LazyReportsVisualContent
              visualPresentation={visualPresentation}
              selectedReportLabel={selectedReportLabel}
              generatedAtLabel={generatedAtLabel}
              rowsLength={rows.length}
            />
          </Suspense>
        ) : (
          <div className="reports-empty-shell">
            <Empty description="Run a report to view the visual summary." />
          </div>
        )}
      </Card>

      {rows.length ? (
        <Suspense
          fallback={
            <Card title="Detailed Report Data" style={{ marginTop: 12 }}>
              <Typography.Text type="secondary">Loading detailed report data…</Typography.Text>
            </Card>
          }
        >
          <LazyReportsDetailedDataCard
            rowsLength={rows.length}
            filteredRows={filteredRows}
            columnKeys={columnKeys}
            reportSearch={reportSearch}
            onReportSearchChange={setReportSearch}
            selectedReportRowLabel={selectedReportRowLabel}
            selectedReportRowKey={selectedReportRowKey}
            onSelectReportRow={setSelectedReportRowKey}
            reportPrintMenuItems={reportPrintMenuItems}
            onReportPrintMenuClick={handleReportPrintMenuClick}
            getClassicColumnLabel={getClassicColumnLabel}
            isNumericColumnKey={isNumericColumnKey}
            getClassicCellValue={getClassicCellValue}
            getReportRowKey={getReportRowKey}
            classicFooterValues={classicFooterValues}
          />
        </Suspense>
      ) : (
        <Card title="Detailed Report Data" style={{ marginTop: 12 }}>
          <Empty description="Run a report to view detailed rows." />
        </Card>
      )}
    </>
  );
}
