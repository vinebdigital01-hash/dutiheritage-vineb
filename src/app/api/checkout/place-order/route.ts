import { placeOrderSchema } from "@/lib/validators";
import { applyRateLimit } from "@/lib/rate-limit";
import { waitUntil } from "@vercel/functions";
import { connectDB } from "@/lib/mongodb";
import { Order, Coupon, Customer, Cart } from "@/models";
import { verifyIdToken } from "@/lib/auth";
import { upsertCustomerFromAuth, findCustomerByCheckoutIdentity } from "@/lib/customers";
import { toOrder } from "@/lib/mappers";
import { sendOrderPlaced, sendWelcome, sendAdminNewOrderAlert } from "@/lib/automations";
import {
  isRazorpayConfigured,
  verifyRazorpayPayment,
  toPaise,
} from "@/lib/razorpay";
import {
  getCheckoutSettings,
  priceCartLines,
  resolveCouponDiscount,
  computeCheckoutTotals,
  type CartLineInput,
} from "@/services/checkout";
import { getStoreSettings } from "@/lib/store-settings";
import {
  handleApiError,
  jsonCreated,
  requireMongo,
  generateOrderId,
  ApiError,
} from "@/lib/api";

type PlaceOrderBody = {
  paymentMethod: "prepaid" | "cod" | "partial";
  customer: {
    email?: string;
    firstName?: string;
    lastName?: string;
    name?: string;
    phone: string;
    address: string;
    apartment?: string;
    city: string;
    state: string;
    pinCode: string;
    country?: string;
  };
  items: CartLineInput[];
  couponCode?: string | null;
  saveToProfile?: boolean;
  razorpay?: {
    orderId: string;
    paymentId: string;
    signature: string;
  } | null;
};

/**
 * POST /api/checkout/place-order
 * Recalculates totals server-side, verifies Razorpay when needed, creates Order.
 */
