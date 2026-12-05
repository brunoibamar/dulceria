// Monetary allocation only; no network, bank transfer or external app is invoked here.
const real = (item) => !item.costStatus || item.costStatus === 'real';
export const financeData = (data) => data.finance || { version: 1, withdrawals: [], movements: [] };
export function businessSummary(data) {
  const sales = data.sales.filter((s) => !s.voided);
  const collectedBySale = new Map(sales.map((s) => [s.id, s.person ? 0 : s.total]));
  const events = [];
  for (const sale of sales.sort((a, b) => a.at.localeCompare(b.at))) {
    if (sale.person) events.push({ at: sale.at, kind: 'sale', entry: sale });
  }
  for (const payment of data.payments)
    events.push({ at: payment.at, kind: 'payment', entry: payment });
  events.sort(
    (a, b) =>
      a.at.localeCompare(b.at) ||
      (a.kind === b.kind ? 0 : a.kind === 'sale' ? -1 : 1) ||
      a.entry.id.localeCompare(b.entry.id)
  );
  const accounts = new Map();
  for (const event of events) {
    const entry = event.entry;
    let account = accounts.get(entry.person);
    if (!account) {
      account = { sales: [], credit: 0 };
      accounts.set(entry.person, account);
    }
    if (event.kind === 'sale') {
      account.sales.push(entry);
      const allocation = Math.min(account.credit, entry.total);
      collectedBySale.set(entry.id, allocation);
      account.credit -= allocation;
    } else {
      let left = entry.applied ?? entry.amount;
      for (const sale of account.sales) {
        const allocation = Math.min(left, sale.total - collectedBySale.get(sale.id));
        collectedBySale.set(sale.id, collectedBySale.get(sale.id) + allocation);
        left -= allocation;
        if (!left) break;
      }
      // Any extra cash remains as customer credit and is recognized only when used on a later sale.
      account.credit += Math.max(0, entry.amount - (entry.applied ?? entry.amount)) + left;
    }
  }
  const base = data.carryover?.finance;
  let collected = base?.collected || 0,
    gross = base?.gross || 0,
    collectedProfit = base?.collectedProfit || 0,
    uncosted = base?.uncosted || 0;
  for (const sale of sales) {
    const received = collectedBySale.get(sale.id),
      margin = sale.items.reduce((n, i) => n + (real(i) ? (i.price - i.cost) * i.qty : 0), 0);
    gross += margin;
    collected += received;
    // Round down, never releasing a fraction of a cent as spendable profit.
    const numerator = BigInt(margin) * BigInt(received),
      divisor = BigInt(sale.total);
    collectedProfit += Number(
      numerator >= 0n ? numerator / divisor : -((-numerator + divisor - 1n) / divisor)
    );
    const unknown = sale.items.length
      ? sale.items.filter((i) => !real(i)).reduce((n, i) => n + i.price * i.qty, 0)
      : sale.total;
    uncosted += Number((BigInt(unknown) * BigInt(received)) / divisor);
  }
  const ledger = financeData(data),
    expenses = ledger.movements
      .filter((m) => m.kind === 'expense')
      .reduce((n, m) => n + m.amount, base?.expenses || 0),
    reinvested = ledger.movements
      .filter((m) => m.kind === 'reinvestment')
      .reduce((n, m) => n + (m.correctedAmount ?? m.amount), base?.reinvested || 0),
    withdrawn = ledger.withdrawals.reduce((n, w) => n + w.amount, 0);
  const personalConsumption = (ledger.consumptions || []).reduce(
    (n, c) => n + c.amount,
    base?.personalConsumption || 0
  );
  const reserve = collected - collectedProfit + personalConsumption,
    reserveShortfall = Math.max(0, reinvested - reserve);
  // Reinvesting changes liquidity, not the profit still owed to the owner.
  // Derive this from the ledger so existing purchases and monthly carryovers also recover it.
  const net = collectedProfit - expenses - withdrawn - personalConsumption;
  return {
    gross,
    collected,
    collectedProfit,
    uncosted,
    expenses,
    reinvested,
    withdrawn,
    personalConsumption,
    reserve: Math.max(
      0,
      Math.min(collected - expenses - reinvested - withdrawn, reserve - reinvested)
    ),
    reserveShortfall,
    available: Math.max(0, net),
    shortfall: Math.max(0, -net),
    calculatedCash: collected - expenses - reinvested - withdrawn,
  };
}
export function recordWithdrawal(data, { id, at, amount, destination, note = '' }) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 10_000_000_000)
    throw Error('Indica un retiro mayor a cero.');
  if (!['cash', 'bank'].includes(destination))
    throw Error('Elige efectivo o tarjeta para el retiro.');
  const ledger = financeData(data);
  if (ledger.withdrawals.some((w) => w.id === id)) throw Error('Este retiro ya está registrado.');
  if (amount > businessSummary(data).available)
    throw Error('El retiro supera la ganancia disponible. Revisa el saldo actualizado.');
  data.finance = ledger;
  ledger.withdrawals.push({
    id,
    at,
    amount,
    destination,
    note: note.trim().slice(0, 500),
    source: 'dulceria',
    integrationVersion: 1,
    delivery: 'pending',
  });
  return data;
}
export function recordBusinessMovement(data, { id, at, amount, kind, note, method = 'cash' }) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 10_000_000_000)
    throw Error('Indica un importe mayor a cero.');
  if (!['expense', 'reinvestment'].includes(kind) || !note.trim())
    throw Error('Elige el tipo de movimiento y escribe su concepto.');
  const ledger = financeData(data);
  if (ledger.movements.some((m) => m.id === id)) throw Error('Este movimiento ya está registrado.');
  data.finance = ledger;
  if (!['cash', 'transfer'].includes(method)) throw Error('Elige de dónde salió el dinero.');
  ledger.movements.push({ id, at, amount, kind, method, note: note.trim().slice(0, 500) });
  return data;
}
export function validateFinance(data, usedIds) {
  if (data.finance === undefined) return;
  const f = data.finance;
  if (!f || f.version !== 1 || !Array.isArray(f.withdrawals) || !Array.isArray(f.movements))
    throw Error('Registro de ganancias incompatible.');
  if (f.consumptions !== undefined && !Array.isArray(f.consumptions))
    throw Error('Consumos inválidos.');
  for (const entry of [...f.withdrawals, ...f.movements, ...(f.consumptions || [])]) {
    if (
      !entry ||
      typeof entry.id !== 'string' ||
      !entry.id ||
      usedIds.has(entry.id) ||
      !Number.isSafeInteger(entry.amount) ||
      entry.amount <= 0 ||
      entry.amount > 10_000_000_000 ||
      typeof entry.at !== 'string' ||
      !Number.isFinite(Date.parse(entry.at)) ||
      typeof entry.note !== 'string'
    )
      throw Error('Movimiento de negocio inválido.');
    usedIds.add(entry.id);
  }
  for (const w of f.withdrawals)
    if (
      !['cash', 'bank'].includes(w.destination) ||
      w.source !== 'dulceria' ||
      w.integrationVersion !== 1 ||
      w.delivery !== 'pending'
    )
      throw Error('Retiro para Economía inválido.');
  for (const m of f.movements)
    if (
      !['expense', 'reinvestment'].includes(m.kind) ||
      !m.note.trim() ||
      (m.method !== undefined && !['cash', 'transfer'].includes(m.method))
    )
      throw Error('Gasto o reinversión inválidos.');
  for (const m of f.movements) {
    if (m.purchaseVersion === undefined) continue;
    const validItems = (items, amount) =>
      Array.isArray(items) &&
      items.length > 0 &&
      new Set(items.map((item) => item?.lineId)).size === items.length &&
      items.every(
        (item) =>
          item &&
          typeof item.lineId === 'string' &&
          item.lineId &&
          data.products.some((product) => product.id === item.product) &&
          typeof item.name === 'string' &&
          Number.isSafeInteger(item.qty) &&
          item.qty > 0 &&
          Number.isSafeInteger(item.packages) &&
          item.packages > 0 &&
          Number.isSafeInteger(item.piecesPerPackage) &&
          item.piecesPerPackage > 0 &&
          (item.purchaseUnit === undefined || ['pieces', 'packages'].includes(item.purchaseUnit)) &&
          item.qty === item.packages * item.piecesPerPackage &&
          Number.isSafeInteger(item.total) &&
          item.total > 0 &&
          item.total <= 10_000_000_000 &&
          Number.isSafeInteger(item.cost) &&
          item.cost >= 0 &&
          typeof item.updateCost === 'boolean' &&
          (item.previousCost === null ||
            item.previousCost === undefined ||
            (Number.isSafeInteger(item.previousCost) && item.previousCost >= 0)) &&
          (item.previousCostStatus === undefined ||
            ['real', 'estimated', 'unknown', 'new'].includes(item.previousCostStatus))
      ) &&
      items.reduce((sum, item) => sum + item.total, 0) === amount;
    if (
      m.kind !== 'reinvestment' ||
      m.purchaseVersion !== 1 ||
      !validItems(m.items, m.correctedAmount ?? m.amount) ||
      (m.correctedAmount !== undefined &&
        (!Number.isSafeInteger(m.correctedAmount) ||
          m.correctedAmount <= 0 ||
          m.correctedAmount > 10_000_000_000)) ||
      (m.corrections !== undefined &&
        (!Array.isArray(m.corrections) ||
          m.corrections.some(
            (correction) =>
              !correction ||
              typeof correction.id !== 'string' ||
              !correction.id ||
              usedIds.has(correction.id) ||
              !Number.isFinite(Date.parse(correction.at)) ||
              !Number.isSafeInteger(correction.previousAmount) ||
              correction.previousAmount <= 0 ||
              correction.previousAmount > 10_000_000_000 ||
              !Number.isSafeInteger(correction.amount) ||
              correction.amount <= 0 ||
              correction.amount > 10_000_000_000 ||
              correction.cashDelta !== correction.previousAmount - correction.amount ||
              !validItems(correction.previousItems, correction.previousAmount) ||
              !validItems(correction.items, correction.amount)
          )))
    )
      throw Error('El detalle de la reinversión es inválido.');
    for (const correction of m.corrections || []) usedIds.add(correction.id);
    if (
      m.corrections?.length &&
      (m.corrections[0].previousAmount !== m.amount ||
        m.corrections.at(-1).amount !== m.correctedAmount ||
        m.corrections.some(
          (correction, index) =>
            index > 0 && correction.previousAmount !== m.corrections[index - 1].amount
        ))
    )
      throw Error('El historial de correcciones de reinversión es inválido.');
  }
  for (const c of f.consumptions || [])
    if (
      !Array.isArray(c.items) ||
      !c.items.length ||
      c.items.some(
        (i) =>
          !data.products.some((p) => p.id === i.product) ||
          typeof i.name !== 'string' ||
          !Number.isSafeInteger(i.qty) ||
          i.qty < 1 ||
          !Number.isSafeInteger(i.cost) ||
          i.cost < 0
      ) ||
      c.items.reduce((n, i) => n + i.cost * i.qty, 0) !== c.amount
    )
      throw Error('Consumo personal inválido.');
}
export function recordConsumption(data, { id, at, cart, note = '' }) {
  const ledger = financeData(data);
  if ((ledger.consumptions || []).some((c) => c.id === id))
    throw Error('Este consumo ya está registrado.');
  if (!cart.length || new Set(cart.map((i) => i.product)).size !== cart.length)
    throw Error('Selecciona productos para tu consumo.');
  const items = cart.map((i) => {
    const p = data.products.find((p) => p.id === i.product);
    if (!p || p.archived || !Number.isSafeInteger(i.qty) || i.qty < 1 || i.qty > p.stock)
      throw Error('Revisa las unidades disponibles.');
    if (!real(p) || p.cost === null)
      throw Error('Confirma el costo de compra antes de registrar el consumo.');
    return { product: p.id, name: p.name, qty: i.qty, cost: p.cost };
  });
  const amount = items.reduce((n, i) => n + i.cost * i.qty, 0);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1e10)
    throw Error('El consumo debe tener un costo de compra confirmado mayor a cero.');
  for (const i of items) {
    data.products.find((p) => p.id === i.product).stock -= i.qty;
    data.stock.push({
      id: `consumption:${id}:${i.product}`,
      at,
      product: i.product,
      delta: -i.qty,
      note: 'Consumo personal',
    });
  }
  ledger.consumptions ||= [];
  ledger.consumptions.push({ id, at, amount, items, note: note.trim().slice(0, 500) });
  data.finance = ledger;
  return data;
}
// Future Economy app deduplicates by this stable entry id, including after backup restores.
export function economyFeed(data) {
  return {
    schema: 'dulceria-economia',
    version: 1,
    currency: 'MXN',
    entries: financeData(data).withdrawals.map((w) => ({
      id: `dulceria:${w.id}`,
      sourceId: w.id,
      source: 'dulceria',
      kind: 'business-withdrawal',
      amount: w.amount,
      at: w.at,
      account: w.destination,
      note: w.note,
    })),
  };
}
