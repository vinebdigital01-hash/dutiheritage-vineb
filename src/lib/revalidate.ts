import { revalidatePath } from "next/cache";

/**
 * Targeted ISR revalidation for storefront pages without invoking a full layout purge.
 * Safe in non-Next runtimes (CLI scripts / tests) via try/catch.
 */
export function revalidateStorefront(opts?: {
  productSlugs?: string[];
  collectionSlugs?: string[];
  includeListing?: boolean;
}) {
  try {
    if (opts?.includeListing !== false) {
      revalidatePath("/");
      revalidatePath("/collections/[slug]", "page");
      revalidatePath("/collections/all");
    }
    for (const slug of new Set(opts?.productSlugs || [])) {
      if (slug) revalidatePath(`/products/${slug}`);
    }
    for (const slug of new Set(opts?.collectionSlugs || [])) {
      if (slug) revalidatePath(`/collections/${slug}`);
    }
  } catch {
    /* non-Next callers */
  }
}
