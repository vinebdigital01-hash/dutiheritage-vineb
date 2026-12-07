import { connectDB } from "@/lib/mongodb";
import { Order, ReturnRequest, ORDER_STATUSES, Customer } from "@/models";
import { verifyIdToken, AuthError, getStaffRole, requireAuth } from "@/lib/auth";
import { OPS_WRITE } from "@/lib/rbac";
import { toOrder } from "@/lib/mappers";
import {
  handleApiError,
  jsonOk,
  jsonCreated,
  requireMongo,
  generateOrderId,
  ApiError,
} from "@/lib/api";
import { buildAdminOrderFilter, parsePageParams } from "@/lib/order-workspace";

/**
 * GET /api/orders
 *  - Admin: paginated list (?q=&status=&paymentMethod=&city=&from=&to=&page=&limit=)
 *  - User: own orders (Bearer token), with latest returnRequest when present
 *
 * POST /api/orders
 *  - Create order (guest OK; attach firebaseUid if Bearer present)
 */
export async function GET(request: Request) {
  try {
    requireMongo();
    await connectDB();

    const authHeader = request.headers.get("authorization");
    if (!authHeader) {
      throw new AuthError("Authorization required", 401);
    }

    const authUser = await verifyIdToken(authHeader);
    const admin = Boolean(await getStaffRole(authUser.email));
    const { searchParams } = new URL(request.url);

    let filter: Record<string, unknown>;
    if (admin) {
      filter = buildAdminOrderFilter({
        status: searchParams.get("status"),
        q: searchParams.get("q"),
        paymentMethod: searchParams.get("paymentMethod"),
        city: searchParams.get("city"),
        from: searchParams.get("from"),
        to: searchParams.get("to"),
        cancelRequestState: searchParams.get("cancelRequestState"),
      });
    } else {
      // 1. Find the customer's profile to extract their phone number
      const customerDoc = await Customer.findOne({
        $or: [
          { firebaseUid: authUser.uid },
          ...(authUser.email ? [{ email: authUser.email.toLowerCase() }] : []),
        ],
      }).lean();

      // 2. Build multi-condition filter: match by firebaseUid, customerId, or phone
      const orConditions: Record<string, unknown>[] = [
        { firebaseUid: authUser.uid },
      ];

      if (customerDoc?._id) {
        orConditions.push({ customerId: customerDoc._id });
      }

      // Match by phone number (clean last 10 digits to match regex)
      const rawPhone = customerDoc?.phone || (authUser.token as any)?.phone_number;
      if (rawPhone) {
        const digits = String(rawPhone).replace(/\D/g, "");
        const last10 = digits.slice(-10);
        if (last10) {
          orConditions.push({ "customer.phone": new RegExp(last10 + "$") });
        }
      }

      filter = { $or: orConditions };

      const status = searchParams.get("status");
      if (status) {
        if (!(ORDER_STATUSES as readonly string[]).includes(status)) {
          throw new ApiError(`Invalid status. Allowed: ${ORDER_STATUSES.join(", ")}`);
        }
        filter.status = status;
      }
    }

    const { page, pageSize, skip } = parsePageParams(searchParams);

    const [docs, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(),
      Order.countDocuments(filter),
    ]);

    let returnByOrder = new Map<
      string,
      { status: string; type?: string; rejectReason?: string | null }
    >();

    if (!admin && docs.length > 0) {
      const orderIds = docs.map((d) => String(d.orderId || "")).filter(Boolean);
      const returns = await ReturnRequest.find({ orderId: { $in: orderIds } })
        .sort({ createdAt: -1 })
        .lean();
      for (const r of returns) {
        const oid = String(r.orderId || "");
        if (!oid || returnByOrder.has(oid)) continue;
        returnByOrder.set(oid, {
          status: String(r.status || "requested"),
          type: r.type ? String(r.type) : "return",
          rejectReason: r.rejectReason ? String(r.rejectReason) : null,
        });
      }
    }

    return jsonOk({
      orders: docs.map((d) => {
        const order = toOrder(d, { includeTimeline: false });
        if (admin) return order;
        return {
          ...order,
          returnRequest: returnByOrder.get(order.orderId) || null,
        };
      }),
      count: docs.length,
      total,
      page,
      pageSize,
      pages: Math.max(1, Math.ceil(total / pageSize)),
      isAdmin: admin,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    requireMongo();
    await requireAuth(request, { admin: true, roles: OPS_WRITE });
    await connectDB();

    let firebaseUid: string | undefined;
    let customerId: string | undefined;

    const authHeader = request.headers.get("authorization");
    if (authHeader?.startsWith("Bearer ")) {
      try {
        const authUser = await verifyIdToken(authHeader);
        firebaseUid = authUser.uid;
      } catch {
        // Guest checkout may send a bad token — ignore and continue as guest
      }
    }

    const body = await request.json();
    const customer = body.customer;
    if (!customer?.name || !customer?.phone || !customer?.address) {
      throw new ApiError("customer.name, customer.phone, and customer.address are required");
    }
    if (!customer.city || !customer.state || !customer.pinCode) {
      throw new ApiError("customer.city, customer.state, and customer.pinCode are required");
    }

    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) throw new ApiError("items must be a non-empty array");

    for (const item of items) {
      if (!item.productId || !item.name || !item.quantity || item.price == null) {
        throw new ApiError(
          "Each item needs productId, name, quantity, and price"
        );
      }
    }

    const paymentMethod = body.paymentMethod as "prepaid" | "cod" | "partial";
    if (!["prepaid", "cod", "partial"].includes(paymentMethod)) {
      throw new ApiError("paymentMethod must be prepaid, cod, or partial");
    }

    const subtotal = Number(body.subtotal);
    const total = Number(body.total);
    if (Number.isNaN(subtotal) || Number.isNaN(total)) {
      throw new ApiError("subtotal and total are required numbers");
    }

    if (body.customerId) customerId = String(body.customerId);

    const paymentStatus =
      paymentMethod === "cod"
        ? "pending"
        : paymentMethod === "partial"
          ? "partially_paid"
          : body.paymentStatus || "pending";

    const doc = await Order.create({
      orderId: body.orderId || generateOrderId(),
      customerId,
      firebaseUid,
      customer: {
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
        address: customer.address,
        apartment: customer.apartment,
        city: customer.city,
        state: customer.state,
        pinCode: customer.pinCode,
        country: customer.country || "IN",
      },
      items: items.map(
        (item: {
          productId: string;
          slug?: string;
          name: string;
          image?: string;
          size?: string;
          color?: string;
          quantity: number;
          price: number;
          salePrice?: number;
        }) => ({
          productId: String(item.productId),
          slug: item.slug,
          name: String(item.name),
          image: item.image,
          size: item.size,
          color: item.color,
          quantity: Number(item.quantity),
          price: Number(item.price),
          salePrice: item.salePrice,
        })
      ),
      subtotal,
      discount: Number(body.discount ?? 0),
      shipping: Number(body.shipping ?? 0),
      codCharge: Number(body.codCharge ?? 0),
      prepaidDiscount: Number(body.prepaidDiscount ?? 0),
      total,
      paymentMethod,
      paymentStatus,
      razorpayOrderId: body.razorpayOrderId,
      razorpayPaymentId: body.razorpayPaymentId,
      couponCode: body.couponCode,
      status: body.status || "Confirmation Pending",
      notes: body.notes,
    });

    return jsonCreated({ order: toOrder(doc.toObject()) });
  } catch (error) {
    return handleApiError(error);
  }
}
