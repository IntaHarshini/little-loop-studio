const BAG_STORAGE_KEY = "lls_bag_v1";
const ORDER_STATUSES = ["New", "Accepted", "Crocheting", "Shipped", "Delivered", "Cancelled"];
const PAYMENT_STATUSES = ["Pending Verification", "UTR Submitted", "Paid & Verified", "Refunded"];
const REFUND_STATUSES = ["None", "Refund Requested", "Refund Processing", "Refunded", "Not Applicable"];
const CUSTOMIZATION_STATUSES = ["New", "In Discussion", "Quoted", "Confirmed", "Completed"];
const COMPLAINT_STATUSES = ["Open", "In Review", "Resolved"];

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const state = {
  settings: {
    studioName: "Little Loop Studio",
    tagline: "Crocheted with Love",
    bio: "",
    instagramHandle: "littleloopstudio28",
    upiPayeeName: "Little Loop Studio",
    shippingFee: 0,
    freeShippingAbove: 0,
    shippingNote: "Pan-India shipping available • Handmade to order",
    cancellationPolicy:
      "Orders can be cancelled before crafting or dispatch begins. Once shipped, cancellations are not available.",
    refundPolicy:
      "Prepaid UPI orders cancelled before crafting, or items found unavailable or damaged, are refunded via UPI within 3–5 business days.",
  },
  products: [],
  activeCategory: "All",
  searchQuery: "",
  bag: loadBag(),
  activeProductId: null,
  selectedPaymentApp: "",
  useStaticQr: false,
  lastCheckoutTotal: 0,
  owner: {
    authenticated: false,
    activeTab: "upload",
    orderFilter: "All",
    orders: [],
    customizations: [],
    complaints: [],
    emailLogs: [],
    editExistingImages: [],
  },
};

function loadBag() {
  try {
    const raw = localStorage.getItem(BAG_STORAGE_KEY);
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveBag() {
  localStorage.setItem(BAG_STORAGE_KEY, JSON.stringify(state.bag));
}

function formatINR(amount) {
  return inrFormatter.format(Number(amount) || 0);
}

function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function showFeedback(el, message, type) {
  el.textContent = message;
  el.className = `form-feedback ${type}`;
  el.hidden = false;
}

function clearFeedback(el) {
  el.hidden = true;
  el.textContent = "";
}

function applySettingsToDom() {
  const s = state.settings;
  const handle = (s.instagramHandle || "littleloopstudio28").replace(/^@/, "");
  const instaUrl = `https://www.instagram.com/${encodeURIComponent(handle)}/`;

  document.getElementById("headerStudioName").textContent = s.studioName;
  document.getElementById("headerTagline").textContent = s.tagline;
  document.getElementById("shippingBannerText").textContent = s.shippingNote;
  if (s.bio) {
    document.getElementById("heroBio").textContent = s.bio;
  }
  if (s.cancellationPolicy) {
    document.getElementById("policyCancellationText").textContent = s.cancellationPolicy;
  }
  if (s.refundPolicy) {
    document.getElementById("policyRefundText").textContent = s.refundPolicy;
  }

  document.getElementById("topInstaLink").href = instaUrl;
  document.getElementById("topInstaLink").textContent = `Custom orders via @${handle}`;
  document.getElementById("heroInstaBtn").href = instaUrl;
  document.getElementById("customInstaCta").href = instaUrl;
  document.getElementById("customInstaCta").lastChild.textContent = ` Message @${handle} on Instagram`;
  document.getElementById("pmInstaLink").href = instaUrl;
  document.getElementById("pmInstaLink").textContent = `DM @${handle} on Instagram →`;
  document.getElementById("footerInstaLink").href = instaUrl;
  document.getElementById("footerInstaLink").textContent = `Instagram (@${handle})`;
  document.getElementById("orderSuccessInstaLink").href = instaUrl;
  document.getElementById("orderSuccessInstaLink").textContent = `Say Hi on @${handle}`;
}

function renderCheckoutUpi(totalAmount) {
  const amt = Math.max(0, Math.round(Number(totalAmount) || 0));
  state.lastCheckoutTotal = amt;
  document.getElementById("upiPayAmountLabel").textContent = formatINR(amt);
  const qrSrc = `/api/upi-qr?t=${Date.now()}`;
  const qrImg = document.getElementById("checkoutUpiQrImg");
  if (qrImg) {
    qrImg.src = qrSrc;
  }
  const saveBtn = document.getElementById("saveQrBtn");
  if (saveBtn) {
    saveBtn.href = qrSrc;
  }
}

function renderCategories() {
  const container = document.getElementById("categoryPills");
  const cats = ["All", ...new Set(state.products.map((p) => p.category).filter(Boolean))];
  if (!cats.includes(state.activeCategory)) {
    state.activeCategory = "All";
  }

  container.innerHTML = cats
    .map(
      (cat) => `
      <button
        type="button"
        class="cat-pill ${state.activeCategory === cat ? "active" : ""}"
        data-category="${escapeHtml(cat)}"
      >
        ${escapeHtml(cat)}
      </button>
    `
    )
    .join("");
}

function getFilteredProducts() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.products.filter((p) => {
    const matchCat = state.activeCategory === "All" || p.category === state.activeCategory;
    const matchSearch =
      !q ||
      p.title.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      (p.description || "").toLowerCase().includes(q);
    return matchCat && matchSearch;
  });
}

function getProductImages(p) {
  if (Array.isArray(p?.images) && p.images.length > 0) return p.images;
  return p?.imageUrl ? [p.imageUrl] : [];
}

function attachSliderBehavior(sliderEl, onIndexChange = null) {
  const track = sliderEl.querySelector(".slider-track");
  if (!track) return;
  const slides = track.querySelectorAll(".slider-slide");
  if (slides.length <= 1) return;

  const dots = sliderEl.querySelectorAll(".slider-dot");
  const countBadge = sliderEl.querySelector(".photo-count-badge");
  let activeIdx = 0;

  const setActive = (idx) => {
    activeIdx = Math.max(0, Math.min(slides.length - 1, idx));
    dots.forEach((d, i) => d.classList.toggle("active", i === activeIdx));
    if (countBadge) countBadge.textContent = `${activeIdx + 1}/${slides.length}`;
    if (onIndexChange) onIndexChange(activeIdx);
  };

  const goTo = (idx) => {
    const target = ((idx % slides.length) + slides.length) % slides.length;
    track.scrollTo({ left: target * track.clientWidth, behavior: "smooth" });
    setActive(target);
  };

  sliderEl.querySelector(".slider-arrow.prev")?.addEventListener("click", (e) => {
    e.stopPropagation();
    goTo(activeIdx - 1);
  });

  sliderEl.querySelector(".slider-arrow.next")?.addEventListener("click", (e) => {
    e.stopPropagation();
    goTo(activeIdx + 1);
  });

  dots.forEach((dot, i) => {
    dot.addEventListener("click", (e) => {
      e.stopPropagation();
      goTo(i);
    });
  });

  let rafPending = false;
  track.addEventListener("scroll", () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      const w = track.clientWidth || 1;
      const idx = Math.round(track.scrollLeft / w);
      if (idx !== activeIdx) setActive(idx);
    });
  });

  return { goTo };
}

