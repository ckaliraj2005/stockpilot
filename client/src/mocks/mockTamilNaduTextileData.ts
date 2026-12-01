/**
 * Frontend mock data for the Tamil Nadu textile demo.
 *
 * This mirrors the shape of the real API closely enough to build charts/tables
 * before wiring a backend. Money is in paise (INR minor units), matching the
 * server's *_Cents fields.
 *
 * The `stage` field is a UI-friendly alias for the persisted order state:
 *   PENDING_PAYMENT -> RESERVED
 *   PAID            -> PROCESSING
 *   FULFILLED       -> DISPATCHED
 *   CANCELLED       -> CANCELLED
 *   REFUNDED        -> REFUNDED
 */

export type TextileOrderStage =
  | 'RESERVED'
  | 'PROCESSING'
  | 'DISPATCHED'
  | 'CANCELLED'
  | 'REFUNDED';

export interface MockWarehouse {
  id: number;
  code: string;
  name: string;
  city: string;
  address: string;
  unitsOnHand: number;
  unitsReserved: number;
  inventoryValuePaise: number;
}

export interface MockProduct {
  id: number;
  sku: string;
  name: string;
  category: string;
  hsnCode: string;
  gstRatePercent: number;
  retailPricePaise: number;
  wholesalePricePaise: number;
  costPricePaise: number;
  reorderLevel: number;
  stockByWarehouse: Record<string, number>;
}

export interface MockCustomer {
  id: number;
  name: string;
  city: string;
  gstin: string;
  creditLimitPaise: number;
  outstandingPaise: number;
}

export interface MockOrder {
  id: number;
  orderNumber: string;
  customer: string;
  warehouseCode: string;
  status: 'PENDING_PAYMENT' | 'PAID' | 'FULFILLED' | 'CANCELLED' | 'REFUNDED';
  stage: TextileOrderStage;
  items: Array<{ sku: string; quantity: number }>;
  totalPaise: number;
  createdAt: string;
  paymentMethod?: 'CARD' | 'BANK_TRANSFER' | 'CASH' | 'WALLET';
}

export interface MockTransfer {
  id: number;
  transferNumber: string;
  from: string;
  to: string;
  status: 'IN_TRANSIT' | 'COMPLETED' | 'CANCELLED';
  items: Array<{ sku: string; quantity: number }>;
  dispatchedAt: string;
  completedAt: string | null;
}

export const tnWarehouses: MockWarehouse[] = [
  {
    id: 1,
    code: 'WH-CHN-01',
    name: 'Chennai Central Hub',
    city: 'Chennai',
    address: 'No. 42, Usman Road, T. Nagar, Chennai 600017',
    unitsOnHand: 6120,
    unitsReserved: 11,
    inventoryValuePaise: 112_450_000,
  },
  {
    id: 2,
    code: 'WH-KPM-02',
    name: 'Kanchipuram Weaving & Silk Vault',
    city: 'Kanchipuram',
    address: 'No. 7, Gandhi Road, Kanchipuram 631502',
    unitsOnHand: 286,
    unitsReserved: 2,
    inventoryValuePaise: 186_320_000,
  },
  {
    id: 3,
    code: 'WH-TPR-03',
    name: 'Tiruppur Knitwear & Cotton Depot',
    city: 'Tiruppur',
    address: 'SF No. 118, Avinashi Road, Tiruppur 641604',
    unitsOnHand: 3840,
    unitsReserved: 0,
    inventoryValuePaise: 74_180_000,
  },
  {
    id: 4,
    code: 'WH-MDU-04',
    name: 'Madurai South Distribution Center',
    city: 'Madurai',
    address: 'No. 21, Bypass Road, Madurai 625010',
    unitsOnHand: 1740,
    unitsReserved: 0,
    inventoryValuePaise: 42_960_000,
  },
];

