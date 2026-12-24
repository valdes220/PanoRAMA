# 360 Tour Platform

Текущая версия — **v0.8.1.22**. Это клиентское приложение на HTML, CSS и JavaScript с локальной копией Pannellum 2.5.7.

## Демонстрация и редактор

- [Открыть демо-тур](https://valdes220.github.io/PanoRAMA/)
- [Открыть редактор](https://valdes220.github.io/PanoRAMA/editor/)

Редактор хранит проекты в IndexedDB текущего браузера. Pages публикует только файлы, заранее добавленные в репозиторий; синхронизации редактора с Pages нет.

## Проверки

`npm run check` запускает статические проверки. `npm test -- --workers=1` запускает Playwright и установленный Google Chrome. Подробнее — [TESTING.md](TESTING.md).

В v0.8.1.21 обновлены стили Editor/Viewer и исправлено мобильное переполнение. В v0.8.1.22 исправлена обработка touch-нажатий по объектам Viewer, добавлены видимые подсказки для сенсорных экранов и мобильный регрессионный тест. Результаты: [отчёт v0.8.1.22](reports/TEST_REPORT_v0.8.1.22.md) и [UX review](reports/UX_REVIEW_v0.8.1.22.md).

Архив: [360-tour-platform-v0.8.1.22.zip](releases/360-tour-platform-v0.8.1.22.zip).

## Публикация гостевых проектов

GitHub Actions публикует `source__v0.8.1.22/work_08122` в GitHub Pages при push в `main`. Распакуйте подготовленный ZIP проекта в отдельную папку под `tours/`, например `tours/my-tour/`; ссылка будет `https://valdes220.github.io/PanoRAMA/tours/my-tour/`.

Все файлы в репозитории и на Pages публичны. Не размещайте там секреты или медиа без разрешения владельца.
