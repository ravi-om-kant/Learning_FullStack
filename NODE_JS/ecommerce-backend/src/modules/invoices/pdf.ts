import PDFDocument from 'pdfkit';

/**
 * Invoice PDF rendering with PDFKit. Built-in Helvetica font: no font files, no network access.
 * Amounts are written as "USD 19.99" rather than with a currency symbol, because the built-in font
 * does not contain every symbol (for example the Indian rupee sign).
 */

export interface InvoiceLine {
  name: string;
  sku: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface InvoiceData {
  invoiceNumber: string;
  orderNumber: string;
  issuedAt: Date;
  paidAt: Date | null;
  status: string;
  currency: string;
  company: string;
  customer: { name: string; email: string | null; phone: string | null };
  shippingAddress: {
    fullName: string;
    line1: string;
    line2?: string | null;
    city: string;
    state?: string | null;
    postalCode: string;
    country: string;
  };
  lines: InvoiceLine[];
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  shippingCents: number;
  totalCents: number;
  couponCode: string | null;
  taxRatePercent: number;
}

const money = (cents: number, currency: string) => `${currency} ${(cents / 100).toFixed(2)}`;
const dateText = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : '-');

export function renderInvoicePdf(data: InvoiceData): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 50,
      info: { Title: `Invoice ${data.invoiceNumber}`, Author: data.company, Subject: `Order ${data.orderNumber}` },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const right = 545;

    // Header
    doc.font('Helvetica-Bold').fontSize(18).fillColor('#0f766e').text(data.company, 50, 50);
    doc.font('Helvetica-Bold').fontSize(22).fillColor('#111827').text('INVOICE', 350, 48, { width: right - 350, align: 'right' });
    doc.font('Helvetica').fontSize(10).fillColor('#374151');
    doc.text(`Invoice no: ${data.invoiceNumber}`, 350, 78, { width: right - 350, align: 'right' });
    doc.text(`Order no: ${data.orderNumber}`, 350, 92, { width: right - 350, align: 'right' });
    doc.text(`Issued: ${dateText(data.issuedAt)}`, 350, 106, { width: right - 350, align: 'right' });
    doc.text(`Paid: ${dateText(data.paidAt)}   Status: ${data.status}`, 350, 120, { width: right - 350, align: 'right' });

    doc.moveTo(50, 140).lineTo(right, 140).strokeColor('#d1d5db').stroke();

    // Bill to and ship to
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text('Bill to', 50, 155);
    doc.font('Helvetica').fontSize(10).fillColor('#374151');
    doc.text(data.customer.name, 50, 170);
    if (data.customer.email) doc.text(data.customer.email, 50, 183);
    if (data.customer.phone) doc.text(data.customer.phone, 50, 196);

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#111827').text('Ship to', 300, 155);
    doc.font('Helvetica').fontSize(10).fillColor('#374151');
    const address = data.shippingAddress;
    const addressLines = [
      address.fullName,
      address.line1,
      address.line2 ?? '',
      `${address.city}${address.state ? `, ${address.state}` : ''} ${address.postalCode}`,
      address.country,
    ].filter((line) => line.length > 0);
    addressLines.forEach((line, index) => doc.text(line, 300, 170 + index * 13));

    // Items table
    const tableTop = 240;
    const columns = { name: 50, sku: 270, qty: 350, unit: 395, amount: 480 };
    doc.rect(50, tableTop, right - 50, 20).fill('#f3f4f6');
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#111827');
    doc.text('Item', columns.name + 6, tableTop + 6, { width: 210 });
    doc.text('SKU', columns.sku, tableTop + 6, { width: 70 });
    doc.text('Qty', columns.qty, tableTop + 6, { width: 35, align: 'right' });
    doc.text('Unit', columns.unit, tableTop + 6, { width: 75, align: 'right' });
    doc.text('Amount', columns.amount, tableTop + 6, { width: 65, align: 'right' });

    let y = tableTop + 26;
    doc.font('Helvetica').fontSize(9).fillColor('#374151');
    for (const line of data.lines) {
      if (y > 700) {
        doc.addPage();
        y = 60;
      }
      doc.text(line.name, columns.name + 6, y, { width: 210 });
      doc.text(line.sku, columns.sku, y, { width: 70 });
      doc.text(String(line.quantity), columns.qty, y, { width: 35, align: 'right' });
      doc.text(money(line.unitPriceCents, data.currency), columns.unit, y, { width: 75, align: 'right' });
      doc.text(money(line.lineTotalCents, data.currency), columns.amount, y, { width: 65, align: 'right' });
      y += 20;
    }

    // Totals
    y += 10;
    doc.moveTo(330, y).lineTo(right, y).strokeColor('#d1d5db').stroke();
    y += 8;
    const totalRow = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor('#111827');
      doc.text(label, 330, y, { width: 140 });
      doc.text(value, 470, y, { width: 75, align: 'right' });
      y += 16;
    };
    totalRow('Subtotal', money(data.subtotalCents, data.currency));
    if (data.discountCents > 0) {
      totalRow(`Discount${data.couponCode ? ` (${data.couponCode})` : ''}`, `-${money(data.discountCents, data.currency)}`);
    }
    totalRow(`Tax (${data.taxRatePercent}%)`, money(data.taxCents, data.currency));
    totalRow('Shipping', data.shippingCents === 0 ? 'Free' : money(data.shippingCents, data.currency));
    totalRow('Total', money(data.totalCents, data.currency), true);

    doc.font('Helvetica').fontSize(8).fillColor('#6b7280');
    doc.text(
      'Thank you for shopping with us. Keep this invoice for your records. Questions? Reply to your order confirmation email.',
      50,
      760,
      { width: right - 50, align: 'center' },
    );

    doc.end();
  });
}
