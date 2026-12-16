"use client";

import { useState } from "react";
import { AdministrationActionPanel } from "./administration-action-panel";

type ArchivedReport={id:string;period:string;version:number;generatedAt:string;generatedBy:string};

function monthLabel(period:string){
  return new Intl.DateTimeFormat("es-AR",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(`${period}-01T12:00:00Z`));
}

export function AdministrationReportPanel({reports,today}:{reports:ArchivedReport[];today:string}){
  const [open,setOpen]=useState(false);
  const month=today.slice(0,7);
  return <>
    <button className="h-10 rounded-lg border border-blue-200 bg-white px-4 text-sm font-bold text-blue-700 shadow-sm transition hover:border-blue-400 hover:bg-blue-50" onClick={()=>setOpen(true)} type="button">Descargar reporte</button>
    <AdministrationActionPanel description="Reporte contable y administrativo consolidado. Los meses completos quedan guardados; los rangos parciales no." onClose={()=>setOpen(false)} open={open} size="large" title="Reportes de Administración">
      <div className="grid gap-6">
        <form action="/api/pdfs/administration/report" className="grid gap-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2" method="get" target="_blank">
          <label className="grid gap-1.5 text-sm font-bold">Desde<input className="h-11 rounded-lg border border-slate-300 bg-white px-3" defaultValue={`${month}-01`} max={today} name="from" required type="date" /></label>
          <label className="grid gap-1.5 text-sm font-bold">Hasta<input className="h-11 rounded-lg border border-slate-300 bg-white px-3" defaultValue={today} max={today} name="to" required type="date" /></label>
          <p className="text-xs text-slate-600 sm:col-span-2">Para guardar un cierre histórico, elegí exactamente el primer y último día de un mes ya finalizado. El mes en curso y los períodos parciales se descargan sin incorporarse al historial.</p>
          <div className="flex justify-end sm:col-span-2"><button className="h-11 rounded-lg bg-blue-600 px-5 text-sm font-bold text-white hover:bg-blue-700" type="submit">Generar y descargar PDF</button></div>
        </form>
        <section>
          <div className="flex items-end justify-between gap-3"><div><h3 className="font-black">Cierres mensuales guardados</h3><p className="mt-1 text-xs text-slate-500">Cada mes conserva la foto con la que fue emitido.</p></div><span className="text-xs font-bold text-slate-500">{reports.length} reportes</span></div>
          <div className="mt-3 grid gap-2">
            {reports.length?reports.map(report=>{
              const from=`${report.period}-01`; const next=new Date(`${from}T12:00:00Z`); next.setUTCMonth(next.getUTCMonth()+1); next.setUTCDate(0); const to=next.toISOString().slice(0,10);
              return <a className="grid gap-1 rounded-xl border border-slate-200 px-4 py-3 transition hover:border-blue-300 hover:bg-blue-50 sm:grid-cols-[1fr_auto] sm:items-center" href={`/api/pdfs/administration/report?from=${from}&to=${to}`} key={report.id} target="_blank">
                <span><strong className="capitalize">{monthLabel(report.period)}</strong><span className="mt-1 block text-xs text-slate-500">Generado por {report.generatedBy} · versión {report.version}</span></span><span className="text-sm font-bold text-blue-700">Descargar →</span>
              </a>;
            }):<p className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-500">Todavía no hay cierres mensuales guardados.</p>}
          </div>
        </section>
      </div>
    </AdministrationActionPanel>
  </>;
}
