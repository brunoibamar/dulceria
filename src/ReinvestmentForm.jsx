import React, { useState } from 'react';
import { cents, MAX_AMOUNT, money, normalize, uid } from './domain.js';

const newLine = () => ({
  lineId: uid(),
  mode: 'existing',
  product: '',
  query: '',
  purchaseUnit: 'pieces',
  packages: '1',
  piecesPerPackage: '1',
  total: '',
  salePrice: '',
  salePriceTouched: false,
  salePriceAction: 'keep',
  saleMargin: '30',
  updateCost: true,
});

function lineQuantity(line) {
  const quantity = Number(line.packages),
    piecesPerPackage = Number(line.piecesPerPackage);
  if (!Number.isSafeInteger(quantity) || quantity < 1) return 0;
  if (line.purchaseUnit === 'pieces') return quantity;
  return Number.isSafeInteger(piecesPerPackage) && piecesPerPackage > 0
    ? quantity * piecesPerPackage
    : 0;
}

function recognizedSalePrice(value) {
  try {
    return money(cents(value));
  } catch {
    return 'escribe un precio válido';
  }
}

function rememberedPackageSize(data, productId) {
  const saved = data.products.find((product) => product.id === productId)?.packageSize;
  if (Number.isSafeInteger(saved) && saved > 1) return saved;
  const purchases = (data.finance?.movements || []).flatMap((movement) =>
    (movement.items || [])
      .filter(
        (item) =>
          item.product === productId &&
          item.purchaseUnit === 'packages' &&
          Number.isSafeInteger(item.piecesPerPackage) &&
          item.piecesPerPackage > 1
      )
      .map((item) => ({ at: movement.at, size: item.piecesPerPackage }))
  );
  purchases.sort((a, b) => b.at.localeCompare(a.at));
  return purchases[0]?.size || 0;
}

function suggestedSalePrice(line) {
  const quantity = lineQuantity(line);
  if (!quantity) return 0;
  try {
    const unitCost = Math.round(cents(line.total) / quantity);
    if (!unitCost) return 0;
    const margin = Number(String(line.saleMargin).replace(',', '.'));
    if (!Number.isFinite(margin) || margin < 0 || margin > 1000) return 0;
    const scale = 100_000_000n,
      marginScaled = BigInt(Math.round(margin * 1_000_000)),
      suggested =
        (BigInt(unitCost) * (scale + marginScaled) + scale - 1n) / scale,
      result = Number(suggested);
    return Number.isSafeInteger(result) && result <= MAX_AMOUNT ? result : 0;
  } catch {
    return 0;
  }
}

