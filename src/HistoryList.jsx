import React, { useState } from 'react';
import { money } from './domain.js';
export const date = (value) =>
  new Date(value).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
export default function HistoryList({ entries, products, limit = 20, onVoid }) {
  const [count, setCount] = useState(limit);
  return (
    <>
      {!entries.length && <p className="empty">No hay movimientos en esta vista.</p>}
      {entries.slice(0, count).map((s) => (
        <details className="receipt" key={s.id}>
          <summary>
            <span className={['Abono', 'Saldo a favor'].includes(s.kind) ? 'dot greenbg' : 'dot'} />
            <span className="receipt-label">
              <b>{s.label || s.kind}</b>
              <small>
                {s.voided ? 'Venta anulada' : s.kind} · {date(s.at)}
              </small>
            </span>
            <strong className={['Abono', 'Saldo a favor'].includes(s.kind) ? 'mint' : 'pink'}>
              {money(s.total)}
            </strong>
            <span aria-hidden="true">⌄</span>
          </summary>
          <div className="receipt-body">
            <p>
              {s.kind === 'Saldo a favor'
                ? 'Dinero recibido y guardado en la cuenta para compras futuras'
                : s.kind === 'Cargo'
                ? 'Venta fiada'
                : s.method === 'transfer'
                  ? 'Pago por transferencia'
                  : s.method === 'cash' || s.received !== undefined
                    ? 'Pago en efectivo'
                    : 'Método no registrado (histórico)'}
            </p>
            {s.items?.length
              ? s.items.map((i) => (
                  <div className="row line" key={i.product}>
                    <span>
                      {i.name || products.find((p) => p.id === i.product)?.name} × {i.qty}
                      <small>{money(i.price)} por pieza</small>
                    </span>
                    <b>{money(i.price * i.qty)}</b>
                  </div>
                ))
              : s.note && <p className="expression-note">{s.note}</p>}
            {s.received !== undefined && (
              <p>
                Recibido: {money(s.received)} · Cambio: {money(s.change)}
              </p>
            )}
            {s.credit > 0 && s.kind !== 'Saldo a favor' && (
              <p>Saldo a favor guardado: {money(s.credit)}</p>
            )}
            {s.voided && (
              <p>
                Anulada el {date(s.voided.at)} · {s.voided.note}
              </p>
            )}
            {onVoid && !['Abono', 'Saldo a favor'].includes(s.kind) && !s.voided && (
              <button className="outline" onClick={() => onVoid(s.id)}>
                Anular venta
              </button>
            )}
            <small>Registro local · {s.id.slice(0, 8)}</small>
          </div>
        </details>
      ))}
      {entries.length > count && (
        <button className="outline full" onClick={() => setCount((n) => n + limit)}>
          Ver más movimientos ({entries.length - count} pendientes)
        </button>
      )}
    </>
  );
}
