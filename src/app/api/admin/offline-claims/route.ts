import { connectDB } from "@/lib/mongodb";
import { Customer, OfflineClaim, Order, Product } from "@/models";
import { requireAuth } from "@/lib/auth";
import { OPS_WRITE } from "@/lib/rbac";
import { adjustInventory } from "@/services/inventory";
import { normalizeBotPhone, phoneMatchOr } from "@/lib/bot-phone";
import { sendWhatsApp } from "@/lib/whatsapp";
import { revalidateStorefront } from "@/lib/revalidate";
import {
  generateOrderId,
  handleApiError,
  jsonCreated,
  jsonOk,
  requireMongo,
  ApiError,
} from "@/lib/api";

function randomClaimId(len = 6): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

/**
 * POST /api/admin/offline-claims
 * Body: { productId, size, color?, quantity?, price?, customerPhone?, paymentMethod?, deductStock? }
 * Returns: { claimId, waUrl, ... }
 */
export async function POST(request: Request) {
  try {
    requireMongo();
    const authUser = await requireAuth(request, { admin: true, roles: OPS_WRITE });
    await connectDB();

    const body = await request.json();
    const productId = String(body.productId || "").trim();
    const size = String(body.size || "").trim();
    const color = String(body.color || "").trim();
    const quantity = Math.max(1, Number(body.quantity) || 1);
    const deductStock = Boolean(body.deductStock);
    const paymentMethod = String(body.paymentMethod || "cash").trim().toLowerCase();
    const mode = body.mode === "direct" ? "direct" : "qr";
    const rawPhone = String(body.customerPhone || "").trim();
    const phone = rawPhone.replace(/\D/g, "").length >= 10 ? normalizeBotPhone(rawPhone) : "";

    if (!productId || !size) {
      throw new ApiError("productId and size are required");
    }

    const product = await Product.findById(productId);
    if (!product) throw new ApiError("Product not found", 404);

    let claimId = "";
    for (let i = 0; i < 8; i++) {
      const candidate = randomClaimId(6);
      const exists = await OfflineClaim.exists({ claimId: candidate });
      if (!exists) {
        claimId = candidate;
        break;
      }
    }
    if (!claimId) throw new ApiError("Could not generate claim id", 500);

    const defaultPrice =
      product.salePrice && product.salePrice > 0 && product.salePrice < product.price
        ? Number(product.salePrice)
        : Number(product.price) || 0;

    const unitPrice =
      body.price !== undefined && Number(body.price) >= 0
        ? Number(body.price)
        : defaultPrice;
    const lineTotal = unitPrice * quantity;

    // Deduct stock if requested
    if (deductStock) {
      await adjustInventory(
        [{ productId: product._id.toString(), size, color, quantity, name: product.name }],
        false,
        { reason: "admin", actor: "offline-pos" }
      );
    }

    let orderId: string | undefined;
    let whatsappSent = false;
    let whatsappError: string | undefined;

    if (mode === "direct") {
      const now = new Date();
      orderId = generateOrderId();

      let customerDoc = phone
        ? await Customer.findOne({ $or: phoneMatchOr("phone", phone) })
        : null;
      if (phone && !customerDoc) {
        customerDoc = await Customer.create({
          phone,
          name: "Offline Customer",
          source: "manual",
          walletBalance: 0,
        });
      }

      await Order.create({
        orderId,
        customerId: customerDoc?._id,
        customer: {
          name: customerDoc?.name || "Offline Customer",
          email: customerDoc?.email || "",
          phone: phone || "0000000000",
          address: "Offline Store Purchase",
          city: "Offline",
          state: "Offline",
          pinCode: "000000",
          country: "IN",
        },
        items: [
          {
            productId: product._id.toString(),
            slug: product.slug,
            name: product.name,
            image: product.image || "",
            size,
            color: color || undefined,
            quantity,
            price: unitPrice,
            salePrice: product.salePrice || undefined,
            hsn: product.hsn || undefined,
            gstRate: product.gstRate || undefined,
          },
        ],
        subtotal: lineTotal,
        discount: 0,
        shipping: 0,
        total: lineTotal,
        paymentMethod: "prepaid",
        paymentStatus: "paid",
        status: "Delivered",
        tags: ["offline", "offline-pos", paymentMethod],
        notes: `Offline POS (${paymentMethod.toUpperCase()}) · Claim ${claimId}`,
        timeline: [
          {
            at: now,
            actor: authUser.email || authUser.uid || "admin",
            action: "placed",
            toStatus: "Delivered",
            message: `Offline store sale (${paymentMethod.toUpperCase()})`,
            internal: false,
          },
        ],
      } as Record<string, unknown>);

      if (customerDoc) {
        customerDoc.walletBalance = Number(customerDoc.walletBalance || 0) + 100;
        customerDoc.totalOrders = Number(customerDoc.totalOrders || 0) + 1;
        customerDoc.totalSpent = Number(customerDoc.totalSpent || 0) + lineTotal;
        customerDoc.lastPurchase = now;
        if (phone) customerDoc.phone = phone;
        await customerDoc.save();
      }

      if (phone) {
        const variantStr = [size ? `Size: ${size}` : "", color ? `Color: ${color}` : ""]
          .filter(Boolean)
          .join(", ");
        const msg = [
          `Thank you for shopping with *Duti Heritage*! ✨`,
          ``,
          `🧾 *Order Confirmed:* ${orderId}`,
          `👗 *Item:* ${product.name}${variantStr ? ` (${variantStr})` : ""} × ${quantity}`,
          `💰 *Paid:* ₹${lineTotal.toLocaleString("en-IN")} (${paymentMethod.toUpperCase()})`,
          `🎁 *Loyalty Reward:* +100 points added to your account!`,
          ``,
          `We hope you love your outfit. Reply anytime if you need help!`,
        ].join("\n");

        const waRes = await sendWhatsApp({
          phone,
          message: msg,
          imageUrl: product.image || undefined,
        });
        whatsappSent = Boolean(waRes.ok && !waRes.skipped);
        if (!waRes.ok) whatsappError = waRes.error;
      }
    }

    const doc = await OfflineClaim.create({
      claimId,
      productId: product._id.toString(),
      productName: product.name,
      size,
      color,
      quantity,
      price: unitPrice,
      paymentMethod,
      isClaimed: mode === "direct" && Boolean(phone),
      claimedByPhone: mode === "direct" && phone ? phone : undefined,
      orderId,
    });

    if (product.slug) {
      revalidateStorefront({ productSlugs: [product.slug], includeListing: true });
    }

    // Default to Duti Heritage WhatsApp bot number if env not set
    const botPhone = (
      process.env.BOT_PHONE ||
      process.env.NEXT_PUBLIC_BOT_PHONE ||
      "919958917055"
    ).replace(/\D/g, "");
    if (!botPhone) {
      throw new ApiError(
        "BOT_PHONE is not configured. Set BOT_PHONE=919958917055 in env.",
        500
      );
    }
    const waUrl = `https://wa.me/${botPhone}?text=${encodeURIComponent(`Claim-Order-${doc.claimId}`)}`;

    return jsonCreated({
      claimId: doc.claimId,
      orderId,
      productId: doc.productId,
      productName: doc.productName,
      size: doc.size,
      color: doc.color,
      quantity: doc.quantity,
      price: doc.price,
      paymentMethod: doc.paymentMethod,
      whatsappSent,
      whatsappError,
      waUrl,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** GET recent unclaimed / all claims for admin */
export async function GET(request: Request) {
  try {
    requireMongo();
    await requireAuth(request, { admin: true, roles: OPS_WRITE });
    await connectDB();
    const docs = await OfflineClaim.find()
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return jsonOk({
      claims: docs.map((d) => ({
        claimId: d.claimId,
        productId: d.productId,
        productName: d.productName,
        size: d.size,
        color: (d as any).color || "",
        quantity: (d as any).quantity || 1,
        price: d.price,
        paymentMethod: (d as any).paymentMethod || "cash",
        isClaimed: d.isClaimed,
        claimedByPhone: d.claimedByPhone,
        orderId: d.orderId,
        createdAt: d.createdAt,
      })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
