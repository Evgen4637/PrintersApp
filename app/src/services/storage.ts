import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import { db } from '../firebase';
import i18n from '../i18n';
import { downloadTextFile, readTextFile } from '../utils/webFiles';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  runTransaction,
  Transaction,
  DocumentReference,
} from 'firebase/firestore';
import {
  Printer,
  PrinterModel,
  Part,
  KnowledgeBaseEntry,
  DailyReport,
  DailyReportEntry,
  DailyAction,
  Note,
  ReportsHistory,
  BrandItem,
  PrinterLog,
} from '../models/types';

export interface LocationItem {
  id: string;
  building: string;
  room: string;
  createdAt: string;
  updatedAt: string;
}

// Транзакция «детали + запись» не выполнена — ничего не изменено
export class PartsCommitError extends Error {
  constructor(message?: string) {
    super(message || i18n.t('common.partsCommitError'));
    this.name = 'PartsCommitError';
  }
}

// Изменение количества детали не выполнено из-за отсутствия связи с сервером (транзакция требует сети)
export class PartQuantityOfflineError extends PartsCommitError {
  constructor() {
    super(i18n.t('common.partQuantityOffline'));
    this.name = 'PartQuantityOfflineError';
  }
}

export const isPartQuantityOfflineError = (error: unknown): error is PartQuantityOfflineError =>
  error instanceof PartQuantityOfflineError;

// Переименование здания не выполнено (partial — изменено done из total записей, в остальных случаях ничего не изменено)
export class BuildingRenameError extends Error {
  constructor(
    public reason: 'exists' | 'offline' | 'partial' | 'tooMany' | 'failed',
    public done = 0,
    public total = 0
  ) {
    super(`Building rename: ${reason}`);
    this.name = 'BuildingRenameError';
  }
}

export const isPartsCommitError = (error: unknown): error is PartsCommitError =>
  error instanceof PartsCommitError;

// Изменение количества детали (delta > 0 — возврат, delta < 0 — списание)
type PartDelta = { partId: string; delta: number };

// Запись, выполняемая вместе с изменением количества деталей
type WriteOp =
  | { kind: 'set'; ref: DocumentReference; data: any; merge?: boolean }
  | { kind: 'update'; ref: DocumentReference; data: any }
  | { kind: 'delete'; ref: DocumentReference };

const isNetworkError = (error: any): boolean => {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return code === 'unavailable' || code === 'deadline-exceeded' || /offline|network/i.test(message);
};

// Firestore допускает не больше 500 записей в одной транзакции
export const MAX_TRANSACTION_WRITES = 500;

// Сколько ждать ответа сервера, прежде чем сообщить об отсутствии связи
const SERVER_READ_TIMEOUT_MS = 7000;

const withServerTimeout = <T>(promise: Promise<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('network timeout')), SERVER_READ_TIMEOUT_MS);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });

const STORAGE_KEYS = {
  PRINTERS: 'printers',
  MODELS: 'models',
  PARTS: 'parts',
  KNOWLEDGE: 'knowledgeBase',
  REPORTS: 'dailyReports',
  NOTES: 'notes',
  HISTORY: 'reportsHistory',
  LOCATIONS: 'locations',
  BRANDS: 'brands',
  PRINTER_LOGS: 'printer_logs',
};

const NOTES_LOCAL_KEY = '@notes_data';

let printers: Printer[] = [];
let models: PrinterModel[] = [];
let parts: Part[] = [];
let knowledgeBase: KnowledgeBaseEntry[] = [];
let dailyReports: DailyReport[] = [];
let notes: Note[] = [];
let reportsHistory: ReportsHistory[] = [];
let locations: LocationItem[] = [];
let brands: BrandItem[] = [];

let unsubscribeListeners: (() => void)[] = [];

let currentWorkspaceId: string | null = null;

export const setWorkspaceId = (id: string | null) => {
  console.log(`[storage.ts:setWorkspaceId] Setting workspaceId from "${currentWorkspaceId}" to "${id}"`);
  
  // 1. Отписываемся от всех старых прослушивателей
  if (unsubscribeListeners && unsubscribeListeners.length > 0) {
    console.log(`[storage.ts:setWorkspaceId] Unsubscribing ${unsubscribeListeners.length} active listeners...`);
    unsubscribeListeners.forEach(unsub => {
      try {
        if (typeof unsub === 'function') unsub();
      } catch (e) {
        console.error('[storage.ts:setWorkspaceId] Error unsubscribing:', e);
      }
    });
    unsubscribeListeners = [];
  }

  // 2. Устанавливаем новое значение текущей мастерской
  currentWorkspaceId = id;

  // 3. Сбрасываем в ноль локальные массивы в памяти
  printers = [];
  models = [];
  parts = [];
  knowledgeBase = [];
  dailyReports = [];
  notes = [];
  reportsHistory = [];
  locations = [];
  brands = [];

  // 4. Сбрасываем флаг инициализации
  if (storageServiceInstance) {
    storageServiceInstance.resetInitialization();
  }
};

/**
 * Ожидает установки workspaceId до 10 секунд с интервалом 100 мс.
 * Если workspaceId не установлен за это время — выбрасывает ошибку.
 */
const assertWorkspaceReady = (): Promise<void> => {
  if (currentWorkspaceId) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (currentWorkspaceId) {
        console.log(`[storage.ts:assertWorkspaceReady] workspaceId ready: "${currentWorkspaceId}"`);
        resolve();
      } else if (Date.now() - started > 10000) {
        reject(new Error('[storage.ts] Workspace ID is still null after 10s. Cannot perform Firestore operations.'));
      } else {
        setTimeout(check, 100);
      }
    };
    check();
  });
};

const getWorkspaceCollectionRef = (collectionKey: string) => {
  if (!currentWorkspaceId) {
    throw new Error(`[storage.ts] Workspace ID is not set. Cannot access collection "${collectionKey}".`);
  }
  return collection(db, 'workspaces', currentWorkspaceId, collectionKey);
};

const sanitizeData = <T extends Record<string, any>>(obj: T): T => {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj
      .filter(item => item !== undefined)
      .map(item => (typeof item === 'object' && item !== null ? sanitizeData(item) : item)) as unknown as T;
  }
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) {
      continue;
    }
    if (value !== null && typeof value === 'object') {
      result[key] = sanitizeData(value);
    } else {
      result[key] = value;
    }
  }
  return result as T;
};

const generateId = () => {
  return Date.now().toString() + '_' + Math.floor(Math.random() * 1000000).toString();
};

/** Локальная дата устройства в формате YYYY-MM-DD (а не UTC). */
export const toLocalDateString = (date: Date = new Date()): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/** Точное совпадение текста без учёта регистра и пробелов по краям; пустые строки не совпадают. */
const isSameText = (a?: string, b?: string): boolean => {
  const x = (a || '').trim().toLowerCase();
  const y = (b || '').trim().toLowerCase();
  return x.length > 0 && x === y;
};

class StorageService {
  private writeQueue: Promise<any> = Promise.resolve();
  private isInitialized = false;

  resetInitialization() {
    this.isInitialized = false;
  }

  private async enqueueWrite<T>(op: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(op);
    this.writeQueue = next.then(() => {}, () => {});
    return next;
  }

  private getNotesLocalKey(): string {
    return `@notes_data_${currentWorkspaceId || 'default'}`;
  }

  private async saveNotesLocally(notesData: Note[]): Promise<void> {
    try {
      await AsyncStorage.setItem(this.getNotesLocalKey(), JSON.stringify(notesData));
    } catch (e) {
      console.error('Error saving notes to AsyncStorage:', e);
    }
  }

