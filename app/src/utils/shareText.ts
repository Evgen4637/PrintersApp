import { Share } from 'react-native';

/** Системное меню «Поделиться». Возвращает true, если текст скопирован в буфер обмена (только веб). */
export async function shareText(text: string): Promise<boolean> {
  await Share.share({ message: text });
  return false;
}
