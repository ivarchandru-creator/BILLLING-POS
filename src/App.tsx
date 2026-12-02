import React, { useState, useEffect } from 'react';
import {
  ActiveTab,
  Product,
  Invoice,
  Supplier,
  SupplierTransaction,
  Customer,
  ShopSettings,
  StockTransaction,
  AuthSession,
} from './types';
import {
  loadProducts,
  saveProducts,
  loadInvoices,
  saveInvoices,
  loadSuppliers,
  saveSuppliers,
  loadSupplierTransactions,
  saveSupplierTransactions,
  loadCustomers,
  saveCustomers,
  loadShopSettings,
  saveShopSettings,
  loadStockTransactions,
  saveStockTransactions,
  resetToDemoData,
  loadDraftBilling,
  loadCategories,
  saveCategories,
  DEFAULT_PRODUCT_CATEGORIES,
} from './utils/storage';
import {
  syncSingleInvoiceToSupabase,
  syncSingleProductToSupabase,
  syncBulkProductsToSupabase,
  syncBulkStockTransactionsToSupabase,
  deleteSingleProductFromSupabase,
  deleteSingleInvoiceFromSupabase,
  syncSingleCustomerToSupabase,
  syncSingleSupplierToSupabase,
  syncSingleSupplierTransactionToSupabase,
  pullDataFromSupabase,
  pushAllLocalDataToSupabase,
  deleteSingleCustomerFromSupabase,
  deleteSingleSupplierFromSupabase,
  syncShopSettingsToSupabase,
  getSupabaseConfig,
} from './utils/supabaseClient';
import { setSyncStatus } from './utils/syncStatus';
import { getCurrentDateTimeFormatted, generateInvoiceNumber } from './utils/formatters';
import { getActiveAuthSession, clearAuthSession } from './utils/auth';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { Dashboard } from './components/Dashboard';
import { BillingScreen } from './components/BillingScreen';
import { InvoicesHistory } from './components/InvoicesHistory';
import { StockInventory } from './components/StockInventory';
import { CustomersView } from './components/CustomersView';
import { SuppliersView } from './components/SuppliersView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';
import { BillPrintModal } from './components/BillPrintModal';
import { AdminLoginScreen } from './components/AdminLoginScreen';

