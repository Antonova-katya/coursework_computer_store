import { Dispatch, FormEvent, SetStateAction, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';

const ORDERS_PAGE_SIZE = 20;

type Role = 'customer' | 'admin';
type Session = { token: string; role: Role };
type Category = { id: number; name: string };
type Product = {id: number; title: string; description: string; priceCents: number;
  stock: number; categoryId: number; active?: boolean; category?: Category;
  imageUrl?: string | null;};

function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

type CartLine = { productId: number; title: string; qty: number; seenPriceCents: number };
type OrderRow = {
    id: number; status: string; totalCents: number; discountCents: number; createdAt: string;
    items: { productTitle: string; qty: number; unitPriceCents: number }[]; };
type Page = 'catalog' | 'product' | 'cart' | 'orders' | 'admin' | 'login';

const money = (cents: number) => (cents / 100).toFixed(2) + ' грн';

export default function App() {
  const [session, setSession] = useState<Session | null>(() =>
    JSON.parse(localStorage.getItem('session') ?? 'null'));
  const [cart, setCart] = useState<CartLine[]>(() =>
    JSON.parse(localStorage.getItem('cart') ?? '[]'));
  const [page, setPage] = useState<Page>('catalog');
  const [productId, setProductId] = useState<number | null>(null);

  function openProduct(id: number) {
    setProductId(id);
    setPage('product');
  }

  useEffect(() => { localStorage.setItem('session', JSON.stringify(session)); }, [session]);
  useEffect(() => { localStorage.setItem('cart', JSON.stringify(cart)); }, [cart]);

  // Ціна в кошику — лише підказка. Остаточну ціну сервер перевірить при оформленні.
  function addToCart(p: Product, qty = 1) {
    setCart((prev) => {
      const line = prev.find((l) => l.productId === p.id);
      if (!line) {
        return [...prev, { productId: p.id, title: p.title, qty: Math.min(qty, 99), seenPriceCents: p.priceCents }];
      }
      return prev.map((l) =>
        (l.productId === p.id ? { ...l, qty: Math.min(l.qty + qty, 99) } : l));
    });
  }

  const count = cart.reduce((s, l) => s + l.qty, 0);

  return (
    <>
      <header className="header">
        <div className="header-inner">
          <a className="logo" href="#" onClick={(e) => { e.preventDefault(); setPage('catalog'); }}>
            Комп'ютерний магазин
          </a>
          <nav className="nav" aria-label="Основна навігація">
            <button className="btn" onClick={() => setPage('catalog')}>Каталог</button>
            <button className="btn btn-primary" onClick={() => setPage('cart')}>Кошик ({count}) </button>
            {session && <button className="btn" onClick={() => setPage('orders')}>Мої замовлення</button>}
            {session?.role === 'admin' && <button className="btn" onClick={() => setPage('admin')}>Адмін</button>}
            {session ? (
              <button className="btn" onClick={() => { setSession(null); setPage('catalog'); }}>Вийти</button>
            ) : (
              <button className="btn" onClick={() => setPage('login')}>Вхід</button>
            )}
          </nav>
        </div>
      </header>

      <main className="container">
        {page === 'catalog' && <Catalog onAdd={addToCart} onOpen={openProduct} />}
        {page === 'product' && productId !== null && (
          <ProductPage id={productId} onAdd={addToCart} onBack={() => setPage('catalog')} />
        )}
        {page === 'cart' && (
          <Cart
            cart={cart}
            setCart={setCart}
            token={session?.token ?? null}
            onNeedLogin={() => setPage('login')}
          />
        )}
        {page === 'orders' && session && <Orders token={session.token} />}
        {page === 'admin' && session?.role === 'admin' && <Admin token={session.token} />}
        {page === 'login' && <Login onDone={(s) => { setSession(s); setPage('catalog'); }} />}
      </main>
    </>
  );
}

function Catalog({ onAdd, onOpen }: { onAdd: (p: Product) => void; onOpen: (id: number) => void }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [sort, setSort] = useState('title');
  const [inStock, setInStock] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Product[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Category[]>('/categories').then(setCats).catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: '9', sort, inStock: String(inStock) });
    if (q) params.set('q', q);
    if (category) params.set('category', category);
    if (min) params.set('minPrice', min);
    if (max) params.set('maxPrice', max);
    api<{ items: Product[]; total: number; pageSize: number }>(`/products?${params}`)
      .then((d) => { setData(d); setError(''); })
      .catch((e) => setError(e.message));
  }, [q, category, min, max, sort, inStock, page]);

  return (
    <div className="catalog">
      <aside className="card panel filters" aria-label="Фільтри">
        <h3>Пошук</h3>
        <div className="field">
          <input className="input" placeholder="Назва або опис" aria-label="Пошук товарів" value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        <h3>Категорія</h3>
        <div className="field">
          <select className="select" aria-label="Категорія" value={category}
          onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
            <option value="">Усі категорії</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <h3>Ціна, грн</h3>
        <div className="field" style={{ flexDirection: 'row', gap: 8 }}>
          <input className="input" style={{ width: '100%' }} placeholder="Від" aria-label="Ціна від" value={min}
          onChange={(e) => { setMin(e.target.value); setPage(1); }} />
          <input className="input" style={{ width: '100%' }} placeholder="До" aria-label="Ціна до" value={max}
          onChange={(e) => { setMax(e.target.value); setPage(1); }} />
        </div>
        <h3>Наявність</h3>
        <label className="muted" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={inStock}
            onChange={(e) => { setInStock(e.target.checked); setPage(1); }} />
          Лише в наявності
        </label>
      </aside>

      <section>
        <div className="top">
          <h1>Каталог</h1>
          <div className="field" style={{ margin: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <label htmlFor="sort" className="muted">Сортування</label>
            <select id="sort" className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="title">За назвою</option>
              <option value="price_asc">Ціна: зростання</option>
              <option value="price_desc">Ціна: спадання</option>
            </select>
          </div>
        </div>

        {error && <p className="error">Помилка: {error}</p>}
        {!data && !error && <p className="muted">Завантаження…</p>}
        {data && data.items.length === 0 && <p className="notice">Нічого не знайдено</p>}

        <div className="grid">
          {data?.items.map((p) => (
            <article key={p.id} className="card product">
              <div className="thumb" role="button" tabIndex={0}
                style={{ cursor: 'pointer' }}
                onClick={() => onOpen(p.id)}
                onKeyDown={(e) => { if (e.key === 'Enter') onOpen(p.id); }}>
                {p.imageUrl ? <img src={p.imageUrl} alt={p.title} /> : 'Немає фото'}
              </div>
              <div className="product-body">
                <span className="cat">{p.category?.name}</span>
                <h2 className="product-title">
                  <a href="#" onClick={(e) => { e.preventDefault(); onOpen(p.id); }}>{p.title}</a>
                </h2>
                <span className={p.stock > 0 ? 'stock' : 'stock out'}>
                  {p.stock > 0 ? `У наявності: ${p.stock}` : 'Немає в наявності'}
                </span>
                <span className="price">{money(p.priceCents)}</span>
                <button className="btn btn-primary btn-block" style={{ height: 40, fontSize: 14 }}
                  disabled={p.stock === 0} onClick={() => onAdd(p)}>
                  В кошик
                </button>
              </div>
            </article>
          ))}
        </div>

        {data && (
          <div className="pager">
            <button className="btn" disabled={page === 1} onClick={() => setPage(page - 1)}>Назад</button>
            <span className="muted">
              Сторінка {page} з {Math.max(1, Math.ceil(data.total / data.pageSize))}
            </span>
            <button className="btn" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Далі</button>
          </div>
        )}
      </section>
    </div>
  );
}

// Ключ прив'язаний до складу кошика: інший склад означає інше замовлення.
function cartSignature(cart: CartLine[]): string {
  return JSON.stringify(cart.map((l) => [l.productId, l.qty, l.seenPriceCents]));
}

// Повертає збережений ключ, якщо склад кошика не змінився, інакше створює новий.
function keyFor(cart: CartLine[]): string {
  const sig = cartSignature(cart);
  const saved = JSON.parse(localStorage.getItem('checkoutKey') ?? 'null') as
    { key: string; sig: string } | null;
  if (saved && saved.sig === sig) return saved.key;
  const fresh = { key: newKey(), sig };
  localStorage.setItem('checkoutKey', JSON.stringify(fresh));
  return fresh.key;
}

function Cart({
  cart,
  setCart,
  token,
  onNeedLogin,
}: {
  cart: CartLine[];
  setCart: Dispatch<SetStateAction<CartLine[]>>;
  token: string | null;
  onNeedLogin: () => void;
}) {
  const [promo, setPromo] = useState('');
  const [msg, setMsg] = useState('');

  // Повторне натискання «Оформити» не створює друге замовлення
  const sig = cartSignature(cart);
  const [key, setKey] = useState(() => keyFor(cart));
  // Якщо склад кошика змінився (кількість, ціна, позиції), ключ оновлюється.
  useEffect(() => {
    setKey(keyFor(cart));
  }, [sig]);

  // Блокування кнопки на час запиту; сервер однаково захищає від дубля через ключ ідемпотентності.
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const estimate = cart.reduce((s, l) => s + l.seenPriceCents * l.qty, 0);

  function setQty(productId: number, qty: number) {
    setCart((prev) =>
      prev
        .map((l) => (l.productId === productId ? { ...l, qty } : l))
        .filter((l) => l.qty > 0),
    );
  }

  async function checkout() {
    if (!token) return onNeedLogin();
    if (inFlight.current) return;

    inFlight.current = true;
    setMsg('');
    setBusy(true);

    try {
      const order = await api<{ id: number; totalCents: number }>('/orders/checkout', {
        method: 'POST',
        token,
        headers: { 'Idempotency-Key': key },
        body: {
          items: cart.map((l) => ({
            productId: l.productId,
            qty: l.qty,
            seenPriceCents: l.seenPriceCents,
          })),
          promoCode: promo || undefined,
        },
      });

      localStorage.removeItem('checkoutKey');
      setCart([]);
      setMsg(`Замовлення №${order.id} створено. Сума: ${money(order.totalCents)}`);
    } catch (e) {
      const err = e as ApiError;
      const body = err.body ?? {};

      if (body.code === 'PRICE_CHANGED') {
        // Сервер повертає всі зміни разом: оновлюємо кожен змінений рядок кошика
        const changes = (body.changes ?? []) as { productId: number; currentPriceCents: number }[];
        setCart((prev) => prev.map((l) => {
            const c = changes.find((x) => x.productId === l.productId);
            return c ? { ...l, seenPriceCents: c.currentPriceCents } : l;
        }));
        setMsg(
          `Ціни змінилися для товарів у кошику (${changes.length}). ` +
            'Перевірте нові ціни і натисніть «Оформити» ще раз.',
        );
      } else if (body.code === 'INSUFFICIENT_STOCK') {
        setMsg(`Недостатньо товару на складі (доступно: ${body.available ?? 0}). Змініть кількість.`);
      } else if (body.code === 'PRODUCT_UNAVAILABLE') {
        setMsg('Один із товарів більше недоступний. Видаліть його з кошика.');
      } else if (body.code === 'PROMO_INVALID') {
        setMsg('Промокод недійсний.');
      } else {
        setMsg(`Помилка: ${err.message}`);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (cart.length === 0 && !msg) {
    return <p className="notice">Кошик порожній</p>;
  }

  return (
    <>
      <h1>Кошик</h1>

      {msg && <p className={msg.startsWith('Замовлення') ? 'notice' : 'error'}>{msg}</p>}

      <div className="cart-layout">
        <section className="card">
          {cart.map((l) => (
            <div key={l.productId} className="cart-line">
              <div>
                <div className="cart-name">{l.title}</div>
                <div className="cart-meta">{money(l.seenPriceCents)} за одиницю</div>
              </div>

              <div className="cart-actions">
                <input
                  className="input qty"
                  type="number"
                  min={1}
                  max={99}
                  aria-label={`Кількість: ${l.title}`}
                  value={l.qty}
                  onChange={(e) => setQty(l.productId, Number(e.target.value))}
                />
                <div style={{ fontWeight: 700, minWidth: 110, textAlign: 'right' }}>
                  {money(l.seenPriceCents * l.qty)}
                </div>
                <button className="btn btn-link" onClick={() => setQty(l.productId, 0)}>
                  Видалити
                </button>
              </div>
            </div>
          ))}
        </section>

        <aside className="card summary">
          <div className="summary-row">
            <span>Орієнтовна сума</span>
            <span>{money(estimate)}</span>
          </div>
          <div className="summary-total">
            <span>Разом</span>
            <span>{money(estimate)}</span>
          </div>

          <div className="promo">
            <input
              className="input"
              placeholder="Промокод"
              value={promo}
              onChange={(e) => setPromo(e.target.value)}
            />
          </div>

          <button
            className="btn btn-primary btn-block"
            onClick={checkout}
            disabled={cart.length === 0 || busy}
          >
            Оформити
          </button>
          <p className="hint">Остаточну суму розрахує сервер.</p>
        </aside>
      </div>
    </>
  );
}

function Orders({ token }: { token: string }) {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [msg, setMsg] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const PAGE_SIZE = 10;

  function load() {
    api<{ items: OrderRow[]; total: number }>(`/orders?page=${page}&pageSize=${PAGE_SIZE}`, { token })
      .then((r) => { setOrders(r.items); setTotal(r.total); })
      .catch((e) => setMsg(e.message));
  }
  useEffect(() => { load(); }, [page]);

  async function cancel(id: number) {
    try {
      await api(`/orders/${id}/cancel`, { method: 'POST', token });
      load();
    } catch (e) {
      setMsg(`Не вдалося скасувати: ${(e as ApiError).message}`);
    }
  }

  return (
    <>
      <h1>Мої замовлення</h1>
      {msg && <p className="error">{msg}</p>}
      {orders.length === 0 && <p className="notice">Замовлень ще немає</p>}
      {orders.map((o) => (
        <article key={o.id} className="card order">
          <div className="order-head">
            <div>
              <div className="order-num">Замовлення №{o.id}</div>
              <div className="order-date">{new Date(o.createdAt).toLocaleString()}</div>
            </div>
            <span className={`badge ${o.status === 'shipped' ? 'shipped' : o.status === 'cancelled' ? 'cancelled' : ''}`}>
              {o.status}
            </span>
          </div>
          <ul className="order-list">
            {o.items.map((i, n) => (
              <li key={n}>
                <span>{i.productTitle} × {i.qty}</span>
                <span>{money(i.unitPriceCents * i.qty)}</span>
              </li>
            ))}
          </ul>
          <div className="order-total">
            <span>Разом{o.discountCents > 0 && ` (знижка ${money(o.discountCents)})`}</span>
            <span>{money(o.totalCents)}</span>
          </div>
          {o.status === 'new' && (
            <div style={{ marginTop: 12 }}>
              <button className="btn btn-danger" onClick={() => cancel(o.id)}>Скасувати замовлення</button>
            </div>
          )}
        </article>
      ))}
      {total > PAGE_SIZE && (
        <div className="pager">
          <button className="btn" disabled={page === 1} onClick={() => setPage(page - 1)}>Назад</button>
          <span className="muted">
            Сторінка {page} з {Math.max(1, Math.ceil(total / PAGE_SIZE))}
          </span>
          <button className="btn" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>Далі</button>
        </div>
      )}
    </>
  );
}

function Admin({ token }: { token: string }) {
  const [tab, setTab] = useState<'products' | 'orders'>('products');
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [ordersPage, setOrdersPage] = useState(1);
  const [ordersTotal, setOrdersTotal] = useState(0);
  const [msg, setMsg] = useState('');
  const [draft, setDraft] = useState({ title: '', priceUah: 0, stock: 0, categoryId: 1 });
  const [cats, setCats] = useState<Category[]>([]);

  function loadBase() {
    api<Product[]>('/admin/products', { token }).then(setProducts).catch((e) => setMsg(e.message));
    api<Category[]>('/categories')
      .then((list) => {
        setCats(list);
        if (list.length) setDraft((d) => ({ ...d, categoryId: list[0].id }));
      })
      .catch((e) => setMsg(e.message));
  }

  function loadOrders() {
    api<{ items: OrderRow[]; total: number }>(
      `/admin/orders?page=${ordersPage}&pageSize=${ORDERS_PAGE_SIZE}`, { token },
    )
      .then((r) => { setOrders(r.items); setOrdersTotal(r.total); })
      .catch((e) => setMsg(e.message));
  }

  // run() викликає loadAll() після кожної дії адміна
  function loadAll() { loadBase(); loadOrders(); }

  useEffect(() => { loadBase(); }, []);
  useEffect(() => { loadOrders(); }, [ordersPage]);

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      setMsg('Готово');
      loadAll();
    } catch (e) {
      setMsg(`Помилка: ${(e as ApiError).message}`);
    }
  }

  function create(e: FormEvent) {
    e.preventDefault();
    if (!draft.title.trim() || !(draft.priceUah > 0)) {
      setMsg('Вкажіть назву і ціну більше 0');
      return;
    }
    run(() =>
      api('/admin/products', {
        method: 'POST',
        token,
        body: {
          title: draft.title,
          priceCents: Math.round(draft.priceUah * 100),
          stock: draft.stock,
          categoryId: draft.categoryId,
        },
      }));
  }

  return (
    <>
      <h1>Адміністрування</h1>
      <div className="tabs" role="tablist">
        <button className={`tab ${tab === 'products' ? 'on' : ''}`} onClick={() => setTab('products')}>Товари</button>
        <button className={`tab ${tab === 'orders' ? 'on' : ''}`} onClick={() => setTab('orders')}>Замовлення</button>
      </div>
      {msg && <p className={msg === 'Готово' ? 'notice' : 'error'}>{msg}</p>}

      {tab === 'products' && (
        <section className="card">
          <form className="admin-add" onSubmit={create}>
            <input className="input" style={{ flex: 1, minWidth: 200 }} placeholder="Назва"
              value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            <input className="input" style={{ width: 120 }} type="number" placeholder="Ціна, грн"
              value={draft.priceUah} onChange={(e) => setDraft({ ...draft, priceUah: Number(e.target.value) })} />
            <input className="input" style={{ width: 100 }} type="number" placeholder="Залишок"
              value={draft.stock} onChange={(e) => setDraft({ ...draft, stock: Number(e.target.value) })} />
            <select className="select" style={{ width: 160 }} aria-label="Категорія"
              value={draft.categoryId}
              onChange={(e) => setDraft({ ...draft, categoryId: Number(e.target.value) })}>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="btn btn-primary" type="submit">Додати</button>
          </form>
          <table className="table">
            <thead>
              <tr><th>Товар</th><th>Категорія</th><th>Ціна, грн</th><th>Залишок</th><th>Статус</th><th></th></tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <ProductRow
                  key={p.id}
                  p={p}
                  categories={cats}
                  token={token}
                  onSave={(patch) =>
                    run(() => api(`/admin/products/${p.id}`, { method: 'PATCH', token, body: patch }))}
                  onStockChanged={(id, stock) =>
                    setProducts((prev) => prev.map((x) => (x.id === id ? { ...x, stock } : x)))}
                />
              ))}
            </tbody>
          </table>
          {ordersTotal > ORDERS_PAGE_SIZE && (
            <div className="pager">
              <button className="btn" disabled={ordersPage === 1}
                onClick={() => setOrdersPage(ordersPage - 1)}>Назад</button>
              <span className="muted">
                Сторінка {ordersPage} з {Math.max(1, Math.ceil(ordersTotal / ORDERS_PAGE_SIZE))}
              </span>
              <button className="btn" disabled={ordersPage * ORDERS_PAGE_SIZE >= ordersTotal}
                onClick={() => setOrdersPage(ordersPage + 1)}>Далі</button>
            </div>
          )}
        </section>
      )}

      {tab === 'orders' && (
        <section className="card">
          <table className="table">
            <thead>
              <tr><th>№</th><th>Статус</th><th>Сума</th><th>Дії</th></tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td>{o.id}</td>
                  <td>{o.status}</td>
                  <td>{money(o.totalCents)}</td>
                  <td>
                    <div className="row-actions">
                      {o.status === 'new' && (
                        <button className="btn" onClick={() => run(() => api(`/admin/orders/${o.id}/status`,
                          { method: 'PATCH', token, body: { status: 'paid' } }))}>Оплачено</button>
                      )}
                      {o.status === 'paid' && (
                        <button className="btn" onClick={() => run(() => api(`/admin/orders/${o.id}/status`,
                          { method: 'PATCH', token, body: { status: 'shipped' } }))}>Відправлено</button>
                      )}
                      {(o.status === 'new' || o.status === 'paid') && (
                        <button className="btn btn-danger" onClick={() => run(() => api(`/orders/${o.id}/cancel`,
                          { method: 'POST', token }))}>Скасувати</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

function ProductRow({ p, categories, token, onSave, onStockChanged }: {
  p: Product;
  categories: Category[];
  token: string;
  onSave: (patch: Partial<Product>) => void;
  onStockChanged: (id: number, stock: number) => void;
}) {
  const [title, setTitle] = useState(p.title);
  const [categoryId, setCategoryId] = useState(p.categoryId);
  const [price, setPrice] = useState(p.priceCents / 100);
  const [description, setDescription] = useState(p.description ?? '');
  const [delta, setDelta] = useState(0);
  const [busy, setBusy] = useState(false);
  const [stockError, setStockError] = useState<string | null>(null);

  const nextStock = p.stock + delta;

  async function adjustStock() {
    setBusy(true);
    setStockError(null);
    try {
      const r = await api<{ id: number; stock: number }>(`/admin/products/${p.id}/stock`, {
        method: 'POST',
        token,
        body: { delta },
      });
      onStockChanged(p.id, r.stock);
      setDelta(0);
    } catch (e) {
      setStockError(
        e instanceof ApiError && e.status === 409
          ? 'Залишок не може бути від’ємним'
          : 'Не вдалося змінити залишок',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr>
        <td>
          <input className="input input-sm" value={title}
            aria-label={`Назва товару ${p.id}`}
            onChange={(e) => setTitle(e.target.value)} />
        </td>
        <td>
          <select className="select input-sm" value={categoryId}
            aria-label={`Категорія товару ${p.id}`}
            onChange={(e) => setCategoryId(Number(e.target.value))}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </td>
        <td>
          <input className="input input-sm" type="number" value={price}
            aria-label={`Ціна товару ${p.id}`}
            onChange={(e) => setPrice(Number(e.target.value))} />
        </td>
        <td>
          <div>Зараз: <strong>{p.stock}</strong> шт.</div>
          <div className="row-actions">
            <input className="input input-sm" type="number" step={1} value={delta}
              aria-label={`Зміна залишку товару ${p.id}`}
              onChange={(e) => setDelta(parseInt(e.target.value, 10) || 0)} />
            <button className="btn"
              disabled={busy || delta === 0 || nextStock < 0}
              onClick={adjustStock}>
              Змінити залишок
            </button>
          </div>
          {nextStock < 0 && <div className="muted">Після зміни було б {nextStock}</div>}
          {stockError && <div role="alert" className="error">{stockError}</div>}
        </td>
        <td>{p.active === false ? <span className="off">Неактивний</span> : 'Активний'}</td>
        <td>
          <div className="row-actions">
            <button className="btn"
              disabled={!title.trim() || !(price > 0)}
              onClick={() => onSave({
                title: title.trim(),
                categoryId,
                priceCents: Math.round(price * 100),
                description,
              })}>
              Зберегти
            </button>
            <button className="btn" onClick={() => onSave({ active: p.active === false })}>
              {p.active === false ? 'Активувати' : 'Вимкнути'}
            </button>
          </div>
        </td>
      </tr>
      <tr className="desc-row">
        <td colSpan={6}>
          <label className="muted" htmlFor={`desc-${p.id}`}>Опис товару</label>
          <textarea id={`desc-${p.id}`} className="input textarea" rows={3}
            value={description} onChange={(e) => setDescription(e.target.value)} />
        </td>
      </tr>
    </>
  );
}

function ProductPage({
  id, onAdd, onBack,
}: {
  id: number;
  onAdd: (p: Product, qty: number) => void;
  onBack: () => void;
}) {
  const [p, setP] = useState<Product | null>(null);
  const [error, setError] = useState('');
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    setP(null);
    setError('');
    setQty(1);
    setAdded(false);
    api<Product>(`/products/${id}`).then(setP).catch((e) => setError(e.message));
  }, [id]);

  if (error) return <p className="error">Товар не знайдено: {error}</p>;
  if (!p) return <p className="muted">Завантаження…</p>;

  // Не даємо вибрати більше, ніж є на складі. Остаточну перевірку зробить сервер.
  const maxQty = Math.max(1, Math.min(p.stock, 99));

  function changeQty(value: number) {
    if (Number.isNaN(value)) return;
    setQty(Math.min(Math.max(1, value), maxQty));
    setAdded(false);
  }

  return (
    <>
      <button className="btn" onClick={onBack}>← До каталогу</button>
      <div className="card product-page">
        <div className="thumb product-photo">
          {p.imageUrl ? <img src={p.imageUrl} alt={p.title} /> : 'Немає фото'}
        </div>

        <div className="product-info">
          <span className="cat">{p.category?.name}</span>
          <h1>{p.title}</h1>
          <div className="price product-price">{money(p.priceCents)}</div>
          <p className={p.stock > 0 ? 'stock' : 'stock out'}>
            {p.stock > 0 ? `У наявності: ${p.stock}` : 'Немає в наявності'}
          </p>

          <div className="qty-row">
            <label htmlFor="qty">Кількість</label>
            <div className="qty-control">
              <button className="btn" type="button" disabled={p.stock === 0 || qty <= 1}
                onClick={() => changeQty(qty - 1)} aria-label="Зменшити">−</button>
              <input id="qty" className="input qty-input" type="number" min={1} max={maxQty}
                value={qty} disabled={p.stock === 0}
                onChange={(e) => changeQty(Number(e.target.value))} />
              <button className="btn" type="button" disabled={p.stock === 0 || qty >= maxQty}
                onClick={() => changeQty(qty + 1)} aria-label="Збільшити">+</button>
            </div>
          </div>

          <button className="btn btn-primary btn-block" disabled={p.stock === 0}
            onClick={() => { onAdd(p, qty); setAdded(true); }}>
            В кошик
          </button>
          {added && <p className="notice" style={{ marginTop: 12 }}>Додано в кошик: {qty} шт.</p>}
        </div>

        <section className="product-desc">
          <h2>Опис</h2>
          <p>{p.description || 'Опис товару поки не додано.'}</p>
        </section>
      </div>
    </>
  );
}

function Login({ onDone }: { onDone: (s: Session) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr('');
    try {
      const res = await api<{ accessToken: string; role: Role }>(`/auth/${mode}`, {
        method: 'POST',
        body: { email, password },
      });
      onDone({ token: res.accessToken, role: res.role });
    } catch (ex) {
      setErr((ex as ApiError).message);
    }
  }

  return (
    <section className="card auth">
      <h1>{mode === 'login' ? 'Вхід до магазину' : 'Реєстрація'}</h1>
      <p className="muted">Увійдіть, щоб оформити замовлення і бачити історію покупок.</p>
      <div className="auth-tabs">
        <button type="button" className={`btn ${mode === 'login' ? 'on' : ''}`} onClick={() => setMode('login')}>Вхід</button>
        <button type="button" className={`btn ${mode === 'register' ? 'on' : ''}`} onClick={() => setMode('register')}>Реєстрація</button>
      </div>
      {err && <p className="error">{err}</p>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="em">Email</label>
          <input id="em" className="input" type="email" autoComplete="email" value={email}
            onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pw">Пароль</label>
          <input id="pw" className="input" type="password" value={password}
            minLength={mode === 'register' ? 15 : undefined} maxLength={64}
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'register' ? 'Від 15 до 64 символів' : 'Ваш пароль'} />
        </div>
        <button className="btn btn-primary btn-block" type="submit">
          {mode === 'login' ? 'Увійти' : 'Зареєструватися'}
        </button>
      </form>
      <p className="hint">Демо-акаунт покупця: customer@shop.test / customer-demo-passphrase-2026</p>
      <p className="hint">Демо-акаунт адміністратора: admin@shop.test / admin-demo-passphrase-2026</p>
    </section>
  );
}