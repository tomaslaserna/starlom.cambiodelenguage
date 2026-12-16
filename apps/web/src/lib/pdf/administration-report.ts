import type { AdministrationReportSnapshot } from "@/lib/administration-report";
import { createPdfFile, pdfDate, pdfMoney, pdfNumber, safeFilename } from "@/lib/pdf/renderer";

function percent(value: number, base: number) { return base ? `${(value/base*100).toLocaleString("es-AR",{maximumFractionDigits:1})}%` : "-"; }
function periodLabel(report: AdministrationReportSnapshot) { return `${pdfDate(report.period.from)} al ${pdfDate(report.period.to)}`; }
function state(value: number | null) { return value === null ? "No disponible" : pdfMoney(value); }

function progressionChart(pdf: Parameters<Parameters<typeof createPdfFile>[1]>[0]["pdf"], rows: AdministrationReportSnapshot["sales"]["progression"]) {
  pdf.ensureSpace(150);
  const x=54, y=pdf.y+10, width=504, height=92;
  const maximum=Math.max(...rows.map(row=>row.total),1);
  const gap=8, barWidth=Math.max(18,(width-gap*(rows.length-1))/Math.max(rows.length,1));
  pdf.doc.rect(x,y,width,height).fillAndStroke("#f8fafc","#e2e8f0");
  rows.forEach((row,index)=>{
    const barHeight=Math.max(1,(row.total/maximum)*(height-28));
    const barX=x+index*(barWidth+gap);
    pdf.doc.rect(barX,y+height-18-barHeight,barWidth,barHeight).fill("#1f5fae");
    pdf.doc.font("Helvetica-Bold").fontSize(6.5).fillColor("#1f2421").text(pdfNumber(row.total,0),barX,y+height-15,{width:barWidth,align:"center",ellipsis:true});
  });
  pdf.setY(y+height+8);
}

