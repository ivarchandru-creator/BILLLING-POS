import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  Product,
  Invoice,
  Customer,
  Supplier,
  SupplierTransaction,
  StockTransaction,
  ShopSettings,
} from '../types';
import { setSyncStatus } from './syncStatus';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  autoSync: boolean;
  isConfigured: boolean;
  lastSynced?: string;
}

const STORAGE_KEY_SUPABASE = 'srisenthur_supabase_config_v1';

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

// Read config from Vite environment variables or localStorage
export function getSupabaseConfig(): SupabaseConfig {
  // 1. Check environment variables first (production environment setup)
  const metaEnv = (import.meta as any).env || {};
  const envUrl = (metaEnv.VITE_SUPABASE_URL || '').trim();
  const envKey = (metaEnv.VITE_SUPABASE_ANON_KEY || '').trim();

  if (envUrl && envKey) {
    return {
      url: envUrl,
      anonKey: envKey,
      autoSync: true,
      isConfigured: true,
    };
  }

  // 2. Check localStorage fallback
  try {
    const raw = localStorage.getItem(STORAGE_KEY_SUPABASE);
    if (raw) {
      const parsed = JSON.parse(raw);
      const url = (parsed.url || '').trim();
      const anonKey = (parsed.anonKey || '').trim();
      if (url && anonKey) {
        return {
          url,
          anonKey,
          autoSync: parsed.autoSync !== false,
          isConfigured: true,
          lastSynced: parsed.lastSynced,
        };
      }
    }
  } catch {
    // fallback
  }

  // 3. Not configured
  return {
    url: '',
    anonKey: '',
    autoSync: false,
    isConfigured: false,
  };
}

export function saveSupabaseConfig(config: {
  url: string;
  anonKey: string;
  autoSync?: boolean;
  lastSynced?: string;
}): void {
  try {
    const existing = getSupabaseConfig();
    const updated = {
      url: config.url.trim(),
      anonKey: config.anonKey.trim(),
      autoSync: config.autoSync !== undefined ? config.autoSync : existing.autoSync,
      lastSynced: config.lastSynced !== undefined ? config.lastSynced : existing.lastSynced,
    };
    localStorage.setItem(STORAGE_KEY_SUPABASE, JSON.stringify(updated));
    // Reset client cache so new credentials take effect
    cachedClient = null;
  } catch (err) {
    console.error('Failed to save Supabase config', err);
  }
}

export function clearSupabaseConfig(): void {
  try {
    localStorage.removeItem(STORAGE_KEY_SUPABASE);
    cachedClient = null;
  } catch (err) {
    console.error('Failed to clear Supabase config', err);
  }
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config.isConfigured || !config.url || !config.anonKey) return null;

  if (cachedClient) return cachedClient;

  try {
    cachedClient = createClient(config.url, config.anonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    return cachedClient;
  } catch (err) {
    console.error('Failed to initialize Supabase client:', err);
    return null;
  }
}

