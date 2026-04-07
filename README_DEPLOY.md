# 🚀 Balance To-Do — Инструкция по деплою на Railway

## Что понадобится
- Аккаунт на [railway.app](https://railway.app) (бесплатный)
- GitHub аккаунт (для подключения репозитория)
- Telegram Bot Token от [@BotFather](https://t.me/BotFather)

---

## Шаг 1 — Залить код на GitHub

```bash
cd "diary-todo-app"
git init
git add .
git commit -m "feat: aggressive notification system v2"
# создай репозиторий на github.com и:
git remote add origin https://github.com/ВАШ_ЛОГИН/balance-todo.git
git push -u origin main
```

---

## Шаг 2 — Создать проект на Railway

1. Открой [railway.app/new](https://railway.app/new)
2. Нажми **"Deploy from GitHub repo"**
3. Выбери репозиторий `balance-todo`
4. Railway автоматически обнаружит `package.json` и начнёт деплой

---

## Шаг 3 — Добавить PostgreSQL

1. В проекте Railway нажми **"+ New Service"** → **"Database"** → **"PostgreSQL"**
2. Railway создаст БД и автоматически пропишет `DATABASE_URL` в переменные окружения

---

## Шаг 4 — Добавить Redis

1. В проекте Railway нажми **"+ New Service"** → **"Database"** → **"Redis"**
2. Railway создаст Redis и пропишет `REDIS_URL`
3. Скопируй значения `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` из вкладки **Connect**

---

## Шаг 5 — Настроить переменные окружения

В разделе **Variables** твоего Railway сервиса добавь:

| Переменная | Значение |
|-----------|---------|
| `BOT_TOKEN` | Токен от @BotFather |
| `WEBAPP_URL` | Публичный URL Railway (см. Settings → Domains) |
| `WEBHOOK_URL` | Тот же публичный URL |
| `BOT_WEBHOOK_SECRET` | Любая случайная строка (мин. 32 символа) |
| `DATABASE_URL` | *(уже заполнен Railway автоматически)* |
| `REDIS_HOST` | *(из настроек Redis сервиса)* |
| `REDIS_PORT` | *(обычно 6379)* |
| `REDIS_PASSWORD` | *(из настроек Redis сервиса)* |
| `PG_SSL` | `true` |

---

## Шаг 6 — Запустить миграцию БД

После первого деплоя миграция запускается **автоматически** при старте сервера (schema.sql применяется через `db.migrate()`).

Можно проверить в логах: `[DB] Migration complete.`

---

## Шаг 7 — Привязать URL к боту

1. Узнай свой Railway URL: **Settings → Domains → Generate Domain**
   Пример: `https://balance-todo-production.up.railway.app`
2. Обнови переменные `WEBAPP_URL` и `WEBHOOK_URL` с этим URL
3. Задеплой снова (или нажми **Redeploy**)

Webhook зарегистрируется автоматически при старте (`setWebhook` в `server/index.js`).

---

## Шаг 8 — Настроить Mini App в Telegram

1. Открой [@BotFather](https://t.me/BotFather)
2. `/mybots` → выбери бота → **Bot Settings** → **Menu Button** → **Configure menu button**
3. Введи URL: `https://balance-todo-production.up.railway.app`
4. Введи текст кнопки: `📋 Планировщик`

---

## Проверка работы

```
# После деплоя напиши боту /start
# Открой Mini App, добавь задачу с дедлайном через 2.5 часа
# Через ~5 минут в логах Railway появится:
[Worker] ✓ Sent [notified_2h] for task "..." → chat 123456789

# В Telegram придёт сообщение с кнопками:
# ✅ Выполнил  |  💤 Отложить на 1ч
```

---

## Структура проекта

```
diary-todo-app/
├── index.html          # Telegram Mini App (фронтенд)
├── app.js              # Логика фронтенда (REST API)
├── style.css           # Стили
├── schema.sql          # SQL схема (автомиграция)
├── package.json        # Зависимости
├── railway.json        # Конфиг деплоя Railway
├── Procfile            # Команда запуска
├── .env.example        # Шаблон переменных окружения
└── server/
    ├── index.js        # Express + webhook + запуск worker'а
    ├── db.js           # PostgreSQL pool + миграции
    ├── bot.js          # Telegraf бот (inline кнопки)
    ├── worker.js       # BullMQ — расписание уведомлений
    └── routes/
        └── tasks.js    # REST API (/api/tasks, /api/users/sync)
```

---

## Как работают уведомления

```
Пользователь создаёт задачу с дедлайном
         ↓
Deadline сохраняется в UTC в PostgreSQL
         ↓
Worker (каждые 5 мин) проверяет все активные задачи:
  if (timeLeft <= 3d) AND notified_3d = FALSE → отправить + notified_3d = TRUE
  if (timeLeft <= 1d) AND notified_1d = FALSE → отправить + notified_1d = TRUE
  if (timeLeft <= 12h) AND notified_12h = FALSE → отправить + notified_12h = TRUE
  if (timeLeft <= 4h) AND notified_4h = FALSE → отправить + notified_4h = TRUE
  if (timeLeft <= 2h) AND notified_2h = FALSE → отправить + notified_2h = TRUE
         ↓
Если у пользователя 00:00–07:00 → push без звука (disable_notification=true)
         ↓
В каждом сообщении — inline кнопки:
  [✅ Выполнил]  [💤 Отложить на 1ч]
```
