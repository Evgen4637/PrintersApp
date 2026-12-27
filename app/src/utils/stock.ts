import { Part } from '../models/types';

// Порог для деталей, у которых критический остаток не задан
export const DEFAULT_MIN_QUANTITY = 2;

export const getMinQuantity = (part: Pick<Part, 'minQuantity'>): number => part.minQuantity ?? DEFAULT_MIN_QUANTITY;

export const isLowStock = (part: Part): boolean => part.quantity <= getMinQuantity(part);
