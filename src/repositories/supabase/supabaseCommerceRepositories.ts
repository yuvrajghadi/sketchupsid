import type { SupabaseClient } from '@supabase/supabase-js';
import { createConflictError, createNotFoundError, createValidationError } from '../errors';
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
import { mapSupabaseError } from './supabaseErrorHelper';
import {
  type DbCustomerAddressRow,
  type DbCustomerRow,
  type DbInventoryRow,
  type DbOrderRow,
  mapAddressCreateToDb,
  mapAddressRowToDomain,
  mapCustomerCreateToDb,
  mapCustomerPatchToDb,
  mapCustomerRowToDomain,
  mapInventoryCreateToDb,
  mapInventoryRowToDomain,
  mapOrderCreateToDb,
  mapOrderRowToDomain,
} from './supabaseMappers';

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

export class SupabaseInventoryRepository implements InventoryRepository {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async getById(id: string): Promise<InventoryRecord | null> {
    try {
      const { data, error } = await this.client
        .from('inventory')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch inventory record.');
      return data ? mapInventoryRowToDomain(data as DbInventoryRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch inventory record.');
    }
  }

  async getByArtworkId(artworkId: string): Promise<InventoryRecord | null> {
    try {
      const { data, error } = await this.client
        .from('inventory')
        .select('*')
        .eq('artwork_id', artworkId)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch artwork inventory.');
      return data ? mapInventoryRowToDomain(data as DbInventoryRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch artwork inventory.');
    }
  }

  async getByPrintSizeId(printSizeId: string): Promise<InventoryRecord | null> {
    try {
      const { data, error } = await this.client
        .from('inventory')
        .select('*')
        .eq('print_size_id', printSizeId)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to fetch print edition inventory.');
      return data ? mapInventoryRowToDomain(data as DbInventoryRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to fetch print edition inventory.');
    }
  }

  async getAll(): Promise<InventoryRecord[]> {
    try {
      const { data, error } = await this.client
        .from('inventory')
        .select('*')
        .order('updated_at', { ascending: false });

      if (error) throw mapSupabaseError(error, 'Failed to list inventory.');
      return ((data ?? []) as DbInventoryRow[]).map(mapInventoryRowToDomain);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to list inventory.');
    }
  }

  async create(input: InventoryCreateInput): Promise<InventoryRecord> {
    assertInventoryTarget(input);
    try {
      const { data, error } = await this.client
        .from('inventory')
        .insert(mapInventoryCreateToDb(input))
        .select('*')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to create inventory record.');
      return mapInventoryRowToDomain(data as DbInventoryRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to create inventory record.');
    }
  }

  async update(id: string, patch: InventoryUpdateInput): Promise<InventoryRecord> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.quantityAvailable !== undefined) dbPatch.quantity_available = patch.quantityAvailable;
    if (patch.quantityReserved !== undefined) dbPatch.quantity_reserved = patch.quantityReserved;
    if (patch.quantitySold !== undefined) dbPatch.quantity_sold = patch.quantitySold;
    if (patch.sku !== undefined) dbPatch.sku = patch.sku;

    try {
      const { data, error } = await this.client
        .from('inventory')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to update inventory.', { entity: 'InventoryRecord', identifier: id });
      }
      if (!data) throw createNotFoundError('InventoryRecord', id);
      return mapInventoryRowToDomain(data as DbInventoryRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update inventory.', { entity: 'InventoryRecord', identifier: id });
    }
  }

  /**
   * Delegates transactional row locking (`SELECT ... FOR UPDATE`) to PostgreSQL RPC
   * `public.reserve_inventory_item(p_artwork_id, p_print_size_id, p_quantity)`.
   * Direct browser callers are rejected cleanly by SQL `REVOKE ... / service_role` policy.
   */
  async reserve(target: InventoryTarget, quantity: number): Promise<InventoryRecord> {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw createValidationError('Reservation quantity must be a positive integer.');
    }
    const { artworkId, printSizeId } = assertInventoryTarget(target);
    try {
      const { data, error } = await this.client.rpc('reserve_inventory_item', {
        p_artwork_id: artworkId,
        p_print_size_id: printSizeId,
        p_quantity: quantity,
      });
      if (error) throw mapSupabaseError(error, 'Failed to reserve inventory.');
      return mapInventoryRowToDomain(data as DbInventoryRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to reserve inventory.');
    }
  }

  async release(target: InventoryTarget, quantity: number): Promise<InventoryRecord> {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw createValidationError('Release quantity must be a positive integer.');
    }
    const { artworkId, printSizeId } = assertInventoryTarget(target);
    try {
      const { data, error } = await this.client.rpc('release_inventory_reservation', {
        p_artwork_id: artworkId,
        p_print_size_id: printSizeId,
        p_quantity: quantity,
      });
      if (error) throw mapSupabaseError(error, 'Failed to release inventory reservation.');
      return mapInventoryRowToDomain(data as DbInventoryRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to release inventory reservation.');
    }
  }

  async confirmSale(target: InventoryTarget, quantity: number): Promise<InventoryRecord> {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw createValidationError('Confirmed sale quantity must be a positive integer.');
    }
    const { artworkId, printSizeId } = assertInventoryTarget(target);
    try {
      const { data, error } = await this.client.rpc('confirm_inventory_sale', {
        p_artwork_id: artworkId,
        p_print_size_id: printSizeId,
        p_quantity: quantity,
      });
      if (error) throw mapSupabaseError(error, 'Failed to confirm inventory sale.');
      return mapInventoryRowToDomain(data as DbInventoryRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to confirm inventory sale.');
    }
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Inventory rows cannot be deleted independently from artworks.');
  }
}

export class SupabaseOrderRepository implements OrderRepository {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async getById(id: string): Promise<OrderRecord | null> {
    try {
      const { data, error } = await this.client
        .from('orders')
        .select('*, order_items(*)')
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to load order.');
      return data ? mapOrderRowToDomain(data as DbOrderRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load order.');
    }
  }

