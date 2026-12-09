"use client";

import React, { useId } from "react";

interface StarRatingProps {
  rating: number;
  size?: number;
  gapClass?: string;
  fillColor?: string;
  emptyColor?: string;
  className?: string;
}

const STAR_PATH =
  "M12 2.25l2.92 5.91 6.53.95-4.72 4.6 1.11 6.5L12 17.14l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.25z";

export function StarRating({
  rating,
  size = 13,
  gapClass = "gap-[2px]",
  fillColor = "#E5A93C",
  emptyColor = "#EBE8E1",
  className = "",
}: StarRatingProps) {
  const uid = useId().replace(/:/g, "");
  const clamped = Math.max(0, Math.min(5, Number(rating) || 0));

  return (
    <span
      className={`inline-flex items-center ${gapClass} ${className}`}
      aria-label={`${clamped.toFixed(1)} out of 5 stars`}
    >
      {[0, 1, 2, 3, 4].map((index) => {
        const pct = Math.max(0, Math.min(100, Math.round((clamped - index) * 100)));
        const gradId = `star-${uid}-${index}`;
        return (
          <svg
            key={index}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <defs>
              <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset={`${pct}%`} stopColor={fillColor} />
                <stop offset={`${pct}%`} stopColor={emptyColor} />
              </linearGradient>
            </defs>
            <path d={STAR_PATH} fill={`url(#${gradId})`} />
          </svg>
        );
      })}
    </span>
  );
}
