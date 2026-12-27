import { Part, PrinterModel } from '../models/types';
import { isLowStock } from './stock';

export interface CriticalModel {
  key: string;
  name: string; // пусто — детали без моделей
  parts: Part[];
}

export interface CriticalBrand {
  key: string;
  brand: string; // пусто — без бренда
  count: number; // разных деталей: деталь нескольких моделей считается один раз
  models: CriticalModel[];
}

const compareNames = (a: string, b: string) => a.localeCompare(b, 'ru', { numeric: true });

// Критические остатки: бренд → модель → детали. Деталь показывается под каждой своей моделью
export const groupCriticalStock = (parts: Part[], models: PrinterModel[]): CriticalBrand[] => {
  const brands = new Map<string, CriticalBrand & { partIds: Set<string> }>();
  const put = (part: Part, brandName: string, modelKey: string, modelName: string) => {
    const brand = brandName.trim();
    const key = brand.toLowerCase();
    let group = brands.get(key);
    if (!group) {
      group = { key, brand, count: 0, models: [], partIds: new Set() };
      brands.set(key, group);
    }
    group.partIds.add(part.id);
    let model = group.models.find(m => m.key === modelKey);
    if (!model) {
      model = { key: modelKey, name: modelName, parts: [] };
      group.models.push(model);
    }
    if (!model.parts.some(p => p.id === part.id)) model.parts.push(part);
  };

  for (const part of parts.filter(isLowStock)) {
    // В старых данных вместо id модели может храниться её название
    const partModels = (part.compatibleModels || [])
      .map(idOrName => models.find(m => m.id === idOrName) || models.find(m => m.name === idOrName))
      .filter((m): m is PrinterModel => Boolean(m));
    if (partModels.length === 0) put(part, part.brand || '', '', '');
    else partModels.forEach(m => put(part, m.brand || part.brand || '', m.id, m.name));
  }

  const result = Array.from(brands.values()).map(({ partIds, ...group }) => ({ ...group, count: partIds.size }));
  result.forEach(group => {
    group.models.forEach(m => m.parts.sort((a, b) => compareNames(a.partNumber, b.partNumber)));
    // «Без модели» — в конце бренда
    group.models.sort((a, b) => Number(!a.key) - Number(!b.key) || compareNames(a.name, b.name));
  });
  return result.sort((a, b) => b.count - a.count || compareNames(a.brand, b.brand));
};
