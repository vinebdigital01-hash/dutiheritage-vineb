import { reviewSchema } from "@/lib/validators";
import { applyRateLimit } from "@/lib/rate-limit";
import { connectDB } from "@/lib/mongodb";
import { Review, Product } from "@/models";
import { requireAuth } from "@/lib/auth";
import { revalidateStorefront } from "@/lib/revalidate";
import {
  assertCanReview,
  toReview,
} from "@/lib/reviews";
import {
  handleApiError,
  jsonCreated,
  requireMongo,
  ApiError,
  isValidObjectId,
} from "@/lib/api";

/**
 * GET /api/reviews?productId=
 *  - Public: approved reviews for a product
 *  - Admin + ?all=1: all statuses
 *
 * POST /api/reviews
 *  - Auth required; verified purchase (Delivered) unless admin
 */
export async function GET(request: Request) {
  try {
    requireMongo();
    const { searchParams } = new URL(request.url);
    const productId = searchParams.get("productId");
    const all = searchParams.get("all") === "1";

    if (!productId && !all) {
      throw new ApiError("productId is required");
    }

    await connectDB();

    if (all) {
      await requireAuth(request, { admin: true });
      const filter: Record<string, unknown> = {};
      if (productId) filter.productId = productId;
      const status = searchParams.get("status");
      if (status) filter.status = status;
      const docs = await Review.find(filter).sort({ createdAt: -1 }).limit(200).lean();
      return new Response(JSON.stringify({
        reviews: docs.map((d) => toReview(d)),
        count: docs.length,
      }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store, max-age=0" } });
    }

    const docs = await Review.find({
      productId,
      status: "approved",
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const ratings = docs.map((d) => d.rating);
    const avg =
      ratings.length > 0
        ? Math.round(
            (ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10
          ) / 10
        : 0;

    return new Response(JSON.stringify({
      reviews: docs.map((d) => toReview(d)),
      count: docs.length,
      averageRating: avg,
    }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" } });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  const rateLimitRes = applyRateLimit(request, { limit: 5, windowMs: 60000 });
  if (rateLimitRes) return rateLimitRes;

  try {
    requireMongo();
    const authUser = await requireAuth(request);
    await connectDB();

    const body = await request.json(); reviewSchema.parse(body);
    const productId = String(body.productId || "").trim();
    const rating = Number(body.rating);
    const comment = String(body.comment || "").trim();
    const rawImages = Array.isArray(body.images) ? body.images.map(String) : [];
    const images = rawImages
      .map((u: string) => u.trim())
      .filter((u: string) => u.startsWith("http"))
      .slice(0, 5);

    if (!productId) throw new ApiError("productId is required");
    if (!rating || rating < 1 || rating > 5) {
      throw new ApiError("rating must be 1–5");
    }
    if (rawImages.length > 5) {
      throw new ApiError("Maximum 5 photos per review");
    }

    const eligibility = await assertCanReview({
      productId,
      firebaseUid: authUser.uid,
      email: authUser.email,
    });

    const isAdmin = Boolean(eligibility.isAdmin);
    const reviewData: Record<string, unknown> = {
      productId,
      userId: isAdmin && body.isMarketing ? `MARKETING_${Date.now()}_${Math.random().toString(36).substring(2)}` : authUser.uid,
      userName: (isAdmin && body.userName) 
        ? String(body.userName).trim() 
        : (authUser.name || authUser.email?.split("@")[0] || "Customer"),
      rating,
      comment,
      images,
      status: isAdmin ? "approved" : "pending",
      isVerifiedPurchase: (isAdmin && body.isMarketing) ? true : !eligibility.isAdmin,
      orderId: eligibility.orderId,
    };
    
    // Custom date and time support for admin reviews
    if (isAdmin && body.createdAt) {
      const parsedDate = new Date(body.createdAt);
      if (!isNaN(parsedDate.getTime())) {
        reviewData.createdAt = parsedDate;
      }
    }

    const doc = await Review.create(reviewData);

    if (isAdmin && isValidObjectId(productId)) {
      const prod = await Product.findById(productId).select("slug").lean();
      if (prod?.slug) {
        revalidateStorefront({ productSlugs: [prod.slug], includeListing: false });
      }
    }

    return jsonCreated({
      review: toReview(doc.toObject()),
      message: isAdmin
        ? "Review published"
        : "Review submitted for moderation",
    });
  } catch (error) {
    return handleApiError(error);
  }
}
