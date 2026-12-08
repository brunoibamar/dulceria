import { restock, saveProduct, MAX_AMOUNT, uid } from './domain.js';
import { financeData, recordBusinessMovement } from './finance.js';

export function receivePurchase(
  data,
  { product, quantity, total, method, updateCost, note = '', operationId }
) {
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_AMOUNT)
    throw Error('Indica el total pagado por estas piezas.');
  if (!operationId) throw Error('Falta el identificador de la compra.');
  const next = structuredClone(data);
  const p = next.products.find((p) => p.id === product);
  if (!p || p.archived) throw Error('Selecciona un producto activo.');
  recordBusinessMovement(next, {
    id: operationId,
    at: new Date().toISOString(),
    amount: total,
    kind: 'reinvestment',
    method,
    note: `Compra de ${p.name}: ${quantity} piezas. ${note}`,
  });
  restock(next, product, quantity, note || 'Compra de mercancía');
  if (updateCost) {
    p.cost = Math.round(total / quantity);
    p.costStatus = 'real';
  }
  return next;
}

function prepareItems(data, items, { editing = false } = {}) {
  if (!Array.isArray(items) || !items.length || items.length > 40)
    throw Error('Agrega entre 1 y 40 productos a la compra.');
  const lineIds = new Set(),
    products = new Set();
  return items.map((item) => {
    const quantity = item.packages * item.piecesPerPackage;
    if (
      typeof item.lineId !== 'string' ||
      !item.lineId ||
      lineIds.has(item.lineId) ||
      !Number.isSafeInteger(item.packages) ||
      item.packages < 1 ||
      !Number.isSafeInteger(item.piecesPerPackage) ||
      item.piecesPerPackage < 1 ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      !Number.isSafeInteger(item.total) ||
      item.total <= 0 ||
      item.total > MAX_AMOUNT ||
      (item.purchaseUnit !== undefined && !['pieces', 'packages'].includes(item.purchaseUnit)) ||
      (item.updateSalePrice &&
        (!Number.isSafeInteger(item.salePrice) || item.salePrice <= 0 || item.salePrice > MAX_AMOUNT))
    )
      throw Error('Revisa cajas, piezas y costo de cada producto.');
    lineIds.add(item.lineId);
    let product;
    if (item.mode === 'new' && !editing) {
      const unitCost = Math.round(item.total / quantity);
      const count = data.products.length;
      saveProduct(data, {
        name: item.name,
        price: item.salePrice,
        cost: unitCost,
        costStatus: 'real',
        stock: 0,
        lowStock: 3,
      });
      product = data.products[count];
    } else {
      product = data.products.find((entry) => entry.id === item.product);
      if (!product || product.archived) throw Error('Selecciona un producto activo.');
      if (products.has(product.id))
        throw Error('Cada producto debe aparecer una sola vez en la compra.');
    }
    if (products.has(product.id))
      throw Error('Cada producto debe aparecer una sola vez en la compra.');
    products.add(product.id);
    if (!Number.isSafeInteger(product.stock + quantity))
      throw Error(`No se pueden agregar tantas piezas de ${product.name}.`);
    const previousPrice = product.price,
      unitCost = Math.round(item.total / quantity),
      updateCost = item.mode === 'new' && !editing ? true : !!item.updateCost;
    if (item.purchaseUnit === 'packages') product.packageSize = item.piecesPerPackage;
    const priorCost =
      editing && item.previousCost !== undefined
        ? { cost: item.previousCost, status: item.previousCostStatus }
        : { cost: product.cost, status: product.costStatus ?? 'real' };
    if (updateCost) {
      product.cost = unitCost;
      product.costStatus = 'real';
    }
    if (item.mode === 'existing' && item.updateSalePrice) product.price = item.salePrice;
    product.stock += quantity;
    data.stock.push({
      id: uid(),
      product: product.id,
      delta: quantity,
      at: new Date().toISOString(),
      note:
        item.purchaseUnit === 'pieces'
          ? `Reinversión: ${quantity} pieza(s) suelta(s)`
          : `Reinversión: ${item.packages} caja(s) · ${item.piecesPerPackage} piezas por caja`,
    });
    return {
      lineId: item.lineId,
      product: product.id,
      name: product.name,
      qty: quantity,
      purchaseUnit: item.purchaseUnit || 'packages',
      packages: item.packages,
      piecesPerPackage: item.piecesPerPackage,
      total: item.total,
      cost: unitCost,
      updateCost,
      updateSalePrice: item.mode === 'existing' && !!item.updateSalePrice,
      previousPrice,
      salePrice: product.price,
      previousCost: priorCost.cost,
      previousCostStatus: priorCost.status,
    };
  });
}

