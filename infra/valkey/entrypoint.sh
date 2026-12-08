#!/bin/sh
# Membangkitkan berkas ACL Valkey dari environment lalu menjalankan entrypoint resmi image.
# Kata sandi disimpan sebagai hash SHA-256 di tmpfs; tidak pernah masuk image atau volume (SDD §6.5).
set -eu

for name in REDIS_DS_PASSWORD REDIS_CP_PASSWORD REDIS_BREAKGLASS_PASSWORD REDIS_HEALTHCHECK_PASSWORD REDIS_EXPORTER_PASSWORD; do
  if [ -z "$(printenv "$name" || true)" ]; then
    echo "valkey-entrypoint: $name wajib diisi" >&2
    exit 1
  fi
done

hash_password() {
  printf '%s' "$1" | sha256sum | cut -d ' ' -f 1
}

acl_dir=/run/valkey
acl_file="$acl_dir/users.acl"
mkdir -p "$acl_dir"
umask 077

connection='+ping +hello +auth +client|setname +client|setinfo +client|id +select'

{
  echo "user default off resetpass resetkeys resetchannels -@all"
  echo "user healthcheck on #$(hash_password "$REDIS_HEALTHCHECK_PASSWORD") resetkeys resetchannels -@all +ping"
  echo "user ds on #$(hash_password "$REDIS_DS_PASSWORD") resetkeys resetchannels %R~apihub:policy:v1:* ~apihub:rl:* ~apihub:security:v1 ~apihub:usage:v1 &apihub:policy:v1:invalidate -@all $connection +info +get +mget +hget +hgetall +smembers +sismember +exists +ttl +pttl +subscribe +unsubscribe +psubscribe +punsubscribe +incr +incrby +expire +pexpire +xadd +multi +exec +discard"
  echo "user cp on #$(hash_password "$REDIS_CP_PASSWORD") resetkeys resetchannels ~apihub:policy:v1:* ~apihub:usage:v1 ~apihub:security:v1 &apihub:policy:v1:invalidate -@all +@read +@write +@scripting +@pubsub +@connection +@transaction -@dangerous +info"
  echo "user breakglass on #$(hash_password "$REDIS_BREAKGLASS_PASSWORD") resetkeys resetchannels ~apihub:policy:v1:denylist &apihub:policy:v1:invalidate -@all $connection +sadd +srem +smembers +sismember +publish"
  echo "user exporter on #$(hash_password "$REDIS_EXPORTER_PASSWORD") resetkeys resetchannels -@all $connection +info +config|get +slowlog|get +slowlog|len +latency|latest +dbsize +memory|stats"
} > "$acl_file"

exec docker-entrypoint.sh "$@"