export async function POST(request: Request) {
  const rateLimitRes = applyRateLimit(request, { limit: 5, windowMs: 60000 });
  if (rateLimitRes) return rateLimitRes;

  try {
    requireMongo();
    await connectDB();

    const body = (await request.json()) as PlaceOrderBody; placeOrderSchema.parse(body);
    const paymentMethod = body.paymentMethod;

    if (!["prepaid", "cod", "partial"].includes(paymentMethod)) {
      throw new ApiError("Invalid paymentMethod");
    }

    const store = await getStoreSettings();
    if (paymentMethod === "prepaid" && !store.prepaidEnabled) {
      throw new ApiError("Online payment is currently disabled. Use COD if available.", 400);
    }

    const c = body.customer;
    if (!c?.phone || !c?.address || !c?.city || !c?.state || !c?.pinCode) {
      throw new ApiError(
        "customer.phone, address, city, state, and pinCode are required"
      );
    }

    const name =
      c.name?.trim() ||
      `${c.firstName || ""} ${c.lastName || ""}`.trim();
    if (!name) throw new ApiError("customer name is required");

    if (!Array.isArray(body.items) || body.items.length === 0) {
      throw new ApiError("items are required");
    }

    let firebaseUid: string | undefined;
    let authUser = null as Awaited<ReturnType<typeof verifyIdToken>> | null;

    const authHeader = request.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      try {
        authUser = await verifyIdToken(authHeader);
        firebaseUid = authUser.uid;
      } catch {
        // guest checkout
      }
    }

    const existingCustomer = await findCustomerByCheckoutIdentity({
      phone: c.phone,
      email: c.email,
      firebaseUid,
    });
    if (existingCustomer?.frozen) {
      throw new ApiError(
        existingCustomer.blockReason ||
          "This account is frozen. Contact support to place an order.",
        403
      );
    }
    if (
      existingCustomer?.codBlocked &&
      (paymentMethod === "cod" || paymentMethod === "partial")
    ) {
      throw new ApiError(
        existingCustomer.blockReason ||
          "COD is not available on this account. Please pay online.",
        403
      );
    }

    const settings = await getCheckoutSettings();
    const lines = await priceCartLines(body.items);
    const subtotalPreview = lines.reduce(
      (s, l) => s + (l.salePrice ?? l.price) * l.quantity,
      0
    );

    const coupon = await resolveCouponDiscount(body.couponCode, subtotalPreview, {
      productIds: lines.map((l) => l.productId),
      collectionIds: lines.map((l) => l.collectionId).filter(Boolean) as string[],
      items: lines.map((l) => ({
        productId: l.productId,
        collectionId: l.collectionId,
        price: l.salePrice ?? l.price,
        quantity: l.quantity,
      })),
      customerPhone: c.phone,
      customerEmail: c.email,
      firebaseUid,
    });

    const totals = computeCheckoutTotals({
      lines,
      paymentMethod,
      settings,
      discountAmount: coupon?.amount ?? 0,
      pinCode: c.pinCode.trim(),
      city: c.city,
      state: c.state,
    });

    const needsOnlinePay =
      paymentMethod === "prepaid" || paymentMethod === "partial";

    let paymentStatus: "pending" | "paid" | "partially_paid" = "pending";
    let razorpayOrderId: string | undefined;
    let razorpayPaymentId: string | undefined;

    if (needsOnlinePay && totals.amountToPayNow > 0) {
      if (isRazorpayConfigured()) {
        const cleanRzpOrderId = body.razorpay?.orderId?.trim();
        const cleanRzpPaymentId = body.razorpay?.paymentId?.trim();
        const cleanRzpSignature = body.razorpay?.signature?.trim();

        if (!cleanRzpOrderId || !cleanRzpPaymentId || !cleanRzpSignature) {
          throw new ApiError("Razorpay payment details are required", 400);
        }

        const existingPaymentOrder = await Order.findOne({
          razorpayPaymentId: cleanRzpPaymentId,
        })
          .select("orderId")
          .lean();
        if (existingPaymentOrder) {
          throw new ApiError(
            "This Razorpay payment has already been used for another order.",
            409
          );
        }

        const verification = await verifyRazorpayPayment({
          razorpayOrderId: cleanRzpOrderId,
          razorpayPaymentId: cleanRzpPaymentId,
          razorpaySignature: cleanRzpSignature,
          expectedAmountPaise: toPaise(totals.amountToPayNow),
        });

        if (!verification.ok) {
          throw new ApiError(verification.reason, verification.statusCode);
        }

        razorpayOrderId = cleanRzpOrderId;
        razorpayPaymentId = cleanRzpPaymentId;
        paymentStatus =
          paymentMethod === "partial" ? "partially_paid" : "paid";
      } else {
        throw new ApiError(
          "Online payment is not available right now. Please choose Cash on Delivery, or try again later.",
          503
        );
      }
    }

    let customerId: string | undefined;

    let isNewGuest = false;
    if (authUser && body.saveToProfile) {
      const { customer } = await upsertCustomerFromAuth(authUser, {
        name,
        email: c.email || authUser.email,
        phone: c.phone,
        address: c.address,
        apartment: c.apartment,
        city: c.city,
        state: c.state,
        pinCode: c.pinCode,
        country: c.country || "IN",
      });
      customerId = customer._id.toString();
    } else if (c.email || c.phone) {
      // Guest / lightweight customer upsert by email or phone
      const existing =
        (c.email
          ? await Customer.findOne({ email: c.email.trim().toLowerCase() })
          : null) ||
        (c.phone ? await Customer.findOne({ phone: c.phone.trim() }) : null);

      if (existing) {
        existing.name = name;
        if (c.email) existing.email = c.email.trim().toLowerCase();
        if (c.phone) existing.phone = c.phone.trim();
        if (firebaseUid) existing.firebaseUid = firebaseUid;
        existing.address = {
          firstName: c.firstName,
          lastName: c.lastName,
          address: c.address,
          apartment: c.apartment,
          city: c.city,
          state: c.state,
          pinCode: c.pinCode,
          phone: c.phone,
          country: c.country || "IN",
        };
        existing.city = c.city;
        existing.state = c.state;
        existing.pincode = c.pinCode;
        existing.lastVisit = new Date();
        if (!existing.source) existing.source = "checkout";
        await existing.save();
        customerId = existing._id.toString();
      } else {
        const created = await Customer.create({
          email: c.email?.trim().toLowerCase(),
          phone: c.phone.trim(),
          name,
          firebaseUid,
          source: "checkout",
          address: {
            firstName: c.firstName,
            lastName: c.lastName,
            address: c.address,
            apartment: c.apartment,
            city: c.city,
            state: c.state,
            pinCode: c.pinCode,
            phone: c.phone,
            country: c.country || "IN",
          },
          city: c.city,
          state: c.state,
          pincode: c.pinCode,
          firstVisit: new Date(),
          lastVisit: new Date(),
        });
        customerId = created._id.toString();
        isNewGuest = true;
      }
    }

    const orderId = generateOrderId();

    const doc = await Order.create({
      orderId,
      customerId,
      firebaseUid,
      customer: {
        name,
        email: c.email,
        phone: c.phone,
        address: c.address,
        apartment: c.apartment,
        city: c.city,
        state: c.state,
        pinCode: c.pinCode,
        country: c.country || "IN",
      },
      items: lines.map((line) => ({
        productId: line.productId,
        slug: line.slug,
        name: line.name,
        image: line.image,
        size: line.size,
        color: line.color,
        quantity: line.quantity,
        price: line.price,
        salePrice: line.salePrice ?? undefined,
        hsn: line.hsn,
        gstRate: line.gstRate,
      })),
      subtotal: totals.subtotal,
      discount: totals.discountAmount,
      shipping: totals.shipping,
      codCharge: totals.codCharge,
      prepaidDiscount: totals.prepaidDiscount,
      total: totals.total,
      paymentMethod,
      paymentStatus,
      razorpayOrderId,
      razorpayPaymentId,
      couponCode: coupon?.code,
      status: "Confirmation Pending",
    });

    // Auto-decrement inventory for ordered items
    const inventoryItems = lines.map((line) => ({
      productId: line.productId,
      size: line.size,
      color: line.color || "",
      quantity: line.quantity,
    }));
    try {
      const { adjustInventory } = await import("@/services/inventory");
      await adjustInventory(inventoryItems, false, {
        reason: "order",
        orderId,
        actor: "checkout",
      });
    } catch (invErr) {
      await Order.deleteOne({ _id: doc._id });
      throw invErr;
    }

    if (coupon?.code) {
      await Coupon.updateOne(
        { code: coupon.code },
        { $inc: { usedCount: 1 } }
      );
    }

    if (customerId) {
      await Customer.findByIdAndUpdate(customerId, {
        $inc: { totalOrders: 1, totalSpent: totals.total },
        $set: { lastPurchase: new Date() },
      });
    }

    // Mark synced carts purchased
    const cartFilter: Record<string, unknown> = {};
    if (firebaseUid) cartFilter.firebaseUid = firebaseUid;
    else if (c.email) cartFilter.email = c.email.trim().toLowerCase();
    if (Object.keys(cartFilter).length) {
      await Cart.updateMany(cartFilter, {
        $set: { status: "purchased", lastUpdated: new Date() },
      });
    }

    const orderDto = toOrder(doc.toObject());

    waitUntil(Promise.all([
      sendOrderPlaced({
        email: c.email || orderDto.customer.email,
        phone: c.phone || orderDto.customer.phone,
        name,
        orderId,
        total: totals.total,
        customerId,
      }).catch((e) => console.error("[order_placed]", e)),
      
      ...(isNewGuest ? [
        sendWelcome({
          email: c.email || orderDto.customer.email,
          phone: c.phone || orderDto.customer.phone,
          name,
          customerId,
        }).catch((e) => console.error("[welcome]", e))
      ] : []),
      
      sendAdminNewOrderAlert(orderId).catch((e) => console.error("[admin_alert]", e))
    ]));

    return jsonCreated({
      order: orderDto,
      amountPaidNow: totals.amountToPayNow,
      payOnDelivery:
        paymentMethod === "partial"
          ? totals.total - totals.advanceAmount
          : paymentMethod === "cod"
            ? totals.total
            : 0,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
