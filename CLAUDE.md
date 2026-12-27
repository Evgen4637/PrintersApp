# PrintersApp — заметки для Claude Code

Мобильное приложение учёта принтеров, запчастей, задач и отчётов.
Стек: React Native 0.81, Expo SDK 54 (зафиксирован, не обновлять без отдельного решения), TypeScript, Firebase Auth + Firestore.

## Структура
- Приложение лежит в `app/` (там `package.json`, `app.json`, `android/`). Корень репозитория — только обёртка.
- Экраны: `app/src/screens/`, данные и Firestore: `app/src/services/storage.ts`, переводы: `app/src/i18n/locales/{ru,en}.json`.
- Заметки/задачи хранятся локально в AsyncStorage (по устройству), остальное — в Firestore `workspaces/{код}/...`.

## Правила
- Все сообщения пользователю и описания команд в запросах разрешений — на русском языке.
- Не менять структуру, логику и внешний вид без явной просьбы. Правки — точечные.
- Новые тексты интерфейса — только через i18n (ru и en одновременно).
- Не удалять и не пересоздавать `app/android/` (prebuild --clean и т. п.), не делать `git reset --hard`, `git clean`, откаты.
- Папка `app/android/` хранится в git намеренно: не добавлять `/android` в `app/.gitignore`. EAS при упаковке учитывает только корневой `.gitignore` — артефакты сборки Android (build, .cxx, .gradle, local.properties) должны быть перечислены там, иначе они попадают в архив и ломают сборку (autolinking с Windows-путями).
- Пакет Android: `com.printersapp.workspace`. Версию менять синхронно в `app/app.json` (version, android.versionCode) и `app/android/app/build.gradle` (versionName, versionCode) — сборка берёт значения из build.gradle.
- Изменения иконки, заставки, ориентации, плагинов и раздела `android` в `app/app.json` сами в сборку не попадают (папка `android/` хранится в git) — править `app/android/` вручную.
- Expo Go не используется: только development build (`npx expo run:android`), у `run:android` нет флага `-c`.
- EAS: `npx eas-cli build --platform android --profile production` (eas-cli не добавлять в зависимости).
- Первый выпуск в рабочую версию (1.0.6) — сразу 100%. Поэтапное развёртывание (20%) — со следующего обновления после него; процент увеличивать вручную после проверки Android Vitals.
- Правила Firestore — в firestore.rules; при изменении в консоли Firebase обновлять файл, и наоборот. Данные мастерской доступны только пользователям, у которых users/{uid}.workspaceId равен коду мастерской.
- Планы — в ROADMAP.md, выполненное отмечать там.

## Проверка после правок
```
cd app
npx tsc --noEmit
```
