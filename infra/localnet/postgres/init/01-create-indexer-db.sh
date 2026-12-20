#!/bin/bash
# Runs once on an empty data volume (docker-entrypoint-initdb.d).
# Creates the indexer database owned by the localnet user. Schema migrations belong to P06.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<-SQL
	CREATE DATABASE "${INDEXER_DB}" OWNER "${POSTGRES_USER}";
SQL