// Test connection
export async function testSupabaseConnection(
  urlInput?: string,
  keyInput?: string
): Promise<{ success: boolean; message: string }> {
  try {
    const config = getSupabaseConfig();
    const targetUrl = (urlInput || config.url || '').trim();
    const targetKey = (keyInput || config.anonKey || '').trim();

    if (!targetUrl || !targetKey) {
      return { success: false, message: 'Please provide both Supabase Project URL and Anon Public Key.' };
    }

    if (!targetUrl.startsWith('https://')) {
      return { success: false, message: 'Project URL must start with https:// (e.g. https://xyz.supabase.co)' };
    }

    const testClient = createClient(targetUrl, targetKey, {
      auth: { persistSession: false },
    });

    // Attempt a light ping by querying products
    const { error } = await testClient.from('products').select('count', { count: 'exact', head: true });
    
    if (error) {
      // If table doesn't exist yet, connection is still valid (Postgres returned 404 or relation does not exist)
      if (
        error.code === '42P01' ||
        error.message?.includes('does not exist') ||
        error.message?.includes('relation "public.products" does not exist')
      ) {
        return {
          success: true,
          message: 'Connected to Supabase successfully! (Tables not created yet — please run the SQL Schema script below in your Supabase SQL Editor).',
        };
      }
      return { success: false, message: `Supabase Error (${error.code || 'API'}): ${error.message}` };
    }

    return { success: true, message: 'Connected to Supabase successfully and verified database tables!' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Failed to connect to Supabase.' };
  }
}

// SQL Schema for the user to execute in Supabase SQL editor
export const SUPABASE_SQL_SCHEMA = `-- ========================================================
-- SRI SENTHUR VELAN ELECTRICALS & PIPES
-- SUPABASE POSTGRESQL DATABASE SCHEMA
-- Run this in your Supabase Dashboard -> SQL Editor -> Run
-- ========================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. PRODUCTS TABLE
CREATE TABLE IF NOT EXISTS public.products (
  product_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  sku_code TEXT,
  hsn_code TEXT,
  selling_price NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  purchase_price NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  stock_qty NUMERIC(12,3) NOT NULL DEFAULT 0.000,
  minimum_stock NUMERIC(12,3) NOT NULL DEFAULT 10.000,
  unit TEXT NOT NULL DEFAULT 'pcs',
  supplier_id TEXT,
  supplier_name TEXT,
  active_status BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. INVOICES TABLE
CREATE TABLE IF NOT EXISTS public.invoices (
  invoice_id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL,
  date_time TEXT NOT NULL,
  customer_name TEXT,
  customer_phone TEXT,
  customer_id TEXT,
  customer_address TEXT,
  customer_gstin TEXT,
  customer_category TEXT DEFAULT 'walk-in',
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  discount_percent NUMERIC(5,2) DEFAULT 0.00,
  discount_type TEXT DEFAULT 'amount',
  gst_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  cgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  sgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  grand_total NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  gst_applied BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'completed',
  credit_paid BOOLEAN DEFAULT false,
  credit_paid_date TEXT,
  payment_due_date TEXT,
  created_by TEXT DEFAULT 'admin',
  printer_type TEXT DEFAULT 'ink',
  template_type TEXT DEFAULT 'a4',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3. CUSTOMERS TABLE
CREATE TABLE IF NOT EXISTS public.customers (
  customer_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  site_address TEXT,
  gstin TEXT,
  customer_type TEXT NOT NULL DEFAULT 'walk-in',
  credit_balance NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  total_spent NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  last_purchase_date TEXT,
  expected_payment_date TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 4. SUPPLIERS TABLE
CREATE TABLE IF NOT EXISTS public.suppliers (
  supplier_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  address TEXT,
  gstin TEXT,
  balance NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  active_status BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 5. STOCK TRANSACTIONS TABLE
CREATE TABLE IF NOT EXISTS public.stock_transactions (
  transaction_id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  type TEXT NOT NULL,
  quantity NUMERIC(12,3) NOT NULL,
  previous_stock NUMERIC(12,3) NOT NULL,
  new_stock NUMERIC(12,3) NOT NULL,
  reason TEXT,
  supplier_id TEXT,
  supplier_name TEXT,
  reference_id TEXT,
  notes TEXT,
  date_time TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 6. SUPPLIER TRANSACTIONS TABLE
CREATE TABLE IF NOT EXISTS public.supplier_transactions (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL,
  date TEXT NOT NULL,
  type TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  payment_mode TEXT,
  reference_no TEXT,
  notes TEXT,
  balance_after NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 7. SHOP SETTINGS TABLE (Single row configuration)
CREATE TABLE IF NOT EXISTS public.shop_settings (
  id TEXT PRIMARY KEY DEFAULT 'current',
  settings JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Enable Row Level Security (RLS) & open public access for Anon Key
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_settings ENABLE ROW LEVEL SECURITY;

-- Allow anon read/write policies for POS application
DROP POLICY IF EXISTS "Public access for products" ON public.products;
CREATE POLICY "Public access for products" ON public.products FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for invoices" ON public.invoices;
CREATE POLICY "Public access for invoices" ON public.invoices FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for customers" ON public.customers;
CREATE POLICY "Public access for customers" ON public.customers FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for suppliers" ON public.suppliers;
CREATE POLICY "Public access for suppliers" ON public.suppliers FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for stock_transactions" ON public.stock_transactions;
CREATE POLICY "Public access for stock_transactions" ON public.stock_transactions FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for supplier_transactions" ON public.supplier_transactions;
CREATE POLICY "Public access for supplier_transactions" ON public.supplier_transactions FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Public access for shop_settings" ON public.shop_settings;
CREATE POLICY "Public access for shop_settings" ON public.shop_settings FOR ALL USING (true) WITH CHECK (true);
`;

// Helper: Push all local store data into Supabase (each table synced independently)
export async function pushAllLocalDataToSupabase(data: {
  products: Product[];
  invoices: Invoice[];
  customers: Customer[];
  suppliers: Supplier[];
  stockTransactions: StockTransaction[];
  supplierTransactions?: SupplierTransaction[];
  settings?: ShopSettings;
}): Promise<{ success: boolean; count: number; errors: Record<string, string>; error?: string }> {
  const config = getSupabaseConfig();
  if (!config.isConfigured) {
    const msg = 'Supabase is not configured.';
    setSyncStatus({ state: 'not_configured', message: msg });
    return { success: false, count: 0, errors: { config: msg }, error: msg };
  }

  const client = getSupabaseClient();
  if (!client) {
    const msg = 'Failed to initialize Supabase client.';
    setSyncStatus({ state: 'error', message: msg });
    return { success: false, count: 0, errors: { client: msg }, error: msg };
  }

  setSyncStatus({ state: 'syncing', message: undefined });

  let syncedCount = 0;
  const errors: Record<string, string> = {};
  const upsertInBatches = async (table: string, rows: any[], onConflict: string) => {
    const batchSize = 100;
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);
      const { error } = await client.from(table).upsert(batch, { onConflict });
      if (error) return error;
    }
    return null;
  };

  // 1. Products
  if (data.products.length > 0) {
    try {
      const formattedProducts = data.products.map((p) => ({
        product_id: p.productId,
        name: p.name,
        category: p.category,
        sku_code: p.skuCode || null,
        hsn_code: p.hsnCode || null,
        selling_price: p.sellingPrice,
        purchase_price: p.purchasePrice,
        gst_rate: p.gstRate,
        stock_qty: p.stockQty,
        minimum_stock: p.minimumStock,
        unit: p.unit,
        supplier_id: p.supplierId || null,
        supplier_name: p.supplierName || null,
        active_status: p.activeStatus !== false,
      }));

      const prodErr = await upsertInBatches('products', formattedProducts, 'product_id');
      if (prodErr) {
        errors.products = prodErr.message;
      } else {
        syncedCount += formattedProducts.length;
      }
    } catch (err: any) {
      errors.products = err?.message || 'Products sync failed';
    }
  }

  // 2. Customers
  if (data.customers.length > 0) {
    try {
      const formattedCustomers = data.customers.map((c) => ({
        customer_id: c.customerId,
        name: c.name,
        phone: c.phone,
        email: c.email || null,
        address: c.address || null,
        site_address: c.siteAddress || null,
        gstin: c.gstin || null,
        customer_type: c.customerType || 'walk-in',
        credit_balance: c.creditBalance || 0,
        total_spent: c.totalSpent || 0,
        last_purchase_date: c.lastPurchaseDate || null,
        expected_payment_date: c.expectedPaymentDate || null,
      }));

      const custErr = await upsertInBatches('customers', formattedCustomers, 'customer_id');
      if (custErr) {
        errors.customers = custErr.message;
      } else {
        syncedCount += formattedCustomers.length;
      }
    } catch (err: any) {
      errors.customers = err?.message || 'Customers sync failed';
    }
  }

  // 3. Suppliers
  if (data.suppliers.length > 0) {
    try {
      const formattedSuppliers = data.suppliers.map((s) => ({
        supplier_id: s.supplierId,
        name: s.name,
        company_name: s.companyName,
        phone: s.phone,
        email: s.email || null,
        address: s.address || null,
        gstin: s.gstin || null,
        balance: s.balance || 0,
        active_status: s.activeStatus !== false,
        notes: s.notes || null,
      }));

      const supErr = await upsertInBatches('suppliers', formattedSuppliers, 'supplier_id');
      if (supErr) {
        errors.suppliers = supErr.message;
      } else {
        syncedCount += formattedSuppliers.length;
      }
    } catch (err: any) {
      errors.suppliers = err?.message || 'Suppliers sync failed';
    }
  }

  // 4. Invoices
  if (data.invoices.length > 0) {
    try {
      const formattedInvoices = data.invoices.map((inv) => ({
        invoice_id: inv.invoiceId,
        invoice_number: inv.invoiceNumber,
        date_time: inv.dateTime,
        customer_name: inv.customerName || null,
        customer_phone: inv.customerPhone || null,
        customer_id: inv.customerId || null,
        customer_address: inv.customerAddress || null,
        customer_gstin: inv.customerGstin || null,
        customer_category: inv.customerCategory || 'walk-in',
        subtotal: inv.subtotal,
        discount_amount: inv.discountAmount || 0,
        discount_percent: inv.discountPercent || 0,
        discount_type: inv.discountType || 'amount',
        gst_amount: inv.gstAmount,
        cgst_amount: inv.cgstAmount || 0,
        sgst_amount: inv.sgstAmount || 0,
        grand_total: inv.grandTotal,
        payment_method: inv.paymentMethod,
        items: inv.items,
        gst_applied: inv.gstApplied,
        status: inv.status,
        credit_paid: inv.creditPaid || false,
        credit_paid_date: inv.creditPaidDate || null,
        payment_due_date: inv.paymentDueDate || null,
        created_by: inv.createdBy || 'admin',
        printer_type: inv.printerType || 'ink',
        template_type: inv.templateType || 'a4',
        notes: inv.notes || null,
      }));

      const invErr = await upsertInBatches('invoices', formattedInvoices, 'invoice_id');
      if (invErr) {
        errors.invoices = invErr.message;
      } else {
        syncedCount += formattedInvoices.length;
      }
    } catch (err: any) {
      errors.invoices = err?.message || 'Invoices sync failed';
    }
  }

  // 5. Stock Transactions
  if (data.stockTransactions.length > 0) {
    try {
      const formattedStock = data.stockTransactions.map((st) => ({
        transaction_id: st.transactionId,
        product_id: st.productId,
        product_name: st.productName,
        type: st.type,
        quantity: st.quantity,
        previous_stock: st.previousStock,
        new_stock: st.newStock,
        reason: st.reason || null,
        supplier_id: st.supplierId || null,
        supplier_name: st.supplierName || null,
        reference_id: st.referenceId || null,
        notes: st.notes || null,
        date_time: st.dateTime,
      }));

      const stockErr = await upsertInBatches('stock_transactions', formattedStock, 'transaction_id');
      if (stockErr) {
        errors.stock_transactions = stockErr.message;
      } else {
        syncedCount += formattedStock.length;
      }
    } catch (err: any) {
      errors.stock_transactions = err?.message || 'Stock transactions sync failed';
    }
  }

  // 6. Supplier Transactions
  if (data.supplierTransactions && data.supplierTransactions.length > 0) {
    try {
      const formattedSupplierTxs = data.supplierTransactions.map((stx) => ({
        id: stx.id,
        supplier_id: stx.supplierId,
        date: stx.date,
        type: stx.type,
        amount: stx.amount,
        payment_mode: stx.paymentMode || null,
        reference_no: stx.referenceNo || null,
        notes: stx.notes || null,
        balance_after: stx.balanceAfter,
      }));

      const supTxErr = await upsertInBatches('supplier_transactions', formattedSupplierTxs, 'id');
      if (supTxErr) {
        errors.supplier_transactions = supTxErr.message;
      } else {
        syncedCount += formattedSupplierTxs.length;
      }
    } catch (err: any) {
      errors.supplier_transactions = err?.message || 'Supplier transactions sync failed';
    }
  }

  // 7. Shop Settings (only push when provided)
  if (data.settings) {
    try {
      const { error: setErr } = await client.from('shop_settings').upsert(
        {
          id: 'current',
          settings: data.settings,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (setErr) {
        errors.shop_settings = setErr.message;
      }
    } catch (err: any) {
      errors.shop_settings = err?.message || 'Shop settings sync failed';
    }
  }

  const errorEntries = Object.entries(errors);
  const success = errorEntries.length === 0;
  const combinedError = success
    ? undefined
    : errorEntries.map(([table, msg]) => `${table}: ${msg}`).join('; ');

  if (success) {
    const nowStr = formatNowTime();
    saveSupabaseConfig({
      url: config.url,
      anonKey: config.anonKey,
      lastSynced: nowStr,
    });
    setSyncStatus({ state: 'ok', lastSynced: nowStr, message: undefined });
  } else {
    setSyncStatus({ state: 'error', message: combinedError });
  }

  return { success, count: syncedCount, errors, error: combinedError };
}

// Helper: Pull data from Supabase into memory
export async function pullDataFromSupabase(): Promise<{
  success: boolean;
  data?: {
    products: Product[];
    invoices: Invoice[];
    customers: Customer[];
    suppliers: Supplier[];
    stockTransactions: StockTransaction[];
    supplierTransactions: SupplierTransaction[];
    settings?: ShopSettings;
  };
  error?: string;
}> {
  const config = getSupabaseConfig();
  if (!config.isConfigured) {
    const msg = 'Supabase is not configured.';
    setSyncStatus({ state: 'not_configured', message: msg });
    return { success: false, error: msg };
  }

  const client = getSupabaseClient();
  if (!client) {
    const msg = 'Failed to initialize Supabase client.';
    setSyncStatus({ state: 'error', message: msg });
    return { success: false, error: msg };
  }

  setSyncStatus({ state: 'syncing', message: undefined });

  try {
    const PAGE_SIZE = 1000;

    const fetchTable = async (
      table: string,
      orderCol = 'created_at',
      ascending = true,
      limit?: number
    ): Promise<{ data: any[]; error: any }> => {
      try {
        const allRows: any[] = [];
        let from = 0;

        while (true) {
          const remaining = limit !== undefined ? limit - allRows.length : PAGE_SIZE;
          if (remaining <= 0) break;

          const currentBatchSize = Math.min(PAGE_SIZE, remaining);
          const to = from + currentBatchSize - 1;

          const res = await client
            .from(table)
            .select('*')
            .order(orderCol, { ascending })
            .range(from, to);

          if (res.error) {
            return { data: allRows, error: res.error };
          }

          const batch = res.data || [];
          allRows.push(...batch);

          if (batch.length < currentBatchSize) {
            break;
          }

          from += currentBatchSize;
        }

        return { data: allRows, error: null };
      } catch (err) {
        return { data: [], error: err };
      }
    };

    const [prodRes, invRes, custRes, supRes, stockRes, supTxRes, setRes] = await Promise.all([
      fetchTable('products', 'created_at', true),
      fetchTable('invoices', 'created_at', false),
      fetchTable('customers', 'created_at', true),
      fetchTable('suppliers', 'created_at', true),
      fetchTable('stock_transactions', 'created_at', false, 200),
      fetchTable('supplier_transactions', 'created_at', false),
      (async () => {
        try {
          return await client.from('shop_settings').select('*').eq('id', 'current').maybeSingle();
        } catch {
          return { data: null, error: null };
        }
      })(),
    ]);

    const tableErrors: string[] = [];
    if (prodRes.error) tableErrors.push(`products: ${prodRes.error.message || String(prodRes.error)}`);
    if (invRes.error) tableErrors.push(`invoices: ${invRes.error.message || String(invRes.error)}`);
    if (custRes.error) tableErrors.push(`customers: ${custRes.error.message || String(custRes.error)}`);
    if (supRes.error) tableErrors.push(`suppliers: ${supRes.error.message || String(supRes.error)}`);
    if (stockRes.error) tableErrors.push(`stock_transactions: ${stockRes.error.message || String(stockRes.error)}`);
    if (supTxRes.error) tableErrors.push(`supplier_transactions: ${supTxRes.error.message || String(supTxRes.error)}`);
    if (setRes.error) tableErrors.push(`shop_settings: ${setRes.error.message || String(setRes.error)}`);

    if (tableErrors.length > 0) {
      const errorMsg = tableErrors.join('; ');
      setSyncStatus({ state: 'error', message: errorMsg });
      return { success: false, error: errorMsg };
    }

    const products: Product[] = (prodRes.data || []).map((p: any) => ({
      productId: p.product_id,
      name: p.name,
      category: p.category,
      skuCode: p.sku_code || undefined,
      hsnCode: p.hsn_code || undefined,
      sellingPrice: Number(p.selling_price) || 0,
      purchasePrice: Number(p.purchase_price) || 0,
      gstRate: Number(p.gst_rate) || 0,
      stockQty: Number(p.stock_qty) || 0,
      minimumStock: Number(p.minimum_stock) || 10,
      unit: p.unit || 'pcs',
      supplierId: p.supplier_id || undefined,
      supplierName: p.supplier_name || undefined,
      activeStatus: p.active_status !== false,
    }));

    const invoices: Invoice[] = (invRes.data || []).map((inv: any) => ({
      invoiceId: inv.invoice_id,
      invoiceNumber: inv.invoice_number,
      dateTime: inv.date_time,
      customerName: inv.customer_name || undefined,
      customerPhone: inv.customer_phone || undefined,
      customerId: inv.customer_id || undefined,
      customerAddress: inv.customer_address || undefined,
      customerGstin: inv.customer_gstin || undefined,
      customerCategory: inv.customer_category || 'walk-in',
      subtotal: Number(inv.subtotal) || 0,
      discountAmount: Number(inv.discount_amount) || 0,
      discountPercent: Number(inv.discount_percent) || 0,
      discountType: inv.discount_type || 'amount',
      gstAmount: Number(inv.gst_amount) || 0,
      cgstAmount: Number(inv.cgst_amount) || 0,
      sgstAmount: Number(inv.sgst_amount) || 0,
      grandTotal: Number(inv.grand_total) || 0,
      paymentMethod: inv.payment_method,
      items: inv.items || [],
      gstApplied: Boolean(inv.gst_applied),
      status: inv.status || 'completed',
      creditPaid: Boolean(inv.credit_paid),
      creditPaidDate: inv.credit_paid_date || undefined,
      paymentDueDate: inv.payment_due_date || undefined,
      createdBy: inv.created_by || 'admin',
      printerType: inv.printer_type || 'ink',
      templateType: inv.template_type || 'a4',
      notes: inv.notes || undefined,
    }));

    const customers: Customer[] = (custRes.data || []).map((c: any) => ({
      customerId: c.customer_id,
      name: c.name,
      phone: c.phone,
      email: c.email || undefined,
      address: c.address || undefined,
      siteAddress: c.site_address || undefined,
      gstin: c.gstin || undefined,
      customerType: c.customer_type || 'walk-in',
      creditBalance: Number(c.credit_balance) || 0,
      totalSpent: Number(c.total_spent) || 0,
      lastPurchaseDate: c.last_purchase_date || undefined,
      expectedPaymentDate: c.expected_payment_date || undefined,
    }));

    const suppliers: Supplier[] = (supRes.data || []).map((s: any) => ({
      supplierId: s.supplier_id,
      name: s.name || s.company_name,
      companyName: s.company_name,
      phone: s.phone,
      email: s.email || undefined,
      address: s.address || undefined,
      gstin: s.gstin || undefined,
      balance: Number(s.balance) || 0,
      activeStatus: s.active_status !== false,
      notes: s.notes || undefined,
    }));

    const stockTransactions: StockTransaction[] = (stockRes.data || []).map((st: any) => ({
      transactionId: st.transaction_id,
      productId: st.product_id,
      productName: st.product_name,
      type: st.type,
      quantity: Number(st.quantity) || 0,
      previousStock: Number(st.previous_stock) || 0,
      newStock: Number(st.new_stock) || 0,
      reason: st.reason || undefined,
      supplierId: st.supplier_id || undefined,
      supplierName: st.supplier_name || undefined,
      referenceId: st.reference_id || undefined,
      notes: st.notes || undefined,
      dateTime: st.date_time,
    }));

    const supplierTransactions: SupplierTransaction[] = (supTxRes.data || []).map((stx: any) => ({
      id: stx.id,
      supplierId: stx.supplier_id,
      date: stx.date,
      type: stx.type,
      amount: Number(stx.amount) || 0,
      paymentMode: stx.payment_mode || undefined,
      referenceNo: stx.reference_no || undefined,
      notes: stx.notes || undefined,
      balanceAfter: Number(stx.balance_after) || 0,
    }));

    let settings: ShopSettings | undefined = undefined;
    if (setRes.data && (setRes.data as any).settings) {
      settings = (setRes.data as any).settings;
    }

    const nowStr = formatNowTime();
    saveSupabaseConfig({
      url: config.url,
      anonKey: config.anonKey,
      lastSynced: nowStr,
    });
    setSyncStatus({ state: 'ok', lastSynced: nowStr, message: undefined });

    return {
      success: true,
      data: {
        products,
        invoices,
        customers,
        suppliers,
        stockTransactions,
        supplierTransactions,
        settings,
      },
    };
  } catch (err: any) {
    const errorMsg = err?.message || 'Failed to pull Supabase data';
    setSyncStatus({ state: 'error', message: errorMsg });
    return { success: false, error: errorMsg };
  }
}

async function runSyncOperation(
  op: (client: SupabaseClient) => Promise<{ error: { message: string } | null }>,
  fallbackErrMsg: string
): Promise<{ success: boolean; error?: string }> {
  const config = getSupabaseConfig();
  if (!config.isConfigured) {
    const msg = 'Supabase database is not configured.';
    setSyncStatus({ state: 'not_configured', message: msg });
    return { success: false, error: msg };
  }
  const client = getSupabaseClient();
  if (!client) {
    const msg = 'Failed to initialize Supabase client.';
    setSyncStatus({ state: 'error', message: msg });
    return { success: false, error: msg };
  }

  setSyncStatus({ state: 'syncing', message: undefined });

  try {
    const { error } = await op(client);
    if (error) {
      console.error('Supabase sync database error:', error.message);
      setSyncStatus({ state: 'error', message: error.message });
      return { success: false, error: error.message };
    }
    const nowStr = formatNowTime();
    setSyncStatus({ state: 'ok', lastSynced: nowStr, message: undefined });
    return { success: true };
  } catch (err: any) {
    const msg = err?.message || fallbackErrMsg;
    console.warn('Real-time Supabase sync exception:', err);
    setSyncStatus({ state: 'error', message: msg });
    return { success: false, error: msg };
  }
}

// Real-time Single Record Sync helpers (background, silent fallback)
export async function syncSingleInvoiceToSupabase(inv: Invoice): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) =>
      client.from('invoices').upsert(
        {
          invoice_id: inv.invoiceId,
          invoice_number: inv.invoiceNumber,
          date_time: inv.dateTime,
          customer_name: inv.customerName || null,
          customer_phone: inv.customerPhone || null,
          customer_id: inv.customerId || null,
          customer_address: inv.customerAddress || null,
          customer_gstin: inv.customerGstin || null,
          customer_category: inv.customerCategory || 'walk-in',
          subtotal: inv.subtotal,
          discount_amount: inv.discountAmount || 0,
          discount_percent: inv.discountPercent || 0,
          discount_type: inv.discountType || 'amount',
          gst_amount: inv.gstAmount,
          cgst_amount: inv.cgstAmount || 0,
          sgst_amount: inv.sgstAmount || 0,
          grand_total: inv.grandTotal,
          payment_method: inv.paymentMethod,
          items: inv.items,
          gst_applied: inv.gstApplied,
          status: inv.status,
          credit_paid: inv.creditPaid || false,
          credit_paid_date: inv.creditPaidDate || null,
          payment_due_date: inv.paymentDueDate || null,
          created_by: inv.createdBy || 'admin',
          printer_type: inv.printerType || 'ink',
          template_type: inv.templateType || 'a4',
          notes: inv.notes || null,
        },
        { onConflict: 'invoice_id' }
      ),
    'Database connection error'
  );
}

