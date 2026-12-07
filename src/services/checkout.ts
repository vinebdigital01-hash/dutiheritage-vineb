import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Product, Settings } from "@/models";
import { ApiError } from "@/lib/api";
import {
  assertLineInStock,
  availableStock,
  enforcesInventory,
  resolveInventorySize,
} from "@/services/inventory";

export type CheckoutSettings = {
  freeShippingAbove: number;
  flatShippingFee: number;
  codExtraCharge: number;
  prepaidDiscount: { type: "FLAT" | "PERCENT"; value: number };
  partialCodAdvance: number;
  codPrefixes: string[];
  codPincodes: string[];
  codCities: string[];
  codMode: "ALL_INDIA" | "CITY_LIST" | "PINCODE_LIST";
  codEnabled: boolean;
  stateShippingRates?: StateShippingRate[];
  shippingRates?: { regions?: string; freeAbove: number; amount: number; freeShippingAbove?: number; flatShippingFee?: number }[];
};

import {
  type StateShippingRate,
  getShippingForLocation,
} from "@/lib/pincode-lookup";
export { type StateShippingRate, getShippingForLocation };

const DEFAULT_SETTINGS: CheckoutSettings = {
  freeShippingAbove: 999,
  flatShippingFee: 99,
  codExtraCharge: 49,
  prepaidDiscount: { type: "FLAT", value: 50 },
  partialCodAdvance: 199,
  codPrefixes: [
    "1100",
    "4000",
    "5600",
    "3020",
    "5000",
    "6000",
    "7000",
    "3800",
    "4110",
    "2260",
    "2080",
  ],
  codPincodes: [],
  codCities: [],
  codMode: "PINCODE_LIST",
  codEnabled: true,
  stateShippingRates: [
    {
      name: "Delhi NCR & Local",
      states: ["Delhi", "Haryana"],
      cities: [],
      flatShippingFee: 49,
      freeShippingAbove: 499,
    },
    {
      name: "Northeast & Remote",
      states: [
        "Assam",
        "Meghalaya",
        "Manipur",
        "Mizoram",
        "Nagaland",
        "Tripura",
        "Arunachal Pradesh",
        "Sikkim",
      ],
      cities: [],
      flatShippingFee: 149,
      freeShippingAbove: 1499,
    },
  ],
};

export async function getCheckoutSettings(): Promise<CheckoutSettings> {
  if (!process.env.MONGODB_URI) return DEFAULT_SETTINGS;

  await connectDB();
  const doc = await Settings.findById("cod").lean();
  if (!doc) return DEFAULT_SETTINGS;

  let rawRates = (doc as any).stateShippingRates;
  if (rawRates === undefined) {
    try {
      const raw = await Settings.collection.findOne({ _id: "cod" as any });
      if (raw && (raw as any).stateShippingRates !== undefined) {
        rawRates = (raw as any).stateShippingRates;
      }
    } catch {
      // ignore
    }
  }
  const stateShippingRates: StateShippingRate[] = Array.isArray(rawRates)
    ? rawRates.map((r: any) => ({
        id: r._id?.toString() || r.id,
        name: String(r.name || ""),
        states: Array.isArray(r.states) ? r.states : [],
        cities: Array.isArray(r.cities) ? r.cities : [],
        flatShippingFee: Number(r.flatShippingFee ?? 99),
        freeShippingAbove: Number(r.freeShippingAbove ?? 999),
      }))
    : DEFAULT_SETTINGS.stateShippingRates || [];

  return {
    freeShippingAbove: doc.freeShippingAbove ?? DEFAULT_SETTINGS.freeShippingAbove,
    flatShippingFee: doc.flatShippingFee ?? DEFAULT_SETTINGS.flatShippingFee,
    codExtraCharge: doc.codExtraCharge ?? DEFAULT_SETTINGS.codExtraCharge,
    prepaidDiscount: {
      type: (doc.prepaidDiscount?.type as "FLAT" | "PERCENT") || "FLAT",
      value: doc.prepaidDiscount?.value ?? 50,
    },
    partialCodAdvance:
      doc.partialCodAdvance ?? DEFAULT_SETTINGS.partialCodAdvance,
    codPrefixes: doc.codPrefixes?.length
      ? doc.codPrefixes
      : DEFAULT_SETTINGS.codPrefixes,
    codPincodes: doc.codPincodes ?? [],
    codCities: doc.codCities ?? [],
    codMode: (doc.codMode as CheckoutSettings["codMode"]) || "PINCODE_LIST",
    codEnabled: doc.codEnabled !== false,
    stateShippingRates,
  };
}