export default function ReinvestmentForm({ data, available, busy, movement, onConfirm }) {
  const editing = !!movement;
  const products = data.products.filter((product) => !product.archived);
  const [purchaseTotal, setPurchaseTotal] = useState(
    editing ? ((movement.correctedAmount ?? movement.amount) / 100).toFixed(2) : ''
  );
  const [method, setMethod] = useState(movement?.method || 'cash');
  const [lines, setLines] = useState(() =>
    editing
      ? movement.items.map((item) => ({
          lineId: item.lineId,
          mode: 'existing',
          product: item.product,
          query: item.name,
          purchaseUnit: item.purchaseUnit || 'packages',
          packages: String(item.packages),
          piecesPerPackage: String(item.piecesPerPackage),
          total: (item.total / 100).toFixed(2),
          salePrice: '',
          updateCost: item.updateCost,
        }))
      : [newLine()]
  );
  const [reviewed, setReviewed] = useState(false);
  let total = 0;
  try {
    total = editing
      ? lines.reduce((sum, line) => sum + cents(line.total), 0)
      : cents(purchaseTotal);
  } catch {}
  const allocations = lines.map((line) => {
    const product = data.products.find((candidate) => candidate.id === line.product);
    const quantity = lineQuantity(line);
    let lineTotal = 0,
      salePriceCents = 0;
    try {
      lineTotal = cents(line.total);
      if (line.mode === 'new' || line.salePriceAction === 'change')
        salePriceCents = cents(line.salePrice);
    } catch {}
    const name = line.mode === 'new' ? line.query.trim() : product?.name || '';
    return {
      ...line,
      product,
      name,
      quantity,
      lineTotal,
      salePriceInput: line.salePrice,
      salePriceCents,
      unitCost: quantity ? Math.round(lineTotal / quantity) : 0,
    };
  });
  const allocated = allocations.reduce((sum, item) => sum + item.lineTotal, 0);
  const remaining = total - allocated;
  const duplicateProducts =
    new Set(
      allocations
        .filter((line) => line.mode === 'existing' && line.product)
        .map((line) => line.product.id)
    ).size !== allocations.filter((line) => line.mode === 'existing' && line.product).length;
  const duplicateNames =
    new Set(allocations.map((line) => normalize(line.name)).filter(Boolean)).size !==
    allocations.filter((line) => line.name).length;
  const valid =
    total > 0 &&
    remaining === 0 &&
    allocations.length > 0 &&
    !duplicateProducts &&
    !duplicateNames &&
    allocations.every(
      (line) =>
        line.quantity > 0 &&
        line.lineTotal > 0 &&
        (line.mode === 'new'
          ? line.name &&
            line.salePriceCents > 0 &&
            /^\d+(?:[.,]\d{1,2})?$/.test(line.salePriceInput) &&
            !products.some((p) => normalize(p.name) === normalize(line.name))
          : !!line.product &&
            (line.salePriceAction !== 'change' ||
              (line.salePriceCents > 0 &&
                /^\d+(?:[.,]\d{1,2})?$/.test(line.salePriceInput))))
    );

  function updateLine(index, changes) {
    setReviewed(false);
    setLines((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        const next = {
          ...line,
          ...changes,
          confirmed: 'confirmed' in changes ? changes.confirmed : false,
        };
        const costOrQuantityChanged =
          changes.mode === 'new' ||
          [
            'total',
            'packages',
            'piecesPerPackage',
            'purchaseUnit',
            'saleMargin',
            'salePriceAction',
          ].some(
            (key) => key in changes
          );
        if (
          (next.mode === 'new' || next.salePriceAction === 'change') &&
          !next.salePriceTouched &&
          costOrQuantityChanged
        ) {
          const suggestion = suggestedSalePrice(next);
          next.salePrice = suggestion ? (suggestion / 100).toFixed(2) : '';
        }
        return next;
      })
    );
  }

  function changePurchaseUnit(index, line, purchaseUnit) {
    const quantity = lineQuantity(line) || 1;
    updateLine(index, {
      purchaseUnit,
      packages: purchaseUnit === 'packages' ? '1' : String(quantity),
      piecesPerPackage: purchaseUnit === 'packages' ? String(quantity) : '1',
    });
  }

  function submit(event) {
    event.preventDefault();
    if (!valid || !reviewed) return;
    onConfirm({
      total,
      method,
      items: allocations.map((line) => ({
        lineId: line.lineId,
        mode: editing ? 'existing' : line.mode,
        product: line.product?.id || '',
        name: line.name,
        salePrice: line.salePriceCents,
        updateSalePrice: line.mode === 'existing' && line.salePriceAction === 'change',
        purchaseUnit: line.purchaseUnit,
        packages: Number(line.packages),
        piecesPerPackage: line.purchaseUnit === 'pieces' ? 1 : Number(line.piecesPerPackage),
        quantity: line.quantity,
        total: line.lineTotal,
        unitCost: line.unitCost,
        updateCost: editing ? line.updateCost : line.mode === 'new' ? true : line.updateCost,
      })),
    });
  }

  return (
    <form className="reinvestment-form" onSubmit={submit}>
      {editing ? (
        <p className="hint">
          Corrige las cajas, piezas o costos de la última reinversión. Se conserva el producto de
          cada renglón y el inventario se ajusta por la diferencia.
        </p>
      ) : (
        <>
          {available !== null && (
            <div className="row line">
              <span>Disponible para reinvertir</span>
              <b>{money(available)}</b>
            </div>
          )}
          <label>
            Monto total de esta compra ($)
            <input
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              value={purchaseTotal}
              onChange={(event) => {
                setPurchaseTotal(event.target.value);
                setReviewed(false);
              }}
              required
            />
          </label>
        </>
      )}

      {!editing && (
        <div className="reinvestment-items-heading row">
          <h3>Productos de la compra</h3>
          <button
            type="button"
            className="outline"
            onClick={() => setLines((items) => [...items, newLine()])}
          >
            ＋ Agregar otro
          </button>
        </div>
      )}

      {allocations.map((line, index) => {
        const saleSuggestion = suggestedSalePrice(line);
        const lineReady =
          !allocations.some(
            (entry, otherIndex) =>
              otherIndex !== index &&
              (line.mode === 'new'
                ? normalize(entry.name) === normalize(line.name)
                : entry.product?.id === line.product?.id)
          ) &&
          line.quantity > 0 &&
          line.lineTotal > 0 &&
          (line.mode === 'new'
            ? line.name &&
              line.salePriceCents > 0 &&
              /^\d+(?:[.,]\d{1,2})?$/.test(line.salePriceInput) &&
              !products.some((product) => normalize(product.name) === normalize(line.name))
            : !!line.product &&
              (line.salePriceAction !== 'change' ||
                (line.salePriceCents > 0 &&
                  /^\d+(?:[.,]\d{1,2})?$/.test(line.salePriceInput))));
        const salePriceForSummary =
          line.mode === 'new' || line.salePriceAction === 'change'
            ? line.salePriceCents
            : line.product?.price || 0;
        const matching = line.query.trim()
          ? products
              .filter((product) => normalize(product.name).includes(normalize(line.query)))
              .filter((product) => product.id !== line.product?.id)
              .slice(0, 5)
          : [];
        return (
          <section className="reinvestment-line" key={line.lineId}>
            <div className="row">
              <b>Producto {index + 1}</b>
              {!editing && lines.length > 1 && (
                <button
                  type="button"
                  className="textbutton"
                  aria-label={`Quitar producto ${index + 1}`}
                  onClick={() => {
                    setReviewed(false);
                    setLines((items) => items.filter((item) => item.lineId !== line.lineId));
                  }}
                >
                  Quitar
                </button>
              )}
            </div>
            {!editing && line.confirmed ? (
              <div className="reinvestment-line-compact">
                <div>
                  <b>{line.name || `Producto ${index + 1}`}</b>
                  <small>
                    {line.purchaseUnit === 'packages'
                      ? `${line.packages} paquete(s) × ${line.piecesPerPackage} piezas · `
                      : ''}
                    {line.quantity} piezas · compra {money(line.lineTotal)} · venta por pieza{' '}
                    {money(salePriceForSummary)}
                  </small>
                </div>
                <button
                  type="button"
                  className="textbutton"
                  onClick={() => updateLine(index, { confirmed: false })}
                >
                  Editar
                </button>
                {index === allocations.length - 1 && (
                  <button
                    type="button"
                    className="outline full compact-add-product"
                    onClick={() => setLines((items) => [...items, newLine()])}
                  >
                    ＋ Agregar otro producto
                  </button>
                )}
              </div>
            ) : (
              <>
            {editing ? (
              <p className="selected-product">
                {line.product?.name || movement.items[index]?.name} · {line.product?.stock ?? 0}{' '}
                piezas
              </p>
            ) : (
              <>
                <label>
                  Buscar producto
                  <input
                    type="search"
                    value={line.query}
                    onChange={(event) => {
                      const query = event.target.value,
                        normalizedQuery = normalize(query),
                        exact = products.some(
                          (product) => normalize(product.name) === normalizedQuery
                        );
                      updateLine(index, {
                        query,
                        product: '',
                        mode: normalizedQuery.length >= 2 && !exact ? 'new' : 'existing',
                        purchaseUnit: 'pieces',
                        packages: '1',
                        piecesPerPackage: '1',
                        total: '',
                        salePrice: '',
                        salePriceTouched: false,
                        salePriceAction: 'keep',
                        saleMargin: '30',
                      });
                    }}
                    placeholder="Escribe el nombre del producto"
                  />
                </label>
                {line.product && (
                  <p className="selected-product">
                    Seleccionado: {line.product.name} · {line.product.stock} disponibles
                  </p>
                )}
                {!line.product && line.mode === 'new' && line.query.trim().length >= 2 && matching.length === 0 && (
                  <p className="selected-product" role="status">
                    Producto nuevo · “{line.query.trim()}” no está registrado y se añadirá al guardar la reinversión.
                  </p>
                )}
                {!line.product && matching.length > 0 && (
                  <div className="reinvestment-matches">
                    {matching.map((product) => (
                      <button
                        type="button"
                        key={product.id}
                        disabled={allocations.some(
                          (entry, i) => i !== index && entry.product?.id === product.id
                        )}
                        onClick={() =>
                          (() => {
                            const packSize = rememberedPackageSize(data, product.id);
                            updateLine(index, {
                              mode: 'existing',
                              product: product.id,
                              query: product.name,
                              purchaseUnit: packSize ? 'packages' : 'pieces',
                              packages: '1',
                              piecesPerPackage: String(packSize || 1),
                            });
                          })()
                        }
                      >
                        <span>{product.name}</span>
                        <small>
                          {product.stock} disponibles · precio {money(product.price)}
                        </small>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            <div
              className="segments purchase-unit"
              role="group"
              aria-label="Cómo compraste el producto"
            >
              <button
                type="button"
                aria-pressed={line.purchaseUnit === 'pieces'}
                className={line.purchaseUnit === 'pieces' ? 'selected' : ''}
                onClick={() => changePurchaseUnit(index, line, 'pieces')}
              >
                Piezas sueltas
              </button>
              <button
                type="button"
                aria-pressed={line.purchaseUnit === 'packages'}
                className={line.purchaseUnit === 'packages' ? 'selected' : ''}
                onClick={() => changePurchaseUnit(index, line, 'packages')}
              >
                Caja o paquete
              </button>
            </div>
            {line.purchaseUnit === 'pieces' ? (
              <label>
                Cantidad de piezas
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  value={line.packages}
                  onChange={(event) => updateLine(index, { packages: event.target.value })}
                  required
                />
              </label>
            ) : (
              <>
                <div className="package-quantity-fields">
                  <label>
                    ¿Cuántos paquetes compraste?
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      value={line.packages}
                      onChange={(event) => updateLine(index, { packages: event.target.value })}
                      required
                    />
                  </label>
                  <label>
                    ¿Cuántas piezas trae cada paquete?
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      value={line.piecesPerPackage}
                      onChange={(event) =>
                        updateLine(index, { piecesPerPackage: event.target.value })
                      }
                      required
                    />
                  </label>
                </div>
                <p className="hint">
                  {line.packages || 0} paquete{Number(line.packages) === 1 ? '' : 's'} ×{' '}
                  {line.piecesPerPackage || 0} piezas por paquete = {line.quantity} piezas que se
                  agregarán al inventario. Para compras por pieza, elige “Piezas sueltas”.
                </p>
              </>
            )}
            <label>
              Costo total de este producto ($)
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={line.total}
                onChange={(event) => updateLine(index, { total: event.target.value })}
                required
              />
            </label>
            <div className="row line">
              <span>{line.quantity || 0} piezas · costo aproximado por pieza</span>
              <b>{line.quantity ? money(line.unitCost) : '—'}</b>
            </div>
            {!editing && line.mode === 'new' && !line.product && (
              <div className="new-product-inline">
                <div className="row">
                  <b>Producto nuevo</b>
                  <button
                    type="button"
                    className="textbutton"
                    onClick={() => updateLine(index, { mode: 'existing' })}
                  >
                    Elegir existente
                  </button>
                </div>
                <label>
                  Ganancia deseada sobre el costo (%)
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]+([.,][0-9]{1,6})?"
                    autoComplete="off"
                    value={line.saleMargin}
                    onChange={(event) => updateLine(index, { saleMargin: event.target.value })}
                    required
                  />
                  <small>
                    Inicia en 30%. El precio sugerido añade este porcentaje al costo por pieza.
                  </small>
                </label>
                <label>
                  Precio de venta por pieza ($)
                  <input
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]+([.,][0-9]{1,2})?"
                    autoComplete="off"
                    value={line.salePrice}
                    onFocus={(event) => {
                      if (!line.salePriceTouched) event.currentTarget.select();
                    }}
                    onChange={(event) =>
                      updateLine(index, {
                        salePrice: event.target.value,
                        salePriceTouched: true,
                      })
                    }
                    required
                  />
                  <small>
                    Escribe las cifras seguidas: 1, luego 2 para formar 12. Puedes añadir centavos
                    con punto o coma.
                  </small>
                </label>
                {String(line.salePrice ?? '').trim() && (
                  <p className="hint" aria-live="polite">
                    Precio reconocido: {recognizedSalePrice(line.salePrice)}
                  </p>
                )}
                <div className="row line">
                  <span>
                    Precio sugerido por pieza
                    {line.quantity && line.lineTotal
                      ? ` · costo ${money(line.unitCost)} + ${line.saleMargin}%`
                      : ''}
                  </span>
                  <b>{saleSuggestion ? money(saleSuggestion) : '—'}</b>
                </div>
                {line.salePriceTouched && saleSuggestion > 0 && (
                  <button
                    type="button"
                    className="textbutton"
                    onClick={() =>
                      updateLine(index, {
                        salePrice: (saleSuggestion / 100).toFixed(2),
                        salePriceTouched: false,
                      })
                    }
                  >
                    Volver al sugerido: {money(saleSuggestion)}
                  </button>
                )}
              </div>
            )}
            {!editing && line.mode === 'existing' && line.product && (
              <label className="checkline">
                <input
                  type="checkbox"
                  checked={line.updateCost}
                  onChange={(event) => updateLine(index, { updateCost: event.target.checked })}
                />
                Actualizar el costo por pieza del producto
              </label>
            )}
            {!editing && line.mode === 'existing' && line.product && (
              <div className="existing-price-choice">
                <div className="row line">
                  <span>Precio de venta guardado</span>
                  <b>{money(line.product.price)}</b>
                </div>
                <p className="hint">¿Quieres conservar este precio o cambiarlo para esta compra?</p>
                <div className="segments" role="group" aria-label={`Precio de ${line.product.name}`}>
                  <button
                    type="button"
                    aria-pressed={line.salePriceAction !== 'change'}
                    className={line.salePriceAction !== 'change' ? 'selected' : ''}
                    onClick={() =>
                      updateLine(index, {
                        salePriceAction: 'keep',
                        salePrice: '',
                        salePriceTouched: false,
                      })
                    }
                  >
                    Conservar {money(line.product.price)}
                  </button>
                  <button
                    type="button"
                    aria-pressed={line.salePriceAction === 'change'}
                    className={line.salePriceAction === 'change' ? 'selected' : ''}
                    onClick={() =>
                      updateLine(index, {
                        salePriceAction: 'change',
                        salePriceTouched: false,
                      })
                    }
                  >
                    Cambiar precio
                  </button>
                </div>
                {line.salePriceAction === 'change' && (
                  <>
                    <label>
                      Ganancia deseada sobre el costo (%)
                      <input
                        type="text"
                        inputMode="decimal"
                        pattern="[0-9]+([.,][0-9]{1,6})?"
                        autoComplete="off"
                        value={line.saleMargin}
                        onChange={(event) => updateLine(index, { saleMargin: event.target.value })}
                        required
                      />
                      <small>Se sugiere un precio con 30% sobre el nuevo costo por pieza.</small>
                    </label>
                    <label>
                      Precio de venta por pieza ($)
                      <input
                        type="text"
                        inputMode="decimal"
                        pattern="[0-9]+([.,][0-9]{1,2})?"
                        autoComplete="off"
                        value={line.salePrice}
                        onFocus={(event) => {
                          if (!line.salePriceTouched) event.currentTarget.select();
                        }}
                        onChange={(event) =>
                          updateLine(index, {
                            salePrice: event.target.value,
                            salePriceTouched: true,
                          })
                        }
                        required
                      />
                    </label>
                    {String(line.salePrice ?? '').trim() && (
                      <p className="hint" aria-live="polite">
                        Precio reconocido: {recognizedSalePrice(line.salePrice)}
                      </p>
                    )}
                    <div className="row line">
                      <span>Precio sugerido por pieza</span>
                      <b>{saleSuggestion ? money(saleSuggestion) : '—'}</b>
                    </div>
                    {line.salePriceTouched && saleSuggestion > 0 && (
                      <button
                        type="button"
                        className="textbutton"
                        onClick={() =>
                          updateLine(index, {
                            salePrice: (saleSuggestion / 100).toFixed(2),
                            salePriceTouched: false,
                          })
                        }
                      >
                        Usar precio sugerido {money(saleSuggestion)}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {!editing && lineReady && (
              <button
                type="button"
                className="outline full confirm-reinvestment-line"
                onClick={() => updateLine(index, { confirmed: true })}
              >
                Confirmar producto
              </button>
            )}
              </>
            )}
          </section>
        );
      })}

      <section className="reinvestment-summary" aria-live="polite">
        <div className="row">
          <span>Total de la compra</span>
          <b>{money(total)}</b>
        </div>
        <div className="row">
          <span>Registrado en productos</span>
          <b>{money(allocated)}</b>
        </div>
        <div className="row remaining-row">
          <span>{remaining >= 0 ? 'Falta por asignar' : 'Excede el monto'}</span>
          <b>{money(Math.abs(remaining))}</b>
        </div>
        {duplicateProducts && (
          <p className="warning">
            Un producto aparece más de una vez. Combina sus piezas en un solo renglón.
          </p>
        )}
        {duplicateNames && (
          <p className="warning">Hay nombres de productos repetidos en la lista.</p>
        )}
        {available !== null && total > available && (
          <p className="warning">
            El total supera en {money(total - available)} el disponible calculado. Si pagaste con
            dinero adicional, puedes continuar; esta advertencia no impide guardar la reinversión.
          </p>
        )}
      </section>

      {!editing && (
        <label>
          ¿De dónde salió el dinero?
          <select value={method} onChange={(event) => setMethod(event.target.value)}>
            <option value="cash">Efectivo de caja</option>
            <option value="transfer">Transferencia / cuenta bancaria</option>
          </select>
        </label>
      )}

      <details className="reinvestment-review">
        <summary>Revisar antes de guardar</summary>
        <div>
          {allocations.map((line) => (
            <div className="row line" key={line.lineId}>
              <span>
                {line.name || 'Producto sin elegir'} · {line.quantity} piezas
              </span>
              <b>{money(line.lineTotal)}</b>
            </div>
          ))}
          <div className="row">
            <strong>Total</strong>
            <strong>{money(allocated)}</strong>
          </div>
        </div>
      </details>
      <label className="checkline">
        <input
          type="checkbox"
          checked={reviewed}
          onChange={(event) => setReviewed(event.target.checked)}
        />
        Confirmo que revisé productos, piezas y costos
      </label>
      <button className="primary full" disabled={busy || !valid || !reviewed}>
        {busy
          ? 'Guardando…'
          : editing
            ? 'Guardar corrección'
            : 'Registrar reinversión e inventario'}
      </button>
    </form>
  );
}
