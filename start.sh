#!/bin/bash
# Balance To-Do Bot — Quick Start
# Usage: ./start.sh YOUR_BOT_TOKEN

if [ -z "$1" ]; then
  echo "❌ Укажи BOT_TOKEN!"
  echo "Использование: ./start.sh YOUR_BOT_TOKEN"
  echo ""
  echo "Получить токен: напиши /newbot в @BotFather в Telegram"
  exit 1
fi

export BOT_TOKEN="$1"
export WEBAPP_URL="https://guam-bodies-decided-protest.trycloudflare.com"

echo "🚀 Запускаю бота..."
echo "   BOT_TOKEN: ${BOT_TOKEN:0:10}..."
echo "   WEBAPP_URL: $WEBAPP_URL"
echo ""

node bot.js
