import { DailyAction } from '../models/types';

/** В записи есть списанная деталь. */
export const isWriteOff = (action: DailyAction): boolean =>
  action.quantity > 0 && Boolean(action.partName) && action.partName !== 'без списания';

/** Запись не учитывается в итогах и PDF. Пока галочку не трогали, работы без списания не учитываются. */
export const isExcluded = (action: DailyAction): boolean => action.excluded ?? !isWriteOff(action);