export const tnProducts: MockProduct[] = [
  {
    id: 1, sku: 'SKU-KNC-001', name: 'Kanchi Korvai Bridal Pattu — Maroon/Gold',
    category: 'Kanchipuram Silk', hsnCode: '5407', gstRatePercent: 5,
    retailPricePaise: 4_299_900, wholesalePricePaise: 3_250_000, costPricePaise: 3_100_000,
    reorderLevel: 5, stockByWarehouse: { 'WH-CHN-01': 20, 'WH-KPM-02': 3, 'WH-TPR-03': 7, 'WH-MDU-04': 16 },
  },
  {
    id: 2, sku: 'SKU-KNC-002', name: 'Kanchi Zari Silk Saree — Emerald',
    category: 'Kanchipuram Silk', hsnCode: '5407', gstRatePercent: 5,
    retailPricePaise: 2_899_900, wholesalePricePaise: 2_190_000, costPricePaise: 2_050_000,
    reorderLevel: 8, stockByWarehouse: { 'WH-CHN-01': 23, 'WH-KPM-02': 7, 'WH-TPR-03': 21, 'WH-MDU-04': 14 },
  },
  {
    id: 3, sku: 'SKU-MDU-005', name: 'Madurai Sungudi Cotton Saree — Mustard',
    category: 'Madurai Sungudi', hsnCode: '5208', gstRatePercent: 5,
    retailPricePaise: 249_900, wholesalePricePaise: 185_000, costPricePaise: 160_000,
    reorderLevel: 40, stockByWarehouse: { 'WH-CHN-01': 120, 'WH-KPM-02': 42, 'WH-TPR-03': 144, 'WH-MDU-04': 170 },
  },
  {
    id: 4, sku: 'SKU-TPR-007', name: 'Tiruppur Combed Cotton Polo — Navy (Single)',
    category: 'Tiruppur Knitwear', hsnCode: '6105', gstRatePercent: 5,
    retailPricePaise: 39_900, wholesalePricePaise: 28_000, costPricePaise: 22_000,
    reorderLevel: 200, stockByWarehouse: { 'WH-CHN-01': 1150, 'WH-KPM-02': 315, 'WH-TPR-03': 650, 'WH-MDU-04': 720 },
  },
  {
    id: 5, sku: 'SKU-TPR-008', name: 'Tiruppur Cotton T-Shirt — Bulk Pack of 10',
    category: 'Tiruppur Knitwear', hsnCode: '6109', gstRatePercent: 5,
    retailPricePaise: 349_900, wholesalePricePaise: 245_000, costPricePaise: 210_000,
    reorderLevel: 120, stockByWarehouse: { 'WH-CHN-01': 600, 'WH-KPM-02': 210, 'WH-TPR-03': 480, 'WH-MDU-04': 480 },
  },
  {
    id: 6, sku: 'SKU-SLM-010', name: 'Salem Pure Cotton Veshti — 3.6m',
    category: 'Salem Cotton', hsnCode: '5208', gstRatePercent: 5,
    retailPricePaise: 89_900, wholesalePricePaise: 62_000, costPricePaise: 50_000,
    reorderLevel: 80, stockByWarehouse: { 'WH-CHN-01': 300, 'WH-KPM-02': 105, 'WH-TPR-03': 360, 'WH-MDU-04': 240 },
  },
  {
    id: 7, sku: 'SKU-ERD-012', name: 'Erode Handloom Bedsheet — Single',
    category: 'Erode Handloom', hsnCode: '6302', gstRatePercent: 5,
    retailPricePaise: 99_900, wholesalePricePaise: 69_000, costPricePaise: 55_000,
    reorderLevel: 90, stockByWarehouse: { 'WH-CHN-01': 180, 'WH-KPM-02': 63, 'WH-TPR-03': 216, 'WH-MDU-04': 144 },
  },
  {
    id: 8, sku: 'SKU-KNC-015', name: 'Kanchipuram Bridal Silk Saree — Temple Border',
    category: 'Kanchipuram Silk', hsnCode: '5407', gstRatePercent: 5,
    retailPricePaise: 4_999_900, wholesalePricePaise: 3_650_000, costPricePaise: 3_450_000,
    reorderLevel: 4, stockByWarehouse: { 'WH-CHN-01': 10, 'WH-KPM-02': 7, 'WH-TPR-03': 3, 'WH-MDU-04': 8 },
  },
  {
    id: 9, sku: 'SKU-ARN-003', name: 'Arani Soft Silk Saree — Rose',
    category: 'Arani Silk', hsnCode: '5407', gstRatePercent: 5,
    retailPricePaise: 1_349_900, wholesalePricePaise: 980_000, costPricePaise: 900_000,
    reorderLevel: 12, stockByWarehouse: { 'WH-CHN-01': 40, 'WH-KPM-02': 14, 'WH-TPR-03': 48, 'WH-MDU-04': 32 },
  },
  {
    id: 10, sku: 'SKU-COI-004', name: 'Coimbatore Soft Silk Saree — Teal',
    category: 'Coimbatore Silk', hsnCode: '5407', gstRatePercent: 5,
    retailPricePaise: 1_299_900, wholesalePricePaise: 890_000, costPricePaise: 820_000,
    reorderLevel: 12, stockByWarehouse: { 'WH-CHN-01': 36, 'WH-KPM-02': 13, 'WH-TPR-03': 43, 'WH-MDU-04': 29 },
  },
  {
    id: 11, sku: 'SKU-MDU-006', name: 'Madurai Sungudi Border Saree — Indigo',
    category: 'Madurai Sungudi', hsnCode: '5208', gstRatePercent: 5,
    retailPricePaise: 319_900, wholesalePricePaise: 230_000, costPricePaise: 200_000,
    reorderLevel: 30, stockByWarehouse: { 'WH-CHN-01': 90, 'WH-KPM-02': 32, 'WH-TPR-03': 108, 'WH-MDU-04': 120 },
  },
  {
    id: 12, sku: 'SKU-TPR-009', name: 'Tiruppur Kids Cotton T-Shirt — 2–4Y',
    category: 'Tiruppur Knitwear', hsnCode: '6109', gstRatePercent: 5,
    retailPricePaise: 27_900, wholesalePricePaise: 19_000, costPricePaise: 15_000,
    reorderLevel: 180, stockByWarehouse: { 'WH-CHN-01': 500, 'WH-KPM-02': 175, 'WH-TPR-03': 500, 'WH-MDU-04': 400 },
  },
  {
    id: 13, sku: 'SKU-SLM-011', name: 'Salem Veshti & Angavastram Set — 4.0m',
    category: 'Salem Cotton', hsnCode: '5208', gstRatePercent: 5,
    retailPricePaise: 164_900, wholesalePricePaise: 115_000, costPricePaise: 95_000,
    reorderLevel: 60, stockByWarehouse: { 'WH-CHN-01': 220, 'WH-KPM-02': 77, 'WH-TPR-03': 264, 'WH-MDU-04': 176 },
  },
  {
    id: 14, sku: 'SKU-ERD-013', name: 'Erode Handloom Lungi — Checkered',
    category: 'Erode Handloom', hsnCode: '6203', gstRatePercent: 5,
    retailPricePaise: 49_900, wholesalePricePaise: 34_000, costPricePaise: 27_000,
    reorderLevel: 150, stockByWarehouse: { 'WH-CHN-01': 400, 'WH-KPM-02': 140, 'WH-TPR-03': 480, 'WH-MDU-04': 320 },
  },
  {
    id: 15, sku: 'SKU-CHT-014', name: 'Chettinad Cotton Dress Material — Unstitched',
    category: 'Chettinad Cotton', hsnCode: '5208', gstRatePercent: 5,
    retailPricePaise: 119_900, wholesalePricePaise: 78_000, costPricePaise: 65_000,
    reorderLevel: 70, stockByWarehouse: { 'WH-CHN-01': 160, 'WH-KPM-02': 56, 'WH-TPR-03': 192, 'WH-MDU-04': 128 },
  },
  {
    id: 16, sku: 'SKU-TPR-016', name: 'Tiruppur Cotton Shorts — Men (Single)',
    category: 'Tiruppur Knitwear', hsnCode: '6103', gstRatePercent: 5,
    retailPricePaise: 34_900, wholesalePricePaise: 24_000, costPricePaise: 19_000,
    reorderLevel: 160, stockByWarehouse: { 'WH-CHN-01': 350, 'WH-KPM-02': 123, 'WH-TPR-03': 420, 'WH-MDU-04': 280 },
  },
  {
    id: 17, sku: 'SKU-MDU-017', name: 'Madurai Handloom Towel Set — 2 Pieces',
    category: 'Madurai Handloom', hsnCode: '6302', gstRatePercent: 5,
    retailPricePaise: 59_900, wholesalePricePaise: 41_000, costPricePaise: 33_000,
    reorderLevel: 100, stockByWarehouse: { 'WH-CHN-01': 300, 'WH-KPM-02': 105, 'WH-TPR-03': 360, 'WH-MDU-04': 300 },
  },
  {
    id: 18, sku: 'SKU-CHN-018', name: 'Chennai Boutique Blouse Piece — Zari',
    category: 'Chennai Boutique', hsnCode: '5407', gstRatePercent: 5,
    retailPricePaise: 79_900, wholesalePricePaise: 52_000, costPricePaise: 42_000,
    reorderLevel: 75, stockByWarehouse: { 'WH-CHN-01': 146, 'WH-KPM-02': 53, 'WH-TPR-03': 180, 'WH-MDU-04': 120 },
  },
];

