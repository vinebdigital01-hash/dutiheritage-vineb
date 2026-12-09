import mongoose from "mongoose";
import { Product, Collection } from "@/types";
import {
  products as mockProducts,
  collections as mockCollections,
} from "@/data/mock-products";
import { connectDB } from "@/lib/mongodb";
import { Product as ProductModel, Collection as CollectionModel } from "@/models";
import { toProduct, toCollection } from "@/lib/mappers";
import { attachReviewStatsToProducts } from "@/lib/reviews";

/**
 * DATABASE ACCESS LAYER (Repository Pattern)
 * ------------------------------------------
 * UI and pages call these functions only.
 * With MONGODB_URI set → MongoDB.
 * Without it → mock data (local demo / offline).
 */

function isMongoEnabled(): boolean {
  return Boolean(process.env.MONGODB_URI);
}

async function ensureDb() {
  await connectDB();
}

function isObjectId(id: string): boolean {
  return mongoose.Types.ObjectId.isValid(id);
}

export const db = {
  // --- PRODUCTS ---

  async getAllProducts(): Promise<Product[]> {
    if (!isMongoEnabled()) return mockProducts;

    await ensureDb();
    const docs = await ProductModel.find({ isActive: true })
      .sort({ createdAt: 1 })
      .lean();
    return attachReviewStatsToProducts(docs.map((doc) => toProduct(doc)));
  },

  async getProductBySlug(slug: string): Promise<Product | undefined> {
    if (!isMongoEnabled()) {
      return mockProducts.find((p) => p.slug === slug);
    }

    await ensureDb();
    const doc = await ProductModel.findOne({ slug, isActive: true }).lean();
    if (!doc) return undefined;
    const [enriched] = await attachReviewStatsToProducts([toProduct(doc)]);
    return enriched;
  },

  async getProductById(id: string): Promise<Product | undefined> {
    if (!isMongoEnabled()) {
      return mockProducts.find((p) => p.id === id);
    }

    if (!isObjectId(id)) return undefined;

    await ensureDb();
    const doc = await ProductModel.findById(id).lean();
    if (!doc || doc.isActive === false) return undefined;
    const [enriched] = await attachReviewStatsToProducts([toProduct(doc)]);
    return enriched;
  },

  async getProductsByCollectionId(collectionId: string): Promise<Product[]> {
    if (collectionId === "all") return this.getAllProducts();

    if (!isMongoEnabled()) {
      return mockProducts.filter((p) => p.collectionId === collectionId);
    }

    await ensureDb();
    const docs = await ProductModel.find({
      collectionId,
      isActive: true,
    })
      .sort({ createdAt: 1 })
      .lean();
    return attachReviewStatsToProducts(docs.map((doc) => toProduct(doc)));
  },

  // --- COLLECTIONS ---

  async getAllCollections(): Promise<Collection[]> {
    if (!isMongoEnabled()) return mockCollections;

    await ensureDb();
    const docs = await CollectionModel.find({ isActive: true })
      .sort({ createdAt: 1 })
      .lean();
    return docs.map((doc) => toCollection(doc));
  },

  async getCollectionBySlug(slug: string): Promise<Collection | undefined> {
    if (!isMongoEnabled()) {
      return mockCollections.find(
        (c) => c.slug === slug || c.slug.toLowerCase() === slug.toLowerCase()
      );
    }

    await ensureDb();
    let doc = await CollectionModel.findOne({ slug, isActive: true }).lean();
    if (!doc) {
      // Staff homepage slugs are often typed with different casing
      doc = await CollectionModel.findOne({
        slug: new RegExp(`^${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
        isActive: true,
      }).lean();
    }
    return doc ? toCollection(doc) : undefined;
  },

  async getCollectionById(id: string): Promise<Collection | undefined> {
    if (!isMongoEnabled()) {
      return mockCollections.find((c) => c.id === id);
    }

    if (!isObjectId(id)) return undefined;

    await ensureDb();
    const doc = await CollectionModel.findById(id).lean();
    if (!doc || doc.isActive === false) return undefined;
    return toCollection(doc);
  },

  async getRelatedProducts(productId: string, collectionId: string, limit = 5): Promise<Product[]> {
    const cap = Math.min(8, Math.max(1, limit));
    if (!isMongoEnabled()) {
      const same = mockProducts.filter((p) => p.collectionId === collectionId && p.id !== productId).slice(0, cap);
      if (same.length >= cap) return same;
      const extra = mockProducts.filter(
        (p) => p.id !== productId && !same.some((s) => s.id === p.id)
      ).slice(0, cap - same.length);
      return [...same, ...extra];
    }

    await ensureDb();
    const exclude = isObjectId(productId) ? [productId] : [];
    const same = await ProductModel.find({
      isActive: true,
      collectionId,
      ...(exclude.length ? { _id: { $nin: exclude } } : {}),
    } as Record<string, unknown>)
      .limit(cap)
      .lean();
    let products = same.map((doc) => toProduct(doc));
    if (products.length < cap) {
      const extraExclude = [...exclude, ...products.map((p) => p.id)].filter(isObjectId);
      const extra = await ProductModel.find({
        isActive: true,
        ...(extraExclude.length ? { _id: { $nin: extraExclude } } : {}),
      } as Record<string, unknown>)
        .limit(cap - products.length)
        .lean();
      products = [...products, ...extra.map((doc) => toProduct(doc))];
    }
    return attachReviewStatsToProducts(products);
  },
};
