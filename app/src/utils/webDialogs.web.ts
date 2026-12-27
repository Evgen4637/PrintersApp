// Вид всплывающих окон и форм в браузере — в одном месте, экраны не правятся по отдельности.
import type { ViewStyle } from 'react-native';

const MAX_WIDTH = 560;
const RADIUS = 12;

// Формы, открывающиеся отдельным экраном: карточка по центру. Если форма выше окна, она прокручивается внутри.
export const webFormCard: ViewStyle = {
  flexGrow: 0,
  flexShrink: 1,
  flexBasis: 'auto',
  width: '100%',
  maxWidth: MAX_WIDTH,
  maxHeight: '96%',
  marginVertical: 'auto',
  alignSelf: 'center',
  borderRadius: RADIUS,
  // auto (в типах RN его нет): форма без своего ScrollView прокручивается в низком окне
  overflow: 'auto' as ViewStyle['overflow'],
  // Отступ над заголовком в цвет шапки: на телефоне его даёт системная строка состояния
  borderTopWidth: 16,
  borderTopColor: '#007AFF',
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.15,
  shadowRadius: 10,
};

// Заголовок окна, у которого на телефоне нет отступа сверху
export const webModalTitle: ViewStyle = { paddingTop: 20 };

// Все <Modal>: первый элемент внутри окна — затемнение, последний элемент в нём — само окно,
// остальные — невидимая область для закрытия по нажатию мимо окна.
const OVERLAY = '[aria-modal="true"] > div > div';
const css = `
${OVERLAY} {
  background-color: rgba(0, 0, 0, 0.5) !important;
  justify-content: center !important;
  align-items: center !important;
  padding: 16px !important;
}
${OVERLAY} > :last-child {
  flex: 0 1 auto !important;
  width: 100% !important;
  max-width: ${MAX_WIDTH}px !important;
  border-radius: ${RADIUS}px !important;
  background-color: #fff !important;
  overflow: hidden auto !important;
}
${OVERLAY} > :not(:last-child) {
  position: absolute !important;
  inset: 0;
}
`;

const STYLE_ID = 'web-dialogs';
if (typeof document !== 'undefined') {
  let element = document.getElementById(STYLE_ID);
  if (!element) {
    element = document.createElement('style');
    element.id = STYLE_ID;
    document.head.appendChild(element);
  }
  element.textContent = css;
}
