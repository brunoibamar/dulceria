import React, { useState } from 'react';
import { money, normalize } from './domain.js';

export default function AccountPicker({ people, balances, value, onChange, busy, amount = 0 }) {
  const [query, setQuery] = useState('');
  const matches = people
    .filter((person) => normalize(`${person.name} ${person.phone}`).includes(normalize(query)))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const selected = people.find((person) => person.id === value);
  const balance = selected ? balances.get(selected.id) || 0 : 0,
    projected = balance + amount;

  return (
    <section className="account-picker" aria-label="Seleccionar cuenta de cliente">
      <label>
        Buscar por nombre o teléfono
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Escribe para encontrar una cuenta"
          autoComplete="off"
        />
      </label>
      <input type="hidden" name="person" value={value} required />
      {selected && (
        <>
          <p className="account-selection" aria-live="polite">
            <span className="account-avatar">{selected.name.slice(0, 2).toUpperCase()}</span>
            <span>
              <b>{selected.name}</b>
              <small>
                {balances.get(selected.id) > 0
                  ? `Debe ${money(balances.get(selected.id))}`
                  : balances.get(selected.id) < 0
                    ? `A favor ${money(-balances.get(selected.id))}`
                    : 'Al corriente'}
              </small>
            </span>
            <span className="account-selected-label">Seleccionada</span>
          </p>
          <section className="account-charge-preview" aria-live="polite">
            <div className="row">
              <span>{balance < 0 ? 'Saldo a favor anterior' : 'Saldo que debe'}</span>
              <b>{money(Math.abs(balance))}</b>
            </div>
            <div className="row">
              <span>Nuevo cargo</span>
              <b>{money(amount)}</b>
            </div>
            <div className="row account-charge-total">
              <span>
                {projected > 0
                  ? 'Total que deberá'
                  : projected < 0
                    ? 'Saldo a favor después de esta compra'
                    : 'Quedará al corriente'}
              </span>
              <b>{money(Math.abs(projected))}</b>
            </div>
          </section>
        </>
      )}
      <div className="account-results" role="listbox" aria-label="Cuentas disponibles">
        {matches.map((person) => {
          const amount = balances.get(person.id) || 0;
          const active = person.id === value;
          return (
            <button
              key={person.id}
              type="button"
              role="option"
              aria-selected={active}
              className={`account-option${active ? ' selected' : ''}`}
              disabled={busy}
              onClick={() => onChange(person.id)}
            >
              <span className="account-avatar">{person.name.slice(0, 2).toUpperCase()}</span>
              <span className="account-option-name">
                <b>{person.name}</b>
                {person.phone && <small>{person.phone}</small>}
              </span>
              <span className={`account-balance${amount > 0 ? ' owed' : ''}`}>
                {amount > 0
                  ? `Debe ${money(amount)}`
                  : amount < 0
                    ? `A favor ${money(-amount)}`
                    : 'Al corriente'}
              </span>
            </button>
          );
        })}
        {!matches.length && (
          <p className="account-empty">
            {query.trim()
              ? 'No encontramos una cuenta con ese nombre o teléfono.'
              : 'No hay cuentas activas para seleccionar.'}
          </p>
        )}
      </div>
    </section>
  );
}
