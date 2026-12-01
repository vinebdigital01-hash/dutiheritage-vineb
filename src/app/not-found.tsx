import Link from "next/link";
import { FiArrowRight } from "react-icons/fi";

export default function NotFound() {
  return (
    <div className="min-h-[70vh] flex flex-col items-center justify-center px-4 py-16 bg-[var(--color-bg)]">
      <div className="text-center max-w-lg mx-auto">
        <h1 className="text-8xl md:text-9xl font-serif tracking-widest text-gray-200 mb-6">404</h1>

        <h2 className="text-2xl md:text-3xl font-serif tracking-[2px] uppercase mb-4 text-[var(--color-text)]">
          Page Not Found
        </h2>

        <p className="text-[14px] text-gray-500 leading-relaxed mb-10 max-w-md mx-auto">
          The product or page you are looking for might have been removed, had its name changed, or is temporarily unavailable.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
          <Link
            href="/collections/all"
            prefetch={false}
            className="w-full sm:w-auto px-8 py-3.5 bg-black text-white text-[12px] font-bold tracking-[2px] uppercase hover:bg-gray-800 transition-colors flex items-center justify-center gap-2"
          >
            Continue Shopping
            <FiArrowRight />
          </Link>

          <Link
            href="/"
            prefetch={false}
            className="w-full sm:w-auto px-8 py-3.5 border border-black text-black text-[12px] font-bold tracking-[2px] uppercase hover:bg-gray-50 transition-colors"
          >
            Go to Home
          </Link>
        </div>

        <div className="mt-12 pt-8 border-t border-[var(--color-border)] flex flex-wrap items-center justify-center gap-6 text-[12px] tracking-[1.5px] uppercase text-[var(--color-text-muted)]">
          <Link href="/collections/new-arrivals" prefetch={false} className="hover:text-[var(--color-text)] transition-colors">
            New Arrivals
          </Link>
          <Link href="/collections/best-sellers" prefetch={false} className="hover:text-[var(--color-text)] transition-colors">
            Best Sellers
          </Link>
          <Link href="/collections/on-sale" prefetch={false} className="hover:text-[var(--color-text)] transition-colors">
            On Sale
          </Link>
        </div>
      </div>
    </div>
  );
}
