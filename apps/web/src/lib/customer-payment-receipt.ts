import { ApiError } from "@/lib/api-response";
import { queryWithCompanyContext } from "@/lib/db";
import { createPdfFile, pdfDate, pdfMoney } from "@/lib/pdf/renderer";

export async function buildCustomerPaymentReceiptPdf(companyId: number, paymentId: string) {
  const result = await queryWithCompanyContext<{
    id: string; client_id: string; status: string; amount: string; method: string;
    payer_account: string; destination: string; customer_name: string; tax_id: string;
    payment_date: string; reference: string; notes: string; receipt_url: string;
    cheque_due_date: string | null;
  }>(companyId, `SELECT p.id::text,p.client_id::text,p.status::text,p.amount::text,p.method,
       COALESCE(p.payer_account,'') payer_account,COALESCE(a.name,'') destination,
       COALESCE(NULLIF(p.entity_name,''),c.display_name,'') customer_name,COALESCE(c.tax_id,'') tax_id,
       p.payment_date::text,COALESCE(NULLIF(p.treasury_reference,''),p.reference,'') reference,
       COALESCE(p.notes,'') notes,COALESCE(p.receipt_url,'') receipt_url,p.cheque_due_date::text
     FROM payments p LEFT JOIN clients c ON c.id=p.client_id AND c.empresa_id=p.empresa_id
     LEFT JOIN admin_treasury_accounts a ON a.id=p.treasury_account_id AND a.empresa_id=p.empresa_id
     WHERE p.id=$1::uuid AND p.empresa_id=$2 AND p.entity_type IN ('cliente','cobro') AND p.client_id IS NOT NULL`, [paymentId,companyId], {cache:false});
  const record=result.rows[0];
  if(!record) throw new ApiError(404,"Pago de cliente no encontrado");
  if(!['registrado','anulado'].includes(record.status)) throw new ApiError(409,"El pago todavía no está aprobado; no se puede emitir el recibo");
  // Net ledger allocations, including later reallocations; never sum positive fragments twice.
  const allocationResult=await queryWithCompanyContext<{document:string;amount:string}>(companyId, `
    SELECT CASE WHEN m.sale_id IS NULL THEN 'A cuenta / saldo a favor'
      WHEN s.fiscal_status='aprobado' AND s.fiscal_receipt_number IS NOT NULL
        THEN 'Factura ' || lpad(s.fiscal_point_of_sale::text,4,'0') || '-' || lpad(s.fiscal_receipt_number::text,8,'0')
      ELSE COALESCE(NULLIF(s.sale_number,''),'Remito #' || s.receipt_number::text,'Venta vinculada') END document,
      SUM(m.credit-m.debit)::text amount
    FROM current_account_movements m LEFT JOIN sales s ON s.id=m.sale_id AND s.empresa_id=m.empresa_id
    WHERE m.payment_id=$1::uuid AND m.empresa_id=$2 AND m.client_id=$3::uuid
    GROUP BY m.sale_id,s.fiscal_status,s.fiscal_receipt_number,s.fiscal_point_of_sale,s.sale_number,s.receipt_number
    HAVING SUM(m.credit-m.debit)>0.005 ORDER BY MIN(m.movement_date),m.sale_id NULLS LAST`,[paymentId,companyId,record.client_id],{cache:false});
  const amount=Number(record.amount);
  const allocations=allocationResult.rows;
  return createPdfFile(`recibo_pago_${paymentId}.pdf`,({pdf})=>{
    pdf.drawHeader({title:record.status==='anulado'?'Recibo de pago - ANULADO':'Recibo de pago',code:'X',number:`RP-${record.id.toUpperCase()}`,date:pdfDate(record.payment_date),extra:['DOCUMENTO NO VALIDO COMO FACTURA'],footerLeft:'Recibo de pago · Documento no fiscal',footerRight:pdfMoney(amount),continuationSubject:record.customer_name});
    pdf.section('Recibimos de');pdf.title(record.customer_name || '-',12);
    pdf.muted(`CUIT / documento: ${record.tax_id || 'No informado'}`);
    pdf.infoBox('Importe recibido (ARS)',[pdfMoney(amount),record.status==='anulado'?'ANULADO - no acredita un pago vigente':'Pago registrado y aprobado']);
    pdf.section('Detalle del pago');
    pdf.table([{label:'Dato',width:140},{label:'Detalle',width:364}],[
      ['Medio de pago',record.method],
      ['Cuenta de origen',record.method==='efectivo'?'Efectivo entregado por el cliente':record.payer_account || 'No informada'],
      ['Cuenta de destino',record.destination || (record.method==='echeck'?'E-cheq en cartera':'No informada')],
      ['Operacion / referencia',record.reference || 'No informada'],
      ...(record.cheque_due_date?[['Fecha de cobro del cheque',pdfDate(record.cheque_due_date)]]:[]),
    ]);
    pdf.section('Comprobantes e imputacion del pago');
    pdf.table([{label:'Factura / remito / concepto',width:360},{label:'Importe aplicado',width:144,align:'right'}],allocations.length?allocations.map(a=>[a.document,pdfMoney(Number(a.amount))]):[['Sin imputacion vigente detallada',pdfMoney(amount)]]);
    pdf.note(['Imputacion vigente al emitir este recibo. Cheques sujetos a acreditacion.',record.notes].filter(Boolean).join(' '));
    pdf.signatures('Recibimos conforme - StarLim','Aclaracion y firma');
  });
}
