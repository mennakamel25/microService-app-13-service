// NileMart storefront SPA. Talks only to /api (proxied to the api-gateway).
const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const state = { token: localStorage.getItem('nm_token'), user: JSON.parse(localStorage.getItem('nm_user') || 'null'), products: new Map() };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, cur = 'EGP') => `${Number(n).toLocaleString('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
const stars = (n) => '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n));

function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = isError ? 'error' : '';
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401 && state.token) { logout(); throw new Error('Session expired, please sign in again'); }
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = data?.details?.error || data?.detail || data?.error || `Request failed (${res.status})`;
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return data;
}

async function product(id) {
  if (!state.products.has(id)) state.products.set(id, await api(`/products/${id}`));
  return state.products.get(id);
}

function setSession(token, user) {
  state.token = token; state.user = user;
  localStorage.setItem('nm_token', token);
  localStorage.setItem('nm_user', JSON.stringify(user));
  renderNav();
}

function logout() {
  state.token = null; state.user = null;
  localStorage.removeItem('nm_token'); localStorage.removeItem('nm_user');
  renderNav();
  location.hash = '#/';
}

function renderNav() {
  const authed = Boolean(state.token);
  document.querySelectorAll('[data-auth]').forEach((el) => { el.hidden = !authed; });
  document.querySelectorAll('[data-guest]').forEach((el) => { el.hidden = authed; });
  $('#user').textContent = state.user ? state.user.name : '';
  if (authed) refreshCartCount(); else $('#cart-count').textContent = '0';
}

async function refreshCartCount() {
  try { $('#cart-count').textContent = (await api('/cart')).totalItems; } catch { /* ignore */ }
}

function requireLogin() {
  if (!state.token) { location.hash = '#/login'; return false; }
  return true;
}

async function addToCart(productId) {
  if (!requireLogin()) return;
  try {
    const cart = await api('/cart/items', { method: 'POST', body: { productId, quantity: 1 } });
    $('#cart-count').textContent = cart.totalItems;
    toast('Added to cart');
  } catch (e) { toast(e.message, true); }
}
window.addToCart = addToCart;

// ---------------------------------------------------------------- pages ----
async function pageHome(params) {
  const category = params.get('category') || '';
  const q = params.get('q') || '';
  const [cats, list] = await Promise.all([
    api('/categories'),
    api(`/products?size=50&category=${encodeURIComponent(category)}&q=${encodeURIComponent(q)}`),
  ]);
  list.items.forEach((p) => state.products.set(p.id, p));
  view.innerHTML = `
    <div class="chips">
      <a class="chip ${category ? '' : 'active'}" href="#/">All</a>
      ${cats.map((c) => `<a class="chip ${c.name === category ? 'active' : ''}" href="#/?category=${esc(c.name)}">${esc(c.name)} (${c.count})</a>`).join('')}
    </div>
    ${q ? `<p class="muted">Results for “${esc(q)}”</p>` : ''}
    <div class="grid">
      ${list.items.map((p) => `
        <div class="card">
          <a href="#/product/${p.id}" class="emoji">${esc(p.image || '📦')}</a>
          <h3><a href="#/product/${p.id}">${esc(p.name)}</a></h3>
          <div class="muted">${esc(p.category)}</div>
          <div class="row"><span class="price">${money(p.price, p.currency)}</span>
            <button onclick="addToCart(${p.id})">Add</button></div>
        </div>`).join('') || '<p class="muted">No products found.</p>'}
    </div>`;
}

async function pageProduct(id) {
  const p = await product(id);
  view.innerHTML = `
    <div class="detail">
      <div class="emoji">${esc(p.image || '📦')}</div>
      <div>
        <p class="muted"><a href="#/?category=${esc(p.category)}">${esc(p.category)}</a> · SKU ${esc(p.sku)}</p>
        <h1>${esc(p.name)}</h1>
        <p>${esc(p.description)}</p>
        <p class="price">${money(p.price, p.currency)}</p>
        <p id="stock" class="muted">Checking stock…</p>
        <button onclick="addToCart(${p.id})">Add to cart</button>
      </div>
    </div>
    <div class="panel"><h2>You may also like</h2><div id="recos" class="grid"><p class="muted">Loading…</p></div></div>
    <div class="panel"><h2>Reviews</h2><div id="reviews"><p class="muted">Loading…</p></div></div>`;

  api(`/inventory/${encodeURIComponent(p.sku)}`)
    .then((s) => { $('#stock').textContent = s.available > 0 ? `In stock: ${s.available}` : 'Out of stock'; })
    .catch(() => { $('#stock').textContent = 'Stock unavailable'; });

  api(`/recommendations?productId=${p.id}`)
    .then((r) => {
      $('#recos').innerHTML = r.items.map((x) => `
        <div class="card"><a href="#/product/${x.id}" class="emoji">${esc(x.image || '📦')}</a>
          <h3><a href="#/product/${x.id}">${esc(x.name)}</a></h3><span class="price">${money(x.price, x.currency)}</span></div>`).join('')
        || '<p class="muted">No suggestions right now.</p>';
    })
    .catch(() => { $('#recos').innerHTML = '<p class="muted">Suggestions unavailable.</p>'; });

  loadReviews(p.id);
}

async function loadReviews(productId) {
  const box = $('#reviews');
  try {
    const r = await api(`/reviews?productId=${productId}`);
    box.innerHTML = `
      <p>${r.count ? `<span class="stars">${stars(r.average)}</span> ${r.average} / 5 from ${r.count} review(s)` : 'No reviews yet.'}</p>
      <ul class="list">${r.items.map((x) => `
        <li><span class="stars">${stars(x.rating)}</span> <strong>${esc(x.author)}</strong>
          <span class="muted">${new Date(x.createdAt).toLocaleDateString()}</span><br>${esc(x.comment)}</li>`).join('')}</ul>
      ${state.token ? `
        <form id="review-form" class="form">
          <h3>Write a review</h3>
          <select name="rating">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n} ★</option>`).join('')}</select>
          <textarea name="comment" rows="3" placeholder="What did you think?" required></textarea>
          <button>Post review</button>
        </form>` : '<p class="muted"><a href="#/login">Sign in</a> to write a review.</p>'}`;
    const form = $('#review-form');
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(form);
      try {
        await api('/reviews', { method: 'POST', body: { productId, rating: Number(f.get('rating')), comment: f.get('comment') } });
        toast('Thanks for your review!');
        loadReviews(productId);
      } catch (err) { toast(err.message, true); }
    };
  } catch {
    box.innerHTML = '<p class="muted">Reviews unavailable.</p>';
  }
}

