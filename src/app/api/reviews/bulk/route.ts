import { connectDB } from "@/lib/mongodb";
import { Review, Product } from "@/models";
import { requireAuth } from "@/lib/auth";
import { handleApiError, jsonOk, requireMongo, ApiError, isValidObjectId } from "@/lib/api";
import { toReview } from "@/lib/reviews";
import { revalidateStorefront } from "@/lib/revalidate";

export async function POST(request: Request) {
  try {
    requireMongo();
    await requireAuth(request, { admin: true });
    await connectDB();

    const body = await request.json();
    const { reviews } = body;

    if (!Array.isArray(reviews)) {
      throw new ApiError("Invalid format, expected array of reviews");
    }

    const createdReviews = [];

    for (const row of reviews) {
      const { productId, userName, rating, comment, date } = row;
      if (!productId || !userName || !rating || !comment) {
        continue; // Skip invalid rows
      }
      
      const numRating = Number(rating);
      if (isNaN(numRating) || numRating < 1 || numRating > 5) continue;

      const reviewData: Record<string, unknown> = {
        productId: String(productId).trim(),
        userId: `MARKETING_BULK_${Date.now()}_${Math.random().toString(36).substring(2)}`,
        userName: String(userName).trim(),
        rating: numRating,
        comment: String(comment).trim(),
        images: [],
        status: "approved",
        isVerifiedPurchase: true,
      };

      if (date) {
        const parsedDate = new Date(date);
        if (!isNaN(parsedDate.getTime()) && parsedDate <= new Date()) {
          reviewData.createdAt = parsedDate;
        }
      }

      const doc = await Review.create(reviewData);
      createdReviews.push(toReview(doc.toObject()));
    }

    if (createdReviews.length > 0) {
      const uniqueIds = [...new Set(createdReviews.map((r) => r.productId))].filter(isValidObjectId);
      if (uniqueIds.length > 0) {
        const products = await Product.find().where("_id").in(uniqueIds).select("slug").lean();
        const slugs = products.map((p) => String(p.slug || "")).filter(Boolean);
        if (slugs.length > 0) {
          revalidateStorefront({ productSlugs: slugs, includeListing: false });
        }
      }
    }

    return jsonOk({ 
      success: true, 
      count: createdReviews.length,
      message: `Successfully imported ${createdReviews.length} reviews.`
    });
  } catch (error) {
    return handleApiError(error);
  }
}