export const tnCustomers: MockCustomer[] = [
  { id: 1, name: 'Meenakshi Silks Madurai', city: 'Madurai', gstin: '33AABCM1234E1Z5', creditLimitPaise: 50_000_000, outstandingPaise: 8_599_800 },
  { id: 2, name: 'Nellai Tex Tirunelveli', city: 'Tirunelveli', gstin: '33AACCN5678F1Z2', creditLimitPaise: 35_000_000, outstandingPaise: 0 },
  { id: 3, name: 'Kovai Fashion Mart', city: 'Coimbatore', gstin: '33AADCK9012G1Z8', creditLimitPaise: 40_000_000, outstandingPaise: 6_498_900 },
  { id: 4, name: 'Chennai Silks & Sarees', city: 'Chennai', gstin: '33AAECC3456H1Z1', creditLimitPaise: 75_000_000, outstandingPaise: 0 },
  { id: 5, name: 'Tiruppur Export Knits', city: 'Tiruppur', gstin: '33AAHCT6789L1Z3', creditLimitPaise: 60_000_000, outstandingPaise: 12_480_000 },
];

export const tnOrders: MockOrder[] = [
  {
    id: 41, orderNumber: 'SO-001041', customer: 'Meenakshi Silks Madurai', warehouseCode: 'WH-KPM-02',
    status: 'PENDING_PAYMENT', stage: 'RESERVED', items: [{ sku: 'SKU-KNC-001', quantity: 2 }],
    totalPaise: 8_599_800, createdAt: '2026-12-01T04:15:00.000Z',
  },
  {
    id: 42, orderNumber: 'SO-001042', customer: 'Kovai Fashion Mart', warehouseCode: 'WH-CHN-01',
    status: 'PAID', stage: 'PROCESSING',
    items: [{ sku: 'SKU-KNC-002', quantity: 1 }, { sku: 'SKU-CHN-018', quantity: 10 }],
    totalPaise: 3_698_900, createdAt: '2026-11-30T05:30:00.000Z', paymentMethod: 'BANK_TRANSFER',
  },
  {
    id: 43, orderNumber: 'SO-001043', customer: 'Nellai Tex Tirunelveli', warehouseCode: 'WH-MDU-04',
    status: 'REFUNDED', stage: 'REFUNDED',
    items: [{ sku: 'SKU-MDU-005', quantity: 20 }, { sku: 'SKU-MDU-017', quantity: 10 }],
    totalPaise: 5_597_000, createdAt: '2026-11-26T03:10:00.000Z', paymentMethod: 'CARD',
  },
  {
    id: 44, orderNumber: 'SO-001044', customer: 'Chennai Silks & Sarees', warehouseCode: 'WH-TPR-03',
    status: 'CANCELLED', stage: 'CANCELLED', items: [{ sku: 'SKU-TPR-008', quantity: 5 }],
    totalPaise: 1_749_500, createdAt: '2026-11-28T02:00:00.000Z',
  },
  {
    id: 45, orderNumber: 'SO-001045', customer: 'Kovai Fashion Mart', warehouseCode: 'WH-TPR-03',
    status: 'FULFILLED', stage: 'DISPATCHED',
    items: [{ sku: 'SKU-TPR-007', quantity: 12 }, { sku: 'SKU-TPR-009', quantity: 8 }],
    totalPaise: 702_000, createdAt: '2026-11-24T07:45:00.000Z', paymentMethod: 'CARD',
  },
  {
    id: 46, orderNumber: 'SO-001046', customer: 'Meenakshi Silks Madurai', warehouseCode: 'WH-CHN-01',
    status: 'FULFILLED', stage: 'DISPATCHED',
    items: [{ sku: 'SKU-KNC-001', quantity: 2 }, { sku: 'SKU-CHN-018', quantity: 4 }],
    totalPaise: 8_919_400, createdAt: '2026-11-21T04:20:00.000Z', paymentMethod: 'WALLET',
  },
  {
    id: 47, orderNumber: 'SO-001047', customer: 'Kanchi Silk Boutique', warehouseCode: 'WH-KPM-02',
    status: 'FULFILLED', stage: 'DISPATCHED', items: [{ sku: 'SKU-KNC-015', quantity: 1 }],
    totalPaise: 4_999_900, createdAt: '2026-11-19T04:10:00.000Z', paymentMethod: 'BANK_TRANSFER',
  },
  {
    id: 48, orderNumber: 'SO-001048', customer: 'Madurai Sungudi Collective', warehouseCode: 'WH-MDU-04',
    status: 'FULFILLED', stage: 'DISPATCHED', items: [{ sku: 'SKU-MDU-005', quantity: 10 }],
    totalPaise: 2_499_000, createdAt: '2026-11-16T05:00:00.000Z', paymentMethod: 'CASH',
  },
  {
    id: 49, orderNumber: 'SO-001049', customer: 'Salem Cotton House', warehouseCode: 'WH-CHN-01',
    status: 'FULFILLED', stage: 'DISPATCHED',
    items: [{ sku: 'SKU-SLM-010', quantity: 20 }, { sku: 'SKU-ERD-012', quantity: 10 }],
    totalPaise: 2_797_000, createdAt: '2026-11-11T06:30:00.000Z', paymentMethod: 'CARD',
  },
  {
    id: 50, orderNumber: 'SO-001050', customer: 'Thanjavur Weaves', warehouseCode: 'WH-CHN-01',
    status: 'CANCELLED', stage: 'CANCELLED', items: [{ sku: 'SKU-CHT-014', quantity: 15 }],
    totalPaise: 1_798_500, createdAt: '2026-11-06T03:30:00.000Z',
  },
];

