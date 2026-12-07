"use client";
import { SkeletonPage } from "@/components/ui/Skeleton";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { adminFetch, AdminApiError } from "@/lib/admin-api";
import {
  PageHeader,
  AdminButton,
  AdminInput,
  AdminTextarea,
  AdminSelect,
  useToast,
} from "@/components/admin/ui";
import { PRODUCT_SIZES, PRODUCT_TAG_OPTIONS } from "@/lib/admin-constants";
import { ImageUploader } from "@/components/admin/ImageUploader";
import type { Collection, Product } from "@/types";
import Image from "next/image";
import { FiX } from "react-icons/fi";

type OfferForm = { title: string; description: string; code: string };

type FormState = {
  name: string;
  slug: string;
  price: string;
  salePrice: string;
  costPrice: string;
  description: string;
  collectionId: string;
  image: string;
  images: string;
  sizes: string[];
  colors: string;
  tags: string[];
  seoTitle: string;
  seoDescription: string;
  boughtLast7Days: string;
  videoUrls: string;
  codAvailable: boolean;
  isPartialCOD: boolean;
  partialCODAdvance: string;
  isActive: boolean;
  showSaleBadge: boolean;
  offers: OfferForm[];
  trackInventory: boolean;
  lowStockThreshold: string;
  inventory: { size: string; color: string; stock: string; sku: string }[];
  hsn: string;
  gstRate: string;
};

const emptyForm = (): FormState => ({
  name: "",
  slug: "",
  price: "",
  salePrice: "",
  costPrice: "",
  description: "",
  collectionId: "",
  image: "",
  images: "",
  sizes: ["S", "M", "L", "XL"],
  colors: "",
  tags: [],
  seoTitle: "",
  seoDescription: "",
  boughtLast7Days: "0",
  videoUrls: "",
  codAvailable: true,
  isPartialCOD: false,
  partialCODAdvance: "0",
  isActive: true,
  showSaleBadge: false,
  offers: [],
  trackInventory: true,
  lowStockThreshold: "5",
  inventory: [],
  hsn: "6104",
  gstRate: "5",
});

function parseColorList(raw: string): string[] {
  const seen = new Map<string, string>();
  for (const part of raw.split(",")) {
    const c = part.trim();
    if (!c) continue;
    const key = c.toLowerCase();
    if (!seen.has(key)) seen.set(key, c);
  }
  return Array.from(seen.values());
}

