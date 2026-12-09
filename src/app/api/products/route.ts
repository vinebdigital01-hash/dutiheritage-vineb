import { revalidateForCollectionIds } from "@/lib/revalidate";
import { db } from "@/services/db";
import { Coupon } from "@/models/Coupon";
import { connectDB } from "@/lib/mongodb";
import { Product } from "@/models";
import { requireAuth } from "@/lib/auth";
import { CATALOG_WRITE } from "@/lib/rbac";
import { logAdminAction } from "@/lib/admin-audit";
import { toProduct } from "@/lib/mappers";
import { attachReviewStatsToProducts } from "@/lib/reviews";
import { refreshCollectionProductCount } from "@/lib/catalog";
import {
  handleApiError,
  jsonOk,
  jsonError,
  jsonCreated,
  requireMongo,
  slugify,
  ApiError,
} from "@/lib/api";

/**
 * GET /api/products?slug=&collectionId=&limit=&all=1 (admin: include inactive)
 * POST /api/products (admin)
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const slug = searchParams.get("slug");
    const collectionId = searchParams.get("collectionId");
    const includeAll = searchParams.get("all") === "1";
    
    // Pagination params (only apply limit when explicitly requested; otherwise return all)
    const hasLimit = searchParams.has("limit") || searchParams.has("page");
    const page = Math.max(1, Number(searchParams.get("page") || "1"));
    const limitParam = Number(searchParams.get("limit"));
    const limit = limitParam > 0 ? Math.min(limitParam, 1000) : hasLimit ? 50 : 0;

    requireMongo();
    await connectDB();

    if (includeAll) {
      await requireAuth(request, { admin: true });
      const filter: Record<string, unknown> = {};
      if (collectionId) filter.collectionId = collectionId;
      if (slug) filter.slug = slug;
      
      const skip = limit > 0 ? (page - 1) * limit : 0;
      const query = Product.find(filter).sort({ createdAt: -1 });
      if (limit > 0) query.skip(skip).limit(limit);
      const [docs, total] = await Promise.all([
        query.lean(),
        Product.countDocuments(filter)
      ]);
      const products = await attachReviewStatsToProducts(docs.map((d) => toProduct(d)));
      const totalPages = limit > 0 ? Math.ceil(total / limit) : 1;
      return new Response(JSON.stringify({ products, count: products.length, total, page, totalPages }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (slug) {
      const product = await db.getProductBySlug(slug);
      if (!product) return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
      return new Response(JSON.stringify({ product }), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300"
        }
      });
    }

    const filter: Record<string, unknown> = { isActive: true };
    if (collectionId) filter.collectionId = collectionId;
    
    const skip = limit > 0 ? (page - 1) * limit : 0;
    const query = Product.find(filter).sort({ createdAt: -1 });
    if (limit > 0) query.skip(skip).limit(limit);
    const [docs, total] = await Promise.all([
      query.lean(),
      Product.countDocuments(filter)
    ]);
    const products = await attachReviewStatsToProducts(docs.map((d) => toProduct(d)));
    const totalPages = limit > 0 ? Math.ceil(total / limit) : 1;

    return new Response(JSON.stringify({
      products,
      count: products.length,
      total,
      page,
      totalPages,
    }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300"
      }
    });

  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    requireMongo();
    const authUser = await requireAuth(request, { admin: true, roles: CATALOG_WRITE });
    await connectDB();

    const body = await request.json();
    const name = String(body.name || "").trim();
    if (!name) throw new ApiError("name is required");

    const price = Number(body.price);
    if (Number.isNaN(price) || price < 0) {
      throw new ApiError("Valid price is required");
    }

    const image = String(body.image || "").trim();
    if (!image) throw new ApiError("image is required");

    const collectionId = String(body.collectionId || "").trim();
    if (!collectionId) throw new ApiError("collectionId is required");

    const slug = slugify(String(body.slug || name));
    if (!slug) throw new ApiError("Could not derive slug");

    const existing = await Product.findOne({ slug });
    if (existing) throw new ApiError("A product with this slug already exists", 409);

    const sizes = Array.isArray(body.sizes)
      ? body.sizes.map((s: unknown) => String(s || "").trim()).filter(Boolean)
      : [];
    if (sizes.length === 0) {
      throw new ApiError("Add at least one size so we can track stock");
    }

    const colors: string[] = Array.isArray(body.colors)
      ? body.colors.map((c: unknown) => String(c || "").trim()).filter(Boolean)
      : [];
    const activeColors = colors.length > 0 ? colors : [""];

    const rawInventory = Array.isArray(body.inventory)
      ? body.inventory
          .map((i: { size?: string; color?: string; stock?: number; sku?: string }) => ({
            size: String(i.size || "").trim(),
            color: String(i.color || "").trim(),
            stock: Number(i.stock) || 0,
            sku: String(i.sku || "").trim(),
          }))
          .filter((i: { size: string }) => i.size)
      : [];

    const dedupMap = new Map<
      string,
      { size: string; color: string; stock: number; sku: string }
    >();
    for (const row of rawInventory) {
      const resolvedColor = row.color || (activeColors.length === 1 ? activeColors[0] : "");
      const key = `${row.size}::${resolvedColor.toLowerCase()}`;
      const existing = dedupMap.get(key);
      if (!existing) {
        dedupMap.set(key, {
          size: row.size,
          color: resolvedColor,
          stock: row.stock,
          sku: row.sku,
        });
      } else {
        dedupMap.set(key, {
          size: row.size,
          color: existing.color || resolvedColor,
          stock: Math.max(existing.stock, row.stock),
          sku: existing.sku || row.sku,
        });
      }
    }
    const inventoryRows = Array.from(dedupMap.values());
    for (const c of activeColors) {
      for (const s of sizes) {
        const key = `${s}::${c.toLowerCase()}`;
        if (!dedupMap.has(key)) {
          const fallbackRow = { size: s, color: c, stock: 0, sku: "" };
          dedupMap.set(key, fallbackRow);
          inventoryRows.push(fallbackRow);
        }
      }
    }

    const doc = await Product.create({
      name,
      slug,
      price,
      salePrice: body.salePrice ?? null,
      description: body.description ?? "",
      collectionId,
      image,
      images: body.images ?? [],
      sizes,
      colors,
      tags: body.tags ?? [],
      badge: body.badge,
      showSaleBadge: Boolean(body.showSaleBadge ?? (Array.isArray(body.tags) && body.tags.includes("Sale"))),
      seoTitle: body.seoTitle,
      seoDescription: body.seoDescription,
      boughtLast7Days: body.boughtLast7Days ?? 0,
      videoUrls: body.videoUrls ?? [],
      offers: body.offers ?? [],
      codAvailable: body.codAvailable !== false,
      isPartialCOD: Boolean(body.isPartialCOD),
      partialCODAdvance: Number(body.partialCODAdvance) || 0,
      isActive: body.isActive !== false,
      trackInventory: true,
      lowStockThreshold: Number(body.lowStockThreshold) || 5,
      hsn: String(body.hsn || "6104").trim() || "6104",
      gstRate: Math.min(28, Math.max(0, Number(body.gstRate) || 5)),
      inventory: inventoryRows,
    });

    await refreshCollectionProductCount(collectionId);
    await revalidateForCollectionIds([collectionId], {
      productSlugs: [doc.slug],
      includeSmart: true,
      includeSitemap: true,
    });
    await logAdminAction({
      request,
      actor: authUser,
      action: "create",
      resource: "product",
      resourceId: doc._id.toString(),
      message: name,
    });

    return jsonCreated({ product: toProduct(doc.toObject()) });
  } catch (error) {
    return handleApiError(error);
  }
}
