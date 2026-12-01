import { revalidatePath } from "next/cache";
import { SMART_COLLECTION_SLUGS } from "@/lib/smart-collections";
import { Collection } from "@/models";
import { connectDB } from "@/lib/mongodb";
import { isValidObjectId } from "@/lib/api";

/**
 * Targeted ISR revalidation for storefront pages without wildcard/layout purges.
 * Safe in non-Next runtimes (CLI scripts / tests) via try/catch.
 */
export function revalidateStorefront(opts?: {
  productSlugs?: string[];
  collectionSlugs?: string[];
  includeListing?: boolean;
  includeSmart?: boolean;
  includeSitemap?: boolean;
}) {
  try {
    if (opts?.includeListing !== false) {
      revalidatePath("/");
      revalidatePath("/collections/all");
    }
    if (opts?.includeSmart) {
      for (const slug of SMART_COLLECTION_SLUGS) {
        revalidatePath(`/collections/${slug}`);
      }
    }
    if (opts?.includeSitemap) {
      revalidatePath("/sitemap.xml");
    }
    for (const slug of new Set(opts?.productSlugs || [])) {
      if (slug) revalidatePath(`/products/${slug}`);
    }
    for (const slug of new Set(opts?.collectionSlugs || [])) {
      if (slug && slug !== "all") revalidatePath(`/collections/${slug}`);
    }
  } catch {
    /* non-Next callers */
  }
}

/**
 * Revalidates touched products and resolves only the affected collection slugs
 * by Mongo ID instead of invalidating all collection pages on the site.
 */
export async function revalidateForCollectionIds(
  collectionIds: string[],
  opts?: {
    productSlugs?: string[];
    includeListing?: boolean;
    includeSmart?: boolean;
    includeSitemap?: boolean;
  }
) {
  const validIds = [...new Set(collectionIds)].filter((id) =>
    isValidObjectId(String(id || ""))
  );
  let collectionSlugs: string[] = [];
  if (validIds.length > 0 && opts?.includeListing !== false) {
    try {
      await connectDB();
      const cols = await Collection.find()
        .where("_id")
        .in(validIds)
        .select("slug")
        .lean();
      collectionSlugs = cols.map((c) => String(c.slug || "")).filter(Boolean);
    } catch {
      /* ignore lookup failure */
    }
  }
  revalidateStorefront({
    ...opts,
    collectionSlugs,
  });
}
