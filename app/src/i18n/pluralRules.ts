// В Hermes на Android нет Intl.PluralRules, а без него i18next не различает «3 позиции» и «5 позиций».
// Простая замена для языков приложения (ru, en) и целых чисел; где Intl.PluralRules есть (веб) — не используется.
class SimplePluralRules {
  private readonly isRu: boolean;

  constructor(locale?: string) {
    this.isRu = String(locale || '').toLowerCase().startsWith('ru');
  }

  select(count: number): string {
    const n = Math.abs(count);
    if (!this.isRu) return n === 1 ? 'one' : 'other';
    if (!Number.isInteger(n)) return 'other';
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'one';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
    return 'many';
  }

  resolvedOptions() {
    return { pluralCategories: this.isRu ? ['one', 'few', 'many', 'other'] : ['one', 'other'] };
  }
}

if (typeof Intl !== 'undefined' && !Intl.PluralRules) {
  (Intl as any).PluralRules = SimplePluralRules;
}

export default SimplePluralRules;