export function isCodAvailableForPin(
  pin: string,
  settings: CheckoutSettings,
  city?: string
): boolean {
  if (!settings.codEnabled) return false;
  if (settings.codMode === "ALL_INDIA") return true;
  if (pin.length !== 6) return false;

  if (settings.codMode === "CITY_LIST") {
    if (!city) return false;
    const normalized = city.trim().toLowerCase();
    return settings.codCities.some((c) => {
      const target = c.trim().toLowerCase();
      return target && (target === normalized || normalized.includes(target) || target.includes(normalized));
    });
  }

  // PINCODE_LIST: exact match OR prefix match
  if (settings.codPincodes.some((p) => p.trim() === pin)) return true;
  if (settings.codPrefixes.some((p) => {
    const prefix = p.trim();
    return prefix.length > 0 && pin.startsWith(prefix);
  })) return true;
  return false;
}

export type CartLineInput = {
  productId: string;
  quantity: number;
  size?: string;
  color?: string;
};

export type PricedLine = {
  productId: string;
  slug: string;
  name: string;
  image: string;
  collectionId: string;
  size?: string;
  color?: string;
  quantity: number;
  price: number;
  salePrice?: number | null;
  hsn?: string;
  gstRate?: number;
  codAvailable?: boolean;
  isPartialCOD?: boolean;
  partialCODAdvance?: number;
};

export async function priceCartLines(
  lines: CartLineInput[]
): Promise<PricedLine[]> {
  if (!lines.length) throw new ApiError("Cart is empty");

  await connectDB();
  const ids = [...new Set(lines.map((l) => l.productId))].filter((id) =>
    mongoose.Types.ObjectId.isValid(id)
  );

  if (ids.length === 0) {
    throw new ApiError(
      "No valid product ids in cart. Clear your cart and add products again after seeding MongoDB.",
      400
    );
  }

  const products = await Product.find({ isActive: true })
    .where("_id")
    .in(ids)
    .lean();

  const byId = new Map(products.map((p) => [p._id.toString(), p]));

  return lines.map((line) => {
    const product = byId.get(line.productId);
    if (!product) {
      throw new ApiError(`Product not found or inactive: ${line.productId}`, 400);
    }
    const qty = Math.max(1, Number(line.quantity) || 1);
    const size = resolveInventorySize(product, line.size, line.color);
    assertLineInStock(product, size, qty, line.color);

    return {
      productId: line.productId,
      slug: product.slug,
      name: product.name,
      image: product.image,
      collectionId: String(product.collectionId ?? ""),
      size,
      color: line.color,
      quantity: qty,
      price: product.price,
      salePrice: product.salePrice ?? null,
      hsn: (product as { hsn?: string }).hsn || "6104",
      gstRate: Number((product as { gstRate?: number }).gstRate ?? 5),
      codAvailable: product.codAvailable !== false,
      isPartialCOD: Boolean(product.isPartialCOD),
      partialCODAdvance: Number(product.partialCODAdvance || 0),
    };
  });
}

export type CartLineIssue = {
  productId: string;
  size?: string;
  name: string;
  type: "not_found" | "out_of_stock" | "price_changed";
  message: string;
  availableQty?: number;
  livePrice?: number;
  cartPrice?: number;
};

export type InspectableCartLine = CartLineInput & { unitPrice?: number };

/** Per-line stock and price check for checkout UI. Does not throw on the first bad line. */
export async function inspectCartLines(
  lines: InspectableCartLine[]
): Promise<{ valid: boolean; issues: CartLineIssue[]; lines: PricedLine[] }> {
  if (!lines.length) {
    return { valid: true, issues: [], lines: [] };
  }

  await connectDB();
  const ids = [...new Set(lines.map((l) => l.productId))].filter((id) =>
    mongoose.Types.ObjectId.isValid(id)
  );
  const products = ids.length
    ? await Product.find({ isActive: true }).where("_id").in(ids).lean()
    : [];
  const byId = new Map(products.map((p) => [p._id.toString(), p]));

  const issues: CartLineIssue[] = [];
  const priced: PricedLine[] = [];

  for (const line of lines) {
    const qty = Math.max(1, Number(line.quantity) || 1);
    const product = byId.get(line.productId);
    if (!product) {
      issues.push({
        productId: line.productId,
        size: line.size,
        name: "This item",
        type: "not_found",
        message: "An item in your cart is no longer available. Please remove it.",
      });
      continue;
    }

    const size = resolveInventorySize(product, line.size, line.color);
    const livePrice = Number(product.salePrice ?? product.price);
    const name = product.name;

    if (enforcesInventory(product)) {
      const stock = availableStock(product, size, line.color);
      if (stock < qty) {
        const variantLabel = [
          size ? `Size: ${size}` : "",
          line.color ? `Color: ${line.color}` : "",
        ]
          .filter(Boolean)
          .join(", ");
        issues.push({
          productId: line.productId,
          size,
          name,
          type: "out_of_stock",
          availableQty: stock,
          message:
            stock <= 0
              ? `${name}${variantLabel ? ` (${variantLabel})` : ""} is sold out. Please remove it.`
              : `Only ${stock} left for ${name}${variantLabel ? ` (${variantLabel})` : ""}. Reduce the quantity.`,
        });
        continue;
      }
    }

    if (typeof line.unitPrice === "number" && Number.isFinite(line.unitPrice)) {
      const cartPaise = Math.round(line.unitPrice * 100);
      const livePaise = Math.round(livePrice * 100);
      if (cartPaise !== livePaise) {
        issues.push({
          productId: line.productId,
          size,
          name,
          type: "price_changed",
          livePrice,
          cartPrice: line.unitPrice,
          message: `${name} is now ₹${livePrice.toLocaleString("en-IN")} (was ₹${line.unitPrice.toLocaleString("en-IN")}). You will be charged the current price.`,
        });
      }
    }

    priced.push({
      productId: line.productId,
      slug: product.slug,
      name,
      image: product.image,
      collectionId: String(product.collectionId ?? ""),
      size,
      color: line.color,
      quantity: qty,
      price: product.price,
      salePrice: product.salePrice ?? null,
      hsn: (product as { hsn?: string }).hsn || "6104",
      gstRate: Number((product as { gstRate?: number }).gstRate ?? 5),
      codAvailable: product.codAvailable !== false,
      isPartialCOD: Boolean(product.isPartialCOD),
      partialCODAdvance: Number(product.partialCODAdvance || 0),
    });
  }

  const blocking = issues.some((i) => i.type !== "price_changed");
  return { valid: !blocking, issues, lines: priced };
}

