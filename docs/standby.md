# Standby server

A standby is a second server that keeps a live copy of the installation's
database, so it can become the main server when the first one is lost.

What exists today: installing a standby, the link it follows the main server
through, the status of the copy on both servers, and a daily backup kept on
the standby, copies of the uploaded files and the WireGuard keys, and making a
standby the main server, and a standby that updates itself. See
[Limits](#limits) for what is not.

## Install a standby

You need a new Ubuntu 24.04 or 26.04 server with nothing installed, and a DNS
name of its own for it, such as `standby.example.com`, pointing at its IP
address. Not the main server's name: that one stays with the main server.

1. On the main server, open **Administration → Standby servers**, type a name
   and press **Add standby**. The page shows a pairing code. It works once, for
   30 minutes, and is shown only then.
2. On the new server, run the installer in standby mode:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/vothalvino/vigabss/main/install.sh | sudo STANDBY=1 bash
   ```

   It asks for the standby's own domain name (`standby.example.com`) and a
   contact email for its certificate, then for the pairing code. Giving it
   the main server's name is refused. The code is asked for instead of passed on the command line,
   because a command line can be read by other accounts on the server.
3. The installer pairs with the main server, copies the database and starts
   following it. Copying takes about as long as a backup of the main server.
4. Back on the main server, the Standby servers page shows the standby as
   **Following**, with how many seconds it is behind.

The installer refuses a server that already has an installation: installing a
standby replaces the database with a copy of the main server's.

If the installer stops partway, run it again; it continues. A pairing code
that was already accepted cannot be reused: revoke the standby on the main
server, add it again and use the new code.

## What a standby runs

The same containers as a main server, in another mode (`STANDBY_MODE=1` in
`.env.prod`):

- The **database** is a read-only copy that follows the main one.
- The **app container** runs a small standby program instead of the
  application. It keeps the link to the main server open, reports the state of
  the copy to the main server every 30 seconds, and serves a status page at
  the standby's own address. It runs no migrations, no scheduled tasks and no
  RADIUS, and it accepts no changes.
- There is **no local replica**: the standby is itself the copy.

## Pairing

The new server presents the code to `POST /api/v1/standby-link/pair` on the
main server and receives a link token, the application's database account, and
the keys that decrypt what the database holds (`ENCRYPTION_KEY`,
`ENCRYPTION_KEYS_PREVIOUS`, `JWT_SECRET`). The installer writes them to the
standby's `.env.prod`. Only the hash of the code and of the token is stored on
the main server.

A paired standby is trusted exactly as much as the main server: it holds the
same data and the same keys. Pair only a server you control, protect it as you
protect the main one, and treat the pairing code like a password for the whole
database.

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
`install.sh` and `redeploy.sh` on the main server grant that account
`REPLICATION SLAVE` and `FLUSH_TABLES`: the right to read the change stream,
and what a consistent first copy needs. A main server installed before this
existed gets the grant on its next redeploy.

If the link drops, the standby retries every 10 seconds and catches up from
where it stopped. The main server keeps a week of changes; a standby that was
disconnected for longer has to be installed again.

## What is copied

The standby follows the application database only
(`REPLICATE_DO_DB = (<database>)`), and copies the uploaded files and the
WireGuard keys separately (below). Not copied:

- database accounts, and the disaster-recovery drill's scratch database;
- any other database on the same MySQL server. An isolated tenant database
  ([tenant-database-isolation.md](tenant-database-isolation.md)) lives on its
  own server and needs its own standby;
- the main server's backups and its TLS certificate.

MySQL does not keep that limit across a restart, so on a standby it is told
never to start following by itself. The standby's agent, which runs every
thirty seconds, starts it with the limit in place (`mysql/keep-following.sh`).
After a restart or an update of the standby, expect up to a minute or so of
**Not up to date** before it follows again. If MySQL cannot read the changes
it had received (a database container made anew), the agent clears them and
they are fetched again; nothing is lost. Following that stopped on an error is
left as it is, for you to see on the page.

Scheduled database events are copied but turned off on the standby; they run
on the main server and their results arrive as changes.

## The standby's own page

Anyone who opens the standby's address sees one thing: a green dot and
**Up to date**, or a red one and **Not up to date** (the copy is not being
followed, or is more than a minute behind). Nothing else is shown to a visitor
who has not signed in: not which installation this is a copy of, not the
version, not what went wrong.

The install operator signs in on that page to see the rest: the main server's
address, how far behind the copy is, the last report, the backup, the files
and the WireGuard keys, the version, and the switch-over. The sign-in is
checked against the standby's own copy of the user table, lasts fifteen
minutes and is kept in the open page only: closing or reloading the page
signs out. Five failed sign-ins block further attempts for 15 minutes.

## Status and revoking

The standby reports to `POST /api/v1/standby-link/report` whether it is
receiving and applying changes and how many seconds it is behind. The Standby
servers page shows a standby as **Not connected** when it has not reported for
three minutes. The standby's own status page shows the same, and whether the
main server accepted its last report.

**Revoke** on the main server stops a standby from receiving changes at once.
Its copy of the data stays on that server until it is erased there.

## Alerts

The main server checks its standbys every five minutes (the `standby_watch`
scheduled task) and sends one message when a problem starts and one when the
standby is back to normal. The problems it reports:

- the standby has not reported for ten minutes;
- it is connected but no longer following the database;
- it is more than fifteen minutes behind;
- its last backup failed;
- its last copy of the uploaded files failed;
- it could not copy the WireGuard keys, while the main server runs the
  WireGuard server.

The install operator gets a notification in the application and an email. When
an infrastructure alert address is set, the email goes there instead. Email
needs a working mail server in the settings; the notification does not.

## Uploaded files

Uploaded documents (client, device, ticket and work-order files, organization
logos and certificates) are kept outside the database, so the standby copies
them separately. Every ten minutes it asks the main server for the list of
files and fetches the ones it lacks or that changed, and removes the ones the
main server no longer has. Backups are not copied.

- A file uploaded in the last ten minutes may not be on the standby yet.
- The first copy fetches at most 500 files per round, so that it stays inside
  the main server's request limit; 10,000 files take about three and a half
  hours.
- The Standby servers page shows how many files the standby holds and when the
  copy was last complete. The standby's status page shows the same.
- A file deleted on the main server is deleted on the standby in the next
  round. The standby's backups cover the database, not these files; use
  off-site backups ([backup-restore.md](backup-restore.md)) to keep old
  versions of files.

## WireGuard keys

Routers and tunnel clients are set up with the main server's WireGuard public
key and refuse a server that answers with another. The standby therefore keeps
the main server's WireGuard keys, so that after a switch-over the tunnels come
back on their own once the DNS name points at the new server.

The keys are fetched in the same ten-minute round as the files. Only the
WireGuard helper on each server can read them
(`src/services/wireguardKeyTransfer.js`): the standby's helper names a one-off
receiving key, the main server's helper seals the keys to it, and the two
applications carry the sealed keys over the link without being able to open
them. The standby's status page shows when they were last copied, or that the
main server has none (its WireGuard server was never turned on).

The **Standby servers** page on the main server has a **WireGuard keys**
column with the same answer for each standby, so you can check before a
switch-over without opening the standby.

Each tunnel's own details (the router's key, its address inside the tunnel,
its subnets) are in the database and arrive with it. A router talks RADIUS to
the server's address inside the tunnel, which is the same on the standby.

## Routers and the tunnel

RouterOS takes only an IP address as its RADIUS server, never a name. A router
that sends RADIUS to the main server's public address therefore has to be
changed by hand after a switch-over. A router that sends it through its
WireGuard tunnel does not: the tunnel follows the installation's name, and the
server's address inside the tunnel is the same on every server.

A new router is added **Through the tunnel** by default when the WireGuard
server is on; the form warns when **Direct** is chosen instead.

The **Standby servers** page lists the active routers that are still outside
the tunnel. To move one:

1. Open the router under **Network → NAS**, tab **Tunnel**, and set the tunnel
   up if it has none.
2. Press **Send RADIUS through the tunnel**. With RouterOS API access the
   server changes the router's RADIUS address itself, over the tunnel, which
   also proves the tunnel works. Without it, the page shows the address to set
   on the router and asks you to confirm; the tunnel must have been heard from
   in the last few minutes.

To move them all, press **Send them all through the tunnel** on the Standby
servers page. It changes every router the server manages through its API, a
few at a time, and lists what happened to each. A router without API access,
without a tunnel, or that did not answer through its tunnel is left as it was;
move it from its own page.

The router is then registered by its tunnel address (the same as a router
added as "behind NAT"), so its RADIUS is recognised and disconnect messages go
back through the tunnel. RADIUS server entries on the router that this system
did not write are left alone and reported; remove them there if they point at
the old address. Sessions that were open keep the router's old address in the
connection log until they reconnect.

## Backups on the standby

A live copy repeats a mistake within a second: something deleted on the main
server is deleted on the standby too. So the standby also takes a backup of its
copy once a day and keeps it on its own disk, in the same place and format as a
main server's backups (`storage/backups/`, `<database>_<time>.sql.gz`).

- The backup reads the copy, so it puts no load on the main server.
- It keeps the newest 7 by default (`BACKUP_RETENTION` in the standby's
  `.env.prod`), so the standby needs disk space for that many.
- The first one is taken about a minute after the standby starts following.
- The main server's Standby servers page shows when the newest one was taken
  and its size, or why the last attempt failed. The standby's status page
  shows the same.

This is in addition to the main server's own backups and its off-site upload
([backup-restore.md](backup-restore.md)), not a replacement for them. A backup
from a standby is restored like any other.

## Updating

A standby updates itself. Every report to the main server is answered with the
main server's version; when that differs from the standby's own, the standby
installs the newest release, usually within a minute of the main server's
update. So updating the main server from its **Update** page updates its
standbys too.

- The standby's status page shows "the main server is on X; updating" while
  the two differ.
- An update that fails (the release could not be downloaded, for example) is
  tried again six hours later. The standby keeps following on the version it
  has.
- On a standby the update takes no backup and runs no migrations: schema
  changes arrive from the main server like any other change.
- A standby follows the same channel as its main server: stable, beta or
  alpha, as picked on Settings → Version of the main server. When the main
  server changes channel, the standby changes with it. The same holds when
  the main server is set to follow unreleased builds
  (`VIGABSS_CHANNEL=main`): the standby switches to them as well and updates
  to the main server's build, and goes back to releases when the main server
  does. The Standby servers page and Settings → Version warn
  while a server follows unreleased builds.
- A standby still on another version is marked on the Standby servers page.
  When it stays so for more than an hour, the install operator gets a
  message: its update is failing.

The same update can be started by hand on the standby with `sudo redeploy`.

## Making the standby the main server

Use this when the main server is lost. It is a decision a person makes: nothing
switches over by itself.

1. **Switch the main server off**, or make sure it cannot come back by itself.
   Two main servers would each take changes the other never sees.
2. Open the standby's page, at the standby's own address, and sign in with
   the install operator's email and password (and authenticator code, if the
   account uses one), the same as on the main server. Backup codes are not
   accepted here. The main server's Standby servers page links to the
   standby's page (**Open its page**) while it is still there; keep the
   standby's address somewhere outside the system too, for the day the main
   server is gone. Signed in, the page shows the state of the copy and
   **Make this the main server**: tick that the main server is off and press
   it.
3. Within a minute the standby applies the changes it had already received,
   stops following, opens its database for changes and starts the application.
   This takes a few minutes; the page becomes the sign-in page when it is done.
4. Point the installation's DNS name at this server. If the customer portal
   has a name of its own, point that name here as well.

What to know before pressing it:

- Changes made on the main server that had not reached the standby are lost.
  The page shows how far behind the copy is and warns when it is not current.
- It cannot be undone from the page. The old main server must not be started
  again as it was; it would not know about anything that happened since.
- The switch-over ends in a redeploy, so the server comes up on the newest
  release. If no release can be fetched, it starts the version it already has.
- Five failed sign-ins on the page block further attempts for 15 minutes.

How it works: the standby program cannot do any of this itself. After checking
the operator's sign-in against its copy of the user table, it only leaves a
file inside its container. A systemd timer on the host
(`vigabss-standby-agent.timer`, running `standby-agent.sh` as root) looks for
that file every 30 seconds and, on finding it, runs
`mysql/promote-standby.sh`, sets `STANDBY_MODE=0` in `.env.prod` and runs
`redeploy.sh`. The agent reads nothing from the container but whether the file
exists. After the switch-over the timer is removed and the server has the
ordinary update button.

### The installation's name and certificate

Right after the switch-over the server still answers to its own name. Once the
installation's DNS name points at it, the server notices within about five
minutes (it checks that the name really reaches it before asking the
certificate authority), gets a Let's Encrypt certificate for that name, and
makes it its own: `DOMAIN` and `APP_URL` in `.env.prod` change and the
application restarts. Until then browsers warn about the certificate at the
installation's name, and the application is reachable at the standby's own
address.

This needs port 80 of the new server to be reachable from the internet, as the
first installation did. If the DNS name has not pointed at the server after two
weeks, it stops checking and keeps its own name.

Not done by the switch-over:

- **Providers that only accept registered IP addresses** refuse the standby
  until its address is registered with them. Mark such a payment gateway or
  PAC provider **IP-restricted** in its form: the form then lists the
  addresses to register, and the Standby servers page names the providers
  that need each standby's address. Register them before a switch-over.
- **Devices that reach the main server by IP address** must be pointed at
  this server: a router that sends RADIUS to the main server's public address
  instead of through its tunnel, or a tunnel set up with an IP address as its
  endpoint instead of the DNS name. Tunnels that use the name reconnect once
  it points here. A router keeps the address it first got for the name, so the
  tunnel setup gives it a task (`vigabss-tunnel-watch`) that looks the name up
  again every 10 minutes while the tunnel is silent. A router set up before
  that task existed does not have it: run the setup again from its Tunnel
  tab, or restart the router after the switch-over. See [Routers and the tunnel](#routers-and-the-tunnel)
  for how to have none of these before the day comes.
- **A new standby.** Add a fresh server, or turn the old main server into one
  (below).

## Making the old main server a standby

When the old main server is running again it still holds its old database,
which the new main server has moved past. It can be made a standby of the new
main server from its own web page:

1. On the new main server, open **Administration → Standby servers**, add a
   standby and copy its pairing code.
2. Open the old server's application. The installation's name now leads to the
   new main server, so use the old server's IP address (the browser warns that
   the certificate does not match) and sign in as the install operator.
3. Open **Administration → Standby servers → Make this server a standby**,
   paste the code, optionally give the server a name of its own (see below),
   type your password, tick the confirmation and press the button.

Within a minute the old server takes a backup of its database (kept in its
backups folder), pairs with the new main server, stops the application, and
replaces its database with a copy that follows the new main server. From then
on it is a standby like any other: it shows the standby status page and
appears as paired on the new main server.

- **Everything changed on the old server after the switch-over is lost**, but
  for that last backup. Keep the old server switched off, or at least out of
  use, between the switch-over and this step.
- It works only between servers of the same installation (the same database
  account), which is the case after a switch-over. A refusal is shown on the
  page, and nothing is changed.
- A code made on the server itself is refused.
- The pairing code is used up by an attempt, also by one that fails. Revoke
  the entry on the new main server and add it again for a new code.
- **Give it a name of its own** in the form's optional field: a DNS name
  that already points at the old server's IP address. The server checks that
  the name reaches it and gets a certificate for it before anything is
  changed, and then answers under that name, like a newly installed standby.
  If it is ever made the main server again, it takes the installation's name
  back the ordinary way.
- Without a name of its own the old server keeps the installation's name in
  its settings, and its certificate for that name runs out because it can no
  longer be renewed there. Its status page stays reachable by IP address,
  with a browser warning; the new main server's Standby servers page shows
  the same information. Made the main server again, it renews that
  certificate once the name points at it.
- It needs the web update button's agent on the old server
  (`VIGABSS_DEPLOY_AGENT`, on by default), which is what carries the request
  out.

## Limits

- **The switch-over is manual and partial.** See the list above for what it
  does not do yet.
- **One week of disconnection at most**, as described under The link.
