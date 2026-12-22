#!/usr/bin/env bash
# AnomyChat installer. Made by Sukh Randhawa, https://techydezires.com
# Run it again at any time to update.
set -euo pipefail

repo_url="${ANOMYCHAT_REPO:-https://github.com/randhawa2132/anomychat.git}"
branch="${ANOMYCHAT_BRANCH:-main}"
service_user=anomychat

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
note() { printf '  %s\n' "$*"; }
stop() { printf '\n\033[31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }
ask() { local reply; read -r -p "  $1 " reply < /dev/tty || stop "No answer."; printf '%s' "$reply"; }
yes_to() { local reply; reply="$(ask "$1 [Y/n]")"; [[ ! "$reply" =~ ^[Nn] ]]; }
as_root() { if [[ "$(id -u)" == 0 ]]; then "$@"; else sudo "$@"; fi; }

# Docker access given a moment ago needs a new login, so commands run in one.
run() {
  if [[ "$(id -u)" == 0 ]]; then runuser -u "$service_user" -- env HOME="/home/$service_user" "$@"
  elif docker info >/dev/null 2>&1; then "$@"
  else sudo runuser -u "$(id -un)" -- env HOME="$HOME" "$@"; fi
}
compose() { run docker compose --project-directory "$folder/infra/server" -f "$folder/infra/server/compose.yaml" "$@"; }

check_machine() {
  say "Checking this computer"
  [[ "$(uname -s)" == Linux ]] || stop "This must run on the Linux server, not on your own computer."
  [[ -r /dev/tty ]] || stop "Run this in a terminal, because it asks a few questions."
  case "$(uname -m)" in x86_64|aarch64) ;; *) stop "A 64-bit computer is needed." ;; esac
  local memory disk
  memory="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  disk="$(df -Pm / | awk 'NR==2 {print int($4/1024)}')"
  note "Memory: ${memory} MB. Free disk space: ${disk} GB."
  (( memory >= 1800 )) || stop "At least 2 GB of memory is needed."
  (( disk >= 10 )) || stop "At least 10 GB of free disk space is needed."
  (( memory >= 3500 )) || note "This is enough to run, but preparing the app may be slow."
  local tool
  for tool in git openssl python3 curl; do
    command -v "$tool" >/dev/null && continue
    command -v apt-get >/dev/null || stop "Please install '$tool', then run this again."
    as_root apt-get update -qq; as_root apt-get install -y -qq git openssl python3 curl >/dev/null; break
  done
}

install_docker() {
  if docker compose version >/dev/null 2>&1; then return; fi
  say "Installing Docker, which runs every part of the server"
  . /etc/os-release
  [[ "$ID" == ubuntu && "${VERSION_ID:-}" == 24.04 ]] || stop "Automatic setup needs Ubuntu 24.04. On another system, install Docker first (https://docs.docker.com/engine/install/), then run this again."
  as_root env SUDO_USER="$(id -un)" bash "$folder/infra/server/bootstrap-host.sh"
}

get_code() {
  say "Downloading AnomyChat"
  if [[ "$(id -u)" == 0 ]]; then
    # The services should not run as root.
    id "$service_user" >/dev/null 2>&1 || useradd --create-home --shell /usr/sbin/nologin "$service_user"
    [[ -e "$folder" ]] || install -d -o "$service_user" -g "$service_user" "$folder"
  fi
  if [[ -d "$folder/.git" ]]; then run git -C "$folder" pull --ff-only
  else [[ -z "$(ls -A "$folder" 2>/dev/null)" ]] || stop "$folder already exists but is not an AnomyChat download."; run git clone --branch "$branch" "$repo_url" "$folder"; fi
}

build_app() {
  say "Preparing the web app (a few minutes the first time)"
  run docker run --rm --user "$(run id -u):$(run id -g)" -e HOME=/tmp -v "$folder:/app" -w /app node:22 sh -c "npm ci --no-audit --no-fund && npm run build"
}

wait_until_up() {
  for _ in $(seq 1 60); do
    if compose exec -T synapse python3 -c "import urllib.request as u; u.urlopen('http://localhost:8008/health', timeout=3)" >/dev/null 2>&1; then return; fi
    sleep 2
  done
  stop "The server did not start. To see why: cd $folder/infra/server && docker compose logs --tail 50"
}

create_admin() {
  local admin="$1"
  if [[ -z "$admin" ]]; then
    say "Your administrator name"
    note "This account manages members. Use small letters and numbers, for example: owner"
    while :; do admin="$(ask "Name:")"; [[ "$admin" =~ ^[a-z0-9._-]{1,40}$ ]] && break; note "Use only small letters, numbers, dots and dashes."; done
  fi
  say "Choose a password for '$admin' (at least 12 characters; nothing shows while you type)"
  until compose exec synapse register_new_matrix_user -c /data/homeserver.yaml -u "$admin" -a http://localhost:8008 < /dev/tty; do
    yes_to "That did not work. Try again?" || break
  done
}

open_firewall() {
  command -v ufw >/dev/null && [[ "$(as_root ufw status)" == *"Status: active"* ]] || return 0
  as_root ufw allow 80/tcp >/dev/null
  as_root ufw allow 443/tcp >/dev/null
  if as_root test -f "$folder/infra/server/data/turn/turnserver.conf"; then as_root ufw allow 3478 >/dev/null; as_root ufw allow 49160:49200/udp >/dev/null; fi
}

