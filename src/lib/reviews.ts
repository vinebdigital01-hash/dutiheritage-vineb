import { connectDB } from "@/lib/mongodb";
import { Collection, Order, Review } from "@/models";
import { getStaffRole } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import type { Product } from "@/types";

export type ReviewDTO = {
  id: string;
  productId: string;
  userId: string;
  userName: string;
  rating: number;
  comment: string;
  images: string[];
  status: "approved" | "pending" | "rejected";
  isVerifiedPurchase: boolean;
  orderId?: string | null;
  createdAt?: string;
};

type LeanReview = {
  _id: { toString(): string };
  productId: string;
  userId: string;
  userName: string;
  rating: number;
  comment?: string;
  images?: string[];
  status: string;
  isVerifiedPurchase?: boolean;
  orderId?: string | null;
  createdAt?: Date | string;
};

export function toReview(doc: LeanReview): ReviewDTO {
  return {
    id: doc._id.toString(),
    productId: doc.productId,
    userId: doc.userId,
    userName: doc.userName,
    rating: doc.rating,
    comment: doc.comment || "",
    images: doc.images || [],
    status: doc.status as ReviewDTO["status"],
    isVerifiedPurchase: Boolean(doc.isVerifiedPurchase),
    orderId: doc.orderId ?? null,
    createdAt: doc.createdAt
      ? new Date(doc.createdAt).toISOString()
      : undefined,
  };
}

/**
 * Eligible if user has a Delivered order containing this productId.
 * Admins are always eligible (moderation / marketing).
 */
export async function checkReviewEligibility(input: {
  productId: string;
  firebaseUid: string;
  email?: string | null;
}): Promise<{
  eligible: boolean;
  reason?: string;
  orderId?: string;
  isAdmin?: boolean;
}> {
  await connectDB();

  const staffRole = await getStaffRole(input.email);
  if (staffRole) {
    return { eligible: true, isAdmin: true };
  }

  const order = await Order.findOne({
    firebaseUid: input.firebaseUid,
    status: "Delivered",
    "items.productId": input.productId,
  })
    .sort({ createdAt: -1 })
    .lean();

  if (!order) {
    return {
      eligible: false,
      reason:
        "Only customers who have received this product can write a review.",
    };
  }

  const existing = await Review.findOne({
    productId: input.productId,
    userId: input.firebaseUid,
  }).lean();

  if (existing) {
    return {
      eligible: false,
      reason: "You have already reviewed this product.",
      orderId: order.orderId,
    };
  }

  return {
    eligible: true,
    orderId: order.orderId,
    isAdmin: false,
  };
}

export async function assertCanReview(input: {
  productId: string;
  firebaseUid: string;
  email?: string | null;
}) {
  const result = await checkReviewEligibility(input);
  if (!result.eligible) {
    throw new ApiError(result.reason || "Not eligible to review", 403);
  }
  return result;
}

/**
 * Aggregate approved Review stats (averageRating, reviewCount) for a batch of products.
 */
export async function attachReviewStatsToProducts(
  products: Product[]
): Promise<Product[]> {
  if (!products.length) return products;
  const ids = Array.from(new Set(products.map((p) => p.id).filter(Boolean)));
  if (!ids.length) return products;

  await connectDB();
  const collectionIds = Array.from(
    new Set(products.map((p) => p.collectionId).filter((id) => id && /^[a-f\d]{24}$/i.test(id)))
  );
  const [stats, collections] = await Promise.all([
    Review.aggregate<{
      _id: string;
      avg: number;
      count: number;
    }>([
      { $match: { status: "approved", productId: { $in: ids } } },
      {
        $group: {
          _id: "$productId",
          avg: { $avg: "$rating" },
          count: { $sum: 1 },
        },
      },
    ]),
    collectionIds.length
      ? Collection.find({}).where("_id").in(collectionIds).select("name").lean()
      : Promise.resolve([]),
  ]);

  const byId = new Map<string, { avg: number; count: number }>();
  for (const s of stats) {
    byId.set(String(s._id), {
      avg: Math.round(Number(s.avg || 0) * 10) / 10,
      count: Number(s.count || 0),
    });
  }
  const colNameById = new Map<string, string>();
  for (const c of collections) {
    colNameById.set(String(c._id), String(c.name || ""));
  }

  return products.map((p) => {
    const stat = byId.get(p.id);
    return {
      ...p,
      collectionName: p.collectionName || colNameById.get(p.collectionId) || undefined,
      averageRating: stat ? stat.avg : 0,
      reviewCount: stat ? stat.count : 0,
    };
  });
}
