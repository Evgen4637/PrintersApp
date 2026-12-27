/** В браузере текст копируется в буфер обмена. */
export async function shareText(text: string): Promise<boolean> {
  await navigator.clipboard.writeText(text);
  return true;
}