export async function resolveCouponDiscount(
  code: string | undefined | null,
  subtotal: number,
  opts?: { 
    productIds?: string[]; 
    collectionIds?: string[];
    items?: Array<{ productId: string; collectionId?: string; price: number; quantity: number; }>;
    customerPhone?: string;
    customerEmail?: string;
    firebaseUid?: string;
  }
): Promise<{ code: string; amount: number } | null> {
  if (!code?.trim()) return null;
  const { validateCouponCode } = await import("@/lib/coupons");
  const result = await validateCouponCode({
    code,
    subtotal,
    productIds: opts?.productIds,
    collectionIds: opts?.collectionIds,
    items: opts?.items,
    customerPhone: opts?.customerPhone,
    customerEmail: opts?.customerEmail,
    firebaseUid: opts?.firebaseUid,
  });
  return { code: result.code, amount: result.amount };
}

export function computeCheckoutTotals(input: {
  lines: PricedLine[];
  paymentMethod: "prepaid" | "cod" | "partial";
  settings: CheckoutSettings;
  discountAmount: number;
  pinCode: string;
  city?: string;
  state?: string;
}) {
  const { lines, paymentMethod, settings, discountAmount, pinCode, city, state } =
    input;

  const subtotal = lines.reduce(
    (sum, line) => sum + (line.salePrice ?? line.price) * line.quantity,
    0
  );

  const locShipping = getShippingForLocation(subtotal, settings, state, city);
  const isFreeShipping = locShipping.isFreeShipping;
  const shipping = locShipping.shipping;

  if (paymentMethod === "cod" || paymentMethod === "partial") {
    if (!isCodAvailableForPin(pinCode, settings, city)) {
      throw new ApiError("COD is not available for this pincode", 400);
    }
  }

  if (paymentMethod === "cod") {
    const allowFullCod = lines.every((l) => l.codAvailable !== false);
    if (!allowFullCod) {
      throw new ApiError(
        "Full Cash on Delivery is not available for one or more items in your cart. Please select Partial COD or pay online.",
        400
      );
    }
  }

  if (paymentMethod === "partial") {
    const allowPartial = lines.every(
      (l) => l.codAvailable !== false || l.isPartialCOD === true
    );
    if (!allowPartial) {
      throw new ApiError(
        "Cash on Delivery is not available for one or more items in your cart. Please pay online.",
        400
      );
    }
  }

  const codCharge = paymentMethod === "cod" ? settings.codExtraCharge : 0;

  let prepaidDiscount = 0;
  if (paymentMethod === "prepaid") {
    prepaidDiscount =
      settings.prepaidDiscount.type === "PERCENT"
        ? Math.round((subtotal * settings.prepaidDiscount.value) / 100)
        : settings.prepaidDiscount.value;
  }

  const total = Math.max(
    0,
    subtotal + shipping - discountAmount + codCharge - prepaidDiscount
  );

  const productAdvanceTotal = lines.reduce(
    (sum, l) => sum + (l.isPartialCOD ? (l.partialCODAdvance || 0) * l.quantity : 0),
    0
  );
  const targetAdvance = productAdvanceTotal > 0 ? productAdvanceTotal : settings.partialCodAdvance;

  const advanceAmount =
    paymentMethod === "partial"
      ? Math.min(targetAdvance, total)
      : 0;

  const amountToPayNow =
    paymentMethod === "cod"
      ? 0
      : paymentMethod === "partial"
        ? advanceAmount
        : total;

  return {
    subtotal,
    shipping,
    discountAmount,
    codCharge,
    prepaidDiscount,
    total,
    advanceAmount,
    amountToPayNow,
    isFreeShipping,
    flatShippingFee: locShipping.flatShippingFee,
    freeShippingAbove: locShipping.freeShippingAbove,
    appliedRuleName: locShipping.appliedRuleName,
  };
}
