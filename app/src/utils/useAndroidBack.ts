import { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';

/**
 * Перехватывает системную кнопку «Назад» на Android, пока enabled === true.
 * handler должен вернуть true (или ничего), если нажатие обработано.
 * Обработчики, зарегистрированные позже (экраны), вызываются раньше общих (App).
 */
export function useAndroidBack(enabled: boolean, handler: () => boolean | void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled || Platform.OS === 'web') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const result = handlerRef.current();
      return result === undefined ? true : result;
    });
    return () => subscription.remove();
  }, [enabled]);
}
