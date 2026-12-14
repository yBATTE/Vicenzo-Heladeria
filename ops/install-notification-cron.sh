#!/usr/bin/env bash
set -euo pipefail
umask 077

base="$HOME/.config/vicenzo"
headers="$base/cron.headers"
marker="# vicenzo-notificaciones"
endpoint='https://vicenzo-heladeria.vercel.app/api/cron/notifications'

command -v curl >/dev/null
command -v crontab >/dev/null
mkdir -p -- "$base"
chmod 700 -- "$base"

old=$(mktemp "$base/crontab.XXXXXX")
candidate=$(mktemp "$base/headers.XXXXXX")
trap 'rm -f -- "$old" "$candidate"' EXIT

if ! LC_ALL=C crontab -l >"$old" 2>"$candidate"; then
  if ! grep -Fq 'no crontab for' "$candidate"; then
    cat "$candidate" >&2
    exit 1
  fi
fi

read -r -s -p 'Pegá el CRON_SECRET vigente de Vercel: ' secret
printf '\n'
if [[ ! "$secret" =~ ^[A-Za-z0-9_-]{32,128}$ ]]; then
  printf 'Usá el secreto alfanumérico de al menos 32 caracteres de Vercel.\n' >&2
  exit 1
fi
printf 'Authorization: Bearer %s\n' "$secret" >"$candidate"
unset secret

curl -fsS --max-time 55 --header "@$candidate" "$endpoint"
printf '\n'
mv -f -- "$candidate" "$headers"

if ! grep -Fq "$marker" "$old"; then
  printf '\n* * * * * curl -fsS --max-time 55 --header "@$HOME/.config/vicenzo/cron.headers" https://vicenzo-heladeria.vercel.app/api/cron/notifications --output /dev/null >> "$HOME/.config/vicenzo/cron.log" 2>&1 %s\n' "$marker" >>"$old"
  crontab "$old"
fi
printf 'Programador instalado. Confirmá la última revisión en Administración → Notificaciones.\n'