  async getByOrderNumber(orderNumber: string): Promise<OrderRecord | null> {
    try {
      const { data, error } = await this.client
        .from('orders')
        .select('*, order_items(*)')
        .eq('order_number', orderNumber.trim())
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to load order by order number.');
      return data ? mapOrderRowToDomain(data as DbOrderRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load order by order number.');
    }
  }

  async getByCustomerId(customerId: string): Promise<OrderRecord[]> {
    return this.getAll({ customerId });
  }

  async getAll(options?: OrderFilterOptions): Promise<OrderRecord[]> {
    try {
      let query = this.client
        .from('orders')
        .select('*, order_items(*)')
        .order('created_at', { ascending: false });

      if (options?.customerId) query = query.eq('customer_id', options.customerId);
      if (options?.status) query = query.eq('status', options.status);
      if (options?.paymentStatus) query = query.eq('payment_status', options.paymentStatus);

      const { data, error } = await query;
      if (error) throw mapSupabaseError(error, 'Failed to list orders.');
      return ((data ?? []) as DbOrderRow[]).map(mapOrderRowToDomain);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to list orders.');
    }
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

    const orderNumber = input.orderNumber ?? `ORD-${Date.now().toString(36).toUpperCase()}`;
    try {
      // RLS intentionally restricts direct client order inserts (checkout runs through server Edge Functions).
      const { data, error } = await this.client
        .from('orders')
        .insert(mapOrderCreateToDb(input, orderNumber))
        .select('*, order_items(*)')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to create order.');
      return mapOrderRowToDomain(data as DbOrderRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to create order.');
    }
  }

  async update(id: string, patch: OrderUpdateInput): Promise<OrderRecord> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.status !== undefined) dbPatch.status = patch.status;
    if (patch.paymentStatus !== undefined) dbPatch.payment_status = patch.paymentStatus;
    if (patch.fulfillmentStatus !== undefined) dbPatch.fulfillment_status = patch.fulfillmentStatus;
    if (patch.adminNote !== undefined) dbPatch.admin_note = patch.adminNote;
    if (patch.confirmedAt !== undefined) dbPatch.confirmed_at = patch.confirmedAt;
    if (patch.cancelledAt !== undefined) dbPatch.cancelled_at = patch.cancelledAt;

    try {
      const { data, error } = await this.client
        .from('orders')
        .update(dbPatch)
        .eq('id', id)
        .select('*, order_items(*)')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to update order.', { entity: 'OrderRecord', identifier: id });
      }
      if (!data) throw createNotFoundError('OrderRecord', id);
      return mapOrderRowToDomain(data as DbOrderRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update order.', { entity: 'OrderRecord', identifier: id });
    }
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

export class SupabaseCustomerRepository implements CustomerRepository {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async getById(id: string): Promise<CustomerRecord | null> {
    try {
      const { data, error } = await this.client
        .from('customers')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to load customer.');
      return data ? mapCustomerRowToDomain(data as DbCustomerRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load customer.');
    }
  }

  async getByAuthUserId(authUserId: string): Promise<CustomerRecord | null> {
    try {
      const { data, error } = await this.client
        .from('customers')
        .select('*')
        .eq('auth_user_id', authUserId)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, 'Failed to load customer by auth user.');
      return data ? mapCustomerRowToDomain(data as DbCustomerRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load customer by auth user.');
    }
  }

  async getAll(): Promise<CustomerRecord[]> {
    try {
      const { data, error } = await this.client
        .from('customers')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw mapSupabaseError(error, 'Failed to list customers.');
      return ((data ?? []) as DbCustomerRow[]).map(mapCustomerRowToDomain);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to list customers.');
    }
  }

  async create(input: CustomerCreateInput): Promise<CustomerRecord> {
    if (!input.fullName?.trim()) {
      throw createValidationError('Customer full name is required.');
    }
    const digits = input.phone.replace(/[^\d]/g, '');
    if (digits.length < 7 || digits.length > 15) {
      throw createValidationError('Customer phone must contain 7 to 15 digits.');
    }

    try {
      const { data, error } = await this.client
        .from('customers')
        .insert(mapCustomerCreateToDb(input))
        .select('*')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to create customer.');
      return mapCustomerRowToDomain(data as DbCustomerRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to create customer.');
    }
  }

  async update(id: string, patch: CustomerUpdateInput): Promise<CustomerRecord> {
    try {
      const { data, error } = await this.client
        .from('customers')
        .update(mapCustomerPatchToDb(patch))
        .eq('id', id)
        .select('*')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to update customer.', { entity: 'CustomerRecord', identifier: id });
      }
      if (!data) throw createNotFoundError('CustomerRecord', id);
      return mapCustomerRowToDomain(data as DbCustomerRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to update customer.', { entity: 'CustomerRecord', identifier: id });
    }
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Customer profiles cannot be deleted directly to preserve order history.');
  }

  async listAddresses(customerId: string): Promise<CustomerAddressRecord[]> {
    try {
      const { data, error } = await this.client
        .from('customer_addresses')
        .select('*')
        .eq('customer_id', customerId)
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: false });

      if (error) throw mapSupabaseError(error, 'Failed to load customer addresses.');
      return ((data ?? []) as DbCustomerAddressRow[]).map(mapAddressRowToDomain);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to load customer addresses.');
    }
  }

  async saveAddress(
    customerId: string,
    input: CustomerAddressCreateInput
  ): Promise<CustomerAddressRecord> {
    if (!input.addressLine1?.trim() || !input.city?.trim() || !input.postalCode?.trim()) {
      throw createValidationError('Address line 1, city, and postal code are required.');
    }

    try {
      if (input.isDefault) {
        const clearRes = await this.client
          .from('customer_addresses')
          .update({ is_default: false })
          .eq('customer_id', customerId)
          .eq('is_default', true);
        if (clearRes.error) {
          throw mapSupabaseError(clearRes.error, 'Failed resetting prior default customer address.');
        }
      }

      const { data, error } = await this.client
        .from('customer_addresses')
        .insert(mapAddressCreateToDb(customerId, input))
        .select('*')
        .single();

      if (error) throw mapSupabaseError(error, 'Failed to save customer address.');
      return mapAddressRowToDomain(data as DbCustomerAddressRow);
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to save customer address.');
    }
  }

  async deleteAddress(addressId: string): Promise<boolean> {
    try {
      const { data, error } = await this.client
        .from('customer_addresses')
        .delete()
        .eq('id', addressId)
        .select('id')
        .maybeSingle();

      if (error) {
        throw mapSupabaseError(error, 'Failed to delete address.', {
          entity: 'CustomerAddressRecord',
          identifier: addressId,
        });
      }
      if (!data) throw createNotFoundError('CustomerAddressRecord', addressId);
      return true;
    } catch (err) {
      throw mapSupabaseError(err, 'Failed to delete address.', {
        entity: 'CustomerAddressRecord',
        identifier: addressId,
      });
    }
  }
}
