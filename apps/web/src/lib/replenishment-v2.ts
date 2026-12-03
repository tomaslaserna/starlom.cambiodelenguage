import { queryWithCompanyContext } from "@/lib/db";
import { planDemand, type DemandClass, type DemandEvent } from "@/lib/demand-planning";
import { replenishmentInputSql } from "@/lib/replenishment-query";
import { localDateIso } from "@/lib/timezone";

export type ReplenishmentPriority = "critico" | "alto" | "medio";
export type ProductTrend = "alza" | "estable" | "baja" | "estancado" | "sin_datos";

export type ReplenishmentItem = {
  coverageRisk: boolean;
  demandClass: DemandClass;
  monthlyForecast: number;
  orders90: number;
  weeks90: number;
  reason: string;
  warnings: string[];
  productId: string;
  supplierId: string | null;
  sku: string;
  name: string;
  supplier: string;
  unitCost: number;
  currentStock: number;
  reservedStock: number;
  availableStock: number;
  pendingPurchase: number;
  effectiveStock: number;
  minimumStock: number;
  safetyStock: number;
  presentationUnits: number;
  replenishmentDays: number;
  demandHorizonDays: number;
  demandHorizon: number;
  sold30: number;
  soldPrevious30: number;
  sold90: number;
  forecastDaily: number;
  coverDays: number | null;
  suggestedQuantity: number;
  suggestedCost: number;
  priority: ReplenishmentPriority | null;
  trend: ProductTrend;
  trendPercent: number | null;
  lastSaleDate: string | null;
  daysSinceLastSale: number | null;
  inventoryValue: number;
};

export type ReplenishmentSuggestions = {
  items: ReplenishmentItem[];
  insights: ReplenishmentItem[];
  meta: {
    analyzedProducts: number;
    suggestedProducts: number;
    criticalProducts: number;
    suggestedUnits: number;
    suggestedValue: number;
    inTransitUnits: number;
    stagnantProducts: number;
    stagnantValue: number;
    growingProducts: number;
    targetDays: number;
    safetyDays: number;
    salesWindowDays: number;
  };
};


export type ReplenishmentInputRow = {
 product_id:string; supplier_id:string|null; sku:string|null; name:string; supplier:string|null;
 unit_cost:string; current_stock:string; reserved_stock:string; pending_purchase:string;
 minimum_stock:string; presentation_units:string; replenishment_days:string;
 events:DemandEvent[]; returned_quantity:string; stockout_days:number;
};
const numeric=(n:string|null|undefined)=>Number(n??0)||0;

export function mapReplenishmentItem(row:ReplenishmentInputRow,asOf:string):ReplenishmentItem {
 const physical=numeric(row.current_stock),reserved=numeric(row.reserved_stock),incoming=numeric(row.pending_purchase);
 const result=planDemand({asOf,events:row.events,physical,reserved,incoming,
  minimum:numeric(row.minimum_stock),pack:numeric(row.presentation_units),leadDays:numeric(row.replenishment_days),
  returnedQuantity:numeric(row.returned_quantity),stockoutDays:row.stockout_days});
 const unitCost=numeric(row.unit_cost);
 const trend:ProductTrend=result.sold90<=0 ? physical>0 ? "estancado":"sin_datos" :
  result.sold30===0&&result.soldPrevious30===0 ? "sin_datos" :
  result.soldPrevious30===0 ? "alza" : result.sold30/result.soldPrevious30>=1.2 ? "alza" :
  result.sold30/result.soldPrevious30<=0.8 ? "baja":"estable";
 return {...result,productId:row.product_id,supplierId:row.supplier_id,sku:row.sku??"",name:row.name,
  supplier:row.supplier??"Sin proveedor",unitCost,currentStock:physical,pendingPurchase:incoming,
  reservedStock:reserved,availableStock:Math.max(0,physical-reserved),effectiveStock:physical-reserved+incoming,
  minimumStock:numeric(row.minimum_stock),presentationUnits:numeric(row.presentation_units),
  replenishmentDays:numeric(row.replenishment_days),demandHorizonDays:result.horizonDays,
  suggestedCost:result.suggestedQuantity*unitCost,
  trend,trendPercent:result.soldPrevious30>0?(result.sold30/result.soldPrevious30-1)*100:null,
  inventoryValue:Math.max(0,physical)*unitCost};
}

export async function getReplenishmentSuggestions(companyId:number, asOf=localDateIso()):Promise<ReplenishmentSuggestions> {
 const result=await queryWithCompanyContext<ReplenishmentInputRow>(companyId,replenishmentInputSql,[companyId,asOf],{cache:false});
 const insights=result.rows.map(row=>mapReplenishmentItem(row,asOf));
 const items=insights.filter(item=>item.suggestedQuantity>0).sort((a,b)=>b.suggestedCost-a.suggestedCost);
 const stagnant=insights.filter(item=>item.trend==="estancado");
 return {items,insights,meta:{analyzedProducts:insights.length,suggestedProducts:items.length,
  criticalProducts:insights.filter(item=>item.priority==="critico").length,
  suggestedUnits:items.reduce((n,item)=>n+item.suggestedQuantity,0),
  suggestedValue:items.reduce((n,item)=>n+item.suggestedCost,0),
  inTransitUnits:insights.reduce((n,item)=>n+item.pendingPurchase,0),stagnantProducts:stagnant.length,
  stagnantValue:stagnant.reduce((n,item)=>n+item.inventoryValue,0),
  growingProducts:insights.filter(item=>item.trend==="alza").length,targetDays:30,safetyDays:6,salesWindowDays:180}};
}

export async function getReplenishmentAlertCounts(companyId:number) {
 const {insights}=await getReplenishmentSuggestions(companyId);
 return {urgent:insights.filter(i=>i.priority==="critico"||i.priority==="alto").length,
  critical:insights.filter(i=>i.priority==="critico").length};
}
