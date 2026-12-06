#!/usr/bin/env bash
# Creates the private CA and the two pgBackRest certificates (both server and client use):
#   tcw-pg   (database host, TrueNAS)   tcw-repo (repository host, t640)
# Usage: ops/backup/tls.sh <out-dir>. The CA key stays with the operator (Vaultwarden), never on
# either host; each host gets ca.crt plus its own host.crt/host.key.
set -euo pipefail
out=${1:?out-dir}
mkdir -p "$out"/{tcw-pg,tcw-repo}
umask 077
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
  -subj "/CN=tcw-backup-ca" -keyout "$out/ca.key" -out "$out/ca.crt" 2>/dev/null
for name in tcw-pg tcw-repo; do
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=$name" \
    -keyout "$out/$name/host.key" -out "$out/$name/host.csr" 2>/dev/null
  openssl x509 -req -in "$out/$name/host.csr" -CA "$out/ca.crt" -CAkey "$out/ca.key" -CAcreateserial \
    -days 3650 -out "$out/$name/host.crt" 2>/dev/null \
    -extfile <(printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth,clientAuth\n' "$name")
  rm "$out/$name/host.csr"
  cp "$out/ca.crt" "$out/$name/ca.crt"
done
echo "CA und Zertifikate in $out (ca.key gehört in Vaultwarden, auf keinen der beiden Hosts)."
