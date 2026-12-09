import {
  createConflictError,
  createNotFoundError,
  createValidationError,
} from '../errors';
import type {
  CustomerRepository,
  InventoryRepository,
  OrderRepository,
} from '../interfaces';
import type {
  CustomerAddressCreateInput,
  CustomerAddressRecord,
  CustomerCreateInput,
  CustomerRecord,
  CustomerUpdateInput,
  InventoryCreateInput,
  InventoryRecord,
  InventoryTarget,
  InventoryUpdateInput,
  OrderCreateInput,
  OrderFilterOptions,
  OrderRecord,
  OrderStatus,
  OrderUpdateInput,
} from '../types';
import {
  COMMERCE_LOCAL_STORAGE_KEYS,
  createEntityId,
  readValidatedCollection,
  writeCollection,
} from './localStoreHelper';

function isValidInventoryRecord(item: unknown): item is InventoryRecord {
  if (!item || typeof item !== 'object') return false;
  const inv = item as Record<string, unknown>;
  return typeof inv.id === 'string' && typeof inv.quantityAvailable === 'number';
}

function isValidCustomerRecord(item: unknown): item is CustomerRecord {
  if (!item || typeof item !== 'object') return false;
  const c = item as Record<string, unknown>;
  return typeof c.id === 'string' && typeof c.fullName === 'string' && typeof c.phone === 'string';
}

function isValidAddressRecord(item: unknown): item is CustomerAddressRecord {
  if (!item || typeof item !== 'object') return false;
  const a = item as Record<string, unknown>;
  return typeof a.id === 'string' && typeof a.customerId === 'string';
}

function isValidOrderRecord(item: unknown): item is OrderRecord {
  if (!item || typeof item !== 'object') return false;
  const o = item as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.orderNumber === 'string' && Array.isArray(o.items);
}

function assertInventoryTarget(target: InventoryTarget): {
  artworkId: string | null;
  printSizeId: string | null;
} {
  const artworkId = target.artworkId ?? null;
  const printSizeId = target.printSizeId ?? null;
  const count = (artworkId ? 1 : 0) + (printSizeId ? 1 : 0);
  if (count !== 1) {
    throw createValidationError('Exactly one of artworkId or printSizeId must be specified.');
  }
  return { artworkId, printSizeId };
}

