"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  FiCheckCircle,
  FiDownload,
  FiEdit2,
  FiExternalLink,
  FiEyeOff,
  FiPackage,
  FiPlus,
  FiSearch,
  FiTag,
  FiTrash2,
  FiUploadCloud,
  FiX,
} from "react-icons/fi";
import { adminFetch, AdminApiError } from "@/lib/admin-api";
import {
  AdminButton,
  Badge,
  EmptyState,
  useToast,
} from "@/components/admin/ui";
import type { Product } from "@/types";
import { useConfirm, usePrompt } from "@/components/ConfirmDialog";

type AdminProduct = Product & { isActive?: boolean };
type StatusFilter = "all" | "active" | "inactive" | "low_stock";

function getStockSummary(p: AdminProduct): {
  total: number;
  tracked: boolean;
  label: string;
  tone: "neutral" | "success" | "warning" | "danger";
} {
  const rows = p.inventory || [];
  const tracked = Boolean(p.trackInventory) || rows.length > 0;
  if (!tracked) {
    return { total: 0, tracked: false, label: "Untracked", tone: "neutral" };
  }
  const total = rows.reduce((sum, r) => sum + Math.max(0, Number(r.stock || 0)), 0);
  if (total <= 0) {
    return { total: 0, tracked: true, label: "Out of stock", tone: "danger" };
  }
  const cap = Math.min(p.lowStockThreshold ?? 5, 5);
  if (total <= cap) {
    return { total, tracked: true, label: `${total} left`, tone: "warning" };
  }
  return { total, tracked: true, label: `${total} in stock`, tone: "success" };
}