export default function App() {
  // Authentication State
  const [authSession, setAuthSession] = useState<AuthSession | null>(() => getActiveAuthSession());

  // Navigation - default to Dashboard matching store overview
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'low'>('all');
  const [customerCreditFilter, setCustomerCreditFilter] = useState<boolean>(false);

  // Application Data States
  const [products, setProducts] = useState<Product[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierTransactions, setSupplierTransactions] = useState<SupplierTransaction[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [settings, setSettings] = useState<ShopSettings>(loadShopSettings());
  const [stockTransactions, setStockTransactions] = useState<StockTransaction[]>([]);
  const [categories, setCategories] = useState<string[]>(() => loadCategories());
  const [draftCartCount, setDraftCartCount] = useState<number>(() => loadDraftBilling()?.cartItems?.length || 0);

  // Print Modal State
  const [printModalInvoice, setPrintModalInvoice] = useState<Invoice | null>(null);
  const [printModalConfirmCallback, setPrintModalConfirmCallback] = useState<(() => void) | null>(null);

  // Sync error banner state
  const [syncError, setSyncError] = useState<string | null>(null);

  const reportSyncResult = (res?: { success: boolean; error?: string }) => {
    if (!res) return;
    if (!res.success) {
      if (getSupabaseConfig().isConfigured && res.error) {
        setSyncError(res.error);
      }
    } else {
      setSyncError(null);
    }
  };

  // Merge local and remote arrays by record ID (keep local-only records, prefer remote copy for matching IDs)
  const mergeById = <T,>(
    localItems: T[],
    remoteItems: T[],
    getId: (item: T) => string
  ): T[] => {
    const mergedMap = new Map<string, T>();
    for (const item of localItems) {
      const id = getId(item);
      if (id) mergedMap.set(id, item);
    }
    for (const item of remoteItems) {
      const id = getId(item);
      if (id) mergedMap.set(id, item);
    }
    return Array.from(mergedMap.values());
  };

  // Run push then pull sync cycle and surface any errors
  const runSyncCycle = async (localSnapshot?: {
    products: Product[];
    invoices: Invoice[];
    customers: Customer[];
    suppliers: Supplier[];
    stockTransactions: StockTransaction[];
    supplierTransactions: SupplierTransaction[];
    settings?: ShopSettings;
  }) => {
    const config = getSupabaseConfig();
    if (!config.isConfigured) {
      setSyncStatus({ state: 'not_configured', message: 'Supabase is not configured.' });
      setSyncError(null);
      return;
    }

    const hasSavedLocalSettings = Boolean(localStorage.getItem('elec_shop_settings_v3'));
    const payload = localSnapshot || {
      products: loadProducts(),
      invoices: loadInvoices(),
      customers: loadCustomers(),
      suppliers: loadSuppliers(),
      stockTransactions: loadStockTransactions(),
      supplierTransactions: loadSupplierTransactions(),
      settings: hasSavedLocalSettings ? loadShopSettings() : undefined,
    };

    let pushError: string | undefined;
    try {
      const pushRes = await pushAllLocalDataToSupabase(payload);
      if (!pushRes.success) {
        pushError = pushRes.error || 'Failed to push local data to Supabase.';
      }
    } catch (err: any) {
      pushError = err?.message || 'Initial push to Supabase failed.';
    }

    const pullRes = await handlePullFromSupabase();
    const pullError = !pullRes.success ? (pullRes.error || 'Failed to pull data from Supabase.') : undefined;

    if (pushError || pullError) {
      const combinedError = [pushError, pullError].filter(Boolean).join(' | ');
      setSyncStatus({ state: 'error', message: combinedError });
      setSyncError(combinedError);
    } else {
      setSyncError(null);
    }
  };

  // Initialize data on mount: push frontend data to Supabase cloud, then pull latest
  useEffect(() => {
    const initData = async () => {
      const prod = loadProducts();
      const inv = loadInvoices();
      const sup = loadSuppliers();
      const supTx = loadSupplierTransactions();
      const cust = loadCustomers();
      const hasSavedLocalSettings = Boolean(localStorage.getItem('elec_shop_settings_v3'));
      const setts = loadShopSettings();
      const stockTx = loadStockTransactions();
      const cats = loadCategories();

      setProducts(prod);
      setInvoices(inv);
      setSuppliers(sup);
      setSupplierTransactions(supTx);
      setCustomers(cust);
      setSettings(setts);
      setStockTransactions(stockTx);
      setCategories(cats);

      await runSyncCycle({
        products: prod,
        invoices: inv,
        customers: cust,
        suppliers: sup,
        stockTransactions: stockTx,
        supplierTransactions: supTx,
        settings: hasSavedLocalSettings ? setts : undefined,
      });
    };

    initData();
  }, []);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      // While on Billing screen, function keys and shortcuts are reserved for POS speed billing
      // (F1: Guide, F2: Search, F3: Cart Qty, F4: Customer Details, F6: Hold, F7: Cash, F8: UPI, F9: Card, F10: Credit, Ctrl+Enter: Print)
      if (activeTab === 'billing') {
        return;
      }

      // Quick jump to Billing / New Invoice screen from any other tab
      if (e.key === 'F2') {
        e.preventDefault();
        setActiveTab('billing');
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [activeTab]);

  // Low stock counter
  const lowStockCount = products.filter((p) => p.stockQty <= p.minimumStock).length;

  // Save new or updated invoice
  const handleSaveInvoice = async (newInvoice: Invoice) => {
    const currentInvoices = invoices.length > 0 ? invoices : loadInvoices();
    const currentProducts = products.length > 0 ? products : loadProducts();
    const currentCustomers = customers.length > 0 ? customers : loadCustomers();
    const currentStockTxs = stockTransactions.length > 0 ? stockTransactions : loadStockTransactions();

    const existingIndex = currentInvoices.findIndex((inv) => inv.invoiceId === newInvoice.invoiceId);
    const isUpdate = existingIndex >= 0;
    const oldInvoice = isUpdate ? currentInvoices[existingIndex] : null;

    // 1. Update invoices list & sync invoice to Supabase
    const updatedInvoices = isUpdate
      ? currentInvoices.map((inv, idx) => (idx === existingIndex ? newInvoice : inv))
      : [newInvoice, ...currentInvoices];
    setInvoices(updatedInvoices);
    saveInvoices(updatedInvoices);
    reportSyncResult(await syncSingleInvoiceToSupabase(newInvoice));

    // 2. Deduct stock for items sold (or adjust delta if updating existing bill)
    const updatedProducts = currentProducts.map((prod) => {
      const newSoldItem = newInvoice.items.find((item) => item.productId === prod.productId);
      const oldSoldItem = oldInvoice?.items.find((item) => item.productId === prod.productId);
      const newQty = newSoldItem ? newSoldItem.quantity : 0;
      const oldQty = oldSoldItem ? oldSoldItem.quantity : 0;
      const delta = newQty - oldQty;

      if (delta !== 0) {
        return {
          ...prod,
          stockQty: Math.max(0, prod.stockQty - delta),
        };
      }
      return prod;
    });
    setProducts(updatedProducts);
    saveProducts(updatedProducts);

    const affectedProducts = updatedProducts.filter((p) => {
      const orig = currentProducts.find((oldP) => oldP.productId === p.productId);
      return orig && orig.stockQty !== p.stockQty;
    });
    if (affectedProducts.length > 0) {
      reportSyncResult(await syncBulkProductsToSupabase(affectedProducts));
    }

    // 3. Store or update customer in Customer section (computed outside React state updater)
    if (
      newInvoice.customerName &&
      newInvoice.customerName.trim() &&
      newInvoice.customerName !== 'Walk-in Customer (General)'
    ) {
      const trimmedName = newInvoice.customerName.trim();
      const trimmedPhone = newInvoice.customerPhone?.trim() || '';

      const existingIdx = currentCustomers.findIndex(
        (c) =>
          (newInvoice.customerId && c.customerId === newInvoice.customerId) ||
          (trimmedPhone && c.phone && c.phone.replace(/\D/g, '') === trimmedPhone.replace(/\D/g, '')) ||
          c.name.toLowerCase() === trimmedName.toLowerCase()
      );

      const oldGrandTotal = oldInvoice ? oldInvoice.grandTotal : 0;
      const grandTotalDiff = newInvoice.grandTotal - oldGrandTotal;

      let updatedCustomers: Customer[];
      let targetCust: Customer;

      if (existingIdx >= 0) {
        const existingCust = currentCustomers[existingIdx];
        const oldCreditContrib =
          oldInvoice && oldInvoice.paymentMethod === 'credit' ? oldInvoice.grandTotal : 0;
        const newCreditContrib =
          newInvoice.paymentMethod === 'credit' ? newInvoice.grandTotal : 0;
        const creditDiff = newCreditContrib - oldCreditContrib;

        targetCust = {
          ...existingCust,
          name: trimmedName,
          phone: trimmedPhone || existingCust.phone,
          address: newInvoice.customerAddress || existingCust.address,
          siteAddress: newInvoice.customerAddress || existingCust.siteAddress,
          gstin: newInvoice.customerGstin || existingCust.gstin,
          customerType: (newInvoice.customerCategory as any) || existingCust.customerType || 'walk-in',
          totalSpent: Math.max(0, Math.round(((existingCust.totalSpent || 0) + grandTotalDiff) * 100) / 100),
          creditBalance: Math.max(0, Math.round(((existingCust.creditBalance || 0) + creditDiff) * 100) / 100),
          lastPurchaseDate: newInvoice.dateTime.split(' ')[0],
          expectedPaymentDate:
            newInvoice.paymentMethod === 'credit' && newInvoice.paymentDueDate
              ? newInvoice.paymentDueDate
              : existingCust.expectedPaymentDate,
        };
        updatedCustomers = currentCustomers.map((c, idx) => (idx === existingIdx ? targetCust : c));
      } else {
        targetCust = {
          customerId: newInvoice.customerId || `cust-${Date.now()}`,
          name: trimmedName,
          phone: trimmedPhone,
          address: newInvoice.customerAddress,
          siteAddress: newInvoice.customerAddress,
          gstin: newInvoice.customerGstin,
          customerType: (newInvoice.customerCategory as any) || 'walk-in',
          creditBalance: newInvoice.paymentMethod === 'credit' ? newInvoice.grandTotal : 0,
          totalSpent: newInvoice.grandTotal,
          lastPurchaseDate: newInvoice.dateTime.split(' ')[0],
          expectedPaymentDate:
            newInvoice.paymentMethod === 'credit' ? newInvoice.paymentDueDate : undefined,
        };
        updatedCustomers = [targetCust, ...currentCustomers];
      }

      setCustomers(updatedCustomers);
      saveCustomers(updatedCustomers);
      reportSyncResult(await syncSingleCustomerToSupabase(targetCust));
    }

    // 4. Record stock transactions
    if (!isUpdate) {
      const newTransactions: StockTransaction[] = newInvoice.items.map((item, idx) => {
        const prod = currentProducts.find((p) => p.productId === item.productId);
        const prevStock = prod ? prod.stockQty : 0;
        const nextStock = Math.max(0, prevStock - item.quantity);
        return {
          transactionId: `tx-${Date.now()}-${idx}`,
          productId: item.productId,
          productName: item.productNameSnapshot,
          type: 'sale',
          quantity: item.quantity,
          previousStock: prevStock,
          newStock: nextStock,
          dateTime: getCurrentDateTimeFormatted(),
          referenceId: newInvoice.invoiceNumber,
          notes: `Sold in bill ${newInvoice.invoiceNumber} to ${newInvoice.customerName || 'Walk-in'}`,
        };
      });
      const updatedTxs = [...newTransactions, ...currentStockTxs];
      setStockTransactions(updatedTxs);
      saveStockTransactions(updatedTxs);
      if (newTransactions.length > 0) {
        reportSyncResult(await syncBulkStockTransactionsToSupabase(newTransactions));
      }
    } else {
      const deltaTransactions: StockTransaction[] = [];
      newInvoice.items.forEach((newItem, idx) => {
        const oldItem = oldInvoice?.items.find((i) => i.productId === newItem.productId);
        const oldQty = oldItem ? oldItem.quantity : 0;
        const delta = newItem.quantity - oldQty;
        if (delta !== 0) {
          const prod = currentProducts.find((p) => p.productId === newItem.productId);
          const prevStock = prod ? prod.stockQty : 0;
          const nextStock = Math.max(0, prevStock - delta);
          deltaTransactions.push({
            transactionId: `tx-${Date.now()}-${idx}`,
            productId: newItem.productId,
            productName: newItem.productNameSnapshot,
            type: delta > 0 ? 'sale' : 'adjustment',
            quantity: Math.abs(delta),
            previousStock: prevStock,
            newStock: nextStock,
            dateTime: getCurrentDateTimeFormatted(),
            referenceId: newInvoice.invoiceNumber,
            notes: delta > 0
              ? `Added to bill ${newInvoice.invoiceNumber} (+${delta} units to ${newInvoice.customerName || 'Walk-in'})`
              : `Adjusted in bill ${newInvoice.invoiceNumber} (${delta} units returned)`,
          });
        }
      });
      oldInvoice?.items.forEach((oldItem, idx) => {
        const stillInNew = newInvoice.items.some((i) => i.productId === oldItem.productId);
        if (!stillInNew) {
          const prod = currentProducts.find((p) => p.productId === oldItem.productId);
          const prevStock = prod ? prod.stockQty : 0;
          const nextStock = prevStock + oldItem.quantity;
          deltaTransactions.push({
            transactionId: `tx-${Date.now()}-rem-${idx}`,
            productId: oldItem.productId,
            productName: oldItem.productNameSnapshot,
            type: 'adjustment',
            quantity: oldItem.quantity,
            previousStock: prevStock,
            newStock: nextStock,
            dateTime: getCurrentDateTimeFormatted(),
            referenceId: newInvoice.invoiceNumber,
            notes: `Item removed from bill ${newInvoice.invoiceNumber} (+${oldItem.quantity} restored)`,
          });
        }
      });
      if (deltaTransactions.length > 0) {
        const updatedTxs = [...deltaTransactions, ...currentStockTxs];
        setStockTransactions(updatedTxs);
        saveStockTransactions(updatedTxs);
        reportSyncResult(await syncBulkStockTransactionsToSupabase(deltaTransactions));
      }
    }
  };

  // Save new or edited product
  const handleSaveProduct = async (product: Product) => {
    const exists = products.some((p) => p.productId === product.productId);
    let updated: Product[];
    if (exists) {
      updated = products.map((p) => (p.productId === product.productId ? product : p));
    } else {
      updated = [product, ...products];
    }
    setProducts(updated);
    saveProducts(updated);

    // If product has a custom category not yet in categories list, add it
    if (
      product.category &&
      product.category.trim() &&
      !categories.some((c) => c.toLowerCase() === product.category.trim().toLowerCase())
    ) {
      const updatedCats = [...categories, product.category.trim()];
      setCategories(updatedCats);
      saveCategories(updatedCats);
    }

    reportSyncResult(await syncSingleProductToSupabase(product));
    return true;
  };

  // Delete product
  const handleDeleteProduct = async (productId: string) => {
    if (getSupabaseConfig().isConfigured) {
      const delRes = await deleteSingleProductFromSupabase(productId);
      if (!delRes.success) {
        reportSyncResult(delRes);
        alert(`Cannot delete product from database: ${delRes.error}`);
        return false;
      }
    }
    const updated = products.filter((p) => p.productId !== productId);
    setProducts(updated);
    saveProducts(updated);
    return true;
  };

  // Custom Category management
  const handleAddCategory = (newCat: string) => {
    const trimmed = newCat.trim();
    if (!trimmed) return;
    if (categories.some((c) => c.toLowerCase() === trimmed.toLowerCase())) return;
    const updated = [...categories, trimmed];
    setCategories(updated);
    saveCategories(updated);
  };

  const handleRenameCategory = async (oldName: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || oldName.toLowerCase() === trimmed.toLowerCase()) return;
    const updatedCategories = categories.map((c) => (c === oldName ? trimmed : c));
    setCategories(updatedCategories);
    saveCategories(updatedCategories);

    // Update existing products with this category
    const affected: Product[] = [];
    const updatedProducts = products.map((p) => {
      if (p.category === oldName) {
        const up = { ...p, category: trimmed };
        affected.push(up);
        return up;
      }
      return p;
    });
    setProducts(updatedProducts);
    saveProducts(updatedProducts);

    if (affected.length > 0) {
      reportSyncResult(await syncBulkProductsToSupabase(affected));
    }
  };

  const handleDeleteCategory = async (catToDelete: string, targetCategory?: string) => {
    const currentCats = categories.length > 0 ? categories : loadCategories();
    const fallback =
      targetCategory ||
      currentCats.find((c) => c.toLowerCase() !== catToDelete.toLowerCase()) ||
      'Accessories & Tools';
    const updatedCategories = currentCats.filter(
      (c) => c.toLowerCase() !== catToDelete.toLowerCase()
    );
    setCategories(updatedCategories);
    saveCategories(updatedCategories);

    // Reassign products to fallback category
    const affected: Product[] = [];
    const updatedProducts = products.map((p) => {
      if (p.category.toLowerCase() === catToDelete.toLowerCase()) {
        const up = { ...p, category: fallback };
        affected.push(up);
        return up;
      }
      return p;
    });
    setProducts(updatedProducts);
    saveProducts(updatedProducts);

    if (affected.length > 0) {
      reportSyncResult(await syncBulkProductsToSupabase(affected));
    }
  };

  // Bulk Import products from CSV
  const handleBulkImportProducts = async (
    importedProducts: Product[],
    options: { updateExisting: boolean; stockMode: 'set' | 'add' }
  ) => {
    const timestamp = Date.now();
    const newStockTransactions: StockTransaction[] = [];
    const newCats: string[] = [];
    const affectedProducts: Product[] = [];

    // Use latest products list from state or storage
    const currentProducts = products && products.length > 0 ? [...products] : loadProducts();

    importedProducts.forEach((imp, idx) => {
      let matchIndex = -1;
      if (options.updateExisting) {
        // 1. Match by product ID directly
        if (imp.productId) {
          matchIndex = currentProducts.findIndex((p) => p.productId === imp.productId);
        }
        // 2. Match by SKU Code
        if (matchIndex === -1 && imp.skuCode) {
          const skuClean = imp.skuCode.trim().toLowerCase();
          matchIndex = currentProducts.findIndex(
            (p) => p.skuCode && p.skuCode.trim().toLowerCase() === skuClean
          );
        }
        // 3. Match by Exact Name (trimmed, case-insensitive)
        if (matchIndex === -1 && imp.name) {
          const nameClean = imp.name.trim().toLowerCase();
          matchIndex = currentProducts.findIndex(
            (p) => p.name && p.name.trim().toLowerCase() === nameClean
          );
        }
        // 4. Match by Normalized Name (alphanumeric only)
        if (matchIndex === -1 && imp.name) {
          const normImp = imp.name.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (normImp.length >= 3) {
            matchIndex = currentProducts.findIndex(
              (p) => p.name && p.name.toLowerCase().replace(/[^a-z0-9]/g, '') === normImp
            );
          }
        }
      }

      if (matchIndex !== -1) {
        // Update existing item
        const existing = currentProducts[matchIndex];
        const prevStock = Number(existing.stockQty) || 0;
        const impStock = Number(imp.stockQty) || 0;
        const newStock = options.stockMode === 'add' ? prevStock + impStock : impStock;

        const updatedItem: Product = {
          ...existing,
          name: imp.name && imp.name.trim() ? imp.name.trim() : existing.name,
          category: imp.category && imp.category.trim() ? imp.category.trim() : existing.category,
          skuCode: imp.skuCode || existing.skuCode,
          sellingPrice: Number(imp.sellingPrice) > 0 ? Number(imp.sellingPrice) : existing.sellingPrice,
          purchasePrice: Number(imp.purchasePrice) > 0 ? Number(imp.purchasePrice) : existing.purchasePrice,
          gstRate: imp.gstRate !== undefined && imp.gstRate !== null ? Number(imp.gstRate) : existing.gstRate,
          stockQty: newStock,
          minimumStock: Number(imp.minimumStock) > 0 ? Number(imp.minimumStock) : existing.minimumStock,
          unit: imp.unit || existing.unit,
          supplierId: imp.supplierId || existing.supplierId,
          hsnCode: imp.hsnCode || existing.hsnCode,
        };
        currentProducts[matchIndex] = updatedItem;
        affectedProducts.push(updatedItem);

        if (newStock !== prevStock) {
          newStockTransactions.push({
            transactionId: `tx-import-${timestamp}-${idx}`,
            productId: existing.productId,
            productName: existing.name,
            type: newStock > prevStock ? 'purchase' : 'adjustment',
            quantity: Math.abs(newStock - prevStock),
            previousStock: prevStock,
            newStock: newStock,
            dateTime: getCurrentDateTimeFormatted(),
            referenceId: 'CSV-IMPORT',
            notes: `CSV Import: Stock updated from ${prevStock} to ${newStock} (${
              options.stockMode === 'add' ? 'replenishment' : 'recount'
            })`,
          });
        }
      } else {
        // Add as new product with a guaranteed unique productId
        const uniqueId = `prod-csv-${timestamp}-${idx}-${Math.random().toString(36).slice(2, 7)}`;
        const newProd: Product = {
          ...imp,
          productId: uniqueId,
          name: imp.name && imp.name.trim() ? imp.name.trim() : `Product ${idx + 1}`,
          category: imp.category && imp.category.trim() ? imp.category.trim() : 'Switches & Sockets',
          sellingPrice: Number(imp.sellingPrice) || 0,
          purchasePrice: Number(imp.purchasePrice) || 0,
          stockQty: Number(imp.stockQty) || 0,
          minimumStock: Number(imp.minimumStock) || 10,
          unit: imp.unit || 'pcs',
          activeStatus: true,
        };
        currentProducts.unshift(newProd);
        affectedProducts.push(newProd);

        if (newProd.stockQty > 0) {
          newStockTransactions.push({
            transactionId: `tx-import-${timestamp}-${idx}`,
            productId: newProd.productId,
            productName: newProd.name,
            type: 'purchase',
            quantity: newProd.stockQty,
            previousStock: 0,
            newStock: newProd.stockQty,
            dateTime: getCurrentDateTimeFormatted(),
            referenceId: 'CSV-IMPORT',
            notes: `Initial opening stock via CSV import (${newProd.stockQty} ${newProd.unit})`,
          });
        }
      }

      if (
        imp.category &&
        imp.category.trim() &&
        !categories.some((c) => c.toLowerCase() === imp.category.trim().toLowerCase()) &&
        !newCats.some((c) => c.toLowerCase() === imp.category.trim().toLowerCase())
      ) {
        newCats.push(imp.category.trim());
      }
    });

    setProducts(currentProducts);
    saveProducts(currentProducts);

    if (newStockTransactions.length > 0) {
      setStockTransactions((prevTxs) => {
        const updatedTxs = [...newStockTransactions, ...prevTxs];
        saveStockTransactions(updatedTxs);
        return updatedTxs;
      });
    }

    if (newCats.length > 0) {
      setCategories((prevCats) => {
        const updatedCats = [...prevCats, ...newCats];
        saveCategories(updatedCats);
        return updatedCats;
      });
    }

    // Sync imported products & stock transactions to Supabase
    reportSyncResult(await syncBulkProductsToSupabase(affectedProducts));
    if (newStockTransactions.length > 0) {
      reportSyncResult(await syncBulkStockTransactionsToSupabase(newStockTransactions));
    }

    return true;
  };

  // Stock In / Restock / Adjust
  const handleUpdateStock = async (
    productId: string,
    quantityChange: number,
    type: 'purchase' | 'adjustment',
    reason?: string,
    supplierId?: string,
    referenceId?: string
  ) => {
    let finalQty = 0;
    let prodName = '';
    let targetProduct: Product | undefined;

    const updatedProducts = products.map((p) => {
      if (p.productId === productId) {
        finalQty = Math.max(0, p.stockQty + quantityChange);
        prodName = p.name;
        targetProduct = {
          ...p,
          stockQty: finalQty,
        };
        return targetProduct;
      }
      return p;
    });

    if (!targetProduct) return;

    let prevQty = 0;
    const existing = products.find((p) => p.productId === productId);
    if (existing) prevQty = existing.stockQty;

    const newTx: StockTransaction = {
      transactionId: `tx-${Date.now()}`,
      productId,
      productName: prodName,
      type,
      quantity: Math.abs(quantityChange),
      previousStock: prevQty,
      newStock: finalQty,
      dateTime: getCurrentDateTimeFormatted(),
      supplierId,
      referenceId,
      notes: reason,
    };

    setProducts(updatedProducts);
    saveProducts(updatedProducts);

    const updatedTxs = [newTx, ...stockTransactions];
    setStockTransactions(updatedTxs);
    saveStockTransactions(updatedTxs);

    // Sync updated stock & transaction to Supabase
    reportSyncResult(await syncSingleProductToSupabase(targetProduct));
    reportSyncResult(await syncBulkStockTransactionsToSupabase([newTx]));
  };

  // Save new or updated supplier
  const handleSaveSupplier = async (supplier: Supplier) => {
    const exists = suppliers.some((s) => s.supplierId === supplier.supplierId);
    let updated: Supplier[];
    if (exists) {
      updated = suppliers.map((s) => (s.supplierId === supplier.supplierId ? supplier : s));
    } else {
      updated = [supplier, ...suppliers];
    }
    setSuppliers(updated);
    saveSuppliers(updated);
    reportSyncResult(await syncSingleSupplierToSupabase(supplier));
  };

  // Delete supplier
  const handleDeleteSupplier = async (supplierId: string) => {
    if (getSupabaseConfig().isConfigured) {
      const delRes = await deleteSingleSupplierFromSupabase(supplierId);
      if (!delRes.success) {
        reportSyncResult(delRes);
        alert(`Cannot delete supplier from database: ${delRes.error}`);
        return;
      }
    }
    const updated = suppliers.filter((s) => s.supplierId !== supplierId);
    setSuppliers(updated);
    saveSuppliers(updated);
  };

  // Record a transaction for a supplier (payment, purchase bill, adjustment)
  const handleSaveSupplierTransaction = async (tx: SupplierTransaction, updatedSupplier?: Supplier) => {
    const updatedTxs = [tx, ...supplierTransactions];
    setSupplierTransactions(updatedTxs);
    saveSupplierTransactions(updatedTxs);
    reportSyncResult(await syncSingleSupplierTransactionToSupabase(tx));
    if (updatedSupplier) {
      await handleSaveSupplier(updatedSupplier);
    }
  };

  // Save new or edited customer
  const handleSaveCustomer = async (customer: Customer) => {
    const exists = customers.some((c) => c.customerId === customer.customerId);
    let updated: Customer[];
    if (exists) {
      updated = customers.map((c) => (c.customerId === customer.customerId ? customer : c));
    } else {
      updated = [customer, ...customers];
    }
    setCustomers(updated);
    saveCustomers(updated);
    reportSyncResult(await syncSingleCustomerToSupabase(customer));
  };

  // Delete customer
  const handleDeleteCustomer = async (customerId: string) => {
    if (getSupabaseConfig().isConfigured) {
      const delRes = await deleteSingleCustomerFromSupabase(customerId);
      if (!delRes.success) {
        reportSyncResult(delRes);
        alert(`Cannot delete customer from database: ${delRes.error}`);
        return;
      }
    }
    const updated = customers.filter((c) => c.customerId !== customerId);
    setCustomers(updated);
    saveCustomers(updated);
  };

  // Save settings
  const handleSaveSettings = async (newSettings: ShopSettings) => {
    setSettings(newSettings);
    saveShopSettings(newSettings);
    reportSyncResult(await syncShopSettingsToSupabase(newSettings));
  };

  // Mark credit invoice as paid (clears reminder from dashboard)
  const handleMarkCreditPaid = async (invoiceId: string) => {
    const currentInvoices = invoices.length > 0 ? invoices : loadInvoices();
    const targetInv = currentInvoices.find((inv) => inv.invoiceId === invoiceId);
    if (!targetInv) return;

    const paidDate = new Date().toISOString().split('T')[0];
    let updatedTargetInv: Invoice | undefined;
    const updatedInvoices = currentInvoices.map((inv) => {
      if (inv.invoiceId === invoiceId) {
        updatedTargetInv = {
          ...inv,
          creditPaid: true,
          creditPaidDate: paidDate,
        };
        return updatedTargetInv;
      }
      return inv;
    });

    setInvoices(updatedInvoices);
    saveInvoices(updatedInvoices);
    if (updatedTargetInv) {
      reportSyncResult(await syncSingleInvoiceToSupabase(updatedTargetInv));
    }

    // Also deduct from customer's credit balance in Customers section
    if (targetInv.customerName) {
      const currentCustomers = customers.length > 0 ? customers : loadCustomers();
      const matchedCustomer = currentCustomers.find(
        (c) =>
          (targetInv.customerId && c.customerId === targetInv.customerId) ||
          c.name.toLowerCase() === targetInv.customerName?.toLowerCase()
      );
      if (matchedCustomer) {
        const newBal = Math.max(0, Math.round(((matchedCustomer.creditBalance || 0) - targetInv.grandTotal) * 100) / 100);
        const updatedCust: Customer = {
          ...matchedCustomer,
          creditBalance: newBal,
          expectedPaymentDate: newBal === 0 ? undefined : matchedCustomer.expectedPaymentDate,
        };
        const updatedCustomers = currentCustomers.map((c) =>
          c.customerId === matchedCustomer.customerId ? updatedCust : c
        );
        setCustomers(updatedCustomers);
        saveCustomers(updatedCustomers);
        reportSyncResult(await syncSingleCustomerToSupabase(updatedCust));
      }
    }
  };

  // Delete invoice / sales history & restore stock/revenue/customers
  const handleDeleteInvoice = async (invoiceId: string) => {
    const targetInv = invoices.find((inv) => inv.invoiceId === invoiceId);
    if (!targetInv) return;

    // 1. Delete from Supabase first (when configured)
    if (getSupabaseConfig().isConfigured) {
      const delRes = await deleteSingleInvoiceFromSupabase(invoiceId);
      if (!delRes.success) {
        reportSyncResult(delRes);
        alert(`Cannot be deleted from database: ${delRes.error}`);
        return;
      }
    }

    // 2. Remove from invoices
    const updatedInvoices = invoices.filter((inv) => inv.invoiceId !== invoiceId);
    setInvoices(updatedInvoices);
    saveInvoices(updatedInvoices);

    // 3. Restore stock for each item in the invoice & record stock transactions
    const nowDateTime = new Date().toISOString().replace('T', ' ').substring(0, 16);
    const newStockTransactions: StockTransaction[] = [];

    const updatedProducts = products.map((p) => {
      // Find all matching invoice items for this product
      const matchingItems = targetInv.items.filter(
        (item) =>
          (item.productId && item.productId === p.productId) ||
          ((item.productNameSnapshot || (item as any).name || '').toLowerCase() === (p.name || '').toLowerCase())
      );
      const qtyToAdd = matchingItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

      if (qtyToAdd > 0) {
        const prevStock = p.stockQty;
        const newStock = prevStock + qtyToAdd;

        newStockTransactions.push({
          transactionId: `tx-del-${Date.now()}-${p.productId}-${Math.random().toString(36).substr(2, 4)}`,
          productId: p.productId,
          productName: p.name,
          type: 'adjustment',
          quantity: qtyToAdd,
          previousStock: prevStock,
          newStock: newStock,
          referenceId: targetInv.invoiceNumber,
          dateTime: nowDateTime,
          notes: `Restored stock from deleted bill #${targetInv.invoiceNumber}`,
        });

        return {
          ...p,
          stockQty: newStock,
        };
      }
      return p;
    });

    const affectedProducts = updatedProducts.filter((p) => {
      const orig = products.find((oldP) => oldP.productId === p.productId);
      return orig && orig.stockQty !== p.stockQty;
    });

    if (affectedProducts.length > 0) {
      reportSyncResult(await syncBulkProductsToSupabase(affectedProducts));
    }

    setProducts(updatedProducts);
    saveProducts(updatedProducts);

    if (newStockTransactions.length > 0) {
      reportSyncResult(await syncBulkStockTransactionsToSupabase(newStockTransactions));
      const combinedTxs = [...newStockTransactions, ...stockTransactions];
      setStockTransactions(combinedTxs);
      saveStockTransactions(combinedTxs);
    }

    // 4. Update customer credit balance / total purchases & sync to Supabase
    if (targetInv.customerName) {
      const currentCustomers = customers.length > 0 ? customers : loadCustomers();
      const matchedCustomer = currentCustomers.find(
        (c) =>
          (targetInv.customerId && c.customerId === targetInv.customerId) ||
          c.name.toLowerCase() === targetInv.customerName?.toLowerCase()
      );
      if (matchedCustomer) {
        const isUnpaidCredit = targetInv.paymentMethod === 'credit' && !targetInv.creditPaid;
        const newBal = isUnpaidCredit
          ? Math.max(0, Math.round(((matchedCustomer.creditBalance || 0) - targetInv.grandTotal) * 100) / 100)
          : (matchedCustomer.creditBalance || 0);
        const newTotalSpent = Math.max(
          0,
          Math.round(((matchedCustomer.totalSpent || 0) - targetInv.grandTotal) * 100) / 100
        );
        const updatedCust: Customer = {
          ...matchedCustomer,
          creditBalance: newBal,
          totalSpent: newTotalSpent,
          expectedPaymentDate: newBal === 0 ? undefined : matchedCustomer.expectedPaymentDate,
        };
        const updatedCustomers = currentCustomers.map((c) =>
          c.customerId === matchedCustomer.customerId ? updatedCust : c
        );
        setCustomers(updatedCustomers);
        saveCustomers(updatedCustomers);
        reportSyncResult(await syncSingleCustomerToSupabase(updatedCust));
      }
    }
  };

  // Factory reset
  const handleResetData = () => {
    resetToDemoData();
    setProducts(loadProducts());
    setInvoices(loadInvoices());
    setSuppliers(loadSuppliers());
    setSupplierTransactions(loadSupplierTransactions());
    setCustomers(loadCustomers());
    setSettings(loadShopSettings());
    setStockTransactions(loadStockTransactions());
    setCategories(loadCategories());
    setDraftCartCount(0);
  };

  // Pull data from Supabase Cloud (merge by ID: keep local-only records, use remote copy for matching IDs)
  const handlePullFromSupabase = async () => {
    const res = await pullDataFromSupabase();
    if (res.success && res.data) {
      const mergedProducts = mergeById(
        loadProducts(),
        res.data.products || [],
        (p) => p.productId
      );
      setProducts(mergedProducts);
      saveProducts(mergedProducts);

      const mergedInvoices = mergeById(
        loadInvoices(),
        res.data.invoices || [],
        (inv) => inv.invoiceId
      );
      setInvoices(mergedInvoices);
      saveInvoices(mergedInvoices);

      const mergedCustomers = mergeById(
        loadCustomers(),
        res.data.customers || [],
        (c) => c.customerId
      );
      setCustomers(mergedCustomers);
      saveCustomers(mergedCustomers);

      const mergedSuppliers = mergeById(
        loadSuppliers(),
        res.data.suppliers || [],
        (s) => s.supplierId
      );
      setSuppliers(mergedSuppliers);
      saveSuppliers(mergedSuppliers);

      const mergedStockTransactions = mergeById(
        loadStockTransactions(),
        res.data.stockTransactions || [],
        (st) => st.transactionId
      );
      setStockTransactions(mergedStockTransactions);
      saveStockTransactions(mergedStockTransactions);

      const mergedSupplierTransactions = mergeById(
        loadSupplierTransactions(),
        res.data.supplierTransactions || [],
        (stx) => stx.id
      );
      setSupplierTransactions(mergedSupplierTransactions);
      saveSupplierTransactions(mergedSupplierTransactions);

      if (res.data.settings) {
        setSettings(res.data.settings);
        saveShopSettings(res.data.settings);
      }
      return { success: true };
    }
    return { success: false, error: res.error };
  };

  // Retry sync (re-runs push then pull)
  const handleRetrySync = async () => {
    await runSyncCycle();
  };

  // Sign out handler
  const handleLogout = () => {
    clearAuthSession();
    setAuthSession(null);
  };

  // If not authenticated as Admin, show Admin Authentication Screen
  if (!authSession) {
    return (
      <AdminLoginScreen
        settings={settings}
        onLoginSuccess={(session) => setAuthSession(session)}
      />
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-50 font-sans select-none antialiased">
      {/* Left Vertical Sidebar matching Reference Screenshot */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        settings={settings}
        lowStockCount={lowStockCount}
        draftCartCount={draftCartCount}
        currentUser={authSession}
        onLogout={handleLogout}
      />

      {/* Main Workspace: Top Bar + Content Canvas */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Header Bar matching Screenshot with Top-Right Logo */}
        <Header
          activeTab={activeTab}
          settings={settings}
          onRetrySync={handleRetrySync}
        />

        {syncError && (
          <div className="no-print bg-rose-50 border-b border-rose-200 px-4 sm:px-6 py-2 flex items-center justify-between gap-3 text-xs text-rose-800 shrink-0">
            <span className="font-medium truncate">
              Supabase Sync Error: {syncError}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleRetrySync}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer transition-colors"
              >
                Retry sync
              </button>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="px-2 py-1 rounded-lg border border-rose-200 hover:bg-rose-100 text-rose-700 font-medium cursor-pointer transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Dynamic Main Content Container */}
        <main className="flex-1 h-full min-w-0 overflow-hidden relative flex flex-col bg-slate-50/60">
          {activeTab === 'dashboard' && (
            <Dashboard
              invoices={invoices}
              products={products}
              suppliers={suppliers}
              settings={settings}
              setActiveTab={setActiveTab}
              onPrintInvoice={(inv) => setPrintModalInvoice(inv)}
              onOpenStockModal={() => {
                setStockStatusFilter('all');
                setActiveTab('inventory');
              }}
              onNavigateToReports={() => setActiveTab('reports')}
              onNavigateToInventory={(filter = 'all') => {
                setStockStatusFilter(filter);
                setActiveTab('inventory');
              }}
              onNavigateToCustomers={(creditOnly = false) => {
                setCustomerCreditFilter(creditOnly);
                setActiveTab('customers');
              }}
              onMarkCreditPaid={handleMarkCreditPaid}
            />
          )}

          {/* Persistent Billing Screen: Kept mounted in DOM so navigating to other sections never clears entered cart items */}
          <div className={activeTab === 'billing' ? 'h-full w-full flex flex-col min-w-0' : 'hidden'}>
            <BillingScreen
              products={products}
              invoices={invoices}
              settings={settings}
              customers={customers}
              onSaveInvoice={handleSaveInvoice}
              onPreviewInvoice={(inv, onConfirm) => {
                setPrintModalInvoice(inv);
                setPrintModalConfirmCallback(onConfirm ? () => onConfirm : null);
              }}
              onAddCustomer={handleSaveCustomer}
              onCartCountChange={setDraftCartCount}
            />
          </div>

          {activeTab === 'inventory' && (
            <StockInventory
              products={products}
              suppliers={suppliers}
              stockTransactions={stockTransactions}
              settings={settings}
              categories={categories}
              initialStockFilter={stockStatusFilter}
              onSaveProduct={handleSaveProduct}
              onDeleteProduct={handleDeleteProduct}
              onUpdateStock={handleUpdateStock}
              onBulkImportProducts={handleBulkImportProducts}
              onAddCategory={handleAddCategory}
              onRenameCategory={handleRenameCategory}
              onDeleteCategory={handleDeleteCategory}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersView
              customers={customers}
              invoices={invoices}
              settings={settings}
              initialCreditFilter={customerCreditFilter}
              onSaveCustomer={handleSaveCustomer}
              onDeleteCustomer={handleDeleteCustomer}
              onMarkCreditPaid={handleMarkCreditPaid}
            />
          )}

          {activeTab === 'suppliers' && (
            <SuppliersView
              suppliers={suppliers}
              products={products}
              stockTransactions={stockTransactions}
              supplierTransactions={supplierTransactions}
              settings={settings}
              onSaveSupplier={handleSaveSupplier}
              onDeleteSupplier={handleDeleteSupplier}
              onSaveSupplierTransaction={handleSaveSupplierTransaction}
            />
          )}

          {activeTab === 'invoices' && (
            <InvoicesHistory
              invoices={invoices}
              settings={settings}
              products={products}
              onPrintInvoice={(inv) => setPrintModalInvoice(inv)}
              onMarkCreditPaid={handleMarkCreditPaid}
              onDeleteInvoice={handleDeleteInvoice}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView invoices={invoices} settings={settings} products={products} />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              onSaveSettings={handleSaveSettings}
              onResetData={handleResetData}
            />
          )}
        </main>
      </div>

      {/* Invoice Print & Receipt Preview Modal */}
      {printModalInvoice && (
        <BillPrintModal
          invoice={printModalInvoice}
          settings={settings}
          isOpen={true}
          onClose={() => {
            setPrintModalInvoice(null);
            setPrintModalConfirmCallback(null);
          }}
          onPrintConfirm={() => {
            if (printModalConfirmCallback) {
              printModalConfirmCallback();
              setPrintModalConfirmCallback(null);
            }
          }}
        />
      )}
    </div>
  );
}
