import React, { useState } from 'react';
import { cents, money, uid } from './domain.js';
import { businessSummary, financeData } from './finance.js';
import { cashSummary } from './cashbox.js';
import { date } from './HistoryList';

export default function Finance({ data, busy, onOpen, onGo }) {
  const summary = businessSummary(data),
    ledger = financeData(data),
    cash = cashSummary(data),
    currentFunds =
      cash.expected === null || cash.unknown > 0 || !cash.lastTransferCount
        ? null
        : cash.expected + cash.transferNet,
    investable = currentFunds === null ? null : Math.max(0, currentFunds - summary.available),
    ownerFundsShortfall =
      currentFunds === null ? null : Math.max(0, summary.available - currentFunds);
  const entries = [
    ...ledger.withdrawals.map((w) => ({
      ...w,
      label: 'Retiro personal',
      detail: w.destination === 'cash' ? 'Efectivo' : 'Tarjeta / cuenta bancaria',
    })),
    ...ledger.movements.map((m) => ({
      ...m,
      amount: m.correctedAmount ?? m.amount,
      label: m.kind === 'expense' ? 'Gasto del negocio' : 'Reinversión de mercancía',
      detail:
        m.method === 'cash'
          ? 'Pagado en efectivo'
          : m.method === 'transfer'
            ? 'Pagado por transferencia'
            : 'Método histórico no registrado',
    })),
    ...(ledger.consumptions || []).map((c) => ({
      ...c,
      label: 'Consumo personal de mercancía',
      detail: 'Descontado al costo; no sale efectivo',
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const latestReinvestment = [...ledger.movements]
    .filter((movement) => movement.kind === 'reinvestment')
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))[0];
  return (
    <>
      <div className="finance-overview">
        <section className="panel finance-metric">
          <small>GANANCIA PENDIENTE DE RETIRO</small>
          <strong className="mint">{money(summary.available)}</strong>
        </section>
        <section className="panel finance-metric">
          <small>DINERO REGISTRADO EN CAJA</small>
          <strong>{currentFunds === null ? 'Sin conteo' : money(currentFunds)}</strong>
          <span>Efectivo + transferencia</span>
        </section>
        <section className="panel finance-metric">
          <small>LIBRE PARA REINVERTIR</small>
          <strong className="mint">{investable === null ? 'Sin conteo' : money(investable)}</strong>
        </section>
      </div>
      <section className="banner finance-balance">
        <p>
          Tu ganancia se acumula hasta que registres un retiro para ti. El consumo personal ya se
          descuenta al costo de compra.
        </p>
        <button
          className="green"
          disabled={busy || !summary.available}
          onClick={() => onOpen({ type: 'withdraw', operationId: uid() })}
        >
          Retirar para mi Economía
        </button>
      </section>
      <details className="panel finance-calculation owner-profit-breakdown">
        <summary>Ver cálculo de ganancia pendiente</summary>
        <div className="row line">
          <span>Ganancia cobrada de tus ventas</span>
          <b>{money(summary.collectedProfit)}</b>
        </div>
        <div className="row line">
          <span>Menos gastos del negocio</span>
          <b>−{money(summary.expenses)}</b>
        </div>
        <div className="row line">
          <span>Menos retiros para ti</span>
          <b>−{money(summary.withdrawn)}</b>
        </div>
        <div className="row line">
          <span>Menos consumo personal (al costo)</span>
          <b>−{money(summary.personalConsumption)}</b>
        </div>
        <div className="row account-charge-total">
          <strong>Ganancia pendiente de retiro</strong>
          <strong>{money(summary.available)}</strong>
        </div>
        <p>
          Registrar consumo descuenta su costo de esta ganancia y del inventario. No borra ventas,
          ni modifica la ganancia bruta histórica.
        </p>
      </details>
      <section className="panel consumption-shortcut">
        <span className="consumption-icon" aria-hidden="true">
          ◇
        </span>
        <div>
          <h2>Consumo personal</h2>
          <p>Anota la mercancía que tomas para ti.</p>
        </div>
        <button
          className="primary"
          disabled={busy}
          onClick={() => onOpen({ type: 'consumption', operationId: uid() })}
        >
          Registrar consumo
        </button>
      </section>
      <div className="cards">
        <section className="panel investment-balance">
          <h2>Reinversión de mercancía</h2>
          <p>Registra la compra aquí y el inventario se actualizará automáticamente.</p>
          {ownerFundsShortfall > 0 && (
            <p className="warning">
              El apartado para ti supera el dinero contado por {money(ownerFundsShortfall)}. No hay
              efectivo libre para invertir ahora, pero tu ganancia acumulada se conserva.
            </p>
          )}
          {currentFunds === null && (
            <p className="hint">Un conteo de caja permite estimar mejor cuánto queda libre.</p>
          )}
          <div className="row line">
            <span>Total registrado como reinversión</span>
            <b>{money(summary.reinvested)}</b>
          </div>
          <button
            className="primary full"
            disabled={busy}
            onClick={() =>
              onOpen({ type: 'reinvestment', operationId: uid(), available: investable })
            }
          >
            ＋ Registrar reinversión e inventario
          </button>
          {currentFunds === null && (
            <button className="outline full" disabled={busy} onClick={() => onGo?.('caja')}>
              Contar efectivo y tarjeta
            </button>
          )}
          <details className="finance-calculation">
            <summary>Cómo se calcula el disponible</summary>
            <p>
              Efectivo y transferencia contados, menos la ganancia acumulada para ti. Una compra de
              mercancía baja el fondo libre del negocio, pero no tu apartado personal.
            </p>
            {currentFunds !== null && (
              <>
                <div className="row line">
                  <span>Dinero contado en caja + tarjeta</span>
                  <b>{money(currentFunds)}</b>
                </div>
                <div className="row line">
                  <span>Apartado para ti, pendiente de retiro</span>
                  <b>{money(summary.available)}</b>
                </div>
              </>
            )}
          </details>
          <button
            className="outline full"
            disabled={busy}
            onClick={() =>
              onOpen({ type: 'businessMovement', kind: 'expense', operationId: uid() })
            }
          >
            ＋ Registrar gasto del negocio
          </button>
        </section>
        <details className="panel finance-reserve">
          <summary>Reserva contable pendiente de recuperar · {money(summary.reserve)}</summary>
          <p>
            Este cálculo no es efectivo ni dinero libre para comprar. Muestra costos de mercancía y
            ventas sin costo confirmado que siguen dentro del negocio, después de descontar las
            compras para resurtir registradas. No se suma ni se resta otra vez al disponible para
            invertir.
          </p>
          {summary.uncosted > 0 && (
            <p className="warning">
              Hay {money(summary.uncosted)} cobrados sin costo confirmado o con costo estimado. Se
              mantienen dentro del negocio y no se habilitan como ganancia para retirar. Este total
              es distinto de la reserva contable.
            </p>
          )}
        </details>
        <section className="panel">
          <small>GANANCIA BRUTA HISTÓRICA CONFIRMADA</small>
          <h2 className="big">{money(summary.gross)}</h2>
          <p>Incluye fiados aún no cobrados. Esta cifra no se pone en cero al retirar.</p>
          <div className="row line">
            <span>Ganancia proporcional ya cobrada</span>
            <b>{money(summary.collectedProfit)}</b>
          </div>
          <div className="row line">
            <span>Gastos registrados</span>
            <b>{money(summary.expenses)}</b>
          </div>
          <div className="row line">
            <span>Ya retirado para ti</span>
            <b className="pink">{money(summary.withdrawn)}</b>
          </div>
          <div className="row line">
            <span>Mercancía consumida por ti (costo)</span>
            <b>{money(summary.personalConsumption)}</b>
          </div>
        </section>
      </div>
      {summary.shortfall > 0 && (
        <p className="warning">
          Hay {money(summary.shortfall)} pendientes de recuperar por pérdidas o movimientos del
          negocio. El disponible permanecerá en cero hasta cubrirlos.
        </p>
      )}
      <section className="panel">
        <div className="row">
          <h2>Historial del negocio</h2>
          <span className="pill">{entries.length} movimientos</span>
        </div>
        {!entries.length && (
          <p className="empty">Aquí quedarán tus retiros, gastos y usos de reinversión.</p>
        )}
        {entries.map((entry) => (
          <details className="receipt" key={entry.id}>
            <summary>
              <span className="dot" />
              <span className="receipt-label">
                <b>{entry.label}</b>
                <small>{date(entry.at)}</small>
              </span>
              <strong className="pink">{money(entry.amount)}</strong>
              <span>⌄</span>
            </summary>
            <div className="receipt-body">
              {entry.detail && (
                <p>
                  {entry.detail}
                  {entry.source === 'dulceria' ? ' · Disponible para importar en Economía' : ''}
                </p>
              )}
              {entry.items?.map((i) => (
                <p key={i.product}>
                  {entry.purchaseVersion === 1
                    ? i.purchaseUnit === 'pieces'
                      ? `${i.name} · ${i.qty} piezas sueltas · ${money(i.total)} · costo/pieza ${money(i.cost)}`
                      : `${i.name} · ${i.packages} caja(s) × ${i.piecesPerPackage} = ${i.qty} piezas · ${money(i.total)} · costo/pieza ${money(i.cost)}`
                    : `${i.name} × ${i.qty} · costo ${money(i.cost * i.qty)}`}
                </p>
              ))}
              {entry.id === latestReinvestment?.id && entry.purchaseVersion === 1 && (
                <button
                  className="outline"
                  type="button"
                  onClick={() => onOpen({ type: 'correctReinvestment', movement: entry })}
                >
                  Corregir última compra
                </button>
              )}
              {entry.note && <p>{entry.note}</p>}
              <small>Identificador: {entry.id}</small>
            </div>
          </details>
        ))}
      </section>
    </>
  );
}

export function WithdrawalForm({ data, busy, onConfirm }) {
  const available = businessSummary(data).available;
  const [value, setValue] = useState((available / 100).toFixed(2)),
    [destination, setDestination] = useState('cash');
  let amount = 0;
  try {
    amount = cents(value);
  } catch {}
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget));
        if (amount > 0 && amount <= available) onConfirm({ amount, destination, note: f.note });
      }}
    >
      <p>
        Apartado para ti: <b className="mint">{money(available)}</b>
      </p>
      <p className="hint">
        Parte de esta ganancia puede estar invertida en mercancía. Registra solo el dinero que
        realmente vas a separar para ti y revisa que esté disponible en caja o en tu cuenta.
      </p>
      <label>
        Importe que retiras ($)
        <input
          name="amount"
          type="number"
          inputMode="decimal"
          min="0.01"
          max={available / 100}
          step="0.01"
          required
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="outline full"
        onClick={() => setValue((available / 100).toFixed(2))}
      >
        Retirar toda la ganancia disponible
      </button>
      <label>
        ¿Dónde queda tu dinero personal?
        <select value={destination} onChange={(e) => setDestination(e.target.value)}>
          <option value="cash">Efectivo</option>
          <option value="bank">Tarjeta / cuenta bancaria</option>
        </select>
      </label>
      <label>
        Nota (opcional)
        <input name="note" maxLength={500} placeholder="Ej. Retiro de mi ganancia de la semana" />
      </label>
      <div className="change" aria-live="polite">
        <small>APARTADO PARA MÍ DESPUÉS DEL RETIRO</small>
        <strong>{money(Math.max(0, available - amount))}</strong>
      </div>
      <p className="hint">
        El retiro se guardará localmente. Abre Economía en este mismo navegador para que incorpore
        el ingreso una sola vez. Esto no realiza una transferencia bancaria.
      </p>
      <label className="checkline">
        <input type="checkbox" required />
        Confirmo que estoy separando este dinero para uso personal.
      </label>
      <button className="green full" disabled={busy || amount <= 0 || amount > available}>
        Confirmar retiro de {money(amount)}
      </button>
    </form>
  );
}
export function BusinessMovementForm({ kind, busy, onConfirm }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget));
        onConfirm({ amount: f.amount, note: f.note, method: f.method, kind: 'expense' });
      }}
    >
      <p>
        Registra un gasto operativo ya pagado, por ejemplo transporte o bolsas. Reducirá tu ganancia
        disponible.
      </p>
      <label>
        Importe pagado ($)
        <input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required />
      </label>
      <label>
        Concepto
        <input name="note" maxLength={500} required placeholder="Ej. Transporte de mercancía" />
      </label>
      <label>
        ¿De dónde salió el dinero?
        <select name="method">
          <option value="cash">Efectivo de la caja</option>
          <option value="transfer">Transferencia / cuenta bancaria</option>
        </select>
      </label>
      <p className="hint">
        El movimiento queda en el historial y no modifica existencias. Registra las compras de
        mercancía en el apartado de reinversión.
      </p>
      <button className="primary full" disabled={busy}>
        Guardar gasto
      </button>
    </form>
  );
}
