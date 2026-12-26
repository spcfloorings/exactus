// Compact "Detalle de compra" for the material rows of the PDF report.
// Wraps the pure calc/purchase_detail.js computation (the same one used by
// the Cálculos detail panel and "Detalle de compra" side panel) into a single
// small secondary line printed under each material row: yield, difference,
// extra % and purchase cost, with "—" wherever a value is missing.
// No DOM, no jsPDF, no storage: pure model helper.

import { PURCHASE_DETAIL_LABELS, computePurchaseDetail } from '../calc/purchase_detail.js';

// Returns the purchase detail plus the compact one-line summary. With
// includeCost false (report without the Costos section) the purchase cost is
// left out, keeping prices out of the material tables as before.
export function purchaseDetailForLine({
  line = null,
  baseTotal = null,
  kind = 'area',
  unitSystem,
  includeCost = true,
} = {}) {
  const detail = computePurchaseDetail({ line, baseTotal, kind, unitSystem });
  const parts = [
    `${PURCHASE_DETAIL_LABELS.purchaseYield}: ${detail.purchaseYieldText}`,
    `${PURCHASE_DETAIL_LABELS.difference}: ${detail.differenceText}`,
    `${PURCHASE_DETAIL_LABELS.extraPct}: ${detail.extraPctText}`,
  ];
  if (includeCost) parts.push(`${PURCHASE_DETAIL_LABELS.purchaseCost}: ${detail.purchaseCostText}`);
  return {
    text: parts.join(' · '),
    purchaseYieldText: detail.purchaseYieldText,
    differenceText: detail.differenceText,
    extraPctText: detail.extraPctText,
    purchaseCostText: detail.purchaseCostText,
    baseText: detail.baseText,
    exactYieldText: detail.exactYieldText,
    unitPriceText: detail.unitPriceText,
    purchaseText: detail.purchaseText,
    kind: detail.kind,
  };
}
