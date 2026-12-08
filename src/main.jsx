import useMonthlyClose from './useMonthlyClose.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { transact } from './db.js';
import {
  archivePerson,
  addAccountCredit,
  deletePerson,
  cents,
  editPerson,
  money,
  MAX_AMOUNT,
  pay,
  saveProduct,
  saleVoidProblem,
  voidSale,
  sell,
  sellPaid,
  sellOnAccount,
  uid,
  restock,
} from './domain.js';
import { costKind, pricing } from './pricing.js';
import { historyOf, inPeriod, low, matches } from './analytics.js';
import { readDraft, readLocal, writeLocal } from './local.js';
import ProductFields from './ProductFields';
import RestockFields from './RestockFields.jsx';
import ShoppingList from './ShoppingList.jsx';
import { receivePurchase, recordReinvestment, correctReinvestment } from './inventory.js';
import PersonButton from './PersonButton';
import AccountPicker from './AccountPicker.jsx';
import Modal from './Modal';
import { AccountCreditForm, CashPayment, DirectCharge, PaymentForm } from './Payments';
import HistoryList, { date } from './HistoryList';
import VoidSaleForm from './VoidSaleForm.jsx';
import Dashboard from './Dashboard';
import Finance, { WithdrawalForm, BusinessMovementForm } from './Finance.jsx';
import ReinvestmentForm from './ReinvestmentForm.jsx';
import { recordWithdrawal, recordBusinessMovement, recordConsumption } from './finance.js';
import Cashbox, { CashCountForm, CashAdjustmentForm } from './Cashbox.jsx';
import { recordCashCount, recordCashAdjustment } from './cashbox.js';
import ConsumptionForm from './ConsumptionForm';
import Backup from './Backup';
import ErrorBoundary from './ErrorBoundary';
import './style.css';

const tabs = [
  ['venta', '＋', 'Nueva venta'],
  ['deudores', '♧', 'Deudores'],
  ['inventario', '▦', 'Inventario'],
  ['dashboard', '▥', 'Resumen'],
  ['ganancias', '↗', 'Ganancias'],
  ['caja', '▣', 'Caja'],
  ['respaldo', '↧', 'Respaldo'],
];
const titleFor = (m) =>
  ({
    person: 'Nueva persona',
    editPerson: 'Editar persona',
    personOptions: m.person?.name,
    deletePerson: 'Eliminar cuenta',
    deleteProduct: 'Eliminar producto',
    product: m.product ? 'Editar producto' : 'Nuevo producto',
    pay: 'Registrar abono',
    accountCredit: `Saldo a favor · ${m.person?.name}`,
    charge: 'Agregar a una cuenta',
    directCharge: `Nuevo cargo · ${m.person?.name}`,
    cash: 'Cobrar venta',
    voidSale: 'Anular venta',
    history: m.person?.name,
    restock: 'Reponer mercancía',
    import: 'Restaurar respaldo',
    withdraw: 'Retirar para mi Economía',
    consumption: 'Consumo personal de mercancía',
    cashCount: 'Conteo de caja física',
    cashAdjustment: 'Mover efectivo o transferencia',
    businessMovement: 'Registrar gasto del negocio',
    reinvestment: 'Reinvertir en mercancía',
    correctReinvestment: 'Corregir última reinversión',
  })[m.type];