function renderProducts() {
  const grid = document.getElementById("productsGrid");
  const emptyEl = document.getElementById("emptyCatalogState");
  const items = getFilteredProducts();

  if (items.length === 0) {
    grid.innerHTML = "";
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  grid.innerHTML = items
    .map((p) => {
      const imgs = getProductImages(p);
      const multi = imgs.length > 1;
      return `
      <article class="product-card" data-product-id="${escapeHtml(p.id)}">
        <div class="product-media-box css-slider" data-card-slider="${escapeHtml(p.id)}">
          <div class="slider-track">
            ${imgs
              .map(
                (src, idx) => `
              <div class="slider-slide" data-open-product="${escapeHtml(p.id)}" aria-label="View ${escapeHtml(p.title)} photo ${idx + 1}">
                <img src="${escapeHtml(src)}" alt="${escapeHtml(p.title)} (${idx + 1})" loading="lazy" />
              </div>
            `
              )
              .join("")}
          </div>
          <span class="product-status-badge ${p.available ? "" : "sold-out"}">
            ${p.available ? "Handmade" : "Not Available"}
          </span>
          ${multi ? `<span class="photo-count-badge">1/${imgs.length}</span>` : ""}
          ${multi ? `<button type="button" class="slider-arrow prev" aria-label="Previous photo">‹</button>` : ""}
          ${multi ? `<button type="button" class="slider-arrow next" aria-label="Next photo">›</button>` : ""}
          ${
            multi
              ? `<div class="slider-dots">${imgs
                  .map(
                    (_, i) =>
                      `<button type="button" class="slider-dot ${i === 0 ? "active" : ""}" aria-label="Photo ${i + 1}"></button>`
                  )
                  .join("")}</div>`
              : ""
          }
        </div>
        <div class="product-body">
          <span class="product-cat">${escapeHtml(p.category)}</span>
          <h3 class="product-title" data-open-product="${escapeHtml(p.id)}">${escapeHtml(p.title)}</h3>
          <p class="product-desc">${escapeHtml(p.description || "Hand-crocheted with soft yarn and care.")}</p>
          <div class="product-meta-row">
            <strong class="product-price">${formatINR(p.price)}</strong>
            <span class="product-days">${escapeHtml(p.madeToOrderDays || "3–5 days")}</span>
          </div>
          <div class="product-actions">
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              data-add-bag="${escapeHtml(p.id)}"
              ${p.available ? "" : "disabled"}
            >
              Add to Bag
            </button>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-order-now="${escapeHtml(p.id)}"
              ${p.available ? "" : "disabled"}
            >
              ${p.available ? "Order Now" : "Not Available"}
            </button>
          </div>
        </div>
      </article>
    `;
    })
    .join("");

  grid.querySelectorAll("[data-card-slider]").forEach((sliderEl) => {
    attachSliderBehavior(sliderEl);
  });
}

function getHydratedBag() {
  const productMap = new Map(state.products.map((p) => [p.id, p]));
  return state.bag
    .map((entry) => {
      const product = productMap.get(entry.productId);
      if (!product || !product.available) return null;
      return {
        product,
        quantity: Math.max(1, Math.min(25, Number(entry.quantity) || 1)),
      };
    })
    .filter(Boolean);
}

function calculateShippingFee(subtotal) {
  const fee = Math.max(0, Math.round(Number(state.settings.shippingFee) || 0));
  const threshold = Math.max(0, Math.round(Number(state.settings.freeShippingAbove) || 0));
  if (subtotal <= 0) return 0;
  if (threshold > 0 && subtotal >= threshold) return 0;
  return fee;
}

function updateBagUI() {
  const items = getHydratedBag();
  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const itemsSubtotal = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const shippingFee = calculateShippingFee(itemsSubtotal);
  const totalAmount = itemsSubtotal + shippingFee;

  document.getElementById("bagCount").textContent = String(totalCount);

  const mobileBar = document.getElementById("mobileBagBar");
  const isOwnerView = !document.getElementById("ownerView").hidden;
  if (totalCount > 0 && !isOwnerView) {
    mobileBar.hidden = false;
    document.getElementById("mobileBagCountText").textContent = `${totalCount} ${totalCount === 1 ? "item" : "items"} in bag`;
    document.getElementById("mobileBagTotalText").textContent = formatINR(totalAmount);
  } else {
    mobileBar.hidden = true;
  }

  const container = document.getElementById("bagItemsContainer");
  const checkoutForm = document.getElementById("checkoutForm");
  const successCard = document.getElementById("orderSuccessCard");

  if (!successCard.hidden) {
    container.innerHTML = "";
    checkoutForm.hidden = true;
    return;
  }

  if (items.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <p>Your crochet bag is empty.</p>
        <p style="font-size:0.86rem;color:var(--plum-500)">Tap "Add to Bag" or "Order Now" on any creation to begin.</p>
      </div>
    `;
    checkoutForm.hidden = true;
    return;
  }

  checkoutForm.hidden = false;
  document.getElementById("bagSubtotalAmount").textContent = formatINR(itemsSubtotal);
  const threshold = Math.max(0, Math.round(Number(state.settings.freeShippingAbove) || 0));
  document.getElementById("bagShippingAmount").textContent =
    shippingFee === 0
      ? threshold > 0 && itemsSubtotal >= threshold
        ? "Free (threshold met)"
        : "Free"
      : formatINR(shippingFee);
  document.getElementById("bagTotalAmount").textContent = formatINR(totalAmount);
  renderCheckoutUpi(totalAmount);

  container.innerHTML = items
    .map(
      ({ product, quantity }) => `
      <div class="bag-item">
        <img src="${escapeHtml(product.imageUrl)}" alt="${escapeHtml(product.title)}" />
        <div>
          <div class="bag-item-title">${escapeHtml(product.title)}</div>
          <div class="bag-item-price">${formatINR(product.price)} × ${quantity} = ${formatINR(product.price * quantity)}</div>
        </div>
        <div class="qty-controls">
          <button type="button" class="qty-btn" data-qty-delta="-1" data-prod-id="${escapeHtml(product.id)}" aria-label="Decrease quantity">−</button>
          <span>${quantity}</span>
          <button type="button" class="qty-btn" data-qty-delta="1" data-prod-id="${escapeHtml(product.id)}" aria-label="Increase quantity">+</button>
        </div>
      </div>
    `
    )
    .join("");
}

function addToBag(productId, openDrawer = false) {
  const product = state.products.find((p) => p.id === productId);
  if (!product || !product.available) return;

  document.getElementById("orderSuccessCard").hidden = true;
  const existing = state.bag.find((item) => item.productId === productId);
  if (existing) {
    existing.quantity = Math.min(25, existing.quantity + 1);
  } else {
    state.bag.push({ productId, quantity: 1 });
  }
  saveBag();
  updateBagUI();

  if (openDrawer) {
    openBagDrawer();
  } else {
    showToast(`Added "${product.title}" to your bag`);
  }
}

function changeBagQuantity(productId, delta) {
  const idx = state.bag.findIndex((i) => i.productId === productId);
  if (idx === -1) return;
  const nextQty = state.bag[idx].quantity + delta;
  if (nextQty <= 0) {
    state.bag.splice(idx, 1);
  } else {
    state.bag[idx].quantity = Math.min(25, nextQty);
  }
  saveBag();
  updateBagUI();
}

function openProductModal(productId) {
  const p = state.products.find((item) => item.id === productId);
  if (!p) return;
  state.activeProductId = p.id;

  const imgs = getProductImages(p);
  const multi = imgs.length > 1;
  const sliderEl = document.getElementById("pmSlider");
  const track = document.getElementById("pmSliderTrack");
  const prevBtn = document.getElementById("pmSliderPrev");
  const nextBtn = document.getElementById("pmSliderNext");
  const dotsEl = document.getElementById("pmSliderDots");
  const thumbsEl = document.getElementById("pmThumbs");

  track.innerHTML = imgs
    .map(
      (src, idx) => `
      <div class="slider-slide">
        <img src="${escapeHtml(src)}" alt="${escapeHtml(p.title)} photo ${idx + 1}" />
      </div>
    `
    )
    .join("");
  track.scrollLeft = 0;

  prevBtn.hidden = !multi;
  nextBtn.hidden = !multi;
  dotsEl.hidden = !multi;
  thumbsEl.hidden = !multi;

  if (multi) {
    dotsEl.innerHTML = imgs
      .map(
        (_, i) =>
          `<button type="button" class="slider-dot ${i === 0 ? "active" : ""}" aria-label="Photo ${i + 1}"></button>`
      )
      .join("");
    thumbsEl.innerHTML = imgs
      .map(
        (src, i) => `
        <button type="button" class="pm-thumb-btn ${i === 0 ? "active" : ""}" data-pm-thumb="${i}" aria-label="Show photo ${i + 1}">
          <img src="${escapeHtml(src)}" alt="" />
        </button>
      `
      )
      .join("");

    // Clone arrow buttons cleanly to clear any previous modal listener
    const freshPrev = prevBtn.cloneNode(true);
    const freshNext = nextBtn.cloneNode(true);
    prevBtn.replaceWith(freshPrev);
    nextBtn.replaceWith(freshNext);

    const ctrl = attachSliderBehavior(sliderEl, (idx) => {
      thumbsEl.querySelectorAll(".pm-thumb-btn").forEach((t, ti) => {
        t.classList.toggle("active", ti === idx);
      });
    });

    thumbsEl.querySelectorAll("[data-pm-thumb]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ctrl?.goTo(Number(btn.dataset.pmThumb));
      });
    });
  }

  document.getElementById("pmCategory").textContent = p.category;
  document.getElementById("pmTitle").textContent = p.title;
  document.getElementById("pmPrice").textContent = formatINR(p.price);
  document.getElementById("pmTurnaround").textContent = p.available
    ? `Making time: ${p.madeToOrderDays || "3–5 days"}`
    : "Currently Not Available";
  document.getElementById("pmDesc").textContent =
    p.description || "Handcrafted slowly with soft yarn by Little Loop Studio.";
  document.getElementById("pmOrderNowBtn").disabled = !p.available;
  document.getElementById("pmAddToBagBtn").disabled = !p.available;
  document.getElementById("productModal").hidden = false;
}

function closeProductModal() {
  document.getElementById("productModal").hidden = true;
  state.activeProductId = null;
}

function openBagDrawer() {
  document.getElementById("bagDrawer").hidden = false;
  updateBagUI();
}

function closeBagDrawer() {
  document.getElementById("bagDrawer").hidden = true;
}

async function loadStorefront() {
  const data = await apiFetch("/api/storefront");
  state.settings = data.settings;
  state.products = data.products;
  applySettingsToDom();
  renderCategories();
  renderProducts();
  updateBagUI();
}

/* View Switching */
function showStorefrontView(scrollTarget = null) {
  document.getElementById("storefrontView").hidden = false;
  document.getElementById("ownerView").hidden = true;
  if (window.location.pathname === "/owner") {
    history.pushState({}, "", "/");
  }
  updateBagUI();
  if (scrollTarget) {
    document.querySelector(scrollTarget)?.scrollIntoView({ behavior: "smooth" });
  }
}

async function showOwnerView() {
  document.getElementById("storefrontView").hidden = true;
  document.getElementById("ownerView").hidden = false;
  document.getElementById("mobileBagBar").hidden = true;
  if (window.location.pathname !== "/owner") {
    history.pushState({}, "", "/owner");
  }
  window.scrollTo({ top: 0, behavior: "smooth" });

  try {
    const session = await apiFetch("/api/owner/session");
    state.owner.authenticated = session.authenticated;
    renderOwnerAuthState();
    if (session.authenticated) {
      await loadOwnerDashboard();
    }
  } catch (err) {
    showToast(err.message);
  }
}

function renderOwnerAuthState() {
  const isAuthed = state.owner.authenticated;
  document.getElementById("ownerLoginCard").hidden = isAuthed;
  document.getElementById("ownerDashboard").hidden = !isAuthed;
  document.getElementById("ownerLogoutBtn").hidden = !isAuthed;
}

async function loadOwnerDashboard() {
  const data = await apiFetch("/api/owner/dashboard");
  state.settings = data.settings;
  state.products = data.products;
  state.owner.orders = data.orders;
  state.owner.customizations = data.customizations || [];
  state.owner.complaints = data.complaints;
  state.owner.emailLogs = data.emailLogs || [];

  applySettingsToDom();
  renderCategories();
  renderProducts();
  renderOwnerDashboard();
}

function renderOwnerDashboard() {
  const products = state.products;
  const orders = state.owner.orders;
  const customizations = state.owner.customizations;
  const complaints = state.owner.complaints;

  const activeOrders = orders.filter((o) => !["Delivered", "Cancelled"].includes(o.status)).length;
  const openComplaints = complaints.filter((c) => c.status !== "Resolved").length;
  const totalRevenue = orders
    .filter((o) => o.status !== "Cancelled")
    .reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0);

  const cancelledOrdersCount = orders.filter(
    (o) => o.status === "Cancelled" || (o.refundStatus && !["None", "Not Applicable"].includes(o.refundStatus))
  ).length;

  document.getElementById("statProducts").textContent = String(products.length);
  document.getElementById("statActiveOrders").textContent = String(activeOrders);
  document.getElementById("statOpenComplaints").textContent = String(openComplaints);
  document.getElementById("statRevenue").textContent = formatINR(totalRevenue);
  document.getElementById("ordersTabBadge").textContent = String(orders.length);
  document.getElementById("cancellationsTabBadge").textContent = String(cancelledOrdersCount);
  document.getElementById("customTabBadge").textContent = String(customizations.length);
  document.getElementById("complaintsTabBadge").textContent = String(complaints.length);

  renderOwnerCatalog();
  renderOwnerOrders();
  renderOwnerCancellations();
  renderOwnerCustomizations();
  renderOwnerComplaints();
  renderOwnerEmailLogs();
  populateSettingsForm();
}

function switchOwnerTab(tabName) {
  state.owner.activeTab = tabName;
  document.querySelectorAll(".owner-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.ownerTab === tabName);
  });
  ["upload", "catalog", "orders", "cancellations", "shipping", "customizations", "complaints", "settings", "guide"].forEach((name) => {
    document.getElementById(`panel-${name}`).hidden = name !== tabName;
  });
}

function renderOwnerCatalog() {
  const list = document.getElementById("ownerCatalogList");
  if (state.products.length === 0) {
    list.innerHTML = `<div class="empty-state"><p>No items uploaded yet. Add your first crochet piece!</p></div>`;
    return;
  }

  list.innerHTML = state.products
    .map(
      (p) => {
        const imgs = getProductImages(p);
        return `
      <div class="owner-item-card" data-owner-prod="${escapeHtml(p.id)}">
        <img src="${escapeHtml(imgs[0] || p.imageUrl)}" alt="${escapeHtml(p.title)}" />
        <div>
          <span class="product-cat">${escapeHtml(p.category)}</span>
          <h4 style="margin:2px 0 4px;">${escapeHtml(p.title)}</h4>
          <p style="margin:0;font-size:0.84rem;color:var(--plum-500);">
            ${p.available ? "Available to Order" : "Not Available"} • ${escapeHtml(p.madeToOrderDays || "3–5 days")} • ${imgs.length} ${imgs.length === 1 ? "photo" : "photos"}
          </p>
        </div>
        <div class="owner-item-controls">
          <div class="inline-price-box" title="Edit INR price">
            <span>₹</span>
            <input type="number" min="0" step="1" value="${Number(p.price)}" data-price-input="${escapeHtml(p.id)}" aria-label="Price for ${escapeHtml(p.title)}" />
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-save-price="${escapeHtml(p.id)}">
            Save ₹
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-toggle-available="${escapeHtml(p.id)}">
            ${p.available ? "Mark Not Available" : "Mark Available"}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-edit-prod="${escapeHtml(p.id)}">
            Edit
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-delete-prod="${escapeHtml(p.id)}" style="color:var(--error-text);">
            Delete
          </button>
        </div>
      </div>
    `;
      }
    )
    .join("");
}

function renderOwnerOrders() {
  const filtersEl = document.getElementById("orderStatusFilters");
  const filterStatuses = ["All", ...ORDER_STATUSES];
  filtersEl.innerHTML = filterStatuses
    .map(
      (st) => `
      <button
        type="button"
        class="cat-pill ${state.owner.orderFilter === st ? "active" : ""}"
        data-order-filter="${escapeHtml(st)}"
      >
        ${escapeHtml(st)}
      </button>
    `
    )
    .join("");

  const list = document.getElementById("ownerOrdersList");
  const filtered = state.owner.orders.filter(
    (o) => state.owner.orderFilter === "All" || o.status === state.owner.orderFilter
  );

  if (filtered.length === 0) {
    list.innerHTML = `<div class="empty-state"><p>No orders in this status yet.</p></div>`;
    return;
  }

  list.innerHTML = filtered
    .map(
      (o) => `
      <article class="inbox-card">
        <div class="inbox-card-head">
          <div>
            <strong>${escapeHtml(o.id)}</strong> • <span>${escapeHtml(o.customerName)}</span>
            <div style="font-size:0.8rem;color:var(--plum-500);">${formatDate(o.createdAt)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <strong>${formatINR(o.totalAmount)}</strong>
            <span class="status-badge ${escapeHtml(o.status.toLowerCase())}">${escapeHtml(o.status)}</span>
          </div>
        </div>

        <div style="font-size:0.88rem;color:var(--plum-700);">
          <div><strong>Phone:</strong> ${escapeHtml(o.phone)} ${o.instagramHandle ? `• <strong>IG:</strong> @${escapeHtml(o.instagramHandle)}` : ""} ${o.email ? `• ${escapeHtml(o.email)}` : ""}</div>
          <div><strong>Address:</strong> ${escapeHtml(o.address)}${o.city ? `, ${escapeHtml(o.city)}` : ""}${o.pincode ? ` - ${escapeHtml(o.pincode)}` : ""}</div>
          <div>
            <strong>Totals:</strong> Subtotal ${formatINR(o.itemsSubtotal ?? o.totalAmount)} + Shipping ${o.shippingFee ? formatINR(o.shippingFee) : "Free"} = <strong>${formatINR(o.totalAmount)}</strong>
          </div>
          <div>
            <strong>UPI Payment:</strong>
            <span class="status-badge ${o.paymentStatus === "Paid & Verified" ? "delivered" : "open"}">${escapeHtml(o.paymentStatus || "Pending Verification")}</span>
            ${o.paymentApp ? ` • <strong>App:</strong> ${escapeHtml(o.paymentApp)}` : ""}
            ${o.upiRef ? ` • <strong>UTR / Ref:</strong> <code>${escapeHtml(o.upiRef)}</code>` : " • <em>No UTR entered yet</em>"}
          </div>
          <div>
            <strong>Refund Status:</strong>
            <span class="status-badge ${o.refundStatus === "Refunded" ? "delivered" : "open"}">${escapeHtml(o.refundStatus || "None")}</span>
            ${o.cancellationReason ? ` • <strong>Cancel Reason:</strong> ${escapeHtml(o.cancellationReason)}` : ""}
          </div>
          ${o.shippingCourier || o.trackingInfo ? `<div><strong>Shipping Tracking:</strong> ${escapeHtml(o.shippingCourier || "Courier")} ${o.trackingInfo ? `(${escapeHtml(o.trackingInfo)})` : ""}</div>` : ""}
          ${o.notes ? `<div><strong>Customer Note:</strong> ${escapeHtml(o.notes)}</div>` : ""}
        </div>

        <div class="inbox-items">
          ${o.items
            .map(
              (item) => `
              <div class="inbox-line-item">
                <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" />
                <span>${escapeHtml(item.title)} × ${item.quantity}</span>
                <strong style="margin-left:auto;">${formatINR(item.subtotal)}</strong>
              </div>
            `
            )
            .join("")}
        </div>

        <div class="inbox-actions-row">
          <label style="font-size:0.84rem;font-weight:600;">Order:</label>
          <select data-order-status="${escapeHtml(o.id)}">
            ${ORDER_STATUSES.map(
              (st) => `<option value="${escapeHtml(st)}" ${o.status === st ? "selected" : ""}>${escapeHtml(st)}</option>`
            ).join("")}
          </select>
          <label style="font-size:0.84rem;font-weight:600;">Payment:</label>
          <select data-payment-status="${escapeHtml(o.id)}">
            ${PAYMENT_STATUSES.map(
              (pst) => `<option value="${escapeHtml(pst)}" ${(o.paymentStatus || "Pending Verification") === pst ? "selected" : ""}>${escapeHtml(pst)}</option>`
            ).join("")}
          </select>
          <label style="font-size:0.84rem;font-weight:600;">Refund:</label>
          <select data-refund-status="${escapeHtml(o.id)}">
            ${REFUND_STATUSES.map(
              (rst) => `<option value="${escapeHtml(rst)}" ${(o.refundStatus || "None") === rst ? "selected" : ""}>${escapeHtml(rst)}</option>`
            ).join("")}
          </select>
        </div>
        <div class="inbox-actions-row">
          <div class="inline-price-box" title="Edit order shipping fee">
            <span>Ship ₹</span>
            <input type="number" min="0" step="1" value="${Number(o.shippingFee || 0)}" data-order-shipping-input="${escapeHtml(o.id)}" style="width:60px;" aria-label="Shipping charge for ${escapeHtml(o.id)}" />
          </div>
          <input
            type="text"
            placeholder="Courier (e.g. India Post / DTDC)"
            value="${escapeHtml(o.shippingCourier || "")}"
            data-courier-input="${escapeHtml(o.id)}"
            style="min-width:150px;flex:1;"
          />
          <input
            type="text"
            placeholder="Tracking ID / Dispatch note..."
            value="${escapeHtml(o.trackingInfo || "")}"
            data-tracking-input="${escapeHtml(o.id)}"
            style="min-width:170px;flex:1;"
          />
          <button type="button" class="btn btn-secondary btn-sm" data-save-tracking="${escapeHtml(o.id)}">
            Save Shipping
          </button>
          ${
            o.status !== "Cancelled"
              ? `<button type="button" class="btn btn-danger-soft btn-sm" data-owner-cancel-order="${escapeHtml(o.id)}">Cancel Order</button>`
              : ""
          }
        </div>
      </article>
    `
    )
    .join("");
}

function renderOwnerCancellations() {
  const list = document.getElementById("ownerCancellationsList");
  const cancelledOrders = state.owner.orders.filter(
    (o) => o.status === "Cancelled" || (o.refundStatus && !["None", "Not Applicable"].includes(o.refundStatus))
  );
  const cancelComplaints = state.owner.complaints.filter((c) =>
    ["Order cancellation", "Refund request"].includes(c.issueType)
  );

  if (cancelledOrders.length === 0 && cancelComplaints.length === 0) {
    list.innerHTML = `<div class="empty-state"><p>No cancelled orders or refund requests yet.</p></div>`;
    return;
  }

  const orderCards = cancelledOrders
    .map(
      (o) => `
      <article class="inbox-card">
        <div class="inbox-card-head">
          <div>
            <strong>${escapeHtml(o.id)}</strong> • <span>${escapeHtml(o.customerName)}</span>
            <div style="font-size:0.8rem;color:var(--plum-500);">${formatDate(o.updatedAt || o.createdAt)}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>${formatINR(o.totalAmount)}</strong>
            <span class="status-badge">${escapeHtml(o.status)}</span>
            <span class="status-badge ${o.refundStatus === "Refunded" ? "delivered" : "open"}">${escapeHtml(o.refundStatus || "None")}</span>
          </div>
        </div>
        <div style="font-size:0.88rem;color:var(--plum-700);">
          <div><strong>Phone:</strong> ${escapeHtml(o.phone)} ${o.instagramHandle ? `• <strong>IG:</strong> @${escapeHtml(o.instagramHandle)}` : ""}</div>
          <div><strong>Payment:</strong> ${escapeHtml(o.paymentStatus || "Pending Verification")}${o.upiRef ? ` • UTR: <code>${escapeHtml(o.upiRef)}</code>` : ""}</div>
          ${o.cancellationReason ? `<div><strong>Reason:</strong> ${escapeHtml(o.cancellationReason)}</div>` : ""}
        </div>
        <div class="inbox-actions-row">
          <label style="font-size:0.84rem;font-weight:600;">Refund Status:</label>
          <select data-cancel-refund-status="${escapeHtml(o.id)}">
            ${REFUND_STATUSES.map(
              (rst) => `<option value="${escapeHtml(rst)}" ${(o.refundStatus || "None") === rst ? "selected" : ""}>${escapeHtml(rst)}</option>`
            ).join("")}
          </select>
          ${
            o.refundStatus !== "Refunded"
              ? `<button type="button" class="btn btn-secondary btn-sm" data-mark-refunded="${escapeHtml(o.id)}">Mark Refunded</button>`
              : ""
          }
        </div>
      </article>
    `
    )
    .join("");

  const complaintCards = cancelComplaints
    .map(
      (c) => `
      <article class="inbox-card">
        <div class="inbox-card-head">
          <div>
            <strong>${escapeHtml(c.id)}</strong> • <span>${escapeHtml(c.customerName)}</span>
            <span class="pill-badge" style="margin-left:6px;">${escapeHtml(c.issueType)}</span>
            ${c.orderId ? `<span class="pill-badge" style="margin-left:6px;">Order ${escapeHtml(c.orderId)}</span>` : ""}
          </div>
          <span class="status-badge ${escapeHtml(c.status.toLowerCase())}">${escapeHtml(c.status)}</span>
        </div>
        <div style="font-size:0.88rem;color:var(--plum-700);margin-bottom:6px;"><strong>Contact:</strong> ${escapeHtml(c.contact)}</div>
        <p style="margin:0;padding:10px 12px;border-radius:10px;background:var(--lavender-25);font-size:0.9rem;">${escapeHtml(c.message)}</p>
      </article>
    `
    )
    .join("");

  list.innerHTML = orderCards + complaintCards;
}

function renderOwnerCustomizations() {
  const list = document.getElementById("ownerCustomizationsList");
  const items = state.owner.customizations;

  if (items.length === 0) {
    list.innerHTML = `<div class="empty-state"><p>No custom order inquiries submitted on the website yet.</p></div>`;
    return;
  }

  list.innerHTML = items
    .map(
      (c) => `
      <article class="inbox-card">
        <div class="inbox-card-head">
          <div>
            <strong>${escapeHtml(c.id)}</strong> • <span>${escapeHtml(c.customerName)}</span>
            <div style="font-size:0.8rem;color:var(--plum-500);">${formatDate(c.createdAt)} ${c.itemType ? `• ${escapeHtml(c.itemType)}` : ""}</div>
          </div>
          <span class="status-badge ${c.status === "Completed" ? "delivered" : "open"}">${escapeHtml(c.status)}</span>
        </div>

        <div style="font-size:0.88rem;color:var(--plum-700);margin-bottom:8px;">
          <div><strong>Contact:</strong> ${escapeHtml(c.contact)}</div>
          ${c.colors ? `<div><strong>Colors / Size:</strong> ${escapeHtml(c.colors)}</div>` : ""}
        </div>
        <p style="margin:0;padding:12px;border-radius:12px;background:var(--lavender-25);font-size:0.92rem;">
          ${escapeHtml(c.details)}
        </p>

        <div class="inbox-actions-row">
          <select data-custom-status="${escapeHtml(c.id)}">
            ${CUSTOMIZATION_STATUSES.map(
              (st) => `<option value="${escapeHtml(st)}" ${c.status === st ? "selected" : ""}>${escapeHtml(st)}</option>`
            ).join("")}
          </select>
          <input
            type="text"
            placeholder="Owner quote or follow-up note..."
            value="${escapeHtml(c.ownerNotes || "")}"
            data-custom-note="${escapeHtml(c.id)}"
            style="flex:1;min-width:200px;"
          />
          <button type="button" class="btn btn-secondary btn-sm" data-save-custom="${escapeHtml(c.id)}">
            Save
          </button>
        </div>
      </article>
    `
    )
    .join("");
}

function renderOwnerEmailLogs() {
  const list = document.getElementById("ownerEmailLogsList");
  const logs = state.owner.emailLogs;
  document.getElementById("logOwnerEmail").textContent =
    state.settings.ownerEmail || "thelittleloopstudio28@gmail.com";

  if (logs.length === 0) {
    list.innerHTML = `<div class="empty-state"><p>No email notifications triggered yet.</p></div>`;
    return;
  }

  list.innerHTML = logs
    .map(
      (log) => `
      <div class="inbox-card" style="padding:12px 14px;">
        <div class="inbox-card-head" style="margin-bottom:4px;">
          <div>
            <strong>${escapeHtml(log.type)} (${escapeHtml(log.referenceId)})</strong>
            <div style="font-size:0.78rem;color:var(--plum-500);">${formatDate(log.createdAt)} → ${escapeHtml(log.recipient)}</div>
          </div>
          <span class="status-badge ${log.status === "Sent" ? "delivered" : "open"}">${escapeHtml(log.status)}</span>
        </div>
        <div style="font-size:0.84rem;color:var(--plum-700);">${escapeHtml(log.subject)}</div>
        <div style="font-size:0.78rem;color:var(--plum-500);margin-top:2px;">${escapeHtml(log.detail)}</div>
      </div>
    `
    )
    .join("");
}

function renderOwnerComplaints() {
  const list = document.getElementById("ownerComplaintsList");
  const complaints = state.owner.complaints;

  if (complaints.length === 0) {
    list.innerHTML = `<div class="empty-state"><p>No customer complaints received.</p></div>`;
    return;
  }

  list.innerHTML = complaints
    .map(
      (c) => `
      <article class="inbox-card">
        <div class="inbox-card-head">
          <div>
            <strong>${escapeHtml(c.id)}</strong> • <span>${escapeHtml(c.customerName)}</span>
            ${c.orderId ? `<span class="pill-badge" style="margin-left:6px;">Order ${escapeHtml(c.orderId)}</span>` : ""}
            <div style="font-size:0.8rem;color:var(--plum-500);">${formatDate(c.createdAt)} • ${escapeHtml(c.issueType)}</div>
          </div>
          <span class="status-badge ${escapeHtml(c.status.toLowerCase())}">${escapeHtml(c.status)}</span>
        </div>

        <div style="font-size:0.88rem;color:var(--plum-700);margin-bottom:8px;">
          <strong>Contact:</strong> ${escapeHtml(c.contact)}
        </div>
        <p style="margin:0;padding:12px;border-radius:12px;background:var(--lavender-25);font-size:0.92rem;">
          ${escapeHtml(c.message)}
        </p>

        <div class="inbox-actions-row">
          <select data-complaint-status="${escapeHtml(c.id)}">
            ${COMPLAINT_STATUSES.map(
              (st) => `<option value="${escapeHtml(st)}" ${c.status === st ? "selected" : ""}>${escapeHtml(st)}</option>`
            ).join("")}
          </select>
          <input
            type="text"
            placeholder="Owner resolution note..."
            value="${escapeHtml(c.ownerNotes || "")}"
            data-complaint-note="${escapeHtml(c.id)}"
            style="flex:1;min-width:200px;"
          />
          <button type="button" class="btn btn-secondary btn-sm" data-save-complaint="${escapeHtml(c.id)}">
            Save
          </button>
        </div>
      </article>
    `
    )
    .join("");
}

function populateSettingsForm() {
  const s = state.settings;
  document.getElementById("settingStudioName").value = s.studioName || "";
  document.getElementById("settingInsta").value = s.instagramHandle || "";
  document.getElementById("settingUpiId").value = s.upiId || "";
  document.getElementById("settingUpiPayeeName").value = s.upiPayeeName || "";
  document.getElementById("settingOwnerEmail").value = s.ownerEmail || "thelittleloopstudio28@gmail.com";
  document.getElementById("settingSmtpUser").value = s.smtpUser || s.ownerEmail || "thelittleloopstudio28@gmail.com";
  document.getElementById("settingSmtpPass").value = "";
  document.getElementById("smtpStatusText").textContent = s.hasSmtpPass
    ? "Configured (saved securely)"
    : "Not set yet";
  document.getElementById("settingTagline").value = s.tagline || "";
  document.getElementById("settingBio").value = s.bio || "";
  document.getElementById("settingShippingFee").value = String(Number(s.shippingFee) || 0);
  document.getElementById("settingFreeShippingAbove").value = String(Number(s.freeShippingAbove) || 0);
  document.getElementById("settingShippingNote").value = s.shippingNote || "";
  document.getElementById("shippingTabFee").value = String(Number(s.shippingFee) || 0);
  document.getElementById("shippingTabFreeAbove").value = String(Number(s.freeShippingAbove) || 0);
  document.getElementById("shippingTabNote").value = s.shippingNote || "";
  updateShippingPreviewText();
  document.getElementById("settingCancellationPolicy").value = s.cancellationPolicy || "";
  document.getElementById("settingRefundPolicy").value = s.refundPolicy || "";
  document.getElementById("settingNewPin").value = "";

  const hasCustomQr = Boolean(s.customQrUrl);
  document.getElementById("ownerQrPreviewImg").src = `/api/upi-qr?t=${Date.now()}`;
  document.getElementById("ownerQrStatus").textContent = hasCustomQr
    ? "Official uploaded QR image active"
    : "Auto-generated static UPI QR (upload your PhonePe/GPay QR below)";
  document.getElementById("removeQrBtn").hidden = !hasCustomQr;
}

function updateShippingPreviewText() {
  const fee = Math.max(0, Math.round(Number(document.getElementById("shippingTabFee")?.value) || 0));
  const freeAbove = Math.max(0, Math.round(Number(document.getElementById("shippingTabFreeAbove")?.value) || 0));
  const el = document.getElementById("shippingLivePreview");
  if (!el) return;
  if (fee === 0) {
    el.textContent = "Free shipping on all orders (₹0).";
  } else if (freeAbove > 0) {
    el.textContent = `Customers pay ${formatINR(fee)} shipping (Free on orders ${formatINR(freeAbove)} & above).`;
  } else {
    el.textContent = `Customers pay ${formatINR(fee)} shipping on every order.`;
  }
}

function renderEditExistingImages() {
  const wrap = document.getElementById("editExistingImages");
  const imgs = state.owner.editExistingImages;
  if (imgs.length === 0) {
    wrap.innerHTML = `<span style="font-size:0.82rem;color:var(--plum-500);">No existing photos kept (add at least 1 below).</span>`;
    return;
  }
  wrap.innerHTML = imgs
    .map(
      (src, idx) => `
      <div class="edit-img-chip">
        <img src="${escapeHtml(src)}" alt="Photo ${idx + 1}" />
        <button type="button" class="edit-img-remove" data-remove-edit-img="${idx}" aria-label="Remove photo ${idx + 1}">×</button>
      </div>
    `
    )
    .join("");
}

function openEditProductModal(productId) {
  const p = state.products.find((item) => item.id === productId);
  if (!p) return;
  document.getElementById("editProdId").value = p.id;
  document.getElementById("editProdTitle").value = p.title;
  document.getElementById("editProdPrice").value = String(p.price);
  document.getElementById("editProdCategory").value = p.category;
  document.getElementById("editProdDays").value = p.madeToOrderDays || "3–5 days";
  document.getElementById("editProdAvailable").value = p.available ? "true" : "false";
  document.getElementById("editProdDesc").value = p.description || "";
  document.getElementById("editProdImage").value = "";
  state.owner.editExistingImages = [...getProductImages(p)];
  renderEditExistingImages();
  clearFeedback(document.getElementById("editProdFeedback"));
  document.getElementById("editProductModal").hidden = false;
}

function bindEvents() {
  // Mobile menu toggle
  const menuBtn = document.getElementById("mobileMenuToggle");
  const mobileNav = document.getElementById("mobileNav");
  menuBtn.addEventListener("click", () => {
    const nextHidden = !mobileNav.hidden;
    mobileNav.hidden = nextHidden;
    menuBtn.setAttribute("aria-expanded", String(!nextHidden));
  });

  // Navigation links back to storefront
  document.querySelectorAll('[data-nav="store"], [data-mobile-nav="store"]').forEach((link) => {
    link.addEventListener("click", (e) => {
      mobileNav.hidden = true;
      menuBtn.setAttribute("aria-expanded", "false");
      if (document.getElementById("storefrontView").hidden) {
        e.preventDefault();
        showStorefrontView(link.getAttribute("href"));
      }
    });
  });

  document.getElementById("brandHomeLink").addEventListener("click", (e) => {
    if (document.getElementById("storefrontView").hidden) {
      e.preventDefault();
      showStorefrontView("#top");
    }
  });

  // Open Owner Studio
  ["openOwnerNavBtn", "openOwnerMobileBtn", "openOwnerFooterBtn"].forEach((id) => {
    document.getElementById(id).addEventListener("click", () => {
      mobileNav.hidden = true;
      menuBtn.setAttribute("aria-expanded", "false");
      showOwnerView();
    });
  });
  document.getElementById("backToStoreBtn").addEventListener("click", () => showStorefrontView("#top"));

  // Search & category filter
  document.getElementById("searchInput").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderProducts();
  });

  document.getElementById("categoryPills").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-category]");
    if (!btn) return;
    state.activeCategory = btn.dataset.category;
    renderCategories();
    renderProducts();
  });

  document.getElementById("resetFiltersBtn").addEventListener("click", () => {
    state.activeCategory = "All";
    state.searchQuery = "";
    document.getElementById("searchInput").value = "";
    renderCategories();
    renderProducts();
  });

  // Products Grid interactions
  document.getElementById("productsGrid").addEventListener("click", (e) => {
    const openTarget = e.target.closest("[data-open-product]");
    if (openTarget) {
      openProductModal(openTarget.dataset.openProduct);
      return;
    }
    const addBtn = e.target.closest("[data-add-bag]");
    if (addBtn) {
      addToBag(addBtn.dataset.addBag, false);
      return;
    }
    const orderBtn = e.target.closest("[data-order-now]");
    if (orderBtn) {
      addToBag(orderBtn.dataset.orderNow, true);
    }
  });

  // Product detail modal
  document.getElementById("closeProductModal").addEventListener("click", closeProductModal);
  document.getElementById("productModal").addEventListener("click", (e) => {
    if (e.target.id === "productModal") closeProductModal();
  });
  document.getElementById("pmAddToBagBtn").addEventListener("click", () => {
    if (!state.activeProductId) return;
    const id = state.activeProductId;
    closeProductModal();
    addToBag(id, false);
  });
  document.getElementById("pmOrderNowBtn").addEventListener("click", () => {
    if (!state.activeProductId) return;
    const id = state.activeProductId;
    closeProductModal();
    addToBag(id, true);
  });

  // Bag drawer
  document.getElementById("openBagBtn").addEventListener("click", openBagDrawer);
  document.getElementById("mobileViewBagBtn").addEventListener("click", openBagDrawer);
  document.getElementById("closeBagDrawer").addEventListener("click", closeBagDrawer);
  document.getElementById("bagDrawer").addEventListener("click", (e) => {
    if (e.target.id === "bagDrawer") closeBagDrawer();
  });

  document.getElementById("bagItemsContainer").addEventListener("click", (e) => {
    const qtyBtn = e.target.closest("[data-qty-delta]");
    if (!qtyBtn) return;
    changeBagQuantity(qtyBtn.dataset.prodId, Number(qtyBtn.dataset.qtyDelta));
  });

  document.getElementById("continueShoppingBtn").addEventListener("click", () => {
    document.getElementById("orderSuccessCard").hidden = true;
    closeBagDrawer();
    updateBagUI();
  });

  document.getElementById("upiAppGrid").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-upi-app]");
    if (!btn) return;
    state.selectedPaymentApp = btn.dataset.appLabel || btn.dataset.upiApp;
    document.querySelectorAll("[data-upi-app]").forEach((el) => el.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("upiSelectedAppNote").textContent =
      `Selected ${state.selectedPaymentApp} — scan QR (or save to gallery) to pay ${formatINR(state.lastCheckoutTotal)}, then enter UTR below`;
  });

  // Checkout submit
  document.getElementById("checkoutForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = document.getElementById("checkoutFeedback");
    const submitBtn = document.getElementById("placeOrderBtn");
    clearFeedback(feedback);

    const hydrated = getHydratedBag();
    if (hydrated.length === 0) return;

    const fd = new FormData(form);
    const payload = {
      customerName: fd.get("customerName"),
      phone: fd.get("phone"),
      email: fd.get("email"),
      instagramHandle: fd.get("instagramHandle"),
      address: fd.get("address"),
      city: fd.get("city"),
      pincode: fd.get("pincode"),
      notes: fd.get("notes"),
      upiRef: fd.get("upiRef"),
      paymentApp: state.selectedPaymentApp,
      items: hydrated.map((item) => ({
        productId: item.product.id,
        quantity: item.quantity,
      })),
    };

    submitBtn.disabled = true;
    submitBtn.textContent = "Placing Order...";
    try {
      const { order } = await apiFetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      state.bag = [];
      saveBag();
      form.reset();
      document.getElementById("confirmedOrderId").textContent = order.id;
      document.getElementById("confirmedOrderTotal").textContent = formatINR(order.totalAmount);
      document.getElementById("receiptPaymentStatus").textContent = order.upiRef
        ? `UTR Recorded: ${order.upiRef}`
        : "Payment Status: Pending UPI Verification";
      document.getElementById("orderSuccessCard").hidden = false;
      updateBagUI();
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Place Order";
    }
  });

  // Custom order inquiry submit
  document.getElementById("customInquiryForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = document.getElementById("customFeedback");
    const btn = document.getElementById("customSubmitBtn");
    clearFeedback(feedback);

    const fd = new FormData(form);
    const payload = Object.fromEntries(fd.entries());

    btn.disabled = true;
    btn.textContent = "Sending...";
    try {
      const { customization } = await apiFetch("/api/customizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      form.reset();
      showFeedback(
        feedback,
        `Custom inquiry (${customization.id}) sent! The owner will reply shortly — you can also DM @${state.settings.instagramHandle} with reference photos.`,
        "success"
      );
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Send Custom Inquiry";
    }
  });

  // Order lookup, self-cancellation & refund status
  function renderLookupResult(order, phone) {
    const box = document.getElementById("orderLookupResult");
    const canCancel = !["Cancelled", "Shipped", "Delivered"].includes(order.status);
    box.hidden = false;
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong>Order ${escapeHtml(order.id)}</strong>
        <span class="status-badge ${escapeHtml(order.status.toLowerCase())}">${escapeHtml(order.status)}</span>
      </div>
      <div>
        <strong>Total:</strong> ${formatINR(order.totalAmount)} (Items ${formatINR(order.itemsSubtotal)} + Shipping ${order.shippingFee ? formatINR(order.shippingFee) : "Free"})
      </div>
      <div>
        <strong>Payment:</strong> ${escapeHtml(order.paymentStatus || "Pending Verification")} •
        <strong>Refund:</strong> ${escapeHtml(order.refundStatus || "None")}
      </div>
      ${order.shippingCourier || order.trackingInfo ? `<div><strong>Tracking:</strong> ${escapeHtml(order.shippingCourier || "Courier")} ${order.trackingInfo ? `(${escapeHtml(order.trackingInfo)})` : ""}</div>` : ""}
      ${order.cancellationReason ? `<div><strong>Cancellation Reason:</strong> ${escapeHtml(order.cancellationReason)}</div>` : ""}
      ${
        canCancel
          ? `
          <div style="display:grid;gap:8px;margin-top:6px;">
            <input type="text" id="cancelReasonInput" placeholder="Reason for cancellation (optional)" style="padding:9px 12px;border-radius:10px;border:1px solid var(--lavender-200);background:var(--white);" />
            <label style="display:flex;align-items:center;gap:8px;font-size:0.83rem;">
              <input type="checkbox" id="cancelUpiRefundCheck" />
              I already paid via UPI (request UPI refund)
            </label>
            <button type="button" class="btn btn-danger-soft btn-sm" id="confirmCancelOrderBtn" data-cancel-id="${escapeHtml(order.id)}" data-cancel-phone="${escapeHtml(phone)}">
              Cancel Order &amp; Request Refund
            </button>
          </div>
        `
          : ""
      }
    `;
  }

  document.getElementById("orderLookupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const feedback = document.getElementById("lookupFeedback");
    const resultBox = document.getElementById("orderLookupResult");
    clearFeedback(feedback);
    resultBox.hidden = true;

    const orderId = document.getElementById("lookupOrderId").value;
    const phone = document.getElementById("lookupPhone").value;
    try {
      const { order } = await apiFetch("/api/orders/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, phone }),
      });
      renderLookupResult(order, phone);
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    }
  });

  document.getElementById("orderLookupResult").addEventListener("click", async (e) => {
    const btn = e.target.closest("#confirmCancelOrderBtn");
    if (!btn) return;
    const orderId = btn.dataset.cancelId;
    const phone = btn.dataset.cancelPhone;
    const reason = document.getElementById("cancelReasonInput")?.value || "";
    const upiRefundRequested = Boolean(document.getElementById("cancelUpiRefundCheck")?.checked);
    const feedback = document.getElementById("lookupFeedback");
    clearFeedback(feedback);

    if (!confirm(`Cancel order ${orderId}?`)) return;
    btn.disabled = true;
    btn.textContent = "Cancelling...";
    try {
      await apiFetch("/api/orders/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, phone, reason, upiRefundRequested }),
      });
      const { order } = await apiFetch("/api/orders/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, phone }),
      });
      renderLookupResult(order, phone);
      showFeedback(
        feedback,
        `Order ${order.id} cancelled.${order.refundStatus === "Refund Requested" ? " UPI refund request sent to the owner." : ""}`,
        "success"
      );
    } catch (err) {
      showFeedback(feedback, err.message, "error");
      btn.disabled = false;
      btn.textContent = "Cancel Order & Request Refund";
    }
  });

  // Complaint submit
  document.getElementById("complaintForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = document.getElementById("complaintFeedback");
    const btn = document.getElementById("complaintSubmitBtn");
    clearFeedback(feedback);

    const fd = new FormData(form);
    const payload = Object.fromEntries(fd.entries());

    btn.disabled = true;
    btn.textContent = "Sending...";
    try {
      const { complaint } = await apiFetch("/api/complaints", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      form.reset();
      showFeedback(
        feedback,
        `Thank you — your complaint (${complaint.id}) has been sent to the owner.`,
        "success"
      );
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Send to Owner";
    }
  });

  // Owner Login & Logout
  document.getElementById("ownerLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const feedback = document.getElementById("ownerLoginFeedback");
    clearFeedback(feedback);
    const pin = document.getElementById("ownerPinInput").value;
    try {
      await apiFetch("/api/owner/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      document.getElementById("ownerPinInput").value = "";
      state.owner.authenticated = true;
      renderOwnerAuthState();
      await loadOwnerDashboard();
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    }
  });

  document.getElementById("ownerLogoutBtn").addEventListener("click", async () => {
    await apiFetch("/api/owner/logout", { method: "POST" });
    state.owner.authenticated = false;
    renderOwnerAuthState();
    showToast("Signed out of Owner Studio");
  });

  // Owner Tabs
  document.querySelectorAll(".owner-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchOwnerTab(btn.dataset.ownerTab));
  });

  // Multi-image preview in upload form
  document.getElementById("productImageInput").addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []).slice(0, 10);
    const previewImg = document.getElementById("uploadPreviewImg");
    const placeholder = document.getElementById("uploadPreviewPlaceholder");
    const strip = document.getElementById("uploadPreviewStrip");
    if (files.length === 0) {
      previewImg.hidden = true;
      placeholder.hidden = false;
      strip.hidden = true;
      strip.innerHTML = "";
      return;
    }

    strip.innerHTML = "";
    strip.hidden = files.length <= 1;

    files.forEach((file, idx) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (idx === 0) {
          previewImg.src = reader.result;
          previewImg.hidden = false;
          placeholder.hidden = true;
        }
        const thumb = document.createElement("div");
        thumb.className = "preview-thumb-item";
        const img = document.createElement("img");
        img.src = reader.result;
        img.alt = `Selected photo ${idx + 1}`;
        thumb.appendChild(img);
        strip.appendChild(thumb);
      };
      reader.readAsDataURL(file);
    });
  });

  // Upload new creation
  document.getElementById("uploadProductForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = document.getElementById("uploadFeedback");
    const btn = document.getElementById("uploadSubmitBtn");
    clearFeedback(feedback);

    const fd = new FormData(form);
    btn.disabled = true;
    btn.textContent = "Uploading...";
    try {
      const { product } = await apiFetch("/api/owner/products", {
        method: "POST",
        body: fd,
      });
      form.reset();
      document.getElementById("uploadPreviewImg").hidden = true;
      document.getElementById("uploadPreviewPlaceholder").hidden = false;
      document.getElementById("uploadPreviewStrip").hidden = true;
      document.getElementById("uploadPreviewStrip").innerHTML = "";
      await loadOwnerDashboard();
      const count = getProductImages(product).length;
      showFeedback(
        feedback,
        `Published "${product.title}" (${formatINR(product.price)}, ${count} ${count === 1 ? "photo" : "photos"}) to storefront!`,
        "success"
      );
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Publish to Storefront";
    }
  });

  // Owner Catalog quick price save, edit, delete
  document.getElementById("ownerCatalogList").addEventListener("click", async (e) => {
    const savePriceBtn = e.target.closest("[data-save-price]");
    if (savePriceBtn) {
      const id = savePriceBtn.dataset.savePrice;
      const input = document.querySelector(`[data-price-input="${CSS.escape(id)}"]`);
      try {
        await apiFetch(`/api/owner/products/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ price: input.value }),
        });
        await loadOwnerDashboard();
        showToast("Price updated");
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const toggleBtn = e.target.closest("[data-toggle-available]");
    if (toggleBtn) {
      const id = toggleBtn.dataset.toggleAvailable;
      const prod = state.products.find((p) => p.id === id);
      if (!prod) return;
      try {
        await apiFetch(`/api/owner/products/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ available: !prod.available }),
        });
        await loadOwnerDashboard();
        showToast(!prod.available ? "Marked Available" : "Marked Not Available");
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const editBtn = e.target.closest("[data-edit-prod]");
    if (editBtn) {
      openEditProductModal(editBtn.dataset.editProd);
      return;
    }

    const delBtn = e.target.closest("[data-delete-prod]");
    if (delBtn) {
      const id = delBtn.dataset.deleteProd;
      const prod = state.products.find((p) => p.id === id);
      if (!confirm(`Delete "${prod?.title || "this item"}" from your shop?`)) return;
      try {
        await apiFetch(`/api/owner/products/${encodeURIComponent(id)}`, { method: "DELETE" });
        await loadOwnerDashboard();
        showToast("Item deleted");
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  // Edit product modal
  document.getElementById("closeEditProductModal").addEventListener("click", () => {
    document.getElementById("editProductModal").hidden = true;
  });
  document.getElementById("editProductModal").addEventListener("click", (e) => {
    if (e.target.id === "editProductModal") {
      document.getElementById("editProductModal").hidden = true;
    }
  });

  // Remove existing photo chip in Edit modal
  document.getElementById("editExistingImages").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-edit-img]");
    if (!btn) return;
    const idx = Number(btn.dataset.removeEditImg);
    state.owner.editExistingImages.splice(idx, 1);
    renderEditExistingImages();
  });

  document.getElementById("editProductForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const id = document.getElementById("editProdId").value;
    const feedback = document.getElementById("editProdFeedback");
    clearFeedback(feedback);

    const fd = new FormData(form);
    fd.set("existingImages", JSON.stringify(state.owner.editExistingImages));
    if (!document.getElementById("editProdImage").files?.length) {
      fd.delete("images");
    }

    try {
      await apiFetch(`/api/owner/products/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: fd,
      });
      document.getElementById("editProductModal").hidden = true;
      await loadOwnerDashboard();
      showToast("Creation updated");
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    }
  });

  // Orders filter & status update
  document.getElementById("orderStatusFilters").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-order-filter]");
    if (!btn) return;
    state.owner.orderFilter = btn.dataset.orderFilter;
    renderOwnerOrders();
  });

  document.getElementById("ownerOrdersList").addEventListener("change", async (e) => {
    const orderSel = e.target.closest("[data-order-status]");
    if (orderSel) {
      const id = orderSel.dataset.orderStatus;
      try {
        await apiFetch(`/api/owner/orders/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: orderSel.value }),
        });
        await loadOwnerDashboard();
        showToast(`Order ${id} marked ${orderSel.value}`);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const paySel = e.target.closest("[data-payment-status]");
    if (paySel) {
      const id = paySel.dataset.paymentStatus;
      try {
        await apiFetch(`/api/owner/orders/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentStatus: paySel.value }),
        });
        await loadOwnerDashboard();
        showToast(`Payment for ${id}: ${paySel.value}`);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const refSel = e.target.closest("[data-refund-status]");
    if (refSel) {
      const id = refSel.dataset.refundStatus;
      try {
        await apiFetch(`/api/owner/orders/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refundStatus: refSel.value }),
        });
        await loadOwnerDashboard();
        showToast(`Refund for ${id}: ${refSel.value}`);
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  document.getElementById("ownerOrdersList").addEventListener("click", async (e) => {
    const cancelBtn = e.target.closest("[data-owner-cancel-order]");
    if (cancelBtn) {
      const id = cancelBtn.dataset.ownerCancelOrder;
      const reason = prompt(`Cancel order ${id}? Enter a reason (optional):`, "Cancelled by studio");
      if (reason === null) return;
      const order = state.owner.orders.find((o) => o.id === id);
      const needsRefund = Boolean(order?.upiRef || order?.paymentStatus === "Paid & Verified" || order?.paymentStatus === "UTR Submitted");
      try {
        await apiFetch(`/api/owner/orders/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "Cancelled",
            cancellationReason: reason.trim() || "Cancelled by studio",
            refundStatus: needsRefund ? "Refund Requested" : "None",
          }),
        });
        await loadOwnerDashboard();
        showToast(`Order ${id} cancelled`);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const saveBtn = e.target.closest("[data-save-tracking]");
    if (!saveBtn) return;
    const id = saveBtn.dataset.saveTracking;
    const feeInput = document.querySelector(`[data-order-shipping-input="${CSS.escape(id)}"]`);
    const courierInput = document.querySelector(`[data-courier-input="${CSS.escape(id)}"]`);
    const trackingInput = document.querySelector(`[data-tracking-input="${CSS.escape(id)}"]`);
    try {
      await apiFetch(`/api/owner/orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shippingFee: feeInput?.value ?? 0,
          shippingCourier: courierInput.value,
          trackingInfo: trackingInput.value,
        }),
      });
      await loadOwnerDashboard();
      showToast(`Shipping details saved for ${id}`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Cancellations tab actions
  document.getElementById("ownerCancellationsList").addEventListener("change", async (e) => {
    const sel = e.target.closest("[data-cancel-refund-status]");
    if (!sel) return;
    const id = sel.dataset.cancelRefundStatus;
    try {
      await apiFetch(`/api/owner/orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refundStatus: sel.value }),
      });
      await loadOwnerDashboard();
      showToast(`Refund status for ${id}: ${sel.value}`);
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("ownerCancellationsList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-mark-refunded]");
    if (!btn) return;
    const id = btn.dataset.markRefunded;
    try {
      await apiFetch(`/api/owner/orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refundStatus: "Refunded", paymentStatus: "Refunded" }),
      });
      await loadOwnerDashboard();
      showToast(`Order ${id} marked Refunded`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Dedicated Shipping Tab form
  ["shippingTabFee", "shippingTabFreeAbove"].forEach((id) => {
    document.getElementById(id).addEventListener("input", updateShippingPreviewText);
  });

  document.getElementById("ownerShippingForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const feedback = document.getElementById("shippingFeedback");
    clearFeedback(feedback);
    const fd = new FormData(e.currentTarget);
    const payload = Object.fromEntries(fd.entries());
    try {
      await apiFetch("/api/owner/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      await loadOwnerDashboard();
      showFeedback(feedback, "Shipping charges updated live on your storefront!", "success");
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    }
  });

  // Customizations status & notes
  document.getElementById("ownerCustomizationsList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-save-custom]");
    if (!btn) return;
    const id = btn.dataset.saveCustom;
    const sel = document.querySelector(`[data-custom-status="${CSS.escape(id)}"]`);
    const noteInput = document.querySelector(`[data-custom-note="${CSS.escape(id)}"]`);
    try {
      await apiFetch(`/api/owner/customizations/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: sel.value,
          ownerNotes: noteInput.value,
        }),
      });
      await loadOwnerDashboard();
      showToast(`Customization ${id} updated`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Complaints status & notes
  document.getElementById("ownerComplaintsList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-save-complaint]");
    if (!btn) return;
    const id = btn.dataset.saveComplaint;
    const sel = document.querySelector(`[data-complaint-status="${CSS.escape(id)}"]`);
    const noteInput = document.querySelector(`[data-complaint-note="${CSS.escape(id)}"]`);
    try {
      await apiFetch(`/api/owner/complaints/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: sel.value,
          ownerNotes: noteInput.value,
        }),
      });
      await loadOwnerDashboard();
      showToast(`Complaint ${id} updated`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Owner settings save
  document.getElementById("ownerSettingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const feedback = document.getElementById("settingsFeedback");
    clearFeedback(feedback);
    const fd = new FormData(e.currentTarget);
    const payload = Object.fromEntries(fd.entries());
    try {
      await apiFetch("/api/owner/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      await loadOwnerDashboard();
      showFeedback(feedback, "Studio settings saved.", "success");
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    }
  });

  document.getElementById("sendTestEmailBtn").addEventListener("click", async () => {
    const feedback = document.getElementById("settingsFeedback");
    const btn = document.getElementById("sendTestEmailBtn");
    clearFeedback(feedback);
    btn.disabled = true;
    btn.textContent = "Sending Test...";
    try {
      const res = await apiFetch("/api/owner/test-email", { method: "POST" });
      await loadOwnerDashboard();
      showFeedback(feedback, `Test email sent to ${res.log.recipient}!`, "success");
    } catch (err) {
      await loadOwnerDashboard().catch(() => {});
      showFeedback(feedback, err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Send Test Email";
    }
  });

  document.getElementById("ownerQrForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const feedback = document.getElementById("ownerQrFeedback");
    const btn = document.getElementById("uploadQrBtn");
    clearFeedback(feedback);
    const fd = new FormData(form);
    btn.disabled = true;
    btn.textContent = "Uploading...";
    try {
      await apiFetch("/api/owner/qr-image", { method: "POST", body: fd });
      form.reset();
      await loadOwnerDashboard();
      showFeedback(feedback, "Official UPI QR updated on checkout!", "success");
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Upload Official QR";
    }
  });

  document.getElementById("removeQrBtn").addEventListener("click", async () => {
    const feedback = document.getElementById("ownerQrFeedback");
    clearFeedback(feedback);
    try {
      await apiFetch("/api/owner/qr-image", { method: "DELETE" });
      await loadOwnerDashboard();
      showFeedback(feedback, "Switched back to auto-generated static UPI QR.", "success");
    } catch (err) {
      showFeedback(feedback, err.message, "error");
    }
  });

  // Browser back/forward
  window.addEventListener("popstate", () => {
    if (window.location.pathname === "/owner") {
      showOwnerView();
    } else {
      showStorefrontView();
    }
  });
}

async function init() {
  bindEvents();
  try {
    await loadStorefront();
  } catch (err) {
    showToast("Could not load catalog: " + err.message);
  }
  if (window.location.pathname === "/owner" || window.location.hash === "#owner") {
    showOwnerView();
  }
}

init();
