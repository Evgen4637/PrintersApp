// В релизной сборке отключаем отладочный вывод console.log/info/debug:
// он замедляет работу и пишет в системный лог служебные данные (например, названия задач).
// console.warn и console.error остаются — они нужны для диагностики.
if (!__DEV__) {
  const noop = () => {};
  console.log = noop;
  console.info = noop;
  console.debug = noop;
}

export {};
