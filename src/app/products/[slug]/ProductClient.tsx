"use client";
import React, { useState, useEffect, useRef } from "react";
import { Product } from "@/types";
import { FaTwitter, FaPinterestP, FaInstagram } from "react-icons/fa";
import { FiShare2, FiLink, FiCopy, FiHeart, FiX, FiUpload } from "react-icons/fi";
import { MdLocalOffer } from "react-icons/md";
import { ProductGallery } from "@/components/ProductGallery/ProductGallery";
import { CollectionSection } from "@/components/CollectionSection/CollectionSection";
import Link from "next/link";
import { TrustBadges } from "@/components/TrustBadges";

import Image from "next/image";
import { useAppContext } from "@/context/AppContext";
import { useRouter } from "next/navigation";
import { authHeaders } from "@/lib/checkout-client";
import { trackEvent, trackPageDuration } from "@/lib/track-client";
import type { ReviewDTO } from "@/lib/reviews";
import { compressImageForUpload } from "@/lib/image-compress";
import { findInventoryRow, isLowStockForSize } from "@/lib/cart-stock";
import { StarRating } from "@/components/StarRating";

const getVideoInfo = (url: string) => {
  if (url.includes('instagram.com')) {
    const rawId = (url.split('/reel/')[1] || url.split('/reels/')[1] || url.split('/p/')[1])?.split('/')[0] || url.split('?')[0].split('/').pop();
    const id = rawId ? rawId.split('?')[0] : '';
    if (id) {
      return { type: 'instagram', id, embedUrl: `https://www.instagram.com/p/${id}/embed/` };
    }
  }
  return { type: "raw", id: url, embedUrl: url };
}

function VariantOptionButton({
  label,
  subLabel,
  selected,
  disabled,
  minWidthClass = "",
  heightClass = "py-2.5",
  onClick,
}: {
  label: string;
  subLabel?: string;
  selected: boolean;
  disabled: boolean;
  minWidthClass?: string;
  heightClass?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`relative px-4 sm:px-5 ${heightClass} ${minWidthClass} inline-flex flex-col items-center justify-center text-[13px] font-normal tracking-wide transition-colors rounded-none ${
        disabled
          ? "border border-neutral-200 bg-white text-neutral-300 cursor-not-allowed overflow-hidden"
          : selected
            ? "border-[1.5px] border-black bg-white text-black cursor-pointer"
            : "border border-neutral-300 bg-white text-neutral-900 hover:border-black cursor-pointer"
      }`}
    >
      <span className="relative z-10 leading-tight">{label}</span>
      {subLabel && !disabled && (
        <span className="relative z-10 inline-flex items-center gap-1 mt-1 text-[10px] font-medium text-amber-700 leading-none tracking-normal whitespace-nowrap">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
          {subLabel}
        </span>
      )}
      {disabled && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full text-neutral-300"
        >
          <line
            x1="0"
            y1="100"
            x2="100"
            y2="0"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
      )}
    </button>
  );
}

