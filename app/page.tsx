
"use client";

import { useEffect, useRef, useState } from "react";
import {
  Search,
  MapPin,
  Phone,
  X,
  ZoomIn,
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
  CheckCircle2,
  ArrowLeft,
} from "lucide-react";

type MenuItem = {
  product_id: string;
  product_name: string;
  category: string;
  description: string;
  price_inr: string;
  quantity: string;
  available: string;
  veg_type: string;
  image_url: string;
  featured: string;
  sort_order: string;
};

type Category = {
  category_id: string;
  category_name: string;
  display_order: string;
  visible: string;
};

type RestaurantSettings = {
  restaurant_name?: string;
  slug?: string;
  logo_url?: string;
  currency?: string;
  currency_symbol?: string;
  primary_color?: string;
  accent_color?: string;
  phone?: string;
  address?: string;
  menu_status?: string;
  menu_notice?: string;
};

type MenuResponse = {
  menuItems: MenuItem[];
  categories: Category[];
  settings: RestaurantSettings;
};

type CartItem = {
  item: MenuItem;
  quantity: number;
};

type OrderSuccess = {
  order_id: string;
  order_total: number;
  payment_method: string;
  message: string;
};

function splitDescription(value: string) {
  const description = value || "";
  const match = description.match(/ingredients\s*:/i);

  if (!match || match.index === undefined) {
    return { description: description.trim(), ingredients: "" };
  }

  return {
    description: description.slice(0, match.index).trim(),
    ingredients: description.slice(match.index + match[0].length).trim(),
  };
}

function FoodImage({
  imageUrl,
  productName,
  onClick,
}: {
  imageUrl: string;
  productName: string;
  onClick: () => void;
}) {
  const [imageError, setImageError] = useState(false);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!imageUrl || imageError}
      aria-label={`View larger image of ${productName}`}
      className="group/image relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-[#f3ecdf] sm:h-28 sm:w-28"
    >
      {imageUrl && !imageError ? (
        <>
          <img
            src={imageUrl}
            alt={productName}
            loading="lazy"
            onError={() => setImageError(true)}
            className="h-full w-full object-cover transition duration-300 group-hover/image:scale-110"
          />
          <span className="absolute bottom-1.5 right-1.5 rounded-full bg-black/55 p-1.5 text-white opacity-0 transition group-hover/image:opacity-100">
            <ZoomIn size={13} />
          </span>
        </>
      ) : (
        <span className="flex h-full w-full items-center justify-center text-3xl">
          🍽️
        </span>
      )}
    </button>
  );
}

