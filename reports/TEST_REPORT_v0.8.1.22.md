# Отчёт проверки v0.8.1.22

## Изменение

Исправлена мобильная интерактивность объектов в Viewer. Растянутый SVG overlay раньше перехватывал pointer/touch вне его polygon, поэтому hit-area кнопки не получала tap. Overlay теперь пропускает события, SVG polygon сохраняет `pointer-events: all`. На touch-экране hit-area показывает компактную подпись без заливки всего прямоугольника. Заголовок обзора на мобильном экране занимает меньше места.

## Результаты

| Проверка | Статус | Результат |
|---|---|---|
| `npm test -- --workers=1 --reporter=list` | PASS | 12 passed (10.7s), exit code 0; HTTP server targets v0.8.1.22 |
| Touch tap по hit-area на эмулируемом Chrome 390×844 | PASS | Tap открыл карточку объекта «Главное здание» |
| Touch-видимость маркера | PASS | Подпись отображается без hover; лишняя заливка большой hit-area убрана |
| Editor 390×844 и 768×1024, длинное описание | PASS | Горизонтального переполнения нет |
| Карточка Viewer с длинным текстом на 390×844 | PASS | Текст прокручивается внутри контента, ширина не выходит за viewport |
| `npm run check` | PASS | Схема, 28 ссылок демо-медиа, DOM ID и локальные ссылки прошли |
| `node --check` Editor, основного Viewer, пакетного Viewer и тестовых JS | PASS | Синтаксис корректен |
| `node tests/inventory.cjs` | PASS | 105 файлов, 9 524 400 байт |
| `node tests/compare.cjs` | PASS | Сравнение с v0.8.1.14: 56 добавлено, 2 удалено, 8 изменено, 41 без изменений |
| ZIP integrity | PASS | Все записи распакованы после сборки |
| `git diff --check` | PASS | Ошибок whitespace нет |
| Открытие публичного Viewer на GitHub Pages | PASS | Демо-сцена и обзорный объект загрузились по публичной ссылке |
| Live touch tap на GitHub Pages | NOT RUN | Браузерный интерфейс не дал подтвердить touch-жест на опубликованной странице; локальный автоматизированный touch-тест PASS |
| Физическое устройство | NOT RUN | Эмуляция не заменяет проверку на реальном смартфоне |

## Артефакты

- ZIP: `releases/360-tour-platform-v0.8.1.22.zip`
- Инвентаризация: `reports/SOURCE_INVENTORY_v0.8.1.22.json`
- Скриншот mobile Viewer: `test-results/artifacts/baseline-Viewer-exposes-and-opens-overview-objects-by-touch/viewer-touch-overview.png`
- Скриншот mobile Editor: `test-results/artifacts/baseline-Editor-layout-sta-c8b04-eens-with-long-descriptions/editor-390.png`

Версия продукта: **v0.8.1.22**.
