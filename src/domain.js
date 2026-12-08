import { validateCarryover } from './closeValidation.js';
import { validateFinance } from './finance.js';
import { validateCashbox } from './cashbox.js';
// Amounts are integer centavos. Existing schema-1 data remains compatible.
export const MAX_AMOUNT = 10_000_000_000;
const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const amount = (n) => integer(n) && n <= MAX_AMOUNT;
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
export const money = (n) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(n / 100);
export const empty = () => ({
  schema: 1,
  products: [],
  people: [],
  sales: [],
  payments: [],
  stock: [],
});
export function cents(value) {
  const s = String(value).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw Error('Usa un importe positivo con hasta dos decimales.');
  const [whole, decimals = ''] = s.split('.');
  const n = Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
  if (!amount(n)) throw Error('Importe demasiado grande.');
  return n;
}
export function sum(expression) {
  if (!expression.trim()) return 0;
  const result = expression
    .trim()
    .replace(/\+\s*$/, '')
    .split('+')
    .reduce((n, t) => n + cents(t), 0);
  if (!amount(result)) throw Error('La suma es demasiado grande.');
  return result;
}
export const normalize = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es')
    .trim()
    .replace(/\s+/g, ' ');
export const balance = (d, id) =>
  d.sales.filter((s) => !s.voided && s.person === id).reduce((n, s) => n + s.total, 0) -
  d.payments.filter((p) => p.person === id).reduce((n, p) => n + p.amount, 0);
const validCost = (p) =>
  p.costStatus === 'unknown'
    ? p.cost === null
    : (p.costStatus === undefined || p.costStatus === 'real' || p.costStatus === 'estimated') &&
      amount(p.cost);
