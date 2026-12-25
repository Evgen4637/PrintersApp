// В react-native-web Alert.alert ничего не делает. Здесь он один раз заменяется
// диалогом браузера (<dialog>), вызовы Alert.alert в экранах не меняются.
import { Alert, AlertButton } from 'react-native';

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';

function showAlert(title: string, message?: string, buttons?: AlertButton[]): void {
  const items: AlertButton[] = buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }];

  const dialog = document.createElement('dialog');
  dialog.setAttribute('role', 'alertdialog');
  dialog.style.cssText =
    `font-family:${FONT};border:none;border-radius:12px;padding:20px;width:440px;max-width:calc(100vw - 32px);` +
    'max-height:calc(100vh - 32px);box-sizing:border-box;overflow:auto;color:#333;background:#fff;box-shadow:0 8px 32px rgba(0,0,0,.3)';

  const addText = (text: string, css: string) => {
    const el = document.createElement('div');
    el.textContent = text;
    el.style.cssText = css;
    dialog.appendChild(el);
  };
  if (title) {
    dialog.setAttribute('aria-label', title);
    addText(title, 'font-size:18px;font-weight:700;margin-bottom:10px');
  }
  if (message) addText(message, 'font-size:15px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere');

  let closed = false;
  const close = (button: AlertButton) => {
    if (closed) return;
    closed = true;
    dialog.close();
    dialog.remove();
    button.onPress?.();
  };

  const row = document.createElement('div');
  row.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:20px';
  const elements = items.map(button => {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = button.text || 'OK';
    const color = button.style === 'destructive' ? '#D32F2F' : '#007AFF';
    el.style.cssText =
      `font-family:inherit;font-size:15px;font-weight:600;padding:9px 16px;border-radius:8px;cursor:pointer;background:#fff;color:${color};border:1px solid ${color}`;
    el.addEventListener('click', () => close(button));
    row.appendChild(el);
    return el;
  });
  dialog.appendChild(row);

  // Escape = «Отмена» (или единственная кнопка). Событие не должно дойти до окна под диалогом.
  const escapeButton = items.find(b => b.style === 'cancel') || (items.length === 1 ? items[0] : undefined);
  dialog.addEventListener('cancel', event => event.preventDefault());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.preventDefault();
    event.stopPropagation();
  });
  dialog.addEventListener('keyup', event => {
    event.stopPropagation();
    if (event.key === 'Escape' && escapeButton) close(escapeButton);
  });

  document.body.appendChild(dialog);
  dialog.showModal();
  // Enter не должен сразу подтверждать удаление: при наличии «Отмены» фокус на ней
  elements[escapeButton ? items.indexOf(escapeButton) : 0].focus();
}

Alert.alert = showAlert;
