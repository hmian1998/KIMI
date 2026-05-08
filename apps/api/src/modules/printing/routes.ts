import { Router } from 'express';
import dayjs from 'dayjs';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { HttpError } from '../../utils/errors.js';
import { escapeHtml } from '../../utils/thermal-print.js';

export const printingRouter = Router();

printingRouter.get(
  '/track/:trackingCode',
  asyncHandler(async (req, res) => {
    const trackingCode = String(req.params.trackingCode || '').trim();
    if (!trackingCode) {
      throw new HttpError(400, 'Tracking code is required');
    }

    const log = await prisma.printLog.findFirst({
      where: { trackingCode },
      include: {
        shop: {
          select: {
            code: true,
            name: true
          }
        },
        printedBy: {
          select: {
            fullName: true,
            username: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    if (!log) {
      throw new HttpError(404, 'Tracking record not found');
    }

    const payload = (log.payloadSnapshot ?? {}) as Record<string, unknown>;
    const amount =
      typeof payload.amount === 'number'
        ? payload.amount
        : typeof payload.netTotal === 'number'
          ? payload.netTotal
          : typeof payload.totalAmount === 'number'
            ? payload.totalAmount
            : null;

    const customerLabel =
      String(
        payload.businessName ||
          payload.customerName ||
          payload.customer ||
          payload.regNumber ||
          payload.supplierName ||
          ''
      ).trim() || '-';

    const complaintBaseUrl = env.CLIENT_URL.split(',').map((value) => value.trim()).filter(Boolean)[0] ?? '';
    const complaintUrl = complaintBaseUrl
      ? `${complaintBaseUrl.replace(/\/$/, '')}/complaints?trackingCode=${encodeURIComponent(trackingCode)}`
      : '';

    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tracking ${escapeHtml(trackingCode)}</title>
    <style>
      body {
        font-family: Arial, sans-serif;
        margin: 0;
        padding: 24px;
        background: #f7fafc;
        color: #111827;
      }
      .card {
        max-width: 520px;
        margin: 0 auto;
        background: #fff;
        border: 1px solid #dbe3ec;
        border-radius: 18px;
        padding: 22px;
        box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      }
      h1 {
        margin: 0 0 14px;
        font-size: 20px;
      }
      .meta {
        display: grid;
        grid-template-columns: 150px 1fr;
        gap: 8px 12px;
        font-size: 14px;
      }
      .meta strong {
        color: #334155;
      }
      .code {
        margin: 0 0 16px;
        padding: 10px 12px;
        border-radius: 12px;
        background: #eff6ff;
        color: #1d4ed8;
        font-weight: 700;
        word-break: break-word;
      }
      .actions {
        margin-top: 18px;
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }
      .button {
        display: inline-block;
        padding: 10px 14px;
        border-radius: 12px;
        background: #0f7b6c;
        color: #fff;
        text-decoration: none;
        font-weight: 600;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="code">${escapeHtml(trackingCode)}</div>
      <h1>Internal Print Tracking</h1>
      <div class="meta">
        <strong>Document Ref</strong><div>${escapeHtml(log.documentRef)}</div>
        <strong>Document Type</strong><div>${escapeHtml(log.sourceType)}</div>
        <strong>Shop</strong><div>${escapeHtml(log.shop ? `${log.shop.code} - ${log.shop.name}` : '-')}</div>
        <strong>Party / Vehicle</strong><div>${escapeHtml(customerLabel)}</div>
        <strong>Amount</strong><div>${amount == null ? '-' : Number(amount).toFixed(2)}</div>
        <strong>Last Printed</strong><div>${dayjs(log.createdAt).format('DD MMM YYYY, hh:mm:ss A')}</div>
        <strong>Printed By</strong><div>${escapeHtml(log.printedBy?.fullName ?? log.printedBy?.username ?? '-')}</div>
      </div>
      ${complaintUrl ? `<div class="actions"><a class="button" href="${escapeHtml(complaintUrl)}">Raise Complaint</a></div>` : ''}
    </div>
  </body>
</html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);