export async function buildAdministrationReportPdf(report: AdministrationReportSnapshot) {
  const label=report.period.monthlyKey ?? `${report.period.from}_${report.period.to}`;
  return createPdfFile(`reporte_administrativo_contable_${safeFilename(label)}.pdf`,({pdf})=>{
    pdf.drawHeader({
      title:"Reporte administrativo y contable",code:"ADM",number:label.toUpperCase(),date:pdfDate(report.generatedAt),variant:"internal",
      extra:[`Periodo: ${periodLabel(report)}`,report.period.provisional?"Reporte provisional":"Cierre mensual archivado"],
      footerLeft:"Reporte administrativo y contable - confidencial",footerRight:`Periodo ${periodLabel(report)}`,continuationSubject:"Starlim - uso interno",
    });
    pdf.section("Resumen ejecutivo");
    pdf.table([
      {label:"Indicador",width:238},{label:"Valor",width:126,align:"right"},{label:"Lectura",width:140},
    ],[
      ["Ventas brutas",pdfMoney(report.executive.grossSales),`${pdfNumber(report.executive.tickets)} tickets`],
      ["Ventas netas",pdfMoney(report.executive.netSales),"Sin IVA"],
      ["Ticket promedio",pdfMoney(report.executive.averageTicket),`${pdfNumber(report.executive.uniqueCustomers)} clientes`],
      ["Clientes nuevos",pdfNumber(report.executive.newCustomers),"Primera compra entregada"],
      ["Clientes perdidos",pdfNumber(report.executive.lostCustomers),"91 dias sin recompra"],
      ["Cobros registrados",pdfMoney(report.executive.collections),percent(report.executive.collections,report.executive.grossSales)+" de venta bruta"],
    ],{density:"compact"});
    pdf.note(report.period.provisional?"Reporte provisional: el rango no representa un mes calendario completo o incluye fechas posteriores al corte operativo.":"Cierre mensual guardado como snapshot. Una descarga posterior conserva estos valores aunque cambien los datos operativos.");

    pdf.section("Evolucion de ventas");
    progressionChart(pdf,report.sales.progression);
    pdf.table([{label:"Semana",width:250},{label:"Venta bruta",width:150,align:"right"},{label:"Participacion",width:104,align:"right"}],
      report.sales.progression.map(row=>[`${pdfDate(row.from)} - ${pdfDate(row.to)}`,pdfMoney(row.total),percent(row.total,report.executive.grossSales)]),{density:"compact"});
    pdf.section("Ventas por vendedor",{density:"compact"});
    pdf.table([{label:"Vendedor",width:250},{label:"Tickets",width:100,align:"right"},{label:"Ventas",width:154,align:"right"}],
      report.sales.bySeller.map(row=>[row.name,pdfNumber(row.tickets),pdfMoney(row.total)]),{density:"compact"});
    pdf.section("Principales clientes",{density:"compact"});
    pdf.table([{label:"Cliente",width:250},{label:"Tickets",width:100,align:"right"},{label:"Ventas",width:154,align:"right"}],
      report.sales.topCustomers.map(row=>[row.name,pdfNumber(row.tickets),pdfMoney(row.total)]),{density:"compact"});

    pdf.section("Clientes nuevos y perdidos");
    pdf.muted(report.customers.lostDefinition);
    pdf.doc.y+=8;
    pdf.table([{label:"Estado",width:90},{label:"Cliente",width:310},{label:"Fecha",width:104,align:"center"}],
      [...report.customers.new.map(row=>["Nuevo",row.name,pdfDate(row.date)]),...report.customers.lost.map(row=>["Perdido",row.name,pdfDate(row.date)])],{density:"compact"});

    pdf.section("Resultado gerencial");
    pdf.table([{label:"Concepto",width:330},{label:"Importe",width:174,align:"right"}], [
      ["Ventas netas",pdfMoney(report.results.netSales)],
      ["Costo de mercaderia",`-${pdfMoney(report.results.grossCost)}`],
      ["Ganancia bruta",pdfMoney(report.results.grossProfit)],
      ["Gastos operativos y compromisos",`-${pdfMoney(report.results.operatingCosts)}`],
      ["Resultado operativo",pdfMoney(report.results.operatingResult)],
    ],{density:"compact"});
    pdf.note(`${report.results.basis}${report.sales.missingCostTickets?` Hay ${report.sales.missingCostTickets} ticket(s) con costo incompleto; la rentabilidad expuesta puede estar sobreestimada.`:" Todos los tickets del rango tienen costo identificable."}`);

    pdf.section("Tesoreria");
    pdf.table([{label:"Cuenta",width:205},{label:"Moneda",width:65},{label:"Conciliado al",width:105},{label:"Saldo",width:129,align:"right"}],
      report.treasury.accounts.map(row=>[row.name,row.currency,pdfDate(row.statementDate),state(row.balance)]),{density:"compact"});
    pdf.totals([["Ingresos ARS",pdfMoney(report.treasury.inflowsArs)],["Egresos ARS",pdfMoney(report.treasury.outflowsArs)]],"Flujo neto ARS",pdfMoney(report.treasury.inflowsArs-report.treasury.outflowsArs),{density:"compact"});
    pdf.section("Posicion fiscal de caja",{density:"compact"});
    pdf.table([{label:"Concepto",width:250},{label:"Estimado / devengado",width:140,align:"right"},{label:"Real identificado",width:114,align:"right"}], [
      ["IVA",state(report.treasury.taxPosition.vat.accrued),"-"],
      ["SIRCREB",pdfMoney(report.treasury.taxPosition.sircreb.estimated),pdfMoney(report.treasury.taxPosition.sircreb.actual)],
      ["Impuesto bancario",pdfMoney(report.treasury.taxPosition.bankTax.estimated),pdfMoney(report.treasury.taxPosition.bankTax.actual)],
      ["Reserva pendiente",pdfMoney(report.treasury.taxPosition.totalPendingReserve),"-"],
    ],{density:"compact"});
    pdf.note("La posicion fiscal es una estimacion operativa para reservar caja. No reemplaza la liquidacion impositiva del contador.");

    pdf.section("Movimientos de tesoreria");
    pdf.table([{label:"Fecha",width:70},{label:"Cuenta",width:100},{label:"Concepto",width:202},{label:"Ingreso",width:66,align:"right"},{label:"Egreso",width:66,align:"right"}],
      report.treasury.movements.map(row=>[pdfDate(row.date),row.account,row.concept,row.direction==="inflow"?pdfMoney(row.amount):"",row.direction==="outflow"?pdfMoney(row.amount):""]),{density:"compact"});

    pdf.ensureSpace(300);
    pdf.section("Obligaciones abiertas");
    pdf.muted(`Posicion observada al ${pdfDate(report.obligations.asOf)}. Total ARS: ${state(report.obligations.totalArs)}.`);
    pdf.doc.y+=8;
    pdf.table([{label:"Vencimiento",width:80},{label:"Tipo",width:80},{label:"Beneficiario / concepto",width:230},{label:"Moneda",width:48},{label:"Saldo",width:66,align:"right"}],
      report.obligations.rows.map(row=>[pdfDate(row.dueDate),row.kind,`${row.beneficiary} - ${row.concept}`,row.currency??"?",row.balance===null?"Revisar":pdfMoney(row.balance)]),{density:"compact"});
    if(report.obligations.qualityIssues.length) pdf.note(`Revisiones pendientes: ${report.obligations.qualityIssues.join("; ")}`);

    pdf.section("Contratos");
    pdf.table([{label:"Contrato",width:180},{label:"Contraparte",width:115},{label:"Estado",width:58},{label:"Cuotas",width:58,align:"right"},{label:"Proximo vto.",width:93}],
      report.contracts.map(row=>[row.name,row.counterparty||"-",row.status,`${row.paidInstallments}/${row.installments}`,pdfDate(row.nextDue)]),{density:"compact"});
    pdf.note("Documento confidencial de uso interno. Resume registros operativos del ERP y no constituye un estado contable certificado.");
  });
}