export async function syncSingleProductToSupabase(p: Product): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) =>
      client.from('products').upsert(
        {
          product_id: p.productId,
          name: p.name,
          category: p.category,
          sku_code: p.skuCode || null,
          hsn_code: p.hsnCode || null,
          selling_price: p.sellingPrice,
          purchase_price: p.purchasePrice,
          gst_rate: p.gstRate,
          stock_qty: p.stockQty,
          minimum_stock: p.minimumStock,
          unit: p.unit,
          supplier_id: p.supplierId || null,
          supplier_name: p.supplierName || null,
          active_status: p.activeStatus !== false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'product_id' }
      ),
    'Database connection error'
  );
}

export async function syncBulkProductsToSupabase(
  products: Product[]
): Promise<{ success: boolean; error?: string }> {
  if (!products || products.length === 0) return { success: true };
  return runSyncOperation(async (client) => {
    const formatted = products.map((p) => ({
      product_id: p.productId,
      name: p.name,
      category: p.category,
      sku_code: p.skuCode || null,
      hsn_code: p.hsnCode || null,
      selling_price: p.sellingPrice,
      purchase_price: p.purchasePrice,
      gst_rate: p.gstRate,
      stock_qty: p.stockQty,
      minimum_stock: p.minimumStock,
      unit: p.unit,
      supplier_id: p.supplierId || null,
      supplier_name: p.supplierName || null,
      active_status: p.activeStatus !== false,
      updated_at: new Date().toISOString(),
    }));

    const batchSize = 100;
    for (let i = 0; i < formatted.length; i += batchSize) {
      const batch = formatted.slice(i, i + batchSize);
      const { error } = await client
        .from('products')
        .upsert(batch, { onConflict: 'product_id' });
      if (error) return { error };
    }
    return { error: null };
  }, 'Database connection error');
}

