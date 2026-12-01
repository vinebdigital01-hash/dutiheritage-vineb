"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminFetch, AdminApiError } from "@/lib/admin-api";
import {
  PageHeader,
  AdminButton,
  AdminSelect,
  Badge,
  EmptyState,
  useToast,
  AdminInput,
  AdminTextarea,
} from "@/components/admin/ui";
import type { ReviewDTO } from "@/lib/reviews";
import Papa from "papaparse";
import { useConfirm } from "@/components/ConfirmDialog";
import { ImageUploader } from "@/components/admin/ImageUploader";
import Image from "next/image";

type StatusFilter = "all" | "pending" | "approved" | "rejected";

export default function AdminReviewsPage() {
  const { show, Toast } = useToast();
  const { confirm, ConfirmDialog } = useConfirm();
  const [reviews, setReviews] = useState<ReviewDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<StatusFilter>("pending");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Marketing Review State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [form, setForm] = useState({
    productId: "",
    userName: "",
    rating: 5,
    comment: "",
    createdAt: "",
    images: [] as string[],
  });
  const [submitting, setSubmitting] = useState(false);

  // Edit Existing Review State
  const [editingReview, setEditingReview] = useState<ReviewDTO | null>(null);
  const [editForm, setEditForm] = useState({
    userName: "",
    rating: 5,
    comment: "",
    createdAt: "",
    images: [] as string[],
    status: "approved" as ReviewDTO["status"],
    isVerifiedPurchase: true,
  });
  const [updatingReview, setUpdatingReview] = useState(false);

  const openEditModal = (r: ReviewDTO) => {
    setEditingReview(r);
    let dt = "";
    if (r.createdAt) {
      const d = new Date(r.createdAt);
      if (!isNaN(d.getTime())) {
        const pad = (n: number) => String(n).padStart(2, "0");
        dt = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      }
    }
    setEditForm({
      userName: r.userName || "",
      rating: r.rating || 5,
      comment: r.comment || "",
      createdAt: dt,
      images: Array.isArray(r.images) ? [...r.images] : [],
      status: r.status || "approved",
      isVerifiedPurchase: Boolean(r.isVerifiedPurchase),
    });
  };

  const submitEditReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReview) return;
    if (!editForm.userName.trim()) {
      show("Customer name is required", "error");
      return;
    }
    setUpdatingReview(true);
    try {
      await adminFetch(`/api/reviews/${editingReview.id}`, {
        method: "PUT",
        body: JSON.stringify({
          userName: editForm.userName.trim(),
          rating: editForm.rating,
          comment: editForm.comment.trim(),
          status: editForm.status,
          createdAt: editForm.createdAt ? new Date(editForm.createdAt).toISOString() : undefined,
          images: editForm.images,
          isVerifiedPurchase: editForm.isVerifiedPurchase,
        }),
      });
      show("Review updated successfully!");
      setEditingReview(null);
      await load();
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Failed to update review", "error");
    } finally {
      setUpdatingReview(false);
    }
  };

  const load = async (status: StatusFilter = filter) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ all: "1" });
      if (status !== "all") qs.set("status", status);
      const data = await adminFetch<{ reviews: ReviewDTO[] }>(
        `/api/reviews?${qs.toString()}`
      );
      setReviews(data.reviews || []);
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Failed to load", "error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const setStatus = async (id: string, status: ReviewDTO["status"]) => {
    if (!(await confirm({ title: "Update review", description: `Change status to ${status}?`, confirmText: "Update" }))) return;
    setBusyId(id);
    try {
      await adminFetch(`/api/reviews/${id}`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      });
      show(
        status === "approved"
          ? "Review approved"
          : status === "rejected"
            ? "Review rejected"
            : "Moved to pending"
      );
      await load();
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Update failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    if (!(await confirm({ title: "Delete review", description: "Delete this review permanently?", confirmText: "Delete", confirmStyle: "danger" }))) return;
    setBusyId(id);
    try {
      await adminFetch(`/api/reviews/${id}`, { method: "DELETE" });
      show("Review deleted");
      await load();
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Delete failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const badgeTone = (s: string) => {
    if (s === "approved") return "success" as const;
    if (s === "rejected") return "danger" as const;
    return "warning" as const;
  };

  const openModal = async () => {
    setIsModalOpen(true);
    if (products.length === 0) {
      try {
        const data = await adminFetch<{ products: { id: string; name: string }[] }>("/api/products?all=1");
        setProducts(data.products || []);
        if (data.products?.length > 0) {
          setForm(prev => ({ ...prev, productId: data.products[0].id }));
        }
      } catch (e) {
        show("Failed to load products", "error");
      }
    }
  };

  const submitMarketingReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.productId || !form.userName || !form.comment) {
      show("Please fill all fields", "error");
      return;
    }
    setSubmitting(true);
    try {
      await adminFetch("/api/reviews", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          isMarketing: true,
        }),
      });
      show("Marketing review published!");
      setIsModalOpen(false);
      setForm({
        productId: products[0]?.id || "",
        userName: "",
        rating: 5,
        comment: "",
        createdAt: "",
        images: [],
      });
      load();
    } catch (e) {
      show(e instanceof AdminApiError ? e.message : "Failed to add review", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const downloadTemplate = async () => {
    try {
      const data = await adminFetch<{ products: { id: string; name: string }[] }>("/api/products?all=1");
      const templateData = data.products.map(p => ({
        productId: p.id,
        productName: p.name,
        userName: "Priya Sharma",
        rating: "5",
        comment: "Amazing product! highly recommended.",
        date: "2026-08-15"
      }));
      
      const csv = Papa.unparse(templateData);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "reviews_template.csv";
      link.click();
    } catch (e) {
      show("Failed to generate template", "error");
    }
  };

  const handleBulkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!(await confirm({ title: "Upload reviews CSV", description: "Reviews will be immediately approved and published.", confirmText: "Upload" }))) {
      e.target.value = "";
      return;
    }

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        try {
          const res = await adminFetch<{ success: boolean; count: number; message: string }>("/api/reviews/bulk", {
            method: "POST",
            body: JSON.stringify({ reviews: results.data }),
          });
          show(res.message);
          load();
        } catch (err) {
          show(err instanceof AdminApiError ? err.message : "Bulk upload failed", "error");
        }
        e.target.value = "";
      },
      error: () => {
        show("Failed to parse CSV file", "error");
        e.target.value = "";
      }
    });
  };

  return (
    <div>
      {Toast}
      {ConfirmDialog}
      <PageHeader
        title="Reviews"
        subtitle="New reviews wait here until you allow them on the product page"
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <AdminSelect
              value={filter}
              onChange={(e) => setFilter(e.target.value as StatusFilter)}
              className="min-w-[160px]"
            >
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="all">All</option>
            </AdminSelect>
            <AdminButton variant="secondary" onClick={downloadTemplate}>
              Download CSV
            </AdminButton>
            <label className="cursor-pointer">
              <input
                type="file"
                accept=".csv"
                className="hidden"
                onChange={handleBulkUpload}
              />
              <span className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[12px] tracking-[1.5px] uppercase font-medium transition-colors bg-white border border-black hover:bg-neutral-50 rounded-lg">
                Upload CSV
              </span>
            </label>
            <AdminButton onClick={openModal}>Add Review</AdminButton>
          </div>
        }
      />

      {loading ? (
        <p className="text-[13px] text-[var(--color-text-muted)] animate-pulse">
          Loading reviews…
        </p>
      ) : reviews.length === 0 ? (
        <EmptyState
          title="No reviews"
          description={
            filter === "pending"
              ? "Nothing waiting for moderation."
              : "No reviews match this filter."
          }
        />
      ) : (
        <ul className="flex flex-col gap-4">
          {reviews.map((r) => (
            <li
              key={r.id}
              className="bg-white border border-[var(--color-border)] rounded-xl p-5 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <p className="text-[14px] font-medium">{r.userName}</p>
                    <Badge tone={badgeTone(r.status)}>{r.status}</Badge>
                    {r.isVerifiedPurchase && (
                      <Badge tone="neutral">Verified</Badge>
                    )}
                  </div>
                  <p className="text-[12px] text-[var(--color-text-muted)]">
                    {"★".repeat(r.rating)}
                    {"☆".repeat(5 - r.rating)}
                    {r.createdAt
                      ? ` · ${new Date(r.createdAt).toLocaleString("en-IN")}`
                      : ""}
                  </p>
                  <p className="text-[12px] text-[var(--color-text-muted)] mt-1">
                    Product{" "}
                    <code className="text-[11px] bg-neutral-100 px-1 rounded">
                      {r.productId}
                    </code>
                    {" · "}
                    <Link
                      href={`/admin/products/${r.productId}/edit`}
                      className="underline underline-offset-2"
                    >
                      Edit product
                    </Link>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <AdminButton
                    variant="secondary"
                    disabled={busyId === r.id}
                    onClick={() => openEditModal(r)}
                  >
                    Edit
                  </AdminButton>
                  {r.status !== "approved" && (
                    <AdminButton
                      disabled={busyId === r.id}
                      onClick={() => setStatus(r.id, "approved")}
                    >
                      Approve
                    </AdminButton>
                  )}
                  {r.status !== "rejected" && (
                    <AdminButton
                      variant="secondary"
                      disabled={busyId === r.id}
                      onClick={() => setStatus(r.id, "rejected")}
                    >
                      Reject
                    </AdminButton>
                  )}
                  {r.status !== "pending" && (
                    <AdminButton
                      variant="ghost"
                      disabled={busyId === r.id}
                      onClick={() => setStatus(r.id, "pending")}
                    >
                      Pending
                    </AdminButton>
                  )}
                  <AdminButton
                    variant="danger"
                    disabled={busyId === r.id}
                    onClick={() => remove(r.id)}
                  >
                    Delete
                  </AdminButton>
                </div>
              </div>
              {r.comment ? (
                <p className="text-[14px] leading-relaxed whitespace-pre-wrap">
                  {r.comment}
                </p>
              ) : (
                <p className="text-[13px] text-[var(--color-text-muted)] italic">
                  No written comment
                </p>
              )}
              {r.images && r.images.length > 0 ? (
                <div className="flex flex-wrap gap-2 mt-3">
                  {r.images.map((src) => (
                    <a
                      key={src}
                      href={src}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="relative w-14 h-16 border border-[var(--color-border)] overflow-hidden"
                    >
                      <Image src={src} alt="" fill className="object-cover" sizes="56px" />
                    </a>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {/* Marketing Review Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-5 border-b border-gray-100 flex justify-between items-center">
              <h2 className="text-lg font-medium">Add Marketing Review</h2>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-black">
                ✕
              </button>
            </div>
            <form onSubmit={submitMarketingReview} className="p-5 space-y-4">
              <AdminSelect
                label="Product"
                value={form.productId}
                onChange={(e) => setForm({ ...form, productId: e.target.value })}
                required
              >
                {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </AdminSelect>
              
              <AdminInput
                label="Customer Name"
                placeholder="e.g. Priya Sharma"
                value={form.userName}
                onChange={(e) => setForm({ ...form, userName: e.target.value })}
                required
              />

              <AdminSelect
                label="Rating"
                value={form.rating.toString()}
                onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })}
                required
              >
                <option value="5">5 Stars</option>
                <option value="4">4 Stars</option>
                <option value="3">3 Stars</option>
                <option value="2">2 Stars</option>
                <option value="1">1 Star</option>
              </AdminSelect>

              <AdminTextarea
                label="Review Comment"
                placeholder="Write the review here..."
                value={form.comment}
                onChange={(e) => setForm({ ...form, comment: e.target.value })}
                required
              />

              <AdminInput
                type="datetime-local"
                label="Review Date (Optional)"
                value={form.createdAt}
                onChange={(e) => setForm({ ...form, createdAt: e.target.value })}
                placeholder="Leave empty for current time"
              />

              <div>
                <p className="text-[12px] tracking-[1px] uppercase text-neutral-500 mb-2">
                  Photos (optional, up to 5)
                </p>
                {form.images.length > 0 ? (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {form.images.map((src) => (
                      <div key={src} className="relative w-14 h-16 border">
                        <Image src={src} alt="" fill className="object-cover" sizes="56px" />
                        <button
                          type="button"
                          className="absolute -top-1 -right-1 bg-black text-white w-5 h-5 text-[10px] rounded-full"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              images: f.images.filter((u) => u !== src),
                            }))
                          }
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
                {form.images.length < 5 ? (
                  <ImageUploader
                    label="Add review photo"
                    folder="dutiheritage/reviews"
                    onChange={() => {}}
                    multiple
                    onAdd={(url) =>
                      setForm((f) => ({
                        ...f,
                        images: [...f.images, url].slice(0, 5),
                      }))
                    }
                  />
                ) : null}
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <AdminButton variant="ghost" onClick={() => setIsModalOpen(false)}>
                  Cancel
                </AdminButton>
                <AdminButton type="submit" disabled={submitting}>
                  {submitting ? "Publishing..." : "Publish Review"}
                </AdminButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Review Modal */}
      {editingReview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-gray-100 flex justify-between items-center sticky top-0 bg-white z-10">
              <div>
                <h2 className="text-lg font-bold">Edit Review</h2>
                <p className="text-[12px] text-gray-500">Update rating, comment, photos & custom date/time</p>
              </div>
              <button 
                onClick={() => setEditingReview(null)} 
                className="text-gray-400 hover:text-black p-1 text-lg font-bold"
              >
                ✕
              </button>
            </div>
            <form onSubmit={submitEditReview} className="p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <AdminInput
                  label="Customer Name"
                  placeholder="e.g. Priya Sharma"
                  value={editForm.userName}
                  onChange={(e) => setEditForm({ ...editForm, userName: e.target.value })}
                  required
                />

                <AdminSelect
                  label="Rating"
                  value={editForm.rating.toString()}
                  onChange={(e) => setEditForm({ ...editForm, rating: Number(e.target.value) })}
                  required
                >
                  <option value="5">5 Stars ★★★★★</option>
                  <option value="4">4 Stars ★★★★☆</option>
                  <option value="3">3 Stars ★★★☆☆</option>
                  <option value="2">2 Stars ★★☆☆☆</option>
                  <option value="1">1 Star ★☆☆☆☆</option>
                </AdminSelect>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <AdminSelect
                  label="Status"
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value as ReviewDTO["status"] })}
                  required
                >
                  <option value="approved">Approved (Public)</option>
                  <option value="pending">Pending (Hidden)</option>
                  <option value="rejected">Rejected (Hidden)</option>
                </AdminSelect>

                <div>
                  <AdminInput
                    type="datetime-local"
                    label="Review Date & Time"
                    value={editForm.createdAt}
                    onChange={(e) => setEditForm({ ...editForm, createdAt: e.target.value })}
                  />
                  <p className="text-[11px] text-gray-400 mt-1">Select date & time of your choice</p>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-[13px] text-gray-700 font-medium">
                <input
                  type="checkbox"
                  checked={editForm.isVerifiedPurchase}
                  onChange={(e) => setEditForm({ ...editForm, isVerifiedPurchase: e.target.checked })}
                  className="w-4 h-4 rounded border-gray-300 text-black focus:ring-black"
                />
                Verified Purchase Badge
              </label>

              <AdminTextarea
                label="Review Comment"
                placeholder="Write or edit customer review here..."
                value={editForm.comment}
                onChange={(e) => setEditForm({ ...editForm, comment: e.target.value })}
                rows={4}
              />

              <div>
                <div className="flex justify-between items-center mb-2">
                  <p className="text-[12px] tracking-[1px] uppercase text-neutral-500 font-semibold">
                    Review Photos ({editForm.images.length}/5)
                  </p>
                  {editForm.images.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setEditForm({ ...editForm, images: [] })}
                      className="text-[11px] text-red-500 hover:underline"
                    >
                      Clear all photos
                    </button>
                  )}
                </div>

                {editForm.images.length > 0 ? (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {editForm.images.map((src, idx) => (
                      <div key={idx} className="relative w-16 h-20 border rounded-lg overflow-hidden bg-neutral-50 shadow-sm">
                        <Image src={src} alt="" fill className="object-cover" sizes="64px" />
                        <button
                          type="button"
                          className="absolute top-1 right-1 bg-black/80 text-white w-5 h-5 text-[11px] rounded-full flex items-center justify-center hover:bg-black transition-colors"
                          onClick={() =>
                            setEditForm((f) => ({
                              ...f,
                              images: f.images.filter((_, i) => i !== idx),
                            }))
                          }
                          title="Remove photo"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {editForm.images.length < 5 && (
                  <ImageUploader
                    label="Upload / Add photo"
                    folder="dutiheritage/reviews"
                    onChange={() => {}}
                    multiple
                    onAdd={(url) =>
                      setEditForm((f) => ({
                        ...f,
                        images: [...f.images, url].slice(0, 5),
                      }))
                    }
                  />
                )}
              </div>

              <div className="pt-3 border-t flex justify-end gap-2">
                <AdminButton variant="ghost" onClick={() => setEditingReview(null)}>
                  Cancel
                </AdminButton>
                <AdminButton type="submit" disabled={updatingReview}>
                  {updatingReview ? "Saving Changes…" : "Update Review"}
                </AdminButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
