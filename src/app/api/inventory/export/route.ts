import { requireAuth } from "@/lib/auth";
import { OPS_WRITE } from "@/lib/rbac";
import { Product } from "@/models";
import { connectDB } from "@/lib/mongodb";
import { handleApiError, requireMongo } from "@/lib/api";

/**
 * GET /api/inventory/export — CSV of tracked (and sized) stock. Managers can download this.
 */
export async function GET(request: Request) {
  try {
    requireMongo();
    await requireAuth(request, { admin: true, roles: OPS_WRITE });
    await connectDB();

    const products = await Product.find({
      $or: [{ trackInventory: true }, { "inventory.0": { $exists: true } }, { "sizes.0": { $exists: true } }],
    })
      .select("name sizes colors inventory")
      .sort({ name: 1 })
      .lean();

    const rows = ["productId,productName,size,color,sku,stock"];
    for (const p of products) {
      const inv = Array.isArray(p.inventory) ? p.inventory : [];
      const combos = new Map<string, { size: string; color: string; sku: string; stock: number }>();
      for (const r of inv) {
        const size = String(r.size || "").trim();
        const color = String(r.color || "").trim();
        if (!size && !color) continue;
        const key = `${size}::${color.toLowerCase()}`;
        const prevRow = combos.get(key);
        if (!prevRow || Number(r.stock || 0) > prevRow.stock) {
          combos.set(key, {
            size,
            color: prevRow?.color || color,
            sku: String(r.sku || prevRow?.sku || ""),
            stock: Math.max(prevRow?.stock || 0, Number(r.stock || 0)),
          });
        }
      }
      if (combos.size === 0 && Array.isArray(p.sizes)) {
        const activeColors =
          Array.isArray(p.colors) && p.colors.length > 0
            ? p.colors.map((c) => String(c || "").trim()).filter(Boolean)
            : [""];
        for (const color of activeColors.length ? activeColors : [""]) {
          for (const s of p.sizes) {
            const size = String(s || "").trim();
            if (!size) continue;
            combos.set(`${size}::${color.toLowerCase()}`, { size, color, sku: "", stock: 0 });
          }
        }
      }
      if (combos.size === 0) continue;
      for (const entry of combos.values()) {
        const name = String(p.name || "").replace(/"/g, '""');
        const sku = entry.sku.replace(/"/g, '""');
        rows.push(
          [
            p._id.toString(),
            `"${name}"`,
            `"${entry.size.replace(/"/g, '""')}"`,
            `"${entry.color.replace(/"/g, '""')}"`,
            `"${sku}"`,
            entry.stock,
          ].join(",")
        );
      }
    }

    return new Response(rows.join("\n"), {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename=inventory.csv',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
