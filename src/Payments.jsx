import CustomerPicker from './CustomerPicker.jsx';
import React, { useState } from 'react';
import Calculator from './Calculator';
import { balance, cashChange, cents, money, sum, uid } from './domain.js';
export function CashPayment({ total, busy, onConfirm, people = [] }) {
  const [received, setReceived] = useState((total / 100).toFixed(2));
  const [method, setMethod] = useState('cash');
  const [showAmounts, setShowAmounts] = useState(false);
  const [onAccount, setOnAccount] = useState(false);
  const amounts = [10, 20, 50, 100, 200, 500, 1000].filter((n) => n * 100 > total).slice(0, 3);
  const [buyer, setBuyer] = useState({});
  const hasBuyer = buyer.customer || buyer.newCustomerName?.trim();
  let cash = null;
  try {
    cash = cashChange(total, received);
  } catch {}
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (hasBuyer && (onAccount || method === 'transfer' || cash))
          onConfirm(onAccount ? null : method === 'cash' ? cash.received : null, method, {
            ...buyer,
            onAccount,
          });
      }}
    >
      <p>Total a cobrar</p>
      <h2 className="big mint">{money(total)}</h2>
      <label className="checkline">
        <input
          type="checkbox"
          checked={onAccount}
          onChange={(e) => setOnAccount(e.target.checked)}
        />
        Agregar esta compra a su cuenta (sumar a su saldo pendiente)
      </label>
      {!onAccount && (
        <div className="segments" role="group" aria-label="Método de pago">
          <button
            type="button"
            aria-pressed={method === 'cash'}
            className={method === 'cash' ? 'selected' : ''}
            onClick={() => setMethod('cash')}
          >
            Efectivo
          </button>
          <button
            type="button"
            aria-pressed={method === 'transfer'}
            className={method === 'transfer' ? 'selected' : ''}
            onClick={() => setMethod('transfer')}
          >
            Transferencia
          </button>
        </div>
      )}
      {onAccount ? (
        <p className="warning">
          La compra se sumará a la cuenta del cliente. No se registrará como cobrada.
        </p>
      ) : method === 'cash' ? (
        <>
          <label>
            Efectivo recibido ($)
            <input
              type="number"
              inputMode="decimal"
              min={total / 100}
              step="0.01"
              required
              value={received}
              onChange={(e) => setReceived(e.target.value)}
            />
          </label>
          <div className="quick-amounts">
            <button type="button" onClick={() => setReceived((total / 100).toFixed(2))}>
              Exacto
            </button>
            {amounts.length > 0 && (
              <button
                type="button"
                aria-expanded={showAmounts}
                aria-controls="cash-suggestions"
                onClick={() => setShowAmounts((v) => !v)}
              >
                Elegir importe
              </button>
            )}
          </div>
          <div className="quick-amounts" id="cash-suggestions" hidden={!showAmounts}>
            {showAmounts &&
              amounts.map((n) => (
                <button type="button" key={n} onClick={() => setReceived(String(n))}>
                  ${n}
                </button>
              ))}
          </div>
          <div className="change" aria-live="polite">
            <small>CAMBIO A ENTREGAR</small>
            <strong>{cash ? money(cash.change) : 'El importe no alcanza'}</strong>
          </div>
        </>
      ) : (
        <p className="warning">
          Confirma que recibiste la transferencia en tu cuenta. No entra dinero a la caja física ni
          hay cambio.
        </p>
      )}
      <CustomerPicker people={people} value={buyer} onChange={setBuyer} busy={busy} />
      <p className="hint">
        {onAccount
          ? 'La deuda se suma a los cargos anteriores. Podrás registrar el pago desde Deudores.'
          : 'Confirma solo cuando recibas el dinero. Es un registro manual, no un cobro con tarjeta.'}
      </p>
      <button
        type="submit"
        className="green full"
        disabled={busy || !hasBuyer || (!onAccount && method === 'cash' && !cash)}
      >
        {busy ? 'Guardando…' : onAccount ? 'Agregar compra a la cuenta' : 'Confirmar cobro'}
      </button>
    </form>
  );
}
export function DirectCharge({ person, busy, onConfirm }) {
  const [expression, setExpression] = useState(''),
    [operationId] = useState(uid);
  let total = 0;
  try {
    total = sum(expression);
  } catch {}
  return (
    <>
      <p>
        Nuevo cargo a <b>{person.name}</b>. Esta suma es independiente de tu venta abierta.
      </p>
      <Calculator value={expression} onChange={setExpression} compact />
      <button
        type="button"
        className="primary full"
        disabled={busy || !total}
        onClick={() => onConfirm(expression, operationId)}
      >
        Agregar {money(total)} a {person.name}
      </button>
    </>
  );
}
export function AccountCreditForm({ person, currentBalance, busy, onConfirm }) {
  const [value, setValue] = useState('');
  const [method, setMethod] = useState('cash');
  let amount = 0;
  try {
    amount = cents(value);
  } catch {}
  const nextBalance = currentBalance - amount;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (amount > 0) onConfirm(amount, method);
      }}
    >
      <p>
        Registra el dinero que ya recibiste y que la persona dejó para sus próximas compras. No se
        anula ni se vuelve a registrar la venta.
      </p>
      <label>
        Importe que quedará a favor ($)
        <input
          type="text"
          inputMode="decimal"
          pattern="[0-9]+([.,][0-9]{1,2})?"
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          required
        />
      </label>
      <label>
        ¿Dónde recibiste el dinero?
        <select value={method} onChange={(event) => setMethod(event.target.value)}>
          <option value="cash">Efectivo</option>
          <option value="transfer">Transferencia</option>
        </select>
      </label>
      <p className="hint" aria-live="polite">
        {nextBalance > 0
          ? `Después de registrar este importe, todavía deberá ${money(nextBalance)}.`
          : nextBalance < 0
            ? `Saldo a favor después del registro: ${money(-nextBalance)}.`
            : 'La cuenta quedará al corriente.'}
      </p>
      <button className="green full" disabled={busy || amount <= 0}>
        {busy ? 'Guardando…' : 'Guardar saldo a favor'}
      </button>
    </form>
  );
}
export function PaymentForm({ person, data, busy, onConfirm }) {
  const owed = balance(data, person.id),
    [value, setValue] = useState('');
  const [method, setMethod] = useState('cash'),
    [received, setReceived] = useState(''),
    [keepChange, setKeepChange] = useState(false);
  let parsed = 0;
  try {
    parsed = cents(value);
  } catch {}
  let cash = null;
  try {
    if (method === 'cash' && parsed > 0) cash = cashChange(parsed, received);
  } catch {}
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (parsed > 0 && parsed <= owed && (method === 'transfer' || cash))
          onConfirm(parsed, method, { received: cash?.received, keepChange });
      }}
    >
      <p>{person.name}</p>
      <small>SALDO PENDIENTE</small>
      <h2 className="big pink">{money(owed)}</h2>
      <p className="hint">
        Indica cuánto abonas a la deuda y, si paga en efectivo, cuánto dinero te entregó.
      </p>
      <label>
        Método del abono
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">Efectivo</option>
          <option value="transfer">Transferencia</option>
        </select>
      </label>
      <label>
        Importe del abono ($)
        <input
          type="number"
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          min="0.01"
          max={owed / 100}
          step="0.01"
          required
        />
      </label>
      {method === 'cash' && (
        <>
          <label>
            Efectivo recibido ($)
            <input
              type="number"
              inputMode="decimal"
              min={parsed / 100 || 0.01}
              step="0.01"
              value={received}
              onChange={(e) => setReceived(e.target.value)}
              placeholder="Escribe cuánto te entregó"
              required
            />
          </label>
          {cash && (
            <>
              <div className="change" aria-live="polite">
                <small>
                  {keepChange ? 'CAMBIO QUE SE GUARDA A SU FAVOR' : 'CAMBIO A ENTREGAR'}
                </small>
                <strong>{money(cash.change)}</strong>
              </div>
              {cash.change > 0 && (
                <label className="checkline">
                  <input
                    type="checkbox"
                    checked={keepChange}
                    onChange={(e) => setKeepChange(e.target.checked)}
                  />
                  Dejar ese cambio como saldo a favor para compras futuras
                </label>
              )}
            </>
          )}
        </>
      )}
      {method === 'transfer' && (
        <p className="hint">
          Registra solo el importe que recibiste por transferencia; no hay cambio.
        </p>
      )}
      <button
        type="button"
        className="outline full"
        onClick={() => setValue((owed / 100).toFixed(2))}
      >
        Liquidar saldo completo
      </button>
      <p className="hint" aria-live="polite">
        Saldo después del abono:{' '}
        {money(Math.max(0, owed - parsed - (keepChange ? cash?.change || 0 : 0)))}
        {keepChange && cash?.change > 0 && owed - parsed - cash.change < 0
          ? ` · A favor: ${money(-(owed - parsed - cash.change))}`
          : ''}
      </p>
      <button
        className="green full"
        disabled={busy || parsed <= 0 || parsed > owed || (method === 'cash' && !cash)}
      >
        Confirmar abono
      </button>
    </form>
  );
}
