import { Prisma } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { HttpError } from '../utils/errors.js';

const SINGLE_FIELD_DUPLICATE_MESSAGES: Record<string, string> = {
  code: 'This code already exists.',
  username: 'This username already exists.',
  email: 'This email already exists.',
  name: 'This name already exists.',
  key: 'This permission key already exists.',
  requestNo: 'This request number already exists.',
  orderNo: 'This order number already exists.',
  invoiceNo: 'This invoice number already exists.',
  serviceJobId: 'This service job is already billed.',
  onlineOrderId: 'This online order is already linked already.',
  bookingNo: 'This booking number already exists.',
  jobNo: 'This job card number already exists.',
  bookingId: 'This booking already has a job card.',
  claimNo: 'This claim number already exists.',
  transactionNo: 'This transaction number already exists.',
  employeeNo: 'This employee number already exists.'
};

const COMPOSITE_DUPLICATE_MESSAGES: Record<string, string> = {
  'shopId,code': 'This code already exists in the selected shop.',
  'shopId,name': 'This name already exists in the selected shop.',
  'shopId,partId': 'This product already has a stock record in the selected shop.',
  'requestId,partId': 'This product is already added in the same request.',
  'purchaseOrderId,doNo': 'This DO Number is already used for the selected purchase order.',
  'shopId,platformNo': 'This platform number already exists in the selected shop.',
  'employeeId,attendanceDate': 'Attendance already exists for this employee on the selected date.',
  'employeeId,payrollMonth': 'Payroll already exists for this employee for the selected month.'
};

const FIELD_LABELS: Record<string, string> = {
  shopId: 'shop',
  partId: 'product',
  requestId: 'request',
  purchaseOrderId: 'purchase order',
  attendanceDate: 'attendance date',
  payrollMonth: 'payroll month',
  platformNo: 'platform number',
  serviceJobId: 'service job',
  onlineOrderId: 'online order',
  bookingId: 'booking',
  claimNo: 'claim number',
  transactionNo: 'transaction number',
  employeeNo: 'employee number'
};

function ensureErrorPrefix(message: string): string {
  const trimmed = message.trim();
  if (trimmed.toUpperCase().startsWith('ERROR')) {
    return trimmed;
  }
  return `ERROR: ${trimmed}`;
}

function extractUniqueTargetFields(error: Prisma.PrismaClientKnownRequestError): string[] {
  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.map(String);
  }

  if (typeof target === 'string') {
    return [target];
  }

  return [];
}

function toHumanFieldLabel(field: string): string {
  if (FIELD_LABELS[field]) {
    return FIELD_LABELS[field];
  }

  return field
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .toLowerCase();
}

function buildDuplicateEntryMessage(error: Prisma.PrismaClientKnownRequestError): string {
  const fields = extractUniqueTargetFields(error);
  const compositeKey = [...fields].sort().join(',');

  if (COMPOSITE_DUPLICATE_MESSAGES[compositeKey]) {
    return ensureErrorPrefix(COMPOSITE_DUPLICATE_MESSAGES[compositeKey]);
  }

  if (fields.length === 1 && SINGLE_FIELD_DUPLICATE_MESSAGES[fields[0]]) {
    return ensureErrorPrefix(SINGLE_FIELD_DUPLICATE_MESSAGES[fields[0]]);
  }

  if (fields.length > 0) {
    const describedFields = fields.map(toHumanFieldLabel).join(', ');
    return ensureErrorPrefix(`Duplicate value already exists for ${describedFields}.`);
  }

  return ensureErrorPrefix('Duplicate entry already exists.');
}

export function notFound(_req: Request, _res: Response, next: NextFunction): void {
  next(new HttpError(404, 'Route not found'));
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof HttpError) {
    // Always normalise the prefix so frontend display is consistent,
    // regardless of whether the caller manually included "ERROR:" or not.
    const message = ensureErrorPrefix(err.message);
    res.status(err.status).json({ message, code: err.status === 409 ? 'DUPLICATE_ENTRY' : undefined });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    res.status(409).json({
      message: buildDuplicateEntryMessage(err),
      code: 'DUPLICATE_ENTRY'
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientInitializationError) {
    res.status(503).json({
      message: ensureErrorPrefix('Database unavailable. Backend is up, but the database connection failed.'),
      code: 'DATABASE_UNAVAILABLE'
    });
    return;
  }

  if (err instanceof Error) {
    res.status(500).json({ message: err.message });
    return;
  }

  res.status(500).json({ message: 'Unexpected server error' });
}