export const tnTransfers: MockTransfer[] = [
  {
    id: 1, transferNumber: 'TR-001001', from: 'WH-TPR-03', to: 'WH-CHN-01',
    status: 'COMPLETED', items: [{ sku: 'SKU-TPR-007', quantity: 250 }],
    dispatchedAt: '2026-11-24T08:00:00.000Z', completedAt: '2026-11-25T11:30:00.000Z',
  },
  {
    id: 2, transferNumber: 'TR-001002', from: 'WH-TPR-03', to: 'WH-CHN-01',
    status: 'IN_TRANSIT', items: [{ sku: 'SKU-TPR-008', quantity: 120 }],
    dispatchedAt: '2026-11-29T06:45:00.000Z', completedAt: null,
  },
  {
    id: 3, transferNumber: 'TR-001003', from: 'WH-MDU-04', to: 'WH-CHN-01',
    status: 'IN_TRANSIT', items: [{ sku: 'SKU-MDU-005', quantity: 60 }],
    dispatchedAt: '2026-11-30T04:15:00.000Z', completedAt: null,
  },
  {
    id: 4, transferNumber: 'TR-001004', from: 'WH-KPM-02', to: 'WH-CHN-01',
    status: 'COMPLETED', items: [{ sku: 'SKU-KNC-002', quantity: 5 }],
    dispatchedAt: '2026-11-21T07:30:00.000Z', completedAt: '2026-11-22T10:00:00.000Z',
  },
];

