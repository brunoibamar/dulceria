import React, { useState } from 'react';
import { money, normalize } from './domain.js';
export default function ConsumptionForm({ data, busy, onConfirm }) {
  const [product, setProduct] = useState(''),
    [quantity, setQuantity] = useState('1'),
    [query, setQuery] = useState('');
  const p = data.products.find((p) => p.id === product),
    qty = Number(quantity);
  const matches = data.products
    .filter((item) => !item.archived && item.stock > 0)
    .filter((item) => normalize(item.name).includes(normalize(query)))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const valid =
    p &&
    !p.archived &&
    p.cost !== null &&
    (!p.costStatus || p.costStatus === 'real') &&
    p.cost > 0 &&
    Number.isSafeInteger(qty) &&
    qty > 0 &&
    qty <= p.stock;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget));
        if (valid) onConfirm({ cart: [{ product, qty }], note: f.note });
      }}
    >
      <p>
        Registra mercancía que tomas para ti. Se descuentan las piezas y su costo de compra de tu
        ganancia disponible; no el precio de venta. No sale efectivo de la caja.
      </p>
      <section className="consumption-picker" aria-label="Buscar y seleccionar producto">
        <label>
          Buscar producto
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Escribe el nombre del dulce"
            autoComplete="off"
          />
        </label>
        {p && (
          <p className="consumption-selection" aria-live="polite">
            <span className="account-avatar">{p.name.slice(0, 2).toUpperCase()}</span>
            <span>
              <b>{p.name}</b>
              <small>{p.stock} disponibles</small>
            </span>
            <span className="account-selected-label">Seleccionado</span>
          </p>
        )}
        <div className="consumption-results" role="listbox" aria-label="Productos disponibles">
          {matches.map((item) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={item.id === product}
              className={`consumption-option${item.id === product ? ' selected' : ''}`}
              disabled={busy}
              onClick={() => setProduct(item.id)}
            >
              <span className="account-avatar">{item.name.slice(0, 2).toUpperCase()}</span>
              <span className="consumption-option-name">
                <b>{item.name}</b>
                <small>
                  {item.cost === null || item.costStatus === 'unknown'
                    ? 'Costo por confirmar'
                    : `Costo ${money(item.cost)}${item.costStatus === 'estimated' ? ' · estimado' : ''}`}{' '}
                  · {item.stock} disponibles
                </small>
              </span>
              <span className="account-selected-label">
                {item.id === product ? 'Seleccionado' : 'Elegir'}
              </span>
            </button>
          ))}
          {!matches.length && (
            <p className="account-empty">
              {query.trim()
                ? 'No encontramos productos con ese nombre.'
                : 'No hay productos disponibles para consumo personal.'}
            </p>
          )}
        </div>
      </section>
      <label>
        Piezas que tomaste
        <input
          type="number"
          inputMode="numeric"
          min="1"
          max={p?.stock}
          step="1"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          required
        />
      </label>
      {p && (
        <div className="change">
          <small>COSTO QUE SE DESCUENTA DE TU GANANCIA</small>
          <strong>{valid ? money(p.cost * qty) : 'Confirma costo y unidades'}</strong>
          <small>
            {p.cost === null || p.costStatus === 'estimated'
              ? 'Primero confirma el costo de compra en Inventario.'
              : `${money(p.cost)} de compra por pieza; no se usa ${money(p.price)} de venta.`}
          </small>
        </div>
      )}
      <label>
        Nota (opcional)
        <input name="note" maxLength={500} placeholder="Ej. Dos papas para mí" />
      </label>
      <p className="hint">
        Puede dejar tu disponible en cero y un importe pendiente por recuperar. La ganancia
        histórica de ventas no se borra.
      </p>
      <button className="primary full" disabled={busy || !valid}>
        Registrar consumo personal
      </button>
    </form>
  );
}
