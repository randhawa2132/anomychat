#!/usr/bin/env bash
set -euo pipefail
umask 077

server_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
public_host="${1:-}"
if [[ ! "$public_host" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]]; then
  echo "Usage: bash setup.sh chat.example.com (lowercase public DNS name)" >&2
  exit 1
fi

command -v docker >/dev/null || { echo "Docker is required." >&2; exit 1; }
command -v openssl >/dev/null || { echo "OpenSSL is required." >&2; exit 1; }
docker info >/dev/null
docker compose version >/dev/null

env_file="$server_dir/.env"
data_dir="$server_dir/data/synapse"
config_file="$data_dir/homeserver.yaml"
if [[ -e "$env_file" || -e "$config_file" ]]; then
  echo "Server configuration already exists. Refusing to replace server keys or passwords." >&2
  exit 1
fi

mkdir -p "$data_dir" "$server_dir/data/push" "$server_dir/data/admin" "$server_dir/web"
chmod 700 "$server_dir/data/push" "$server_dir/data/admin"
chmod 755 "$server_dir/web"
docker run --rm \
  --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$data_dir,dst=/data" \
  -e "SYNAPSE_SERVER_NAME=$public_host" \
  -e SYNAPSE_REPORT_STATS=no \
  ghcr.io/element-hq/synapse:v1.167.1 generate

signing_key="$(find "$data_dir" -maxdepth 1 -type f -name '*.signing.key' -printf '%f\n' -quit)"
if [[ -z "$signing_key" ]]; then
  echo "Synapse did not generate a signing key." >&2
  exit 1
fi

db_password="$(openssl rand -hex 32)"
registration_secret="$(openssl rand -hex 32)"
macaroon_secret="$(openssl rand -hex 32)"
form_secret="$(openssl rand -hex 32)"
edge_subnet="172.30.77.0/24"

cat > "$config_file" <<EOF
server_name: "$public_host"
public_baseurl: "https://$public_host/"
pid_file: "/data/homeserver.pid"
signing_key_path: "/data/$signing_key"
media_store_path: "/data/media_store"
report_stats: false
log_config: "/data/$public_host.log.config"
require_auth_for_profile_requests: true
limit_profile_requests_to_users_who_share_rooms: true
user_ips_max_age: 1d
password_config:
  policy:
    enabled: true
    minimum_length: 12
enable_registration: false
allow_guest_access: false
registration_shared_secret: "$registration_secret"
macaroon_secret_key: "$macaroon_secret"
form_secret: "$form_secret"
trusted_key_servers: []
federation_domain_whitelist: []
max_upload_size: 110M
# Inside Docker the push gateway URL resolves to Caddy on the private edge network;
# Synapse blocks private addresses for push unless they are allowed here.
ip_range_whitelist:
  - "$edge_subnet"
# Strict per address, looser per account: otherwise anyone could lock a member out.
rc_login:
  address:
    per_second: 0.1
    burst_count: 10
  account:
    per_second: 1
    burst_count: 60
  failed_attempts:
    per_second: 1
    burst_count: 60
# Each call needs several quick events; the default allows 10, then one every 5 seconds.
rc_message:
  per_second: 5
  burst_count: 60
# Most one account can upload, so nobody can fill the disk alone.
media_upload_limits:
  - time_period: 1h
    max_size: 1G
  - time_period: 1d
    max_size: 3G
listeners:
  - port: 8008
    tls: false
    type: http
    x_forwarded: true
    resources:
      - names: [client]
        compress: false
database:
  name: psycopg2
  args:
    user: synapse
    password: "$db_password"
    database: synapse
    host: postgres
    port: 5432
    cp_min: 5
    cp_max: 10
EOF

# Warnings only: request logs would record who connects, and when.
cat > "$data_dir/$public_host.log.config" <<EOF
version: 1
formatters:
  precise:
    format: "%(asctime)s - %(name)s - %(levelname)s - %(message)s"
handlers:
  console:
    class: logging.StreamHandler
    formatter: precise
root:
  level: WARNING
  handlers: [console]
disable_existing_loggers: false
EOF

cat > "$env_file" <<EOF
PUBLIC_HOST=$public_host
POSTGRES_PASSWORD=$db_password
HOST_UID=$(id -u)
HOST_GID=$(id -g)
EDGE_SUBNET=$edge_subnet
EOF

chmod 600 "$env_file" "$config_file"
echo "Prepared a new server for $public_host. Add the built website to infra/server/web before starting Compose."
echo "Keep infra/server/.env and infra/server/data private and backed up."