export const tnSalesTrend7d = [
  { day: '2026-11-25', orders: 7, revenuePaise: 4_860_000 },
  { day: '2026-11-26', orders: 9, revenuePaise: 7_240_000 },
  { day: '2026-11-27', orders: 6, revenuePaise: 3_980_000 },
  { day: '2026-11-28', orders: 11, revenuePaise: 9_120_000 },
  { day: '2026-11-29', orders: 8, revenuePaise: 6_350_000 },
  { day: '2026-11-30', orders: 12, revenuePaise: 11_480_000 },
  { day: '2026-12-01', orders: 5, revenuePaise: 8_599_800 },
];

export const tnInventoryTurnover7d = [
  { sku: 'SKU-MDU-005', name: 'Madurai Sungudi Cotton Saree', unitsSold: 34, averageStock: 236, turnoverRatio: 0.14 },
  { sku: 'SKU-TPR-007', name: 'Tiruppur Combed Cotton Polo', unitsSold: 96, averageStock: 890, turnoverRatio: 0.11 },
  { sku: 'SKU-KNC-001', name: 'Kanchi Korvai Bridal Pattu', unitsSold: 4, averageStock: 18, turnoverRatio: 0.22 },
  { sku: 'SKU-SLM-010', name: 'Salem Pure Cotton Veshti', unitsSold: 20, averageStock: 298, turnoverRatio: 0.07 },
];

export const formatINR = (paise: number): string =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format((paise ?? 0) / 100);

export const mockTamilNaduTextileData = {
  company: 'Kaveri Silks & Textiles Pvt. Ltd.',
  warehouses: tnWarehouses,
  products: tnProducts,
  customers: tnCustomers,
  orders: tnOrders,
  transfers: tnTransfers,
  salesTrend7d: tnSalesTrend7d,
  inventoryTurnover7d: tnInventoryTurnover7d,
};

export default mockTamilNaduTextileData;
