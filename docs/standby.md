# Standby server

A standby is a second server that keeps a live copy of the installation's
database, so it can become the main server when the first one is lost.

This page describes how the two servers are connected. The standby side of the
installer and the switch-over are added in later releases; until then a
standby can be registered and paired, but nothing installs one.

## Pairing

1. The install operator opens **Administration → Standby servers** on the main
   server, adds a standby and gets a one-time pairing code. It works once, for
   30 minutes. Only its hash is stored.
2. The new server presents the code to `POST /api/v1/standby-link/pair` and
   receives a link token, the application's database account, and the keys
   that decrypt what the database holds (`ENCRYPTION_KEY`,
   `ENCRYPTION_KEYS_PREVIOUS`, `JWT_SECRET`).

A paired standby is trusted exactly as much as the main server: it holds the
same data and the same keys. Pair only a server you control. Treat the pairing
code like a password for the whole database.

## The link

The database is not reachable from outside the main server, and pairing does
not change that. The standby connects to the main server over HTTPS, at
`/ws/standby`, presenting its link token. Each connection there is passed
through, unchanged, to the main server's own database:

- the destination comes from the main server's configuration, never from
  anything the standby sends;
- the database still asks for its own sign-in on every connection;
- one standby may hold at most 8 connections;
- revoking a standby clears its token and closes its open connections at once.

The standby signs in to the database with the application's account, so
`install.sh` and `redeploy.sh` grant that account `REPLICATION SLAVE` and
`FLUSH_TABLES`: the right to read the change stream, and what a consistent
first copy needs.

## What is copied

The standby copies the application database only
(`REPLICATE_DO_DB = (<database>)`). Database accounts, the disaster-recovery
drill's scratch database and any other database on the same MySQL server are
not copied. An isolated tenant database
([tenant-database-isolation.md](tenant-database-isolation.md)) lives on its
own server and needs its own standby.

## Status

A paired standby reports to `POST /api/v1/standby-link/report` whether it is
receiving and applying changes and how many seconds it is behind. The Standby
servers page shows a standby as not connected when it has not reported for
three minutes.

Revoking a standby stops it from receiving changes. Its copy of the data stays
on that server until it is erased there.
