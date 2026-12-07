"use client";
import React, { useState, useEffect, useMemo } from "react";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { TrustBadges } from "@/components/TrustBadges";

import Image from "next/image";
import { CldImage } from "next-cloudinary";
import { useRouter } from "next/navigation";
import { useAppContext } from "@/context/AppContext";
import { getCatalogProducts } from "@/app/actions";
import { authHeaders, openRazorpayCheckout } from "@/lib/checkout-client";
import { syncCartToServer } from "@/lib/cart-client";
import { trackEvent } from "@/lib/track-client";
import { trackMetaEvent } from "@/lib/meta-pixel";
import { Product } from "@/types";
import type { CheckoutSettings } from "@/services/checkout";
import { getShippingForLocation } from "@/lib/pincode-lookup";
import type { PublicCouponDTO } from "@/lib/coupons";
import { auth } from "@/lib/firebase";
import { RecaptchaVerifier, signInWithPhoneNumber, linkWithPhoneNumber, ConfirmationResult } from "firebase/auth";

const isCloudinary = (src: string) => {
  if (!src) return false;
  if (src.includes("res.cloudinary.com")) return true;
  if (src.startsWith("/") || src.startsWith("http") || src.startsWith("blob:")) return false;
  return true;
};

const FALLBACK_SETTINGS: CheckoutSettings = {
  freeShippingAbove: 999,
  flatShippingFee: 99,
  codExtraCharge: 49,
  prepaidDiscount: { type: "FLAT", value: 50 },
  partialCodAdvance: 199,
  codPrefixes: ["1100", "4000", "5600", "3020", "5000", "6000", "7000", "3800", "4110", "2260", "2080"],
  codPincodes: [],
  codCities: [],
  codMode: "PINCODE_LIST",
  codEnabled: true,
  stateShippingRates: [],
  shippingRates: [],
};



let hasProcessedCheckoutUrl = false;

function CheckoutUrlHandler({ 
  onAutoApplyCoupon,
  onAutoFillPhone,
}: { 
  onAutoApplyCoupon: (code: string) => void;
  onAutoFillPhone?: (phone: string) => void;
}) {

  const searchParams = useSearchParams();
  const { addToCart, clearCart } = useAppContext();
  const [processed, setProcessed] = useState(false);

  useEffect(() => {
    if (hasProcessedCheckoutUrl) return;
    hasProcessedCheckoutUrl = true;
    
    const productSlug = searchParams?.get("product");
    const couponCode = searchParams?.get("coupon");
    const size = searchParams?.get("size") || "M";
    const phoneParam = searchParams?.get("phone");

    const applyData = async () => {
      try {
        if (phoneParam && onAutoFillPhone) {
          const digits = String(phoneParam).replace(/\D/g, "");
          const clean10 = digits.length >= 10 ? digits.slice(-10) : digits;
          if (clean10) {
            onAutoFillPhone(clean10);
          }
        }
        if (productSlug) {
          const res = await fetch(`/api/products?slug=${productSlug}`);
          if (res.ok) {
            const data = await res.json();
            if (data?.product) { 
              clearCart(); 
              addToCart(data.product, size); 
            }
          }
        }
        if (couponCode) {
          onAutoApplyCoupon(couponCode);
        }
        
        if (productSlug || couponCode || phoneParam) {
          const newUrl = new URL(window.location.href);
          newUrl.searchParams.delete("product");
          newUrl.searchParams.delete("size");
          newUrl.searchParams.delete("coupon");
          newUrl.searchParams.delete("phone");
          window.history.replaceState({}, "", newUrl.toString());
        }
      } catch (err) {
        console.error("Direct checkout link error:", err);
      } finally {
        setProcessed(true);
      }
    };
    
    applyData();
  }, [searchParams, addToCart, processed, onAutoApplyCoupon, onAutoFillPhone]);

  return null;
}