export const ProductClient = ({ product, suggestedProducts = [] }: { product: Product; suggestedProducts?: Product[] }) => {
  // Global State
  const { addToCart, addRecentlyViewed, recentlyViewed, user, cart, isCartOpen, setIsCartOpen, wishlist, toggleWishlist } = useAppContext();
  const isWishlisted = wishlist?.includes(product.id);
  const router = useRouter();

  // Local State for Review Modal & Toast
  const [notifyEmail, setNotifyEmail] = useState("");
  const [isNotifying, setIsNotifying] = useState(false);
  const [showNotifyForm, setShowNotifyForm] = useState(false);

  useEffect(() => {
    if (user?.email && !notifyEmail) {
      setNotifyEmail(user.email);
    }
  }, [user]);
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);
  const [modalKey, setModalKey] = useState(0);
  const mainActionsRef = useRef<HTMLDivElement>(null);
  const [isMainActionsVisible, setIsMainActionsVisible] = useState(false);
  const [reviews, setReviews] = useState<ReviewDTO[]>([]);
  const [visibleReviewsCount, setVisibleReviewsCount] = useState(5);
  const [reviewCount, setReviewCount] = useState(0);
  const [averageRating, setAverageRating] = useState(0);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewImages, setReviewImages] = useState<string[]>([]);
  const [uploadingReviewImage, setUploadingReviewImage] = useState(false);
  const [previewReviewImage, setPreviewReviewImage] = useState<string | null>(null);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [checkingEligibility, setCheckingEligibility] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsMainActionsVisible(entry.isIntersecting);
      },
      { threshold: 0 } // trigger as soon as any part is visible
    );

    if (mainActionsRef.current) {
      observer.observe(mainActionsRef.current);
    }

    return () => observer.disconnect();
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const getShareMediaUrl = (img?: string, pageUrl?: string) => {
    if (!img) return "";
    if (/^https?:\/\//i.test(img)) return img;
    const cleanPath = img.startsWith("/") ? img : `/${img}`;
    if (pageUrl) {
      try {
        return `${new URL(pageUrl).origin}${cleanPath}`;
      } catch {
        // ignore invalid page URL
      }
    }
    return typeof window !== "undefined" ? `${window.location.origin}${cleanPath}` : cleanPath;
  };

  const [currentUrl, setCurrentUrl] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrentUrl(window.location.href);
  }, []);

  // Rotating Offers Logic
  const hasOffers = product.offers && product.offers.length > 0;
  const [currentOfferIndex, setCurrentOfferIndex] = useState(0);
  const [isOffersHovered, setIsOffersHovered] = useState(false);

  useEffect(() => {
    if (!hasOffers || product.offers!.length <= 1) return;
    if (isOffersHovered) return;
    
    const interval = setInterval(() => {
      setCurrentOfferIndex((prev) => (prev + 1) % product.offers!.length);
    }, 4000);
    
    return () => clearInterval(interval);
  }, [hasOffers, product.offers, isOffersHovered]);

  // Track Recently Viewed + product view analytics
  useEffect(() => {
    if (product) {
      addRecentlyViewed(product);
      trackEvent({
        event: "product_view",
        productId: product.id,
        productName: product.name,
      });
    }
    return trackPageDuration("product_view", {
      productId: product.id,
      productName: product.name,
    });
  }, [product, addRecentlyViewed]);

  // Load approved reviews
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/reviews?productId=${encodeURIComponent(product.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setReviews(data.reviews || []);
        setReviewCount(data.count || 0);
        setAverageRating(data.averageRating || 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [product.id]);

  // Fallback defaults
  const images = [product.image, ...(product.images || [])].filter(Boolean); 
  const sizes = product.sizes?.length ? product.sizes : ["Free Size"];

  const isInventoryTracked = Boolean(
    product.trackInventory ?? (product.inventory && product.inventory.length > 0)
  );
  const isTotallySoldOut = isInventoryTracked && (!product.inventory || product.inventory.every(i => i.stock === 0));
  
  const colors = product.colors || [];
  const isColorInStock = (color: string) => {
    if (!isInventoryTracked || !product.inventory) return true;
    return sizes.some((sz) => {
      const inv = findInventoryRow(product, sz, color);
      return inv ? Number(inv.stock || 0) > 0 : false;
    });
  };
  const firstAvailableColor =
    colors.length > 0
      ? colors.find((col) => isColorInStock(col)) || colors[0]
      : undefined;

  const firstAvailableSize =
    sizes.find((sz) => {
      if (!isInventoryTracked) return true;
      const inv = findInventoryRow(product, sz, firstAvailableColor);
      return inv ? Number(inv.stock || 0) > 0 : false;
    }) || sizes[0];

  const [selectedSize, setSelectedSize] = useState(firstAvailableSize);
  const [selectedColor, setSelectedColor] = useState(firstAvailableColor);

  const handleSelectColor = (color: string) => {
    setSelectedColor(color);
    if (isInventoryTracked && product.inventory) {
      const currentInv = findInventoryRow(product, selectedSize, color);
      if (!currentInv || Number(currentInv.stock || 0) <= 0) {
        const nextSize = sizes.find((sz) => {
          const inv = findInventoryRow(product, sz, color);
          return inv ? Number(inv.stock || 0) > 0 : false;
        });
        if (nextSize) setSelectedSize(nextSize);
      }
    }
  };

  const [isNavigating, setIsNavigating] = useState(false);
  const isAdded = cart.some(
    (item) =>
      item.id === product.id &&
      item.selectedSize === selectedSize &&
      (item.selectedColor || "").trim().toLowerCase() === (selectedColor || "").trim().toLowerCase()
  );
  const submitNotifyRequest = async (emailToUse: string) => {
    if (!emailToUse || !emailToUse.includes("@")) {
      setToastMessage("Please enter a valid email");
      return;
    }
    setIsNotifying(true);
    try {
      const res = await fetch(`/api/products/${product.id}/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: emailToUse,
          size: selectedSize || "",
          color: selectedColor || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to submit");
      setToastMessage(data.message || "You will be notified!");
      setShowNotifyForm(false);
    } catch (err: any) {
      setToastMessage(err.message || "Failed to notify");
    } finally {
      setIsNotifying(false);
    }
  };

  const handleNotifySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitNotifyRequest(notifyEmail);
  };

  const handleNotifyClick = () => {
    if (user?.email) {
      submitNotifyRequest(user.email);
    } else {
      setShowNotifyForm(true);
    }
  };
  const handleAddToCart = () => { if(isAdded) setIsCartOpen(true); else addToCart(product, selectedSize, selectedColor); };

  const handleBuyNow = () => {
    setIsNavigating(true);
    addToCart(product, selectedSize, selectedColor);
    router.push("/checkout");
    setTimeout(() => setIsNavigating(false), 1000);
  };

  const handleWriteReviewClick = async () => {
    if (!user) {
      showToast("Please login to write a review.");
      router.push("/account");
      return;
    }
    setCheckingEligibility(true);
    try {
      const headers = await authHeaders();
      const res = await fetch(
        `/api/reviews/eligibility?productId=${encodeURIComponent(product.id)}`,
        { headers }
      );
      const data = await res.json();
      if (!res.ok || !data.eligible) {
        showToast(
          data.reason ||
            "Only customers who have received this product can write a review."
        );
        return;
      }
      setReviewRating(5);
      setReviewComment("");
      setReviewImages([]);
      setIsReviewModalOpen(true);
    } catch {
      showToast("Could not verify review eligibility. Try again.");
    } finally {
      setCheckingEligibility(false);
    }
  };

  const handleReviewImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (reviewImages.length >= 5) {
      showToast("Maximum 5 photos allowed per review");
      e.target.value = "";
      return;
    }

    setUploadingReviewImage(true);
    try {
      const headers = await authHeaders();
      const authHeader = (headers as any)?.Authorization;

      const remainingSlots = 5 - reviewImages.length;
      const filesToProcess = Array.from(files).slice(0, remainingSlots);

      for (const file of filesToProcess) {
        if (!file.type.startsWith("image/")) {
          showToast("Only image files are allowed");
          continue;
        }

        const compressed = await compressImageForUpload(file);
        const formData = new FormData();
        formData.append("file", compressed.file);

        const res = await fetch("/api/reviews/upload", {
          method: "POST",
          headers: authHeader ? { Authorization: authHeader } : {},
          body: formData,
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed to upload photo");
        }

        setReviewImages((prev) => [...prev, data.url].slice(0, 5));
      }
    } catch (err: any) {
      showToast(err.message || "Failed to upload photo");
    } finally {
      setUploadingReviewImage(false);
      e.target.value = "";
    }
  };

  const handleSubmitReview = async () => {
    if (uploadingReviewImage) {
      showToast("Please wait for photos to finish uploading");
      return;
    }
    setSubmittingReview(true);
    try {
      const headers = await authHeaders();
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers,
        body: JSON.stringify({
          productId: product.id,
          rating: reviewRating,
          comment: reviewComment,
          images: reviewImages,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Submit failed");
      showToast(data.message || "Review submitted!");
      setIsReviewModalOpen(false);
      setReviewImages([]);
      // Refresh approved list (pending won't show until moderated)
      const listRes = await fetch(
        `/api/reviews?productId=${encodeURIComponent(product.id)}`
      );
      if (listRes.ok) {
        const listData = await listRes.json();
        setReviews(listData.reviews || []);
        setReviewCount(listData.count || 0);
        setAverageRating(listData.averageRating || 0);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Could not submit review");
    } finally {
      setSubmittingReview(false);
    }
  };

  const starsDisplay = (n: number) => {
    const full = Math.round(n);
    return "★".repeat(Math.min(5, Math.max(0, full))) + "☆".repeat(Math.max(0, 5 - full));
  };

  return (
    <main className="w-full min-h-screen pb-[90px] lg:pb-0">
      <div className="max-w-[1440px] mx-auto px-4 py-8 md:py-12">
        
        <div className="flex flex-col lg:flex-row gap-10 lg:gap-16">
          
          {/* Left Column: Image Gallery & Video */}
          <div className="w-full lg:w-1/2 flex flex-col gap-8">
            <ProductGallery images={images} productName={product.name} badge={product.badge} />
            
            {/* Small Reels Thumbnails */}
            {product.videoUrls && product.videoUrls.length > 0 && (
              <div className="w-full">
                <h3 className="text-[13px] font-bold text-gray-500 tracking-[2px] uppercase mb-4">See it in motion</h3>
                <div className="flex gap-4 overflow-x-auto pb-4 no-scrollbar">
                  {(product.videoUrls || []).map((url, idx) => {
                    const info = getVideoInfo(url);
                    return (
                      <div 
                        key={idx}
                        onClick={() => { setActiveVideoUrl(url); setModalKey(Date.now()); }}
                        className="relative w-[120px] h-[213px] shrink-0 rounded-xl overflow-hidden cursor-pointer group shadow-md border-2 border-transparent hover:border-gray-900 transition-all duration-300 bg-gray-100 flex items-center justify-center"
                      >
                        {info.type === 'raw' ? (
                          <video src={info.embedUrl} className="absolute inset-0 w-full h-full object-cover" autoPlay muted loop playsInline />
                        ) : (
                          <div className="absolute inset-0 overflow-hidden flex items-center justify-center bg-gray-100">
                            <iframe 
                              src={info.embedUrl} 
                              className="absolute w-[200px] h-[350px] scale-[1.35] pointer-events-none opacity-90 origin-center" 
                              frameBorder="0" 
                              scrolling="no" 
                              tabIndex={-1} 
                            />
                            <div className="absolute inset-0 bg-black/10" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-black/20 group-hover:bg-black/40 transition-colors flex items-center justify-center">
                          <div className="w-10 h-10 bg-white/30 backdrop-blur-md rounded-full flex items-center justify-center">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="white" className="ml-1"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                          </div>
                        </div>
                        <div className="absolute bottom-2 left-2 text-white text-[10px] font-bold tracking-wider uppercase bg-black/50 px-2 py-1 rounded z-10">
                          Reel {idx + 1}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Product Info */}
          <div className="w-full lg:w-1/2 flex flex-col pt-4 lg:pt-0 max-w-[600px]">

            <div className="flex justify-between items-start gap-4">
              <h1 className="text-2xl md:text-[28px] font-normal tracking-[2px] uppercase mb-3 font-serif leading-tight">
                {product.name}
              </h1>
              <button 
                onClick={() => toggleWishlist(product.id)}
                className="mt-1 p-2.5 rounded-full bg-gray-50 border border-gray-200 hover:bg-gray-100 transition-colors flex shrink-0"
                aria-label="Wishlist"
              >
                <FiHeart className={`text-xl ${isWishlisted ? "fill-rose-500 text-rose-500" : "text-gray-400"}`} />
              </button>
            </div>
            
            {product.description && (
              <div className="mb-6">
                <p className="text-[15px] text-gray-600 leading-relaxed whitespace-pre-line">
                  {product.description}
                </p>
              </div>
            )}

            {/* Premium Info Card */}
            <div className="border border-gray-200 rounded-[24px] p-5 md:p-7 bg-white flex flex-col gap-5 relative shadow-sm">
              
              {(() => {
                const highlightBadges =
                  product.tags && product.tags.length > 0
                    ? product.tags
                    : product.badge
                      ? [product.badge]
                      : [];
                if (highlightBadges.length === 0) return null;
                return (
                  <>
                    <div className="text-[11px] font-bold text-gray-500 tracking-[2px] uppercase">
                      Highlights
                    </div>

                    {/* Badges Row */}
                    <div className="flex gap-3 items-center flex-wrap">
                      {highlightBadges.map((tag) => (
                        <div key={tag} className="bg-[#DFF7E5] text-[#0E7A2E] px-3 py-1.5 rounded-full text-[13px] font-bold flex items-center gap-1.5 border border-[#c4eecf]">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>
                          {tag}
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}

              {/* FOMO Social Proof */}
              {Number(product.boughtLast7Days || 0) > 0 && (
                <div className="bg-[#F6F4EB] text-[#333] px-4 py-3 rounded-xl text-[13.5px] font-semibold flex items-center gap-2.5 border border-[#EBE7D9]">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[#6B6554]"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
                  {Number(product.boughtLast7Days)}+ customers bought this in the last 7 days
                </div>
              )}

              {/* Special Offer Box (Moved Inside Card) */}
              {hasOffers && (
                <div className="bg-[#FDF9F1] border border-[#E8DFCE] rounded-lg p-5" onMouseEnter={() => setIsOffersHovered(true)} onMouseLeave={() => setIsOffersHovered(false)}>
                  <div className="text-[#9B7126] font-bold text-[12px] tracking-wider mb-4 flex items-center gap-1">
                    SPECIAL OFFERS <span className="text-[14px]">🎉</span>
                  </div>
                  
                  <div className="relative h-[75px] md:h-[80px] w-full">
                    {product.offers!.map((offer, idx) => (
                      <div 
                        key={idx}
                        className={`absolute inset-0 bg-white rounded-md p-2.5 md:p-4 shadow-sm flex items-center justify-between transition-all duration-500 ease-in-out ${
                          idx === currentOfferIndex 
                            ? 'opacity-100 translate-x-0' 
                            : 'opacity-0 translate-x-8 pointer-events-none'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 md:gap-4 pr-2">
                          <MdLocalOffer className="text-[#D4C3A3] text-[20px] md:text-[24px] -rotate-90 flex-shrink-0" />
                          <div className="flex flex-col">
                            <span className="text-black font-bold text-[12.5px] md:text-[15px] leading-tight">{offer.title}</span>
                            <span className="text-gray-500 text-[11px] md:text-[13px] leading-tight mt-0.5 line-clamp-1 md:line-clamp-none">{offer.description}</span>
                          </div>
                        </div>
                        
                        <button 
                          onClick={() => {
                            if (offer.code) {
                              navigator.clipboard.writeText(offer.code);
                              showToast(`Coupon ${offer.code} copied!`);
                            }
                          }}
                          className="bg-[#F5A623] hover:bg-[#E09612] text-black font-bold text-[9.5px] md:text-[11px] px-2.5 md:px-3 py-1.5 md:py-2 rounded flex items-center gap-1.5 md:gap-2 transition-colors flex-shrink-0 whitespace-nowrap uppercase"
                        >
                          {offer.code ? (
                            <>
                              {offer.code}
                              <FiCopy className="text-[12px] md:text-[14px]" />
                            </>
                          ) : (
                            <>
                              <span className="sm:hidden">NO CODE</span>
                              <span className="hidden sm:inline">NO CODE REQUIRED</span>
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Carousel Progress Indicators */}
                  {product.offers!.length > 1 && (
                    <>
                      <style>{`
                        @keyframes fillProgress {
                          0% { width: 0%; }
                          100% { width: 100%; }
                        }
                      `}</style>
                      <div className="flex gap-2 mt-4">
                        {product.offers!.map((_, idx) => (
                          <div 
                              key={idx} 
                              onClick={() => setCurrentOfferIndex(idx)}
                              className="relative h-[2.5px] cursor-pointer flex-1 rounded-full bg-[#E8DFCE] overflow-hidden"
                            >
                              {idx === currentOfferIndex && (
                                <div 
                                  className="absolute top-0 left-0 h-full bg-[#D4C3A3]"
                                  style={{ 
                                    animation: 'fillProgress 4s linear forwards',
                                    animationPlayState: isOffersHovered ? 'paused' : 'running'
                                  }}
                                />
                              )}
                            </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Live rating summary */}
              <a
                href="#customer-reviews"
                className="inline-flex items-center gap-2 text-[13px] min-h-[44px] w-fit group/rating"
              >
                {reviewCount >= 5 ? (
                  <>
                    <StarRating rating={averageRating || 0} size={15} />
                    <span className="font-semibold text-neutral-900">
                      {averageRating.toFixed(1)}
                    </span>
                    <span className="text-[#666] group-hover/rating:underline underline-offset-2">
                      ({reviewCount} reviews)
                    </span>
                  </>
                ) : (
                  <>
                    <span className="inline-block bg-neutral-100 text-neutral-700 text-[11px] font-medium tracking-[1.2px] uppercase px-2.5 py-0.5 rounded-full">
                      New
                    </span>
                    <span className="text-[#666] group-hover/rating:underline underline-offset-2">
                      {reviewCount > 0 ? `(${reviewCount} ${reviewCount === 1 ? "review" : "reviews"})` : "Be the first to review"}
                    </span>
                  </>
                )}
              </a>

              {/* Price Block */}
                <div className="flex items-center flex-wrap gap-3 mt-1">
                  <span className="text-[32px] md:text-[36px] font-bold text-gray-900 tracking-tight">
                    ₹{Math.round(product.salePrice || product.price).toLocaleString("en-IN")}
                  </span>
                  {(product.salePrice && product.salePrice < product.price) ? (
                    <>
                      <span className="text-[18px] md:text-[20px] text-gray-400 line-through mt-2 font-medium">
                        ₹{Math.round(product.price).toLocaleString("en-IN")}
                      </span>
                      <span className="bg-[#EAF5EC] text-[#1F5E3B] px-2.5 py-1 rounded-full text-[11px] font-semibold mt-2">
                        Save ₹{Math.round(product.price - product.salePrice).toLocaleString("en-IN")}
                      </span>
                    </>
                  ) : null}
                </div>
              <span className="text-[12px] text-gray-500 -mt-3">
                Tax included. <Link href="/shipping" className="underline underline-offset-2">Shipping</Link> calculated at checkout.
              </span>



              
              {/* Size Selector */}
              {(() => {
                const sizeEntries = sizes.map((size) => {
                  if (!isInventoryTracked || !product.inventory) {
                    return { size, outOfStock: false, low: false, stock: 0 };
                  }
                  const inv = findInventoryRow(product, size, selectedColor);
                  const stock = inv ? Number(inv.stock || 0) : 0;
                  const outOfStock = stock <= 0;
                  const lowInfo = outOfStock
                    ? { low: false, stock: 0 }
                    : isLowStockForSize(product, size, selectedColor);
                  return { size, outOfStock, low: lowInfo.low, stock: lowInfo.stock };
                });
                const hasAnyLowStockSize = sizeEntries.some((entry) => entry.low);

                return (
                  <div className="flex flex-col gap-2.5 mt-2">
                    <span className="text-[11px] font-normal text-neutral-900 tracking-[0.22em] uppercase">
                      Size
                    </span>
                    <div className="flex flex-wrap gap-2.5">
                      {sizeEntries.map(({ size, outOfStock, low, stock }) => (
                        <VariantOptionButton
                          key={size}
                          label={size}
                          subLabel={low ? `Only ${stock} left` : undefined}
                          selected={selectedSize === size && !outOfStock}
                          disabled={outOfStock}
                          minWidthClass={hasAnyLowStockSize ? "min-w-[72px]" : "min-w-[56px]"}
                          heightClass={hasAnyLowStockSize ? "min-h-[52px] py-2" : "py-2.5"}
                          onClick={() => setSelectedSize(size)}
                        />
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Color Selector */}
              {colors.length > 0 && (
                <div className="flex flex-col gap-2.5 mt-2">
                  <span className="text-[11px] font-normal text-neutral-900 tracking-[0.22em] uppercase">
                    Color
                  </span>
                  <div className="flex flex-wrap gap-2.5">
                    {colors.map((color) => {
                      const outOfStock = isInventoryTracked && !isColorInStock(color);
                      return (
                        <VariantOptionButton
                          key={color}
                          label={color}
                          selected={selectedColor === color && !outOfStock}
                          disabled={outOfStock}
                          onClick={() => handleSelectColor(color)}
                        />
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Actions */}
              <div ref={mainActionsRef} className="flex flex-col gap-3 mt-4">
                {(() => {
                  let selectedSizeIsOutOfStock = false;
                  if (!isTotallySoldOut && isInventoryTracked && product.inventory && selectedSize) {
                    const inv = findInventoryRow(product, selectedSize, selectedColor);
                    if (!inv || Number(inv.stock || 0) <= 0) selectedSizeIsOutOfStock = true;
                  }

                  if (isTotallySoldOut || selectedSizeIsOutOfStock) {
                    return showNotifyForm ? (
                      <form onSubmit={handleNotifySubmit} className="flex flex-col gap-2 p-4 bg-gray-50 rounded-xl border border-gray-200 animate-fade-in-up">
                        <p className="text-[13px] font-medium text-gray-700">
                          Get notified when {selectedSizeIsOutOfStock && selectedSize ? `size ${selectedSize} is` : 'this is'} back in stock:
                        </p>
                        <input
                          type="email"
                          placeholder="Your email address"
                          value={notifyEmail}
                          onChange={(e) => setNotifyEmail(e.target.value)}
                          className="w-full py-3 px-4 rounded-lg border border-gray-300 text-[14px] focus:ring-1 focus:ring-black outline-none"
                          required
                        />
                        <button 
                          type="submit"
                          disabled={isNotifying}
                          className="w-full py-3 rounded-lg bg-black text-white text-[13px] font-bold tracking-wide uppercase mt-1 disabled:opacity-50"
                        >
                          {isNotifying ? "Submitting..." : "NOTIFY ME WHEN RESTOCKED"}
                        </button>
                        <button type="button" onClick={() => setShowNotifyForm(false)} className="text-[11px] text-gray-500 uppercase mt-2 hover:text-black tracking-wide font-medium">Cancel</button>
                      </form>
                    ) : (
                      <button 
                        onClick={handleNotifyClick}
                        disabled={isNotifying}
                        className="w-full py-4 rounded-xl bg-[#0f172a] text-white text-[14px] font-bold tracking-wide uppercase hover:bg-black transition-colors disabled:opacity-50 flex justify-center items-center gap-2"
                      >
                        {isNotifying ? (
                          <>
                            <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            Submitting...
                          </>
                        ) : "NOTIFY ME WHEN RESTOCKED"}
                      </button>
                    );
                  }

                  return (
                    <>
                      <button 
                        onClick={handleAddToCart}
                        className="w-full py-4 rounded-xl border-2 border-gray-900 text-gray-900 text-[14px] font-bold tracking-wide uppercase hover:bg-gray-50 transition-colors cursor-pointer"
                      >
                        Add to cart
                      </button>
                      <button 
                        onClick={handleBuyNow}
                        disabled={isNavigating}
                        className={`w-full py-4 rounded-xl text-[14px] font-bold tracking-wide uppercase transition-colors cursor-pointer flex justify-center items-center gap-2 ${isNavigating ? 'bg-gray-800 text-gray-300' : 'bg-gray-900 text-white hover:bg-black'}`}
                      >
                        {isNavigating ? (
                          <>
                            <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                            </svg>
                            Loading...
                          </>
                        ) : "Buy it now"}
                      </button>
                    </>
                  );
                })()}
              </div>

            </div>



            {/* Social Share */}
            <div className="flex flex-wrap items-center justify-center gap-6 text-[13px] text-[var(--color-text-muted)] mt-2">
              <button 
                onClick={() => {
                  if (navigator.share) {
                    navigator.share({
                      title: product.name,
                      text: `Check out ${product.name} on Duti Heritage`,
                      url: window.location.href,
                    }).catch(console.error);
                  } else {
                    navigator.clipboard.writeText(window.location.href);
                    showToast("Link copied to clipboard!");
                  }
                }}
                className="flex items-center gap-2 hover:text-[var(--color-text)] transition-colors"
              >
                <FiShare2 className="text-[15px]" />
                Share
              </button>
              
              <a 
                href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(currentUrl)}&text=Check out ${product.name} on Duti Heritage`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 hover:text-[#1DA1F2] transition-colors"
                onClick={(e) => {
                  e.preventDefault();
                  window.open(`https://twitter.com/intent/tweet?url=${encodeURIComponent(window.location.href)}&text=Check out ${product.name} on Duti Heritage`, '_blank');
                }}
              >
                <FaTwitter className="text-[15px]" />
                Tweet
              </a>
              
              <a 
                href={`https://pinterest.com/pin/create/button/?url=${encodeURIComponent(currentUrl)}&media=${encodeURIComponent(currentUrl ? getShareMediaUrl(product.image, currentUrl) : "")}&description=${encodeURIComponent(product.name)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 hover:text-[#E60023] transition-colors"
                onClick={(e) => {
                  e.preventDefault();
                  const mediaUrl = getShareMediaUrl(product.image, window.location.href);
                  window.open(`https://pinterest.com/pin/create/button/?url=${encodeURIComponent(window.location.href)}&media=${encodeURIComponent(mediaUrl)}&description=${encodeURIComponent(product.name)}`, '_blank');
                }}
              >
                <FaPinterestP className="text-[15px]" />
                Pin it
              </a>

              <button 
                onClick={() => {
                  navigator.clipboard.writeText(window.location.href);
                  showToast("Link copied to clipboard!");
                }}
                className="flex items-center gap-2 hover:text-[var(--color-text)] transition-colors"
              >
                <FiLink className="text-[15px]" />
                Copy Link
              </button>
            </div>

          </div>
        </div>
        
        {/* Reviews Section */}
        <div id="customer-reviews" className="mt-24 border-t border-[var(--color-border)] pt-12 scroll-mt-24">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 max-w-[800px] mx-auto mb-10">
            <div className="flex flex-col sm:flex-row sm:items-center gap-5 w-full md:w-auto">
              <div className="flex items-center gap-3.5">
                {reviewCount > 0 && (
                  <span className="text-4xl font-serif font-normal text-neutral-900 leading-none">
                    {averageRating.toFixed(1)}
                  </span>
                )}
                <div>
                  <StarRating rating={averageRating || 0} size={18} />
                  <p className="text-[12px] text-[var(--color-text-muted)] mt-1">
                    {reviewCount > 0
                      ? `Based on ${reviewCount} review${reviewCount === 1 ? "" : "s"}`
                      : "No reviews yet"}
                  </p>
                </div>
              </div>

              {reviewCount > 0 && (
                <div className="flex flex-col gap-1 sm:border-l sm:border-[var(--color-border)] sm:pl-5 min-w-[180px]">
                  {[5, 4, 3, 2, 1].map((star) => {
                    const count = reviews.filter((r) => Math.round(r.rating) === star).length;
                    const pct = reviewCount > 0 ? Math.round((count / reviewCount) * 100) : 0;
                    return (
                      <div key={star} className="flex items-center gap-2 text-[11px] text-neutral-600">
                        <span className="w-6 text-right font-medium">{star}★</span>
                        <div className="flex-1 h-[4px] bg-[#EBE8E1] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#E5A93C] rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="w-5 text-neutral-400 tabular-nums">{count}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <button
              onClick={handleWriteReviewClick}
              disabled={checkingEligibility}
              className="border border-[var(--color-border)] px-4 py-2 text-[13px] hover:border-[var(--color-text)] disabled:opacity-50 shrink-0"
            >
              {checkingEligibility ? "Checking…" : "Write a review"}
            </button>
          </div>

          {reviews.length === 0 ? (
            <p className="text-[13px] text-center">
              Be the first to{" "}
              <button
                onClick={handleWriteReviewClick}
                className="underline underline-offset-4"
              >
                write a review
              </button>
            </p>
          ) : (
            <>
              <ul className="max-w-[800px] mx-auto flex flex-col gap-6 text-left">
                {reviews.slice(0, visibleReviewsCount).map((r) => (
                  <li
                    key={r.id}
                    className="border-b border-[var(--color-border)] pb-6 last:border-0"
                  >
                    <div className="flex items-center justify-between gap-3 mb-2">
                      <div>
                        <p className="text-[13px] font-medium">{r.userName}</p>
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {r.isVerifiedPurchase ? "Verified purchase" : "Review"}
                          {r.createdAt
                            ? ` · ${new Date(r.createdAt).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                                hour: "numeric",
                                minute: "2-digit"
                              })}`
                            : ""}
                        </p>
                      </div>
                      <StarRating rating={r.rating} size={13} />
                    </div>
                    {r.comment && (
                      <p className="text-[14px] text-[var(--color-text)] leading-relaxed">
                        {r.comment}
                      </p>
                    )}
                    {r.images && r.images.length > 0 && (
                      <div className="flex flex-wrap gap-2.5 mt-3">
                        {r.images.map((src, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setPreviewReviewImage(src)}
                            className="relative w-16 h-20 sm:w-20 sm:h-24 rounded-lg overflow-hidden border border-[var(--color-border)] hover:opacity-90 hover:scale-[1.02] transition-all bg-neutral-100 cursor-pointer shadow-sm group"
                          >
                            <Image src={src} alt={`Review photo ${idx + 1}`} fill className="object-cover" sizes="96px" />
                            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>

              {reviews.length > 5 && (
                <div className="max-w-[800px] mx-auto mt-8 flex items-center justify-center gap-3">
                  {visibleReviewsCount < reviews.length && (
                    <button
                      type="button"
                      onClick={() => setVisibleReviewsCount((c) => c + 5)}
                      className="border border-neutral-900 px-6 py-2.5 text-[12px] font-medium uppercase tracking-[1.5px] text-neutral-900 hover:bg-neutral-900 hover:text-white transition-colors cursor-pointer"
                    >
                      Show more reviews ({reviews.length - visibleReviewsCount} remaining)
                    </button>
                  )}
                  {visibleReviewsCount > 5 && (
                    <button
                      type="button"
                      onClick={() => setVisibleReviewsCount(5)}
                      className="border border-[var(--color-border)] px-5 py-2.5 text-[12px] font-medium uppercase tracking-[1.5px] text-neutral-600 hover:border-neutral-900 hover:text-neutral-900 transition-colors cursor-pointer"
                    >
                      Show less
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>

      </div>

      {/* You May Also Like */}
      {suggestedProducts.length > 0 && (
        <div className="mt-16">
          <CollectionSection 
            collection={{ id: "similar", name: "You May Also Like", slug: "all" }} 
            products={suggestedProducts} 
            gridClass="grid-5"
          />
        </div>
      )}

      {/* Recently Viewed */}
      {recentlyViewed.length > 0 && (
        <div className="mt-8 bg-[var(--color-surface)] py-16">
           <div className="max-w-[1440px] mx-auto px-4 text-center">
             <h2 className="text-[14px] tracking-[2px] uppercase mb-12">Recently Viewed</h2>
             <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4 mb-16 justify-center">
                {recentlyViewed.filter(p => p.id !== product.id).slice(0, 6).map(p => (
                  <Link href={`/products/${p.slug}`} key={p.id} prefetch={false} className="flex flex-col text-center hover:opacity-80 transition-opacity">
                    <Image src={p.image} alt={p.name} width={200} height={266} className="w-full aspect-[3/4] object-cover mb-4" />
                    <span className="text-[12px] tracking-[1px] uppercase">{p.name}</span>
                  </Link>
                ))}
             </div>
             
             <Link href="/collections/new-arrivals" prefetch={false} className="inline-flex items-center gap-2 bg-[var(--color-accent)] text-white px-8 py-4 text-[12px] tracking-[2px] uppercase hover:bg-opacity-90">
               <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
               Back to New Arrivals
             </Link>
           </div>
        </div>
      )}

      {/* Review Modal */}
      {isReviewModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4">
          <div className="bg-[var(--color-bg)] max-w-[500px] w-full p-8 relative shadow-2xl animate-in fade-in zoom-in duration-200">
            <button 
              onClick={() => setIsReviewModalOpen(false)}
              className="absolute top-4 right-4 text-[var(--color-text-muted)] hover:text-black"
            >
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
            <h2 className="text-[18px] font-serif uppercase tracking-[2px] mb-6 text-center">Write a Review</h2>
            
            <div className="flex flex-col gap-5">
              <div>
                <label className="text-[11px] uppercase tracking-[1px] text-[var(--color-text-muted)] mb-2 block">Rating</label>
                <div className="flex gap-1 text-[28px]">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setReviewRating(n)}
                      className="text-[#CDDC39] hover:scale-110 transition-transform"
                      aria-label={`${n} stars`}
                    >
                      {n <= reviewRating ? "★" : "☆"}
                    </button>
                  ))}
                </div>
              </div>
              
              <div>
                <label className="text-[11px] uppercase tracking-[1px] text-[var(--color-text-muted)] mb-2 block">Your Review</label>
                <textarea 
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  className="w-full border border-[var(--color-border)] p-3 text-[14px] outline-none min-h-[120px] resize-none"
                  placeholder="What did you like or dislike about this product?"
                />
              </div>

              <div>
                <div className="flex justify-between items-center mb-2">
                  <label className="text-[11px] uppercase tracking-[1px] text-[var(--color-text-muted)] block">
                    Product Photos ({reviewImages.length}/5)
                  </label>
                  {reviewImages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setReviewImages([])}
                      className="text-[11px] text-red-500 hover:underline"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                {reviewImages.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {reviewImages.map((src, idx) => (
                      <div key={idx} className="relative w-16 h-20 border rounded-lg overflow-hidden bg-neutral-100 shadow-sm">
                        <Image src={src} alt="Review photo" fill className="object-cover" sizes="64px" />
                        <button
                          type="button"
                          onClick={() => setReviewImages((prev) => prev.filter((_, i) => i !== idx))}
                          className="absolute top-1 right-1 bg-black/80 text-white w-5 h-5 text-[11px] rounded-full flex items-center justify-center hover:bg-black transition-colors"
                          title="Remove photo"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {reviewImages.length < 5 && (
                  <label className={`flex flex-col items-center justify-center p-4 border-2 border-dashed border-gray-300 rounded-xl hover:border-black transition-colors cursor-pointer bg-gray-50/50 ${uploadingReviewImage ? 'opacity-60 pointer-events-none' : ''}`}>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={handleReviewImageUpload}
                      disabled={uploadingReviewImage}
                    />
                    <FiUpload className="text-[20px] text-gray-500 mb-1" />
                    <span className="text-[12px] font-medium text-gray-700">
                      {uploadingReviewImage ? "Uploading photo…" : "Upload product photos"}
                    </span>
                    <span className="text-[10px] text-gray-400 mt-0.5">
                      JPG, PNG, WebP (Max 5 photos)
                    </span>
                  </label>
                )}
              </div>

              <button 
                onClick={handleSubmitReview}
                disabled={submittingReview || uploadingReviewImage}
                className="w-full mt-2 bg-[var(--color-text)] text-white py-4 text-[12px] uppercase tracking-[2px] hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {submittingReview ? "Submitting…" : "Submit Review"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-res Review Image Preview Lightbox */}
      {previewReviewImage && (
        <div 
          className="fixed inset-0 bg-black/80 z-[120] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setPreviewReviewImage(null)}
        >
          <div className="relative max-w-[90vw] max-h-[90vh] flex flex-col items-center">
            <button
              onClick={() => setPreviewReviewImage(null)}
              className="absolute -top-10 right-0 text-white hover:text-gray-300 text-[16px] font-bold p-1 flex items-center gap-1"
              aria-label="Close"
            >
              <FiX size={20} /> Close
            </button>
            <img
              src={previewReviewImage}
              alt="Review photo full preview"
              className="max-w-[90vw] max-h-[85vh] object-contain rounded-lg shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        </div>
      )}

      {/* Custom Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-[100px] lg:bottom-8 left-1/2 -translate-x-1/2 bg-black text-white px-8 py-4 text-[12px] tracking-[2px] uppercase z-[150] shadow-2xl animate-in slide-in-from-bottom-5 fade-in duration-300">
          {toastMessage}
        </div>
      )}

      {/* Full Screen Video Overlay */}
      {activeVideoUrl && (
        <div className="fixed top-0 left-0 right-0 bottom-0 z-[100] bg-black/90 backdrop-blur-xl flex flex-col md:items-center md:justify-center animate-in fade-in duration-200">
          {/* Header */}
          <div className="absolute top-4 right-4 md:top-8 md:right-8 z-[120]">
            <button 
              onClick={() => setActiveVideoUrl(null)}
              className="text-white p-3 bg-white/10 rounded-full hover:bg-white/20 transition-all backdrop-blur-md"
            >
              <FiX size={24} />
            </button>
          </div>

          {/* TikTok Style Video Feed */}
          <div className="flex-1 w-full md:max-w-[450px] overflow-y-auto snap-y snap-mandatory no-scrollbar pb-[100px] md:pb-0 md:h-[80vh] md:max-h-[800px] md:rounded-3xl md:border md:border-white/10 md:shadow-2xl relative">
            {(product.videoUrls || []).map((url, idx) => {
              const info = getVideoInfo(url);
              return (
                <div key={`${idx}-${modalKey}`} className="w-full h-full min-h-[100%] shrink-0 snap-start flex flex-col items-center justify-center relative md:bg-black" id={`video-${idx}`}>
                  {info.type === 'raw' ? (
                    <video 
                      src={info.embedUrl} 
                      className="w-full h-full object-cover md:rounded-3xl" 
                      autoPlay={url === activeVideoUrl} 
                      controls 
                      playsInline 
                      loop 
                      muted 
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-black">
                      <iframe 
                        key={modalKey}
                        src={`https://www.instagram.com/p/${info.id}/embed/`}
                        className="w-full max-w-[400px] h-[80vh] max-h-[600px] border-0 rounded-2xl bg-white relative z-[50]" 
                        allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share; fullscreen" 
                        allowFullScreen 
                        scrolling="no" 
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Premium Floating Sticky Actions */}
          <div className="absolute bottom-0 left-0 w-full px-4 py-4 md:bottom-8 md:w-auto md:min-w-[400px] flex gap-3 z-[120]">
            <div className="w-full max-w-[450px] mx-auto flex gap-3 bg-white/10 backdrop-blur-xl p-2 rounded-2xl border border-white/20 shadow-[0_20px_40px_rgba(0,0,0,0.4)]">
              <button 
                disabled={isTotallySoldOut}
                onClick={() => { setActiveVideoUrl(null); handleAddToCart(); }}
                className={`flex-1 py-3.5 md:py-4 rounded-xl border text-[12px] font-bold tracking-[1.5px] uppercase transition-colors ${isTotallySoldOut ? 'border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed' : isAdded ? 'border-[#2E7D32] bg-[#EAF5EC] text-[#2E7D32]' : 'border-[var(--color-text)] bg-white text-[var(--color-text)] hover:bg-gray-50'}`}
              >
                {isTotallySoldOut ? "Sold Out" : isAdded ? "Added to Cart" : "Add to Cart"}
              </button>
              <button 
                disabled={isTotallySoldOut || isNavigating}
                onClick={() => { setActiveVideoUrl(null); handleBuyNow(); }}
                className={`flex-1 py-3.5 md:py-4 rounded-xl font-bold text-[12px] tracking-[1.5px] uppercase transition-opacity flex items-center justify-center gap-2 ${isTotallySoldOut ? 'bg-gray-200 text-gray-500 cursor-not-allowed' : 'bg-[var(--color-text)] text-[var(--color-surface)] hover:opacity-90 disabled:opacity-50'}`}
              >
                {isTotallySoldOut ? "Sold Out" : isNavigating ? "Wait..." : "Buy Now"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Sticky Add to Cart */}
      <div 
        className={`fixed bottom-0 left-0 w-full bg-white border-t border-[var(--color-border)] p-3 px-4 z-[90] flex gap-3 lg:hidden shadow-[0_-5px_15px_rgba(0,0,0,0.05)] transition-all duration-300 ease-in-out ${
          isMainActionsVisible ? 'opacity-0 translate-y-full pointer-events-none' : 'opacity-100 translate-y-0'
        }`}
      >
        <button 
          onClick={handleAddToCart}
          className={`flex-1 py-3.5 border text-[12px] font-medium tracking-[1.5px] uppercase transition-colors ${
            isAdded
              ? "border-[#2E7D32] bg-[#EAF5EC] text-[#2E7D32]"
              : "border-[var(--color-text)] text-[var(--color-text)] active:bg-[var(--color-surface)]"
          }`}
        >
          {isAdded ? "Added to cart" : "Add to cart"}
        </button>
        <button 
          onClick={handleBuyNow}
          disabled={isNavigating}
          className="flex-1 py-3.5 bg-[var(--color-text)] text-[var(--color-surface)] text-[12px] font-medium tracking-[1.5px] uppercase transition-transform active:scale-[0.98] disabled:opacity-50"
        >
          {isNavigating ? "Wait..." : "Buy Now"}
        </button>
      </div>
    </main>
  );
};