  async initialize() {
    if (!currentWorkspaceId) {
      return;
    }
    if (this.isInitialized) return;

    // Unsubscribe any previous listeners
    unsubscribeListeners.forEach(unsub => unsub());
    unsubscribeListeners = [];

    // Set up real-time Firestore listeners for cloud collections (excluding local notes)
    const unsubPrinters = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTERS), snapshot => {
      printers = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as Printer));
    });

    const unsubModels = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.MODELS), snapshot => {
      models = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as PrinterModel));
    });

    const unsubParts = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.PARTS), snapshot => {
      parts = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as Part));
    });

    const unsubKB = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.KNOWLEDGE), snapshot => {
      knowledgeBase = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as KnowledgeBaseEntry));
    });

    const unsubReports = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.REPORTS), snapshot => {
      dailyReports = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as DailyReport));
    });

    const unsubHistory = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.HISTORY), snapshot => {
      reportsHistory = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as ReportsHistory));
    });

    const unsubLocations = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.LOCATIONS), snapshot => {
      locations = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as LocationItem));
    });

    const unsubBrands = onSnapshot(getWorkspaceCollectionRef(STORAGE_KEYS.BRANDS), snapshot => {
      brands = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as BrandItem));
    });

    unsubscribeListeners.push(
      unsubPrinters,
      unsubModels,
      unsubParts,
      unsubKB,
      unsubReports,
      unsubHistory,
      unsubLocations,
      unsubBrands
    );

    // Initial fetch from Firestore for cloud collections
    try {
      const [
        printersSnap,
        modelsSnap,
        partsSnap,
        kbSnap,
        reportsSnap,
        historySnap,
        locationsSnap,
        brandsSnap,
      ] = await Promise.all([
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTERS)),
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.MODELS)),
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.PARTS)),
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.KNOWLEDGE)),
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.REPORTS)),
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.HISTORY)),
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.LOCATIONS)),
        getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.BRANDS)),
      ]);

      printers = printersSnap.docs.map(d => ({ ...d.data(), id: d.id } as Printer));
      models = modelsSnap.docs.map(d => ({ ...d.data(), id: d.id } as PrinterModel));
      parts = partsSnap.docs.map(d => ({ ...d.data(), id: d.id } as Part));
      knowledgeBase = kbSnap.docs.map(d => ({ ...d.data(), id: d.id } as KnowledgeBaseEntry));
      dailyReports = reportsSnap.docs.map(d => ({ ...d.data(), id: d.id } as DailyReport));
      reportsHistory = historySnap.docs.map(d => ({ ...d.data(), id: d.id } as ReportsHistory));
      locations = locationsSnap.docs.map(d => ({ ...d.data(), id: d.id } as LocationItem));
      brands = brandsSnap.docs.map(d => ({ ...d.data(), id: d.id } as BrandItem));

      // Load local notes from AsyncStorage
      const localNotesJson = await AsyncStorage.getItem(this.getNotesLocalKey());
      notes = localNotesJson ? JSON.parse(localNotesJson) : [];
    } catch (error) {
      console.error('Error initializing Firestore storage:', error);
    }

    this.isInitialized = true;
  }

  // Общие методы CRUD
  async getAll<T>(key: string): Promise<T[]> {
    switch (key) {
      case STORAGE_KEYS.PRINTERS: return printers as unknown as T[];
      case STORAGE_KEYS.MODELS: return models as unknown as T[];
      case STORAGE_KEYS.PARTS: return parts as unknown as T[];
      case STORAGE_KEYS.KNOWLEDGE: return knowledgeBase as unknown as T[];
      case STORAGE_KEYS.REPORTS: return dailyReports as unknown as T[];
      case STORAGE_KEYS.NOTES: return (await this.getNotes()) as unknown as T[];
      case STORAGE_KEYS.HISTORY: return reportsHistory as unknown as T[];
      case STORAGE_KEYS.LOCATIONS: return locations as unknown as T[];
      case STORAGE_KEYS.BRANDS: return brands as unknown as T[];
      default: return [];
    }
  }

  async getById<T>(key: string, id: string): Promise<T | undefined> {
    const items = await this.getAll<T>(key);
    return items.find(item => (item as any).id === id);
  }

  async add<T extends Record<string, any>>(
    key: string,
    item: T
  ): Promise<T & { id: string; createdAt: string; updatedAt: string }> {
    if (key === STORAGE_KEYS.NOTES) {
      return (await this.addNote(item as any)) as unknown as T & { id: string; createdAt: string; updatedAt: string };
    }
    return this.enqueueWrite(() => this._add<T>(key, item));
  }

  private async _add<T extends Record<string, any>>(
    key: string,
    item: T
  ): Promise<T & { id: string; createdAt: string; updatedAt: string }> {
    await assertWorkspaceReady();
    const id = (item as any).id || generateId();
    const newItem = sanitizeData({
      ...item,
      id,
      createdAt: (item as any).createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await setDoc(doc(getWorkspaceCollectionRef(key), id), newItem);
    return newItem as T & { id: string; createdAt: string; updatedAt: string };
  }

  async update<T extends { id: string; createdAt: string; updatedAt: string }>(
    key: string,
    id: string,
    updates: Partial<T>
  ): Promise<T | null> {
    if (key === STORAGE_KEYS.NOTES) {
      return (await this.updateNote(id, updates as any)) as unknown as T | null;
    }
    return this.enqueueWrite(() => this._update<T>(key, id, updates));
  }

  private async _update<T extends { id: string; createdAt: string; updatedAt: string }>(
    key: string,
    id: string,
    updates: Partial<T>
  ): Promise<T | null> {
    await assertWorkspaceReady();
    const docRef = doc(getWorkspaceCollectionRef(key), id);
    const updateData = sanitizeData({
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    await updateDoc(docRef, updateData as any);

    const items = await this.getAll<T>(key);
    const existing = items.find(item => item.id === id);
    if (existing) {
      return { ...existing, ...updateData } as T;
    }
    return null;
  }

  async delete(key: string, id: string): Promise<boolean> {
    if (key === STORAGE_KEYS.NOTES) {
      return await this.deleteNote(id);
    }
    return this.enqueueWrite(() => this._delete(key, id));
  }

  private async _delete(key: string, id: string): Promise<boolean> {
    await assertWorkspaceReady();
    const docRef = doc(getWorkspaceCollectionRef(key), id);
    await deleteDoc(docRef);
    return true;
  }

  // Специфичные методы для каждой сущности
  async getPrinters(): Promise<Printer[]> {
    const printers = await this.getAll<Printer>(STORAGE_KEYS.PRINTERS);
    return printers.filter(p => !p.archived);
  }

  async getArchivedPrinters(): Promise<Printer[]> {
    const printers = await this.getAll<Printer>(STORAGE_KEYS.PRINTERS);
    return printers.filter(p => p.archived === true);
  }

  async addPrinter(printer: Partial<Printer>): Promise<Printer> {
    return this.add<Printer>(STORAGE_KEYS.PRINTERS, printer as Printer);
  }

  async updatePrinter(id: string, updates: Partial<Printer>): Promise<Printer | null> {
    return this.update<Printer>(STORAGE_KEYS.PRINTERS, id, updates);
  }

  async deletePrinter(id: string): Promise<boolean> {
    return this.enqueueWrite(async () => {
      const allLogs = await this.getPrinterLogs();
      const hasHistory = allLogs.some(log => log.printerId === id);

      if (hasHistory) {
        // Мягкое удаление / Архивация
        await this._update<Printer>(STORAGE_KEYS.PRINTERS, id, { archived: true });
        return true;
      } else {
        // Физическое полное удаление
        await this._delete(STORAGE_KEYS.PRINTERS, id);
        return true;
      }
    });
  }

  async restorePrinter(id: string): Promise<boolean> {
    return this.enqueueWrite(async () => {
      await this._update<Printer>(STORAGE_KEYS.PRINTERS, id, { archived: false });
      return true;
    });
  }

  async getModels(): Promise<PrinterModel[]> {
    return this.getAll<PrinterModel>(STORAGE_KEYS.MODELS);
  }

  async addModel(model: Partial<PrinterModel>): Promise<PrinterModel> {
    const id = model.id || generateId();
    const newModel: PrinterModel = sanitizeData({
      ...model,
      id,
      name: model.name || '',
      description: model.description || '',
      createdAt: model.createdAt || new Date().toISOString(),
    });
    await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.MODELS), id), newModel);
    return newModel;
  }

  async updateModel(id: string, updates: Partial<PrinterModel>): Promise<PrinterModel | null> {
    const docRef = doc(getWorkspaceCollectionRef(STORAGE_KEYS.MODELS), id);
    const sanitizedUpdates = sanitizeData(updates);
    await updateDoc(docRef, sanitizedUpdates as any);
    const existing = models.find(m => m.id === id);
    return existing ? ({ ...existing, ...sanitizedUpdates } as PrinterModel) : null;
  }

  async deleteModel(id: string): Promise<boolean> {
    return this.delete(STORAGE_KEYS.MODELS, id);
  }

  async getBrands(): Promise<BrandItem[]> {
    return this.getAll<BrandItem>(STORAGE_KEYS.BRANDS);
  }

  async addBrand(name: string): Promise<BrandItem> {
    const trimmed = name.trim();
    const existing = brands.find(b => b.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      return existing;
    }
    return this.add<BrandItem>(STORAGE_KEYS.BRANDS, {
      name: trimmed,
    } as BrandItem);
  }

  // Сколько принтеров (включая архивные), деталей и статей Базы знаний используют бренд
  async getBrandUsage(brandName: string): Promise<{ printers: number; parts: number; articles: number }> {
    const name = brandName.trim().toLowerCase();
    const [allPrinters, allParts, allArticles] = await Promise.all([
      this.getAll<Printer>(STORAGE_KEYS.PRINTERS),
      this.getAll<Part>(STORAGE_KEYS.PARTS),
      this.getAll<KnowledgeBaseEntry>(STORAGE_KEYS.KNOWLEDGE),
    ]);
    const matches = (b?: string) => !!b && b.trim().toLowerCase() === name;
    return {
      printers: allPrinters.filter(p => matches(p.brand)).length,
      parts: allParts.filter(p => matches(p.brand)).length,
      articles: allArticles.filter(a => matches(a.brand)).length,
    };
  }

  async deleteBrand(idOrName: string): Promise<boolean> {
    const target = brands.find(b => b.id === idOrName || b.name.toLowerCase() === idOrName.toLowerCase());
    if (target) {
      return this.delete(STORAGE_KEYS.BRANDS, target.id);
    }
    return false;
  }

  async getParts(): Promise<Part[]> {
    return this.getAll<Part>(STORAGE_KEYS.PARTS);
  }

  async addPart(part: Partial<Part>): Promise<Part> {
    return this.add<Part>(STORAGE_KEYS.PARTS, part as Part);
  }

  async updatePart(id: string, updates: Partial<Part>): Promise<Part | null> {
    return this.update<Part>(STORAGE_KEYS.PARTS, id, updates);
  }

  async adjustPartQuantity(partId: string, delta: number): Promise<Part | null> {
    return this.enqueueWrite(() => this._adjustPartQuantity(partId, delta));
  }

  private async _adjustPartQuantity(partId: string, delta: number): Promise<Part | null> {
    const part = parts.find(p => p.id === partId);
    if (part) {
      const result = await this._commitPartsChange([{ partId, delta }], []);
      const newQuantity = result.get(partId);
      return newQuantity === undefined ? null : { ...part, quantity: newQuantity };
    }
    return null;
  }

  // Изменение количества нескольких деталей и связанные записи (история, отчёт) — одной транзакцией Firestore:
  // всё или ничего. Сначала читаются все детали, потом выполняются записи; количество не уходит ниже 0.
  // Транзакция используется всегда, даже без деталей: без сети — одно и то же сообщение, а не зависание до появления связи.
  // Возвращает новые количества по id деталей.
  private async _commitPartsChange(deltas: PartDelta[], ops: WriteOp[]): Promise<Map<string, number>> {
    await assertWorkspaceReady();

    const totals = new Map<string, number>();
    for (const { partId, delta } of deltas) {
      if (!partId || !delta) continue;
      totals.set(partId, (totals.get(partId) || 0) + delta);
    }

    const partsCollection = getWorkspaceCollectionRef(STORAGE_KEYS.PARTS);
    let result: Map<string, number>;
    try {
      result = await runTransaction(db, async (transaction: Transaction) => {
        // 1. Все чтения — до записей
        const snapshots = [];
        for (const partId of totals.keys()) {
          snapshots.push({ partId, snap: await transaction.get(doc(partsCollection, partId)) });
        }

        // 2. Записи
        const now = new Date().toISOString();
        const newQuantities = new Map<string, number>();
        for (const { partId, snap } of snapshots) {
          if (!snap.exists()) continue;
          const current = Number(snap.data().quantity) || 0;
          const newQuantity = Math.max(0, current + (totals.get(partId) || 0));
          transaction.update(snap.ref, { quantity: newQuantity, updatedAt: now });
          newQuantities.set(partId, newQuantity);
        }
        for (const op of ops) {
          if (op.kind === 'set') {
            if (op.merge) transaction.set(op.ref, op.data, { merge: true });
            else transaction.set(op.ref, op.data);
          } else if (op.kind === 'update') {
            transaction.update(op.ref, op.data);
          } else {
            transaction.delete(op.ref);
          }
        }
        return newQuantities;
      });
    } catch (error) {
      console.error('[storage.ts:_commitPartsChange] Transaction failed:', error);
      if (isNetworkError(error)) {
        throw new PartQuantityOfflineError();
      }
      throw new PartsCommitError();
    }

    // Обновляем локальный кэш сразу, не дожидаясь onSnapshot
    for (const [partId, quantity] of result.entries()) {
      const cached = parts.find(p => p.id === partId);
      if (cached) cached.quantity = quantity;
    }
    return result;
  }

  async getKnowledgeBase(): Promise<KnowledgeBaseEntry[]> {
    return this.getAll<KnowledgeBaseEntry>(STORAGE_KEYS.KNOWLEDGE);
  }

  async addKnowledgeEntry(entry: Partial<KnowledgeBaseEntry>): Promise<KnowledgeBaseEntry> {
    const sanitizedEntry = sanitizeData({
      ...entry,
      steps: entry.steps || [],
      relatedParts: entry.relatedParts || [],
      compatibleModels: entry.compatibleModels || [],
    });
    return this.add<KnowledgeBaseEntry>(STORAGE_KEYS.KNOWLEDGE, sanitizedEntry as KnowledgeBaseEntry);
  }

  async updateKnowledgeEntry(id: string, updates: Partial<KnowledgeBaseEntry>): Promise<KnowledgeBaseEntry | null> {
    const sanitizedUpdates = sanitizeData(updates);
    return this.update<KnowledgeBaseEntry>(STORAGE_KEYS.KNOWLEDGE, id, sanitizedUpdates);
  }

  async getDailyReports(): Promise<DailyReport[]> {
    return this.getAll<DailyReport>(STORAGE_KEYS.REPORTS);
  }

  async getDailyReportByDate(date: string): Promise<DailyReport | undefined> {
    const reports = await this.getDailyReports();
    return reports.find(r => r.date === date);
  }

  async addDailyReport(report: Partial<DailyReport>): Promise<DailyReport> {
    return this.enqueueWrite(() => this._addDailyReport(report));
  }

  private async _addDailyReport(report: Partial<DailyReport>): Promise<DailyReport> {
    await assertWorkspaceReady();
    const existing = await this.getDailyReportByDate(report.date || '');
    if (existing) {
      const updated = await this._update<DailyReport>(STORAGE_KEYS.REPORTS, existing.id, {
        entries: report.entries,
      });
      if (!updated) {
        throw new Error('Не удалось обновить ежедневный отчет');
      }
      return updated;
    }
    const added = await this._add<DailyReport>(STORAGE_KEYS.REPORTS, report as DailyReport);
    return added;
  }

  async finishDay(date: string): Promise<ReportsHistory | null> {
    return this.enqueueWrite(() => this._finishDay(date));
  }

  private async _finishDay(date: string): Promise<ReportsHistory | null> {
    await assertWorkspaceReady();
    const existing = await this.getDailyReportByDate(date);
    if (!existing) {
      return null;
    }

    const historyEntry: ReportsHistory = {
      id: generateId(),
      date: existing.date,
      report: { ...existing },
      completedAt: new Date().toISOString(),
    };

    await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.HISTORY), historyEntry.id), historyEntry);

    // Обнуляем текущий отчет
    await updateDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.REPORTS), existing.id), {
      entries: [],
      updatedAt: new Date().toISOString(),
    });

    return historyEntry;
  }

  async getReportsHistory(): Promise<ReportsHistory[]> {
    return reportsHistory;
  }

  async getReportsHistoryByPrinter(printerName: string): Promise<ReportsHistory[]> {
    return reportsHistory.filter(history =>
      history.report.entries.some(entry =>
        entry.printerName.toLowerCase().includes(printerName.toLowerCase())
      )
    );
  }

  async addToDailyReport(
    printerName: string,
    part: { id: string; partNumber: string; description: string },
    quantity: number,
    actionType: DailyAction['actionType'],
    description?: string
  ): Promise<DailyReport> {
    return this.enqueueWrite(() =>
      this._addToDailyReport(printerName, part, quantity, actionType, description)
    );
  }

  private async _addToDailyReport(
    printerName: string,
    part: { id: string; partNumber: string; description: string },
    quantity: number,
    actionType: DailyAction['actionType'],
    description?: string
  ): Promise<DailyReport> {
    const today = toLocalDateString();
    const existing = await this.getDailyReportByDate(today);

    const partDisplayName = (part && part.id && (part.partNumber || part.description) && quantity > 0)
      ? (part.partNumber && part.description ? `${part.partNumber} - ${part.description}` : (part.partNumber || part.description))
      : 'без списания';

    const newAction: DailyAction = {
      id: `action_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      partId: part.id || '',
      partName: partDisplayName,
      quantity: quantity || 0,
      actionType: actionType || 'other',
      timestamp: new Date().toISOString(),
      description: description || '',
      printerName: printerName || 'Не указан',
    };

    const newEntry: DailyReportEntry = {
      printerId: '',
      printerName,
      actions: [newAction],
    };

    let entries: DailyReportEntry[] = existing?.entries ? [...existing.entries] : [];

    const entryIndex = entries.findIndex(e => e.printerName === printerName);
    if (entryIndex !== -1) {
      entries[entryIndex] = {
        ...entries[entryIndex],
        actions: [...entries[entryIndex].actions, newAction],
      };
    } else {
      entries.push(newEntry);
    }

    const report: Omit<DailyReport, 'id' | 'createdAt' | 'updatedAt'> = {
      date: today,
      entries,
    };

    return this._addDailyReport(report);
  }

  async getDailyReportGroupedByPrinter(date?: string): Promise<Map<string, DailyReportEntry[]>> {
    const targetDate = date || toLocalDateString();
    const report = await this.getDailyReportByDate(targetDate);
    const printerLogs = await this.getPrinterLogs();
    const printersList = await this.getPrinters();

    const grouped = new Map<string, DailyReportEntry[]>();
    
    // 1. Из отчета дня (Задачи / Списания из DailyReport)
    if (report) {
      for (const entry of report.entries) {
        const existing = grouped.get(entry.printerName) || [];
        existing.push(entry);
        grouped.set(entry.printerName, existing);
      }
    }

    // 2. Из истории принтеров (PrinterLog за указанную дату)
    const targetDateLogs = printerLogs.filter(log => {
      if (!log.date) return false;
      const d = new Date(log.date);
      return isNaN(d.getTime()) ? log.date.startsWith(targetDate) : toLocalDateString(d) === targetDate;
    });
    for (const log of targetDateLogs) {
      const printer = printersList.find(p => p.id === log.printerId);
      const printerName = printer ? printer.name : 'Не указан';
      
      const existingEntries = grouped.get(printerName) || [];
      let entryToUse: DailyReportEntry;
      if (existingEntries.length > 0) {
        entryToUse = existingEntries[0];
      } else {
        entryToUse = {
          printerId: log.printerId,
          printerName,
          actions: [],
        };
        grouped.set(printerName, [entryToUse]);
      }

      if (log.partsDeducted && log.partsDeducted.length > 0) {
        for (let pIdx = 0; pIdx < log.partsDeducted.length; pIdx++) {
          const pItem = log.partsDeducted[pIdx];
          const logAction: DailyAction = {
            id: `${log.id}_${pItem.partId}_${pIdx}`,
            noteId: log.noteId,
            partId: pItem.partId,
            partName: pItem.partName || 'Деталь',
            quantity: pItem.quantity || 1,
            actionType: log.type || 'Обслуживание',
            timestamp: log.date,
            description: log.description,
            printerName,
          };
          const hasDuplicate = entryToUse.actions.some(a =>
            a.id === logAction.id || (a.timestamp === log.date && a.partId === pItem.partId && a.partName === logAction.partName)
          );
          if (!hasDuplicate) {
            entryToUse.actions.push(logAction);
          }
        }
      } else {
        const logAction: DailyAction = {
          id: log.id,
          noteId: log.noteId,
          partId: log.partId || '',
          partName: log.partName || (log.partId ? 'Деталь' : 'без списания'),
          quantity: log.quantityDeducted || (log.partId ? 1 : 0),
          actionType: log.type || 'Обслуживание',
          timestamp: log.date,
          description: log.description,
          printerName,
        };
        const hasDuplicate = entryToUse.actions.some(a =>
          a.timestamp === log.date || (a.description === log.description && a.partName === logAction.partName)
        );
        if (!hasDuplicate) {
          entryToUse.actions.push(logAction);
        }
      }
    }

    return grouped;
  }

  // Заметки — локальное хранение в AsyncStorage для каждого устройства

  async getNotes(): Promise<Note[]> {
    try {
      const key = this.getNotesLocalKey();
      const localNotesJson = await AsyncStorage.getItem(key);
      console.log(`[storage.ts:getNotes] key=${key}, found=${!!localNotesJson}`);
      notes = localNotesJson ? JSON.parse(localNotesJson) : [];
    } catch (e) {
      console.error('[storage.ts:getNotes] Error loading notes from AsyncStorage:', e);
    }
    return [...notes].sort((a, b) => (a.completed === b.completed ? 0 : a.completed ? 1 : -1));
  }

  // Внутренняя реализация — не использует enqueueWrite, безопасно вызывать внутри других операций очереди
  private async _updateNoteLocal(id: string, updates: Partial<Note>): Promise<Note | null> {
    const key = this.getNotesLocalKey();
    console.log(`[storage.ts:_updateNoteLocal] key=${key}, id=${id}, updates=`, updates);
    const localNotesJson = await AsyncStorage.getItem(key);
    let currentNotes: Note[] = localNotesJson ? JSON.parse(localNotesJson) : notes;

    const index = currentNotes.findIndex(n => n.id === id);
    if (index !== -1) {
      currentNotes[index] = {
        ...currentNotes[index],
        ...updates,
        updatedAt: new Date().toISOString(),
      };
      notes = [...currentNotes];
      await AsyncStorage.setItem(key, JSON.stringify(notes));
      console.log(`[storage.ts:_updateNoteLocal] SUCCESS id=${id}, completed=${currentNotes[index].completed}`);
      return notes[index];
    }
    console.warn(`[storage.ts:_updateNoteLocal] Note id=${id} NOT FOUND in ${currentNotes.length} notes`);
    return null;
  }

  // Публичный метод — ставит операцию в очередь
  async updateNote(id: string, updates: Partial<Note>): Promise<Note | null> {
    return this.enqueueWrite(async () => {
      try {
        return await this._updateNoteLocal(id, updates);
      } catch (e) {
        console.error('[storage.ts:updateNote] Error updating note in AsyncStorage:', e);
        throw e;
      }
    });
  }

  async addNote(note: Omit<Note, 'id' | 'createdAt' | 'updatedAt'>): Promise<Note> {
    return this.enqueueWrite(async () => {
      try {
        const key = this.getNotesLocalKey();
        console.log(`[storage.ts:addNote] START key=${key}, title="${note.title}"`);
        const existing = await AsyncStorage.getItem(key);
        const currentNotes: Note[] = existing ? JSON.parse(existing) : [];

        const newNote: Note = {
          title: note.title || '',
          content: note.content || '',
          completed: !!note.completed,
          id: generateId(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        const updated = [newNote, ...currentNotes];
        notes = updated;
        await AsyncStorage.setItem(key, JSON.stringify(updated));
        console.log(`[storage.ts:addNote] SUCCESS id=${newNote.id}, total=${updated.length}`);
        return newNote;
      } catch (e) {
        console.error('[storage.ts:addNote] Error adding note to AsyncStorage:', e);
        throw e;
      }
    });
  }

  // Внутренняя реализация удаления без enqueueWrite
  private async _deleteNoteLocal(id: string): Promise<boolean> {
    const key = this.getNotesLocalKey();
    console.log(`[storage.ts:_deleteNoteLocal] key=${key}, id=${id}`);
    const localNotesJson = await AsyncStorage.getItem(key);
    let currentNotes: Note[] = localNotesJson ? JSON.parse(localNotesJson) : notes;

    const initialLen = currentNotes.length;
    currentNotes = currentNotes.filter(n => n.id !== id);
    if (currentNotes.length !== initialLen) {
      notes = [...currentNotes];
      await AsyncStorage.setItem(key, JSON.stringify(notes));
      console.log(`[storage.ts:_deleteNoteLocal] SUCCESS id=${id}, remaining=${currentNotes.length}`);
      return true;
    }
    console.warn(`[storage.ts:_deleteNoteLocal] Note id=${id} not found`);
    return false;
  }

  // Публичный метод — ставит операцию в очередь
  async deleteNote(id: string): Promise<boolean> {
    return this.enqueueWrite(async () => {
      try {
        return await this._deleteNoteLocal(id);
      } catch (e) {
        console.error('[storage.ts:deleteNote] Error deleting note from AsyncStorage:', e);
        throw e;
      }
    });
  }

  async deleteDailyAction(dateOrActionId: string, printerName?: string, actionIdParam?: string | number): Promise<boolean> {
    return this.enqueueWrite(async () => {
      try {
        if (!currentWorkspaceId) {
          console.error('[storage.ts:deleteDailyAction] ABORTED: workspaceId is null. Cannot perform Firestore operations.');
          return false;
        }
        const actionId = String(actionIdParam || dateOrActionId);
        console.log(`[storage.ts:deleteDailyAction] START searching for actionId=${actionId}, workspaceId=${currentWorkspaceId}`);

        // 1. Поиск во всех DailyReport
        const reports = await this.getDailyReports();
        for (const report of reports) {
          let reportModified = false;
          let foundAction: DailyAction | null = null;
          const deltas: PartDelta[] = [];
          // Работаем с копией: кэш меняем только после успешной транзакции
          const entries: DailyReportEntry[] = JSON.parse(JSON.stringify(report.entries));

          for (let eIdx = entries.length - 1; eIdx >= 0; eIdx--) {
            const entry = entries[eIdx];
            const targetActionIdx = entry.actions.findIndex(a =>
              (a.id && String(a.id) === actionId) ||
              a.timestamp === actionId ||
              String(a.timestamp) === actionId
            );

            if (targetActionIdx !== -1) {
              foundAction = entry.actions[targetActionIdx];
              console.log(`[storage.ts:deleteDailyAction] Action found in DailyReport ${report.id}:`, foundAction);

              // Возврат детали на склад при списании
              if (foundAction.partId && foundAction.quantity && foundAction.quantity > 0) {
                deltas.push({ partId: foundAction.partId, delta: foundAction.quantity });
              }

              // Удаляем акшн из массива действий
              entry.actions.splice(targetActionIdx, 1);
              reportModified = true;

              if (entry.actions.length === 0) {
                entries.splice(eIdx, 1);
              }
            }
          }

          if (reportModified) {
            console.log(`[storage.ts:deleteDailyAction] Updating DailyReport ${report.id} in Firestore (with restock: ${deltas.length})...`);
            const docRef = doc(getWorkspaceCollectionRef(STORAGE_KEYS.REPORTS), report.id);
            await this._commitPartsChange(deltas, [
              { kind: 'set', ref: docRef, data: { entries, updatedAt: new Date().toISOString() }, merge: true },
            ]);
            report.entries = entries;
            console.log(`[storage.ts:deleteDailyAction] DailyReport updated successfully.`);

            // Сброс статуса связанной задачи в false (через updateNote)
            if (foundAction) {
              try {
                const notesList = await this.getNotes();
                const targetNote = foundAction.noteId
                  ? notesList.find(n => n.id === foundAction!.noteId)
                  : notesList.find(n => n.completed && isSameText(n.title, foundAction!.description));
                if (targetNote) {
                  const hasOtherActionsForNote = entries.some(e =>
                    e.actions.some(a => a.noteId && a.noteId === targetNote.id)
                  );
                  if (!hasOtherActionsForNote) {
                    console.log(`[storage.ts:deleteDailyAction] Resetting task ${targetNote.id} ("${targetNote.title}") to completed=false`);
                    await this._updateNoteLocal(targetNote.id, { completed: false });
                  }
                }
              } catch (noteErr) {
                console.warn('[storage.ts:deleteDailyAction] Could not reset task completed status:', noteErr);
              }
            }

            return true;
          }
        }

        // 2. Поиск в PrinterLog
        // Только с сервера: без сети getDocs вернул бы пустой кэш, и запись со списанием осталась бы
        const logs = await this._getPrinterLogsFromServer();
        const targetLog = logs.find(log =>
          log.id === actionId ||
          actionId.startsWith(`${log.id}_`) ||
          log.date === actionId ||
          String(log.date) === actionId
        );

        if (targetLog) {
          console.log(`[storage.ts:deleteDailyAction] Action found in PrinterLog:`, targetLog);

          const logDocRef = doc(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS), targetLog.id);
          const isCompoundId = actionId.startsWith(`${targetLog.id}_`);
          // Возврат деталей при полном удалении лога
          const deltas: PartDelta[] = [];

          if (isCompoundId && targetLog.partsDeducted && targetLog.partsDeducted.length > 0) {
            const remainder = actionId.slice(targetLog.id.length + 1);
            const lastUnderscore = remainder.lastIndexOf('_');
            const targetPartId = lastUnderscore !== -1 ? remainder.slice(0, lastUnderscore) : remainder;
            const rawIndex = lastUnderscore !== -1 ? parseInt(remainder.slice(lastUnderscore + 1), 10) : -1;

            let targetIndex = -1;
            if (
              !isNaN(rawIndex) &&
              rawIndex >= 0 &&
              rawIndex < targetLog.partsDeducted.length &&
              targetLog.partsDeducted[rawIndex].partId === targetPartId
            ) {
              targetIndex = rawIndex;
            } else {
              targetIndex = targetLog.partsDeducted.findIndex(p => p.partId === targetPartId);
            }

            if (targetIndex !== -1) {
              const removedItem = targetLog.partsDeducted[targetIndex];
              if (removedItem && removedItem.partId) {
                console.log(`[storage.ts:deleteDailyAction] Restocking targeted part ${removedItem.partId}: +${removedItem.quantity || 1}`);
                deltas.push({ partId: removedItem.partId, delta: removedItem.quantity || 1 });
              }

              targetLog.partsDeducted.splice(targetIndex, 1);

              // Если в логе еще остаются другие детали — обновляем базовый лог в PRINTER_LOGS
              if (targetLog.partsDeducted.length > 0) {
                console.log(`[storage.ts:deleteDailyAction] Preserving PrinterLog ${targetLog.id} with ${targetLog.partsDeducted.length} remaining parts.`);
                await this._commitPartsChange(deltas, [
                  {
                    kind: 'update',
                    ref: logDocRef,
                    data: sanitizeData({
                      partsDeducted: targetLog.partsDeducted,
                      partId: targetLog.partsDeducted.length === 1 ? targetLog.partsDeducted[0].partId : '',
                      partName: targetLog.partsDeducted.length === 1 ? targetLog.partsDeducted[0].partName : '',
                      quantityDeducted: targetLog.partsDeducted.length === 1 ? targetLog.partsDeducted[0].quantity : 0,
                    }),
                  },
                ]);
                return true;
              } else {
                // Детали закончились. Проверяем, есть ли описание работ
                const hasDescription = Boolean(
                  targetLog.description &&
                  targetLog.description.trim() &&
                  targetLog.description.trim() !== 'Обслуживание'
                );

                if (hasDescription) {
                  console.log(`[storage.ts:deleteDailyAction] Parts exhausted, but work description remains. Updating PrinterLog ${targetLog.id} to no write-off.`);
                  await this._commitPartsChange(deltas, [
                    {
                      kind: 'update',
                      ref: logDocRef,
                      data: sanitizeData({
                        partsDeducted: [],
                        partId: '',
                        partName: 'без списания',
                        quantityDeducted: 0,
                      }),
                    },
                  ]);
                  return true;
                }
              }
            }
          } else {
            // Удаление всего лога (не составной ID или одиночная запись)
            if (targetLog.partsDeducted && targetLog.partsDeducted.length > 0) {
              for (const pItem of targetLog.partsDeducted) {
                deltas.push({ partId: pItem.partId, delta: pItem.quantity || 1 });
              }
            } else if (targetLog.partId && targetLog.quantityDeducted && targetLog.quantityDeducted > 0) {
              deltas.push({ partId: targetLog.partId, delta: targetLog.quantityDeducted });
            }
          }

          // Полное удаление лога вместе с возвратом деталей — одной транзакцией
          await this._commitPartsChange(deltas, [{ kind: 'delete', ref: logDocRef }]);
          console.log(`[storage.ts:deleteDailyAction] PrinterLog deleted successfully.`);

          // Сброс статуса связанной задачи в false
          try {
            const notesList = await this.getNotes();
            const targetNote = targetLog.noteId
              ? notesList.find(n => n.id === targetLog.noteId)
              : notesList.find(n => n.completed && isSameText(n.title, targetLog.description));
            if (targetNote) {
              console.log(`[storage.ts:deleteDailyAction] Resetting task ${targetNote.id} ("${targetNote.title}") to completed=false`);
              await this._updateNoteLocal(targetNote.id, { completed: false });
            }
          } catch (noteErr) {
            console.warn('[storage.ts:deleteDailyAction] Could not reset task completed status:', noteErr);
          }

          return true;
        }

        console.log(`[storage.ts:deleteDailyAction] Action with ID=${actionId} not found in any report or log.`);
        return false;
      } catch (error: any) {
        console.error('[storage.ts:deleteDailyAction] ERROR during deletion:', error);
        if (isPartsCommitError(error)) throw error;
        return false;
      }
    });
  }

  async cancelNoteCompletion(noteId: string, noteTitle: string): Promise<boolean> {
    return this.enqueueWrite(async () => {
      try {
        console.log(`[storage.ts:cancelNoteCompletion] START noteId=${noteId}, noteTitle="${noteTitle}"`);

        // 1. Сбрасываем статус задачи (completed: false) — только AsyncStorage, не требует workspaceId
        try {
          const result = await this._updateNoteLocal(noteId, { completed: false });
          console.log(`[storage.ts:cancelNoteCompletion] Task ${noteId} status set to completed=false. result=`, result);
        } catch (updateErr) {
          console.warn('[storage.ts:cancelNoteCompletion] Warning updating note status:', updateErr);
        }

        // Остальные операции идут в Firestore — ждём workspaceId
        if (!currentWorkspaceId) {
          console.log('[storage.ts:cancelNoteCompletion] No workspaceId, skipping Firestore cleanup (note status already saved).');
          return true;
        }

        // Возврат всех деталей, удаление записи истории и правка отчётов — одной транзакцией
        const deltas: PartDelta[] = [];
        const ops: WriteOp[] = [];

        // 2. Ищем соответствующую запись в PrinterLog
        console.log('[storage.ts:cancelNoteCompletion] Searching PrinterLog for matching entry...');
        // Только с сервера: без сети getDocs вернул бы пустой кэш — задача стала бы невыполненной, а запись и списание остались
        const allLogs = await this._getPrinterLogsFromServer();
        // Сначала ищем строго по noteId. По названию — только среди старых записей без noteId и только точное совпадение,
        // чтобы не удалить чужую запись, в описании которой просто встречается название задачи.
        const matchingLog =
          allLogs.find(l => l.noteId === noteId) ||
          allLogs.find(l => !l.noteId && isSameText(l.description, noteTitle));

        let partsRestocked = false;
        if (matchingLog) {
          console.log(`[storage.ts:cancelNoteCompletion] Found matching PrinterLog id=${matchingLog.id}`);
          if (matchingLog.partsDeducted && matchingLog.partsDeducted.length > 0) {
            for (const pItem of matchingLog.partsDeducted) {
              const returnQty = pItem.quantity || 1;
              console.log(`[storage.ts:cancelNoteCompletion] Restocking part ${pItem.partId}: +${returnQty}`);
              deltas.push({ partId: pItem.partId, delta: returnQty });
            }
            partsRestocked = true;
          } else if (matchingLog.partId && matchingLog.quantityDeducted && matchingLog.quantityDeducted > 0) {
            console.log(`[storage.ts:cancelNoteCompletion] Restocking part ${matchingLog.partId}: +${matchingLog.quantityDeducted}`);
            deltas.push({ partId: matchingLog.partId, delta: matchingLog.quantityDeducted });
            partsRestocked = true;
          }
          ops.push({ kind: 'delete', ref: doc(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS), matchingLog.id) });
        } else {
          console.log('[storage.ts:cancelNoteCompletion] No matching PrinterLog found.');
        }

        // 3. Ищем записи в DailyReport (работаем с копиями, кэш меняем после успешной транзакции)
        console.log('[storage.ts:cancelNoteCompletion] Searching DailyReports for matching actions...');
        const reports = await this.getDailyReports();
        const modifiedReports: Array<{ report: DailyReport; entries: DailyReportEntry[] }> = [];
        for (const report of reports) {
          let reportModified = false;
          const entries: DailyReportEntry[] = JSON.parse(JSON.stringify(report.entries));
          for (let eIdx = entries.length - 1; eIdx >= 0; eIdx--) {
            const entry = entries[eIdx];
            for (let aIdx = entry.actions.length - 1; aIdx >= 0; aIdx--) {
              const a = entry.actions[aIdx];
              const isMatch = a.noteId
                ? a.noteId === noteId
                : (isSameText(a.description, noteTitle) || isSameText(a.actionType, noteTitle));

              if (isMatch) {
                console.log(`[storage.ts:cancelNoteCompletion] Found matching action in report ${report.id}:`, a);
                if (!partsRestocked && a.partId && a.quantity && a.quantity > 0) {
                  deltas.push({ partId: a.partId, delta: a.quantity });
                }
                entry.actions.splice(aIdx, 1);
                reportModified = true;
              }
            }

            if (entry.actions.length === 0) {
              entries.splice(eIdx, 1);
              reportModified = true;
            }
          }

          if (reportModified) {
            ops.push({
              kind: 'set',
              ref: doc(getWorkspaceCollectionRef(STORAGE_KEYS.REPORTS), report.id),
              data: { entries, updatedAt: new Date().toISOString() },
              merge: true,
            });
            modifiedReports.push({ report, entries });
          }
        }

        await this._commitPartsChange(deltas, ops);
        for (const { report, entries } of modifiedReports) {
          report.entries = entries;
        }
        console.log(`[storage.ts:cancelNoteCompletion] SUCCESS (log deleted: ${Boolean(matchingLog)}, reports updated: ${modifiedReports.length})`);
        return true;
      } catch (error: any) {
        console.error('[storage.ts:cancelNoteCompletion] ERROR:', error);
        if (isPartsCommitError(error)) {
          // Ничего не изменено — возвращаем задаче статус «выполнена», чтобы отмену можно было повторить
          try {
            await this._updateNoteLocal(noteId, { completed: true });
          } catch (revertErr) {
            console.warn('[storage.ts:cancelNoteCompletion] Could not restore task status:', revertErr);
          }
          throw error;
        }
        return false;
      }
    });
  }

  async deletePart(id: string): Promise<boolean> {
    return this.delete(STORAGE_KEYS.PARTS, id);
  }

  async deleteKnowledgeEntry(id: string): Promise<boolean> {
    return this.delete(STORAGE_KEYS.KNOWLEDGE, id);
  }

  async getLocations(): Promise<LocationItem[]> {
    return this.getAll<LocationItem>(STORAGE_KEYS.LOCATIONS);
  }

  async addLocation(location: { building: string; room: string }): Promise<LocationItem> {
    return this.add<LocationItem>(STORAGE_KEYS.LOCATIONS, location as LocationItem);
  }

  // Новое помещение или уже существующее с тем же зданием и номером (без учёта регистра)
  async findOrAddLocation(building: string, room: string): Promise<LocationItem> {
    const existing = locations.find(l => isSameText(l.building, building) && isSameText(l.room, room));
    return existing || this.addLocation({ building: building.trim(), room: room.trim() });
  }

  async updateLocation(
    id: string,
    updates: Partial<{ building: string; room: string }>
  ): Promise<LocationItem | null> {
    return this.update<LocationItem>(STORAGE_KEYS.LOCATIONS, id, updates);
  }

  // Переименование здания: все его помещения и привязанные к ним детали и принтеры (включая архивные).
  // До 500 записей — одна транзакция. Если больше — сначала детали и принтеры частями, затем все помещения
  // одной последней транзакцией: при обрыве связи здание целиком остаётся в списке под старым названием,
  // и повтор с тем же новым названием обновит оставшиеся записи.
  async renameBuilding(oldName: string, newName: string): Promise<{ rooms: number; parts: number; printers: number }> {
    return this.enqueueWrite(() => this._renameBuilding(oldName.trim(), newName.trim()));
  }

  private async _renameBuilding(
    oldName: string,
    newName: string
  ): Promise<{ rooms: number; parts: number; printers: number }> {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new BuildingRenameError('offline');
    }
    await assertWorkspaceReady();

    const same = (value: unknown) => String(value ?? '').trim() === oldName;
    // Список берём с сервера: в кэше могло не быть записей, добавленных с другого устройства
    let snaps;
    try {
      snaps = await withServerTimeout(Promise.all([
        getDocsFromServer(getWorkspaceCollectionRef(STORAGE_KEYS.PARTS)),
        getDocsFromServer(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTERS)),
        getDocsFromServer(getWorkspaceCollectionRef(STORAGE_KEYS.LOCATIONS)),
      ]));
    } catch (error) {
      console.error('[storage.ts:_renameBuilding] Error reading from server:', error);
      throw new BuildingRenameError(isNetworkError(error) ? 'offline' : 'failed');
    }
    const [partsSnap, printersSnap, locationsSnap] = snaps;

    const nameTaken = locationsSnap.docs.some(d => {
      const building = String(d.data().building ?? '').trim();
      return building !== oldName && building.toLowerCase() === newName.toLowerCase();
    });
    if (nameTaken) throw new BuildingRenameError('exists');

    const partRefs = partsSnap.docs.filter(d => same(d.data().location?.building)).map(d => d.ref);
    const printerRefs = printersSnap.docs.filter(d => same(d.data().location?.building)).map(d => d.ref);
    const roomRefs = locationsSnap.docs.filter(d => same(d.data().building)).map(d => d.ref);
    if (roomRefs.length > MAX_TRANSACTION_WRITES) throw new BuildingRenameError('tooMany');

    const linked = [...partRefs, ...printerRefs].map(ref => ({ ref, field: 'location.building' }));
    const rooms = roomRefs.map(ref => ({ ref, field: 'building' }));
    const total = linked.length + rooms.length;
    const chunks: (typeof linked)[] = [];
    if (total <= MAX_TRANSACTION_WRITES) {
      chunks.push([...linked, ...rooms]);
    } else {
      for (let start = 0; start < linked.length; start += MAX_TRANSACTION_WRITES) {
        chunks.push(linked.slice(start, start + MAX_TRANSACTION_WRITES));
      }
      chunks.push(rooms);
    }

    let done = 0;
    for (const chunk of chunks) {
      try {
        await runTransaction(db, async (transaction: Transaction) => {
          const docs = await Promise.all(chunk.map(target => transaction.get(target.ref)));
          const now = new Date().toISOString();
          docs.forEach((snap, i) => {
            // Запись успели удалить или перенести в другое здание — не трогаем
            if (!snap.exists() || !same(snap.get(chunk[i].field))) return;
            transaction.update(snap.ref, { [chunk[i].field]: newName, updatedAt: now });
          });
        });
      } catch (error) {
        console.error('[storage.ts:_renameBuilding] Transaction failed:', error);
        if (done > 0) throw new BuildingRenameError('partial', done, total);
        throw new BuildingRenameError(isNetworkError(error) ? 'offline' : 'failed');
      }
      done += chunk.length;
    }

    // Обновляем локальный кэш сразу, не дожидаясь onSnapshot
    const partIds = new Set(partRefs.map(r => r.id));
    const printerIds = new Set(printerRefs.map(r => r.id));
    const roomIds = new Set(roomRefs.map(r => r.id));
    parts = parts.map(p => (partIds.has(p.id) && same(p.location?.building) ? { ...p, location: { ...p.location, building: newName } } : p));
    printers = printers.map(p => (printerIds.has(p.id) && p.location && same(p.location.building) ? { ...p, location: { ...p.location, building: newName } } : p));
    locations = locations.map(l => (roomIds.has(l.id) && same(l.building) ? { ...l, building: newName } : l));
    return { rooms: roomRefs.length, parts: partRefs.length, printers: printerRefs.length };
  }

  async deleteLocation(id: string): Promise<boolean> {
    return this.delete(STORAGE_KEYS.LOCATIONS, id);
  }

  async exportDatabase(): Promise<void> {
    try {
      const data = {
        // Все принтеры, включая архивные (у них есть история обслуживания)
        printers: await this.getAll<Printer>(STORAGE_KEYS.PRINTERS),
        models: await this.getModels(),
        parts: await this.getParts(),
        knowledgeBase: await this.getKnowledgeBase(),
        dailyReports: await this.getDailyReports(),
        notes: await this.getNotes(),
        reportsHistory: await this.getReportsHistory(),
        locations: await this.getLocations(),
        brands: await this.getBrands(),
        printerLogs: await this.getPrinterLogs(),
        exportedAt: new Date().toISOString(),
      };

      if (Platform.OS === 'web') {
        downloadTextFile('database_backup.json', JSON.stringify(data, null, 2), 'application/json');
        return;
      }

      const fileUri = FileSystem.cacheDirectory + 'database_backup.json';
      await FileSystem.writeAsStringAsync(fileUri, JSON.stringify(data, null, 2), {
        encoding: FileSystem.EncodingType.UTF8,
      });

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(fileUri, {
          mimeType: 'application/json',
          dialogTitle: i18n.t('dashboard.exportDialogTitle'),
          UTI: 'public.json',
        });
      } else {
        console.warn('Sharing is not available on this platform');
      }
    } catch (error) {
      console.error('Error exporting database:', error);
      throw error;
    }
  }

  async importDatabase(): Promise<boolean> {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) {
        return false;
      }

      const fileUri = result.assets[0].uri;
      const jsonContent = Platform.OS === 'web'
        ? await readTextFile(fileUri)
        : await FileSystem.readAsStringAsync(fileUri, {
            encoding: FileSystem.EncodingType.UTF8,
          });

      const parsed = JSON.parse(jsonContent);
      const data = parsed.data || parsed;

      const newPrinters: Printer[] = data[STORAGE_KEYS.PRINTERS] || data.printers || [];
      const newModels: PrinterModel[] = data[STORAGE_KEYS.MODELS] || data.models || [];
      const newParts: Part[] = data[STORAGE_KEYS.PARTS] || data.parts || [];
      const newKB: KnowledgeBaseEntry[] = data[STORAGE_KEYS.KNOWLEDGE] || data.knowledgeBase || data.knowledge_base || [];
      const newReports: DailyReport[] = data[STORAGE_KEYS.REPORTS] || data.dailyReports || data.daily_reports || [];
      const newNotes: Note[] = data[STORAGE_KEYS.NOTES] || data.notes || [];
      const newHistory: ReportsHistory[] = data[STORAGE_KEYS.HISTORY] || data.reportsHistory || data.reports_history || [];
      const newLocations: LocationItem[] = data[STORAGE_KEYS.LOCATIONS] || data.locations || [];
      const newBrands: BrandItem[] = data[STORAGE_KEYS.BRANDS] || data.brands || [];
      const newPrinterLogs: PrinterLog[] = data[STORAGE_KEYS.PRINTER_LOGS] || data.printerLogs || [];

      await this.enqueueWrite(async () => {
        for (const item of newPrinters) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTERS), item.id || generateId()), item);
        for (const item of newModels) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.MODELS), item.id || generateId()), item);
        for (const item of newParts) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.PARTS), item.id || generateId()), item);
        for (const item of newKB) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.KNOWLEDGE), item.id || generateId()), item);
        for (const item of newReports) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.REPORTS), item.id || generateId()), item);
        for (const item of newHistory) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.HISTORY), item.id || generateId()), item);
        for (const item of newLocations) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.LOCATIONS), item.id || generateId()), item);
        for (const item of newBrands) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.BRANDS), item.id || generateId()), item);
        for (const item of newPrinterLogs) await setDoc(doc(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS), item.id || generateId()), item);

        if (newNotes.length > 0) {
          notes = newNotes;
          await this.saveNotesLocally(notes);
        }
      });

      return true;
    } catch (error) {
      console.error('Error importing database:', error);
      throw error;
    }
  }

  async addPrinterLog(log: Omit<PrinterLog, 'id'>): Promise<PrinterLog> {
    return this.enqueueWrite(async () => {
      await assertWorkspaceReady();
      const id = generateId();

      // Детали для списания (массив или одиночная деталь)
      const deltas: PartDelta[] = [];
      if (log.partsDeducted && log.partsDeducted.length > 0) {
        for (const pItem of log.partsDeducted) {
          deltas.push({ partId: pItem.partId, delta: -(pItem.quantity || 1) });
        }
      } else if (log.partId) {
        deltas.push({ partId: log.partId, delta: -(log.quantityDeducted || 1) });
      }

      const newLog: PrinterLog = sanitizeData({
        ...log,
        id,
        date: log.date || new Date().toISOString(),
        description: log.description || '',
      });

      // Списание всех деталей и запись в историю — одной транзакцией (всё или ничего)
      await this._commitPartsChange(deltas, [
        { kind: 'set', ref: doc(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS), id), data: newLog },
      ]);
      return newLog;
    });
  }

  async deletePrinterLog(logId: string, logData?: PrinterLog): Promise<boolean> {
    return this.enqueueWrite(async () => {
      await assertWorkspaceReady();
      const docRef = doc(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS), logId);
      let targetLog = logData;
      if (!targetLog) {
        try {
          const snap = await getDoc(docRef);
          if (snap.exists()) {
            targetLog = snap.data() as PrinterLog;
          }
        } catch (e) {
          console.error('Error fetching log before deletion:', e);
        }
      }

      // Возврат деталей и удаление записи — одной транзакцией (всё или ничего)
      const deltas: PartDelta[] = [];
      if (targetLog) {
        if (targetLog.partsDeducted && targetLog.partsDeducted.length > 0) {
          for (const pItem of targetLog.partsDeducted) {
            deltas.push({ partId: pItem.partId, delta: pItem.quantity || 1 });
          }
        } else if (targetLog.partId) {
          deltas.push({ partId: targetLog.partId, delta: targetLog.quantityDeducted || 1 });
        }
      }

      await this._commitPartsChange(deltas, [{ kind: 'delete', ref: docRef }]);
      return true;
    });
  }

  // История принтеров строго с сервера (для операций, где пустой офлайн-кэш привёл бы к рассинхрону).
  // Без сети — PartQuantityOfflineError, при другой ошибке — PartsCommitError.
  private async _getPrinterLogsFromServer(): Promise<PrinterLog[]> {
    await assertWorkspaceReady();
    try {
      const snap = await getDocsFromServer(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS));
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as PrinterLog));
    } catch (error) {
      console.error('[storage.ts:_getPrinterLogsFromServer] Error fetching printer logs from server:', error);
      if (isNetworkError(error)) {
        throw new PartQuantityOfflineError();
      }
      throw new PartsCommitError();
    }
  }

  async getPrinterLogs(): Promise<PrinterLog[]> {
    if (!currentWorkspaceId) return [];
    try {
      const snap = await getDocs(getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS));
      return snap.docs.map(d => ({ ...d.data(), id: d.id } as PrinterLog));
    } catch (e) {
      console.error('Error fetching printer logs:', e);
      return [];
    }
  }

  subscribeToPrinterLogs(printerId: string, callback: (logs: PrinterLog[]) => void): () => void {
    if (!currentWorkspaceId) {
      callback([]);
      return () => {};
    }
    const colRef = getWorkspaceCollectionRef(STORAGE_KEYS.PRINTER_LOGS);
    const unsub = onSnapshot(colRef, snapshot => {
      const allLogs = snapshot.docs.map(d => ({ ...d.data(), id: d.id } as PrinterLog));
      const filtered = allLogs
        .filter(l => l.printerId === printerId)
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      callback(filtered);
    }, error => {
      console.error('Error listening to printer_logs:', error);
      callback([]);
    });
    return unsub;
  }

  subscribeToPrinters(callback: (printers: Printer[]) => void): () => void {
    if (!currentWorkspaceId) {
      callback([]);
      return () => {};
    }
    const colRef = getWorkspaceCollectionRef(STORAGE_KEYS.PRINTERS);
    return onSnapshot(colRef, snapshot => {
      const printers = snapshot.docs
        .map(d => ({ ...d.data(), id: d.id } as Printer))
        .filter(p => !p.archived);
      callback(printers);
    }, error => {
      console.error('Error listening to printers:', error);
      callback([]);
    });
  }

  subscribeToArchivedPrinters(callback: (printers: Printer[]) => void): () => void {
    if (!currentWorkspaceId) {
      callback([]);
      return () => {};
    }
    const colRef = getWorkspaceCollectionRef(STORAGE_KEYS.PRINTERS);
    return onSnapshot(colRef, snapshot => {
      const printers = snapshot.docs
        .map(d => ({ ...d.data(), id: d.id } as Printer))
        .filter(p => p.archived === true);
      callback(printers);
    }, error => {
      console.error('Error listening to archived printers:', error);
      callback([]);
    });
  }
}

const storageServiceInstance = new StorageService();
export default storageServiceInstance;