async function pageCart() {
  if (!requireLogin()) return;
  const cart = await api('/cart');
  if (!cart.items.length) {
    view.innerHTML = '<h1>Your cart</h1><p class="muted">Your cart is empty. <a href="#/">Keep shopping</a>.</p>';
    return;
  }
  const lines = await Promise.all(cart.items.map(async (i) => ({ ...i, product: await product(i.productId) })));
  const subtotal = lines.reduce((s, l) => s + l.product.price * l.quantity, 0);
  const itemCount = lines.reduce((s, l) => s + l.quantity, 0);

  view.innerHTML = `
    <h1>Your cart</h1>
    <ul class="list panel">${lines.map((l) => `
      <li class="row">
        <span>${esc(l.product.image)} <a href="#/product/${l.productId}">${esc(l.product.name)}</a></span>
        <span>
          <input type="number" min="0" max="10" value="${l.quantity}" data-qty="${l.productId}" style="width:70px">
          × ${money(l.product.price)}
        </span>
      </li>`).join('')}
      <li class="row"><strong>Subtotal</strong><strong>${money(subtotal)}</strong></li>
    </ul>
    <div class="panel">
      <h2>Checkout</h2>
      <form id="checkout" class="form">
        <input name="fullName" placeholder="Full name" value="${esc(state.user?.name)}" required>
        <input name="line1" placeholder="Address" required>
        <div class="form-grid"><input name="city" placeholder="City" value="Cairo" required><input name="phone" placeholder="Phone"></div>
        <select name="shippingMethod">
          <option value="standard">Standard</option>
          <option value="express">Express</option>
        </select>
        <p id="quote" class="muted"></p>
        <input name="cardNumber" placeholder="Card number" value="4242424242424242" required>
        <div class="form-grid"><input name="exp" placeholder="MM/YY" value="12/30"><input name="cvc" placeholder="CVC" value="123"></div>
        <button id="pay">Place order</button>
        <p class="muted">Test cards: 4242424242424242 (approved), 4000000000000002 (declined)</p>
      </form>
    </div>`;

  view.querySelectorAll('[data-qty]').forEach((input) => {
    input.onchange = async () => {
      try {
        await api(`/cart/items/${input.dataset.qty}`, { method: 'PUT', body: { quantity: Number(input.value) } });
        refreshCartCount(); pageCart();
      } catch (e) { toast(e.message, true); }
    };
  });

  const form = $('#checkout');
  const updateQuote = async () => {
    try {
      const q = await api(`/shipping/quote?method=${form.shippingMethod.value}&items=${itemCount}&subtotal=${subtotal}`);
      $('#quote').textContent = `Shipping: ${q.cost ? money(q.cost, q.currency) : 'FREE'} · arrives in ~${q.etaDays} days · +14% VAT`;
    } catch { $('#quote').textContent = 'Shipping quote unavailable'; }
  };
  form.shippingMethod.onchange = updateQuote;
  updateQuote();

  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const [mm, yy] = String(f.get('exp')).split('/');
    $('#pay').disabled = true;
    try {
      const order = await api('/orders', {
        method: 'POST',
        body: {
          shippingMethod: f.get('shippingMethod'),
          shippingAddress: { fullName: f.get('fullName'), line1: f.get('line1'), city: f.get('city'), country: 'EG', phone: f.get('phone') },
          payment: { cardNumber: String(f.get('cardNumber')).replace(/\s/g, ''), expMonth: Number(mm) || 12, expYear: 2000 + (Number(yy) || 30), cvc: String(f.get('cvc')) },
        },
      });
      toast(`Order placed! Total ${money(order.total)}`);
      refreshCartCount();
      location.hash = '#/orders';
    } catch (err) {
      toast(err.message, true);
      $('#pay').disabled = false;
    }
  };
}

