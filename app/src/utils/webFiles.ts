// Работа с файлами в браузере (реализация — webFiles.web.ts).
// На телефоне не вызывается: там используются expo-file-system, expo-sharing и expo-print.
const webOnly = (): never => {
  throw new Error('webFiles: доступно только в веб-версии');
};

export function downloadTextFile(_fileName: string, _content: string, _mimeType: string): void {
  webOnly();
}

export async function readTextFile(_uri: string): Promise<string> {
  return webOnly();
}

export async function printHtml(_html: string, _title: string): Promise<void> {
  webOnly();
}
