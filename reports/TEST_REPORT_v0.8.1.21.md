# Отчёт проверки v0.8.1.21

## Изменение

Обновлены стили Editor и Viewer для более читаемой типографики, устойчивых переносов и ровных отступов. На узком экране кнопка добавления обзорной сцены раньше расширяла страницу до 650 px при viewport 390 px; этот переплёт исправлен. Длинные гостевые карточки ограничены по высоте и прокручиваются внутри контента. Добавлены видимый клавиатурный фокус и поддержка `prefers-reduced-motion`.

Модель проекта, интерфейсные сценарии, Pannellum 2.5.7 и статический способ публикации не менялись.

## Результаты

| Проверка | Статус | Результат |
|---|---|---|
| `npm run check` | PASS | JSON Schema, 28 ссылок демо-медиа, DOM ID и локальные ссылки прошли |
| `node --check` для Editor, Viewer, пакетного Viewer и тестовых JS | PASS | Синтаксис корректен |
| Браузерные сценарии Editor/Viewer | PASS по assertions | `npm test -- --workers=1 --reporter=list` — 11 passed (10.5s), включая ZIP round-trip, IndexedDB, iframe, мобильный Viewer и stale project |
| Editor на viewport 390×844 и 768×1024 с длинным описанием | PASS | Горизонтального переполнения нет; поля остаются в пределах viewport |
| Гостевая карточка на 390×844 с длинным содержимым | PASS | Горизонтального переполнения нет; основной контент прокручивается внутри карточки |
| Полный процесс Playwright | PASS | `tests/run-tests.cjs` управляет локальным HTTP-сервером и закрывает его после тестов; команда завершилась с exit code 0 |
| `git diff --check` | PASS | Ошибок whitespace нет |
| `node tests/inventory.cjs` | PASS | 104 файла, 9 521 362 байта |
| `node tests/compare.cjs` | PASS | Сравнение с v0.8.1.14: 55 добавлено, 2 удалено, 8 изменено, 41 без изменений |
| ZIP integrity | PASS | Проверено после упаковки релизного архива |
| GitHub Pages live deployment | NOT RUN | На момент создания отчёта v0.8.1.21 ещё не опубликована |
| Физические смартфоны и дополнительные браузеры | NOT RUN | В этом прогоне не использовались |

## Артефакты

- Архив: `releases/360-tour-platform-v0.8.1.21.zip`
- Инвентаризация: `reports/SOURCE_INVENTORY_v0.8.1.21.json`
- Скриншот Editor 390 px: `test-results/artifacts/baseline-Editor-layout-sta-c8b04-eens-with-long-descriptions/editor-390.png`
- Скриншот длинной карточки Viewer: `test-results/artifacts/baseline-Viewer-keeps-long-a1bbf-ide-scrollable-mobile-cards/viewer-long-mobile-card.png`

## Ограничения

Визуальная приёмка выполнена в установленном Chrome. Это не проверка на физическом телефоне. Прямой запуск `playwright test` через встроенный webServer на этой Windows-среде оставался активен после всех assertions. Стандартная команда `npm test` теперь использует `tests/run-tests.cjs`, завершает сервер и возвращает корректный exit code.

Версия продукта: **v0.8.1.21**.