export class LocalInventoryRepository implements InventoryRepository {
  async getById(id: string): Promise<InventoryRecord | null> {
    const items = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY,
      isValidInventoryRecord
    );
    return items.find((i) => i.id === id) ?? null;
  }

  async getByArtworkId(artworkId: string): Promise<InventoryRecord | null> {
    const items = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY,
      isValidInventoryRecord
    );
    return items.find((i) => i.artworkId === artworkId) ?? null;
  }

  async getByPrintSizeId(printSizeId: string): Promise<InventoryRecord | null> {
    const items = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY,
      isValidInventoryRecord
    );
    return items.find((i) => i.printSizeId === printSizeId) ?? null;
  }

  async getAll(): Promise<InventoryRecord[]> {
    return readValidatedCollection(COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY, isValidInventoryRecord);
  }

  async create(input: InventoryCreateInput): Promise<InventoryRecord> {
    const { artworkId, printSizeId } = assertInventoryTarget(input);
    if (
      input.trackingMode === 'unique_original' &&
      input.quantityAvailable + input.quantityReserved + input.quantitySold > 1
    ) {
      throw createValidationError('Unique original inventory total cannot exceed 1 unit.');
    }
    const items = await this.getAll();
    const duplicate = items.some(
      (i) =>
        (artworkId !== null && i.artworkId === artworkId) ||
        (printSizeId !== null && i.printSizeId === printSizeId)
    );
    if (duplicate) {
      throw createConflictError('An inventory record already exists for this target.');
    }

    const created: InventoryRecord = {
      ...input,
      id: input.id ?? createEntityId('inv'),
      artworkId,
      printSizeId,
      updatedAt: new Date().toISOString(),
    };
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY, [...items, created]);
    return created;
  }

  async update(id: string, patch: InventoryUpdateInput): Promise<InventoryRecord> {
    const items = await this.getAll();
    const idx = items.findIndex((i) => i.id === id);
    if (idx === -1) throw createNotFoundError('InventoryRecord', id);

    const next: InventoryRecord = {
      ...items[idx],
      ...patch,
      id: items[idx].id,
      updatedAt: new Date().toISOString(),
    };
    if (
      next.trackingMode === 'unique_original' &&
      next.quantityAvailable + next.quantityReserved + next.quantitySold > 1
    ) {
      throw createValidationError('Unique original inventory total cannot exceed 1 unit.');
    }
    const list = [...items];
    list[idx] = next;
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY, list);
    return next;
  }

  async reserve(target: InventoryTarget, quantity: number): Promise<InventoryRecord> {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw createValidationError('Reservation quantity must be a positive integer.');
    }
    const { artworkId, printSizeId } = assertInventoryTarget(target);
    const items = await this.getAll();
    const idx = items.findIndex((i) =>
      artworkId ? i.artworkId === artworkId : i.printSizeId === printSizeId
    );
    if (idx === -1) {
      throw createNotFoundError('InventoryRecord', artworkId ?? printSizeId ?? '');
    }

    const current = items[idx];
    if (current.trackingMode === 'unique_original' && quantity !== 1) {
      throw createConflictError('Unique original artwork can only be reserved in quantity 1.');
    }
    if (current.trackingMode !== 'unlimited_commission' && current.quantityAvailable < quantity) {
      throw createConflictError('Insufficient inventory available for reservation.');
    }

    const updated: InventoryRecord = {
      ...current,
      quantityAvailable:
        current.trackingMode === 'unlimited_commission'
          ? current.quantityAvailable
          : current.quantityAvailable - quantity,
      quantityReserved: current.quantityReserved + quantity,
      updatedAt: new Date().toISOString(),
    };
    const next = [...items];
    next[idx] = updated;
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY, next);
    return updated;
  }

  async release(target: InventoryTarget, quantity: number): Promise<InventoryRecord> {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw createValidationError('Release quantity must be a positive integer.');
    }
    const { artworkId, printSizeId } = assertInventoryTarget(target);
    const items = await this.getAll();
    const idx = items.findIndex((i) =>
      artworkId ? i.artworkId === artworkId : i.printSizeId === printSizeId
    );
    if (idx === -1) {
      throw createNotFoundError('InventoryRecord', artworkId ?? printSizeId ?? '');
    }

    const current = items[idx];
    if (current.quantityReserved < quantity) {
      throw createConflictError('Cannot release more units than currently reserved.');
    }

    const updated: InventoryRecord = {
      ...current,
      quantityReserved: current.quantityReserved - quantity,
      quantityAvailable:
        current.trackingMode === 'unlimited_commission'
          ? current.quantityAvailable
          : current.quantityAvailable + quantity,
      updatedAt: new Date().toISOString(),
    };
    const next = [...items];
    next[idx] = updated;
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY, next);
    return updated;
  }

  async confirmSale(target: InventoryTarget, quantity: number): Promise<InventoryRecord> {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw createValidationError('Sale quantity must be a positive integer.');
    }
    const { artworkId, printSizeId } = assertInventoryTarget(target);
    const items = await this.getAll();
    const idx = items.findIndex((i) =>
      artworkId ? i.artworkId === artworkId : i.printSizeId === printSizeId
    );
    if (idx === -1) {
      throw createNotFoundError('InventoryRecord', artworkId ?? printSizeId ?? '');
    }

    const current = items[idx];
    if (current.quantityReserved < quantity) {
      throw createConflictError('Reserved quantity is insufficient to confirm sale.');
    }

    const updated: InventoryRecord = {
      ...current,
      quantityReserved: current.quantityReserved - quantity,
      quantitySold: current.quantitySold + quantity,
      updatedAt: new Date().toISOString(),
    };
    const next = [...items];
    next[idx] = updated;
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY, next);
    return updated;
  }

  async delete(id: string): Promise<boolean> {
    const items = await this.getAll();
    const next = items.filter((i) => i.id !== id);
    if (next.length === items.length) throw createNotFoundError('InventoryRecord', id);
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.INVENTORY, next);
    return true;
  }
}

export class LocalOrderRepository implements OrderRepository {
  async getById(id: string): Promise<OrderRecord | null> {
    const orders = readValidatedCollection(COMMERCE_LOCAL_STORAGE_KEYS.ORDERS, isValidOrderRecord);
    return orders.find((o) => o.id === id) ?? null;
  }

  async getByOrderNumber(orderNumber: string): Promise<OrderRecord | null> {
    const orders = readValidatedCollection(COMMERCE_LOCAL_STORAGE_KEYS.ORDERS, isValidOrderRecord);
    return orders.find((o) => o.orderNumber === orderNumber) ?? null;
  }

  async getByCustomerId(customerId: string): Promise<OrderRecord[]> {
    return this.getAll({ customerId });
  }

  async getAll(options?: OrderFilterOptions): Promise<OrderRecord[]> {
    const orders = readValidatedCollection(COMMERCE_LOCAL_STORAGE_KEYS.ORDERS, isValidOrderRecord);
    if (!options) return orders;
    return orders.filter((o) => {
      if (options.customerId && o.customerId !== options.customerId) return false;
      if (options.status && o.status !== options.status) return false;
      if (options.paymentStatus && o.paymentStatus !== options.paymentStatus) return false;
      return true;
    });
  }