function App() {
  const [initial] = useState(readDraft);
  const [data, setData] = useState(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [tab, setTab] = useState(() => {
    const v = readLocal('tab', 'venta');
    return tabs.some((t) => t[0] === v) ? v : 'venta';
  });
  const [cart, setCart] = useState(initial.catalog ? initial.cart : []),
    [target, setTarget] = useState(initial.target),
    [operationId, setOperationId] = useState(initial.operationId || uid());
  const [modal, setModal] = useState(null),
    [busy, setBusy] = useState(false),
    [chargePerson, setChargePerson] = useState(''),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState('todos'),
    [inventoryFilter, setInventoryFilter] = useState('all'),
    [sort, setSort] = useState('name'),
    [catalogSearch, setCatalogSearch] = useState('');
  const [lastExport, setLastExport] = useState(() => readLocal('lastExport', null)),
    [verifiedBackup, setVerifiedBackup] = useState(() => readLocal('verifiedBackup', null)),
    [clock, setClock] = useState(Date.now());
  const saving = useRef(false),
    channel = useRef(null),
    draftWarning = useRef(false),
    undoRef = useRef(null);
  const {
    needRefresh: [refresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError: () =>
      setNotice(
        'El modo sin conexión no se pudo preparar. La app sigue disponible mientras tengas conexión.'
      ),
  });

  async function reload() {
    try {
      setData(await transact());
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    reload();
    try {
      channel.current = new BroadcastChannel('dulceria-changes');
      channel.current.onmessage = reload;
    } catch {}
    const focus = () => {
      reload();
      setClock(Date.now());
    };
    window.addEventListener('focus', focus);
    const ticker = setInterval(() => setClock(Date.now()), 60000);
    return () => {
      channel.current?.close();
      clearInterval(ticker);
      window.removeEventListener('focus', focus);
    };
  }, []);
  useEffect(() => {
    if (
      !writeLocal('draft', { expression: '', cart, catalog: true, target, operationId }) &&
      !draftWarning.current
    ) {
      draftWarning.current = true;
      setNotice('No se pudo guardar el borrador de venta. Evita recargar antes de terminarla.');
    }
  }, [cart, target, operationId]);
  useEffect(() => {
    writeLocal('tab', tab);
  }, [tab]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      setNotice('');
      undoRef.current = null;
    }, 7000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    setError('');
  }, [modal?.type, modal?.person?.id, modal?.product?.id]);
  const monthlyClose = useMonthlyClose({
    data,
    busy: busy || !!modal,
    clock,
    onChanged: async () => {
      channel.current?.postMessage('changed');
      await reload();
    },
  });
  const balances = useMemo(() => {
    const map = new Map(data?.people.map((p) => [p.id, 0]));
    for (const s of data?.sales || [])
      if (s.person && !s.voided) map.set(s.person, (map.get(s.person) || 0) + s.total);
    for (const p of data?.payments || []) map.set(p.person, (map.get(p.person) || 0) - p.amount);
    return map;
  }, [data]);
  const history = useMemo(() => (data ? historyOf(data) : []), [data]);
  useEffect(() => {
    if (data?.sales.some((s) => s.id === operationId)) resetDraft();
  }, [data, operationId]);
  const debt = (id) => balances.get(id) || 0;
  const balanceText = (id) => (debt(id) < 0 ? `A favor ${money(-debt(id))}` : money(debt(id)));
  const personHasHistory = (id) =>
    data.sales.some((sale) => sale.person === id || sale.customer === id) ||
    data.payments.some((payment) => payment.person === id);

  async function commit(change, message, options) {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      let before;
      const next = await transact((d) => {
        before = structuredClone(d);
        return change(d);
      }, options);
      undoRef.current = options?.capture
        ? null
        : {
            before,
            after: structuredClone(next),
            message,
            draft: { cart: structuredClone(cart), target, operationId },
          };
      setData(next);
      setClock(Date.now());
      try {
        channel.current?.postMessage('changed');
      } catch {}
      setNotice(message);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  async function undoLast() {
    const saved = undoRef.current;
    if (!saved || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await transact((current) => {
        if (JSON.stringify(current) !== JSON.stringify(saved.after))
          throw Error(
            'Los datos cambiaron después. No se deshizo para conservar los movimientos nuevos.'
          );
        return saved.before;
      });
      undoRef.current = null;
      setData(next);
      setCart(saved.draft.cart);
      setTarget(saved.draft.target);
      setOperationId(saved.draft.operationId);
      setClock(Date.now());
      try {
        channel.current?.postMessage('changed');
      } catch {}
      setNotice('Última acción deshecha');
    } catch (e) {
      undoRef.current = null;
      setError(e.message);
      setNotice('');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function resetDraft() {
    setCart([]);
    setTarget('');
    setOperationId(uid());
  }
  async function checkout(person = null, received = null, method = 'cash', buyer = {}) {
    if (
      await commit(
        (d) =>
          (person ? sell : buyer.onAccount ? sellOnAccount : sellPaid)(d, {
            ...buyer,
            cart,
            person,
            received,
            method,
            operationId,
            expectedTotal: total,
          }),
        buyer.onAccount
          ? 'Compra agregada a la cuenta del cliente'
          : person
            ? 'Cargo agregado a la cuenta'
            : `✓ Cobro de ${money(total)} guardado`
      )
    ) {
      resetDraft();
      setModal(null);
    }
  }
  function openModal(value) {
    setError('');
    if (value.type === 'charge')
      setChargePerson(data.people.some((p) => p.id === target && !p.archived) ? target : '');
    setModal(value.type === 'restock' ? { ...value, operationId: uid() } : value);
  }
  function openVoid(id) {
    openModal({ type: 'voidSale', saleId: id });
  }
  function go(id) {
    setTab(id);
    setSearch('');
    setError('');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function adjust(product, delta) {
    setCart((previous) => {
      const item = previous.find((c) => c.product === product.id),
        qty = (item?.qty || 0) + delta;
      if (qty > product.stock) {
        setNotice('No quedan más unidades disponibles.');
        return previous;
      }
      if (qty <= 0) return previous.filter((c) => c.product !== product.id);
      return item
        ? previous.map((c) => (c.product === product.id ? { ...c, qty } : c))
        : [...previous, { product: product.id, qty }];
    });
  }
  function exportBackup(backup = data) {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ ...backup, exportedAt: new Date().toISOString() }, null, 2)], {
        type: 'application/json',
      })
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `dulceria-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    const at = new Date().toISOString();
    setLastExport(at);
    writeLocal('lastExport', at);
    setNotice('Archivo generado. Comprueba que se guardó en Descargas.');
  }
  async function submit(e) {
    e.preventDefault();
    if (saving.current) return;
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      if (modal.type === 'person') {
        if (
          await commit((d) => {
            d.people.push({
              id: uid(),
              name: f.name.trim(),
              phone: f.phone.trim(),
              notes: f.notes.trim(),
            });
            return d;
          }, 'Persona agregada')
        )
          setModal(null);
      }
      if (
        modal.type === 'editPerson' &&
        (await commit((d) => editPerson(d, modal.person.id, f), 'Datos de la cuenta actualizados'))
      )
        setModal(null);
      if (modal.type === 'deleteProduct') {
        if (
          await commit((d) => {
            const p = d.products.find((p) => p.id === modal.product.id);
            if (!p) throw Error('El producto ya no existe.');
            p.archived = true;
            return d;
          }, 'Producto eliminado del inventario activo; historial conservado')
        )
          setModal(null);
      }
      if (modal.type === 'product') {
        const { cost, costStatus } = pricing({
          mode: f.costMode,
          unit: f.unit,
          pack: f.pack,
          pieces: f.pieces,
          price: f.price,
          margin: f.margin ?? '30',
          estimate: f.estimate === 'on',
        });
        if (
          await commit(
            (d) =>
              saveProduct(
                d,
                {
                  name: f.name,
                  price: cents(f.price),
                  cost,
                  costStatus,
                  stock: Number(f.stock),
                  lowStock: Number(f.lowStock),
                  expectedStock: modal.product?.stock,
                },
                modal.product?.id
              ),
            'Producto guardado'
          )
        )
          setModal(null);
      }
      if (
        modal.type === 'restock' &&
        (await commit(
          (d) =>
            f.restockMode === 'purchase'
              ? receivePurchase(d, {
                  product: modal.product.id,
                  quantity: Number(f.quantity),
                  total: cents(f.purchaseTotal),
                  method: f.method,
                  updateCost: f.updateCost === 'on',
                  note: f.note,
                  operationId: modal.operationId,
                })
              : restock(d, modal.product.id, Number(f.quantity), f.note),
          'Mercancía repuesta'
        ))
      )
        setModal(null);
      if (modal.type === 'charge') await checkout(f.person);
    } catch (e) {
      setError(e.message);
    }
  }

  if (!data)
    return (
      <main className="startup">
        <span className="logo">◈</span>
        <h1>Dulcería</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button className="primary" onClick={reload}>
              Volver a intentar
            </button>
            <p className="hint">
              No borres los datos del navegador para intentar resolverlo: ahí están tus registros.
            </p>
          </>
        ) : (
          <p>Abriendo tus cuentas…</p>
        )}
      </main>
    );
  const activeProducts = data.products.filter((p) => !p.archived),
    activePeople = data.people.filter((p) => !p.archived),
    shortages = activeProducts.filter(low);
  const debts = [...balances.values()].reduce((n, v) => n + Math.max(0, v), 0),
    now = new Date(clock),
    todays = data.sales.filter((s) => !s.voided && inPeriod(s.at, 'today', now));
  const voidTarget = modal?.type === 'voidSale' && data.sales.find((s) => s.id === modal.saleId);
  const people = data.people
    .filter(
      (p) =>
        matches(`${p.name} ${p.phone}`, search) &&
        (filter === 'archivados' ? p.archived : !p.archived) &&
        (filter === 'deben'
          ? debt(p.id) > 0
          : filter === 'corriente'
            ? debt(p.id) === 0
            : filter === 'favor'
              ? debt(p.id) < 0
              : true)
    )
    .sort((a, b) => debt(b.id) - debt(a.id) || a.name.localeCompare(b.name, 'es'));
  const products = data.products
    .filter(
      (p) =>
        matches(p.name, search) &&
        (inventoryFilter === 'archived' ? p.archived : !p.archived) &&
        (inventoryFilter === 'low' ? low(p) : inventoryFilter === 'empty' ? p.stock === 0 : true)
    )
    .sort((a, b) => (sort === 'stock' ? a.stock - b.stock : a.name.localeCompare(b.name, 'es')));
  const total = cart.reduce(
      (n, c) => n + (data.products.find((p) => p.id === c.product)?.price || 0) * c.qty,
      0
    ),
    invalid = !Number.isSafeInteger(total) || total > MAX_AMOUNT;
  const staleCart = cart.some((c) => {
    const p = data.products.find((p) => p.id === c.product);
    return !p || p.archived || c.qty > p.stock;
  });
  const currentPerson = modal?.person
    ? data.people.find((p) => p.id === modal.person.id) || modal.person
    : null;

  return (
    <div className="app">
      <aside>
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            go('venta');
          }}
        >
          <span className="logo">◈</span>
          <span>Dulcería</span>
        </a>
        <nav aria-label="Secciones de Dulcería">
          {tabs.map(([id, icon, label]) => (
            <button
              key={id}
              aria-current={tab === id ? 'page' : undefined}
              className={tab === id ? 'active' : ''}
              onClick={() => go(id)}
            >
              <span aria-hidden="true">{icon}</span>
              {label}
              {id === 'inventario' && shortages.length > 0 && (
                <i className="nav-count">{shortages.length}</i>
              )}
            </button>
          ))}
        </nav>
      </aside>
      <main className={tab === 'venta' && total > 0 ? 'sale-with-checkout' : undefined}>
        <header className="app-header">
          <h1>{tabs.find((t) => t[0] === tab)[2]}</h1>
        </header>
        {error && !modal && (
          <div className="alert" role="alert">
            {error}
            <button onClick={() => setError('')}>Cerrar</button>
          </div>
        )}
        {notice && (
          <div className="toast" role="status" key={notice}>
            <span>{notice}</span>
            {undoRef.current?.message === notice && (
              <button type="button" className="undo-action" disabled={busy} onClick={undoLast}>
                ↶ Deshacer
              </button>
            )}
            <button
              aria-label="Cerrar aviso"
              onClick={() => {
                undoRef.current = null;
                setNotice('');
              }}
            >
              ×
            </button>
          </div>
        )}
        {monthlyClose.attention &&
          monthlyClose.config?.enabled &&
          !monthlyClose.config?.folder &&
          tab !== 'respaldo' && (
            <div className="alert" role="status">
              <span>
                <b>El cierre mensual automático no terminó.</b>{' '}
                {monthlyClose.status ||
                  'Revisa el estado y los permisos de la carpeta en Respaldo.'}{' '}
                Descargar un respaldo mensual no completa este cierre; tus registros se conservan.
              </span>
              <button onClick={() => go('respaldo')}>Revisar cierre</button>
            </div>
          )}
        {refresh && (
          <div className="alert">
            <span>
              Hay una nueva versión. El borrador de venta se conserva; termina los formularios
              abiertos antes de actualizar.
            </span>
            <button disabled={busy || !!modal} onClick={() => updateServiceWorker(true)}>
              Actualizar aplicación
            </button>
          </div>
        )}

        {tab === 'venta' && (
          <>
            {total > 0 && (
              <div className="mobile-checkout" aria-label="Total de la venta">
                <div>
                  <small>Total</small>
                  <strong key={total} className="feedback-pop">
                    {money(total)}
                  </strong>
                </div>
                <button
                  className="green"
                  disabled={busy || invalid || staleCart}
                  onClick={() => openModal({ type: 'cash' })}
                >
                  Cobrar
                </button>
              </div>
            )}
            <div className="salegrid">
              <section className="panel calculator">
                <div className="row">
                  <h2>Catálogo de productos</h2>
                  <span className="pill">MXN</span>
                </div>
                <div className="display catalog-total">
                  <small>TOTAL DE LA VENTA</small>
                  <strong>{invalid ? 'Revisa la cantidad' : money(total)}</strong>
                </div>
                <input
                  aria-label="Buscar en catálogo"
                  placeholder="Buscar un dulce…"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                />
                <div className="catalog">
                  {activeProducts
                    .filter((p) => matches(p.name, catalogSearch))
                    .map((p) => {
                      const quantity = cart.find((c) => c.product === p.id)?.qty || 0;
                      return (
                        <button
                          disabled={p.stock <= quantity || !p.price}
                          key={p.id}
                          onClick={() => adjust(p, 1)}
                        >
                          {p.name}
                          <small>
                            {money(p.price)} · {p.stock - quantity} disponibles
                          </small>
                          {quantity > 0 && (
                            <span className="pill feedback-pop" key={quantity}>
                              {quantity} en venta
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>
                {!!catalogSearch && !activeProducts.some((p) => matches(p.name, catalogSearch)) && (
                  <p className="empty">No hay productos con ese nombre.</p>
                )}
                {!activeProducts.length && <p>Agrega tus productos en Inventario para empezar.</p>}
                {cart.map((c) => {
                  const p = data.products.find((p) => p.id === c.product);
                  return (
                    <div className="cart-line" key={c.product}>
                      <div>
                        <b>{p?.name || 'Producto no disponible'}</b>
                        <small>{money((p?.price || 0) * c.qty)}</small>
                      </div>
                      <div className="quantity">
                        <button
                          aria-label={`Quitar una unidad de ${p?.name}`}
                          onClick={() =>
                            p
                              ? adjust(p, -1)
                              : setCart((v) => v.filter((x) => x.product !== c.product))
                          }
                        >
                          −
                        </button>
                        <span key={c.qty} className="feedback-pop">
                          {c.qty}
                        </span>
                        <button
                          aria-label={`Añadir una unidad de ${p?.name}`}
                          disabled={!p || p.archived || c.qty >= p.stock}
                          onClick={() => adjust(p, 1)}
                        >
                          ＋
                        </button>
                      </div>
                      <button
                        className="remove"
                        aria-label={`Quitar ${p?.name || 'producto'} de la venta`}
                        onClick={() => setCart((v) => v.filter((x) => x.product !== c.product))}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
                {staleCart && (
                  <p className="warning" role="alert">
                    Revisa las cantidades: cambió el inventario de algún producto.
                  </p>
                )}
                <div className="actions sale-actions">
                  <button
                    disabled={busy || invalid || !total || staleCart}
                    className={total > 0 ? 'green inline-checkout' : 'green'}
                    onClick={() => openModal({ type: 'cash' })}
                  >
                    ✓ Cobrar {money(total)}
                  </button>
                  <button
                    disabled={busy || invalid || !total || staleCart}
                    className="outline"
                    onClick={() => openModal({ type: 'charge' })}
                  >
                    ＋ Agregar a deudor
                  </button>
                </div>
                <p className="hint">
                  Al cobrar, se descuentan del inventario las piezas registradas. Tu venta abierta
                  se conserva si recargas esta aplicación.
                </p>
              </section>
              <div className="stack">
                <section className="panel pinkglow">
                  <span className="tile">↗</span>
                  <p className="eyebrow">VENDIDO HOY</p>
                  <h2 className="big">{money(todays.reduce((n, s) => n + s.total, 0))}</h2>
                  <p>{todays.length} ventas · contado y fiado</p>
                </section>
                <section className="panel">
                  <div className="row">
                    <h2>Por cobrar</h2>
                    <span className="pink">♧</span>
                  </div>
                  <h2 className="big pink">{money(debts)}</h2>
                  <p>
                    {data.people.filter((p) => debt(p.id) > 0).length} personas con saldo pendiente
                  </p>
                  <button className="textbutton" onClick={() => go('deudores')}>
                    Ver las cuentas →
                  </button>
                </section>
                {shortages.length > 0 && (
                  <section className="panel stock-alert">
                    <div className="row">
                      <h2>Revisar inventario</h2>
                      <span className="pill low-stock">{shortages.length} productos</span>
                    </div>
                    <div className="row stock-alert-counts">
                      <span>
                        Agotados <b>{shortages.filter((product) => !product.stock).length}</b>
                      </span>
                      <span>
                        Por agotarse{' '}
                        <b>{shortages.filter((product) => product.stock > 0).length}</b>
                      </span>
                    </div>
                    <button
                      className="outline full"
                      onClick={() => {
                        setInventoryFilter('low');
                        go('inventario');
                      }}
                    >
                      Revisar mercancía
                    </button>
                  </section>
                )}
                <section className="panel recent">
                  <h2>Últimos movimientos</h2>
                  <HistoryList
                    entries={history.slice(0, 4)}
                    products={data.products}
                    limit={4}
                    onVoid={openVoid}
                  />
                </section>
              </div>
            </div>
          </>
        )}

        {tab === 'deudores' && (
          <>
            <div className="banner">
              <div>
                <small>TOTAL POR COBRAR</small>
                <h2 className="big pink">{money(debts)}</h2>
                <p>
                  {activePeople.length} cuentas activas ·{' '}
                  {data.people.filter((p) => p.archived).length} archivadas
                </p>
              </div>
              <button className="primary" onClick={() => openModal({ type: 'person' })}>
                ＋ Nueva persona
              </button>
            </div>
            <div className="toolbar">
              <input
                aria-label="Buscar persona"
                placeholder="Buscar por nombre o teléfono…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                aria-label="Filtrar cuentas"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="todos">Cuentas activas</option>
                <option value="deben">Deben</option>
                <option value="corriente">Al corriente</option>
                <option value="favor">Con saldo a favor</option>
                <option value="archivados">Archivados</option>
              </select>
            </div>
            <p className="hint">
              Mantén presionado el nombre 2 segundos o toca ⋮ para editar o archivar. El total
              incluye cuentas archivadas.
            </p>
            <div className="cards">
              {people.map((p) => (
                <section className="panel person" key={p.id}>
                  <div className="row">
                    <span className="avatar">{p.name.slice(0, 2).toUpperCase()}</span>
                    <PersonButton
                      person={p}
                      onHistory={() => openModal({ type: 'history', person: p })}
                      onOptions={() => openModal({ type: 'personOptions', person: p })}
                    />
                    <strong className={debt(p.id) > 0 ? 'pink' : 'mint'}>
                      {balanceText(p.id)}
                    </strong>
                  </div>
                  <div className="actions">
                    <button
                      disabled={p.archived}
                      className="primary"
                      onClick={() => openModal({ type: 'directCharge', person: p })}
                    >
                      ＋ Agregar cargo
                    </button>
                    <button
                      className="green"
                      disabled={debt(p.id) <= 0}
                      onClick={() => openModal({ type: 'pay', person: p })}
                    >
                      − Abonar
                    </button>
                    <button
                      className="outline"
                      disabled={p.archived}
                      onClick={() => openModal({ type: 'accountCredit', person: p })}
                    >
                      ＋ A favor
                    </button>
                  </div>
                </section>
              ))}
            </div>
            {!people.length && (
              <div className="empty panel">
                {search
                  ? 'No encontramos ese nombre o teléfono. Prueba otra búsqueda.'
                  : filter === 'archivados'
                    ? 'No hay cuentas archivadas.'
                    : 'No hay cuentas en esta vista. Agrega una persona o cambia el filtro.'}
              </div>
            )}
          </>
        )}

        {tab === 'inventario' && (
          <>
            <div className="banner">
              <div>
                <h2>Tus dulces y algo más</h2>
                <p>
                  {activeProducts.length} productos activos · {shortages.length} por reponer
                </p>
              </div>
              <button className="primary" onClick={() => openModal({ type: 'product' })}>
                ＋ Nuevo producto
              </button>
            </div>
            <ShoppingList
              key={inventoryFilter}
              expanded={inventoryFilter === 'low'}
              products={data.products}
              onRestock={(product) =>
                openModal({ type: 'restock', product, suggested: product.suggested })
              }
            />
            <div className="toolbar inventory-toolbar">
              <input
                aria-label="Buscar producto"
                placeholder="Buscar producto…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                aria-label="Filtrar inventario"
                value={inventoryFilter}
                onChange={(e) => setInventoryFilter(e.target.value)}
              >
                <option value="all">Productos activos</option>
                <option value="low">Por reponer</option>
                <option value="empty">Agotados</option>
                <option value="archived">Archivados</option>
              </select>
              <select
                aria-label="Ordenar inventario"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="name">Nombre A–Z</option>
                <option value="stock">Menos existencias</option>
              </select>
            </div>
            <div className="cards">
              {products.map((p) => (
                <section className="panel" key={p.id}>
                  <div className="row">
                    <span className="tile">◈</span>
                    <h2>{p.name}</h2>
                    <span
                      className={`pill ${!p.stock ? 'empty-stock' : low(p) ? 'low-stock' : ''}`}
                    >
                      {p.archived ? 'Archivado' : p.stock ? `${p.stock} uds.` : 'Agotado'}
                    </span>
                  </div>
                  <div className="productstats">
                    <div>
                      <small>PRECIO</small>
                      <b>{money(p.price)}</b>
                    </div>
                    <div>
                      <small>COSTO UNITARIO</small>
                      <b>{p.cost === null ? 'Desconocido' : money(p.cost)}</b>
                      <small>
                        {costKind(p) === 'estimated'
                          ? 'Estimado'
                          : costKind(p) === 'real'
                            ? 'Confirmado'
                            : 'Sin registrar'}
                      </small>
                    </div>
                    <div>
                      <small>{costKind(p) === 'estimated' ? 'MARGEN ESTIMADO' : 'MARGEN'}</small>
                      <b className={p.cost !== null && p.price < p.cost ? 'pink' : 'mint'}>
                        {p.price && p.cost !== null
                          ? (((p.price - p.cost) / p.price) * 100).toFixed(1) + '%'
                          : '—'}
                      </b>
                    </div>
                  </div>
                  <p>
                    {p.cost === null
                      ? 'Ganancia pendiente de conocer el costo'
                      : `${costKind(p) === 'estimated' ? 'Ganancia estimada' : 'Ganancia bruta'} por unidad: ${money(p.price - p.cost)}`}
                  </p>
                  <div className="actions">
                    {!p.archived && (
                      <button
                        className="green"
                        onClick={() => openModal({ type: 'restock', product: p })}
                      >
                        ＋ Reponer
                      </button>
                    )}
                  </div>
                  <details className="product-options">
                    <summary>Más opciones</summary>
                    <button
                      className="outline"
                      onClick={() => openModal({ type: 'product', product: p })}
                    >
                      Editar producto
                    </button>
                    <button
                      className="textbutton full"
                      disabled={busy}
                      onClick={() => {
                        if (!p.archived) {
                          openModal({ type: 'deleteProduct', product: p });
                          return;
                        }
                        commit(
                          (d) => {
                            const product = d.products.find((x) => x.id === p.id);
                            if (!product) throw Error('El producto ya no existe.');
                            product.archived = !product.archived;
                            return d;
                          },
                          p.archived
                            ? 'Producto reactivado'
                            : 'Producto archivado; sus ventas se conservan'
                        );
                      }}
                    >
                      {p.archived ? 'Reactivar producto' : 'Eliminar producto'}
                    </button>
                  </details>
                </section>
              ))}
            </div>
            {!products.length && (
              <div className="empty panel">
                {data.products.length
                  ? 'No hay productos con estos filtros.'
                  : 'Tu inventario empieza aquí. Agrega tu primer producto.'}
              </div>
            )}
            <section className="panel">
              <h2>Movimientos de inventario</h2>
              {[...data.stock]
                .reverse()
                .slice(0, 30)
                .map((s) => (
                  <div className="line row" key={s.id}>
                    <span>
                      {data.products.find((p) => p.id === s.product)?.name}
                      <small>
                        {s.note} · {new Date(s.at).toLocaleString('es-MX')}
                      </small>
                    </span>
                    <b>
                      {s.delta > 0 ? '+' : ''}
                      {s.delta} uds.
                    </b>
                  </div>
                ))}
              {!data.stock.length && <p>Sin movimientos todavía.</p>}
              <p className="hint">
                Se muestran los últimos 30 movimientos. El respaldo JSON incluye el historial
                completo.
              </p>
            </section>
          </>
        )}

        {tab === 'dashboard' && <Dashboard data={data} onVoid={openVoid} />}
        {tab === 'ganancias' && <Finance data={data} busy={busy} onOpen={openModal} onGo={go} />}
        {tab === 'caja' && <Cashbox data={data} busy={busy} onOpen={openModal} />}
        {tab === 'respaldo' && (
          <Backup
            data={data}
            busy={busy}
            monthlyClose={monthlyClose}
            lastExport={lastExport}
            verifiedBackup={verifiedBackup}
            onVerify={(backup) => {
              setVerifiedBackup(backup);
              writeLocal('verifiedBackup', backup);
            }}
            onExport={exportBackup}
            onImport={(backup, filename) => openModal({ type: 'import', backup, filename })}
            onNotice={setNotice}
            onError={setError}
          />
        )}
        <footer>Dulcería · v1.3</footer>
      </main>

      {modal && (
        <Modal title={titleFor(modal)} busy={busy} onClose={() => setModal(null)}>
          {error && (
            <p className="warning" role="alert">
              {error}
            </p>
          )}
          {modal.type === 'personOptions' ? (
            <>
              <p>Opciones de esta cuenta</p>
              <div className="stack">
                <button
                  className="primary"
                  onClick={() => openModal({ type: 'editPerson', person: currentPerson })}
                >
                  Editar nombre, teléfono y notas
                </button>
                <button
                  className="outline"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      currentPerson.archived &&
                      (await commit(
                        (d) => archivePerson(d, currentPerson.id, false),
                        'Cuenta reactivada'
                      ))
                    )
                      setModal(null);
                  }}
                  hidden={!currentPerson.archived}
                >
                  Reactivar cliente
                </button>
                <button
                  className="danger full"
                  disabled={busy || currentPerson.archived}
                  onClick={() => openModal({ type: 'deletePerson', person: currentPerson })}
                  hidden={currentPerson.archived}
                >
                  Eliminar de Deudores
                </button>
              </div>
              <p className="hint">
                Si tiene saldo o movimientos, al eliminarla se archivará para conservar el
                historial. Podrás consultarla y registrar abonos desde Archivados. Una cuenta sin
                movimientos sí se elimina definitivamente.
              </p>
            </>
          ) : modal.type === 'deletePerson' ? (
            <div className="stack">
              <p>
                {personHasHistory(currentPerson.id) || debt(currentPerson.id) !== 0 ? (
                  <>
                    <b>{currentPerson.name}</b> tiene saldo o movimientos. Se quitará de las cuentas
                    activas y se conservará en Archivados para no perder su historial ni su deuda.
                  </>
                ) : (
                  <>
                    ¿Eliminar a <b>{currentPerson.name}</b>? Esta cuenta no tiene movimientos y se
                    borrará definitivamente.
                  </>
                )}
              </p>
              <button
                className="danger full"
                disabled={busy}
                onClick={async () => {
                  const mustArchive =
                    personHasHistory(currentPerson.id) || debt(currentPerson.id) !== 0;
                  if (
                    await commit(
                      (d) =>
                        mustArchive
                          ? archivePerson(d, currentPerson.id, true)
                          : deletePerson(d, currentPerson.id),
                      mustArchive
                        ? 'Cuenta eliminada de Deudores activos y guardada en Archivados'
                        : 'Cuenta eliminada definitivamente'
                    )
                  )
                    setModal(null);
                }}
              >
                {personHasHistory(currentPerson.id) || debt(currentPerson.id) !== 0
                  ? 'Eliminar de activas y conservar en Archivados'
                  : 'Sí, eliminar definitivamente'}
              </button>
              <button
                className="outline full"
                onClick={() => setModal({ type: 'personOptions', person: currentPerson })}
              >
                Cancelar
              </button>
            </div>
          ) : modal.type === 'consumption' ? (
            <ConsumptionForm
              data={data}
              busy={busy}
              onConfirm={async (fields) => {
                if (
                  await commit(
                    (d) =>
                      recordConsumption(d, {
                        ...fields,
                        id: modal.operationId,
                        at: new Date().toISOString(),
                      }),
                    'Consumo registrado al costo de compra; piezas descontadas'
                  )
                )
                  setModal(null);
              }}
            />
          ) : modal.type === 'cashCount' ? (
            <CashCountForm
              data={data}
              busy={busy}
              onConfirm={async (fields) => {
                if (
                  await commit(
                    (d) =>
                      recordCashCount(d, {
                        ...fields,
                        id: modal.operationId,
                        at: new Date().toISOString(),
                      }),
                    'Conteo físico guardado; ventas y ganancias sin cambios'
                  )
                )
                  setModal(null);
              }}
            />
          ) : modal.type === 'cashAdjustment' ? (
            <CashAdjustmentForm
              busy={busy}
              onConfirm={async (fields) => {
                try {
                  const amount = cents(fields.amount);
                  if (
                    await commit(
                      (d) =>
                        recordCashAdjustment(d, {
                          ...fields,
                          amount,
                          id: modal.operationId,
                          at: new Date().toISOString(),
                        }),
                      'Movimiento de efectivo registrado'
                    )
                  )
                    setModal(null);
                } catch (e) {
                  setError(e.message);
                }
              }}
            />
          ) : modal.type === 'withdraw' ? (
            <WithdrawalForm
              data={data}
              busy={busy}
              onConfirm={async (fields) => {
                if (
                  await commit(
                    (d) =>
                      recordWithdrawal(d, {
                        ...fields,
                        id: modal.operationId,
                        at: new Date().toISOString(),
                      }),
                    'Retiro guardado. Abre Economía en este navegador para incorporar el ingreso.'
                  )
                )
                  setModal(null);
              }}
            />
          ) : modal.type === 'reinvestment' || modal.type === 'correctReinvestment' ? (
            <ReinvestmentForm
              key={modal.movement?.id || modal.operationId}
              data={data}
              available={modal.available ?? null}
              movement={modal.movement}
              busy={busy}
              onConfirm={async (fields) => {
                try {
                  const saved = await commit(
                    (d) =>
                      modal.type === 'correctReinvestment'
                        ? correctReinvestment(d, {
                            movementId: modal.movement.id,
                            total: fields.total,
                            items: fields.items,
                          })
                        : recordReinvestment(d, {
                            ...fields,
                            id: modal.operationId,
                            at: new Date().toISOString(),
                          }),
                    modal.type === 'correctReinvestment'
                      ? 'Última reinversión corregida; inventario actualizado'
                      : 'Reinversión registrada; inventario actualizado'
                  );
                  if (saved) setModal(null);
                } catch (e) {
                  setError(e.message);
                }
              }}
            />
          ) : modal.type === 'businessMovement' ? (
            <BusinessMovementForm
              kind={modal.kind}
              busy={busy}
              onConfirm={async (fields) => {
                try {
                  const amount = cents(fields.amount);
                  if (
                    await commit(
                      (d) =>
                        recordBusinessMovement(d, {
                          ...fields,
                          amount,
                          kind: fields.kind,
                          id: modal.operationId,
                          at: new Date().toISOString(),
                        }),
                      'Movimiento del negocio guardado'
                    )
                  )
                    setModal(null);
                } catch (e) {
                  setError(e.message);
                }
              }}
            />
          ) : modal.type === 'cash' ? (
            <CashPayment
              total={total}
              busy={busy}
              people={data.people}
              onConfirm={(received, method, buyer) => checkout(null, received, method, buyer)}
            />
          ) : modal.type === 'directCharge' ? (
            <DirectCharge
              person={currentPerson}
              busy={busy}
              onConfirm={async (expression, id) => {
                if (
                  await commit(
                    (d) => sell(d, { expression, person: currentPerson.id, operationId: id }),
                    'Cargo agregado a ' + currentPerson.name
                  )
                )
                  setModal(null);
              }}
            />
          ) : modal.type === 'accountCredit' ? (
            <AccountCreditForm
              person={currentPerson}
              currentBalance={debt(currentPerson.id)}
              busy={busy}
              onConfirm={async (amount, method) => {
                if (
                  await commit(
                    (d) => addAccountCredit(d, currentPerson.id, amount, method),
                    'Saldo a favor registrado para ' + currentPerson.name
                  )
                )
                  setModal(null);
              }}
            />
          ) : modal.type === 'pay' ? (
            <PaymentForm
              person={currentPerson}
              data={data}
              busy={busy}
              onConfirm={async (amount, method, options) => {
                if (
                  await commit(
                    (d) => pay(d, currentPerson.id, amount, method, options),
                    'Abono registrado'
                  )
                )
                  setModal(null);
              }}
            />
          ) : modal.type === 'voidSale' ? (
            <VoidSaleForm
              sale={voidTarget}
              problem={saleVoidProblem(data, voidTarget)}
              busy={busy}
              onConfirm={async (reason) => {
                if (
                  await commit(
                    (d) => voidSale(d, modal.saleId, reason),
                    'Venta anulada y registrada en el historial'
                  )
                )
                  setModal(null);
              }}
            />
          ) : modal.type === 'import' ? (
            <>
              <p>
                Archivo: <b>{modal.filename || 'Copia anterior a la última restauración'}</b>
              </p>
              <p>
                Fecha de la copia:{' '}
                <b>
                  {Number.isFinite(Date.parse(modal.backup.exportedAt))
                    ? date(modal.backup.exportedAt)
                    : 'Sin fecha de exportación'}
                </b>
              </p>
              <p>
                {modal.backup.products.length} productos · {modal.backup.payments.length} abonos ·{' '}
                {modal.backup.finance?.withdrawals.length || 0} retiros ·{' '}
                {modal.backup.cashbox?.counts.length || 0} conteos de caja
              </p>
              <p>
                Vas a reemplazar{' '}
                <b>
                  {data.sales.length} ventas y {data.people.length} cuentas
                </b>{' '}
                por{' '}
                <b>
                  {modal.backup.sales.length} ventas y {modal.backup.people.length} cuentas
                </b>{' '}
                del respaldo.
              </p>
              <p>
                Se guardará una copia anterior en este dispositivo. Esa copia tampoco sustituye un
                respaldo descargado.
              </p>
              <button disabled={busy} className="outline full" onClick={() => exportBackup(data)}>
                Descargar primero mis datos actuales
              </button>
              <button
                disabled={busy}
                className="primary full"
                onClick={async () => {
                  if (
                    await commit(
                      () => modal.backup,
                      'Respaldo restaurado. Puedes recuperar la copia anterior desde Respaldo.',
                      { capture: true }
                    )
                  ) {
                    resetDraft();
                    setModal(null);
                  }
                }}
              >
                Confirmar reemplazo de mis datos
              </button>
            </>
          ) : modal.type === 'history' ? (
            <>
              <p>{currentPerson.phone}</p>
              <p>{currentPerson.notes}</p>
              <small>{debt(currentPerson.id) < 0 ? 'SALDO A FAVOR' : 'SALDO PENDIENTE'}</small>
              <h2 className={`big ${debt(currentPerson.id) > 0 ? 'pink' : 'mint'}`}>
                {balanceText(currentPerson.id)}
              </h2>
              <div className="actions">
                <button
                  className="primary"
                  disabled={currentPerson.archived}
                  onClick={() => openModal({ type: 'directCharge', person: currentPerson })}
                >
                  ＋ Agregar cargo
                </button>
                <button
                  className="green"
                  disabled={debt(currentPerson.id) <= 0}
                  onClick={() => openModal({ type: 'pay', person: currentPerson })}
                >
                  Abonar
                </button>
                <button
                  className="outline"
                  disabled={currentPerson.archived}
                  onClick={() => openModal({ type: 'accountCredit', person: currentPerson })}
                >
                  ＋ A favor
                </button>
              </div>
              <HistoryList
                entries={history.filter(
                  (s) => s.person === currentPerson.id || s.customer === currentPerson.id
                )}
                products={data.products}
                onVoid={openVoid}
              />
            </>
          ) : (
            <form onSubmit={submit}>
              {(modal.type === 'person' || modal.type === 'editPerson') && (
                <>
                  <label>
                    Nombre
                    <input
                      name="name"
                      required
                      maxLength={80}
                      defaultValue={modal.person?.name}
                      autoFocus
                    />
                  </label>
                  <label>
                    Teléfono (opcional)
                    <input
                      name="phone"
                      type="tel"
                      maxLength={30}
                      defaultValue={modal.person?.phone}
                    />
                  </label>
                  <label>
                    Notas (opcional)
                    <textarea name="notes" maxLength={500} defaultValue={modal.person?.notes} />
                  </label>
                  <p className="hint">
                    {modal.type === 'editPerson'
                      ? 'Se conservan el saldo y todos los movimientos.'
                      : 'La cuenta empieza en cero. Después puedes añadir cargos con su calculadora.'}
                  </p>
                </>
              )}
              {modal.type === 'product' && (
                <ProductFields
                  key={modal.product?.id || 'new'}
                  product={modal.product}
                  products={data.products}
                  onOpenProduct={(product) => openModal({ type: 'product', product })}
                />
              )}
              {modal.type === 'deleteProduct' && (
                <p>
                  ¿Eliminar <strong>{modal.product.name}</strong> del inventario activo? Ya no
                  aparecerá al vender. Sus ventas y movimientos se conservan. Puedes recuperarlo
                  desde el filtro Archivados.
                </p>
              )}
              {modal.type === 'restock' && (
                <RestockFields
                  suggested={modal.suggested}
                  key={modal.operationId}
                  product={data.products.find((p) => p.id === modal.product.id) || modal.product}
                />
              )}
              {modal.type === 'charge' && (
                <>
                  <h2 className="big pink">{money(total)}</h2>
                  <AccountPicker
                    people={activePeople}
                    balances={balances}
                    value={chargePerson}
                    onChange={setChargePerson}
                    busy={busy}
                    amount={total}
                  />
                  {!activePeople.length && (
                    <p>Crea una persona en Deudores. Tu venta abierta se conservará.</p>
                  )}
                </>
              )}
              <div className="actions">
                <button type="button" disabled={busy} onClick={() => setModal(null)}>
                  Cancelar
                </button>
                <button
                  disabled={
                    busy || (modal.type === 'charge' && (!activePeople.length || !chargePerson))
                  }
                  className="primary"
                  type="submit"
                >
                  {busy
                    ? 'Guardando…'
                    : modal.type === 'deleteProduct'
                      ? 'Eliminar producto'
                      : 'Guardar'}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
