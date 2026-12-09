export type Collection = {
  id: string;
  name: string;
  slug: string;
  productCount?: number;
  seoDescription?: string;
  discountBanner?: string;
};

export type Product = {
  id: string;
  name: string;
  slug: string;
  price: number;
  salePrice?: number | null;
  image: string;
  images?: string[]; // Additional gallery images
  description?: string;
  sizes?: string[];
  colors?: string[];
  collectionId: string;
  collectionName?: string;
  seoTitle?: string;
  seoDescription?: string;
  badge?: string; // Legacy
  showSaleBadge?: boolean; // Control whether "SALE" tag appears on product card
  tags?: string[]; // Multiple tags like "Best Seller", "Sale", etc.
  boughtLast7Days?: number; // e.g., 150, 500
  videoUrls?: string[]; // Array of UGC showcasing video URLs
  offers?: {
    title: string;
    description: string;
    code?: string; // If undefined, show "NO CODE REQUIRED"
  }[];
  codAvailable?: boolean;
  isPartialCOD?: boolean;
  partialCODAdvance?: number;
  costPrice?: number;
  inventory?: {
    size: string;
    color?: string;
    stock: number;
    sku?: string;
  }[];
  trackInventory?: boolean;
  lowStockThreshold?: number;
  stockStatus?: "in_stock" | "low_stock" | "out_of_stock";
  hsn?: string;
  gstRate?: number;
  averageRating?: number;
  reviewCount?: number;
};

export type UserAddress = {
  _id?: string;
  label?: string;
  isDefault?: boolean;
  firstName?: string;
  lastName?: string;
  address?: string;
  apartment?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  phone?: string;
  country?: string;
  addresses?: UserAddress[];
};

export type UserProfile = {
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  apartment?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  country?: string;
  addresses?: UserAddress[];
  deleteRequestedAt?: string | Date | null;
};


export type SavedAddress = {
  id?: string;
  label?: string;
  isDefault?: boolean;
  firstName?: string;
  lastName?: string;
  address?: string;
  apartment?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  phone?: string;
  country?: string;
};
