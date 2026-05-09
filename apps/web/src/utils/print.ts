import { message } from 'antd';
import { api, getApiErrorMessage } from '../api/client';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function writeLoading(windowRef: Window) {
  windowRef.document.open();
  windowRef.document.write(`
    <html>
      <head>
        <title>Preparing Print</title>
      </head>
      <body style="font-family: Arial, sans-serif; padding: 20px;">
        <h3 style="margin: 0 0 8px 0;">Preparing print document...</h3>
        <p style="margin: 0;">Please wait.</p>
      </body>
    </html>
  `);
  windowRef.document.close();
}

function writeError(windowRef: Window, errorMessage: string) {
  windowRef.document.open();
  windowRef.document.write(`
    <html>
      <head><title>Print Failed</title></head>
      <body style="font-family: Arial, sans-serif; padding: 20px;">
        <h3 style="margin: 0 0 8px 0; color: #cf1322;">Print failed</h3>
        <p style="margin: 0;">${escapeHtml(String(errorMessage))}</p>
      </body>
    </html>
  `);
  windowRef.document.close();
}

function resolvePrintErrorMessage(error: any) {
  const data = error?.response?.data;
  if (typeof data === 'string' && data.trim().length > 0) {
    try {
      const parsed = JSON.parse(data);
      if (typeof parsed?.message === 'string' && parsed.message.trim().length > 0) {
        return parsed.message.trim();
      }
    } catch {
      return data.trim();
    }
  }

  return getApiErrorMessage(error, 'Failed to load printable document');
}

export function createPrintWindow(): Window | null {
  const printWindow = window.open('about:blank', '_blank');
  if (!printWindow) {
    message.error('Popup blocked. Please allow popups to print documents.');
    return null;
  }

  writeLoading(printWindow);
  return printWindow;
}

interface PrintHtmlOptions {
  title: string;
  bodyHtml: string;
  extraStyles?: string;
  targetWindow?: Window | null;
  autoPrint?: boolean;
}

export function openPrintHtmlDocument(options: PrintHtmlOptions): void {
  const printWindow = options.targetWindow ?? createPrintWindow();
  if (!printWindow) {
    return;
  }

  try {
    printWindow.document.open();
    printWindow.document.write(`
      <html>
        <head>
          <title>${escapeHtml(options.title)}</title>
          <style>
            :root { color-scheme: light; }
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
              color: #1f1f1f;
              margin: 0;
              padding: 16px;
              background: #fff;
            }
            @page { size: A4; margin: 10mm; }
            @media print {
              body { padding: 0; }
            }
            table {
              width: 100%;
              border-collapse: collapse;
              table-layout: fixed;
            }
            th, td {
              border: 1px solid #d9d9d9;
              padding: 6px 8px;
              text-align: left;
              vertical-align: top;
              word-break: break-word;
              font-size: 12px;
            }
            th {
              background: #f5f5f5;
              font-weight: 600;
            }
            .print-page {
              display: flex;
              flex-direction: column;
              gap: 10px;
            }
            ${options.extraStyles ?? ''}
          </style>
        </head>
        <body>
          <div class="print-page">${options.bodyHtml}</div>
        </body>
      </html>
    `);
    printWindow.document.close();

    if (options.autoPrint !== false) {
      setTimeout(() => {
        try {
          printWindow.focus();
          printWindow.print();
        } catch {
          // Ignore print window focus/print edge cases.
        }
      }, 250);
    }
  } catch (error: any) {
    const errorMessage = error?.message || 'Failed to prepare print document';
    message.error(errorMessage);
    writeError(printWindow, String(errorMessage));
  }
}

export async function openPrintDocument(path: string, targetWindow?: Window | null): Promise<void> {
  const printWindow = targetWindow ?? createPrintWindow();
  if (!printWindow) {
    return;
  }

  try {
    const response = await api.get<string>(path, {
      responseType: 'text',
      headers: { Accept: 'text/html' }
    });

    const blob = new Blob([response.data], { type: 'text/html;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    printWindow.location.href = blobUrl;
    setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 60_000);
  } catch (error: any) {
    const errorMessage = resolvePrintErrorMessage(error);
    message.error(errorMessage);
    writeError(printWindow, String(errorMessage));
  }
}