export async function syncBulkStockTransactionsToSupabase(
  txs: StockTransaction[]
): Promise<{ success: boolean; error?: string }> {
  if (!txs || txs.length === 0) return { success: true };
  return runSyncOperation(async (client) => {
    const formatted = txs.map((st) => ({
      transaction_id: st.transactionId,
      product_id: st.productId,
      product_name: st.productName,
      type: st.type,
      quantity: st.quantity,
      previous_stock: st.previousStock,
      new_stock: st.newStock,
      reason: st.reason || null,
      supplier_id: st.supplierId || null,
      supplier_name: st.supplierName || null,
      reference_id: st.referenceId || null,
      notes: st.notes || null,
      date_time: st.dateTime,
    }));

    const batchSize = 100;
    for (let i = 0; i < formatted.length; i += batchSize) {
      const batch = formatted.slice(i, i + batchSize);
      const { error } = await client
        .from('stock_transactions')
        .upsert(batch, { onConflict: 'transaction_id' });
      if (error) return { error };
    }
    return { error: null };
  }, 'Database connection error');
}

export async function deleteSingleProductFromSupabase(productId: string): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) => client.from('products').delete().eq('product_id', productId),
    'Database connection error'
  );
}

export async function deleteSingleInvoiceFromSupabase(invoiceId: string): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) => client.from('invoices').delete().eq('invoice_id', invoiceId),
    'Database connection error'
  );
}

