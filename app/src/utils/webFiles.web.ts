/** Скачивание текстового файла через браузер. */
export function downloadTextFile(fileName: string, content: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${mimeType};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Чтение выбранного файла: DocumentPicker в браузере возвращает blob-ссылку. */
export async function readTextFile(uri: string): Promise<string> {
  const response = await fetch(uri);
  return response.text();
}

/**
 * Окно печати браузера (там же «Сохранить как PDF») с переданным HTML, а не с текущей страницей.
 * title — имя, которое браузер предложит для PDF. sandbox без allow-scripts: данные из базы не выполнятся как код.
 */
export function printHtml(html: string, title: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    frame.onload = () => {
      const target = frame.contentWindow;
      if (!target) {
        frame.remove();
        reject(new Error('printHtml: окно печати недоступно'));
        return;
      }
      const pageTitle = document.title;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        document.title = pageTitle;
        setTimeout(() => frame.remove(), 1000);
      };
      try {
        target.document.title = title;
        document.title = title;
        target.addEventListener('afterprint', finish);
        target.focus();
        target.print();
        resolve();
      } catch (error) {
        finish();
        reject(error);
      }
    };
    frame.srcdoc = html.trim();
    document.body.appendChild(frame);
  });
}
