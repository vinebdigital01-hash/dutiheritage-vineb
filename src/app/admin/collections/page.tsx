"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  FiCheck,
  FiCheckCircle,
  FiEdit2,
  FiExternalLink,
  FiEyeOff,
  FiFolder,
  FiPlus,
  FiSearch,
  FiTrash2,
  FiX,
} from "react-icons/fi";
import { adminFetch, AdminApiError } from "@/lib/admin-api";
import {
  AdminButton,
  AdminInput,
  Badge,
  EmptyState,
  useToast,
} from "@/components/admin/ui";
import { useConfirm } from "@/components/ConfirmDialog";
import type { Collection } from "@/types";

type AdminCollection = Collection & { isActive?: boolean };
type StatusFilter = "all" | "active" | "inactive";

function cleanSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function AdminCollectionsPage() {
  const { show, Toast } = useToast();
  const { confirm, ConfirmDialog } = useConfirm();

  const [collections, setCollections] = useState<AdminCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [saving, setSaving] = useState(false);

  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await adminFetch<{ collections: AdminCollection[] }>("/api/collections?all=1");
      setCollections(data.collections || []);
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Failed to load collections", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    adminFetch<{ collections: AdminCollection[] }>("/api/collections?all=1")
      .then((data) => {
        if (active) setCollections(data.collections || []);
      })
      .catch((e) => {
        if (active) show(e instanceof AdminApiError ? e.message : "Failed to load collections", "error");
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
    for (const c of collections) {
      if (c.isActive === false) inactive += 1;
      else active += 1;
    }
    return { all: collections.length, active, inactive };
  }, [collections]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return collections.filter((c) => {
      if (statusFilter === "active" && c.isActive === false) return false;
      if (statusFilter === "inactive" && c.isActive !== false) return false;
      if (!term) return true;
      return (
        c.name.toLowerCase().includes(term) ||
        c.slug.toLowerCase().includes(term)
      );
    });
  }, [collections, q, statusFilter]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (
      !(await confirm({
        title: "Create collection",
        description: `Create "${name.trim()}" collection?`,
        confirmText: "Create",
      }))
    ) {
      return;
    }
    setSaving(true);
    try {
      await adminFetch("/api/collections", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim() ? cleanSlug(slug) : undefined,
        }),
      });
      setName("");
      setSlug("");
      show("Collection created");
      await load();
    } catch (err) {
      show(err instanceof AdminApiError ? err.message : "Create failed", "error");
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (id: string) => {
    if (!editName.trim()) {
      show("Collection name cannot be empty", "error");
      return;
    }
    if (
      !(await confirm({
        title: "Save collection",
        description: `Save changes to "${editName.trim()}"?`,
        confirmText: "Save",
      }))
    ) {
      return;
    }
    setBusyId(id);
    try {
      const nextSlug = cleanSlug(editSlug);
      await adminFetch(`/api/collections/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: editName.trim(),
          slug: nextSlug || undefined,
        }),
      });
      setEditId(null);
      show("Collection updated");
      await load();
    } catch (err) {
      show(err instanceof AdminApiError ? err.message : "Update failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const toggleCollectionStatus = async (c: AdminCollection, makeActive: boolean) => {
    const ok = await confirm({
      title: makeActive ? "Activate collection" : "Deactivate collection",
      description: makeActive
        ? `Make "${c.name}" visible in your store again?`
        : `Hide "${c.name}" from the storefront? You can reactivate it anytime.`,
      confirmText: makeActive ? "Activate" : "Deactivate",
      confirmStyle: makeActive ? "primary" : "danger",
    });
    if (!ok) return;

    setBusyId(c.id);
    try {
      await adminFetch(`/api/collections/${c.id}`, {
        method: "PUT",
        body: JSON.stringify({ isActive: makeActive }),
      });
      setCollections((prev) =>
        prev.map((item) =>
          item.id === c.id ? { ...item, isActive: makeActive } : item
        )
      );
      show(makeActive ? "Collection activated" : "Collection deactivated");
    } catch (err) {
      show(err instanceof AdminApiError ? err.message : "Status update failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const hardDeleteCollection = async (c: AdminCollection) => {
    const ok = await confirm({
      title: "Delete collection permanently",
      description: `Permanently delete "${c.name}"? This cannot be undone. (Active products in this collection must be moved or deactivated first.)`,
      confirmText: "Delete forever",
      confirmStyle: "danger",
    });
    if (!ok) return;

    setBusyId(c.id);
    try {
      await adminFetch(`/api/collections/${c.id}?hard=1`, { method: "DELETE" });
      setCollections((prev) => prev.filter((item) => item.id !== c.id));
      if (editId === c.id) setEditId(null);
      show("Collection permanently deleted");
    } catch (err) {
      show(err instanceof AdminApiError ? err.message : "Delete failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const renderActions = (c: AdminCollection, fullWidth = false) => {
    const isBusy = busyId === c.id;
    const isInactive = c.isActive === false;
    const isEditing = editId === c.id;
    const baseBtn =
      "inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium tracking-wide transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap";

    if (isEditing) {
      return (
        <div
          className={`flex items-center gap-2 ${
            fullWidth ? "grid grid-cols-2 w-full pt-3 border-t border-neutral-100" : "justify-end"
          }`}
        >
          <button
            type="button"
            disabled={isBusy}
            onClick={() => saveEdit(c.id)}
            className={`${baseBtn} border-black bg-black text-white hover:bg-neutral-800`}
          >
            <FiCheck className="text-[12px] shrink-0" />
            Save
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => setEditId(null)}
            className={`${baseBtn} border-neutral-200 bg-white text-neutral-600 hover:border-black hover:text-black`}
          >
            <FiX className="text-[12px] shrink-0" />
            Cancel
          </button>
        </div>
      );
    }

    return (
      <div
        className={`flex items-center gap-2 ${
          fullWidth ? "grid grid-cols-3 w-full pt-3 border-t border-neutral-100" : "justify-end"
        }`}
      >
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            setEditId(c.id);
            setEditName(c.name);
            setEditSlug(c.slug || "");
          }}
          className={`${baseBtn} border-neutral-200 bg-white text-neutral-800 hover:border-black hover:text-black`}
        >
          <FiEdit2 className="text-[12px] shrink-0" />
          Edit
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => toggleCollectionStatus(c, isInactive)}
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
          onClick={() => hardDeleteCollection(c)}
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

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-2xl md:text-3xl font-serif tracking-[2px] uppercase text-neutral-900">
            Collections
          </h1>
          <p className="text-[13px] text-[var(--color-text-muted)] mt-1">
            {counts.all} total · {counts.active} active · {counts.inactive} inactive
          </p>
        </div>
      </div>

      {/* Create Collection Form */}
      <form
        onSubmit={create}
        className="bg-white border border-[var(--color-border)] rounded-2xl p-4 md:p-6 shadow-sm grid sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] gap-4 items-end"
      >
        <AdminInput
          label="Collection Name *"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Wedding Collection"
        />
        <AdminInput
          label="Slug (optional)"
          value={slug}
          onChange={(e) => setSlug(e.target.value)}
          placeholder="auto from name"
        />
        <AdminButton
          type="submit"
          disabled={saving}
          className="w-full sm:col-span-2 lg:col-span-1 lg:w-auto whitespace-nowrap"
        >
          <FiPlus className="text-[14px]" />
          {saving ? "Adding…" : "Add collection"}
        </AdminButton>
      </form>

      {/* Main Collections List Card */}
      <div className="bg-white border border-[var(--color-border)] rounded-2xl shadow-sm overflow-hidden">
        {/* Filter Tabs + Search */}
        <div className="p-4 md:px-6 border-b border-[var(--color-border)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 bg-neutral-50/40">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0 no-scrollbar">
            {(
              [
                { id: "all", label: "All", count: counts.all },
                { id: "active", label: "Active", count: counts.active },
                { id: "inactive", label: "Inactive", count: counts.inactive },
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
              aria-label="Search collections"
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

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-14 bg-neutral-100 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No collections found"
              description={
                q || statusFilter !== "all"
                  ? "Try clearing your search query or switching filter tabs."
                  : "Create a collection above, then assign products to it."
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
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            {/* Mobile Cards (< md) */}
            <div className="md:hidden divide-y divide-neutral-100">
              {filtered.map((c) => {
                const isInactive = c.isActive === false;
                const isEditing = editId === c.id;

                return (
                  <div
                    key={c.id}
                    className={`p-4 flex flex-col gap-3 ${
                      isInactive ? "bg-neutral-50/50" : "bg-white"
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-3">
                        <AdminInput
                          label="Name"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          placeholder="Collection name"
                        />
                        <AdminInput
                          label="Slug"
                          value={editSlug}
                          onChange={(e) => setEditSlug(e.target.value)}
                          placeholder="collection-slug"
                        />
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-neutral-100 border border-neutral-200 flex items-center justify-center shrink-0 text-neutral-500">
                            <FiFolder className="text-[16px]" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="font-semibold text-[14px] text-neutral-900 truncate">
                                {c.name}
                              </p>
                              <Link
                                href={`/collections/${c.slug}`}
                                target="_blank"
                                title="View on store"
                                className="text-neutral-400 hover:text-black shrink-0"
                              >
                                <FiExternalLink className="text-[12px]" />
                              </Link>
                            </div>
                            <p className="text-[11px] text-neutral-400 font-mono truncate mt-0.5">
                              /{c.slug}
                            </p>
                            <p className="text-[12px] text-neutral-600 mt-1.5">
                              {c.productCount ?? 0}{" "}
                              {(c.productCount ?? 0) === 1 ? "product" : "products"}
                            </p>
                          </div>
                        </div>

                        <Badge tone={isInactive ? "danger" : "success"}>
                          {isInactive ? "Inactive" : "Active"}
                        </Badge>
                      </div>
                    )}

                    {renderActions(c, true)}
                  </div>
                );
              })}
            </div>

            {/* Desktop & Tablet Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-[13px] border-collapse">
                <thead className="bg-neutral-50/90 text-[11px] tracking-[1.2px] uppercase text-neutral-500 border-b border-[var(--color-border)]">
                  <tr>
                    <th className="pl-6 pr-3 py-3.5 font-semibold">Collection</th>
                    <th className="hidden xl:table-cell px-4 py-3.5 font-semibold">Slug</th>
                    <th className="px-3 xl:px-4 py-3.5 font-semibold whitespace-nowrap">Products</th>
                    <th className="px-3 xl:px-4 py-3.5 font-semibold whitespace-nowrap">Status</th>
                    <th className="pl-3 pr-6 py-3.5 font-semibold text-right whitespace-nowrap">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {filtered.map((c) => {
                    const isInactive = c.isActive === false;
                    const isEditing = editId === c.id;

                    return (
                      <tr
                        key={c.id}
                        className={`transition-colors ${
                          isInactive
                            ? "bg-neutral-50/60 hover:bg-neutral-100/60"
                            : "bg-white hover:bg-neutral-50/70"
                        }`}
                      >
                        <td className="pl-6 pr-3 py-3.5 align-middle max-w-[240px] xl:max-w-[300px]">
                          {isEditing ? (
                            <div className="space-y-2">
                              <input
                                className="border border-neutral-300 bg-white px-2.5 py-1.5 rounded-lg w-full text-[13px] outline-none focus:border-black"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder="Collection name"
                              />
                              <input
                                className="xl:hidden border border-neutral-300 bg-white px-2.5 py-1.5 rounded-lg w-full font-mono text-[12px] outline-none focus:border-black"
                                value={editSlug}
                                onChange={(e) => setEditSlug(e.target.value)}
                                placeholder="collection-slug"
                              />
                            </div>
                          ) : (
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-9 h-9 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center shrink-0 text-neutral-500">
                                <FiFolder className="text-[15px]" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-medium text-[14px] text-neutral-900 truncate">
                                    {c.name}
                                  </span>
                                  <Link
                                    href={`/collections/${c.slug}`}
                                    target="_blank"
                                    title="View on store"
                                    className="text-neutral-400 hover:text-black shrink-0"
                                  >
                                    <FiExternalLink className="text-[11px]" />
                                  </Link>
                                </div>
                                <span className="xl:hidden text-[11px] text-neutral-400 font-mono truncate block mt-0.5">
                                  /{c.slug}
                                </span>
                              </div>
                            </div>
                          )}
                        </td>

                        <td className="hidden xl:table-cell px-4 py-3.5 align-middle font-mono text-[12px] text-neutral-500">
                          {isEditing ? (
                            <input
                              className="border border-neutral-300 bg-white px-2.5 py-1.5 rounded-lg w-full max-w-[220px] font-mono text-[12px] outline-none focus:border-black"
                              value={editSlug}
                              onChange={(e) => setEditSlug(e.target.value)}
                              placeholder="collection-slug"
                            />
                          ) : (
                            <span>/{c.slug}</span>
                          )}
                        </td>

                        <td className="px-3 xl:px-4 py-3.5 align-middle whitespace-nowrap text-neutral-700">
                          {c.productCount ?? 0}
                        </td>

                        <td className="px-3 xl:px-4 py-3.5 align-middle whitespace-nowrap">
                          <Badge tone={isInactive ? "danger" : "success"}>
                            {isInactive ? "Inactive" : "Active"}
                          </Badge>
                        </td>

                        <td className="pl-3 pr-6 py-3.5 align-middle text-right whitespace-nowrap">
                          {renderActions(c, false)}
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
