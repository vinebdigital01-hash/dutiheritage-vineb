"use client";
import React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CldImage } from "next-cloudinary";
import { Product } from "@/types";

import { useAppContext } from "@/context/AppContext";
import { FiHeart } from "react-icons/fi";
import { StarRating } from "@/components/StarRating";

interface ProductCardProps {
  product: Product;
  index?: number;
  priority?: boolean;
}

const isCloudinary = (src: string) => {
  if (!src) return false;
  if (src.includes("res.cloudinary.com")) return true;
  if (src.startsWith("/") || src.startsWith("http") || src.startsWith("blob:")) return false;
  return true;
};

export const ProductCard = ({ product, index = 0, priority = false }: ProductCardProps) => {
  const router = useRouter();
  const hasSale = product.salePrice && product.salePrice < product.price;
  const savings = hasSale ? Math.round(product.price - product.salePrice!) : 0;
  const { wishlist, toggleWishlist } = useAppContext();
  const isWishlisted = wishlist?.includes(product.id);
  const reviewCount = Number(product.reviewCount || 0);
  const hasEnoughReviews = reviewCount >= 5;
  
  const rows = product.inventory || [];
  const tracking = Boolean(product.trackInventory) || rows.length > 0;
  const stocks = rows.map((r) => Number(r.stock || 0));
  const totalStock = stocks.reduce((a, b) => a + b, 0);
  const isSoldOut = tracking && totalStock <= 0;
  const threshold = product.lowStockThreshold ?? 5;

  return (
    <Link 
      href={`/products/${product.slug}`} 
      prefetch={false}
      className={`group flex flex-col h-full ${
        priority ? "" : "animate-fade-in-up opacity-0"
      }`}
      style={
        priority
          ? undefined
          : { animationDelay: `${Math.min(index, 8) * 0.05}s` }
      }
    >
      <div className="relative w-full aspect-[3/4] overflow-hidden bg-[var(--color-surface)]">
        <button 
          onClick={(e) => { e.preventDefault(); toggleWishlist(product.id); }}
          className={`absolute top-3 right-3 z-10 p-2 rounded-full backdrop-blur-md transition-colors ${isWishlisted ? 'bg-black/80 text-white' : 'bg-white/80 text-black hover:bg-black hover:text-white'}`}
          aria-label="Wishlist"
        >
          <FiHeart className={isWishlisted ? "fill-current" : ""} size={16} />
        </button>
        {product.image?.trim() ? (
          isCloudinary(product.image) ? (
            <CldImage 
              src={product.image}
              alt={product.name}
              fill
              className={`object-cover transition-transform duration-400 ease-in-out group-hover:scale-105 ${isSoldOut ? "grayscale opacity-50" : ""}`}
              sizes="(max-width: 768px) 50vw, (max-width: 1200px) 25vw, 20vw"
              priority={priority}
            />
          ) : (
            <Image 
              src={product.image}
              alt={product.name}
              fill
              className={`object-cover transition-transform duration-400 ease-in-out group-hover:scale-105 ${isSoldOut ? "grayscale opacity-50" : ""}`}
              sizes="(max-width: 768px) 50vw, (max-width: 1200px) 25vw, 20vw"
              priority={priority}
            />
          )
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-neutral-100 text-neutral-400 text-xs">
            No image
          </div>
        )}
        <div className="absolute top-2.5 left-2.5 flex flex-col gap-1.5 z-10">
          {isSoldOut ? (
            <div className="bg-red-600 text-white text-[10px] font-bold py-1 px-2 tracking-[1px] uppercase self-start shadow-sm">
              SOLD OUT
            </div>
          ) : (
            <>
              {tracking && totalStock > 0 && totalStock <= Math.min(threshold, 5) && (
                <div className="bg-amber-600 text-white text-[10px] font-bold py-1 px-2 tracking-[1px] uppercase self-start shadow-sm">
                  Only {totalStock} left
                </div>
              )}
              {product.tags && product.tags.filter(tag => tag.toLowerCase() !== "sale").map(tag => (
                 <div key={tag} className="bg-black/70 backdrop-blur-sm text-white text-[11px] font-medium py-0.5 px-2 tracking-[0.8px] uppercase self-start">
                   {tag}
                 </div>
              ))}
              {!product.tags && product.badge && product.badge.toLowerCase() !== "sale" && (
                <div className="bg-black/70 backdrop-blur-sm text-white text-[11px] font-medium py-0.5 px-2 tracking-[0.8px] uppercase self-start">
                  {product.badge}
                </div>
              )}
              {Boolean(product.showSaleBadge ?? product.tags?.some(t => t.toLowerCase() === "sale")) && hasSale && (
                <div className="bg-[var(--color-bg)] text-[var(--color-text)] text-[11px] font-medium py-1 px-2 tracking-[1px] uppercase self-start shadow-sm border border-gray-100">
                  SALE
                </div>
              )}
            </>
          )}
        </div>
      </div>
      
      {/* Block 2 & 3: Name/Type + Rating/Price/Save */}
      <div className="flex flex-col items-center text-center pt-3.5 pb-2">
        <h3 className="text-[13px] font-normal tracking-[2px] uppercase text-[var(--color-text)] leading-snug">
          {product.name}
        </h3>

        {product.collectionName && (
          <p className="text-[12px] sm:text-[13px] text-[#666] font-normal leading-snug mt-0.5 line-clamp-1">
            {product.collectionName}
          </p>
        )}

        {hasEnoughReviews ? (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              router.push(`/products/${product.slug}#customer-reviews`);
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-2 -my-1.5 mt-1.5 mb-0.5 cursor-pointer hover:opacity-80 transition-opacity"
            aria-label={`View ${reviewCount} reviews`}
          >
            <StarRating rating={product.averageRating ?? 0} size={12} />
            <span className="text-[12px] font-medium text-neutral-800 tracking-wide">
              {(product.averageRating ?? 0).toFixed(1)}
            </span>
            <span className="text-[12px] text-[#666]">
              ({reviewCount})
            </span>
          </button>
        ) : (
          <div className="mt-1.5 mb-2">
            <span className="inline-block bg-neutral-100 text-neutral-700 text-[11px] font-medium tracking-[1.2px] uppercase px-2.5 py-0.5 rounded-full">
              New
            </span>
          </div>
        )}

        <div className={`flex items-baseline justify-center gap-2 ${hasEnoughReviews ? "mt-1" : ""}`}>
          {hasSale ? (
            <>
              <span className="text-[16px] sm:text-[18px] font-semibold text-neutral-900">
                ₹{Math.round(product.salePrice!).toLocaleString("en-IN")}
              </span>
              <span className="text-[13px] sm:text-[14px] text-neutral-400 line-through">
                ₹{Math.round(product.price).toLocaleString("en-IN")}
              </span>
            </>
          ) : (
            <span className="text-[16px] sm:text-[18px] font-semibold text-neutral-900">
              ₹{Math.round(product.price).toLocaleString("en-IN")}
            </span>
          )}
        </div>

        {hasSale && savings > 0 && (
          <div className="mt-1">
            <span className="inline-block bg-[#EAF5EC] text-[#1F5E3B] text-[11px] font-medium px-2.5 py-0.5 rounded-full">
              Save ₹{savings.toLocaleString("en-IN")}
            </span>
          </div>
        )}
      </div>
    </Link>
  );
};