export async function syncSingleCustomerToSupabase(c: Customer): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) =>
      client.from('customers').upsert(
        {
          customer_id: c.customerId,
          name: c.name,
          phone: c.phone,
          email: c.email || null,
          address: c.address || null,
          site_address: c.siteAddress || null,
          gstin: c.gstin || null,
          customer_type: c.customerType || 'walk-in',
          credit_balance: c.creditBalance || 0,
          total_spent: c.totalSpent || 0,
          last_purchase_date: c.lastPurchaseDate || null,
          expected_payment_date: c.expectedPaymentDate || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'customer_id' }
      ),
    'Database connection error'
  );
}

export async function syncSingleSupplierToSupabase(s: Supplier): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) =>
      client.from('suppliers').upsert(
        {
          supplier_id: s.supplierId,
          name: s.name,
          company_name: s.companyName,
          phone: s.phone,
          email: s.email || null,
          address: s.address || null,
          gstin: s.gstin || null,
          balance: s.balance || 0,
          active_status: s.activeStatus !== false,
          notes: s.notes || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'supplier_id' }
      ),
    'Database connection error'
  );
}

export async function syncSingleSupplierTransactionToSupabase(
  tx: SupplierTransaction
): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) =>
      client.from('supplier_transactions').upsert(
        {
          id: tx.id,
          supplier_id: tx.supplierId,
          date: tx.date,
          type: tx.type,
          amount: tx.amount,
          payment_mode: tx.paymentMode || null,
          reference_no: tx.referenceNo || null,
          notes: tx.notes || null,
          balance_after: tx.balanceAfter,
        },
        { onConflict: 'id' }
      ),
    'Database connection error'
  );
}

export async function deleteSingleCustomerFromSupabase(customerId: string): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) => client.from('customers').delete().eq('customer_id', customerId),
    'Database connection error'
  );
}

export async function deleteSingleSupplierFromSupabase(supplierId: string): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) => client.from('suppliers').delete().eq('supplier_id', supplierId),
    'Database connection error'
  );
}

export async function syncShopSettingsToSupabase(settings: ShopSettings): Promise<{ success: boolean; error?: string }> {
  return runSyncOperation(
    async (client) =>
      client.from('shop_settings').upsert(
        {
          id: 'current',
          settings,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      ),
    'Database connection error'
  );
}

