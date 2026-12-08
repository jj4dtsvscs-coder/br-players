# BR PLAYERS

Мобильный full-stack сайт рейтинга игроков Black Russia. Интерфейс на русском языке, тёмная тема с фиолетовыми акцентами.

## Что реализовано

- Публичная Forbes-таблица: поиск по нику/серверу/состоянию, фильтр топ-3.
- Форма предложений игроков с серверной проверкой и ограничением частоты отправки.
- Закрытая SUPER ADMIN-панель: вход по логину/паролю, добавление/редактирование/удаление игроков, управление серверами, принятие/отклонение заявок, экспорт резервной копии.
- Серверная авторизация с bcrypt, защищённые admin API, httpOnly session cookie, rate limit на вход и заявки.
- SQLite для данных и отдельная SQLite-база для сессий.

## Настройка перед публикацией

Требуется Node.js 20+ и хостинг, который поддерживает Node.js и постоянное дисковое хранилище.

1. Создать переменные окружения на хостинге:
   - `NODE_ENV=production`
   - `ADMIN_USERNAME` — придуманный админ-логин
   - `ADMIN_PASSWORD` — уникальный длинный пароль
   - `SESSION_SECRET` — случайная строка не короче 32 символов
   - `DB_PATH` — путь к файлу SQLite на постоянном диске
   - `SESSION_DB_DIR` — каталог для файла сессий на постоянном диске
2. Команда сборки/установки: `npm install`
3. Команда запуска: `npm start`
4. Убедиться, что хостинг подключил постоянный диск и что оба файла SQLite находятся на нём. Без persistent disk данные могут потеряться при перезапуске/переразмещении.
5. После первого запуска войти через кнопку SUPER ADMIN, используя заданные `ADMIN_USERNAME` и `ADMIN_PASSWORD`.

## Локальный запуск

```bash
cp .env.example .env
# Отредактировать .env и задать собственные секреты
npm install
npm start
```

Открыть `http://localhost:3000`.

## API

Public:
- `GET /api/players`
- `GET /api/servers`
- `POST /api/submissions`

Admin (нужна активная сессия):
- `POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/admin/me`
- `POST /api/admin/players`, `PUT /api/admin/players/:id`, `DELETE /api/admin/players/:id`
- `POST /api/admin/servers`, `PUT /api/admin/servers/:id`, `DELETE /api/admin/servers/:id`
- `GET /api/admin/submissions`, `POST /api/admin/submissions/:id/approve`, `DELETE /api/admin/submissions/:id`
- `GET /api/admin/export`, `POST /api/admin/import`

## Важные замечания

- Начальные игроки в базе — демонстрационные записи. Их можно удалить/заменить через SUPER ADMIN. Не выдавать их за официальный рейтинг Black Russia.
- Проект не связан с разработчиками Black Russia.
- Не отправлять пароль или `SESSION_SECRET` в переписку и не хранить их в GitHub. Вводить их только в приватные Environment Variables хостинга.
- Перед публичным запуском выбрать хостинг с постоянным диском либо перенести SQLite на managed PostgreSQL. На бесплатных тарифах постоянное хранилище может быть ограничено или платным; это нужно проверить перед выбором площадки.