export default function AdminProductsPage() {
  const { show, Toast } = useToast();
  const { confirm, ConfirmDialog } = useConfirm();
  const { prompt, PromptDialog } = usePrompt();

  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkActionLoading, setBulkActionLoading] = useState(false);

  const load = async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const data = await adminFetch<{ products: AdminProduct[] }>("/api/products?all=1");
      setProducts(data.products || []);
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Failed to load products", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    adminFetch<{ products: AdminProduct[] }>("/api/products?all=1")
      .then((data) => {
        if (active) setProducts(data.products || []);
      })
      .catch((e) => {
        if (active) show(e instanceof AdminApiError ? e.message : "Failed to load products", "error");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [show]);

  const counts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let lowStock = 0;
    for (const p of products) {
      if (p.isActive === false) inactive += 1;
      else active += 1;
      const st = getStockSummary(p);
      if (st.tracked && (st.tone === "danger" || st.tone === "warning")) {
        lowStock += 1;
      }
    }
    return { all: products.length, active, inactive, lowStock };
  }, [products]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter === "active" && p.isActive === false) return false;
      if (statusFilter === "inactive" && p.isActive !== false) return false;
      if (statusFilter === "low_stock") {
        const st = getStockSummary(p);
        if (!st.tracked || (st.tone !== "danger" && st.tone !== "warning")) return false;
      }
      if (!term) return true;
      return (
        p.name.toLowerCase().includes(term) ||
        p.slug.toLowerCase().includes(term)
      );
    });
  }, [products, q, statusFilter]);

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id));

  const toggleAll = () => {
    if (allVisibleSelected) {
      const next = new Set(selectedIds);
      for (const p of filtered) next.delete(p.id);
      setSelectedIds(next);
    } else {
      const next = new Set(selectedIds);
      for (const p of filtered) next.add(p.id);
      setSelectedIds(next);
    }
  };

  const toggleOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleBulkAction = async (actionType: string) => {
    if (selectedIds.size === 0) return;

    let action = "update";
    let updates: Record<string, unknown> = {};

    if (actionType === "delete") {
      const ok = await confirm({
        title: "Delete selected products",
        description: `Permanently delete ${selectedIds.size} product(s)? This cannot be undone.`,
        confirmText: "Delete forever",
        confirmStyle: "danger",
      });
      if (!ok) return;
      action = "delete";
    } else if (actionType === "activate") {
      updates = { isActive: true };
    } else if (actionType === "deactivate") {
      updates = { isActive: false };
    } else if (actionType === "enable_cod") {
      updates = { codAvailable: true };
    } else if (actionType === "disable_cod") {
      updates = { codAvailable: false };
    } else if (actionType === "enable_partial_cod") {
      const amt = await prompt({
        title: "Partial COD advance",
        description: "Advance amount customers pay online (₹).",
        label: "Advance ₹",
        defaultValue: "500",
        confirmText: "Apply",
      });
      if (amt === null) return;
      updates = {
        isPartialCOD: true,
        partialCODAdvance: Number(amt) || 0,
      };
    } else if (actionType === "disable_partial_cod") {
      updates = { isPartialCOD: false, partialCODAdvance: 0 };
    }

    setBulkActionLoading(true);
    try {
      await adminFetch("/api/products/bulk-update", {
        method: "POST",
        body: JSON.stringify({
          ids: Array.from(selectedIds),
          action,
          updates,
        }),
      });
      show("Bulk action applied successfully", "success");
      setSelectedIds(new Set());
      await load();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Bulk action failed";
      show(msg, "error");
    } finally {
      setBulkActionLoading(false);
    }
  };

  const handleExportCSV = () => {
    if (!products || products.length === 0) {
      show("No products to export", "error");
      return;
    }
    const headers = [
      "id",
      "name",
      "slug",
      "price",
      "salePrice",
      "costPrice",
      "description",
      "collectionId",
      "image",
      "images",
      "sizes",
      "colors",
      "tags",
      "seoTitle",
      "seoDescription",
      "boughtLast7Days",
      "videoUrls",
      "hsn",
      "gstRate",
      "codAvailable",
      "isPartialCOD",
      "partialCODAdvance",
      "isActive",
    ];
    const escapeStr = (val: unknown) => {
      if (val === null || val === undefined || val === "") return "";
      return `"${String(val).replace(/"/g, '""')}"`;
    };
    const rows = products.map((p) =>
      [
        p.id,
        escapeStr(p.name),
        p.slug,
        p.price,
        p.salePrice ?? "",
        p.costPrice ?? 0,
        escapeStr(p.description),
        p.collectionId,
        escapeStr(p.image || ""),
        escapeStr((p.images || []).join(",")),
        escapeStr((p.sizes || []).join(",")),
        escapeStr((p.colors || []).join(",")),
        escapeStr((p.tags || []).join(",")),
        escapeStr(p.seoTitle),
        escapeStr(p.seoDescription),
        p.boughtLast7Days || 0,
        escapeStr((p.videoUrls || []).join(",")),
        escapeStr(p.hsn || "6104"),
        p.gstRate ?? 5,
        p.codAvailable !== false ? "true" : "false",
        p.isPartialCOD ? "true" : "false",
        p.partialCODAdvance || 0,
        p.isActive !== false ? "true" : "false",
      ].join(",")
    );

    const blob = new Blob([[headers.join(","), ...rows].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `products_export_${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    show("Exported successfully!", "success");
  };

  const toggleProductStatus = async (p: AdminProduct, makeActive: boolean) => {
    const ok = await confirm({
      title: makeActive ? "Activate product" : "Deactivate product",
      description: makeActive
        ? `Make "${p.name}" visible in your store again?`
        : `Hide "${p.name}" from the storefront? You can reactivate it anytime.`,
      confirmText: makeActive ? "Activate" : "Deactivate",
      confirmStyle: makeActive ? "primary" : "danger",
    });
    if (!ok) return;

    setBusyId(p.id);
    try {
      await adminFetch(`/api/products/${p.id}`, {
        method: "PUT",
        body: JSON.stringify({ isActive: makeActive }),
      });
      setProducts((prev) =>
        prev.map((item) =>
          item.id === p.id ? { ...item, isActive: makeActive } : item
        )
      );
      show(makeActive ? "Product activated" : "Product deactivated");
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Status update failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const hardDeleteProduct = async (p: AdminProduct) => {
    const ok = await confirm({
      title: "Delete product permanently",
      description: `Permanently delete "${p.name}" from the catalog? This cannot be undone. Use Deactivate if you only want to hide it.`,
      confirmText: "Delete forever",
      confirmStyle: "danger",
    });
    if (!ok) return;

    setBusyId(p.id);
    try {
      await adminFetch(`/api/products/${p.id}?hard=1`, { method: "DELETE" });
      setProducts((prev) => prev.filter((item) => item.id !== p.id));
      setSelectedIds((prev) => {
        if (!prev.has(p.id)) return prev;
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
      show("Product permanently deleted");
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Delete failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const renderRowActions = (p: AdminProduct, fullWidth = false) => {
    const isInactive = p.isActive === false;
    const isBusy = busyId === p.id;
    const baseBtn =
      "inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium tracking-wide transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap";

    return (
      <div
        className={`flex items-center gap-2 ${
          fullWidth ? "grid grid-cols-3 w-full pt-3 border-t border-neutral-100" : "justify-end"
        }`}
      >
        <Link
          href={`/admin/products/${p.id}/edit`}
          className={`${baseBtn} border-neutral-200 bg-white text-neutral-800 hover:border-black hover:text-black`}
        >
          <FiEdit2 className="text-[12px] shrink-0" />
          Edit
        </Link>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => toggleProductStatus(p, isInactive)}
          className={`${baseBtn} ${
            isInactive
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              : "border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100"
          }`}
        >
          {isInactive ? (
            <>
              <FiCheckCircle className="text-[12px] shrink-0" />
              Activate
            </>
          ) : (
            <>
              <FiEyeOff className="text-[12px] shrink-0" />
              Deactivate
            </>
          )}
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => hardDeleteProduct(p)}
          className={`${baseBtn} border-red-200 bg-white text-red-600 hover:bg-red-50 hover:border-red-300`}
        >
          <FiTrash2 className="text-[12px] shrink-0" />
          Delete
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {Toast}
      {ConfirmDialog}
      {PromptDialog}

      {/* Spacious Two-Tier Header */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl md:text-3xl font-serif tracking-[2px] uppercase text-neutral-900">
              Products
            </h1>
            <p className="text-[13px] text-[var(--color-text-muted)] mt-1">
              {counts.all} total · {counts.active} active · {counts.inactive} inactive
              {counts.lowStock > 0 ? ` · ${counts.lowStock} low/out of stock` : ""}
            </p>
          </div>
          <div className="shrink-0">
            <Link href="/admin/products/new" className="block sm:inline-block">
              <AdminButton className="w-full sm:w-auto whitespace-nowrap">
                <FiPlus className="text-[14px]" />
                Add product
              </AdminButton>
            </Link>
          </div>
        </div>

        {/* Secondary Tools Strip */}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin/inventory"
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-[12px] font-medium text-neutral-700 hover:border-black hover:text-black transition-colors"
          >
            <FiPackage className="text-[13px]" />
            Update stock
          </Link>
          <Link
            href="/admin/products/bulk-import"
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-[12px] font-medium text-neutral-700 hover:border-black hover:text-black transition-colors"
          >
            <FiUploadCloud className="text-[13px]" />
            Bulk import
          </Link>
          <Link
            href="/admin/products/bulk-offers"
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-[12px] font-medium text-neutral-700 hover:border-black hover:text-black transition-colors"
          >
            <FiTag className="text-[13px]" />
            Bulk offers
          </Link>
          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-[12px] font-medium text-neutral-700 hover:border-black hover:text-black transition-colors cursor-pointer"
          >
            <FiDownload className="text-[13px]" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Main Catalog Container */}
      <div className="bg-white border border-[var(--color-border)] rounded-2xl shadow-sm overflow-hidden">
        {/* Filter Tabs + Search Bar */}
        <div className="p-4 md:px-6 border-b border-[var(--color-border)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-neutral-50/40">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0 no-scrollbar">
            {(
              [
                { id: "all", label: "All", count: counts.all },
                { id: "active", label: "Active", count: counts.active },
                { id: "inactive", label: "Inactive", count: counts.inactive },
                { id: "low_stock", label: "Low / Out", count: counts.lowStock },
              ] as const
            ).map((tab) => {
              const active = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-black text-white shadow-sm"
                      : "bg-white border border-neutral-200 text-neutral-600 hover:text-black hover:border-neutral-300"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[11px] px-1.5 py-0.5 rounded-full ${
                      active ? "bg-white/20 text-white" : "bg-neutral-100 text-neutral-500"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-80">
            <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 text-[15px] pointer-events-none" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name or slug..."
              aria-label="Search products"
              className="w-full pl-9 pr-8 py-2 bg-white border border-[var(--color-border)] rounded-lg text-[13px] text-neutral-900 placeholder:text-neutral-400 outline-none focus:border-black transition-colors"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-black p-0.5 cursor-pointer"
              >
                <FiX className="text-[14px]" />
              </button>
            )}
          </div>
        </div>

        {/* Bulk Actions Bar */}
        {selectedIds.size > 0 && (
          <div className="px-4 md:px-6 py-3 bg-neutral-900 text-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-[13px] font-medium">
                {selectedIds.size} product{selectedIds.size === 1 ? "" : "s"} selected
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-[11px] uppercase tracking-wider text-neutral-300 hover:text-white underline underline-offset-2 cursor-pointer"
              >
                Clear
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={bulkActionLoading}
                onClick={() => handleBulkAction("activate")}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium tracking-wide uppercase transition-colors disabled:opacity-50 cursor-pointer"
              >
                Activate
              </button>
              <button
                type="button"
                disabled={bulkActionLoading}
                onClick={() => handleBulkAction("deactivate")}
                className="px-3 py-1.5 rounded-lg bg-neutral-700 hover:bg-neutral-600 text-white text-[11px] font-medium tracking-wide uppercase transition-colors disabled:opacity-50 cursor-pointer"
              >
                Deactivate
              </button>
              <button
                type="button"
                disabled={bulkActionLoading}
                onClick={() => handleBulkAction("delete")}
                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-medium tracking-wide uppercase transition-colors disabled:opacity-50 cursor-pointer"
              >
                Delete
              </button>
              <select
                className="text-[12px] border border-neutral-700 rounded-lg px-2.5 py-1.5 bg-neutral-800 text-white outline-none cursor-pointer"
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    handleBulkAction(e.target.value);
                    e.target.value = "";
                  }
                }}
                disabled={bulkActionLoading}
              >
                <option value="">More bulk actions…</option>
                <option value="enable_cod">Enable COD</option>
                <option value="disable_cod">Disable COD</option>
                <option value="enable_partial_cod">Enable Partial COD</option>
                <option value="disable_partial_cod">Disable Partial COD</option>
              </select>
            </div>
          </div>
        )}

        {loading ? (
          <div className="p-8 space-y-4">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="h-14 bg-neutral-100 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No matching products"
              description={
                q || statusFilter !== "all"
                  ? "Try clearing your search query or switching filter tabs."
                  : "Add your first product to start selling."
              }
              action={
                q || statusFilter !== "all" ? (
                  <AdminButton
                    variant="secondary"
                    onClick={() => {
                      setQ("");
                      setStatusFilter("all");
                    }}
                  >
                    Reset filters
                  </AdminButton>
                ) : (
                  <Link href="/admin/products/new">
                    <AdminButton>Add product</AdminButton>
                  </Link>
                )
              }
            />
          </div>
        ) : (
          <>
            {/* Mobile Card View (< md) */}
            <div className="md:hidden divide-y divide-neutral-100">
              <div className="px-4 py-2.5 bg-neutral-50/70 flex items-center justify-between text-[12px] text-neutral-600">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-black w-4 h-4 rounded cursor-pointer"
                    checked={allVisibleSelected}
                    onChange={toggleAll}
                  />
                  <span>Select all ({filtered.length})</span>
                </label>
                <span>{filtered.length} shown</span>
              </div>

              {filtered.map((p) => {
                const stock = getStockSummary(p);
                const isInactive = p.isActive === false;
                const hasSale = Boolean(p.salePrice && p.salePrice < p.price);

                return (
                  <div
                    key={p.id}
                    className={`p-4 flex flex-col gap-3 ${
                      isInactive ? "bg-neutral-50/50" : "bg-white"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        className="accent-black w-4 h-4 mt-1 shrink-0 cursor-pointer"
                        checked={selectedIds.has(p.id)}
                        onChange={() => toggleOne(p.id)}
                        aria-label={`Select ${p.name}`}
                      />
                      <Link
                        href={`/admin/products/${p.id}/edit`}
                        className="relative w-16 h-20 rounded-xl overflow-hidden bg-neutral-100 border border-neutral-200 shrink-0"
                      >
                        {(p.image?.startsWith("http") || p.image?.startsWith("/")) && (
                          <Image
                            src={p.image}
                            alt={p.name}
                            fill
                            className={`object-cover ${isInactive ? "opacity-60 grayscale-[30%]" : ""}`}
                            sizes="64px"
                          />
                        )}
                      </Link>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <Link
                            href={`/admin/products/${p.id}/edit`}
                            className="font-semibold text-[14px] text-neutral-900 leading-snug line-clamp-2 hover:underline"
                          >
                            {p.name}
                          </Link>
                          <Badge tone={isInactive ? "danger" : "success"}>
                            {isInactive ? "Inactive" : "Active"}
                          </Badge>
                        </div>

                        <p className="text-[11px] text-neutral-400 font-mono truncate mt-0.5">
                          /{p.slug}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 mt-2">
                          <div className="text-[13px]">
                            <span className="font-semibold text-neutral-900">
                              ₹{(hasSale ? p.salePrice! : p.price).toLocaleString("en-IN")}
                            </span>
                            {hasSale && (
                              <span className="text-neutral-400 line-through ml-1.5 text-[11px]">
                                ₹{p.price.toLocaleString("en-IN")}
                              </span>
                            )}
                          </div>
                          <Badge tone={stock.tone}>{stock.label}</Badge>
                        </div>
                      </div>
                    </div>

                    {renderRowActions(p, true)}
                  </div>
                );
              })}
            </div>

            {/* Desktop & Tablet Table View (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-[13px] border-collapse">
                <thead className="bg-neutral-50/90 text-[11px] tracking-[1.2px] uppercase text-neutral-500 border-b border-[var(--color-border)]">
                  <tr>
                    <th className="pl-4 xl:pl-6 pr-2 py-3.5 w-10">
                      <input
                        type="checkbox"
                        className="accent-black w-4 h-4 cursor-pointer rounded"
                        checked={allVisibleSelected}
                        onChange={toggleAll}
                        aria-label="Select all visible products"
                      />
                    </th>
                    <th className="px-3 xl:px-4 py-3.5 font-semibold">Product</th>
                    <th className="px-3 xl:px-4 py-3.5 font-semibold whitespace-nowrap">Price</th>
                    <th className="hidden xl:table-cell px-4 py-3.5 font-semibold whitespace-nowrap">Stock</th>
                    <th className="px-3 xl:px-4 py-3.5 font-semibold whitespace-nowrap">Status</th>
                    <th className="pl-3 pr-4 xl:pr-6 py-3.5 font-semibold text-right whitespace-nowrap">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {filtered.map((p) => {
                    const stock = getStockSummary(p);
                    const isInactive = p.isActive === false;
                    const hasSale = Boolean(p.salePrice && p.salePrice < p.price);
                    const discountPct = hasSale
                      ? Math.round(((p.price - p.salePrice!) / p.price) * 100)
                      : 0;

                    return (
                      <tr
                        key={p.id}
                        className={`transition-colors ${
                          isInactive
                            ? "bg-neutral-50/60 hover:bg-neutral-100/60"
                            : "bg-white hover:bg-neutral-50/70"
                        }`}
                      >
                        <td className="pl-4 xl:pl-6 pr-2 py-3.5 w-10 align-middle">
                          <input
                            type="checkbox"
                            className="accent-black w-4 h-4 cursor-pointer rounded"
                            checked={selectedIds.has(p.id)}
                            onChange={() => toggleOne(p.id)}
                            aria-label={`Select ${p.name}`}
                          />
                        </td>
                        <td className="px-3 xl:px-4 py-3.5 align-middle max-w-[240px] xl:max-w-[360px]">
                          <div className="flex items-center gap-3 min-w-0">
                            <Link
                              href={`/admin/products/${p.id}/edit`}
                              className="relative w-11 h-14 xl:w-12 xl:h-14 rounded-lg overflow-hidden bg-neutral-100 border border-neutral-200 shrink-0 block"
                            >
                              {(p.image?.startsWith("http") || p.image?.startsWith("/")) && (
                                <Image
                                  src={p.image}
                                  alt={p.name}
                                  fill
                                  className={`object-cover ${
                                    isInactive ? "opacity-60 grayscale-[30%]" : ""
                                  }`}
                                  sizes="56px"
                                />
                              )}
                            </Link>
                            <div className="min-w-0 flex-1">
                              <Link
                                href={`/admin/products/${p.id}/edit`}
                                className="font-medium text-[13px] xl:text-[14px] text-neutral-900 leading-snug hover:underline block truncate"
                              >
                                {p.name}
                              </Link>
                              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                                <span className="text-[11px] text-neutral-400 font-mono truncate">
                                  {p.slug}
                                </span>
                                <Link
                                  href={`/products/${p.slug}`}
                                  target="_blank"
                                  title="View on store"
                                  className="text-neutral-400 hover:text-black shrink-0"
                                >
                                  <FiExternalLink className="text-[11px]" />
                                </Link>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 xl:px-4 py-3.5 align-middle whitespace-nowrap">
                          {hasSale ? (
                            <div className="flex flex-col">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[var(--color-sale)] font-semibold">
                                  ₹{p.salePrice!.toLocaleString("en-IN")}
                                </span>
                                <span className="text-neutral-400 line-through text-[11px] xl:text-[12px]">
                                  ₹{p.price.toLocaleString("en-IN")}
                                </span>
                              </div>
                              {discountPct > 0 && (
                                <span className="text-[10px] font-medium text-emerald-700 mt-0.5">
                                  {discountPct}% off
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="font-medium text-neutral-900">
                              ₹{p.price.toLocaleString("en-IN")}
                            </span>
                          )}
                        </td>
                        <td className="hidden xl:table-cell px-4 py-3.5 align-middle whitespace-nowrap">
                          <Badge tone={stock.tone}>{stock.label}</Badge>
                        </td>
                        <td className="px-3 xl:px-4 py-3.5 align-middle whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <Badge tone={isInactive ? "danger" : "success"}>
                              {isInactive ? "Inactive" : "Active"}
                            </Badge>
                            <span className="xl:hidden text-[11px] text-neutral-500">
                              {stock.label}
                            </span>
                          </div>
                        </td>
                        <td className="pl-3 pr-4 xl:pr-6 py-3.5 align-middle text-right whitespace-nowrap">
                          {renderRowActions(p, false)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