export default function CheckoutPage() {
  const router = useRouter();
  const { cart, user, userProfile, clearCart, addToCart, updateQuantity, removeFromCart, isInitialized, wishlist } = useAppContext();
  const [discountCode, setDiscountCode] = useState("");
  const [discountApplied, setDiscountApplied] = useState<{
    code: string;
    type: "PERCENT" | "FLAT";
    value: number;
    scope?: string;
    targetIds?: string[];
  } | null>(null);
  const [discountError, setDiscountError] = useState("");
  const [saveToProfile, setSaveToProfile] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"prepaid" | "cod" | "partial">("prepaid");
  const [codAvailable, setCodAvailable] = useState<boolean | null>(null);
  const [codChecking, setCodChecking] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [liveProductMap, setLiveProductMap] = useState<
    Record<
      string,
      {
        price: number;
        salePrice: number | null;
        codAvailable: boolean;
        isPartialCOD: boolean;
        partialCODAdvance: number;
      }
    >
  >({});
  const [razorpayEnabled, setRazorpayEnabled] = useState(false);
  const [prepaidEnabled, setPrepaidEnabled] = useState(true);
  const [checkoutTimerEnabled, setCheckoutTimerEnabled] = useState(true);
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [addedCrossSell, setAddedCrossSell] = useState<Set<string>>(new Set());
  const [settings, setSettings] = useState<CheckoutSettings>(FALLBACK_SETTINGS);
  const [availableCoupons, setAvailableCoupons] = useState<PublicCouponDTO[]>([]);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [autoApplyTrigger, setAutoApplyTrigger] = useState<string | null>(null);

  // FOMO / Urgency States
  const [timeLeft, setTimeLeft] = useState(600); // 10 mins
  const [isMobileSummaryOpen, setIsMobileSummaryOpen] = useState(false);
  const [liveViewers, setLiveViewers] = useState(14);

  const [formData, setFormData] = useState({
    email: "", country: "India", firstName: "", lastName: "", address: "", apartment: "", city: "", state: "", pinCode: "", phone: ""
  });
  const [pincodeLoading, setPincodeLoading] = useState(false);
  const [pincodeError, setPincodeError] = useState("");

  const [indianStates, setIndianStates] = useState<{name: string; isoCode: string}[]>([]);
  const [indianCities, setIndianCities] = useState<{name: string}[]>([]);

  useEffect(() => {
    fetch("/api/checkout/locations?type=states")
      .then(r => r.json())
      .then(data => setIndianStates(data.states || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!formData.state) { setIndianCities([]); return; }
    const st = indianStates.find(s => s.name === formData.state);
    if (!st) return;
    fetch(`/api/checkout/locations?type=cities&stateCode=${st.isoCode}`)
      .then(r => r.json())
      .then(data => setIndianCities(data.cities || []))
      .catch(() => {});
  }, [formData.state, indianStates]);

  const [phoneVerified, setPhoneVerified] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [otpError, setOtpError] = useState("");
  const [mergeOtpEmail, setMergeOtpEmail] = useState("");
  const [mergeOtpInput, setMergeOtpInput] = useState("");
  const [isVerifyingMerge, setIsVerifyingMerge] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [confResult, setConfResult] = useState<ConfirmationResult | null>(null);

  // Auto-verify if logged in user's saved phone matches
  useEffect(() => {
    const cleanPhone = (p?: string) => p ? p.replace(/\D/g, "").slice(-10) : "";
    const currentPhone = cleanPhone(formData.phone);
    const savedPhone1 = cleanPhone(user?.phone);
    const savedPhone2 = cleanPhone(userProfile?.phone);
    
    if (currentPhone && currentPhone.length === 10 && (currentPhone === savedPhone1 || currentPhone === savedPhone2)) {
      setPhoneVerified(true);
      setOtpSent(false);
      setOtpError("");
    } else {
      setPhoneVerified(false);
      setOtpSent(false);
      setOtpInput("");
    }
  }, [formData.phone, user, userProfile]);

  const setupRecaptcha = () => {
    if (!(window as any).recaptchaVerifier) {
      (window as any).recaptchaVerifier = new RecaptchaVerifier(auth, "recaptcha-container", {
        size: "invisible",
      });
    }
  };

  const handleSendOtp = async () => {
    const phoneNum = formData.phone.trim().replace(/^\+91/, "").replace(/\s/g, "");
    if (!/^[6-9]\d{9}$/.test(phoneNum)) { setOtpError("Enter valid 10-digit phone number"); return; }
    
    setSendingOtp(true); 
    setOtpError("");
    
    try {
      setupRecaptcha();
      const appVerifier = (window as any).recaptchaVerifier;
      const formattedPhone = `+91${phoneNum}`;
      
      let confirmationResult;
      if (auth.currentUser && !auth.currentUser.isAnonymous) {
        confirmationResult = await linkWithPhoneNumber(auth.currentUser, formattedPhone, appVerifier);
      } else {
        confirmationResult = await signInWithPhoneNumber(auth, formattedPhone, appVerifier);
      }
      
      setConfResult(confirmationResult);
      setOtpSent(true);
    } catch (err: any) {
      console.error("Firebase OTP Error:", err);
      setOtpError(err.message || "Failed to send OTP. Try again.");
    }
    setSendingOtp(false);
  };

  const handleVerifyOtp = async () => {
    if (!confResult || !otpInput) return;
    setOtpError("");
    try {
      await confResult.confirm(otpInput);
      setPhoneVerified(true);
      setOtpSent(false);
    } catch (err: any) {
      console.error("OTP Verify Error:", err);
      setOtpError("Invalid OTP. Please check and try again.");
    }
  };

  useEffect(() => {
    getCatalogProducts().then(setCatalog).catch(() => setCatalog([]));

    fetch("/api/checkout/config?t=" + Date.now(), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setRazorpayEnabled(Boolean(data.razorpayEnabled));
        setPrepaidEnabled(data.prepaidEnabled !== false);
        setCheckoutTimerEnabled(data.checkoutTimer !== false);

          setSettings({
            freeShippingAbove: data.freeShippingAbove ?? FALLBACK_SETTINGS.freeShippingAbove,
            flatShippingFee: data.flatShippingFee ?? FALLBACK_SETTINGS.flatShippingFee,
            codExtraCharge: data.codExtraCharge ?? FALLBACK_SETTINGS.codExtraCharge,
            prepaidDiscount: data.prepaidDiscount ?? FALLBACK_SETTINGS.prepaidDiscount,
            partialCodAdvance: data.partialCodAdvance ?? FALLBACK_SETTINGS.partialCodAdvance,
            codPrefixes: data.codPrefixes ?? FALLBACK_SETTINGS.codPrefixes,
            codPincodes: data.codPincodes ?? [],
            codCities: data.codCities ?? [],
            codMode: data.codMode ?? "PINCODE_LIST",
            codEnabled: data.codEnabled !== false,
            stateShippingRates: data.stateShippingRates ?? [],
            shippingRates: data.shippingRates ?? [],
          });
      })
      .catch(() => {});
  }, []);

  // Fetch available coupons (generic public + personal coupons restricted to this customer's phone)
  const activePhone = formData.phone || userProfile?.phone || user?.phone || "";
  useEffect(() => {
    let cancelled = false;
    const cleanPhone = activePhone.replace(/\D/g, "").slice(-10);
    const query = cleanPhone ? `&phone=${encodeURIComponent(cleanPhone)}` : "";

    const fetchCoupons = async () => {
      try {
        const headers: Record<string, string> = {};
        if (auth.currentUser) {
          const token = await auth.currentUser.getIdToken().catch(() => null);
          if (token) headers["Authorization"] = `Bearer ${token}`;
        }
        const res = await fetch(`/api/coupons?public=1${query}`, { headers });
        if (res.ok && !cancelled) {
          const data = await res.json();
          if (data?.coupons) setAvailableCoupons(data.coupons);
        }
      } catch {
        // ignore
      }
    };

    fetchCoupons();
    return () => {
      cancelled = true;
    };
  }, [activePhone, user]);

  // Pre-fill from user profile
  useEffect(() => {
    if (user) {
      const defaultAddr = userProfile?.addresses?.find(a => a.isDefault) || userProfile?.addresses?.[0];
      setFormData(prev => ({
        ...prev,
        email: user.email || prev.email,
        firstName: defaultAddr?.firstName || userProfile?.name?.split(" ")[0] || user.name?.split(" ")[0] || prev.firstName,
        lastName: defaultAddr?.lastName || userProfile?.name?.split(" ").slice(1).join(" ") || user.name?.split(" ").slice(1).join(" ") || prev.lastName,
        phone: defaultAddr?.phone || user.phone || userProfile?.phone || prev.phone,
        address: defaultAddr?.address || userProfile?.address || prev.address,
        apartment: defaultAddr?.apartment || userProfile?.apartment || prev.apartment,
        city: defaultAddr?.city || userProfile?.city || prev.city,
        state: defaultAddr?.state || userProfile?.state || prev.state,
        pinCode: defaultAddr?.pinCode || userProfile?.pinCode || prev.pinCode,
        country: defaultAddr?.country || userProfile?.country || prev.country
      }));
    }
  }, [user, userProfile]);

  // Attach checkout email/phone to server cart for abandoned-cart recovery
  useEffect(() => {
    const email = formData.email.trim();
    const phone = formData.phone.trim();
    if (!email.includes("@") && !phone) return;
    if (cart.length === 0) return;
    const t = setTimeout(() => {
      void syncCartToServer({
        items: cart.map((item) => ({
          productId: item.id,
          size: item.selectedSize,
          color: item.selectedColor || undefined,
          quantity: item.quantity,
          price: item.salePrice || item.price,
          name: item.name,
          image: item.image,
        })),
        email: email.includes("@") ? email : undefined,
        phone: phone || undefined,
      });
    }, 1000);
    return () => clearTimeout(t);
  }, [formData.email, formData.phone, cart]);

  useEffect(() => {
    if (cart.length > 0) {
      trackEvent({ event: "checkout_start" });
    }
  }, [cart.length]);

  useEffect(() => {
    if (
      formData.address &&
      formData.city &&
      formData.pinCode &&
      formData.phone
    ) {
      trackEvent({ event: "checkout_shipping" });
    }
  }, [
    formData.address,
    formData.city,
    formData.pinCode,
    formData.phone,
  ]);

  // Countdown timer for FOMO banner
  useEffect(() => {
    if (timeLeft <= 0) return;
    const interval = setInterval(() => setTimeLeft(prev => prev - 1), 1000);
    return () => clearInterval(interval);
  }, [timeLeft]);

  // Live viewers simulation
  useEffect(() => {
    const interval = setInterval(() => {
      setLiveViewers(prev => prev + (Math.random() > 0.5 ? 1 : -1));
    }, 8000);
    return () => clearInterval(interval);
  }, []);

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const timeString = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;

  // Check COD availability & auto-detect location when pincode changes
  useEffect(() => {
    const pin = formData.pinCode.trim();
    if (pin.length === 6) {
      setCodChecking(true);
      setPincodeLoading(true);
      setPincodeError("");
      const timer = setTimeout(async () => {
        let detectedCity = formData.city;
        try {
          const locRes = await fetch(`/api/checkout/pincode-lookup?pincode=${pin}`);
          if (locRes.ok) {
            const locData = await locRes.json();
            if (locData.valid && locData.state) {
              const bestCity = formData.city?.trim() || locData.city || locData.district || "";
              detectedCity = bestCity;
              setFormData((prev) => ({
                ...prev,
                state: locData.state,
                city: bestCity,
              }));
              setPincodeError("");
            } else {
              setPincodeError("Pincode not recognized. Please check.");
            }
          }
        } catch (e) {
          console.error("Failed to fetch location for pincode", e);
        } finally {
          setPincodeLoading(false);
        }

        try {
          const res = await fetch("/api/settings/cod/check-pincode", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pinCode: pin, city: detectedCity }),
          });
          if (res.ok) {
            const data = await res.json();
            setCodAvailable(Boolean(data.available));
            if (!data.available) setPaymentMethod("prepaid");
          } else {
            setCodAvailable(null);
          }
        } catch {
          setCodAvailable(null);
        } finally {
          setCodChecking(false);
        }
      }, 300);
      return () => clearTimeout(timer);
    } else {
      setCodAvailable(null);
      setPincodeLoading(false);
      setPincodeError("");
    }
  }, [formData.pinCode]);

  const cartVerifyKey = cart
    .map((item) => `${item.id}:${item.selectedSize}:${item.selectedColor || ""}:${item.quantity}`)
    .join("|");

  // Always sync live product prices & COD/Partial-COD flags from MongoDB
  useEffect(() => {
    if (cart.length === 0) {
      setLiveProductMap({});
      setCheckoutError(null);
      return;
    }
    let cancelled = false;
    fetch("/api/checkout/verify-cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        items: cart.map((item) => ({
          productId: item.id,
          size: item.selectedSize,
          color: item.selectedColor || item.colors?.[0] || undefined,
          quantity: item.quantity,
        })),
      }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.lines)) {
          const nextMap: Record<
            string,
            {
              price: number;
              salePrice: number | null;
              codAvailable: boolean;
              isPartialCOD: boolean;
              partialCODAdvance: number;
            }
          > = {};
          for (const line of data.lines) {
            if (!line?.productId) continue;
            nextMap[line.productId] = {
              price: Number(line.price) || 0,
              salePrice: line.salePrice != null ? Number(line.salePrice) : null,
              codAvailable: line.codAvailable !== false,
              isPartialCOD: Boolean(line.isPartialCOD),
              partialCODAdvance: Number(line.partialCODAdvance || 0),
            };
          }
          setLiveProductMap(nextMap);
        }
        if (!data.valid) {
          setCheckoutError(
            data.error ||
              "Some items in your cart are no longer available. Please clear your cart and try again."
          );
        } else {
          setCheckoutError(null);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartVerifyKey]);

  const effectiveCart = React.useMemo(
    () =>
      cart.map((item) => {
        const live = liveProductMap[item.id];
        if (!live) return item;
        return {
          ...item,
          price: live.price,
          salePrice: live.salePrice ?? undefined,
          codAvailable: live.codAvailable,
          isPartialCOD: live.isPartialCOD,
          partialCODAdvance: live.partialCODAdvance,
        };
      }),
    [cart, liveProductMap]
  );

  // ---- PRICING CALCULATIONS (from live settings & state-specific shipping rules) ----
  const subtotal = effectiveCart.reduce((total, item) => total + ((item.salePrice || item.price) * item.quantity), 0);
  
  const shippingInfo = getShippingForLocation(
    subtotal,
    settings,
    formData.state,
    formData.city
  );
  const freeShippingAbove = shippingInfo.freeShippingAbove;
  const flatShippingFee = shippingInfo.flatShippingFee;
  const isFreeShipping = shippingInfo.isFreeShipping;
  const shipping = shippingInfo.shipping;
  const amountForFreeShipping = Math.max(0, freeShippingAbove - subtotal);

  const discountAmount = useMemo(() => {
    if (!discountApplied) return 0;
    // If restricted to specific products, discount ONLY applies to those items
    if (discountApplied.scope === "SPECIFIC_PRODUCTS" && discountApplied.targetIds?.length) {
      const targetSet = new Set(discountApplied.targetIds);
      const eligibleSubtotal = cart
        .filter((item) => targetSet.has(item.id) || (item.slug && targetSet.has(item.slug)))
        .reduce((sum, item) => sum + (item.salePrice || item.price) * item.quantity, 0);
      if (discountApplied.type === "PERCENT") {
        return Math.round((eligibleSubtotal * discountApplied.value) / 100);
      }
      return Math.min(discountApplied.value, eligibleSubtotal);
    }
    // If restricted to specific category, discount ONLY applies to items in that collection
    if (discountApplied.scope === "SPECIFIC_CATEGORY" && discountApplied.targetIds?.length) {
      const targetSet = new Set(discountApplied.targetIds);
      const eligibleSubtotal = cart
        .filter((item) => item.collectionId && targetSet.has(item.collectionId))
        .reduce((sum, item) => sum + (item.salePrice || item.price) * item.quantity, 0);
      if (discountApplied.type === "PERCENT") {
        return Math.round((eligibleSubtotal * discountApplied.value) / 100);
      }
      return Math.min(discountApplied.value, eligibleSubtotal);
    }
    // Default: ALL_PRODUCTS (applies to whole cart subtotal)
    if (discountApplied.type === "PERCENT") {
      return Math.round((subtotal * discountApplied.value) / 100);
    }
    return Math.min(discountApplied.value, subtotal);
  }, [discountApplied, cart, subtotal]);

  
  const isPinCodAvailable = codAvailable !== false;
  const productsAllowFullCod = effectiveCart.length > 0 && effectiveCart.every(item => item.codAvailable !== false);
  const isFinalFullCodAvailable = isPinCodAvailable && productsAllowFullCod;

  const productsAllowPartialCod =
    effectiveCart.length > 0 &&
    effectiveCart.every(item => item.codAvailable !== false || item.isPartialCOD === true);
  const isFinalPartialCodAvailable = isPinCodAvailable && productsAllowPartialCod;

  const productAdvanceAmount = effectiveCart.reduce(
    (sum, item) => sum + (item.isPartialCOD ? (item.partialCODAdvance || 0) * item.quantity : 0),
    0
  );
  const isPartialCodRequired = productAdvanceAmount > 0 && !productsAllowFullCod;

  React.useEffect(() => {
    if (paymentMethod === "cod" && !isFinalFullCodAvailable) {
      if (isFinalPartialCodAvailable) {
        setPaymentMethod("partial");
      } else if (prepaidEnabled) {
        setPaymentMethod("prepaid");
      }
    } else if (paymentMethod === "partial" && !isFinalPartialCodAvailable) {
      if (prepaidEnabled) {
        setPaymentMethod("prepaid");
      } else if (isFinalFullCodAvailable) {
        setPaymentMethod("cod");
      }
    } else if (paymentMethod === "prepaid" && !prepaidEnabled) {
      if (isFinalPartialCodAvailable) {
        setPaymentMethod("partial");
      } else if (isFinalFullCodAvailable) {
        setPaymentMethod("cod");
      }
    }
  }, [isFinalFullCodAvailable, isFinalPartialCodAvailable, paymentMethod, prepaidEnabled]);

  const codCharge = paymentMethod === "cod" ? settings.codExtraCharge : 0;
  const prepaidDiscount =
    paymentMethod === "prepaid"
      ? settings.prepaidDiscount.type === "PERCENT"
        ? Math.round((subtotal * settings.prepaidDiscount.value) / 100)
        : settings.prepaidDiscount.value
      : 0;
  const prepaidDiscountLabel =
    settings.prepaidDiscount.type === "PERCENT"
      ? `${settings.prepaidDiscount.value}%`
      : settings.prepaidDiscount.value.toLocaleString("en-IN");
  const total = Math.max(0, subtotal + shipping - discountAmount + codCharge - prepaidDiscount);
  const totalSavings = discountAmount + prepaidDiscount + (isFreeShipping ? flatShippingFee : 0);

  // Partial COD logic
  const dynamicAdvance = isPartialCodRequired ? productAdvanceAmount : settings.partialCodAdvance;
  const advanceAmount = Math.min(dynamicAdvance, total);
  const payOnDeliveryAmount = paymentMethod === "partial" ? total - advanceAmount : 0;
  const amountToPayNow = paymentMethod === "partial" ? advanceAmount : (paymentMethod === "cod" ? 0 : total);

  // ---- CROSS-SELL PRODUCTS ----
  const { title: crossSellTitle, products: crossSellProducts } = useMemo(() => {
    if (catalog.length === 0) return { title: "Complete Your Look", products: [] };
    const cartIds = new Set(cart.map(item => item.id));
    
    // 1. Wishlist Priority
    const wishlistItems = catalog.filter(p => wishlist?.includes(p.id) && !cartIds.has(p.id));
    if (wishlistItems.length > 0) {
      return { title: "From Your Wishlist", products: wishlistItems.slice(0, 4) };
    }

    const cartCollectionIds = new Set(cart.map(item => item.collectionId));
    const related = catalog.filter(p => cartCollectionIds.has(p.collectionId) && !cartIds.has(p.id)).slice(0, 6);
    if (related.length < 4) {
      const extra = catalog.filter(p => !cartIds.has(p.id) && !related.find(r => r.id === p.id) && p.tags?.includes("Bestseller")).slice(0, 4 - related.length);
      related.push(...extra);
    }
    return { title: "Complete Your Look", products: related.slice(0, 4) };
  }, [cart, catalog, wishlist]);

  // ---- HANDLERS ----
  
  useEffect(() => {
    if (autoApplyTrigger && cart.length > 0) {
      setDiscountCode(autoApplyTrigger);
      // Wait for React to update the state before calling handleApplyDiscount
      setTimeout(() => {
        handleApplyDiscount(new Event("submit") as any, autoApplyTrigger);
        setAutoApplyTrigger(null);
      }, 500);
    }
  }, [autoApplyTrigger, cart]);

  // Modified handleApplyDiscount to accept an optional code override
  const handleApplyDiscount = async (e: React.FormEvent, overrideCode?: string) => {
    if (e?.preventDefault) e.preventDefault();

    setDiscountError("");
    if (discountApplied) {
      setDiscountApplied(null);
      setDiscountCode("");
      return;
    }

    const code = (overrideCode || discountCode).trim().toUpperCase();
    if (!code) {
      setDiscountError("Enter a coupon code");
      return;
    }

    setValidatingCoupon(true);
    try {
      const res = await fetch("/api/coupons/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          subtotal,
          customerPhone: formData.phone || userProfile?.phone || user?.phone || undefined,
          productIds: cart.map((i) => i.id),
          collectionIds: cart.map((i) => i.collectionId),
          items: cart.map(i => ({
            productId: i.id,
            collectionId: i.collectionId,
            price: i.salePrice ?? i.price,
            quantity: i.quantity
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDiscountError(data.error || "Invalid coupon code");
        return;
      }
      setDiscountApplied({
        code: data.code,
        type: data.discountType,
        value: data.discountValue,
        scope: data.scope,
        targetIds: data.targetIds,
      });
    } catch {
      setDiscountError("Could not validate coupon. Try again.");
    } finally {
      setValidatingCoupon(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const fillSavedAddress = (addr: any) => {
    setFormData(prev => ({
      ...prev,
      firstName: addr.firstName || prev.firstName,
      lastName: addr.lastName || prev.lastName,
      phone: addr.phone || prev.phone,
      address: addr.address || prev.address,
      apartment: addr.apartment || prev.apartment,
      city: addr.city || prev.city,
      state: addr.state || prev.state,
      pinCode: addr.pinCode || prev.pinCode,
      country: addr.country || prev.country
    }));
  };

  const handleAddCrossSell = (product: Product) => {
    addToCart(product, product.sizes?.[0] || "Free Size");
    setAddedCrossSell(prev => new Set([...prev, product.id]));
  };

  const handleVerifyMerge = async () => {
    setIsVerifyingMerge(true);
    setCheckoutError(null);
    try {
      const hdrs = await authHeaders();
      const res = await fetch("/api/auth/verify-merge-otp", {
        method: "POST",
        headers: hdrs,
        body: JSON.stringify({ email: mergeOtpEmail, otp: mergeOtpInput })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid OTP");
      
      setMergeOtpEmail("");
      setMergeOtpInput("");
      setCheckoutError(null);
      
      // Re-submit the form
      const fakeEvent = { preventDefault: () => {} } as React.FormEvent;
      setTimeout(() => handlePaymentSubmit(fakeEvent), 300);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : "Invalid OTP");
    } finally {
      setIsVerifyingMerge(false);
    }
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if ((paymentMethod === "cod" || paymentMethod === "partial") && !phoneVerified) {
      setCheckoutError("Please verify your phone number with OTP before placing COD order.");
      setIsProcessing(false);
      return;
    }

    if (isProcessing) return;
    setCheckoutError(null);
    setIsProcessing(true);
    trackEvent({ event: "checkout_payment", metadata: { paymentMethod } });

    try {
      const customerName = `${formData.firstName} ${formData.lastName}`.trim();
      if (!customerName || !formData.phone || !formData.address || !formData.city || !formData.state || !formData.pinCode) {
        throw new Error("Please fill in all required shipping fields.");
      }

      if (paymentMethod === "cod") {
        if (codAvailable === false) {
          throw new Error("COD is not available for your pincode. Please pay online.");
        }
        if (!productsAllowFullCod) {
          throw new Error("Full Cash on Delivery is not available for one or more items in your cart. Please select Partial COD or pay online.");
        }
      }

      if (paymentMethod === "partial") {
        if (codAvailable === false) {
          throw new Error("COD is not available for your pincode. Please pay online.");
        }
        if (!productsAllowPartialCod) {
          throw new Error("Cash on Delivery is not available for one or more items in your cart. Please pay online.");
        }
      }

      const headers = await authHeaders();
      const items = cart.map((item) => ({
        productId: item.id,
        quantity: item.quantity,
        size: item.selectedSize,
        color: item.selectedColor || item.colors?.[0],
      }));

      let razorpay:
        | { orderId: string; paymentId: string; signature: string }
        | null = null;

      const needsOnlinePay =
        (paymentMethod === "prepaid" || paymentMethod === "partial") &&
        amountToPayNow > 0;

      if (needsOnlinePay && razorpayEnabled) {
        const createRes = await fetch("/api/checkout/create-razorpay-order", {
          method: "POST",
          headers,
          body: JSON.stringify({
          amount: amountToPayNow, // fallback
          paymentMethod,
          customer: {
            email: formData.email.includes("@") ? formData.email : "",
            firstName: formData.firstName,
            lastName: formData.lastName,
            name: customerName,
            phone: formData.phone,
            address: formData.address,
            apartment: formData.apartment,
            city: formData.city,
            state: formData.state,
            pinCode: formData.pinCode,
            country: "IN",
          },
          items,
          couponCode: discountApplied?.code || null,
        }),
        });
        const createData = await createRes.json();
        if (!createRes.ok) {
          if (createData.requiresMergeOtp) {
            const sendOtpHeaders = await authHeaders();
            fetch("/api/auth/send-merge-otp", {
              method: "POST",
              headers: sendOtpHeaders,
              body: JSON.stringify({ email: createData.email })
            }).catch(console.error);
            setMergeOtpEmail(createData.email);
            setIsProcessing(false);
            return;
          }
          throw new Error(createData.error || "Could not start payment");
        }

        const payment = await openRazorpayCheckout({
          key: createData.key,
          razorpayOrderId: createData.razorpayOrderId,
          amountPaise: createData.amount,
          name: customerName,
          email: formData.email,
          phone: formData.phone,
          description: `Duti Heritage order — ₹${amountToPayNow}`,
        });

        if (!payment) {
          throw new Error("Payment cancelled. Your order was not placed.");
        }

        razorpay = payment;
      } else if (needsOnlinePay && !razorpayEnabled) {
        // Dev fallback when Razorpay keys are missing
        console.warn("[checkout] Razorpay not configured — placing unpaid prepaid/partial order (dev)");
      }

      const placeRes = await fetch("/api/checkout/place-order", {
        method: "POST",
        headers,
        body: JSON.stringify({
          paymentMethod,
          customer: {
            email: formData.email.includes("@") ? formData.email : "",
            firstName: formData.firstName,
            lastName: formData.lastName,
            name: customerName,
            phone: formData.phone,
            address: formData.address,
            apartment: formData.apartment,
            city: formData.city,
            state: formData.state,
            pinCode: formData.pinCode,
            country: formData.country || "IN",
          },
          items,
          couponCode: discountApplied?.code || null,
          saveToProfile: Boolean(user && saveToProfile),
          razorpay,
          allowUnpaidDev: needsOnlinePay && !razorpayEnabled,
        }),
      });

      const placeData = await placeRes.json();
      if (!placeRes.ok) {
        if (placeData.requiresMergeOtp) {
          const sendOtpHeaders = await authHeaders();
          fetch("/api/auth/send-merge-otp", {
            method: "POST",
            headers: sendOtpHeaders,
            body: JSON.stringify({ email: placeData.email })
          }).catch(console.error);
          setMergeOtpEmail(placeData.email);
          setIsProcessing(false);
          return;
        }
        throw new Error(placeData.error || "Could not place order");
      }

      const orderId = placeData.order?.orderId as string;

      trackMetaEvent("Purchase", {
        content_ids: cart.map((i) => i.id),
        contents: cart.map((i) => ({
          id: i.id,
          quantity: i.quantity,
        })),
        currency: "INR",
        value: total,
        num_items: cart.reduce((n, i) => n + i.quantity, 0),
      });
      trackEvent({
        event: "purchase",
        metadata: { orderId, total, paymentMethod },
      });

      clearCart();
      router.push(`/checkout/success?orderId=${encodeURIComponent(orderId)}`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Something went wrong. Please try again.";
      setCheckoutError(message);
      setIsProcessing(false);
      setTimeout(() => {
        document.getElementById("checkout-error-msg")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 100);
    }
  };

  // ---- EMPTY CART ----
  if (cart.length === 0) {
    return (
      <main className="w-full min-h-[70vh] flex flex-col items-center justify-center px-4 py-16 bg-[var(--color-bg)]">
        <Suspense fallback={null}><CheckoutUrlHandler onAutoApplyCoupon={(code) => setAutoApplyTrigger(code)} onAutoFillPhone={(p) => setFormData(prev => ({ ...prev, phone: p }))} /></Suspense>
                <div className="max-w-[800px] w-full text-center">
          <h1 className="text-3xl font-serif tracking-[3px] uppercase mb-8">Checkout</h1>
          <div className="flex flex-col items-center gap-6">
            <p className="text-[var(--color-text-muted)]">Your cart is empty.</p>
            <Link href="/collections/all" className="border border-black px-8 py-3 text-[13px] tracking-[2px] uppercase hover:bg-black hover:text-white transition-colors">
              Continue Shopping
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // ============================================
  // SHARED ORDER SUMMARY CONTENT
  // ============================================
  const OrderSummaryContent = (
    <div className="flex flex-col w-full h-full">

      {/* FOMO Live Viewers */}
      <div className="mb-4 flex items-center gap-2 text-[12px] text-red-600 font-medium bg-red-50 py-2 px-3 rounded">
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
        </span>
        {liveViewers} people are viewing items in your cart
      </div>

      {/* Cart Items */}
      <div className="flex flex-col gap-4 mb-6">
        {effectiveCart.map((item) => (
          <div key={item.cartItemId} className="flex gap-4 items-center">
            <div className="relative w-16 h-16 rounded border border-[var(--color-border)] bg-white shrink-0 shadow-sm">
              {isCloudinary(item.image) ? (
                <CldImage src={item.image} alt={item.name} fill className="object-cover rounded" sizes="64px" />
              ) : (
                <Image src={item.image} alt={item.name} fill className="object-cover rounded" sizes="64px" />
              )}
            </div>
            <div className="flex flex-col flex-1">
              <span className="text-[14px] font-medium leading-tight">{item.name}</span>
              <span className="text-[12px] text-[var(--color-text-muted)]">
                Size: {item.selectedSize}
                {item.selectedColor ? ` · Color: ${item.selectedColor}` : ""}
              </span>
              <div className="flex items-center gap-3 mt-1.5">
                <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded px-1.5 py-0.5">
                  <button onClick={() => updateQuantity(item.cartItemId, -1)} disabled={item.quantity <= 1} className="text-[10px] text-gray-500 hover:text-black disabled:opacity-30 px-1">-</button>
                  <span className="text-[11px] text-gray-700 font-medium min-w-[12px] text-center">{item.quantity}</span>
                  <button onClick={() => updateQuantity(item.cartItemId, 1)} className="text-[10px] text-gray-500 hover:text-black px-1">+</button>
                </div>
                <button onClick={() => removeFromCart(item.cartItemId)} className="text-[10px] text-gray-400 hover:text-red-600 underline">Remove</button>
              </div>
            </div>
            <div className="text-[14px] font-medium">₹{((item.salePrice || item.price) * item.quantity).toLocaleString("en-IN")}</div>
          </div>
        ))}
      </div>

      {/* Discount Code */}
      <form onSubmit={handleApplyDiscount} className="flex gap-2 py-6 border-t border-b border-[var(--color-border)] mb-4">
        <div className="flex-1 flex flex-col">
          <input type="text" placeholder="Discount code" aria-label="Discount code" value={discountCode} onChange={(e) => { setDiscountCode(e.target.value); setDiscountError(""); }} disabled={!!discountApplied} className="w-full border border-[var(--color-border)] p-3 text-[14px] rounded focus:border-black outline-none transition-colors bg-white shadow-sm disabled:bg-gray-100" />
          {discountError && <p className="text-[12px] text-red-500 mt-1">{discountError}</p>}
        </div>
        <button type="submit" disabled={validatingCoupon} className={`px-6 text-[14px] font-medium rounded transition-colors shadow-sm shrink-0 h-[46px] ${discountApplied ? "bg-red-100 text-red-700 hover:bg-red-200" : "bg-gray-800 text-white hover:bg-black"} disabled:opacity-60`}>
          {discountApplied ? "Remove" : validatingCoupon ? "..." : "Apply"}
        </button>
      </form>

      {/* Available Coupons */}
      {!discountApplied && availableCoupons.length > 0 && (
        <div className="mb-6">
          <p className="text-[11px] text-[var(--color-text-muted)] mb-2 font-medium uppercase tracking-wider">Available coupons:</p>
          <div className="flex flex-wrap gap-2">
            {availableCoupons.map(c => (
              <button
                key={c.code}
                type="button"
                onClick={() => setDiscountCode(c.code)}
                className={`text-[11px] border border-dashed px-2.5 py-1.5 rounded transition-colors shadow-sm font-medium flex items-center gap-1.5 ${
                  c.isPersonalized
                    ? "border-green-600 bg-green-50 text-green-900 hover:border-green-700"
                    : "border-gray-400 bg-white hover:border-black"
                }`}
              >
                <span>
                  {c.code} — {c.discountType === "PERCENT" ? `${c.discountValue}% off` : `₹${c.discountValue} off`}
                  {c.minOrderAmount > 0 && <span className="font-normal text-gray-500"> (min ₹{c.minOrderAmount})</span>}
                </span>
                {c.isPersonalized && (
                  <span className="text-[9px] bg-green-200 text-green-850 px-1 py-0.5 rounded font-bold uppercase tracking-wider">
                    For You
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Totals */}
      <div className="flex flex-col gap-3 text-[14px]">
        <div className="flex justify-between">
          <span className="text-[var(--color-text-muted)]">Subtotal ({cart.reduce((t, i) => t + i.quantity, 0)} items)</span>
          <span className="font-medium">₹{subtotal.toLocaleString("en-IN")}</span>
        </div>

        {discountApplied && (
          <div className="flex justify-between text-green-700 font-medium">
            <span className="flex items-center gap-1">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line></svg>
              {discountApplied.code}
            </span>
            <span>- ₹{discountAmount.toLocaleString("en-IN")}</span>
          </div>
        )}

        {prepaidDiscount > 0 && (
          <div className="flex justify-between text-green-700 font-medium">
            <span>✨ Prepaid Discount</span>
            <span>- ₹{prepaidDiscount.toLocaleString("en-IN")}</span>
          </div>
        )}

        <div className="flex justify-between">
            <span className="text-[var(--color-text-muted)]">
              Shipping{shippingInfo.appliedRuleName ? ` (${shippingInfo.appliedRuleName})` : ""}
            </span>
            <span className="font-medium">{isFreeShipping ? <span className="text-green-700">FREE 🚀</span> : `₹${shipping.toLocaleString("en-IN")}`}</span>
          </div>
          
          {/* Moved Free Shipping Progress */}
          {!isFreeShipping && subtotal > 0 && (
            <div className="mt-2 p-3 rounded-lg bg-amber-50 border border-amber-100 shadow-sm">
              <p className="text-[12px] text-amber-800 font-medium mb-2">
                🚀 Add ₹{amountForFreeShipping.toLocaleString("en-IN")} more for <span className="font-bold">FREE Shipping!</span>
              </p>
              <div className="w-full bg-amber-200 rounded-full h-1.5">
                <div className="bg-amber-500 h-1.5 rounded-full transition-all duration-500" style={{ width: `${Math.min((subtotal / freeShippingAbove) * 100, 100)}%` }}></div>
              </div>
            </div>
          )}
          {isFreeShipping && (
            <div className="mt-2 p-2 rounded-lg bg-green-50 border border-green-100 shadow-sm text-[12px] text-green-700 font-medium flex items-center justify-center">
              🎉 You've unlocked <span className="font-bold ml-1">FREE Shipping!</span>
            </div>
          )}

        {codCharge > 0 && (
          <div className="flex justify-between text-amber-700 font-medium">
            <span>COD Handling Charge</span>
            <span>+ ₹{codCharge.toLocaleString("en-IN")}</span>
          </div>
        )}

        <div className="flex justify-between items-center mt-4 pt-4 border-t border-[var(--color-border)]">
          <span className="text-lg font-medium">Total</span>
          <div className="flex items-end gap-2">
            <span className="text-[12px] text-[var(--color-text-muted)] mb-1">INR</span>
            <span className="text-2xl font-bold">₹{total.toLocaleString("en-IN")}</span>
          </div>
        </div>

        {paymentMethod === "partial" && (
          <div className="flex flex-col gap-2 mt-2 pt-3 border-t border-dashed border-gray-300">
            <div className="flex justify-between items-center text-blue-800 font-bold bg-blue-50 p-2 rounded">
              <span>To Pay Now (Advance)</span>
              <span className="text-lg">₹{amountToPayNow.toLocaleString("en-IN")}</span>
            </div>
            <div className="flex justify-between items-center text-gray-700 font-medium px-2">
              <span>To Pay on Delivery</span>
              <span>₹{payOnDeliveryAmount.toLocaleString("en-IN")}</span>
            </div>
          </div>
        )}

        {totalSavings > 0 && (
          <div className="text-center mt-3 py-2.5 bg-green-50 border border-green-100 rounded-lg text-[13px] text-green-700 font-bold shadow-sm">
            🎊 You&apos;re saving ₹{totalSavings.toLocaleString("en-IN")} on this order!
          </div>
        )}
      </div>

      {/* CROSS-SELL: Complete Your Look */}
      {crossSellProducts.length > 0 && (
        <div className="mt-8 pt-6 border-t border-[var(--color-border)]">
          <h3 className="text-[14px] font-bold tracking-wide uppercase mb-4 flex items-center gap-2"> {crossSellTitle} </h3>
          <div className="flex flex-col gap-3">
            {crossSellProducts.map((product) => {
              const isAdded = addedCrossSell.has(product.id);
              const savings = product.salePrice ? product.price - product.salePrice : 0;
              return (
                <div key={product.id} className="flex items-center gap-3 p-2.5 bg-white border border-[var(--color-border)] rounded-lg hover:border-gray-400 transition-colors shadow-sm">
                  <div className="relative w-14 h-14 rounded bg-gray-50 shrink-0">
                    {isCloudinary(product.image) ? (
                      <CldImage src={product.image} alt={product.name} fill className="object-cover rounded" sizes="56px" />
                    ) : (
                      <Image src={product.image} alt={product.name} fill className="object-cover rounded" sizes="56px" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-medium truncate">{product.name}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[13px] font-bold">₹{(product.salePrice || product.price).toLocaleString("en-IN")}</span>
                      {product.salePrice && <span className="text-[11px] text-[var(--color-text-muted)] line-through">₹{product.price.toLocaleString("en-IN")}</span>}
                      {savings > 0 && <span className="text-[10px] text-white bg-red-600 px-1 rounded font-bold uppercase tracking-wider">Save ₹{savings.toLocaleString("en-IN")}</span>}
                    </div>
                  </div>
                  <button type="button" onClick={() => handleAddCrossSell(product)} disabled={isAdded} className={`text-[11px] font-bold uppercase tracking-wider px-4 py-2 rounded transition-colors shrink-0 shadow-sm ${isAdded ? "bg-green-100 text-green-800" : "bg-black text-white hover:bg-gray-800"}`}>
                    {isAdded ? "Added" : "Add"}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Upsell Nudge */}
          {!isFreeShipping && amountForFreeShipping > 0 && amountForFreeShipping <= 500 && (
            <div className="mt-4 p-3 border border-dashed border-green-400 rounded-lg bg-green-50 text-center shadow-sm">
              <p className="text-[12px] text-green-800">
                💡 <span className="font-bold">Pro tip:</span> Add one more item worth ₹{amountForFreeShipping.toLocaleString("en-IN")}+ to get <span className="font-bold">FREE shipping</span> &amp; save ₹{flatShippingFee}!
              </p>
            </div>
          )}
        </div>
      )}

      {/* Delivery Info */}
      <div className="mt-8 pt-4 border-t border-[var(--color-border)] flex flex-col gap-3 text-[12px] text-[var(--color-text-muted)]">
        <div className="flex items-center gap-3">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
          <span className="font-medium">Prepaid orders dispatched within 48 hours</span>
        </div>
        <div className="flex items-center gap-3">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
          <span className="font-medium">Delivery across India in 5-7 business days</span>
        </div>
        <div className="flex items-center gap-3">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline></svg>
          <span className="font-medium">Exchange on size &amp; defect issues (within 24 hrs)</span>
        </div>
      </div>
    </div>
  );

  return (
    <main className="w-full min-h-screen bg-[var(--color-bg)] pb-24 lg:pb-0">
      <Suspense fallback={null}><CheckoutUrlHandler onAutoApplyCoupon={(code) => setAutoApplyTrigger(code)} onAutoFillPhone={(p) => setFormData(prev => ({ ...prev, phone: p }))} /></Suspense>
      
      {/* 🚨 FOMO BANNER - TOP */}
      {checkoutTimerEnabled && timeLeft > 0 ? (
        <div className="bg-red-600 text-white text-[12px] md:text-[13px] text-center py-2 px-4 font-bold tracking-wide relative z-40 shadow-sm flex items-center justify-center gap-2">
          <span className="animate-bounce">🔥</span> 
          High demand! Your cart is reserved for 
          <span className="bg-white text-red-600 px-2 py-0.5 rounded ml-1">{timeString}</span>
        </div>
      ) : (
        <div className="bg-amber-500 text-white text-[12px] md:text-[13px] text-center py-2 px-4 font-bold tracking-wide relative z-40 shadow-sm flex items-center justify-center gap-2">
          <span>⏳</span> 
          Your reservation has expired! Complete checkout now before items sell out.
        </div>
      )}

      <div className="max-w-[1200px] mx-auto flex flex-col lg:flex-row min-h-screen">

        {/* ============================================ */}
        {/* MOBILE ORDER SUMMARY ACCORDION               */}
        {/* ============================================ */}
        <div className="lg:hidden w-full bg-gray-50 border-b border-[var(--color-border)]">
          <button 
            type="button"
            onClick={() => setIsMobileSummaryOpen(!isMobileSummaryOpen)}
            className="w-full flex items-center justify-between p-4 px-4 sm:px-6 hover:bg-gray-100 transition-colors"
          >
            <span className="flex items-center gap-2 text-[14px] text-blue-600 font-medium">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg>
              {isMobileSummaryOpen ? "Hide order summary" : "Show order summary"}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={`transform transition-transform ${isMobileSummaryOpen ? 'rotate-180' : ''}`}><polyline points="6 9 12 15 18 9"></polyline></svg>
            </span>
            <span className="text-lg font-bold">₹{total.toLocaleString("en-IN")}</span>
          </button>
          
          <div className={`overflow-hidden transition-all duration-300 ${isMobileSummaryOpen ? 'max-h-[2500px] opacity-100' : 'max-h-0 opacity-0'}`}>
            <div className="p-4 sm:px-6 pt-0 border-t border-[var(--color-border)]">
               {OrderSummaryContent}
            </div>
          </div>
        </div>

        {/* ============================================ */}
        {/* LEFT COLUMN: Forms                           */}
        {/* ============================================ */}
        <div className="w-full lg:w-[55%] xl:w-[60%] lg:pr-12 xl:pr-16 py-8 px-4 lg:px-8 lg:border-r border-[var(--color-border)]">
          
          {/* Desktop Logo */}
          <Link href="/" className="hidden lg:block text-3xl font-normal tracking-[3px] uppercase font-serif mb-8">
            DUTI HERITAGE
          </Link>

          {/* Social Proof Banner */}
          <div className="mb-8 p-4 bg-green-50 border border-green-200 rounded-lg flex gap-3 items-center shadow-sm">
            <div className="w-10 h-10 bg-green-100 rounded-full flex items-center justify-center shrink-0">
              <span className="text-xl">📦</span>
            </div>
            <div>
              <p className="text-[13px] font-bold text-green-800">Trusted by 10,000+ women across India</p>
              <p className="text-[12px] text-green-700">Join the Duti Heritage family today.</p>
            </div>
          </div>

          <form id="checkout-form" className="flex flex-col gap-8" onSubmit={handlePaymentSubmit}>

            {/* Contact */}
            <section>
              <div className="flex justify-between items-end mb-4">
                <h2 className="text-xl font-serif tracking-wide font-bold">Contact</h2>
                {!user && <Link href="/account" className="text-[13px] font-bold text-blue-600 hover:underline">Log in</Link>}
              </div>
              <input type="text" name="email" value={formData.email} onChange={handleInputChange} placeholder="Email (optional)" aria-label="Email address (optional)" className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all shadow-sm bg-white" />
              <input type="tel" name="phone" value={formData.phone} onChange={handleInputChange} placeholder="Mobile number (For delivery updates)" aria-label="Mobile number (For delivery updates)" className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all shadow-sm bg-white mt-3" required />
              <div className="flex items-center gap-2 mt-3">
                <input type="checkbox" id="news" className="w-4 h-4 accent-black rounded" defaultChecked />
                <label htmlFor="news" className="text-[14px] text-gray-600">
                  {formData.email.includes("@") ? "Email me with news and exclusive offers" : formData.email.trim() !== "" ? "Text me with news and exclusive offers" : "Email or text me with news and exclusive offers"}
                </label>
              </div>
            </section>

            {/* Delivery */}
            <section>
              <h2 className="text-xl font-serif tracking-wide font-bold mb-4">Delivery Address</h2>
              
              {userProfile?.addresses && userProfile.addresses.length > 0 && (
                <div className="mb-4">
                  <label className="text-[11px] text-gray-500 uppercase tracking-widest font-bold mb-2 block">Use a Saved Address</label>
                  <div className="flex gap-3 overflow-x-auto pb-2" style={{ scrollbarWidth: 'none' }}>
                    {userProfile.addresses.map((addr, idx) => (
                      <div 
                        key={idx} 
                        onClick={() => fillSavedAddress(addr)} 
                        className="border border-gray-200 rounded-lg p-3 min-w-[200px] max-w-[240px] cursor-pointer hover:border-black hover:bg-gray-50 transition-all shrink-0"
                      >
                        <p className="font-bold text-[13px] uppercase tracking-wider mb-1">{addr.label || "Saved Address"}</p>
                        <p className="text-[12px] text-gray-600 truncate">{addr.firstName} {addr.lastName}</p>
                        <p className="text-[12px] text-gray-600 truncate">{addr.address}</p>
                        <p className="text-[12px] text-gray-600 truncate">{addr.city}, {addr.pinCode}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="flex flex-col gap-3.5">
                <select aria-label="Country" name="country" value={formData.country} onChange={handleInputChange} className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all bg-white shadow-sm">
                  <option>India</option>
                  <option>United States</option>
                  <option>United Kingdom</option>
                </select>

                <div className="flex gap-3.5">
                  <input type="text" name="firstName" value={formData.firstName} onChange={handleInputChange} placeholder="First name" aria-label="First name" className="w-1/2 border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all bg-white shadow-sm" required />
                  <input type="text" name="lastName" value={formData.lastName} onChange={handleInputChange} placeholder="Last name" aria-label="Last name" className="w-1/2 border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all bg-white shadow-sm" required />
                </div>

                <input type="text" name="address" value={formData.address} onChange={handleInputChange} placeholder="Address (House No, Building, Street)" aria-label="Address (House No, Building, Street)" className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all bg-white shadow-sm" required />
                <input type="text" name="apartment" value={formData.apartment} onChange={handleInputChange} placeholder="Apartment, suite, etc. (optional)" aria-label="Apartment, suite, etc. (optional)" className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all bg-white shadow-sm" />

                {/* PIN code & Auto-detected State */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    name="pinCode"
                    value={formData.pinCode}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, "").slice(0, 6);
                      setFormData((prev) => ({ ...prev, pinCode: val }));
                    }}
                    placeholder="PIN code"
                    maxLength={6}
                    className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all bg-white shadow-sm font-medium tracking-wide"
                    required
                  />

                  <input
                    type="text"
                    name="state"
                    value={formData.state}
                    readOnly
                    placeholder="State"
                    aria-label="State"
                    className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg outline-none bg-gray-50 text-gray-800 cursor-default shadow-sm font-medium"
                    required
                  />
                </div>

                {/* City */}
                <div>
                  <input
                    type="text"
                    name="city"
                    list="cityList"
                    value={formData.city}
                    onChange={handleInputChange}
                    placeholder="City"
                    aria-label="City"
                    className="w-full border border-gray-300 p-3.5 text-[15px] rounded-lg focus:border-black focus:ring-1 focus:ring-black outline-none transition-all bg-white shadow-sm"
                    required
                  />
                  <datalist id="cityList">
                    {indianCities.map((c) => (
                      <option key={c.name} value={c.name} />
                    ))}
                  </datalist>
                </div>
              {/* OTP Verification for COD */}
              <div id="recaptcha-container"></div>
              {(paymentMethod === "cod" || paymentMethod === "partial") && !phoneVerified && (
                <div className="mt-2 space-y-2">
                  {!otpSent ? (
                    <button type="button" onClick={handleSendOtp} disabled={sendingOtp || !formData.phone}
                      className="text-sm px-4 py-2 bg-[var(--color-text)] text-[var(--color-bg)] rounded disabled:opacity-50">
                      {sendingOtp ? "Sending..." : "Verify Phone (Send OTP)"}
                    </button>
                  ) : (
                    <div className="flex gap-2 items-center">
                      <input type="text" value={otpInput} onChange={e => setOtpInput(e.target.value)}
                        placeholder="Enter 6-digit OTP" maxLength={6}
                        className="flex-1 px-3 py-2 border border-[var(--color-border)] bg-transparent text-sm rounded" />
                      <button type="button" onClick={handleVerifyOtp}
                        className="text-sm px-4 py-2 bg-[var(--color-text)] text-[var(--color-bg)] rounded">Verify</button>
                    </div>
                  )}
                  {otpError && <p className="text-red-500 text-xs">{otpError}</p>}
                </div>
              )}
              {phoneVerified && (paymentMethod === "cod" || paymentMethod === "partial") && (
                <p className="text-green-600 text-xs mt-1">☎ Phone verified</p>
              )}

                {/* COD Availability Indicator */}
                {formData.pinCode.length === 6 && (
                  <div className={`flex items-center gap-2 text-[13px] px-4 py-3 rounded-lg font-medium shadow-sm border ${codChecking ? "bg-gray-50 border-gray-200 text-gray-600" : codAvailable ? "bg-green-50 border-green-200 text-green-800" : "bg-amber-50 border-amber-200 text-amber-800"}`}>
                    {codChecking ? (
                      <><span className="animate-pulse">⏳</span> Checking delivery options...</>
                    ) : codAvailable ? (
                      <><span>✅</span> COD &amp; Prepaid both available for {formData.pinCode}</>
                    ) : (
                      <><span>🔒</span> Only Prepaid available for {formData.pinCode}. COD not serviceable.</>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Payment Method */}
            <section>
              <h2 className="text-xl font-serif tracking-wide font-bold mb-4">Payment Method</h2>
              <p className="text-[13px] text-gray-500 mb-4 flex items-center gap-1.5">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                All transactions are secure and encrypted.
              </p>

              <div className="flex flex-col gap-4">
                {/* Prepaid */}
                <label className={`flex items-start gap-4 border-2 rounded-xl p-5 transition-all shadow-sm ${!prepaidEnabled ? "opacity-50 cursor-not-allowed bg-gray-50" : paymentMethod === "prepaid" ? "border-black bg-blue-50/30 cursor-pointer" : "border-gray-200 bg-white hover:border-gray-300 cursor-pointer"}`}>
                  <input type="radio" name="paymentMethod" value="prepaid" checked={paymentMethod === "prepaid"} onChange={() => { if (prepaidEnabled) setPaymentMethod("prepaid"); }} disabled={!prepaidEnabled} className="mt-1 accent-black w-5 h-5" />
                  <div className="flex-1">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-[15px] font-bold">Pay Online (UPI / Card / Net Banking)</span>
                      <span className="text-[12px] font-bold bg-green-100 text-green-800 border border-green-200 px-2 py-1 rounded shadow-sm animate-pulse">SAVE {settings.prepaidDiscount.type === "PERCENT" ? `${settings.prepaidDiscount.value}%` : `₹${prepaidDiscountLabel}`}</span>
                    </div>
                    <p className="text-[13px] text-gray-600 mt-1">
                      Get {settings.prepaidDiscount.type === "PERCENT" ? `${settings.prepaidDiscount.value}%` : `₹${prepaidDiscountLabel}`} instant off on prepaid orders
                    </p>
                    {paymentMethod === "prepaid" && (
                      <div className="mt-4 flex items-center gap-2 flex-wrap">
                        {["UPI", "Visa", "MasterCard", "RuPay", "GPay", "PhonePe"].map(m => (
                          <span key={m} className="text-[11px] font-bold tracking-wide border border-gray-300 px-2.5 py-1 rounded bg-white text-gray-600 shadow-sm">{m}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </label>

                {/* Partial Advance Payment */}
                <label className={`flex items-start gap-4 border-2 rounded-xl p-5 transition-all shadow-sm ${!isFinalPartialCodAvailable || codChecking ? "opacity-50 cursor-not-allowed bg-gray-50" : "cursor-pointer bg-white"}
${paymentMethod === "partial" ? "border-black bg-blue-50/30" : "border-gray-200 hover:border-gray-300"}`}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="partial"
                    checked={paymentMethod === "partial"}
                    onChange={() => { if (isFinalPartialCodAvailable && !codChecking) setPaymentMethod("partial"); }}
                    disabled={!isFinalPartialCodAvailable || codChecking}
                    className="mt-1 accent-black w-5 h-5"
                  />
                  <div className="flex-1">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-[15px] font-bold">Pay ₹{dynamicAdvance} Advance (Rest on Delivery)</span>
                      <span className="text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-200 px-2 py-1 rounded shadow-sm">No COD Charge</span>
                    </div>
                    <p className="text-[13px] text-gray-600 mt-1">
                      {codAvailable === false
                        ? "COD is not available for your pincode"
                        : !productsAllowPartialCod
                        ? "Cash on Delivery is not available for one or more items in your cart. Please pay online."
                        : codAvailable === null
                        ? "Enter your pincode to check availability"
                        : `Pay just ₹${dynamicAdvance} today to confirm your order. The remaining amount will be collected on delivery.`}
                    </p>
                  </div>
                </label>

                {/* COD */}
                <label className={`flex items-start gap-4 border-2 rounded-xl p-5 transition-all shadow-sm ${!isFinalFullCodAvailable || codChecking ? "opacity-50 cursor-not-allowed bg-gray-50" : "cursor-pointer bg-white"}
${paymentMethod === "cod" ? "border-black bg-gray-50" : "border-gray-200 hover:border-gray-300"}`}>
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="cod"
                    checked={paymentMethod === "cod"}
                    onChange={() => { if (isFinalFullCodAvailable && !codChecking) setPaymentMethod("cod"); }}
                    disabled={!isFinalFullCodAvailable || codChecking}
                    className="mt-1 accent-black w-5 h-5"
                  />
                  <div className="flex-1">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="text-[15px] font-bold">Cash on Delivery (COD)</span>
                      <span className="text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-2 py-1 rounded shadow-sm">+₹{settings.codExtraCharge} charge</span>
                    </div>
                    <p className="text-[13px] text-gray-600 mt-1">
                      {codAvailable === false
                        ? "COD is not available for your pincode"
                        : !productsAllowFullCod
                        ? "Full COD is disabled for one or more items in your cart (choose Partial COD or Pay Online)"
                        : codAvailable === null
                        ? "Enter your pincode to check COD availability"
                        : `A non-refundable ₹${settings.codExtraCharge} handling charge will be added.`}
                    </p>
                  </div>
                </label>
              </div>
            </section>

            {/* Save to profile */}
            {user && (
              <div className="flex items-start gap-3 bg-gray-50 p-4 border border-gray-200 rounded-lg shadow-sm">
                <input type="checkbox" id="saveProfile" checked={saveToProfile} onChange={(e) => setSaveToProfile(e.target.checked)} className="w-4 h-4 mt-0.5 accent-black shrink-0" />
                <label htmlFor="saveProfile" className="text-[14px] leading-tight text-gray-700 cursor-pointer font-medium">
                  Save this delivery information to my profile for faster checkout next time.
                </label>
              </div>
            )}

            {checkoutError && (
              <div id="checkout-error-msg" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-[13px] rounded-lg">
                {checkoutError}
              </div>
            )}

            {!razorpayEnabled && paymentMethod !== "cod" && (
              <p className="text-[12px] text-amber-700 bg-amber-50 border border-amber-100 px-3 py-2 rounded">
                Razorpay keys are not configured — prepaid/partial will place a pending order (dev mode). COD works fully.
              </p>
            )}

            {/* Desktop Submit Button (Hidden on Mobile due to Sticky Footer) */}
            <div className="hidden lg:block">
              <button type="submit" disabled={isProcessing} className={`w-full py-4.5 text-[15px] font-bold tracking-[1px] uppercase rounded-lg transition-colors shadow-lg relative overflow-hidden flex items-center justify-center gap-3 ${isProcessing ? "bg-gray-800 text-gray-300 cursor-not-allowed" : paymentMethod === "prepaid" ? "bg-black text-white hover:bg-black/90" : paymentMethod === "partial" ? "bg-blue-600 text-white hover:bg-blue-700" : "bg-green-700 text-white hover:bg-green-800"}`}>
                {isProcessing && (
                  <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                )}
                {isProcessing ? "Processing..." : paymentMethod === "prepaid" ? `Pay ₹${total.toLocaleString("en-IN")} Securely` : paymentMethod === "partial" ? `Pay ₹${amountToPayNow.toLocaleString("en-IN")} Advance` : `Confirm COD Order — ₹${total.toLocaleString("en-IN")}`}
              </button>
            </div>
            
            {/* Trust Badges */}
            <div className="flex items-center justify-center gap-6 text-[11px] font-medium text-gray-500 mt-2 flex-wrap">
              <span className="flex items-center gap-1.5 bg-gray-100 px-3 py-1.5 rounded-full">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                Secure Checkout
              </span>
              <span className="flex items-center gap-1.5 bg-gray-100 px-3 py-1.5 rounded-full">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
                100% Safe
              </span>
              <span className="flex items-center gap-1.5 bg-gray-100 px-3 py-1.5 rounded-full">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="20 12 20 22 4 22 4 12"></polyline><rect x="2" y="7" width="20" height="5"></rect><line x1="12" y1="22" x2="12" y2="7"></line></svg>
                Easy Exchange
              </span>
            </div>
          </form>

          <div className="mt-8 border-t border-[var(--color-border)] pt-8">
              <TrustBadges className="!border-none !py-0 !border-transparent grid-cols-2 lg:grid-cols-4 gap-y-6" />
            </div>

            {/* Footer Links */}
          <div className="mt-12 border-t border-[var(--color-border)] pt-6 text-[13px] text-[var(--color-text-muted)] flex gap-6 flex-wrap justify-center lg:justify-start">
            <Link href="/return-exchange" className="hover:text-black font-medium transition-colors">Refund policy</Link>
            <Link href="/shipping" className="hover:text-black font-medium transition-colors">Shipping policy</Link>
            <Link href="/privacy-policy" className="hover:text-black font-medium transition-colors">Privacy policy</Link>
            <Link href="/terms-conditions" className="hover:text-black font-medium transition-colors">Terms of service</Link>
          </div>
        </div>

        {/* ============================================ */}
        {/* RIGHT COLUMN: Desktop Order Summary          */}
        {/* ============================================ */}
        <div className="hidden lg:block w-full lg:w-[45%] xl:w-[40%] bg-gray-50/80 py-10 px-8 xl:px-12 border-l border-gray-200">
           {OrderSummaryContent}
        </div>
      </div>

      {/* ============================================ */}
      {/* Merge OTP Modal */}
      {mergeOtpEmail && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl relative">
            <button 
              onClick={() => {
                setMergeOtpEmail("");
                setMergeOtpInput("");
                setCheckoutError(null);
                setIsProcessing(false);
              }}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-900"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
            
            <div className="text-center mb-6">
              <div className="w-16 h-16 bg-blue-50 rounded-full flex items-center justify-center mx-auto mb-4">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-blue-600"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
              </div>
              <h3 className="text-xl font-bold text-gray-900 mb-2">Account Verification</h3>
              <p className="text-gray-600 text-sm">
                The email <strong>{mergeOtpEmail}</strong> is already linked to another account. We have sent a 6-digit OTP to verify ownership.
              </p>
            </div>

            <div className="space-y-4">
              <input
                type="text"
                placeholder="Enter 6-digit OTP"
                maxLength={6}
                value={mergeOtpInput}
                onChange={(e) => setMergeOtpInput(e.target.value.replace(/\D/g, ""))}
                className="w-full px-4 py-3 rounded-xl border border-gray-200 text-center text-2xl tracking-widest focus:ring-2 focus:ring-black outline-none transition-all font-mono"
              />
              
              {checkoutError && (
                <p className="text-red-500 text-sm text-center font-medium bg-red-50 py-2 rounded-lg">{checkoutError}</p>
              )}

              <button
                onClick={handleVerifyMerge}
                disabled={isVerifyingMerge || mergeOtpInput.length !== 6}
                className="w-full bg-black text-white py-3 rounded-xl font-medium hover:bg-gray-900 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isVerifyingMerge ? (
                  <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : "Verify & Continue Checkout"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MOBILE STICKY FOOTER (Pay Button)            */}
      {/* ============================================ */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 p-4 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] z-40">
        <button 
          type="submit" 
          form="checkout-form"
          disabled={isProcessing} 
          className={`w-full py-4 text-[15px] font-bold tracking-[1px] uppercase rounded-lg transition-colors shadow-lg relative overflow-hidden flex items-center justify-center gap-3 ${isProcessing ? "bg-gray-800 text-gray-300 cursor-not-allowed" : paymentMethod === "prepaid" ? "bg-black text-white hover:bg-black/90" : paymentMethod === "partial" ? "bg-blue-600 text-white hover:bg-blue-700" : "bg-green-700 text-white hover:bg-green-800"}`}
        >
          {isProcessing && (
            <svg className="animate-spin h-5 w-5" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
          )}
          {isProcessing ? "Processing..." : paymentMethod === "prepaid" ? `Pay ₹${total.toLocaleString("en-IN")} Securely` : paymentMethod === "partial" ? `Pay ₹${amountToPayNow.toLocaleString("en-IN")} Advance` : `Confirm COD Order — ₹${total.toLocaleString("en-IN")}`}
        </button>
      </div>

    </main>
  );
}