export default function Home() {
  const [menuData, setMenuData] = useState<MenuResponse | null>(null);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [selectedImage, setSelectedImage] = useState<{
    url: string;
    name: string;
  } | null>(null);

  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartOpen, setCartOpen] = useState(false);

  // Checkout state
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [orderType, setOrderType] = useState<"dine-in" | "takeaway">("dine-in");
  const [tableNumber, setTableNumber] = useState("");
  const [specialInstructions, setSpecialInstructions] = useState("");
  const [whatsappUpdatesOptIn, setWhatsappUpdatesOptIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [orderSuccess, setOrderSuccess] = useState<OrderSuccess | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    let interval: ReturnType<typeof setInterval> | undefined;

    const fetchMenu = async () => {
      if (document.visibilityState === "hidden") return;

      try {
        const response = await fetch("/api/menu", { cache: "default" });
        if (!response.ok) throw new Error("Unable to fetch menu");

        const data: MenuResponse = await response.json();
        if (active) {
          setMenuData(data);
          setError(false);
          setLoading(false);
        }
      } catch (err) {
        // Keep the last successful menu visible during temporary API failures.
        console.warn("Menu refresh failed; keeping the last loaded menu.");
        if (active) {
          setError(true);
          setLoading(false);
        }
      }
    };

    const startPolling = () => {
      if (interval) clearInterval(interval);
      if (document.visibilityState === "visible") {
        void fetchMenu();
        interval = setInterval(fetchMenu, 60000);
      }
    };

    startPolling();
    document.addEventListener("visibilitychange", startPolling);

    return () => {
      active = false;
      if (interval) clearInterval(interval);
      document.removeEventListener("visibilitychange", startPolling);
    };
  }, []);

  useEffect(() => {
    if (!selectedImage && !cartOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedImage(null);
        setCartOpen(false);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "";
    };
  }, [selectedImage, cartOpen]);

  const settings = menuData?.settings;

  const menuItems = (menuData?.menuItems ?? [])
    .filter(
      (item) => String(item.available).trim().toUpperCase() === "TRUE"
    )
    .sort(
      (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)
    );

  const categories = [
    "All",
    ...(menuData?.categories ?? [])
      .filter(
        (category) =>
          String(category.visible).trim().toUpperCase() === "TRUE"
      )
      .sort(
        (a, b) =>
          Number(a.display_order || 0) - Number(b.display_order || 0)
      )
      .map((category) => category.category_name),
  ];

  const filteredItems = menuItems.filter((item) => {
    const matchesCategory =
      selectedCategory === "All" || item.category === selectedCategory;

    const searchText = search.toLowerCase();
    const matchesSearch =
      (item.product_name || "").toLowerCase().includes(searchText) ||
      (item.description || "").toLowerCase().includes(searchText);

    return matchesCategory && matchesSearch;
  });

  const restaurantName = settings?.restaurant_name || "Our Restaurant";
  const currencySymbol = settings?.currency_symbol || "₹";
  const primaryColor = settings?.primary_color || "#29271f";
  const accentColor = settings?.accent_color || "#b17a32";
  const menuPublished = settings?.menu_status?.toLowerCase() === "published";

  const addToCart = (item: MenuItem) => {
    setCart((current) => {
      const total = Object.values(current).reduce((sum, qty) => sum + qty, 0);
      const currentQty = current[item.product_id] || 0;
      if (currentQty >= 20 || total >= 50) return current;
      return { ...current, [item.product_id]: currentQty + 1 };
    });
  };

  const decreaseQuantity = (productId: string) => {
    setCart((current) => {
      const updated = { ...current };
      const quantity = updated[productId] || 0;

      if (quantity <= 1) delete updated[productId];
      else updated[productId] = quantity - 1;

      return updated;
    });
  };

  const increaseQuantity = (productId: string) => {
    setCart((current) => {
      const total = Object.values(current).reduce((sum, qty) => sum + qty, 0);
      const currentQty = current[productId] || 0;
      if (currentQty >= 20 || total >= 50) return current;
      return { ...current, [productId]: currentQty + 1 };
    });
  };

  const removeFromCart = (productId: string) => {
    setCart((current) => {
      const updated = { ...current };
      delete updated[productId];
      return updated;
    });
  };

  const clearCart = () => setCart({});

  const cartItems: CartItem[] = menuItems
    .filter((item) => (cart[item.product_id] || 0) > 0)
    .map((item) => ({
      item,
      quantity: cart[item.product_id],
    }));

  const cartCount = Object.values(cart).reduce(
    (total, quantity) => total + quantity,
    0
  );

  const cartTotal = cartItems.reduce(
    (total, cartItem) =>
      total + Number(cartItem.item.price_inr || 0) * cartItem.quantity,
    0
  );

  const formatPrice = (price: number) => price.toLocaleString("en-IN");

  const openCheckout = () => {
    setOrderError("");
    setCheckoutOpen(true);
  };

  const submitOrder = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setOrderError("");

    if (cartItems.length === 0) {
      setOrderError("Your cart is empty.");
      return;
    }

    if (!customerName.trim()) {
      setOrderError("Please enter your name.");
      return;
    }

    const digits = whatsappNumber.replace(/\D/g, "");
    if (!(digits.length === 10 || (digits.length === 12 && digits.startsWith("91")))) {
      setOrderError("Please enter a valid Indian WhatsApp number.");
      return;
    }

    if (orderType === "dine-in" && !tableNumber.trim()) {
      setOrderError("Please enter your table number.");
      return;
    }

    setSubmitting(true);

    try {
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = crypto.randomUUID();
      }

      const response = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          customer_name: customerName.trim(),
          whatsapp_number: whatsappNumber.trim(),
          order_type: orderType,
          table_number: orderType === "dine-in" ? tableNumber.trim() : "",
          special_instructions: specialInstructions.trim(),
          whatsapp_updates_opt_in: whatsappUpdatesOptIn,
          items: cartItems.map(({ item, quantity }) => ({
            product_id: item.product_id,
            quantity,
          })),
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Unable to submit your order.");
      }

      setOrderSuccess(result as OrderSuccess);
      idempotencyKeyRef.current = null;
      setCart({});
      setCheckoutOpen(false);
    } catch (err) {
      setOrderError(
        err instanceof Error ? err.message : "Something went wrong. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#faf8f4] px-5">
        <div className="text-center">
          <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-[#e8dfd0] border-t-[#b17a32]" />
          <p className="text-sm text-gray-500">Preparing your menu...</p>
        </div>
      </main>
    );
  }

  if (!menuData) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#faf8f4] px-5">
        <div className="max-w-sm rounded-3xl bg-white p-8 text-center shadow-sm">
          <p className="text-4xl">🍽️</p>
          <h1 className="mt-4 text-xl font-bold">Menu temporarily unavailable</h1>
          <p className="mt-2 text-sm text-gray-500">
            Please try again in a little while.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-6 rounded-full px-6 py-3 text-sm font-semibold text-white"
            style={{ backgroundColor: primaryColor }}
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  if (!menuPublished) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#faf8f4] px-5">
        <div className="max-w-sm rounded-3xl bg-white p-8 text-center shadow-sm">
          <p className="text-4xl">🍽️</p>
          <h1 className="mt-4 text-xl font-bold">{restaurantName}</h1>
          <p className="mt-3 text-sm leading-6 text-gray-500">
            {settings?.menu_notice || "Our digital menu is currently unavailable."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#faf8f4] text-[#29271f]">
      {error && (
        <div className="bg-amber-50 px-4 py-2 text-center text-xs text-amber-800" role="status">
          Menu refresh is temporarily unavailable. Showing the last loaded menu.
        </div>
      )}
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#eee9df] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {settings?.logo_url ? (
              <img
                src={settings.logo_url}
                alt={`${restaurantName} logo`}
                className="h-10 w-10 rounded-xl object-cover"
              />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f4ead5] text-xl">
                🍽️
              </div>
            )}

            <div className="min-w-0">
              <h1 className="truncate text-base font-bold">{restaurantName}</h1>
              <p className="text-[10px] uppercase tracking-widest text-gray-400">
                Digital Menu
              </p>
            </div>
          </div>

          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-green-50 px-3 py-2 text-[10px] font-semibold text-green-700">
            <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
            Available
          </span>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-5xl px-5 pt-6">
        <div
          className="relative overflow-hidden rounded-3xl px-6 py-8 text-white sm:px-9 sm:py-10"
          style={{ backgroundColor: primaryColor }}
        >
          <div className="relative z-10 max-w-md">
            <p
              className="mb-3 text-[10px] font-bold uppercase tracking-[0.22em]"
              style={{ color: accentColor }}
            >
              Welcome to {restaurantName}
            </p>
            <h2 className="text-3xl font-semibold leading-tight sm:text-4xl">
              Good food,
              <br />
              great memories.
            </h2>
            <p className="mt-3 max-w-sm text-xs leading-6 text-white/65">
              Explore our menu and discover something delicious today.
            </p>
          </div>
          <div className="absolute -bottom-9 -right-2 text-[115px] opacity-15">
            🍕
          </div>
        </div>
      </section>

      {/* Restaurant information */}
      {(settings?.address || settings?.phone) && (
        <section className="mx-auto grid max-w-5xl grid-cols-1 gap-3 px-5 pt-4 sm:grid-cols-2">
          {settings?.address && (
            <div className="flex items-center gap-3 rounded-xl border border-[#eee9df] bg-white p-3">
              <MapPin size={18} className="shrink-0" style={{ color: accentColor }} />
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase text-gray-400">
                  Location
                </p>
                <p className="mt-1 text-xs">{settings.address}</p>
              </div>
            </div>
          )}

          {settings?.phone && (
            <a
              href={`tel:${settings.phone}`}
              className="flex items-center gap-3 rounded-xl border border-[#eee9df] bg-white p-3"
            >
              <Phone size={18} className="shrink-0" style={{ color: accentColor }} />
              <div>
                <p className="text-[10px] font-semibold uppercase text-gray-400">
                  Contact
                </p>
                <p className="mt-1 text-xs">{settings.phone}</p>
              </div>
            </a>
          )}
        </section>
      )}

      {/* Menu */}
      <section className="mx-auto max-w-5xl px-5 pb-32 pt-10">
        <div className="mb-6">
          <p
            className="text-[10px] font-bold uppercase tracking-[0.2em]"
            style={{ color: accentColor }}
          >
            Discover our dishes
          </p>
          <h2 className="mt-2 text-2xl font-bold">Explore Our Menu</h2>
          <p className="mt-1 text-xs text-gray-500">
            Freshly prepared, just for you.
          </p>
        </div>

        {/* Search */}
        <div className="relative mb-5">
          <Search
            size={18}
            className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search dishes or ingredients..."
            className="w-full rounded-xl border border-[#eae5dc] bg-white py-3.5 pl-11 pr-4 text-sm outline-none focus:border-[#b17a32]"
          />
        </div>

        {/* Categories */}
        <div className="mb-6 flex gap-2 overflow-x-auto pb-2">
          {categories.map((category) => (
            <button
              key={category}
              onClick={() => setSelectedCategory(category)}
              className={`shrink-0 rounded-full px-5 py-2.5 text-xs font-semibold transition ${
                selectedCategory === category
                  ? "text-white"
                  : "border border-[#eae5dc] bg-white text-gray-600"
              }`}
              style={
                selectedCategory === category
                  ? { backgroundColor: primaryColor }
                  : undefined
              }
            >
              {category}
            </button>
          ))}
        </div>

        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold">
            {selectedCategory === "All" ? "Our Dishes" : selectedCategory}
          </h3>
          <span className="text-xs text-gray-400">
            {filteredItems.length} items
          </span>
        </div>

        {/* Menu items */}
        <div className="divide-y divide-[#eee9df] rounded-2xl border border-[#eee9df] bg-white px-4 sm:px-5">
          {filteredItems.map((item) => {
            const isVeg =
              String(item.veg_type || "").trim().toLowerCase() === "veg";
            const itemQuantity = cart[item.product_id] || 0;
            const details = splitDescription(item.description);

            return (
              <article
                key={item.product_id}
                className="group flex items-center justify-between gap-3 py-4 sm:gap-5 sm:py-5"
              >
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border ${
                        isVeg ? "border-green-600" : "border-red-600"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isVeg ? "bg-green-600" : "bg-red-600"
                        }`}
                      />
                    </span>
                    <span className="text-[10px] text-gray-400">
                      {item.category}
                    </span>
                    {String(item.featured).toUpperCase() === "TRUE" && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[9px] font-bold"
                        style={{
                          backgroundColor: `${accentColor}18`,
                          color: accentColor,
                        }}
                      >
                        Bestseller
                      </span>
                    )}
                  </div>

                  <h4 className="text-sm font-bold leading-5 sm:text-base">
                    {item.product_name}
                  </h4>

                  {details.description && (
                    <p className="mt-1.5 line-clamp-3 text-[11px] leading-[1.6] text-gray-500 sm:text-xs">
                      {details.description}
                    </p>
                  )}

                  {details.ingredients && (
                    <p className="mt-2 text-[10px] leading-[1.6] text-gray-400 sm:text-[11px]">
                      <span className="font-semibold text-gray-500">
                        Ingredients:
                      </span>{" "}
                      {details.ingredients}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm font-bold">
                      {currencySymbol}
                      {formatPrice(Number(item.price_inr || 0))}
                    </span>

                    {itemQuantity === 0 ? (
                      <button
                        type="button"
                        onClick={() => addToCart(item)}
                        className="flex items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-bold transition hover:opacity-80"
                        style={{
                          borderColor: accentColor,
                          color: accentColor,
                        }}
                      >
                        <Plus size={14} />
                        ADD
                      </button>
                    ) : (
                      <div
                        className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-white"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <button
                          type="button"
                          onClick={() => decreaseQuantity(item.product_id)}
                          aria-label={`Decrease ${item.product_name} quantity`}
                          className="p-1"
                        >
                          <Minus size={14} />
                        </button>
                        <span className="min-w-4 text-center text-xs font-bold">
                          {itemQuantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => increaseQuantity(item.product_id)}
                          aria-label={`Increase ${item.product_name} quantity`}
                          className="p-1"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <FoodImage
                  imageUrl={item.image_url}
                  productName={item.product_name}
                  onClick={() =>
                    setSelectedImage({
                      url: item.image_url,
                      name: item.product_name,
                    })
                  }
                />
              </article>
            );
          })}
        </div>

        {filteredItems.length === 0 && (
          <div className="rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center">
            <p className="text-3xl">🔎</p>
            <p className="mt-3 font-semibold">No dishes found</p>
            <p className="mt-1 text-xs text-gray-500">
              Try another search or category.
            </p>
          </div>
        )}
      </section>

      {/* Floating cart button */}
      {cartCount > 0 && (
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="fixed bottom-5 left-4 right-4 z-40 mx-auto flex max-w-xl items-center justify-between rounded-2xl px-5 py-4 text-white shadow-xl transition hover:opacity-95"
          style={{ backgroundColor: primaryColor }}
        >
          <div className="flex items-center gap-3">
            <div className="relative">
              <ShoppingBag size={22} />
              <span className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-bold text-black">
                {cartCount}
              </span>
            </div>
            <div className="text-left">
              <p className="text-xs font-bold">View Your Cart</p>
              <p className="text-[10px] text-white/65">
                {cartCount} item{cartCount !== 1 ? "s" : ""}
              </p>
            </div>
          </div>
          <span className="text-sm font-bold">
            {currencySymbol}{formatPrice(cartTotal)}
          </span>
        </button>
      )}

      {/* Cart drawer */}
      {cartOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm"
          onClick={() => setCartOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Shopping cart"
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-[#faf8f4] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#eee9df] bg-white px-5 py-4">
              <div className="flex items-center gap-3">
                <div
                  className="rounded-xl p-2 text-white"
                  style={{ backgroundColor: primaryColor }}
                >
                  <ShoppingBag size={20} />
                </div>
                <div>
                  <h2 className="font-bold">Your Cart</h2>
                  <p className="text-[11px] text-gray-500">
                    {cartCount} item{cartCount !== 1 ? "s" : ""} selected
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Close cart"
                className="rounded-full bg-gray-100 p-2 text-gray-600"
              >
                <X size={19} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5">
              {cartItems.length === 0 ? (
                <div className="py-16 text-center">
                  <ShoppingBag size={38} className="mx-auto text-gray-300" />
                  <p className="mt-4 font-semibold">Your cart is empty</p>
                  <p className="mt-1 text-xs text-gray-500">
                    Add something delicious from the menu.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {cartItems.map(({ item, quantity }) => (
                    <div
                      key={item.product_id}
                      className="rounded-2xl border border-[#eee9df] bg-white p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-bold">
                            {item.product_name}
                          </h3>
                          <p className="mt-1 text-xs text-gray-500">
                            {currencySymbol}
                            {formatPrice(Number(item.price_inr || 0))} each
                          </p>
                          <p className="mt-2 text-sm font-bold">
                            {currencySymbol}
                            {formatPrice(
                              Number(item.price_inr || 0) * quantity
                            )}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFromCart(item.product_id)}
                          aria-label={`Remove ${item.product_name}`}
                          className="rounded-lg p-2 text-red-500 hover:bg-red-50"
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>

                      <div className="mt-3 flex items-center justify-between">
                        <span className="text-[11px] text-gray-500">
                          Quantity
                        </span>
                        <div
                          className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-white"
                          style={{ backgroundColor: primaryColor }}
                        >
                          <button
                            type="button"
                            onClick={() => decreaseQuantity(item.product_id)}
                            aria-label="Decrease quantity"
                            className="p-1"
                          >
                            <Minus size={13} />
                          </button>
                          <span className="min-w-4 text-center text-xs font-bold">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => increaseQuantity(item.product_id)}
                            aria-label="Increase quantity"
                            className="p-1"
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {cartItems.length > 0 && (
              <div className="border-t border-[#eee9df] bg-white px-5 py-5">
                <div className="mb-4 flex items-center justify-between">
                  <span className="text-sm text-gray-500">Subtotal</span>
                  <span className="text-lg font-bold">
                    {currencySymbol}{formatPrice(cartTotal)}
                  </span>
                </div>

                <p className="mb-4 rounded-xl bg-[#faf8f4] p-3 text-[11px] leading-5 text-gray-500">
                  Payment: Cash at the restaurant or on collection.
                </p>

                {orderError && (
                  <p className="mb-3 rounded-xl bg-red-50 p-3 text-xs text-red-600">
                    {orderError}
                  </p>
                )}

                <button
                  type="button"
                  onClick={openCheckout}
                  className="w-full rounded-xl py-3.5 text-sm font-bold text-white"
                  style={{ backgroundColor: primaryColor }}
                >
                  Proceed to Checkout
                </button>

                <button
                  type="button"
                  onClick={clearCart}
                  className="mt-3 w-full rounded-xl border border-red-200 py-3 text-xs font-semibold text-red-500 transition hover:bg-red-50"
                >
                  Clear Cart
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Checkout form */}
      {checkoutOpen && (
        <div
          className="fixed inset-0 z-[70] flex justify-end bg-black/50 backdrop-blur-sm"
          onClick={() => !submitting && setCheckoutOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Checkout"
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-[#faf8f4] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-[#eee9df] bg-white px-5 py-4">
              <button
                type="button"
                onClick={() => setCheckoutOpen(false)}
                disabled={submitting}
                className="rounded-full bg-gray-100 p-2 text-gray-600"
                aria-label="Back to cart"
              >
                <ArrowLeft size={18} />
              </button>
              <div>
                <h2 className="font-bold">Checkout</h2>
                <p className="text-[11px] text-gray-500">
                  Enter your details to place your order.
                </p>
              </div>
            </div>

            <form
              onSubmit={submitOrder}
              className="flex flex-1 flex-col overflow-y-auto"
            >
              <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
                <div>
                  <label className="mb-2 block text-xs font-semibold">
                    Your name *
                  </label>
                  <input
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Enter your full name"
                    maxLength={100}
                    className="w-full rounded-xl border border-[#eae5dc] bg-white px-4 py-3 text-sm outline-none focus:border-[#b17a32]"
                  />
                </div>

                <div>
                  <label className="mb-2 block text-xs font-semibold">
                    WhatsApp number *
                  </label>
                  <input
                    required
                    type="tel"
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="10-digit mobile number"
                    maxLength={16}
                    className="w-full rounded-xl border border-[#eae5dc] bg-white px-4 py-3 text-sm outline-none focus:border-[#b17a32]"
                  />
                  <p className="mt-1.5 text-[10px] text-gray-400">
                    Used for order identification and updates if you opt in.
                  </p>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-semibold">
                    Order type *
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setOrderType("dine-in")}
                      className={`rounded-xl border p-3 text-sm font-semibold ${
                        orderType === "dine-in"
                          ? "border-[#29271f] bg-[#29271f] text-white"
                          : "border-[#eae5dc] bg-white text-gray-600"
                      }`}
                    >
                      Dine-in
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderType("takeaway")}
                      className={`rounded-xl border p-3 text-sm font-semibold ${
                        orderType === "takeaway"
                          ? "border-[#29271f] bg-[#29271f] text-white"
                          : "border-[#eae5dc] bg-white text-gray-600"
                      }`}
                    >
                      Takeaway
                    </button>
                  </div>
                </div>

                {orderType === "dine-in" && (
                  <div>
                    <label className="mb-2 block text-xs font-semibold">
                      Table number *
                    </label>
                    <input
                      required
                      value={tableNumber}
                      onChange={(e) => setTableNumber(e.target.value)}
                      placeholder="Enter your table number"
                      maxLength={20}
                      className="w-full rounded-xl border border-[#eae5dc] bg-white px-4 py-3 text-sm outline-none focus:border-[#b17a32]"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-2 block text-xs font-semibold">
                    Special instructions (optional)
                  </label>
                  <textarea
                    value={specialInstructions}
                    onChange={(e) => setSpecialInstructions(e.target.value)}
                    placeholder="Any instructions for the restaurant?"
                    maxLength={500}
                    rows={3}
                    className="w-full resize-none rounded-xl border border-[#eae5dc] bg-white px-4 py-3 text-sm outline-none focus:border-[#b17a32]"
                  />
                </div>

                <label className="flex items-start gap-3 rounded-xl border border-[#eee9df] bg-white p-3">
                  <input
                    type="checkbox"
                    checked={whatsappUpdatesOptIn}
                    onChange={(e) =>
                      setWhatsappUpdatesOptIn(e.target.checked)
                    }
                    className="mt-0.5 h-4 w-4 accent-[#29271f]"
                  />
                  <span className="text-[11px] leading-5 text-gray-600">
                    I agree to receive updates about this order on WhatsApp.
                    This is optional.
                  </span>
                </label>

                <div className="rounded-xl bg-white p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-gray-500">
                      Order total
                    </span>
                    <span className="text-lg font-bold">
                      {currencySymbol}{formatPrice(cartTotal)}
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] text-gray-500">
                    Payment method: Cash at the restaurant or on collection.
                  </p>
                </div>

                {orderError && (
                  <p className="rounded-xl bg-red-50 p-3 text-xs text-red-600">
                    {orderError}
                  </p>
                )}
              </div>

              <div className="border-t border-[#eee9df] bg-white px-5 py-4">
                <button
                  type="submit"
                  disabled={submitting || cartItems.length === 0}
                  className="w-full rounded-xl py-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
                  style={{ backgroundColor: primaryColor }}
                >
                  {submitting ? "Placing your order..." : "Place Order"}
                </button>
                <p className="mt-2 text-center text-[10px] text-gray-400">
                  You will pay directly at the restaurant or on collection.
                </p>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Successful order confirmation */}
      {orderSuccess && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-3xl bg-white p-7 text-center shadow-2xl">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-green-50 text-green-600">
              <CheckCircle2 size={36} />
            </div>

            <h2 className="mt-5 text-xl font-bold">Order placed!</h2>
            <p className="mt-2 text-sm leading-6 text-gray-500">
              Your order has been submitted successfully.
            </p>

            <div className="mt-5 rounded-2xl bg-[#faf8f4] p-4 text-left">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                Your order ID
              </p>
              <p className="mt-1 text-lg font-bold">{orderSuccess.order_id}</p>
              <div className="mt-4 flex items-center justify-between">
                <span className="text-xs text-gray-500">Total</span>
                <span className="font-bold">
                  {currencySymbol}{formatPrice(orderSuccess.order_total)}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-xs text-gray-500">Payment</span>
                <span className="text-xs font-semibold">
                  Cash at restaurant
                </span>
              </div>
            </div>

            <p className="mt-4 text-xs leading-5 text-gray-500">
              Please keep your order ID handy when speaking to the restaurant.
            </p>

            <button
              type="button"
              onClick={() => {
                setOrderSuccess(null);
                setCartOpen(false);
                setCheckoutOpen(false);
                setCustomerName("");
                setWhatsappNumber("");
                setTableNumber("");
                setSpecialInstructions("");
                setWhatsappUpdatesOptIn(false);
                setOrderType("dine-in");
                setOrderError("");
              }}
              className="mt-6 w-full rounded-xl py-3.5 text-sm font-bold text-white"
              style={{ backgroundColor: primaryColor }}
            >
              Back to Menu
            </button>
          </div>
        </div>
      )}

      {/* Image lightbox */}
      {selectedImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          onClick={() => setSelectedImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Image of ${selectedImage.name}`}
        >
          <button
            type="button"
            onClick={() => setSelectedImage(null)}
            aria-label="Close image"
            className="absolute right-4 top-4 rounded-full bg-white/15 p-3 text-white transition hover:bg-white/25"
          >
            <X size={22} />
          </button>
          <div
            className="w-full max-w-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={selectedImage.url}
              alt={selectedImage.name}
              className="max-h-[75vh] w-full rounded-2xl object-contain"
            />
            <p className="mt-4 text-center text-sm font-semibold text-white">
              {selectedImage.name}
            </p>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="border-t border-[#eee9df] bg-white px-5 py-8 text-center">
        <p className="font-bold">{restaurantName}</p>
        <p className="mt-2 text-xs text-gray-500">
          Thank you for dining with us.
        </p>
        <div className="my-5 h-px bg-[#eee9df]" />
        <p className="text-[9px] font-semibold tracking-[0.2em] text-gray-400">
          DIGITAL MENU POWERED BY BIZCHAKRA
        </p>
      </footer>
    </main>
  );
}