function person(d, id) {
  const p = d.people.find((p) => p.id === id);
  if (!p) throw Error('La cuenta ya no existe.');
  return p;
}
function name(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 80)
    throw Error('Escribe un nombre de hasta 80 caracteres.');
  return value.trim();
}
export function editPerson(d, id, fields) {
  Object.assign(person(d, id), {
    name: name(fields.name),
    phone: String(fields.phone ?? '')
      .trim()
      .slice(0, 30),
    notes: String(fields.notes ?? '')
      .trim()
      .slice(0, 500),
  });
  return d;
}
export function archivePerson(d, id, archived) {
  if (typeof archived !== 'boolean') throw Error('Estado de cuenta inválido.');
  person(d, id).archived = archived;
  return d;
}
export function deletePerson(d, id) {
  const target = person(d, id);
  const hasHistory =
    d.sales.some((sale) => sale.person === id || sale.customer === id) ||
    d.payments.some((payment) => payment.person === id);
  if (hasHistory)
    throw Error('Esta cuenta tiene movimientos. Archívala para conservar su historial.');
  d.people = d.people.filter((p) => p.id !== target.id);
  return d;
}
export function saveProduct(d, fields, id = null) {
  const product = {
    name: name(fields.name),
    price: fields.price,
    cost: fields.cost,
    costStatus: fields.costStatus,
    stock: fields.stock,
    lowStock: fields.lowStock ?? 3,
  };
  if (
    !amount(product.price) ||
    !product.price ||
    !validCost(product) ||
    !integer(product.stock) ||
    !integer(product.lowStock)
  )
    throw Error('Revisa el precio, costo y existencias del producto.');
  if (d.products.some((p) => p.id !== id && normalize(p.name) === normalize(product.name)))
    throw Error(
      'Este producto ya está registrado. Abre su ficha para editarlo o reponer mercancía.'
    );
  const previous = id && d.products.find((p) => p.id === id);
  if (id && !previous) throw Error('El producto ya no existe.');
  if (previous && fields.expectedStock !== undefined) {
    if (fields.stock === fields.expectedStock) product.stock = previous.stock;
    else if (previous.stock !== fields.expectedStock)
      throw Error(
        'Las existencias cambiaron mientras editabas. Cierra y vuelve a abrir el producto para revisar el ajuste.'
      );
  }
  const delta = product.stock - (previous?.stock ?? 0);
  if (previous) Object.assign(previous, product);
  else d.products.push({ id: (id = uid()), ...product });
  if (delta)
    d.stock.push({
      id: uid(),
      product: id,
      delta,
      note: previous ? 'Ajuste de inventario' : 'Existencia inicial',
      at: new Date().toISOString(),
    });
  return d;
}
export function restock(d, id, quantity, note = '') {
  const p = d.products.find((p) => p.id === id);
  if (
    !p ||
    p.archived ||
    !integer(quantity) ||
    !quantity ||
    !Number.isSafeInteger(p.stock + quantity)
  )
    throw Error('Indica una cantidad entera positiva para un producto activo.');
  p.stock += quantity;
  d.stock.push({
    id: uid(),
    product: id,
    delta: quantity,
    note: note.trim().slice(0, 200) || 'Reposición de mercancía',
    at: new Date().toISOString(),
  });
  return d;
}
export function cashChange(total, received) {
  const paid = cents(received);
  if (!amount(total) || total <= 0 || paid < total)
    throw Error('El efectivo recibido no alcanza para cubrir la venta.');
  return { received: paid, change: paid - total };
}
export function sell(
  d,
  {
    expression = '',
    cart = [],
    person = null,
    received = null,
    operationId = null,
    expectedTotal = null,
    method = 'cash',
    customer = null,
  }
) {
  if (operationId && d.sales.some((s) => s.id === operationId))
    throw Error('Esta venta ya está registrada. Revisa el historial antes de repetirla.');
  if (person && !d.people.some((p) => p.id === person && !p.archived))
    throw Error('Elige una persona activa válida.');
  if (customer && (person || !d.people.some((p) => p.id === customer)))
    throw Error('Selecciona un cliente válido para la venta pagada.');
  const items = cart.map((c) => {
    const p = d.products.find((p) => p.id === c.product);
    if (!p || p.archived || !integer(c.qty) || !c.qty || c.qty > p.stock)
      throw Error('No hay existencias suficientes o el producto está archivado.');
    return {
      product: p.id,
      name: p.name,
      qty: c.qty,
      price: p.price,
      cost: p.cost,
      costStatus: p.costStatus ?? 'real',
    };
  });
  if (new Set(items.map((i) => i.product)).size !== items.length)
    throw Error('Producto duplicado.');
  const total = items.length ? items.reduce((n, i) => n + i.price * i.qty, 0) : sum(expression);
  if (!amount(total) || total <= 0) throw Error('Agrega un importe mayor a cero.');
  if (expectedTotal !== null && total !== expectedTotal)
    throw Error(
      'Cambió un precio durante la venta. Revisa el total actualizado antes de confirmar.'
    );
  let cash = {};
  if (!['cash', 'transfer'].includes(method)) throw Error('Elige efectivo o transferencia.');
  if (received !== null && !person && method === 'cash')
    cash = cashChange(total, String(received / 100));
  const at = new Date().toISOString();
  for (const i of items) {
    d.products.find((p) => p.id === i.product).stock -= i.qty;
    d.stock.push({ id: uid(), product: i.product, delta: -i.qty, at, note: 'Venta' });
  }
  d.sales.push({
    id: operationId || uid(),
    at,
    total,
    person,
    method: person ? null : method,
    ...(customer ? { customer } : {}),
    items,
    note: items.length ? 'Catálogo' : expression,
    ...cash,
  });
  return d;
}
export function sellPaid(data, fields) {
  const next = structuredClone(data);
  let customer = fields.customer;
  if (fields.newCustomerName !== undefined && fields.newCustomerName !== null) {
    const customerName = name(fields.newCustomerName);
    const existing = next.people.filter((p) => normalize(p.name) === normalize(customerName));
    if (existing.length > 1)
      throw Error('Hay varias personas con ese nombre. Selecciona la cuenta correcta.');
    if (existing.length) customer = existing[0].id;
    else {
      customer = uid();
      next.people.push({ id: customer, name: customerName, phone: '', notes: '' });
    }
  }
  if (!customer || !next.people.some((p) => p.id === customer))
    throw Error('Indica quién está pagando antes de confirmar.');
  return sell(next, { ...fields, person: null, customer });
}
export function sellOnAccount(data, fields) {
  const next = structuredClone(data);
  let person = fields.person || fields.customer;
  if (fields.newCustomerName !== undefined && fields.newCustomerName !== null) {
    const customerName = name(fields.newCustomerName);
    const existing = next.people.filter((p) => normalize(p.name) === normalize(customerName));
    if (existing.length > 1)
      throw Error('Hay varias personas con ese nombre. Selecciona la cuenta correcta.');
    if (existing.length) person = existing[0].id;
    else {
      person = uid();
      next.people.push({ id: person, name: customerName, phone: '', notes: '' });
    }
  }
  if (!person || !next.people.some((p) => p.id === person && !p.archived))
    throw Error('Selecciona una cuenta activa antes de agregar la compra.');
  return sell(next, { ...fields, person, customer: null, received: null });
}
export function saleVoidProblem(d, sale) {
  if (!sale || sale.voided) return 'Esta venta ya no se puede anular.';
  if (d.carryover && Date.parse(sale.at) < Date.parse(d.carryover.until))
    return 'La venta pertenece a un mes cerrado.';
  if (!sale.person) return '';
  const paid = d.payments
    .filter((p) => p.person === sale.person)
    .reduce((n, p) => n + (p.applied ?? p.amount), 0);
  const charges = d.sales
    .filter((s) => !s.voided && s.person === sale.person)
    .sort((a, b) => a.at.localeCompare(b.at));
  const earlier = charges.slice(0, charges.indexOf(sale)).reduce((n, s) => n + s.total, 0);
  return paid > earlier ? 'Esta venta fiada ya tiene un abono aplicado.' : '';
}