start() {
  open_firewall
  say "Starting the server"
  if as_root test -f "$folder/infra/server/data/turn/turnserver.conf"; then compose --profile turn up -d --build; else compose up -d --build; fi
  wait_until_up
}

update() {
  local env_file="$folder/infra/server/.env" host
  host="$(as_root sed -n 's/^PUBLIC_HOST=//p' "$env_file")"
  as_root grep -q '^EDGE_SUBNET=' "$env_file" || stop "This is an older installation that needs one manual step first. See 'Update code' in docs/DEPLOYMENT.md."
  say "AnomyChat is already installed for $host"
  yes_to "Update it now? Accounts, chats and settings are kept." || exit 0
  note "Make a backup first if you have not made one lately (docs/OPERATIONS.md)."
  yes_to "Continue?" || exit 0
  get_code
  build_app
  run bash "$folder/infra/server/deploy-web.sh"
  start
  # An installation that stopped halfway has no administrator yet.
  if [[ "$(compose exec -T postgres psql -U synapse -d synapse -tAc 'select count(*) from users where admin = 1')" == 0 ]]; then create_admin ""; fi
  say "Updated. Open https://$host"
}

main() {
  local host public_ip found local_ip calls=no admin=""
  if [[ "$(id -u)" == 0 ]]; then folder="${ANOMYCHAT_DIR:-/opt/anomychat}"; else folder="${ANOMYCHAT_DIR:-$HOME/anomychat}"; fi
  printf '\nAnomyChat setup\nMade by Sukh Randhawa, techydezires.com\n'
  check_machine
  if as_root test -f "$folder/infra/server/.env"; then update; return; fi
  if [[ "$(id -u)" != 0 && -d /opt/anomychat && -z "${ANOMYCHAT_DIR:-}" ]]; then stop "AnomyChat was installed here as root. To update it, run: sudo bash install.sh"; fi
  if command -v ss >/dev/null && [[ -n "$(as_root ss -Hltn '( sport = :80 or sport = :443 )')" ]]; then
    stop "Another website is already running on this computer (port 80 or 443). Stop it first, or use a different computer."
  fi

  say "Question 1 of 3: your web address"
  note "People will open this to chat, for example chat.example.com."
  note "It becomes part of every username and cannot be changed later."
  while :; do
    host="$(ask "Address:")"; host="${host,,}"; host="${host#https://}"; host="${host%%/*}"
    [[ "$host" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] && break
    note "That does not look like an address. Type it like chat.example.com."
  done
  public_ip="$(curl -4fsS --max-time 8 https://api.ipify.org 2>/dev/null || true)"
  for name in "$host" "admin.$host"; do
    found="$(getent ahostsv4 "$name" 2>/dev/null | awk 'NR==1 {print $1}' || true)"
    if [[ -n "$public_ip" && "$found" == "$public_ip" ]]; then note "OK: $name points to this server."
    else
      note "NOT READY: $name points to '${found:-nothing}', but this server's address is '${public_ip:-unknown}'."
      note "At the company where you bought the domain, add an A record for $name with the value ${public_ip:-of this server}."
      yes_to "Continue anyway? The site opens once that is fixed." || exit 1
    fi
  done

  say "Question 2 of 3: calls"
  note "A helper service lets calls connect between home Wi-Fi and mobile data."
  if [[ -n "$public_ip" ]] && yes_to "Set it up? (recommended)"; then calls=yes; fi

  say "Question 3 of 3: your administrator name"
  note "This account manages members. Use small letters and numbers, for example: owner"
  while :; do admin="$(ask "Name:")"; [[ "$admin" =~ ^[a-z0-9._-]{1,40}$ ]] && break; note "Use only small letters, numbers, dots and dashes."; done

  get_code
  install_docker
  if [[ "$(id -u)" == 0 ]]; then usermod -aG docker "$service_user"; fi
  build_app
  say "Creating this server's secret keys"
  run bash "$folder/infra/server/setup.sh" "$host"
  run bash "$folder/infra/server/deploy-web.sh"
  if [[ "$calls" == yes ]]; then
    local_ip="$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
    run bash "$folder/infra/server/setup-turn.sh" "$public_ip" "$local_ip" || { calls=no; note "Calls were not set up. See "Calls, push, and production checks" in docs/DEPLOYMENT.md."; }
  fi
  start
  create_admin "$admin"

  say "Done"
  note "Chat:             https://$host"
  note "Manage members:   https://admin.$host   (sign in as $admin)"
  if [[ -n "${local_ip:-}" && "$local_ip" != "$public_ip" ]] || [[ "$calls" == no ]]; then
    note "At home? Open these ports in your router to this computer: 80 and 443 (TCP)$([[ "$calls" == yes ]] && echo ', 3478 (TCP and UDP), 49160-49200 (UDP)')."
  fi
  note "Next: add your people, then set up backups and lock down the machine."
  note "Guide: https://github.com/randhawa2132/anomychat/blob/main/docs/GETTING_STARTED.md"
}

main "$@"