function slugify(s: string) {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function productToForm(p: Product & { isActive?: boolean; codAvailable?: boolean; isPartialCOD?: boolean; partialCODAdvance?: number; showSaleBadge?: boolean }): FormState {
  return {
    name: p.name,
    slug: p.slug,
    price: String(p.price),
    salePrice: p.salePrice != null ? String(p.salePrice) : "",
    costPrice: (p as any).costPrice != null ? String((p as any).costPrice) : "",
    description: p.description || "",
    collectionId: p.collectionId,
    image: p.image,
    images: (p.images || []).join("\n"),
    sizes: p.sizes?.length ? p.sizes : [],
    colors: (p.colors || []).join(", "),
    tags: p.tags || [],
    seoTitle: p.seoTitle || "",
    seoDescription: p.seoDescription || "",
    boughtLast7Days: String(p.boughtLast7Days ?? 0),
    videoUrls: (p.videoUrls || []).join("\n"),
    codAvailable: p.codAvailable !== false,
    isPartialCOD: p.isPartialCOD || false,
    partialCODAdvance: String(p.partialCODAdvance || 0),
    isActive: p.isActive !== false,
    showSaleBadge: Boolean(p.showSaleBadge ?? (Array.isArray(p.tags) && p.tags.includes("Sale"))),
    offers: (p.offers || []).map(o => ({ ...o, code: o.code || "" })),
    trackInventory: p.trackInventory ?? (Boolean(p.inventory && p.inventory.length > 0)),
    lowStockThreshold: String(p.lowStockThreshold || 5),
    inventory: (p.inventory || []).map(i => ({ size: i.size || "", color: i.color || "", stock: String(i.stock), sku: i.sku || "" })),
    hsn: p.hsn || "6104",
    gstRate: String(p.gstRate ?? 5),
  };
}


function CharCounter({ current, max, recommended }: { current: number, max: number, recommended?: number }) {
  let color = "bg-neutral-200";
  let textColor = "text-neutral-500";
  const percentage = (current / max) * 100;
  
  if (recommended && current > 0) {
    if (current <= recommended) {
      color = "bg-emerald-500";
      textColor = "text-emerald-600";
    } else if (current <= max * 0.9) {
      color = "bg-amber-400";
      textColor = "text-amber-600";
    } else {
      color = "bg-red-500";
      textColor = "text-red-600";
    }
  } else if (current > 0) {
    if (percentage > 90) {
      color = "bg-red-500";
      textColor = "text-red-600";
    } else if (percentage > 75) {
      color = "bg-amber-400";
      textColor = "text-amber-600";
    } else {
      color = "bg-emerald-500";
      textColor = "text-emerald-600";
    }
  }

  return (
    <div className="flex flex-col gap-1 mt-1">
      <div className="w-full h-1 bg-neutral-100 rounded-full overflow-hidden">
        <div 
          className={`h-full transition-all duration-300 ${color}`} 
          style={{ width: `${Math.min(percentage, 100)}%` }} 
        />
      </div>
      <div className={`flex justify-between text-[10px] ${textColor}`}>
        <span>{current} / {max} chars</span>
        {recommended ? <span>Recommended: {recommended}</span> : null}
      </div>
    </div>
  );
}

function GooglePreview({ title, description, slug }: { title: string, description: string, slug: string }) {
  const displayTitle = title || "Product Title";
  const displayDesc = description || "No meta description provided. Google will try to find a relevant part of your page text to show here.";
  
  return (
    <div className="mt-4 p-4 border rounded-lg bg-white shadow-sm font-sans col-span-full">
      <p className="text-[12px] text-neutral-500 uppercase tracking-widest mb-3">Google Search Preview</p>
      <div className="max-w-[600px]">
        <div className="flex items-center gap-2 mb-1">
          <div className="w-6 h-6 bg-neutral-100 rounded-full flex items-center justify-center text-xs">DH</div>
          <div>
            <p className="text-[14px] text-[#202124] leading-tight">Duti Heritage</p>
            <p className="text-[12px] text-[#4d5156] leading-tight">https://www.dutiheritage.co.in › products › {slug || 'product-slug'}</p>
          </div>
        </div>
        <h3 className="text-[20px] text-[#1a0dab] cursor-pointer hover:underline leading-normal truncate">
          {displayTitle} | Duti Heritage
        </h3>
        <p className="text-[14px] text-[#4d5156] mt-1 leading-snug line-clamp-2">
          {displayDesc}
        </p>
      </div>
    </div>
  );
}
export function ProductForm({ productId }: { productId?: string }) {
  const router = useRouter();
  const { show, Toast } = useToast();
  const [form, setForm] = useState<FormState>(emptyForm());
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(Boolean(productId));
  const [newSize, setNewSize] = useState("");
  const [newColor, setNewColor] = useState("");
  const [newTag, setNewTag] = useState("");
  const [saving, setSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const isEdit = Boolean(productId);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const colRes = await adminFetch<{ collections: Collection[] }>(
          "/api/collections?all=1"
        );
        if (!cancelled) setCollections(colRes.collections || []);

        if (productId) {
          const res = await adminFetch<{ product: Product }>(
            `/api/products/${productId}`
          );
          if (!cancelled && res.product) {
            setForm(productToForm(res.product));
          }
        } else {
          try {
            const store = await adminFetch<{ settings: { defaultHsn: string; defaultGstRate: number } }>(
              "/api/settings/store"
            );
            if (!cancelled && store.settings) {
              setForm((prev) => ({
                ...prev,
                hsn: store.settings.defaultHsn || prev.hsn,
                gstRate: String(store.settings.defaultGstRate ?? prev.gstRate),
              }));
            }
          } catch {
            /* keep form defaults */
          }
        }
      } catch (e) {
        show(e instanceof AdminApiError ? e.message : "Load failed", "error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const toggleSize = (size: string) => {
    setForm((prev) => ({
      ...prev,
      sizes: prev.sizes.includes(size)
        ? prev.sizes.filter((s) => s !== size)
        : [...prev.sizes, size],
    }));
  };

  const addColors = (raw: string) => {
    const incoming = parseColorList(raw);
    if (incoming.length === 0) return;
    setForm((prev) => {
      const merged = parseColorList([prev.colors, ...incoming].filter(Boolean).join(", "));
      return { ...prev, colors: merged.join(", ") };
    });
  };

  const removeColor = (colorToRemove: string) => {
    const target = colorToRemove.trim().toLowerCase();
    setForm((prev) => {
      const nextColors = parseColorList(prev.colors).filter(
        (c) => c.toLowerCase() !== target
      );
      return {
        ...prev,
        colors: nextColors.join(", "),
      };
    });
  };

  const toggleTag = (tag: string) => {
    setForm((prev) => {
      const isAdding = !prev.tags.includes(tag);
      const nextTags = isAdding
        ? [...prev.tags, tag]
        : prev.tags.filter((t) => t !== tag);
      return {
        ...prev,
        tags: nextTags,
        ...(tag.toLowerCase() === "sale" ? { showSaleBadge: isAdding } : {}),
      };
    });
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.confirm("Are you sure you want to save this product?")) return;
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        slug: form.slug.trim() || slugify(form.name),
        price: Number(form.price),
        salePrice: form.salePrice ? Number(form.salePrice) : null,
        costPrice: form.costPrice ? Number(form.costPrice) : 0,
        description: form.description,
        collectionId: form.collectionId,
        image: form.image.trim(),
        images: form.images
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        sizes: form.sizes,
        colors: parseColorList(
          newColor.trim() ? [form.colors, newColor].filter(Boolean).join(", ") : form.colors
        ),
        tags: form.tags,
        seoTitle: form.seoTitle || undefined,
        seoDescription: form.seoDescription || undefined,
        boughtLast7Days: Number(form.boughtLast7Days) || 0,
        videoUrls: form.videoUrls
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        codAvailable: form.codAvailable,
          isPartialCOD: form.isPartialCOD,
          partialCODAdvance: Number(form.partialCODAdvance) || 0,
          isActive: form.isActive,
          showSaleBadge: form.showSaleBadge,
          offers: (form.offers || []).filter(o => o.title.trim() && o.description.trim()),
          trackInventory: form.trackInventory,
          lowStockThreshold: Number(form.lowStockThreshold) || 5,
          hsn: form.hsn.trim() || "6104",
          gstRate: Number(form.gstRate) || 5,
          inventory: (() => {
            const colorList = parseColorList(
              newColor.trim() ? [form.colors, newColor].filter(Boolean).join(", ") : form.colors
            );
            const sizeList = form.sizes.length > 0 ? form.sizes : ["Free Size"];
            const activeColors = colorList.length > 0 ? colorList : [""];
            if (!form.trackInventory) {
              return form.inventory.map(i => ({ size: i.size.trim(), color: i.color?.trim() || "", stock: Number(i.stock) || 0, sku: i.sku.trim() }));
            }
            const cleanRows = [];
            for (const c of activeColors) {
              const cLower = c.toLowerCase();
              for (const sz of sizeList) {
                const match =
                  form.inventory.find(
                    (i) => i.size === sz && (i.color || "").trim().toLowerCase() === cLower
                  ) ||
                  (activeColors.length === 1
                    ? form.inventory.find((i) => i.size === sz && !(i.color || "").trim())
                    : undefined);
                cleanRows.push({
                  size: sz,
                  color: c,
                  stock: match ? Number(match.stock) || 0 : 0,
                  sku: match?.sku?.trim() || "",
                });
              }
            }
            return cleanRows;
          })(),
        };

      if (!payload.name || !payload.image || !payload.collectionId) {
        throw new Error("Name, image, and collection are required");
      }
      if (Number.isNaN(payload.price)) throw new Error("Valid price required");

      if (isEdit && productId) {
        const res = await adminFetch<{ product: Product }>(`/api/products/${productId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        if (res.product) {
          setForm(productToForm(res.product));
        }
        setNewColor("");
        show("Product updated");
      } else {
        const res = await adminFetch<{ product: Product }>("/api/products", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        show("Product created");
        router.push(`/admin/products/${res.product.id}/edit`);
        return;
      }
    } catch (err) {
      show(
        err instanceof AdminApiError || err instanceof Error
          ? err.message
          : "Save failed",
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <SkeletonPage />
    );
  }

  return (
    <div>
      {Toast}
      <PageHeader
        title={isEdit ? "Edit product" : "New product"}
        subtitle={isEdit ? "Change photos, price (GST included), and size stock, then Save." : "One item for the shop — photo, price (GST included), sizes, stock."}
        actions={
          <Link href="/admin/products">
            <AdminButton variant="secondary">Back to list</AdminButton>
          </Link>
        }
      />

      <form
        onSubmit={onSubmit}
        className="bg-white border border-[var(--color-border)] rounded-xl p-5 md:p-8 shadow-sm space-y-8"
      >

        {/* VARIANTS & INVENTORY SECTION */}
        <section className="space-y-6 border border-[var(--color-border)] rounded-xl p-5 bg-neutral-50/50">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[14px] font-bold tracking-[1px] uppercase text-neutral-800 mb-1">
                Variants & Stock
              </p>
              <p className="text-[12px] text-neutral-500">
                Add one or more colors and sizes below, then enter stock quantity for each Color × Size row.
              </p>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.trackInventory}
                onChange={(e) => set("trackInventory", e.target.checked)}
                className="w-4 h-4 accent-black"
              />
              <span className="text-[13px] font-medium">Track Inventory</span>
            </label>
          </div>

          {/* COLORS */}
          <div className="pt-4 border-t border-[var(--color-border)]">
            <p className="text-[12px] font-semibold tracking-[1px] uppercase text-neutral-600 mb-2">
              Colors
            </p>
            {parseColorList(form.colors).length > 0 && (
              <div className="flex flex-wrap gap-2 mb-3">
                {parseColorList(form.colors).map((color) => (
                  <span
                    key={color}
                    className="inline-flex items-center gap-1.5 px-3 py-1 text-[12px] font-medium rounded-lg bg-black text-white"
                  >
                    {color}
                    <button
                      type="button"
                      onClick={() => removeColor(color)}
                      className="text-white/75 hover:text-white"
                      aria-label={`Remove color ${color}`}
                    >
                      <FiX size={13} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-2 items-end max-w-[460px]">
              <div className="flex-1 min-w-[200px]">
                <AdminInput
                  label=""
                  placeholder="Add color(s), e.g. Emerald, Black"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addColors(newColor);
                      setNewColor("");
                    }
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  addColors(newColor);
                  setNewColor("");
                }}
                className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-black h-[42px]"
              >
                Add Color
              </button>
            </div>
            <p className="text-[11px] text-neutral-500 mt-1.5">
              You can add multiple colors (separate with commas or click Add Color). Every color gets its own stock rows below.
            </p>
          </div>

          {/* SIZES */}
          <div>
            <p className="text-[12px] font-semibold tracking-[1px] uppercase text-neutral-600 mb-2">
              Sizes
            </p>
            <div className="flex flex-wrap gap-2 mb-3">
              {Array.from(new Set([...PRODUCT_SIZES, ...form.sizes])).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => toggleSize(size)}
                  className={`px-3 py-1.5 text-[12px] rounded-lg border transition-colors ${
                    form.sizes.includes(size)
                      ? "bg-black text-white border-black"
                      : "bg-white border-[var(--color-border)] hover:border-black text-gray-500"
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
            <div className="flex gap-2 items-end max-w-[320px]">
              <div className="flex-1">
                <AdminInput
                  label=""
                  placeholder="Add custom size..."
                  value={newSize}
                  onChange={(e) => setNewSize(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newSize.trim() && !form.sizes.includes(newSize.trim())) {
                        toggleSize(newSize.trim());
                      }
                      setNewSize("");
                    }
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  if (newSize.trim() && !form.sizes.includes(newSize.trim())) {
                    toggleSize(newSize.trim());
                  }
                  setNewSize("");
                }}
                className="px-4 py-2 bg-gray-100 rounded-lg text-sm font-medium hover:bg-gray-200 h-[42px]"
              >
                Add
              </button>
            </div>
          </div>

          {form.trackInventory && (
            <div className="space-y-4 pt-4 border-t border-[var(--color-border)]">
              <div className="flex flex-wrap justify-between items-end gap-3">
                <div className="max-w-[200px]">
                  <AdminInput
                    label="Low Stock Alert Threshold"
                    type="number"
                    min="0"
                    value={form.lowStockThreshold}
                    onChange={(e) => set("lowStockThreshold", e.target.value)}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="px-3 py-1.5 bg-neutral-100 border border-neutral-200 rounded text-[12px] text-neutral-700">
                    Total Inventory:{" "}
                    <strong className="font-semibold text-neutral-900">
                      {(() => {
                        const colorList = parseColorList(form.colors);
                        const sizeList = form.sizes.length > 0 ? form.sizes : ["Free Size"];
                        const activeColors = colorList.length > 0 ? colorList : [""];
                        let total = 0;
                        for (const c of activeColors) {
                          const cLower = c.toLowerCase();
                          for (const s of sizeList) {
                            const row =
                              form.inventory.find(
                                (i) => i.size === s && (i.color || "").trim().toLowerCase() === cLower
                              ) ||
                              (activeColors.length === 1
                                ? form.inventory.find((i) => i.size === s && !(i.color || "").trim())
                                : undefined);
                            total += Number(row?.stock) || 0;
                          }
                        }
                        return total;
                      })()}
                    </strong>{" "}
                    units
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const colorList = parseColorList(form.colors);
                      const sizeList = form.sizes.length > 0 ? form.sizes : ["Free Size"];
                      const colors = colorList.length > 0 ? colorList : [""];

                      const newInventory = [];
                      for (const c of colors) {
                        const cLower = c.toLowerCase();
                        for (const s of sizeList) {
                          const existing =
                            form.inventory.find(
                              (i) => i.size === s && (i.color || "").trim().toLowerCase() === cLower
                            ) ||
                            (colors.length === 1
                              ? form.inventory.find((i) => i.size === s && !(i.color || "").trim())
                              : undefined);
                          newInventory.push({ size: s, color: c, stock: "0", sku: existing?.sku || "" });
                        }
                      }
                      set("inventory", newInventory);
                    }}
                    className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider bg-white border border-neutral-300 rounded hover:bg-neutral-50"
                  >
                    Set All Out of Stock
                  </button>
                </div>
              </div>

              <div className="bg-white border border-[var(--color-border)] rounded-lg overflow-x-auto">
                <table className="w-full min-w-[540px] text-left border-collapse">
                  <thead>
                    <tr className="bg-neutral-50 text-[11px] font-bold tracking-[1px] uppercase text-neutral-500">
                      <th className="p-3 border-b">Color</th>
                        <th className="p-3 border-b">Size</th>
                        <th className="p-3 border-b">Stock Qty</th>
                        <th className="p-3 border-b">SKU (Optional)</th>
                        <th className="p-3 border-b">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {(() => {
                        const colorList = parseColorList(form.colors);
                        const sizeList = form.sizes.length > 0 ? form.sizes : ["Free Size"];
                        const colors = colorList.length > 0 ? colorList : [""];

                        const rows = [];
                        for (const c of colors) {
                          for (const s of sizeList) {
                            rows.push({ color: c, size: s });
                          }
                        }

                        if (rows.length === 0) return (
                          <tr>
                            <td colSpan={5} className="p-4 text-center text-[13px] text-neutral-500">
                              Please add at least one color or size to track inventory.
                            </td>
                          </tr>
                        );

                        return rows.map(({ color, size }) => {
                          const key = `${color}-${size}`;
                          const colorLower = color.toLowerCase();
                          let invIndex = form.inventory.findIndex(
                            (i) => i.size === size && (i.color || "").trim().toLowerCase() === colorLower
                          );
                          if (invIndex < 0 && colors.length === 1) {
                            invIndex = form.inventory.findIndex(
                              (i) => i.size === size && !(i.color || "").trim()
                            );
                          }
                          const currentStock = invIndex >= 0 ? form.inventory[invIndex].stock : "0";
                          const currentSku = invIndex >= 0 ? form.inventory[invIndex].sku : "";
                          const stockNum = Number(currentStock) || 0;
                          const lowThreshold = Number(form.lowStockThreshold) || 5;

                          let statusColor = "bg-emerald-100 text-emerald-800";
                          let statusText = "In Stock";
                          if (stockNum === 0) {
                            statusColor = "bg-red-100 text-red-800";
                            statusText = "Out of Stock";
                          } else if (stockNum <= lowThreshold) {
                            statusColor = "bg-amber-100 text-amber-800";
                            statusText = "Low Stock";
                          }

                          return (
                            <tr key={key}>
                              <td className="p-3 font-medium text-[14px] text-gray-700">{color || "-"}</td>
                              <td className="p-3 font-medium text-[14px]">{size}</td>
                              <td className="p-3 max-w-[120px]">
                                <input
                                  type="number"
                                  min="0"
                                  value={currentStock}
                                  onChange={(e) => {
                                    const newInventory = [...form.inventory];
                                    if (invIndex >= 0) {
                                      newInventory[invIndex] = {
                                        ...newInventory[invIndex],
                                        color,
                                        stock: e.target.value,
                                      };
                                    } else {
                                      newInventory.push({ size, color, stock: e.target.value, sku: "" });
                                    }
                                    set("inventory", newInventory);
                                  }}
                                  className="w-full border border-[var(--color-border)] rounded px-2 py-1.5 text-[14px]"
                                />
                              </td>
                              <td className="p-3">
                                <input
                                  type="text"
                                  value={currentSku}
                                  onChange={(e) => {
                                    const newInventory = [...form.inventory];
                                    if (invIndex >= 0) {
                                      newInventory[invIndex] = {
                                        ...newInventory[invIndex],
                                        color,
                                        sku: e.target.value,
                                      };
                                    } else {
                                      newInventory.push({ size, color, stock: "0", sku: e.target.value });
                                    }
                                    set("inventory", newInventory);
                                  }}
                                  className="w-full border border-[var(--color-border)] rounded px-2 py-1.5 text-[14px]"
                                  placeholder={`DH-${form.slug || 'sku'}-${color ? color + '-' : ''}${size}`}
                                />
                              </td>
                              <td className="p-3">
                                <span className={`inline-flex px-2 py-0.5 text-[11px] font-medium rounded ${statusColor}`}>
                                  {statusText}
                                </span>
                              </td>
                            </tr>
                          );
                        });
                      })()}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        <section className="grid md:grid-cols-2 gap-5">
          <div>
            <AdminInput
              label="Name *"
              required
              value={form.name}
              onChange={(e) => {
                const name = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  name,
                  slug: prev.slug && isEdit ? prev.slug : slugify(name),
                }));
              }}
              maxLength={80}
            />
            <CharCounter current={form.name.length} max={80} recommended={60} />
          </div>
          <AdminInput
            label="Slug"
            value={form.slug}
            onChange={(e) => set("slug", e.target.value)}
          />
          <div className="col-span-full grid md:grid-cols-3 gap-5">
            <AdminInput
              label="Price (₹) *"
              type="number"
              min={0}
              required
              value={form.price}
              onChange={(e) => set("price", e.target.value)}
            />
            <AdminInput
              label="Sale price (₹)"
              type="number"
              min={0}
              value={form.salePrice}
              onChange={(e) => set("salePrice", e.target.value)}
            />
            <AdminInput
              label="Cost price (₹) — Internal"
              type="number"
              min={0}
              value={form.costPrice}
              onChange={(e) => set("costPrice", e.target.value)}
              placeholder="Making / purchase cost"
            />
          </div>
          <div className="col-span-full bg-neutral-50 border border-neutral-200/80 rounded-xl p-3.5 -mt-2">
            <label className="flex items-start sm:items-center gap-2.5 text-[13px] font-medium text-gray-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.showSaleBadge}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setForm((prev) => ({
                    ...prev,
                    showSaleBadge: checked,
                    tags: checked
                      ? (prev.tags.includes("Sale") ? prev.tags : [...prev.tags, "Sale"])
                      : prev.tags.filter((t) => t.toLowerCase() !== "sale"),
                  }));
                }}
                className="accent-black w-4 h-4 rounded cursor-pointer mt-0.5 sm:mt-0"
              />
              <div>
                <span className="font-semibold text-neutral-900">Show "SALE" tag on product image</span>
                <span className="block text-[11px] text-neutral-500 font-normal mt-0.5">
                  Optional — If enabled, a white "SALE" tag is displayed on the product card. Keep unchecked to hide it even when a discount price is set.
                </span>
              </div>
            </label>
          </div>
          <AdminInput
            label="HSN code"
            value={form.hsn}
            onChange={(e) => set("hsn", e.target.value)}
            placeholder="6104"
          />
          <AdminSelect
            label="GST rate (inclusive)"
            value={form.gstRate}
            onChange={(e) => set("gstRate", e.target.value)}
          >
            <option value="0">0%</option>
            <option value="5">5%</option>
            <option value="12">12%</option>
            <option value="18">18%</option>
            <option value="28">28%</option>
          </AdminSelect>
          <AdminSelect
            label="Collection *"
            required
            value={form.collectionId}
            onChange={async (e) => {
              if (e.target.value === "CREATE_NEW") {
                const name = window.prompt("Enter new collection name:");
                if (!name?.trim()) {
                  set("collectionId", "");
                  return;
                }
                try {
                  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
                  const res = await adminFetch<{ collection: Collection }>("/api/collections", {
                    method: "POST",
                    body: JSON.stringify({ name: name.trim(), slug, isActive: true })
                  });
                  setCollections(prev => [...prev, res.collection]);
                  set("collectionId", res.collection.id);
                  show("Collection created!", "success");
                } catch (err: any) {
                  show(err.message || "Failed to create collection", "error");
                  set("collectionId", "");
                }
              } else {
                set("collectionId", e.target.value);
              }
            }}
          >
            <option value="">Select collection</option>
            <option value="CREATE_NEW">+ Create new collection...</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </AdminSelect>
          <AdminInput
            label="Bought last 7 days"
            type="number"
            min={0}
            value={form.boughtLast7Days}
            onChange={(e) => set("boughtLast7Days", e.target.value)}
          />
        </section>

        <div>
          <AdminTextarea
            label="Description"
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
            maxLength={5000}
          />
          <CharCounter current={form.description.length} max={5000} />
        </div>

        <section className="space-y-6 border border-[var(--color-border)] rounded-xl p-5 bg-neutral-50/50">
          <div>
            <p className="text-[12px] tracking-[1px] uppercase text-neutral-500 mb-1">
              Product media
            </p>
            <p className="text-[12px] text-neutral-400 mb-4">
              Files are compressed in the browser at high quality (~92%) before upload — smaller files, sharp photos.
            </p>
            <ImageUploader
              label="Main image *"
              value={form.image}
              onChange={(url) => set("image", url)}
            />
            <div className="mt-3">
              <AdminInput
                label="Or paste main image URL"
                placeholder="https://… or /images/…"
                value={form.image}
                onChange={(e) => set("image", e.target.value)}
              />
            </div>
          </div>

          <div>
            <ImageUploader
              label="Gallery images"
              multiple
              onChange={() => {}}
              onAdd={(url) => {
                setForm((prev) => ({
                  ...prev,
                  images: prev.images
                    ? `${prev.images}\n${url}`
                    : url,
                }));
              }}
            />
            {form.images.trim() && (
              <div className="flex flex-wrap gap-2 mt-3">
                {form.images
                  .split("\n")
                  .map((s) => s.trim())
                  .filter(Boolean)
                  .map((url) => (
                    <div
                      key={url}
                      className="relative w-16 h-16 rounded-lg overflow-hidden border bg-white"
                    >
                      <Image
                        src={url}
                        alt=""
                        fill
                        className="object-cover"
                        sizes="64px"
                      />
                      <button
                        type="button"
                        className="absolute top-0.5 right-0.5 bg-black/70 text-white p-0.5 rounded"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            images: prev.images
                              .split("\n")
                              .map((s) => s.trim())
                              .filter((u) => u && u !== url)
                              .join("\n"),
                          }))
                        }
                        aria-label="Remove gallery image"
                      >
                        <FiX className="text-xs" />
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </section>

                  <div className="col-span-1 md:col-span-2 mt-4 border-t border-[var(--color-border)] pt-8 mb-4">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[14px] font-bold tracking-[1px] uppercase text-gray-700">Special Offers</h3>
              <AdminButton type="button" variant="secondary" onClick={() => setForm(f => ({ ...f, offers: [...(f.offers || []), { title: "", description: "", code: "" }] }))}>
                + Add Offer
              </AdminButton>
            </div>
            
            <div className="space-y-4">
              {(form.offers || []).map((offer, idx) => (
                <div key={idx} className="flex gap-4 items-start bg-gray-50 p-4 rounded-xl border border-gray-100 relative">
                  <div className="flex-1 grid md:grid-cols-3 gap-4">
                    <AdminInput label="Offer Title *" placeholder="e.g. Welcome Discount" value={offer.title} onChange={e => {
                      const newOffers = [...form.offers];
                      newOffers[idx].title = e.target.value;
                      set("offers", newOffers as any);
                    }} />
                    <AdminInput label="Description *" placeholder="e.g. 10% off your first order" value={offer.description} onChange={e => {
                      const newOffers = [...form.offers];
                      newOffers[idx].description = e.target.value;
                      set("offers", newOffers as any);
                    }} />
                    <AdminInput label="Coupon Code (Optional)" placeholder="e.g. WELCOME10" value={offer.code} onChange={e => {
                      const newOffers = [...form.offers];
                      newOffers[idx].code = e.target.value;
                      set("offers", newOffers as any);
                    }} />
                  </div>
                  <button type="button" onClick={() => {
                    const newOffers = [...form.offers];
                    newOffers.splice(idx, 1);
                    set("offers", newOffers as any);
                  }} className="text-red-500 hover:bg-red-50 p-2 rounded-lg mt-6 bg-white shadow-sm border border-red-100">
                    <FiX size={18} />
                  </button>
                </div>
              ))}
              {(!form.offers || form.offers.length === 0) && (
                <p className="text-[13px] text-gray-500 italic p-4 bg-gray-50 rounded-lg text-center border border-dashed border-gray-200">No special offers added yet. Click "+ Add Offer" to create one.</p>
              )}
            </div>
          </div>

          <AdminTextarea
            label="Video URLs (one per line)"
          value={form.videoUrls}
          onChange={(e) => set("videoUrls", e.target.value)}
        />

        <div>
          <p className="text-[12px] tracking-[1px] uppercase text-neutral-500 mb-3">
            Tags
          </p>
          <div className="flex flex-wrap gap-2 mb-3">
            {Array.from(new Set([...PRODUCT_TAG_OPTIONS, ...form.tags])).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => toggleTag(tag)}
                className={`px-3 py-1.5 text-[12px] rounded-lg border transition-colors ${
                  form.tags.includes(tag)
                    ? "bg-black text-white border-black"
                    : "bg-white border-[var(--color-border)] hover:border-black text-gray-500"
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
          <div className="flex gap-2 max-w-[300px]">
            <AdminInput 
              label="" 
              placeholder="Add custom tag..." 
              value={newTag} 
              onChange={e => setNewTag(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (newTag.trim() && !form.tags.includes(newTag.trim())) {
                    toggleTag(newTag.trim());
                  }
                  setNewTag("");
                }
              }}
            />
            <button 
              type="button" 
              onClick={() => {
                if (newTag.trim() && !form.tags.includes(newTag.trim())) {
                  toggleTag(newTag.trim());
                }
                setNewTag("");
              }}
              className="px-4 py-2 bg-gray-100 rounded-lg text-sm font-medium hover:bg-gray-200 h-[42px] mt-[6px]"
            >
              Add
            </button>
          </div>
        </div>



        <section className="grid md:grid-cols-2 gap-5">
          <div>
            <AdminInput
              label="SEO title"
              value={form.seoTitle}
              onChange={(e) => set("seoTitle", e.target.value)}
              maxLength={70}
            />
            <CharCounter current={form.seoTitle.length} max={70} recommended={60} />
          </div>
          <div>
            <AdminTextarea
              label="SEO description"
              value={form.seoDescription}
              onChange={(e) => set("seoDescription", e.target.value)}
              maxLength={200}
            />
            <CharCounter current={form.seoDescription.length} max={200} recommended={160} />
          </div>
          <GooglePreview 
            title={form.seoTitle || form.name} 
            description={form.seoDescription || form.description} 
            slug={form.slug} 
          />
        </section>

        <div className="border border-[var(--color-border)] rounded-xl p-5 bg-neutral-50/50 space-y-5">
          <div>
            <h3 className="text-[13px] font-bold tracking-[1px] uppercase text-neutral-800">Payment & COD Settings</h3>
            <p className="text-[12px] text-neutral-500 mt-0.5">Manage Full Cash on Delivery and Partial COD independently for this product.</p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            {/* Full COD Checkbox Card */}
            <div className={`p-4 rounded-xl border transition-all ${form.codAvailable ? "bg-white border-neutral-300 shadow-sm" : "bg-neutral-50 border-neutral-200 opacity-80"}`}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.codAvailable}
                  onChange={(e) => set("codAvailable", e.target.checked)}
                  className="accent-black w-4 h-4 mt-0.5"
                />
                <div>
                  <span className="text-[14px] font-bold text-neutral-900 block">Full COD (Zero Advance)</span>
                  <span className="text-[12px] text-neutral-500 leading-snug block mt-0.5">
                    Allow customers to place regular Cash on Delivery orders without paying an advance.
                  </span>
                </div>
              </label>
            </div>

            {/* Partial COD Checkbox Card */}
            <div className={`p-4 rounded-xl border transition-all ${form.isPartialCOD ? "bg-white border-blue-300 shadow-sm ring-1 ring-blue-200" : "bg-neutral-50 border-neutral-200 opacity-80"}`}>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isPartialCOD}
                  onChange={(e) => set("isPartialCOD", e.target.checked)}
                  className="accent-black w-4 h-4 mt-0.5"
                />
                <div>
                  <span className="text-[14px] font-bold text-neutral-900 block">Partial COD (Advance Required)</span>
                  <span className="text-[12px] text-neutral-500 leading-snug block mt-0.5">
                    Require customers to pay a fixed advance online and the remainder on delivery.
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* Advance Amount field if Partial COD is enabled */}
          {form.isPartialCOD && (
            <div className="p-4 border border-blue-200 bg-blue-50/60 rounded-xl space-y-2">
              <label className="block text-[12px] font-bold text-blue-950 uppercase tracking-wider">
                Advance Payment Amount (₹) *
              </label>
              <div className="relative max-w-xs">
                <span className="absolute left-3 top-2.5 text-neutral-500 text-[14px] font-medium">₹</span>
                <input
                  type="number"
                  min="1"
                  value={form.partialCODAdvance}
                  onChange={(e) => set("partialCODAdvance", e.target.value)}
                  placeholder="e.g. 500"
                  className="w-full pl-8 pr-3 py-2 text-[14px] font-semibold border border-blue-300 rounded-lg focus:border-black outline-none bg-white"
                />
              </div>
              <p className="text-[11px] text-blue-800">
                Customer will pay this advance online at checkout to confirm their COD order.
              </p>
            </div>
          )}

          {/* Status summary banner */}
          <div className="text-[12px] px-3.5 py-2.5 rounded-lg border flex items-center gap-2 bg-white">
            <span className="font-semibold text-neutral-700">Checkout Behavior:</span>
            {form.codAvailable && form.isPartialCOD ? (
              <span className="text-blue-700 font-medium">Both Full COD and Partial COD (₹{form.partialCODAdvance || 0} advance) will be available at checkout.</span>
            ) : form.isPartialCOD && !form.codAvailable ? (
              <span className="text-amber-800 font-medium">Full COD is disabled. Customers must pay ₹{form.partialCODAdvance || 0} advance to order with COD (or pay full online).</span>
            ) : form.codAvailable && !form.isPartialCOD ? (
              <span className="text-emerald-700 font-medium">Full Cash on Delivery is allowed without any advance payment.</span>
            ) : (
              <span className="text-red-700 font-medium">All COD is disabled. Only Prepaid online payment is accepted.</span>
            )}
          </div>

          {/* Active on storefront */}
          <div className="pt-2 border-t border-neutral-200">
            <label className="flex items-center gap-2.5 text-[14px] cursor-pointer">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => set("isActive", e.target.checked)}
                className="accent-black w-4 h-4"
              />
              <span className="font-medium text-neutral-900">Active on storefront</span>
              <span className="text-[12px] text-neutral-500">(uncheck to hide this product from customers)</span>
            </label>
          </div>
        </div>

        <div className="flex gap-3 pt-2 border-t border-[var(--color-border)]">
          <AdminButton type="submit" disabled={saving}>
            {saving ? "Saving…" : isEdit ? "Save changes" : "Create product"}
          </AdminButton>
          <Link href="/admin/products">
            <AdminButton type="button" variant="ghost">
              Cancel
            </AdminButton>
          </Link>
        </div>
      </form>
    </div>
  );
}