export function recordReinvestment(
  data,
  { id, at = new Date().toISOString(), total, method, items }
) {
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_AMOUNT)
    throw Error('Indica el monto total de la reinversión.');
  if (!['cash', 'transfer'].includes(method)) throw Error('Elige de dónde salió el dinero.');
  if (!Array.isArray(items) || items.reduce((sum, item) => sum + item.total, 0) !== total)
    throw Error('Asigna el monto completo entre los productos antes de guardar.');
  if (!id) throw Error('Falta el identificador de la compra.');
  const next = structuredClone(data),
    storedItems = prepareItems(next, items);
  recordBusinessMovement(next, {
    id,
    at,
    amount: total,
    kind: 'reinvestment',
    method,
    note: `Compra de mercancía: ${storedItems.map((item) => `${item.name} × ${item.qty}`).join(', ')}`,
  });
  const movement = financeData(next).movements.find((entry) => entry.id === id);
  movement.purchaseVersion = 1;
  movement.items = storedItems;
  return next;
}

export function correctReinvestment(data, { movementId, total, items }) {
  const next = structuredClone(data),
    ledger = financeData(next),
    movement = ledger.movements.find((entry) => entry.id === movementId),
    latest = [...ledger.movements]
      .filter((entry) => entry.kind === 'reinvestment')
      .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))[0];
  if (!movement || movement.kind !== 'reinvestment' || movement.purchaseVersion !== 1)
    throw Error('Esta compra no se puede corregir desde aquí.');
  if (latest?.id !== movementId) throw Error('Solo se puede corregir la reinversión más reciente.');
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_AMOUNT)
    throw Error('Revisa el total corregido.');
  if (!Array.isArray(items) || items.reduce((sum, item) => sum + item.total, 0) !== total)
    throw Error('La suma de productos no coincide con el total corregido.');
  if (
    items.length !== movement.items.length ||
    items.some(
      (item, index) =>
        item.lineId !== movement.items[index].lineId ||
        item.product !== movement.items[index].product ||
        item.mode !== 'existing'
    )
  )
    throw Error('Para corregir esta compra conserva sus mismos productos.');

  const prepared = items.map((item) => {
    const oldItem = movement.items.find((entry) => entry.lineId === item.lineId);
    if (!oldItem) throw Error('No se encontró un producto de la compra original.');
    const product = next.products.find((entry) => entry.id === item.product),
      quantity = item.packages * item.piecesPerPackage,
      unitCost = Math.round(item.total / quantity),
      delta = quantity - oldItem.qty;
    if (
      !product ||
      !Number.isSafeInteger(item.packages) ||
      item.packages < 1 ||
      !Number.isSafeInteger(item.piecesPerPackage) ||
      item.piecesPerPackage < 1 ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      !Number.isSafeInteger(item.total) ||
      item.total <= 0 ||
      item.total > MAX_AMOUNT ||
      (item.purchaseUnit !== undefined && !['pieces', 'packages'].includes(item.purchaseUnit))
    )
      throw Error('Revisa cajas, piezas y costo de cada producto.');
    if (item.purchaseUnit === 'packages') product.packageSize = item.piecesPerPackage;
    if (product.stock + delta < 0)
      throw Error(
        `No se puede reducir ${product.name}; parte de esa compra ya no está en existencias.`
      );
    product.stock += delta;
    if (delta)
      next.stock.push({
        id: uid(),
        product: product.id,
        delta,
        at: new Date().toISOString(),
        note: 'Corrección de la última reinversión',
      });
    if (
      oldItem.updateCost &&
      product.cost === oldItem.cost &&
      (product.costStatus ?? 'real') === 'real'
    ) {
      product.cost = unitCost;
      product.costStatus = 'real';
    }
    return {
      ...oldItem,
      name: product.name,
      qty: quantity,
      purchaseUnit: item.purchaseUnit || oldItem.purchaseUnit || 'packages',
      packages: item.packages,
      piecesPerPackage: item.piecesPerPackage,
      total: item.total,
      cost: unitCost,
    };
  });
  const previousAmount = movement.correctedAmount ?? movement.amount;
  movement.corrections ||= [];
  movement.corrections.push({
    id: uid(),
    at: new Date().toISOString(),
    previousAmount,
    amount: total,
    cashDelta: previousAmount - total,
    previousItems: structuredClone(movement.items),
    items: structuredClone(prepared),
  });
  movement.correctedAmount = total;
  movement.items = prepared;
  movement.note = `Compra corregida: ${prepared.map((item) => `${item.name} × ${item.qty}`).join(', ')}`;
  return next;
}

export function shoppingList(products) {
  return products
    .filter((p) => !p.archived && p.stock <= p.lowStock)
    .map((p) => ({ ...p, suggested: Math.max(1, p.lowStock + 1 - p.stock) }))
    .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name, 'es'));
}