  async create(input: OrderCreateInput): Promise<OrderRecord> {
    if (!input.customerId || !Array.isArray(input.items) || input.items.length === 0) {
      throw createValidationError('Order must reference a customer and include at least one item.');
    }
    const expectedTotal =
      input.subtotalPaise -
      input.discountPaise +
      input.taxPaise +
      input.shippingPaise +
      input.codFeePaise;
    if (expectedTotal !== input.totalPaise || input.totalPaise < 0) {
      throw createValidationError('Order paise totals fail integrity verification.');
    }

    const orders = await this.getAll();
    const now = new Date().toISOString();
    const created: OrderRecord = {
      ...input,
      id: input.id ?? createEntityId('ord'),
      orderNumber: input.orderNumber ?? `ORD-${Date.now().toString(36).toUpperCase()}`,
      confirmedAt: null,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
    };
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.ORDERS, [created, ...orders]);
    return created;
  }

  async update(id: string, patch: OrderUpdateInput): Promise<OrderRecord> {
    const orders = await this.getAll();
    const idx = orders.findIndex((o) => o.id === id);
    if (idx === -1) throw createNotFoundError('OrderRecord', id);

    const updated: OrderRecord = {
      ...orders[idx],
      ...patch,
      id: orders[idx].id,
      updatedAt: new Date().toISOString(),
    };
    const next = [...orders];
    next[idx] = updated;
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.ORDERS, next);
    return updated;
  }

  async updateStatus(id: string, status: OrderStatus): Promise<OrderRecord> {
    return this.update(id, {
      status,
      cancelledAt: status === 'cancelled' ? new Date().toISOString() : undefined,
      confirmedAt: status === 'confirmed' ? new Date().toISOString() : undefined,
    });
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Historical orders cannot be deleted; cancel or archive instead.');
  }
}

export class LocalCustomerRepository implements CustomerRepository {
  async getById(id: string): Promise<CustomerRecord | null> {
    const customers = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMERS,
      isValidCustomerRecord
    );
    return customers.find((c) => c.id === id) ?? null;
  }

  async getByAuthUserId(authUserId: string): Promise<CustomerRecord | null> {
    const customers = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMERS,
      isValidCustomerRecord
    );
    return customers.find((c) => c.authUserId === authUserId) ?? null;
  }

  async getAll(): Promise<CustomerRecord[]> {
    return readValidatedCollection(COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMERS, isValidCustomerRecord);
  }

  async create(input: CustomerCreateInput): Promise<CustomerRecord> {
    if (!input.fullName?.trim()) {
      throw createValidationError('Customer full name is required.');
    }
    const digits = input.phone.replace(/[^\d]/g, '');
    if (digits.length < 7 || digits.length > 15) {
      throw createValidationError('Customer phone must contain 7 to 15 digits.');
    }

    const customers = await this.getAll();
    if (
      input.authUserId &&
      customers.some((c) => c.authUserId && c.authUserId === input.authUserId)
    ) {
      throw createConflictError('Customer profile already exists for this authenticated account.');
    }

    const now = new Date().toISOString();
    const created: CustomerRecord = {
      ...input,
      id: input.id ?? createEntityId('cust'),
      fullName: input.fullName.trim(),
      phone: input.phone.trim(),
      email: input.email?.trim() || null,
      emailVerifiedAt: null,
      phoneVerifiedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMERS, [created, ...customers]);
    return created;
  }

  async update(id: string, patch: CustomerUpdateInput): Promise<CustomerRecord> {
    const customers = await this.getAll();
    const idx = customers.findIndex((c) => c.id === id);
    if (idx === -1) throw createNotFoundError('CustomerRecord', id);

    const updated: CustomerRecord = {
      ...customers[idx],
      ...patch,
      id: customers[idx].id,
      updatedAt: new Date().toISOString(),
    };
    const next = [...customers];
    next[idx] = updated;
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMERS, next);
    return updated;
  }

  async listAddresses(customerId: string): Promise<CustomerAddressRecord[]> {
    const addresses = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMER_ADDRESSES,
      isValidAddressRecord
    );
    return addresses.filter((a) => a.customerId === customerId);
  }

  async saveAddress(
    customerId: string,
    input: CustomerAddressCreateInput
  ): Promise<CustomerAddressRecord> {
    const customer = await this.getById(customerId);
    if (!customer) throw createNotFoundError('CustomerRecord', customerId);
    if (!input.addressLine1?.trim() || !input.city?.trim() || !input.postalCode?.trim()) {
      throw createValidationError('Address line 1, city, and postal code are required.');
    }

    const all = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMER_ADDRESSES,
      isValidAddressRecord
    );
    const normalized = input.isDefault
      ? all.map((a) => (a.customerId === customerId ? { ...a, isDefault: false } : a))
      : all;

    const now = new Date().toISOString();
    const created: CustomerAddressRecord = {
      ...input,
      id: createEntityId('addr'),
      customerId,
      createdAt: now,
      updatedAt: now,
    };
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMER_ADDRESSES, [created, ...normalized]);
    return created;
  }

  async deleteAddress(addressId: string): Promise<boolean> {
    const all = readValidatedCollection(
      COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMER_ADDRESSES,
      isValidAddressRecord
    );
    const next = all.filter((a) => a.id !== addressId);
    if (next.length === all.length) throw createNotFoundError('CustomerAddressRecord', addressId);
    writeCollection(COMMERCE_LOCAL_STORAGE_KEYS.CUSTOMER_ADDRESSES, next);
    return true;
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Historical customer profiles cannot be deleted directly.');
  }
}
