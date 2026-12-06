# PostgreSQL of the TCW platform plus the backup tools (Phase B2). The same image runs the
# database, its pgBackRest sidecar and the repository on the backup box, so pgBackRest has the
# same version on both ends (it refuses to talk to a different one).
FROM postgres:18.7-bookworm@sha256:e742a2668255221388004f3a42b6150a2103f5054ab3a4a93ae9e4f01e551c35
# Versions pinned: pgBackRest from the PGDG repo of the base image, age from Debian.
RUN apt-get update \
 && apt-get install -y --no-install-recommends pgbackrest=2.60.1-1.pgdg12+1 age=1.1.1-1+b3 \
 && rm -rf /var/lib/apt/lists/* \
 && rm -f /etc/pgbackrest.conf