export function voidSale(d, id, reason, now = new Date()) {
  const sale = d.sales.find((s) => s.id === id);
  const problem = saleVoidProblem(d, sale);
  if (problem) throw Error(problem);
  const note = reason.trim();
  if (!note || note.length > 200) throw Error('Escribe un motivo de hasta 200 caracteres.');
  const at = now.toISOString();
  if (Date.parse(at) < Date.parse(sale.at)) throw Error('Revisa la fecha y hora del dispositivo.');
  const quantities = new Map();
  for (const item of sale.items)
    quantities.set(item.product, (quantities.get(item.product) || 0) + item.qty);
  const returns = [...quantities].map(([id, qty]) => {
    const product = d.products.find((p) => p.id === id);
    if (!product || !integer(product.stock + qty)) throw Error('No se pueden devolver las piezas.');
    return { product, qty };
  });
  for (const { product, qty } of returns) {
    product.stock += qty;
    d.stock.push({ id: uid(), product: product.id, delta: qty, at, note: 'Anulación de venta' });
  }
  sale.voided = { at, note };
  return d;
}
export function pay(d, id, value, method = 'cash', { received = value, keepChange = false } = {}) {
  person(d, id);
  if (!amount(value) || value <= 0 || value > balance(d, id))
    throw Error('El abono debe ser mayor a cero y no superar el saldo.');
  if (!['cash', 'transfer'].includes(method)) throw Error('Elige efectivo o transferencia.');
  const payment = {
    id: uid(),
    person: id,
    amount: value,
    applied: value,
    method,
    at: new Date().toISOString(),
  };
  if (method === 'cash') {
    if (!amount(received) || received < value)
      throw Error('El efectivo recibido no alcanza para cubrir el abono.');
    const change = received - value,
      credit = keepChange ? change : 0;
    Object.assign(payment, {
      amount: value + credit,
      received,
      change: change - credit,
      credit,
    });
  }
  d.payments.push(payment);
  return d;
}
export function addAccountCredit(d, id, value, method = 'cash') {
  const target = person(d, id);
  if (target.archived) throw Error('Reactiva la cuenta antes de registrar saldo a favor.');
  if (!amount(value) || value <= 0) throw Error('Indica un saldo a favor mayor a cero.');
  if (!['cash', 'transfer'].includes(method)) throw Error('Elige efectivo o transferencia.');
  d.payments.push({
    id: uid(),
    person: id,
    amount: value,
    applied: 0,
    credit: value,
    kind: 'credit',
    method,
    at: new Date().toISOString(),
  });
  return d;
}
export function validate(d) {
  const keys = ['products', 'people', 'sales', 'payments', 'stock'];
  if (!d || ![1, 2].includes(d.schema) || !keys.every((k) => Array.isArray(d[k])))
    throw Error('Respaldo incompatible.');
  const ids = new Set(),
    products = new Set(d.products.map((p) => p?.id)),
    people = new Set(d.people.map((p) => p?.id));
  for (const key of keys)
    for (const x of d[key]) {
      if (!x || typeof x.id !== 'string' || !x.id || ids.has(x.id))
        throw Error('Identificadores inválidos.');
      ids.add(x.id);
    }
  const archived = (p) => p.archived === undefined || typeof p.archived === 'boolean';
  const dated = (p) => typeof p.at === 'string' && Number.isFinite(Date.parse(p.at));
  for (const p of d.products) {
    name(p.name);
    if (
      !amount(p.price) ||
      !integer(p.stock) ||
      !validCost(p) ||
      !archived(p) ||
      (p.lowStock !== undefined && !integer(p.lowStock)) ||
      (p.packageSize !== undefined && (!Number.isSafeInteger(p.packageSize) || p.packageSize < 1))
    )
      throw Error('Producto inválido.');
  }
  for (const p of d.people) {
    name(p.name);
    if (typeof p.phone !== 'string' || typeof p.notes !== 'string' || !archived(p))
      throw Error('Persona inválida.');
  }
  const balances = new Map(d.people.map((p) => [p.id, 0]));
  for (const s of d.sales) {
    if (
      s.customer !== undefined &&
      (typeof s.customer !== 'string' || !people.has(s.customer) || s.person)
    )
      throw Error('Cliente de venta pagada inválido.');
    if (
      s.method !== undefined &&
      !(s.person ? s.method === null : ['cash', 'transfer'].includes(s.method))
    )
      throw Error('Método de cobro inválido.');
    if (s.method === 'transfer' && s.received !== undefined)
      throw Error('Una transferencia no tiene efectivo recibido.');
    if (
      !amount(s.total) ||
      !s.total ||
      !dated(s) ||
      !(s.person === null || people.has(s.person)) ||
      !Array.isArray(s.items) ||
      typeof s.note !== 'string'
    )
      throw Error('Venta inválida.');
    for (const i of s.items)
      if (
        !products.has(i.product) ||
        !integer(i.qty) ||
        !i.qty ||
        !amount(i.price) ||
        !validCost(i) ||
        (i.name !== undefined && typeof i.name !== 'string')
      )
        throw Error('Detalle inválido.');
    if (s.items.length && s.items.reduce((n, i) => n + i.qty * i.price, 0) !== s.total)
      throw Error('Total inconsistente.');
    if (
      s.received !== undefined &&
      (!amount(s.received) || s.received < s.total || s.change !== s.received - s.total || s.person)
    )
      throw Error('Efectivo inválido.');
    if (
      s.voided !== undefined &&
      (!s.voided ||
        !dated(s.voided) ||
        Date.parse(s.voided.at) < Date.parse(s.at) ||
        typeof s.voided.note !== 'string' ||
        !s.voided.note.trim() ||
        s.voided.note.length > 200)
    )
      throw Error('Anulación inválida.');
    if (s.person && !s.voided) balances.set(s.person, balances.get(s.person) + s.total);
  }
  for (const p of d.payments) {
    const creditEntry = p.kind === 'credit';
    if (p.method !== undefined && !['cash', 'transfer'].includes(p.method))
      throw Error('Método de abono inválido.');
    if (p.kind !== undefined && !creditEntry) throw Error('Tipo de movimiento de cuenta inválido.');
    if (!amount(p.amount) || !p.amount || !people.has(p.person) || !dated(p))
      throw Error('Abono inválido.');
    if (
      (p.applied !== undefined &&
        (!amount(p.applied) || (creditEntry ? p.applied !== 0 : !p.applied) || p.applied > p.amount)) ||
      (p.credit !== undefined &&
        (!amount(p.credit) || p.credit !== p.amount - (p.applied ?? p.amount))) ||
      (creditEntry && (p.applied !== 0 || p.credit !== p.amount)) ||
      (p.received !== undefined &&
        (p.method !== 'cash' ||
          !amount(p.received) ||
          p.received < p.amount ||
          !amount(p.change ?? 0) ||
          p.received !== p.amount + (p.change ?? 0))) ||
      (p.change !== undefined && (p.method !== 'cash' || !amount(p.change)))
    )
      throw Error('Cambio o saldo a favor inválido.');
    balances.set(p.person, balances.get(p.person) - p.amount);
  }
  if ([...balances.values()].some((n) => !Number.isSafeInteger(n)))
    throw Error('Un abono supera la deuda o el saldo es inválido.');
  for (const x of d.stock)
    if (
      !products.has(x.product) ||
      !Number.isSafeInteger(x.delta) ||
      !dated(x) ||
      typeof x.note !== 'string'
    )
      throw Error('Movimiento inválido.');
  validateCarryover(d);
  validateFinance(d, ids);
  validateCashbox(d, ids);
  return d;
}
