# Отчёт проверки v0.8.1.20

## Изменение

Viewer теперь использует проект по явному параметру `?project=...`, даже если на том же origin сохранён последний проект Editor. Исправление внесено в основной `viewer/viewer.js` и копию Viewer в опубликованном пакете `tours/demo-tour-publish`.

## Результаты

| Проверка | Статус | Результат |
|---|---|---|
| `node --check` для обоих изменённых Viewer-файлов и тестовых JS-файлов | PASS | Синтаксис корректен |
| `npm run check` | PASS | JSON Schema, 28 ссылок на демо-медиа, DOM ID и локальные ссылки, включая `tours/index.html` |
| `npx playwright test --workers=1 --reporter=list` при `PLAYWRIGHT_EXTERNAL_SERVER=1` | PASS | 9 из 9 сценариев, включая stale IndexedDB → опубликованный Viewer → открытие панорамы |
| Браузерный smoke-test гостевой ссылки на GitHub Pages | PASS | Устаревший локальный `demo-tour` не подменил проект из ZIP; панорама загружена из `assets/` |
| Проверка ZIP релиза через .NET ZipArchive | PASS | 104 записи прочитаны, 9 526 827 байт распакованного содержимого |
| `node tests/inventory.cjs` | PASS | Инвентаризация v0.8.1.20: 103 файла |
| `node tests/compare.cjs` | PASS | Сравнение с v0.8.1.14 |
| `git diff --check` | PASS | Пробеловых ошибок нет |

## Воспроизведение и исправление

Тест записывает в IndexedDB проект `demo-tour` со старым заголовком, затем открывает пакетный URL `viewer/index.html?project=../project.json`. До исправления Viewer выбирал локальную запись и формировал запросы под `projects/demo-tour/...`. После исправления отображается проект из пакетного `project.json`, а Pannellum загружает панораму из `assets/`.

## Ограничения

Полная матрица редактирования контуров и маркеров, дополнительные браузеры и физические мобильные устройства не проверялись. Тест использует установленный Chrome и локальный HTTP-сервер.

## Артефакты

- Релиз: `releases/360-tour-platform-v0.8.1.20.zip`
- Инвентаризация: `reports/SOURCE_INVENTORY_v0.8.1.20.json`
- Скриншот и trace неудачного теста до исправления: `test-results/artifacts/baseline-Standalone-packag-35a5a--over-a-stale-local-project/`

Версия продукта: **v0.8.1.20**.