async function pageOrders() {
  if (!requireLogin()) return;
  const { items } = await api('/orders');
  view.innerHTML = `<h1>Your orders</h1>
    ${items.length ? `<ul class="list panel">${items.map((o) => `
      <li>
        <div class="row"><strong>#${esc(o.id.slice(0, 8))}</strong><span class="status ${esc(o.status)}">${esc(o.status)}</span></div>
        <div class="muted">${new Date(o.createdAt).toLocaleString()} · ${o.items.length} item(s) · ${esc(o.shippingMethod)}</div>
        <div>${o.items.map((i) => `${esc(i.name)} ×${i.quantity}`).join(', ')}</div>
        <div class="row"><span class="price">${money(o.total, o.currency)}</span>
          <span>
            ${o.trackingNumber ? `<button class="secondary" onclick="track('${esc(o.id)}')">Track ${esc(o.trackingNumber)}</button>` : ''}
            ${o.status === 'PAID' ? `<button class="secondary" onclick="cancelOrder('${esc(o.id)}')">Cancel</button>` : ''}
          </span></div>
        <div id="track-${esc(o.id)}" class="muted"></div>
      </li>`).join('')}</ul>` : '<p class="muted">No orders yet.</p>'}`;
}

window.cancelOrder = async (id) => {
  if (!confirm('Cancel this order and refund the payment?')) return;
  try { await api(`/orders/${id}/cancel`, { method: 'POST' }); toast('Order cancelled'); pageOrders(); } catch (e) { toast(e.message, true); }
};

window.track = async (id) => {
  try {
    const s = await api(`/shipping/shipments/${id}`);
    $(`#track-${id}`).textContent = `${s.carrier} ${s.trackingNumber}: ${s.status.replace('_', ' ')}`;
  } catch (e) { toast(e.message, true); }
};

async function pageNotifications() {
  if (!requireLogin()) return;
  const { items } = await api('/notifications');
  view.innerHTML = `<h1>Inbox</h1>
    ${items.length ? `<ul class="list panel">${items.map((n) => `
      <li><strong>${esc(n.subject)}</strong> <span class="muted">${new Date(n.createdAt).toLocaleString()}</span><br>${esc(n.body)}</li>`).join('')}</ul>`
    : '<p class="muted">No notifications yet. Place an order to get one.</p>'}`;
}

function pageAuth(mode) {
  const isLogin = mode === 'login';
  view.innerHTML = `
    <div class="panel" style="max-width:440px;margin:0 auto">
      <h1>${isLogin ? 'Sign in' : 'Create account'}</h1>
      <form id="auth" class="form">
        ${isLogin ? '' : '<input name="name" placeholder="Your name" required>'}
        <input name="email" type="email" placeholder="Email" required>
        <input name="password" type="password" placeholder="Password (min 8 chars)" minlength="8" required>
        <button>${isLogin ? 'Sign in' : 'Create account'}</button>
      </form>
      <p class="muted">${isLogin ? 'New here? <a href="#/register">Create an account</a>' : 'Have an account? <a href="#/login">Sign in</a>'}</p>
    </div>`;
  $('#auth').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      const res = await api(`/auth/${isLogin ? 'login' : 'register'}`, { method: 'POST', body });
      setSession(res.token, res.user);
      toast(`Welcome, ${res.user.name}!`);
      location.hash = '#/';
    } catch (err) { toast(err.message, true); }
  };
}

// --------------------------------------------------------------- router ----
async function route() {
  const [path, query] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(query);
  try {
    if (path === '/' || path === '') await pageHome(params);
    else if (path.startsWith('/product/')) await pageProduct(Number(path.split('/')[2]));
    else if (path === '/cart') await pageCart();
    else if (path === '/orders') await pageOrders();
    else if (path === '/notifications') await pageNotifications();
    else if (path === '/login') pageAuth('login');
    else if (path === '/register') pageAuth('register');
    else view.innerHTML = '<h1>Not found</h1>';
  } catch (e) {
    view.innerHTML = `<div class="panel"><h2>Something went wrong</h2><p class="muted">${esc(e.message)}</p></div>`;
  }
  window.scrollTo(0, 0);
}

$('#logout').onclick = logout;
$('#search').onsubmit = (e) => {
  e.preventDefault();
  location.hash = `#/?q=${encodeURIComponent(new FormData(e.target).get('q'))}`;
};
window.addEventListener('hashchange', route);

fetch('/config.json').then((r) => r.json()).then((c) => {
  if (c.environment && c.environment !== 'production') {
    const b = $('#env-banner'); b.textContent = `${c.environment.toUpperCase()} environment`; b.hidden = false;
  }
}).catch(() => {});

renderNav();
route();
