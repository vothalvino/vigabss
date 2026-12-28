# Changelog

All notable changes to VigaBSS. Releases are `v*` tags; `sudo redeploy`
deploys the newest one unless `VIGABSS_CHANNEL=main` is set in `.env.prod`.

## Unreleased

- **Follow-up reminders come due at the hour you set.** The typed hour was taken as UTC, so a reminder for 3 PM in central Mexico was listed as 9 AM and came due then. One added from a ticket, which takes only a day, came due the evening before. The email to the person in charge now gives the time in the business time zone. Reminders saved before the update are not changed: the list shows when they really come due, so check any that are still to come.
- **Reports opens on a report you may see.** A technician lead landed on the revenue report and was refused. Each tab, each export button and Delete on a custom report now show only to people who may use them, and the page opens on the first tab left. The Dashboard and Widgets tabs show to those who may arrange widgets.

## 0.1.0-alpha.99 — 2026-12-26

- **One faulty device no longer stops monitoring of the others.** A device that kept repeating the same SNMP answer was asked for the next one forever, and no other device was read until it was switched off. Reading that table now ends there.
- **Traffic graphs are right on fast ports.** VigaBSS read the small traffic counters of most brands, which start over every 34 seconds at 1 Gbps, so graphs had gaps or showed too little above roughly 570 Mbps at 1-minute reading and 115 Mbps at 5 minutes. It now reads the large counters wherever the device has them. On the day of the upgrade, that day's earlier traffic readings of these devices are cleared, because the two kinds cannot be compared.
- **MikroTik temperature, voltage, fan and wireless values are read.** The profile asked for the wrong entries. The newer sensor and wifi tables of RouterOS 7 are read too; for the newer wifi driver that is the signal only.
- **A Mimosa C5x profile.** It has the same entries as the C5c profile and is not yet confirmed on a C5x.
- **"Discover Subnets" leaves out the internet side.** For a router added through its tunnel it also proposed the network of the router's internet connection, and confirming that could cut the tunnel.
- **The WireGuard setup script no longer routes a router's own networks into the tunnel.** This happened when the script was pasted again after networks had been confirmed. On a router where that was done, remove the routes to its own networks that point to the tunnel.
- **SNMP traps through the tunnel work on any port.** The tunnel's firewall opened only port 1620, also when the server listened on another one, such as 162.
- **A router's tunnel page shows its last handshake.**
- **A working MikroTik is no longer shown as Down.** The health check asked a question RouterOS never answers. A router now counts as up when it answers that, answers on its API port, has a fresh tunnel, or has reported a customer's session in the last 10 minutes.
- **Visits show the planned time on the technician's phone.** A visit set for 3 PM showed as 9 AM in My jobs in central Mexico, and could land under the wrong day. The notice a technician gets no longer calls that time UTC.
- **Maintenance windows silence alerts at the hours you set.** The typed hours were taken as UTC, so a window for 3 PM in central Mexico started at 9 AM and was over too early. Windows saved before the update are not changed: the list now shows the local hours they really cover, so check any that are still to come.
- **Photos on a visit can be opened.** A technician can tap them, and the desk sees them when a work order is opened in the list.
- **Technician leads can open the Technicians report.** They saw the tab and were refused. The report has its own switch under Settings → User groups, so it no longer takes the audit log to give it to a group; whoever reads the audit log still has it. The tab is hidden from everyone else, such as support leads.
- **No more buttons that only refuse.** Record Payment on the Payments page, and the actions on a ticket, show only to people who may use them.
- **A hand-typed speed test needs someone else's approval.** The person who typed it in can no longer approve it; they can still ask for a measured test.

## 0.1.0-alpha.98 — 2026-12-26

- **Devices are read as often as they are set to be.** A device set to 1 minute was usually read every 2 minutes, and one set to 5 minutes every 6. Both now keep to their interval. The poller reads devices a little more often than before as a result.
- **An address belongs to one organization.** On an installation with several organizations, the first to register an address has it, and another that tries to use it is told only that it is already in use. This covers IP pools, devices, routers, the networks behind a router's tunnel and customers' fixed addresses, also for organizations with their own database. Customers' own equipment is not registered, so many customers can still have the same private address. IP addresses has a new Networks tab to register other networks, and there the install operator sees every range and can release one that was registered by mistake. Duplicates from before the update keep working: the older record has the address, and the tab lists the other.
- **SNMP traps work with more than one organization.** Until now a second organization stopped traps for the whole installation. A trap now goes to the organization that has the address it came from. Traps still do not work for an organization with its own database, but it no longer stops the others.
- **"What's New" shows the right release date.** West of UTC, such as in Mexico, every release was dated a day early.

## 0.1.0-alpha.97 — 2026-12-24

- **The installer says what is using a web port.** It checked only port 80 before starting. It now checks 443 too, and when a container cannot start because a web port is taken, it names the program that holds it instead of stopping on Docker's message.
- **"What's New" is only for admins.** The bell in the sidebar that lists release notes now shows only to admins, super admins and install operators. Everyone keeps their own notifications.
- **`axios` updated to 1.22.0**, which fixes CVE-2026-144616. VigaBSS does not use it directly; it comes with the package that builds invoice XML (`saxon-js`).

## 0.1.0-alpha.96 — 2026-12-23

- **Technicians no longer see what a client owes.** The client page still showed the account balance, the ledger and payment amounts in the activity list to anyone who could see clients. They now need permission to see billing, and the invoice, payment, credit note and ledger tabs are hidden without it. This also applies to the Network group and to any group with Billing set to No access.
- **The user-group editor fits a phone.** The Manage column was off the edge of the screen; each area's three choices now sit under its name.

## 0.1.0-alpha.95 — 2026-12-22

- **A simple way to set what a user group can do.** Settings → User groups → Permissions now opens one table: twelve areas (clients, billing, cashier, tickets, work orders, devices, network security, monitoring, inventory, reports, resellers, settings), each set to No access, See or Manage. Five switches cover the sensitive actions that Manage never includes by itself: delete records, export data, approve and review, restart equipment, and the audit log. The detailed permission-by-permission screen is still there behind "Advanced"; a row changed there shows as "Custom" and is left alone unless a level is picked for it.
- **Copy a group.** A Copy button makes a new group with the same permissions, so a built-in group can be personalized without changing the original.
- **Built-in groups have plain names and clean levels.** They are shown as Owner, Manager, Office, Support, Support lead, Technician, Technician lead, Network and Read only. Seven of them were rebuilt on the areas, which changes what they can do:
  - **Office** (the billing group) is one group for front desk and billing. It now manages clients, contracts and tickets as well as invoices, payments and cashier. It no longer deletes invoices or payments, approves expenses, processes refunds, or sets up payment gateways and invoice stamping.
  - **Support and Support lead** can restart a customer's equipment, and see every device and monitoring page. Support no longer creates clients or starts installations; it still logs calls, corrects a client's details and opens work orders.
  - **Technician and Technician lead** see no invoices, payments, balances or cashier. Technician no longer deletes devices or network records; Technician lead does.
  - **Network** (the NOC operator group) manages all devices, network security and monitoring.
  - **Read only** sees everything except settings and no longer sees the audit log.
- **Audit log access is given per person.** The Auditor group is now "Audit log access": add it to someone as an additional group to let them read who changed what. People who were in Auditor become Read only with that access added: they keep the audit log and gain the rest of what Read only sees, and lose the look at security settings and the group list that Auditor had.
- **Upgrade note.** Migration 077 replaces the permission lists of Office, Support, Support lead, Technician, Technician lead, Network, Read only and Auditor. Changes an install made to those groups by hand are overwritten. Owner, Manager, the reseller, collector and carrier logins, and groups an install created are not touched.
- **A scheduled report's schedule can be at most 100 characters.** A very long one could use up the server's memory. The package that reads schedules (`cron-parser`) is also updated to 5.10, which fixes the same problem (CVE-2026-137058). Saved schedules keep working, including ones that name a value twice, such as `1-5,5`. A rare schedule that sets both a day of the month and several weekdays may now run on a listed day that was skipped before.

## 0.1.0-alpha.94 — 2026-12-19

- **A person can hold more than one user group.** The user form has an "Additional groups" list under the main group. The person can do everything any of their groups allows, so someone can be both Support lead and Technician lead. Additional groups only add permissions and never take one away. The Users list shows them after the main group. Carrier, collector, reseller and super administrator logins stay single: they cannot be an additional group or have any. Changing a person's additional groups signs them out, as changing the main group does.

## 0.1.0-alpha.93 — 2026-12-19

- **Two new built-in groups: Support lead and Technician lead.** A Support lead can do everything support can, and also generate and export reports and remove ticket attachments. A Technician lead can do everything a technician can, and also open and remove work orders, start installations, use reports, and review installation speed tests that were typed in by hand. Both can see devices. Every permission on them is an ordinary one that can be unticked on the group.

- **Support and NOC operators can see devices.** Both roles could open the NOC dashboard, the topology and the outage list but not the device list or a device's page. They now hold the permission to see devices by default, so they can look at the equipment behind a customer's service, and so a new system shows them the sample network on the monitoring pages. It is an ordinary permission on the role and can be unticked.

## 0.1.0-alpha.92 — 2026-12-19

- **The network pages of a new system show a sample network.** Until the first device is added, the NOC dashboard and its daily history, every tab of the Topology page (Network fabric, Tree, Map, Incidents, Dependency), the Outages list and NOC Insights show a small made-up network, marked "Demo data", the way the main dashboard shows sample figures until the first client exists. On the map it sits in Mexico City. The sample cannot be acted on, and each page switches to the real data as soon as there is any.

## 0.1.0-alpha.91 — 2026-12-18

- **An installation's speed test can be typed in by hand.** The speed test step of a new installation, on the contract page and in field mode, has a second option beside the test line: the technician types the download and upload speeds with a short reason and can add a screenshot of the test. It is for PPPoE services, with the test line off.
  - **The service is not held back.** A result typed in by hand counts as the installation's speed test, so the visit can be completed and the service activated right away. The result is marked as manual and stays flagged.
  - **Administrators are warned in red.** Everyone who may review speed tests (the new permission `speed_tests.approve`, given to admin and manager) sees a red warning under the top bar's warning icon, and the results to review at the top of the Speed Tests page with the reason, who entered it and the screenshot.
  - **One approval is enough.** The first person to approve clears the warning for everyone, and who approved is recorded. Rejecting opens a work order for a measured speed test; the result stays listed, in amber, until that work order is completed or someone approves it after all.

## 0.1.0-alpha.90 — 2026-12-16

- **A Wi-Fi password is always sent to the router.** Setting a password the router had been given before was shown as done without reaching it, even if the router had been reset or its password changed by hand since. Every setting is now compared with what the router itself reports, which also lets a ping or traceroute test be run again on the same router.

- **A router deleted from the list is forgotten by GenieACS too**, so one that comes back does not start from old readings.

## 0.1.0-alpha.89 — 2026-12-16

- **Warnings sit behind one icon.** The strips across the top of every page (email not verified, admin IP protection off, cashier reminders) took up much of a phone's screen. They are now a small icon with a count in the top bar, on every staff page; pressing it lists each warning with what fixes it. The icon is red while a cashier has been open too long. A warning stays until the problem is solved, so the email one can no longer be dismissed.

## 0.1.0-alpha.88 — 2026-12-16

- **GenieACS uses a newer text-decoding library.** `iconv-lite` goes from 0.6.3 to 0.7.3; GenieACS itself is unchanged.

## 0.1.0-alpha.87 — 2026-12-16

- **Customers' routers can be managed from VigaBSS, through GenieACS.** VigaBSS now runs GenieACS, the widely used open-source TR-069 server, beside itself. New installs include it, and an update adds it to existing servers with a password it generates.
  - **Connecting a router.** CPE Management has a new Connection tab with the address, user name and password to type into the router's TR-069 page. Each company has its own login, and a router that checks in with it appears in that company's device list by itself. Showing the password is recorded in the audit log.
  - **On the router's page.** Whether it is online, its model and version, and its Wi-Fi networks, with buttons to change the Wi-Fi name or password, reboot it, or install a firmware version from the list. A router that can be reached gets the change at once, any other at its next check-in, within five minutes. Each change shows as waiting, done, or failed with the reason.
  - **What already used router tasks works through it too:** Wi-Fi password changes from the portal and WhatsApp (now for every band, wherever the router keeps its password), firmware campaigns and profiles. Only profiles a company made itself are applied to a new router by themselves; the example profiles that ship with VigaBSS no longer are.
  - The TR-069 server built into VigaBSS stays in the code but is switched off where GenieACS runs.
  - GenieACS and its database use up to 768 MB on a 4 GB server; the other services are sized to make room. A server with less than 3 GB runs without them.
  - Migration 072 adds the router login and the links to GenieACS.

- **A firmware campaign can be limited to chosen routers.** Naming the routers was always refused.

- **`nodemailer` updated to 10.6.7**, which fixes two flaws that could deliver an email to the wrong address when the recipient was written in a misleading way (GHSA-2rr7-3r8j-j22f, GHSA-7j7x-qp4q-rwj3).

## 0.1.0-alpha.86 — 2026-12-16

- **`semver` updated to 7.8.6**, which fixes a denial-of-service flaw in how it reads version ranges (CVE-2026-137201). Older copies brought in by other libraries now use the same version.

- **Short and over, added up per cashier.** Each close is still reviewed on its own, but nothing showed the running picture: a cashier short one day and over the next left two separate records. A person's cashier page now shows what their counts came out short by, over by, the net, and how many counts differed, for this month and since their first cashier. Supervisors see the same figures added up for every cashier at the bottom of the Cashier page. Short and over are kept apart so that two large differences in opposite directions cannot cancel out of sight. The figures include opening counts that differed from the last close, and a difference that was reviewed and approved still counts.

## 0.1.0-alpha.85 — 2026-12-15

- **The result of closing a cashier stays on screen.** After a close from the "My cashier" card, the result (matched, or short or over by how much) disappeared the moment the cashier was closed, and the card did not say what was left in the drawer until the page was reloaded. The result now stays until "Done" is pressed. The same applied to closing from a person's cashier page when the closed cashier left the list. The list of cash that left a cashier is now titled "Cash that left this cashier", since it holds hand-overs as well as supervisors' pickups.

## 0.1.0-alpha.84 — 2026-12-15

- **Pages that showed only a day for a moment now show its time.** Like Audit Logs, these now show the time to the second in the reader's time zone, with the zone named: API Tokens (last used, expires), Payment Transactions, Payment Problems, the public invoice (paid), RADIUS Sessions, Outages (started, resolved), reseller logins, PAC Providers (last stamp), Scheduled Tasks and DR Drill Status (last run), Backup Settings, Standby Servers, Device Config Backups, Discovery Scans, Wireless Management and Metrics, Speed Tests and fiber tests, Inventory Movements, Assets (assigned, returned, created), Asset Returns, a reseller's leads and win-back contacts. Warranty expiry, filing dates and fiber install dates stay as dates.

- **Opening and closing a cashier is one clear step.** The Cashier page now starts with a "My cashier" card: whether it is open, the cash that should be in the drawer, and one large button to open it or close it. While it is closed the card says what the last close left in the drawer. While it is open it lists the cash that left the drawer and, for a person with receivers, offers "Hand over cash". Closing is guided: count, type the total, and read the result. The result says whether the count matched or by how much it is short or over, that the money stays in the drawer, and that it is counted again at the next opening.

- **Audit Logs show the time of each entry, not only its day.** The list showed day, month and year. It now shows the time to the second in the reader's own time zone, and the column heading names that zone. Entries are still stored in UTC. The "from" and "to" filters now mean the reader's own days, and the "to" day is included whole; before, they were UTC days and the "to" day itself was left out.

- **A cashier's cash goes to named receivers, and is followed to the bank.** Any supervisor could take a pickup from any cashier, only a supervisor could start one, and nothing recorded what happened to the cash afterwards.
  - **Receivers.** A supervisor names, on a person's cashier page, who receives that person's cash. Once anyone is named, only those people and the company's admin can take a pickup from that cashier. A cashier with nobody named works as before.
  - **Hand-overs started by the cashier.** A person with receivers can hand cash over from their open cashier: they type the amount and pick the receiver, and it leaves the drawer once the receiver confirms. A receiver who disagrees with the amount rejects it and the cashier starts again; nobody edits the amount. Pickups a supervisor records still work, confirmed by the cashier's owner.
  - **Bank deposits.** Confirmed cash stays with the person who received it until they record a bank deposit (amount, date, and the account or slip number), never for more than they hold. The Cashier page shows each receiver what they hold and their latest deposits, and shows supervisors the cash not yet deposited, by person.
  - A reminder bar tells a receiver when a hand-over is waiting for them. Migration 071 adds the receivers, the deposits and who started each pickup.

## 0.1.0-alpha.83 — 2026-12-15

- **Schedules and tax rates are entered in plain terms.** Forms that asked for a cron expression (Scheduled Tasks, Config Backup Schedules, scheduled reports) now ask "How often": every hour, day, week or month, with a time. Lists show the schedule in words, such as "Every day at 02:00". An unusual schedule stays editable under "Custom". Tax Rates, Tax Rules and the quote form take the rate as a percentage (16) in place of a decimal (0.16). What is stored is unchanged.

- **The Suspension console can suspend or reconnect one client by hand.** The console could only preview and run the automatic rules. A new card finds a client, lists their contracts in service or suspended, and cuts or restores one after a second confirming click. It uses the same action as the contract page, so the history below records it under the staff member's name, and a refusal (for example a client exempt from suspension) is shown as the server gives it. The card needs the right to change contracts.

- **Tax Reports shows the period on screen, not only as a file.** The page was an export form. "Show on screen" now lists the invoices, payments or credit notes of the chosen period with their totals (subtotal, tax and total, each currency kept apart). Export to CSV or JSON is unchanged. The page is titled "Tax Reports".

- **Reports no longer opens on an empty page.** Reports opens on the dashboard, which showed only "No widgets configured" until someone set widgets up. With no widgets it now shows the revenue report, with a line saying why and an "Add widgets" link to the Widgets tab.

- **Concession Titles and Regulatory Filings can be added and edited.** Both pages were lists with no way to put anything in them. Each now has an "Add" button and an "Edit" button per row, shown to staff who hold the create or update right. A filing picks its concession title by number from a list. Column headings, types and statuses are translated.

- **The portal says why the privacy notice is not in the reader's language.** The built-in privacy notice is one legal text, in Spanish for a Mexican organization and in English otherwise. A client reading the portal in another language now sees a line above it saying the notice is the official legal text and which language it is written in. An organization's own notice gets no such line, since its language is not known.

- **The client portal writes amounts as money.** Payments, invoices, invoice details, data packs and the balance on the home page show "$3,237.00" in place of "3237.00 MXN" or "MXN 3237.00"; an amount in another currency keeps its code.

## 0.1.0-alpha.82 — 2026-12-15

- **An approved visit request becomes a work order in one step.** On Portal Requests, an approved visit request has a "Create work order" button. It opens the Work Orders form with the client, the contract, the client's preferred day and their note already filled in. Once saved, the request shows "Work order #N" as a link and offers no second one. The button needs the right to update portal requests and to create work orders; someone who may not open work orders sees the number as plain text. Portal Requests and Service Orders stay separate pages. Migration 070 adds `portal_service_requests.work_order_id`; `POST /work-orders` accepts `portal_service_request_id`.
- **A win-back campaign and the messages it sent name each other.** A win-back campaign that has been sent shows how many messages were sent and delivered, with a "See delivery" link to its campaign on the Campaigns page. A campaign that a win-back campaign sent says "From win-back" with a link back. Someone who may not open the other page sees plain text. The two pages stay separate. `GET /winback-campaigns` returns `delivery_campaign_id`, `delivery_sent` and `delivery_delivered`; `GET /communication-campaigns` returns `winback_campaign_name`.

- **Follow-ups pick their ticket from a list and show it.** The follow-up form lists the chosen client's open tickets in place of a typed ticket number, and can untie a follow-up from its ticket. The list has a Ticket column, linked to the ticket, and an Assigned to column with the person's name. Someone who may not read tickets sees the ticket number only and gets no ticket field. `GET /follow-up-reminders` returns `ticket_subject`.

- **Disputes, refund requests and chargebacks lead to each other.** A dispute settled in the client's favour has "Create refund request" and "Create adjustment" buttons that open the form with the client, invoice and payment already filled in. A chargeback's update form ties it to one of the client's refund requests, and its row links to that request and to a dispute about the same payment. A refund request links to the dispute and chargeback it settles. Someone who may not open the other page sees plain text. The four pages stay separate. `GET /refund-requests` returns `source_dispute_id` and `source_chargeback_id`; `GET /chargebacks` returns `dispute_id`; a chargeback can only be tied to a refund request of its own organization.
- **An asset can say which inventory item it is.** The asset form has an optional "Inventory item" field: type part of a name or SKU and pick one. Picking fills the category, maker and model still left empty. It is a label only and changes no stock count. Each Inventory row links to the assets recorded as that item ("2 assets"), and an asset's details link back to its item; someone who may not open the other page sees plain text. `GET /assets` accepts `inventory_item_id` and returns `inventory_item_name`; `GET /inventory/items` returns `asset_count`.

- **Inventory has a search box.** The item list can be searched by name, SKU, maker or model. `GET /inventory/items` accepts `search`.

- **Search on Tickets, Leads, Service Orders and Work Orders.** Each list has a search box. Tickets search the subject, the client's name or the ticket number; Leads the name, email, phone or company; Service Orders the order number or the client's or prospect's name; Work Orders the title, the client's name or the order number. `GET /tickets`, `/service-orders` and `/work-orders` accept `search` (`/leads` already did).
- **Chargebacks show the client.** The list has a Client column (the client of the linked payment) with a link, and the payment number links to the payment. The new-chargeback form picks the client by name and then one of that client's payments, instead of asking for a payment number.
- **Payments: row buttons have names.** Each row showed up to ten icon-only buttons whose meaning appeared only on hover, which a tablet does not have. Every button now carries a short word; a row shows Invoices, Gateway and Receipt, and the other actions open under More. The payment page shows all of them with their names.

- **Dashboard: outages and alarms, and a way into network monitoring.** The dashboard gains an "Ongoing Outages" tile with the count of active alarms, for people who may see network monitoring; before, an outage could not be seen from the home page. The Devices Online tile now opens network monitoring (the device list for someone who may not open monitoring), and each device name in the dashboard's table opens that device when the viewer may open devices.

- **Billing Disputes and Refund Requests show staff by name.** The "opened by" and "requested by" columns showed the staff member as a bare number; they now show the name. The lists return `opened_by_name` and `requested_by_name`.

## 0.1.0-alpha.81 — 2026-12-14

- **Disaster-Recovery Drill page: plain guidance instead of the developer document.** The page showed the whole internal drill document, with steps such as shell commands and committing a log to the code repository. It now shows three short steps for when a drill fails. The reminder window no longer says a restore must be done by hand on a test server: the drill already restores the backup into a scratch database. `GET /dr-drill/runbook` is removed.
- **Audit Logs and Consent Management show names.** Audit Logs shows the user's name instead of "#4", and an entry about a client, contract or device links to that record. Consent Management and Identity Verification show the client's name, and the consent and data-request forms pick the client by name instead of asking for its number. A name is a link only when the signed-in user may open that page.

- **Names instead of numbers.** Payment Plans, Billing Disputes, Refund Requests, Cards on File, Speed Tests, Session Accounting and the cash payments of a cash session showed the client as a bare number; they now show the client's name. The contract page shows the plan's name instead of "Plan #1", and the NOC daily history shows device names. Each client, contract and device is a link to its own page for a user who may open that page, and plain text for one who may not.
- Site and NAS pages: the **Overview** tab was an empty tab that said "Select a tab". It is now a summary. A site shows its devices and how many are offline, its NAS, open work orders, and ongoing outages with the date of the last one. A NAS shows whether it is reachable and when that was last checked, its active sessions, and its tunnel with the time of last contact. Each figure opens the tab behind it.
- The general request limit is now **2,000 requests per signed-in user every 15 minutes** (it was 1,000). Someone moving quickly through many pages could reach the old limit and see pages fail to load. An install that sets `RATE_LIMIT_API` keeps its own value.
- Sidebar **View all**: a user whose group gives them pages in Billing, Network or Administration without the matching role tier (a support-role user, for example) saw "View all" and got "permission denied" on clicking it. The section pages now open for any signed-in user; each still lists only the pages that user may open.
- Dashboard: **Devices online** showed how many devices have SNMP turned on, so a network with every device up could read "0 / 9". It now counts the devices whose status is online, as the device table and the NOC dashboard do, and leaves archived devices out.
- Quote page: a quote that already became an invoice no longer offers Edit, Reject, Approve or Add Item; the server refused those and the page only showed an error.
- Device, site, NAS, quote and purchase order pages said "not found" whenever loading failed, including when the server was busy or answered "too many requests". They now say that the record is missing only when it is, and otherwise ask to reload.
- Payment Plans, Billing Disputes and Refund Requests: the new-record forms asked for a numeric client ID. They now use the same search-by-name client picker as the other forms.
## 0.1.0-alpha.80 — 2026-12-14

- Standby servers page: the **Open its page** link added in 0.1.0-alpha.79 never showed, because the list did not read the standby's address. It shows now.
- Standby: it stopped following the main server after an update of the standby recreated its database container, and after any restart it followed without the limit to the application database. MySQL on a standby no longer starts following by itself; the standby's agent starts it on every run, with the limit in place, and clears the received-changes files when MySQL cannot read them (they are fetched again). An existing standby repairs itself within a minute of updating.
## 0.1.0-alpha.79 — 2026-12-14

- Standby's own page: a visitor who is not signed in now sees only a dot saying whether the copy is up to date. The main server's address, the version, replication errors, backup, files and key details, and the switch-over, appear after the install operator signs in on the page. The sign-in lasts fifteen minutes and making the standby the main server no longer asks for the password again. The standby's health address no longer gives its version.
- Record collector: **Connect a router** sets a router up for you when the system manages it through its API. It creates the tunnel to the collector and the export of NAT events on the router, reads the router's public key and adds it to the collector's list with the next free address. Routers without API access still use the downloaded commands.
- Standby servers page: each standby has an "Open its page" link to the standby's own status page, and the page says that making a standby the main server is done there. The standby reports its own address to the main server (migration 069); a standby shows the link once it runs this version.
- A new standby follows the main server. Its database started with the same server id as the main one, which MySQL refuses, so the standby stayed "Connected, not following". It now gets an id of its own; running the installer again on such a standby repairs it.
- Standby installer: it no longer asks for an organization name and country, which a standby does not have. With the answers passed up front and no terminal, that question stopped the install.
- Field mode: before a new installation's job is started, only the arrival document offers "Open and sign". The other documents say to start the job first, instead of opening and then being refused.
## 0.1.0-alpha.78 — 2026-12-14

- Service orders: the office can set the installation charge to invoice at activation, when creating a new-installation order or later with the "Installation charge" button on its row. Whoever activates the service, including the technician from the phone, invoices exactly that amount without being able to create other invoices. Changing the amount, skipping it or setting it needs the permission to create invoices (migration 068).
- Field mode: the serial of the equipment to install can be read from its label with the phone camera.
- Field mode: a new installation can be finished from the phone. The job shows its steps in order with what is done and what is left: start, the client signs the documents on the screen, turn on test internet and record the speed test, complete the job, and activate the service. "Complete job" stays off until the speed test is recorded and the documents are signed, so the technician no longer gets a refusal at the end.
- Field mode: a job shows the equipment installed on its service and installs one more from stock by the serial on its label, as rented or sold. Every job records the materials used. A pickup job lists the rented equipment to collect and marks each piece as back in stock or faulty.
- New permission `installations.activate` (migration 067), given to administrators, managers and technicians: the technician assigned to an installation can activate its service once every step is done. It does not allow editing contracts. An installation charge can only be invoiced at activation by someone who may create invoices.
- Field mode: the header shows who is signed in (the name, else the email); it no longer says "Field mode" twice.

## 0.1.0-alpha.77 — 2026-12-14

- Field mode: a phone view of the console for technicians at `/campo`, with the same login. "My jobs" lists the open work orders assigned to you, grouped by in progress, late, today, upcoming and no date. A job shows who and where, a button to call the client and one to open the map, and Start and Complete buttons. Completing takes the notes and, for an installation, the acceptance reading. A banner shows while the phone has no connection, and a change that does not reach the server is reported as not saved. It is in the Field Ops menu as "Field mode".
- Field mode: scan equipment with the phone camera, or type the code on its label, to see what it is and who holds it, then assign it to a client or take it back into stock. Opened from a job, it offers that job's client in one tap. A job also lists the equipment its client holds and its photos, and "Add a photo" opens the camera.
- Field mode: find a client by name, phone, email or number and open their screen, with call and map buttons, their service contracts, the equipment they hold and their open jobs. A job links to its client.
- Field mode can be added to the phone's home screen, where it opens straight on "My jobs"; Chrome on Android shows an "Add to home screen" button. On a phone, a technician who signs in lands in field mode, and "Full site" goes back to the console.
- Assets: a scanned asset reports who holds it.
- Work orders: the list can be filtered by assignee (`assigned_to`, a user id or `me`) and to open orders (`open=true`), and returns the client's phone, address and map position. Starting or completing an order records when, if the request does not say.
- Billing adjustments: the form no longer asks for typed ids. You pick the client by search, say what the adjustment is about (an invoice, a payment, a credit note or the account balance) and choose the record from that client's own list. You choose whether it is a credit or a charge and enter a plain amount. The list shows the client's name, the record's number and who approved it.
- Billing adjustments: the server refuses a client outside the organization and a record that is not that client's. An adjustment on the account balance needs no record id.
- Billing adjustments now change what the client owes. A credit issues a credit note: against the invoice it is about, which then owes less, or on the account, where the next invoice uses it. A charge issues a new invoice; an existing invoice is never edited. The form shows what the client owes now and after, and how much can still be credited on the invoice. To undo an adjustment, cancel the credit note or invoice it issued. Migration 066.
- Billing adjustments: when the credited invoice is stamped, the credit's CFDI de egreso is stamped with it, related to that invoice. If stamping fails the credit still applies and the page says so; stamp it again from the credit note. The list shows the document each adjustment issued and whether its CFDI is stamped.
- Billing adjustments: a new type, credit for time without service. Enter the days without service and the form suggests the amount: those days' share of the invoice plus a percentage (20% unless changed).
- Billing adjustments: four settings under Settings → Org Config: stamp the egreso automatically (on), stamp one for write-offs too (off), the forma de pago on the egreso (automatic: the invoice's own, else 15), and the extra percentage for time without service (20).
- Billing adjustments are about an invoice or the account balance only; a payment is corrected with a refund and a credit note by cancelling it. A credit also needs the permission to create credit notes, and a charge the permission to create invoices.

## 0.1.0-alpha.76 — 2026-12-14

- The page declares the language it is shown in (`<html lang>`), so screen readers read Spanish and Portuguese with the right voice. It always said English.
- Assets: the Details view and the tables label the asset tag, serial number and warranty date the same way the forms do.
- SNII reporting: the install operator account can open it in every organization. It was refused outright, which locked the owner out on an install with a single organization. API keys are still refused, and the SNII permissions still apply.

## 0.1.0-alpha.75 — 2026-12-14

- **An asset sent for return or disposed of no longer keeps its holder.** Shipping a return, or disposing of an asset, while it was assigned left the assignment open: the asset showed In stock or Disposed and still named the client in Held by and on the client's page. Both steps now end the assignment.
- **The database cache is sized in the step MySQL uses.** The sizing wrote a buffer pool such as 416 MB, and MySQL rounds any value between its 128 MB steps up, to 512 MB here, taking memory the sizing had left for the rest of the database. The value is now rounded down to a multiple of 128 MB.

## 0.1.0-alpha.74 — 2026-12-14

- **Who has each asset, and a client's equipment on their page.** The asset list has a Held by column naming the client or device that has each asset now, with a link to the client. The client page (Service → Devices) lists the equipment on loan to that client with the date it was assigned, and Unassign takes a piece back into stock from there, which is what is needed when a customer cancels.

- **Assets & Returns can be used from the screen.** The page only listed assets and returns; there was no way to add or change anything. The Assets tab now has Add asset, and each asset has Details (the record, who has held it and when, its returns, with Edit, Delete and Open a return), Assign to a client or a network device (found by typing part of its name, IP address, MAC, serial or model, across every device and not only the first hundred), Unassign, Swap (move to another holder in one step) and Dispose with a reason. The Returns tab follows a return to the vendor with Mark shipped, Mark received and Close (resolved, which puts the asset back in stock, or denied). Each button shows only when the asset's or return's status allows it and the signed-in person holds the permission. The asset list can be searched by name, tag, serial, barcode or model and filtered by category and status. Scan to find opens the asset a code belongs to: type it, scan it with a handheld scanner, or use the camera where the browser can read codes; it matches the barcode, the asset tag, the serial number or a printed label. Print label, in Details, prints a QR label with the asset's name, tag and serial. Statuses, categories and reasons are shown in words, in English, Spanish and Portuguese.

- **The services are sized to the server.** Every service had a fixed memory and CPU allowance, right for a 4 GB server: a larger one left most of its memory unused and a smaller one was promised more than it had. The installer and every update now read the server's memory and CPU count and set the allowances from them: the memory and CPU limits of the main database, the replica, the app and Redis, the two database buffer pools, the Redis cache size and the app's database connection pool. Resize the server, update, and the allowances follow; a standby server, which runs no replica, gives the replica's share to its database. The first update after this one restarts the services once to apply their new allowances. `VIGABSS_SIZING=manual` in `.env.prod` keeps the values as they are, and a key set by hand is left alone. See "Sizing to the server" in `docs/deployment.md`.

## 0.1.0-alpha.73 — 2026-12-13

- **The database no longer creeps up to its memory limit.** MySQL's memory use kept growing for days after start, about 10 to 30 MB a day, until the container reached its 1 GB limit and the database was killed and restarted, failing whatever was in flight. The memory library under MySQL was spreading its allocations over as many as 32 separate areas that are never given back; it is now held to two. In-memory temporary tables are also limited to 64 MB in total, where the default let a single large query use the whole container.

## 0.1.0-alpha.72 — 2026-12-13

- **Dependency updates.** The Node image moves to 24.24.0, the bundled nginx to 1.30.9 and certbot to 5.11.0. Patch releases of express-rate-limit, helmet, mysql2, nodemailer, ws, TanStack Query and the two fonts. Playwright and its test image move to 1.66.0.

## 0.1.0-alpha.71 — 2026-12-13

- **Topology Map: the customers layer opens again.** In 0.1.0-alpha.70 switching on Customers and fiber with a site on the map replaced the page with an error, because site coordinates arrive as text and the new check of what is in view could not read them.

## 0.1.0-alpha.70 — 2026-12-13

- **Topology Map: the map widens for places that arrive late.** A layer loads its customers, sites and fiber in separate requests, and the map fitted whichever answered first, so a far-away site could be left outside the view until the layer was switched off and on. The map now widens whenever a place of a switched-on layer falls outside it, including a site or device added while the page is open. A place moved or added inside the view still leaves the zoom alone.

## 0.1.0-alpha.69 — 2026-12-13

- **Topology Map: the map shows where the equipment is.** Switching on the links layer or the customers layer sent the map back to a country-wide view, so a network in one town was a single dot. The map now fits everything the switched-on layers show, widens when a layer is added, and leaves the zoom alone while places are being edited. The equipment tree's text no longer speaks of one map per main NAS.

- **Churn risk by client: the total for a risk band counts the clients in it now.** Filtering the list by band showed the right clients under a total that also counted every client who had been in that band on an earlier computation.

## 0.1.0-alpha.68 — 2026-12-12

- **Six more pairs of pages that covered the same thing are one page each.** Every old address still works and opens the matching tab, and a tab taken in from another page is shown only to someone who could open that page.
  - *Inventory* has two tabs, Items and Movements. The read-only history of stock movements was a tab of Assets & Returns, away from the items it is about; Assets & Returns keeps Assets and RMA.
  - *PPPoE Diagnostics* already listed MAC moves in a tab; the separate MAC Move Events page is gone.
  - *Payments* has a Gateway transactions tab in place of the Payment Transactions page.
  - *NOC Dashboard* has two tabs, Now and Daily history. The history was the Network Health page. Support staff, who could open Network Health, open the NOC Dashboard for it.
  - *Alert Rules* is a page of its own under Network setup, Alerts, next to alert channels, escalation chains and suppression rules. It was a tab of Settings.
  - *Topology Map* has one Map tab in place of three map tabs. The equipment tree, the links with their utilization, and the customers with the fiber routes are layers of the same map, switched on and off above it; each layer's controls, legend and lists sit under the map. The open tab of the page is kept in the address.

- **A coverage zone can be created again.** Drawing a polygon and then choosing New Zone threw the polygon away, and the form refused to save without one, so no zone could be made from the page. The drawn polygon is now the new zone's boundary.

- **No more bursts of "502 Bad Gateway" while browsing.** The app closed an idle connection after 5 seconds while the proxy in front of it kept the same connection for 60, so a click after a short pause could be sent into a closed connection; after two of those the proxy refused every request for about ten seconds. The app now keeps idle connections longer than the proxy does.

- **Regulatory Compliance and Reports keep the open tab in the address.** Arriving from the old data export address and then choosing another tab left the address on the export tab, so a refresh went back to it. On both pages a refresh or a shared link now opens the tab that was open.

- **The Data Residency tab no longer asks for a missing page.** With nothing configured yet the server answered "not found"; it now answers that there is no configuration.

- **Reports opens on a tab the user may see.** Someone allowed to view reports but not dashboard widgets landed on the Dashboard tab with "Failed to load widgets". The Dashboard and Widgets tabs are now shown only with the widget permission, and Reports opens on Revenue without it.

- **One churn score.** Two screens ranked clients by churn risk with two different scores. *Churn Analytics* now shows the monthly churn report and, under it, the stored score: one per active client, from overdue invoices, suspensions in the last 30 days, open tickets, short tenure and late payments in the last 90 days, recomputed on a schedule, with a risk band from low to critical. The list can be filtered by band, shows what each score was made from, and links to the client. The score that was calculated when the page opened, from suspended contracts and overdue invoices only, is removed along with `GET /lifecycle/at-risk`. The Analytics tab of Automation & Scripting keeps anomalies only. The billing, support and read-only roles, which open Churn Analytics, can now read the scores (migration 065); recomputing them by hand still needs its own permission.

## 0.1.0-alpha.67 — 2026-12-11

- **The general request limit is counted per signed-in user.** It was counted per address, so everyone in an office, and every portal subscriber behind the same carrier-grade NAT, shared one allowance of 1,000 requests per 15 minutes, and one busy screen could lock the others out. Each signed-in staff user and each portal subscriber now has that allowance to themselves. Requests without a valid session, including forged or expired tokens, are still counted per address.

- **The request limit shared by a whole organization is removed.** On top of the general limit, all users and API tokens of one organization shared 2,000 requests per 15 minutes, so a busy office could reach it together. That shared budget and its setting `RATE_LIMIT_TENANT_API` are gone. Each user and each API token keeps a limit of its own inside the organization (`RATE_LIMIT_TENANT_PRINCIPAL_API`, 1,000 per 15 minutes by default), which no longer depends on the removed setting.

- **Coverage Zones draws on a real map.** The drawing area was a blank grid of latitude and longitude lines, with no streets and no zoom, so a zone could not be placed against anything. It is now the same map as the rest of the product, with the tile provider chosen in settings: pan, zoom, and click the corners of a zone or a service area where they belong. The view moves to the selected area and its zones, a finished polygon stays visible until it is saved, and each zone carries its name.
- **Service areas are created and edited on the Coverage Zones page.** An area could only be made through the API, yet the page needs one before any zone can be drawn. Draw a polygon on the map, choose New area, and give it a name, status and colour; Edit area changes the selected one and replaces its boundary only if a new polygon was drawn. The selected area's outline is drawn behind its zones, and the view frames it. The buttons need the service area create and update permissions. Reading a service area now returns its boundary as GeoJSON, the same shape a create or an update takes.

- **Network pages that covered the same thing are one page each.** Every old address still works and opens the matching tab.
  - *OLT Management* gained the four PON port views (Utilization, ONUs, Power Budget, ONU Migrations) as tabs; the PON Ports page is gone.
  - *Wireless* gained the three radio metrics views (Signal Distribution, Link Planning, Spectrum Scans) as tabs; the Wireless Metrics page is gone.
  - *CPE Management* is the one page for client routers: CPE Devices, Firmware, Campaigns, Profiles, Diagnostics and Lifecycle. CPE Profiles, CPE Diagnostics and CPE Inventory were pages of their own, the last one under Inventory.
  - *IP addresses* has two tabs, Overview and Manage pools; the IP Pools page is gone.
  - A tab taken in from another page is shown only to someone who could open that page. The open tab is part of the address, so a refresh or a shared link opens the same tab.

- **Devices is the device list alone.** The page was titled "Device / Network Map" and also carried a table of network links. It is now titled Devices: every device under the site it is at, with add, edit, archive and restore. The table of links is on the Topology Map, under the network map, where links are drawn and removed.

- **The analytics dashboard is the first tab of Reports.** It was a page of its own, while the Widgets tab that decides what it shows was inside Reports. Reports now opens on a Dashboard tab; the old address opens Reports.

- **CRT statistical reports are on one page.** Reports had a "CRT Statistical" tab that could create and open a report, and Compliance had a CRT Reports page that could only list them. The Compliance page now does everything the tab did, and the tab is gone from Reports.

- **One Payment Gateways page.** The page under Billing setup was a read-only copy of a list that could only be edited in a Settings tab. The page is now where gateways are added, edited, tested and removed, and the Settings tab is gone. Someone who may only view gateways sees the list without the buttons. The default gateway is marked with a star.

- **Inventory Management became "Assets & Returns".** Its Stock, Vendors and Purchase Orders tabs repeated the Inventory, Vendors and Purchase Orders pages without being able to edit anything, so they are removed; Assets, RMA and Movements stay. The Inventory page gained what only the removed Stock tab showed: each item's stock on hand, and a notice naming the items at or under their reorder level.

- **Seven small pages folded into the pages they belong to.** Each old address still works and opens the new place. *Service Areas* was a read-only list of what Coverage Zones already offers: it is gone, and Coverage Zones now shows the chosen area's status and description. *Queue Status* is a panel at the foot of Scheduled Tasks, *Poller Performance* at the foot of Poller Nodes, and *Backup Schedules* at the foot of Device Config Backups; each panel appears only for someone who could open the old page. The *client data export* (DSAR) is inside the DSAR Requests tab of Regulatory Compliance, next to the requests it answers. In the client portal, the *password form* is a Password tab of Account instead of a Security page of its own.

- **Three pages that failed to open.** Refreshing or bookmarking the API Tokens page answered "Route not found", because the server took its address for an API call; it now opens like any other page. The Analytics tab of Automation & Scripting showed "Something went wrong" as soon as there was a churn score or an anomaly to list. And a collector who typed the address of the clients or prospects page of the point of sale got a page that could not load; it now goes back to the collector's home.

- **A security fix in a library used for spreadsheet files.** The library that opens the zip inside an Excel file is updated to a version that cannot be tricked into writing files outside its folder (CVE-2026-59972).

- **A client's ledger and account balance agree again.** An invoice created directly as issued, or made from a quote, was not written to the client's ledger, so the ledger showed the client owing less than the account balance by that invoice. Both now write the charge, and so does a draft when it is issued. Migration 064 adds the missing charge for invoices already made, dated as the invoice.

## 0.1.0-alpha.66 — 2026-12-07

- **Discounts directly on an invoice or a quote, with a reason and who gave them.** A new "Give a discount" button under the lines of an invoice and of a quote: an amount before tax or a percent of the subtotal, and a reason that is always asked for. The discount is added as its own line with a negative price; the line shows who gave it, and the audit log records the amount, the reason and the user. Totals, tax and the client's balance follow. On an invoice a discount is refused once a CFDI exists, on a void or cancelled invoice, and when it would leave the invoice below what is already paid; it can be removed again under the same rules. A discount on a quote carries over to the invoice the quote becomes. When an invoice with a discount is stamped, the CFDI carries the other lines at their net prices, since a tax receipt cannot have a negative line. Migration 063.

- **Referrals through a personal link, off until you turn them on.** Two new settings in Settings, Org Config: turn referrals on, and the credit a client gets for each referred client who pays. While on, each client sees a "Recommend us" card in the client portal with a personal link to copy. The link opens a short public form (name and a phone or email); sending it makes a prospect marked "referral" with the client who referred them, and that mark follows the prospect onto the client it becomes. The first time an invoice of the new client is paid, the referrer gets the credit as an issued credit note on their account, once per new client. While off, the card is not shown and the links answer as not valid. Migration 062.

- **Win-back campaigns can be sent, to the clients you choose.** A campaign now has a message (a message template: email, SMS or WhatsApp) and, optionally, an install promotion as its offer. "Clients and send" opens its list: it starts as the campaign's group with everyone ticked; untick anyone and add any client by search. Send asks first, then queues the message through the same queue as other campaigns, so it only reaches clients who agreed to offers on that channel and are not on the do-not-disturb list. Sending again reaches only the clients not yet contacted. The list shows who was contacted and who came back (a new active contract after the contact). Migration 061.

- **Product promotions reach quotes and invoices.** A product with a promotion in force is offered at its promotion price in the product pickers of quotes and invoices, with the promotion named on the line ("Router · Verano (−10%)"). The price stays editable. With two promotions on one product, the lower price is offered.

- **Invoice settings links to the fiscal settings.** For a Mexican organization, the Invoice settings page has a link that opens the organization's Fiscal (SAT) tab, where the CFDI series and the fiscal data are set. The Fiscal (SAT) tab links back to Invoice settings, where the remisión numbering is set.

- **A simpler credit note form.** You choose the invoice from the client's own list instead of typing its number, and type one amount, tax included; the subtotal and the tax are worked out and shown, so they can no longer disagree. "Full invoice amount" fills the whole invoice. With no invoice the credit stays on the client's account and the tax percent is offered from the client's latest invoice. Two buttons replace the status list: "Create and apply" and "Save as draft". The note number is always generated. The reasons are translated.

- **The client ledger reads with plus and minus.** Each line shows what it is (invoice, payment, credit note, adjustment) and one signed amount: green with a plus when money was paid or credited to the client, red with a minus when the client was charged. The balance follows the same rule: negative and red while the client owes. The words "debit" and "credit" are gone, and every line used to show a green plus whatever it was.

- **Labels for clients.** You make up your own labels, each with a name and a colour, and put any number on a client from the client's page ("+ Label" under the name). The Clients list shows each client's labels and can be filtered by one. A label can be renamed, recoloured or deleted; deleting it takes it off every client.

- **A contract shows its next invoice.** The contract page says the day the next invoice is made, the period it covers and the total, line by line: the plan (at its trial or promotion price when one applies), the add-ons, and the tax. When the client paid ahead it also says how far the contract is already invoiced. Nothing is created by looking.
- **The "Billed ahead" tag is gone from the Invoices list.** An invoice made early because the client paid ahead is an ordinary paid invoice; the contract page now says how far the contract is invoiced.

- **Promotions now do something.** The Promotions page saved a form nothing read. A promotion is now one of two kinds, and the form shows only what its kind uses:
  - **New install:** chosen on a new contract. It lowers the installation charge, the monthly price of the first invoices, or both. The contract keeps the terms it was given even if the promotion is changed or ended later, and its page shows the promotion and how much of it is used. A charge the promotion brings to zero raises no installation invoice. A trial invoice does not use up one of the promotion's months.
  - **Product:** tied to one inventory product, with a percent or amount off. It can be created and is listed; offering the lower price in quotes and invoices comes next.
  - Coupon codes, "applies to" and the referral type are gone from the form. Promotions saved before this change stay in the list and give nothing until they are edited.

- **A line can be removed from a quote.** Each line on a quote has a Remove button, and the quote's subtotal, tax and total drop with it. A quote that already became an invoice keeps its lines.

- **The Contracts page has a search.** It finds contracts by the client's name, phone or email, the plan's name, the PPPoE user, the IP address, or the contract or client number, and works together with the status filter.

- **Inventory prices say they are before tax.** The unit cost and sale price on a product, and the unit price on a stock movement, are now labelled "sin IVA" ("before tax" in English). The tax was always added on top when the product is invoiced; only the labels changed.

- **A client's page shows its quotes.** The Billing group has a new Quotes tab, next to Invoices, listing the client's quotes with a link to each and to the invoice a quote became. "New quote" starts one with the client already chosen.

- **The record collector has its own page and a menu entry.** It is under Network → Network setup, in the Addressing group, and comes up in the menu search. Only the install operator sees the entry. The "Record collector" button on the NAT / CGNAT tab now opens that page, and is shown only to the install operator.

## 0.1.0-alpha.65 — 2026-12-07

- **Branches and notices for the website.** An organization's page has a new Website tab with the website feed and two lists: its branches (address, phone, opening hours, map link) and its notices (title, text, first and last day shown). The feed carries the branches marked for the website and the notices in force that day. Removing a row asks first (migration 058).

- **Website feed.** An organization's page has a "Website feed" card. Turned on, it gives an address the organization's own website can load its plans, contact details and legal links from, so they are not typed twice. Only active plans marked "Show on the website" (a new tick on the plan form) are listed, with their tariff registration numbers. The feed holds nothing about clients, and VigaBSS still publishes no website. Replacing the address or turning the feed off asks first (migration 057).

- **Data an operator's public page has to show.** In a Mexican organization a plan has a "Tariff registration number", which a contract template can print with `{{plan.tariff_registration_number}}`. The organization's Mexican profile has two new links, to its Código de Prácticas Comerciales and its Código de Ética; the client portal's footer shows each one that is set (migration 056).

- **The Mexican regulator is called CRT.** Menus, the statistical reports screens, the privacy notice text, the installer's country question and the permission descriptions said IFT; they now say CRT (migration 055). A concession title can still be recorded as issued by the IFT, and the default link to the Carta de Derechos Mínimos is unchanged.

- **Update now in the pop-up shows progress.** When the server had been updated before, the pop-up took that older update's result as its own: it reloaded the page at once and offered the update again while the update ran. It now waits until it has seen this update under way before acting on a result, and it shows an update that is already running, with no buttons.

## 0.1.0-alpha.64 — 2026-12-07

- **Install a record collector with one code.** The Record collector window has "Create setup code". VigaBSS gives the new collector a place on its WireGuard hub, a key pair and an API key, points the connection at it, and shows a code once. On the collector's server the VigaFLOW installer asks for that code and does the rest. A new code disconnects a collector set up before. The WireGuard hub must be on.
- **IP attribution asks the record collector.** A case lookup with a port and protocol that finds no CGNAT binding in VigaBSS now asks VigaFLOW which private address the router gave that public address and port at that instant, then finds the access session that held the private address. It applies only to a public address inside one of the organization's NAT pools. The answer is refused when the collector knows records are missing from the hours it read, and the case evidence is pinned as its own type (migration 054).
- **Record collector (VigaFLOW).** NAT Management has a "Record collector" button, for the install operator. VigaFLOW is a separate server that receives and stores the NAT records routers send, for pools that put more clients on a public address than fixed port blocks allow. The window keeps the connection to it (the key is stored encrypted and never shown), shows whether it is receiving and how many records each router lost, sets which routers it accepts, and downloads the MikroTik RouterOS 7 commands that open a router's WireGuard tunnel to it and start the export. The IP attribution lookup does not ask the collector yet.
- **Fixed port blocks for shared IPv4 (CGNAT).** NAT Management has a "Port blocks" button on each pool. From the pool's private subnet, public range and ports per client, every private address gets one public address and one fixed port range, so a public address and port lead back to the private address with no connection log. The window shows the sizes, warns when there are too few public addresses, finds a block either way round, and downloads the MikroTik RouterOS 7 commands that put the plan on the router. It answers with addresses only; the IP attribution lookup does not use the plan yet.
- **Plans are shared or dedicated.** A plan has a new "Kind of service" setting; every existing plan is shared (migration 053). A Company or Government client on a shared plan is served from the business pool like any small business; on a dedicated plan it is served from the pool for its own type. A Wholesale client can only be put on a dedicated plan. A Company, Government or Wholesale contract on a dedicated dual-stack plan reserves its own IPv6 block (/48 or /44, as the pool says) when it is created; the block is recorded against the contract, shown on the contract page and sent by RADIUS as the client's fixed block. If no pool for the type exists or it is full, the contract is still created and the block is reserved by hand.
- **IP address overview.** Network → IP addresses opens on a new Overview page: every IPv4 and IPv6 pool grouped by site, the block and the size each client gets, who the pool serves, and a bar showing how full it is. Tiles give the totals in use and the number of pools 80% full or more. Filter by IP version or search by pool, block or site; open a pool to see the addresses handed out and the contract or device using each.
- **A contract's IP address is dynamic unless you choose Fixed.** Both contract forms have an IP address choice, set to Dynamic (from the pool). The address field appears only when Fixed is chosen, or when the connection type is Static or Dual, which always need one.
- **One button creates a site's IPv6 pools.** On IP Pools, "Pools for a site" asks for the site and its /44 block and creates the three pools of the addressing plan (Business, Home on wireless, Home on fibre), each handing out a /56. If any of the three would overlap an existing pool, none is created.
- **Wholesale clients are called Mayorista in Spanish** (was Mayoreo).
- **A new contract takes an IP pool set aside for its client's type and its site.** A pool can be reserved for Home, Business, Company, Government or Wholesale clients (Wholesale is new), or left mixed. A new PPPoE account now takes a pool for its client's type first, then a mixed one, and never a pool reserved for another type; among those, a pool at the contract's site comes first. Until now the pool's type was only a label. An IPv6 pool can hand out blocks as large as a /32, so a wholesale pool can give each partner a /44. See `docs/ipv6-addressing-plan.md` for a full worked plan.
- **Five client types, chosen on the lead.** A client is a Home, a Business,
  a Company, a Government office or a Wholesale buyer (Hogar, Negocio,
  Empresa, Gobierno and Mayorista in Spanish). The type is picked first on the
  lead form and copied to the client when the lead is converted; it is no
  longer guessed from the company name. The two older names, personal and
  company, become Home and Business (migration 051).
- **Shorter lead and client forms.** Both forms start with the client type
  and group the rest under Contact and Service address. Map position, tax
  details, sales follow-up and account settings are folded away until opened.
  A home has no business name field, and only homes and businesses have a
  CURP field. Sources, stages, statuses and risk ratings are translated.
- **Client page tabs in four groups.** The fourteen icon tabs are now
  Service, Billing, Support and Details, each listing its own tabs by name.

## 0.1.0-alpha.63 — 2026-12-05

- **Release channels: Stable, Beta and Alpha.** The install operator picks
  one on Settings → Version. Stable takes official releases only, Beta also
  takes betas and release candidates, and Alpha takes every release, which
  is what servers did until now and stays the default. The update pop-up and
  Update now follow the channel, a standby follows its main server's channel,
  and a server never goes back to an older release than the one it runs.

- **A new release is announced in a pop-up, not a bar across the page.** When
  the install operator signs in or opens the app fresh, a pop-up names the
  new release and the one the server runs, with **Update now** and **Later**.
  Update now starts the update, shows that it is running and reloads the page
  when the new version is in place. The Version tab also names the latest
  release.

## 0.1.0-alpha.62 — 2026-12-03

- **A standby follows its main server's channel.** When the main server
  follows unreleased builds, its standbys switch to them too and update to
  the same build; when it goes back to releases, so do they. On unreleased
  builds the two compare the commit as well as the version.

- **The database driver may fetch the server's key only on the same machine.**
  mysql2 3.26 refuses to fetch MySQL's public key over a connection without
  TLS unless told it may. Every connection now goes through one wrapper that
  allows it for the bundled database on the same host and for no other, so a
  database on another machine has to be reached over TLS.

- **Warnings about versions on a standby.** The Standby servers page marks a
  standby that runs another version than the main server, and the install
  operator gets a message when it stays so for more than an hour. That page
  and Settings → Version warn when the server follows unreleased builds.

- **A provider can be marked IP-restricted.** Payment gateways and PAC
  providers have a new tick box for providers that only accept calls from
  registered IP addresses. Once ticked, the form lists the addresses to
  register: this server's and each standby server's. The Standby servers page
  reminds the install operator which providers need a standby's address before
  a switch-over. Migration 050 adds the columns.

- **The customer portal can have a name of its own.** The install operator
  sets it in Settings (`portal_domain`, for example `portal.example.com`)
  after pointing that DNS name at the server. The server checks that the name
  leads to it, adds it to its certificate, and shows the result on the
  settings row. Under that name the front page is the customer sign-in, and
  links sent to customers use it. Migration 049 adds the setting.

- **The standby installer asks for the standby's own name.** It now says that
  a standby needs its own DNS name (such as `standby.example.com`) and not
  the main server's, and refuses the main server's name before the pairing
  code is used. The page that shows the pairing code says the same.

- **An old main server made a standby can have a name of its own.** The
  **Make this server a standby** form has an optional field for a DNS name
  that already points at that server. The server checks that the name reaches
  it and gets a certificate for it before anything is changed, then answers
  under it like a newly installed standby. Until now it kept the
  installation's name, whose certificate could no longer be renewed there and
  ran out.
- **A server that kept the installation's name renews its certificate when it
  is made the main server again.** Before, it treated the name as already its
  own and did nothing, so an out-of-date certificate stayed until the regular
  renewal ran.

- **The tunnel watch task runs on round minutes.** It is counted from
  midnight, so it runs at :00, :10, :20 and so on instead of every 10 minutes
  from the second the router was set up.

- **The router setup script no longer stops at its first command.** The
  WireGuard keys in the script were written without quotes, and RouterOS
  refuses a key that way ("expected end of command"), so nothing was set up.
  The keys are now quoted.

## 0.1.0-alpha.61 — 2026-12-03

- **A router finds the server again after its name moves.** Setting up a
  router's tunnel, by the script or through the RouterOS API, now adds a task
  (`vigabss-tunnel-watch`) that runs every 10 minutes: when the tunnel has been silent for 5 minutes it sets
  the server's name on the tunnel again, so the router looks the name up anew
  instead of calling the old address. Without it a router could stay offline
  after a switch-over until someone touched it. Not added when the server is
  given as an IP address.

## 0.1.0-alpha.60 — 2026-12-03

- **The Standby servers page shows whether each standby holds the WireGuard
  keys.** A new column says when the keys were copied, that the main server
  has none, or why the copy failed. A failed copy also raises a standby alert
  while the WireGuard server is on, because after a switch-over the routers
  could not open their tunnels.

- **New routers go through the tunnel by default.** In the add-router form
  the choice "Behind NAT" is now called **Through the tunnel**, since it works
  with or without a public IP address, and it is the default when the
  WireGuard server is on. Choosing **Direct** shows a warning: such a router
  sends RADIUS to the server's public IP address and has to be changed by
  hand if the installation moves to another server.

- **One script sets up a router behind NAT.** After adding a router behind
  NAT, its page opens on the Tunnel tab with the setup script. Pasted into the
  router's terminal, it opens the WireGuard tunnel to the server and now also
  sets up RADIUS through it (sign-in, accounting and disconnect messages), so
  nothing else has to be typed on the router. Winbox, services and the
  firewall are not touched.
- **Fixed: a router without an API account could not get the setup script.**
  Asking for it answered that no API user was configured. The script is now
  handed over straight away.
- **All routers can be moved into the tunnel at once.** The Standby servers
  page lists the routers that still send RADIUS outside their tunnel. It now
  has **Send them all through the tunnel**, which changes every router the
  server manages through its API and then says what happened to each: moved,
  needs a change by hand, has no tunnel yet, or did not answer.

- **The server tells you when a standby has a problem.** Every five minutes
  the main server checks its standby servers. When one has not reported for
  ten minutes, stops following the database, falls more than fifteen minutes
  behind, or fails its backup or its copy of the uploaded files, the install
  operator gets a notification and an email, and another when it is back to
  normal. The email goes to the infrastructure alert address when one is set.

- **A router's RADIUS can be moved into its WireGuard tunnel.** RouterOS takes
  only an IP address as its RADIUS server, so a router that sends RADIUS to
  the server's public address must be changed by hand when the installation
  moves to another server. The Tunnel tab of a router registered by its own
  address now has **Send RADIUS through the tunnel**: it changes the router
  (over the tunnel, when it has API access) and registers it by its tunnel
  address. The Standby servers page lists the routers still outside the
  tunnel.
- **Fixed: seeding a directly registered router with the tunnel address.**
  The Seed form offered the server's tunnel address for every router, but
  RADIUS from a router registered by its own address arrives from its tunnel
  address and was dropped as unknown. The form now offers it only to routers
  registered by their tunnel address, and the server refuses the combination
  with a pointer to the new button.

- **The old main server can be made a standby from its own page.** After a
  switch-over, add a standby on the new main server and paste its pairing code
  under Administration → Standby servers → Make this server a standby on the
  old one. The old server backs up its database, replaces it with a copy of
  the new main server's and follows it. It asks for the operator's password
  again and refuses a code it made itself.

- **A standby updates itself.** When the main server is updated, each standby
  sees the new version in the answer to its next report and installs the
  newest release on its own, usually within a minute. A failed update is tried
  again six hours later. Nothing has to be run on the standby.

- **A standby keeps the main server's WireGuard keys.** Routers and tunnel
  clients refuse a server that answers with a different key, so a standby
  made the main server used to leave every tunnel down until each device was
  set up again. The standby now copies the keys every ten minutes; after a
  switch-over the tunnels reconnect once the DNS name points at the new
  server. Only the WireGuard helper on each server can read the keys: they
  cross the link sealed. The standby's status page shows the copy.

- **A standby copies the uploaded files too.** Every ten minutes a standby
  brings its copy of the uploaded documents in line with the main server's.
  The Standby servers page shows how many files it holds and when the copy was
  last complete. Backups are not copied.
- **After a switch-over the server takes the installation's name by itself.**
  Once the DNS name points at the new main server, it gets a Let's Encrypt
  certificate for that name and starts answering as it, usually within five
  minutes. Nothing has to be run on the server.

- **A standby can be made the main server from its own page.** The standby's
  status page now has "Make this the main server": the install operator signs
  in there, and the standby stops copying, opens its database for changes and
  starts the application. Switch the old main server off first, then point the
  DNS name at the standby. See `docs/standby.md`.

## 0.1.0-alpha.59 — 2026-11-30

- **A standby keeps its own daily backups.** A standby server now takes a
  backup of its copy of the database once a day and keeps the newest 7 on its
  own disk, without loading the main server. The Standby servers page shows
  when the newest one was taken, or why the last attempt failed.

- **Standby servers: a second server can now hold a live copy of the
  database.** On the main server, Administration → Standby servers (install
  operator only) adds a standby and gives a one-time pairing code. On a new
  server, the installer run with `STANDBY=1` asks for that code, copies the
  database and follows it. The page shows whether each standby is following
  and how far behind it is, and revokes one; the standby serves its own status
  page. The standby follows through the installation's HTTPS address, so no
  database port is opened. Not built yet: making a standby the main server,
  copying uploaded files, and updating a standby from the web (it needs
  `sudo redeploy`). See `docs/standby.md`.
- **A redeploy restarts the databases only when their settings changed.** It
  used to restart both on every release, because the configuration files
  carry the version number in a comment.

## 0.1.0-alpha.58 — 2026-11-30

- **Fixed: the database replica never replicated.** Its first start failed
  because it was configured read-only before it had been set up, and it then
  ran as an empty server. A new replica now copies the databases from the
  primary, follows it, and becomes read-only afterwards. A redeploy detects
  an empty replica left by earlier versions and rebuilds it.

## 0.1.0-alpha.57 — 2026-11-29

- **The Overdue card on the dashboard follows the theme colour.** It stayed
  amber when the green theme was chosen. Site tiles keep amber and red,
  because there the colour means devices are offline.
- **The database's memory is bounded, not just smaller.** After the last
  change it still grew toward its 1 GB limit over a day. The table cache is
  now capped at 600 open tables (it was 4000), the app keeps 32 prepared
  statements per connection (it was 128), and the buffer pool is 256M. A
  redeploy restarts the database to apply this.

## 0.1.0-alpha.56 — 2026-11-28

- **Fixed: backups could not be restored.** The backup was taken with the
  MariaDB dump tool, which writes values for calculated columns, and MySQL
  refuses to load those. Every backup the system made would have stopped
  partway through a restore. The new restore test in the disaster-recovery
  drill found it. Backups are now taken and restored with MySQL's own tools.
  **A backup made by an earlier version is not restorable as it is: take a
  new backup after updating** (the nightly backup and the drill both do).

- **The disaster-recovery drill now proves the backup can be restored, and
  has a button.** The drill used to take a backup and check the live
  database, but never restored anything. Each run now also loads the fresh
  backup into a scratch copy of the database, compares it with the live one,
  checks the restored data, records how long the restore took, and removes
  the copy. The live database is not touched. The Disaster-Recovery Drill
  page has a **Run drill now** button (install operator), shows while a
  drill is running, and shows the restore result and backup size. `install`
  and `redeploy` give the application the database rights the restore test
  needs; until a server is redeployed once, the page says the restore test
  was not performed.

- **Fixed: the database was killed for lack of memory about twice a day.**
  The database container is limited to 1 GB, and MySQL was configured to use
  more than fits: within about half a day it reached the limit and the
  system killed it. It restarted by itself in a few seconds, so this showed
  only as brief "database unreachable" errors. MySQL now uses a smaller
  memory pool (384M), a smaller log buffer, and no performance schema, which
  nothing read. Loaded with a gigabyte of data it holds near 570M. The same
  settings apply to the replica.

- **Fixed: a change to the database configuration never reached a running
  server.** MySQL reads its configuration only when it starts, and `redeploy`
  did not restart it. `redeploy` now restarts a database whose configuration
  file changed, after the application is stopped and before anything is
  migrated, and stops if the database does not come back.

## 0.1.0-alpha.55 — 2026-11-28

- **Changed: the cash limit of a cashier is set per person.** A person's
  page on the Cashier screen has a new box where a supervisor sets how much
  cash that person's drawer may hold and whether reaching it stops them from
  taking more cash until a pickup. Someone with no limit of their own follows
  the company's limit, which the box on the Cashier screen still sets and now
  says so. A limit of 0 means no limit for that person. A supervisor cannot
  set their own limit; the company's admin can. Each line of the Cashier list
  and the reminders use the person's own limit (migration 043).

- **Fixed: a reseller's login appeared on the Cashier page.** The list of
  people showed the login of a reseller or collector that had opened a
  cashier before points stopped having one, with the cash of that old count
  as if it were in a drawer. A point's login is no longer listed, and a
  cashier from before opening counts existed no longer shows cash in the
  drawer.

## 0.1.0-alpha.54 — 2026-11-27

- **Changed: the Cashier page shows one line per person.** Each line has the
  cash in that person's drawer and a dot: green when all is well, red when a
  count did not match, the cashier was opened with a different amount, it is
  over the cash limit, or it has been open too long. A line opens the person's
  page. Only the administrator sees a person's whole history there. A
  supervisor sees the open cashier and the counts still to review; anyone else
  sees the same of their own cashier, not their past counts.

- **Fixed: "Update now" works on a newly installed server.** The installer now
  turns on the update agent that Settings, Version needs. Before, the screen
  said the agent had not reported in and gave no way to turn it on. A server
  already installed: run `sudo redeploy` once.

- **Fixed: the one-line install stopped partway on a new server.** Run as
  `curl … | bash`, the installer ended without an error before it created the
  organization and before it showed the first password. It now runs to the
  end. A server installed this way before the fix: run the same command again
  and it finishes the install.

- **Changed: the installer asks everything at the start and shows the first
  sign-in last.** On a first install the organization's name and where it
  operates (Mexico or Global) are now asked right after the domain and email,
  before anything is downloaded. The administrator's email and first password
  are printed in their own block at the very end of the output.

- **Changed: the Invoice Settings page is titled "Invoice Settings".** Its
  title and tab no longer say "Branding", now that it also holds the invoice
  number prefix.

## 0.1.0-alpha.53 — 2026-11-27

- **Added: choose the prefix of invoice numbers.** Billing setup, Invoice
  Settings has a new "Invoice number prefix" field, with an example of the
  next number. Use 1 to 10 letters, digits or dashes.

- **Changed: invoices of a Mexican organization are numbered REM-, not
  INV-.** With no prefix chosen, a Mexican organization now numbers its
  invoices REM-000123 (the document is a remisión; the fiscal invoice is the
  CFDI), and any other organization keeps INV-000123. Invoices already made
  keep their numbers, and the count keeps running: after INV-000059 comes
  REM-000060. The number printed on each line of a General Public invoice
  follows the same prefix (migration 042).

## 0.1.0-alpha.52 — 2026-11-27

- **Changed: the installer offers Mexico or Global instead of asking for a
  country code.** On a new install it asks "Where does this ISP operate?"
  with two choices: Mexico, which turns on the SAT and IFT compliance
  features, and Global, for any other country. Enter takes Mexico.
  `ORG_COUNTRY=MX` or `ORG_COUNTRY=GLOBAL` given up front skips the question;
  a two-letter country code is still accepted and treated as Global.

- **Fixed: the installer could wait forever with no terminal.** Run with a
  value missing and no terminal to ask on (from an automation tool, for
  example), it now stops and says how to pass the values, instead of hanging
  or looping.

- **Changed: the printed CFDI shows each item's payment ID and payment
  date.** The stamped General Public invoice already carried them in each
  item's identifier, but the printout showed only the description. Each item
  now prints its invoice, payment ID and payment date under the description
  ("INV-000055 · ID de pago: 55 · Fecha de pago: 2026-11-27"). On other
  CFDIs an item that has an identifier prints it too.

- **Changed: the Cash Bags page is four numbers and one list.** The columns
  of cards are gone. On top: bags ready for pickup, bags on their way, and
  the cash in each group. Below: one list of every bag, with filters for
  status, reseller or collector, carrier, zone, serial, a date range on the
  sealed, picked-up or received date, and only the bags counted differently
  than declared. The carrier and the zone narrow the four numbers too. A row
  shows the bag's zone and sealed date, and "Receive" is on the row of a bag
  that can be received.

- **Added: zones for resellers and collectors.** A zone is an ID and a name.
  The new Zones tab on the Cash Bags page lists them, adds, renames and
  removes them, and sets the zone of each reseller and collector. Removing a
  zone leaves its points with none (migration 041).

## 0.1.0-alpha.51 — 2026-11-27

- **Changed: General Public invoices are built from a range of payment
  days.** "New General Public invoice" asks for the days, then lists the paid
  invoices that were never stamped because the client did not ask for an
  invoice, all ticked, each with its payment ID, payment date, form of
  payment, client and amount. It replaces the dialog that asked for a month
  and took everything paid in it.
  - Untick single invoices, or a whole form of payment at once.
  - "Make a separate invoice for each form of payment" (on to start with)
    creates one draft per form: cash, bank transfer, credit card, debit card,
    check. Turned off, one draft holds them all and reports the form that
    carried the most money. The screen says how many drafts will be made.
  - The days have to stay inside one month. A single day is filed as daily,
    up to a week as weekly, up to 16 days as fortnightly, otherwise monthly.
  - Several drafts can exist for the same month. An invoice can still be in
    only one, so what one took is not offered again.
  - An invoice belongs to the payment that completed it. Amounts are net of
    credit notes, as they will be reported (migration 040).

- **Changed: each item of a General Public invoice names its payment.** The
  item's identifier was the invoice number. It is now the invoice number, the
  payment ID and the payment date ("INV-000041 PAGO 53 2026-11-26"), so every
  item can be traced to the money it reports.

- **Fixed: the image could miss a published OS security fix.** The image
  build applies Debian's updates, but CI reused a cached copy of that step
  from an earlier day, so a fix published since then did not reach the image.
  The step is now rebuilt once a day.

- **Fixed: a General Public invoice could not be stamped.** The document is
  addressed to no client, and a database rule required every CFDI's client to
  be Mexican, so saving it was refused before it reached the PAC. A CFDI with
  no client now needs its organization to be Mexican instead (migration 039).

- **Fixed: a General Public invoice reported invoices at their full amount
  after a credit note.** An invoice reduced by a credit note (a downgrade of
  a month billed ahead, for example) went into the General Public invoice at
  its original amount. It is now reported net of its credit notes, and an
  invoice credited in full is left out.

- **Changed: "Collected by" on Payments lists everyone who took a payment.**
  It listed only resellers and collectors. It now has the staff who recorded
  payments, the resellers, the collectors, and "Online and automatic" for
  payments nobody recorded by hand (a gateway, an import). Only people and
  points that appear on a payment are listed. "Clear filters" clears it too.
  In the API: `collected_by=staff:<id>`, `reseller:<id>` or `system`.

- **Fixed: an invoice covered by a payment and a credit note could stay
  unpaid.** The check that marks an invoice paid added the amounts as
  floating-point numbers, so some combinations (346.84 paid plus 232.00
  credited against 578.84) came out a fraction under the total. It now
  compares whole cents. This is what kept a partly paid month open after a
  downgrade even though it was fully covered.

## 0.1.0-alpha.50 — 2026-11-26

- **Added: filter lists by date and by client.** Invoices, Payments, CFDI,
  Credit Notes and Cashier have a filter bar: a from date and a to date (both
  days included) and, where the list has clients, a client search. Each list
  filters on its own date: issue date for invoices and credit notes, payment
  date for payments, the day a CFDI was created, the day a cashier was opened.
  Payments can also be filtered by the reseller or collector that took them.
  The filters work together with the status buttons and the sort, and the
  overdue invoices view takes them too. In the API they are `date_from`,
  `date_to` and `client_id` on those lists.

- **Fixed: a downgrade left a partly paid month owing while it paid for new
  ones.** When a customer who paid ahead downgraded, the money freed from the
  months already invoiced went to new months even if an earlier month had
  only been paid in part. That month is now completed first, then further
  months are added.

- **Changed: Money Tie-out says when a month started before the safe was
  followed.** The safe is followed from its first count, so the month that
  count is made in cannot add up. The page now says so, with the date,
  instead of reporting that cash as unexplained.

## 0.1.0-alpha.49 — 2026-11-26

- **Added: a payment names the bank account it reached.** When the
  organization has bank accounts, recording a payment by transfer, card or
  check asks which account it reached (it can be left unstated). Money
  Tie-out then shows, for each account, the cash deposited and the payments
  made straight into it, compares the month's money that belongs to client
  invoices and to General Public with what the accounts of each kind
  received, and lists what was paid with no account named. Cash never names
  an account: it reaches the bank as a deposit from the safe (migration 038).

- **Fixed: Money Tie-out could count a cash payment in two drawers.** A
  payment recorded in the same second a cashier reopened was counted in the
  closed cashier's count and again in the new one. A payment an earlier
  cashier already counted is now left out.

- **Added: Money Tie-out, a month's collections tied to the bank.** A new
  page under Billing, Payments, for whoever supervises the cash
  (`cash_reconciliation.approve`). For any month it shows:
  - **Collected:** cash taken by staff, cash taken by resellers and
    collectors, and what was paid by transfer, card or online. Money is dated
    by the customer's payment, not by the deposit.
  - **How it is invoiced:** what is in a client's RFC, and what belongs to
    General Public: already in a stamped General Public invoice, paid invoices
    still to put in one, part payments, and credit.
  - **Cash on its way to the bank:** with resellers and collectors, in sealed
    bags, in cashiers' drawers and in the safe, as of now or as of the end of
    a finished month.
  - **Does the month add up:** cash recorded, less bank deposits, commissions
    kept and cash still on its way. The differences are listed by where they
    were recorded (cashier counts, bag counts, safe counts, corrections and
    payouts on resellers' accounts), and anything none of them explains is
    shown as its own line.
  - **Needs attention:** a sealed bag not received after 3 days, a pickup not
    confirmed after a day, and cash in the safe with no deposit for 3 days.
  - **RESICO yearly limit:** for an organization in régimen 626, the income
    collected in the year without IVA against the 3,500,000 ceiling.

- **Added: bank accounts and the safe.** On the same page, the organization's
  bank accounts are listed with what each is for (client invoices, General
  Public or any) and what was deposited into each in the month, next to how
  much of the month's cash belongs to each kind. The safe receives the
  confirmed cashier pickups, the received bags and the cash handed in by
  resellers; staff record each bank deposit with its account and slip, other
  cash in or out, and a count whenever they want to check it. The safe is
  tracked from its first count, a count keeps the difference with what it
  should have held, and nothing but a count can take out more than the safe
  holds (migration 037).

- **Added: a client chooses to receive formal invoices.** The Mexican fiscal
  profile of a client has a new box, "Wants formal invoices (CFDI) in this
  RFC". Automatic stamping now stamps only the invoices of clients with the
  box on; everyone else's paid invoices go into the period's General Public
  invoice. A fiscal profile is filled in for the service contract, so having
  one no longer means a CFDI in the client's name. Clients that already had a
  profile with their own RFC keep the box on (migration 036). An invoice can
  still be stamped by hand from its page for any client.

- **Added: the deferred-payment invoices that are not paid.** The CFDI page
  lists the deferred-payment (PPD) CFDIs still in force whose invoice is
  unpaid, oldest first, with what is still owed and a cancel button. A PPD
  CFDI is income only once it is paid, so one that will not be collected
  should be cancelled.

- **Changed: money paid ahead is invoiced when it arrives.** A payment larger
  than what the client owes used to wait as credit until each month's run
  created an invoice for it. Now the client's coming months are invoiced on
  the spot, at today's price, and the money pays each one until none is left.
  The last month may be paid in part, and shows what is still owed. When
  those months arrive, the monthly run leaves them alone. The record-payment
  form lists the months that were invoiced, and the invoice list marks them
  "Billed ahead". It happens when staff record a payment, when a reseller or
  collector takes one, and once a day for any credit that arrived another
  way. Contracts in a trial and plans that charge data overage are not billed
  ahead: their credit waits and pays the invoices as they come, as before.

- **Changed: a plan change reaches the months already invoiced.** When a
  customer who paid ahead changes plan, the months invoiced ahead are
  adjusted. On an upgrade the difference of each of those months is added to
  the plan change's invoice. On a downgrade each month keeps its invoice: a
  credit note on it covers the difference, the same amount of the customer's
  payment becomes credit again, and that credit pays for further months at
  the new price, so the prepaid time is extended. The part of the current
  month is prorated by days as before.

- **Fixed: a plan change prorated the wrong month for a customer who had paid
  ahead.** The proration looked at the latest invoiced month, which for a
  customer billed ahead is a future one, instead of the month in progress.

- **Fixed: many screens stayed light in dark mode.** Payments, Invoices and
  about a hundred other staff screens used fixed white and grey colours for
  their tables, panels, borders and text, and fixed pastel colours for status
  badges. They now use the theme's colours, so they turn dark with the rest of
  the app, and status badges and red or amber action labels stay readable on
  a dark background. Highlighted rows (test contracts, your own user) use a
  tint that works in both themes. Maps, signature pads, printed receipts and
  the reseller and carrier apps are unchanged.

- **Changed: taking cash needs an open cashier.** A person who records a cash
  payment, or pays a client group in cash, must have their cashier open;
  otherwise the payment is refused with "Open your cashier before recording a
  cash payment". The record-payment form says so as soon as cash is chosen
  and links to the Cashier page. Transfers, cards and other methods are not
  affected, and neither are payments posted by another system with an API
  token.

- **Fixed: a cash payment could be counted by two cashiers in a row.** Times
  are kept to the second, so when a person closed a cashier and opened the
  next one within the same second a payment was recorded, that payment was
  expected in both. A payment a close has already counted is now left out of
  every later cashier.

- **Fixed: old reseller cash sessions waiting for a review.** Cash sessions a
  reseller or collector had closed in the reseller app still showed on the
  staff Cashier page as counts to review. They are retired by this release,
  like the open ones were.

- **Changed: the Cashier page lists the newest cashiers first.**

- **Fixed: a downloaded payment receipt was two pages.** The small
  "generated" line at the foot of the page was pushed onto a second page of
  its own. The same happened to invoices, credit notes, quotes, account
  statements and the plain CFDI printout; each now stays on the pages its
  content needs.

## 0.1.0-alpha.48 — 2026-11-26

- **Changed: closing a cashier is a count, not a hand-in.** The cash stays in
  the drawer between shifts. Opening a cashier now starts by counting the
  drawer, and the page shows what was counted at the last close. What the
  drawer should hold at closing is the opening count plus the cash taken,
  minus the cash supervisors picked up. A cashier opened with a different
  amount than it was closed with is flagged for supervisors and is not
  approved automatically.

- **Added: cash pickups.** A supervisor records the cash they take out of an
  open cashier, and the cashier's owner confirms it; from then on it is no
  longer expected in the drawer. A pickup can be rejected by the owner or
  cancelled by the supervisor while it waits, and a cashier cannot be closed
  with one still waiting. The company's admin may pick up from their own
  cashier, which is confirmed at once.

- **Added: a cash limit per cashier, set by supervisors.** The Cashier page
  has a "Cash pickup rules" box where a supervisor sets how much cash a
  drawer may hold. Over it, the cashier's owner and the supervisors are
  reminded on every page. A "Strict" switch in the same box stops a cashier
  over the limit from recording another cash payment until cash is picked
  up; it is off by default. A limit of 0 turns the reminder off.

- **Changed: the Cashier page shows who each cashier belongs to by name.** The
  owner column used to show only a user number; it now shows the person's
  name with the number beside it, and a review note names who wrote it.

- **Changed: the company's admin may review their own cashier.** Nobody else
  can approve or dispute a count of their own, but the admin has nobody above
  them, so a difference in their own cashier no longer waits for ever. Such a
  review is marked "reviewed by the owner of this cashier".

- **Changed: a cashier whose count matches needs no approval.** Closing a
  cashier with the cash counted equal to the cash expected approves it on the
  spot. Only a count that differs waits for a supervisor, who now either
  approves it or disputes it, and writes why. Nobody can review their own
  cashier. Settings has a new tolerance, "difference that still counts as a
  match", which starts at zero.

- **Added: reminders to close the cashier.** Someone with an open cashier
  sees a bar on every page with the time it was opened and the cash it
  expects, and is asked "Close your cashier first?" when signing out. A
  cashier left open longer than the hours set in Settings (16 by default)
  turns that bar into a warning, shows up for supervisors by name, and stops
  its owner from recording another cash payment until it is closed.
  Supervisors also see how many counts are waiting for a review.

- **Changed: resellers and collectors no longer have a cash session.** Their
  cash is accounted for by their cash bags alone. The reseller app used to
  open a session behind the scenes on the first collection and nothing ever
  closed it, so those sessions sat on the staff Cashier page as open for
  ever; the ones still open are retired by this release. Voiding a collection
  keeps its rules: the same day, by the person who took the cash, while the
  cash is still on hand.

- **Changed: "Cash Reconciliation" is now "Cashier".** The staff page for the
  end-of-shift cash count is "Corte de caja" in Spanish and "Fechamento de
  caixa" in Portuguese, and its buttons read "Open Cashier" and "Close
  Cashier" ("Abrir caja" / "Hacer corte", "Abrir caixa" / "Fechar caixa"). In
  Spanish the close button used to read "Cerrar Sesión", the same words as
  signing out.

- **Changed: "Recurring Payments" is now "Cards on File".** The page that
  lists the cards customers have saved for automatic payment has a plainer
  name in the menu, on its tab and in its title: "Tarjetas registradas" in
  Spanish and "Cartões cadastrados" in Portuguese.

- **Changed: the Payments page's ID column shows the payment's number.** It
  used to show the client's number, which the client's linked name beside it
  already leads to.

## 0.1.0-alpha.47 — 2026-11-25

- **Fixed: a signed-in customer did not see the company's logo in the client
  portal.** The portal asked for the logo without saying which company the
  customer belongs to, so the tab icon and the header stayed plain even after
  a logo was uploaded.

## 0.1.0-alpha.46 — 2026-11-25

- **Added: a company can upload its logo.** The organization screen has a
  "Company logo" box to upload, replace or remove one image (PNG, JPG or
  WebP, up to 512 KB). The company's customers see it as the browser tab icon
  and at the top of the client portal, and as the tab icon of the contract
  signing page. On the portal sign-in page the logo shows when the
  installation serves a single company.

- **Changed: customer pages never show the software's name or logo, even
  while loading.** The client portal and the contract signing link now arrive
  with a neutral title and a plain icon, which the page replaces with the
  company's name and logo once it has loaded. The signing page's tab shows the
  company's name, and the software's install manifest is no longer offered on
  those pages.

## 0.1.0-alpha.45 — 2026-11-25

- **Changed: the client portal shows the company's name, not the software's.**
  A signed-in customer sees the name of the company they deal with in the
  browser tab, at the top of every portal page and in the footer. The sign-in
  and password pages show the company's name when the installation serves a
  single company, and read "Customer portal" when it serves several, because
  the company is not known before sign-in. The software's name and version no
  longer appear anywhere in the portal.

## 0.1.0-alpha.44 — 2026-11-25

- **Fixed: tables on a phone.** On a phone-width screen the Payments and
  Invoices tables were cut off at the right edge with no way to scroll to the
  remaining columns, and each Payments row stretched several screens tall
  because its action buttons stacked one per line. Every table in the app now
  scrolls sideways inside its own frame on a phone, tables with many columns
  keep a workable width, and the Payments action buttons stay on one line.

- **Fixed: "Devices online" read 0 / 0 for someone who may not see devices.**
  The dashboard now shows "—" there, as it does for the other figures a
  person may not read.

## 0.1.0-alpha.43 — 2026-11-24

- **Fixed: the dashboard's headline figures followed the wrong permission.**
  The summary behind the Operations Console (clients, contracts, 30-day
  invoicing, tickets, devices) opened with "view audit logs" and returned all
  five totals together, so someone with that one permission saw counts for
  data they could not otherwise open, while billing and support staff, who can
  open that data, were refused. Each figure now follows the view permission of
  its own data: the summary opens for anyone who holds at least one of them,
  returns the figures they may read, and shows "—" for the rest. The short-lived
  cached copy is kept separately for each combination, so a fuller answer is
  never replayed to someone who holds less.

- **A Mexico-only page typed by address says so in a company outside Mexico.**
  The menu already left these pages out and the server already refused their
  data, but entering the address (CSD certificates, PAC providers, SAT
  catalogues, CFDI, IFT and PROFECO pages, contract templates) still opened
  the page frame around an error. It now shows "Not available for this
  company", for an administrator as well.

- **Shorter tab names where the group already says the rest.** Under
  Equipment the tabs read Sites, Devices, NAS, OLT, ONU, Wireless, CPE;
  under People and access, "Security & Access Control" is Security; and the
  same for Payments, Subscribers online, Polling, and Sessions and speed.
  Every tab strip now fits on one line in a narrow window. Hovering a tab
  shows the page's full name, which is unchanged in search, the overview
  pages, setup cards and your own menu.

- **Fixed: a toast's timer outlived its page.** The invoice, quote and
  purchase order pages started a 4-second timer for their "done" message
  and never cleared it, so it could fire after the page was gone. The timer
  is now cleared when the message is replaced or the page closes.

## 0.1.0-alpha.42 — 2026-11-24

- **Fixed: Navigation focus appeared above your own menu.** With a menu of
  your own, opening "All pages" showed the Navigation focus box at the top
  of the sidebar, far from the sections it reorders. It now appears
  directly under "All pages".

- **Administration menu: everyday pages up front, the rest under
  Administration setup.** Administration now has five sidebar rows that
  reach all 23 of its pages, where 16 were only reachable through its
  overview: People and access (users, user groups, menu templates,
  security, API tokens, user tunnels), Organization (organizations,
  settings, SLA definitions, legal documents), Points of sale (resellers,
  cash bags), Audit and safety (audit logs, DSAR, backups, DR drill), and
  Administration setup, a page of cards for automation, integrations and
  messages, and the AI assistant. Menu templates is now a tab of People and
  access.
- **Compliance menu: three rows.** Its ten pages are grouped as CFDI and
  SAT, IFT, and Consumer and general, each with its pages as tabs. An
  organization outside Mexico still sees the one general page, by its own
  name.

- **Billing menu: everyday pages up front, the rest under Billing setup.**
  The Billing section now has six sidebar rows. Five hold what is opened
  daily, each with its pages as tabs: Invoices (invoices, credit notes,
  CFDI, adjustments), Payments (payments, cash reconciliation,
  transactions, recurring payments, payment problems), Collections (payment
  plans, disputes, refunds, chargebacks), Plans, and Reports (reports, tax
  reports, analytics, expenses). The sixth, Billing setup, opens a page of
  cards for what is configured once: taxes, the look of invoices, payment
  gateways, late fees and reminders, and CSV import. Nothing was removed:
  every page keeps its address and is still found by search.

## 0.1.0-alpha.41 — 2026-11-24

- **Billing dates no longer depend on the server's time zone.** Billing
  periods, invoice due dates, trial ends, payment-plan instalments,
  reminder stages, the "current month" of usage, rollover and reports, and
  asset depreciation were computed with the time zone of the machine the
  application ran on. In the product's container that is UTC and the
  results were right; on a machine in another zone the same code landed on
  other days (a period starting on the last day of the previous month) and
  could not find the row it had just written. All of it now uses the UTC
  calendar, so the result is the same everywhere. Nothing changes for an
  install running in the standard container.

- **CI: jobs run in UTC on self-hosted runners too.** A runner in another
  time zone failed a real-database billing test that passes on
  GitHub-hosted machines, which are in UTC like the application's
  container.
- **Test: the DR runbook page waits longer for its lazily loaded part.** On
  a busy machine it took just over the default second and failed.

- **CI: the database jobs can run on self-hosted runners.** They no longer
  bind MySQL to a fixed port, so two can share a machine, and they take a
  self-hosted runner when `CI_SELF_HOSTED_RUNNERS` is 3 or 4. The runners
  need Docker for these.
- **CI: the number of test workers on a self-hosted runner is a setting.**
  The repository variable `CI_SELF_HOSTED_TEST_WORKERS` sets how many
  backend test suites run at once there; without it the number is 12.
- **CI: two self-hosted runners on one machine no longer break each
  other.** Both set up pnpm in the same folder of the shared home directory
  and cleared it on every run, so jobs running at the same time failed.
  Each runner now uses its own folder.

## 0.1.0-alpha.40 — 2026-11-24

- **Fixed: a menu template could not be given to anyone.** Choosing user
  groups or people for a template was refused with "a user group in the
  list does not exist", and the groups that never see the sidebar were
  still offered. Lists were handed to the database in a form its prepared
  statements do not expand, so the checks matched nothing. Giving a
  template to a group that does not use the sidebar is now refused too.

- **CI: backend tests use the self-hosted runner's cores.** The test step
  ran three suites at a time everywhere, a number chosen for GitHub's
  4-core machines; on a self-hosted runner it now runs twelve. The
  dependency cache is no longer downloaded there either.

## 0.1.0-alpha.39 — 2026-11-24

- **Menu templates has its own row under Administration.** It was only
  reachable through the Administration overview, search or a pin.
- **A template's group list shows only groups that use the sidebar.**
  Carriers, collectors and resellers work in their own apps and never see
  the staff sidebar, so a menu template could do nothing for them; they are
  no longer offered when choosing who gets a template.

- **CI can use the owner's own runners.** The repository variable
  `CI_SELF_HOSTED_RUNNERS` says how many self-hosted runners are online: at
  1 the backend test job runs on one, at 2 the frontend test job too, for
  pushes and for pull requests from branches of this repository. Pull
  requests from forks always run on GitHub-hosted machines. Setting it to 0
  or removing it sends everything back to GitHub.

## 0.1.0-alpha.38 — 2026-11-24

- **A menu of your own.** Anyone can arrange the sidebar into groups they
  name, holding the pages they use, from any section. A star in the top bar
  pins the open page into a group (or a new one), and "Edit my menu" at the
  bottom of the sidebar opens the full editor to rename, reorder and remove.
  With a menu of your own the sidebar shows your groups, and the standard
  menu folds under "All pages"; search still reaches everything.
- **Menu templates for job roles and people.** Under Administration, Menu
  templates lets an administrator prepare a menu once and give it to user
  groups or to individual people. A person's own template comes before
  their group's. A template can be locked so the people who get it cannot
  change their menu; otherwise each person can adjust their own copy and go
  back to the template at any time. New permission `menu_templates.manage`,
  held by administrators.
- **Menus never change what anyone can open.** A menu only stores page
  addresses. A page appears in someone's menu only if their own permissions
  already open it, the pickers offer only such pages, and every existing
  access check is unchanged. Migration 031.

- **Network menu: everyday pages up front, the rest under Network setup.**
  The Network section now has six sidebar rows. Five hold what is opened
  daily, each with its pages as tabs: Monitoring, Topology Map, Subscribers
  online, Equipment (sites, devices, NAS, OLT, ONU, wireless, CPE) and IP
  addresses. The sixth, Network setup, opens a page of cards for what is
  configured once and rarely revisited (polling, alerts, device
  configuration, fibre plant, customer equipment profiles, sessions and
  speed, addressing, equipment tools, VPN access), each card saying in a
  line what it is for. A setup page shows the other pages of its card as
  tabs and a link back to Network setup. No tab strip has more than seven
  tabs, so the "More" menu is gone. Nothing was removed: every page keeps
  its address and is still found by search. Technician map moved to Field
  Work.

## 0.1.0-alpha.37 — 2026-11-24

- **The Network badge counts its groups.** The number beside Network in the
  sidebar, and its "View all" row, showed 55 (every page inside the groups)
  and now show 12, the groups themselves.

- **Fixed: clicking the highlighted Network row jumped to the previous
  tab.** While a page of a group was open, the group's sidebar row still
  pointed at the page opened before it. The row now points at the page
  being viewed.

## 0.1.0-alpha.36 — 2026-11-24

- **Network menu: related pages are grouped under tabs.** The Network
  section's 55 pages are grouped into 12 sidebar rows (Monitoring, Topology
  Map, Subscribers online, Equipment, Fibre, Wireless, Customer equipment,
  IP addresses, Speed and suspension, Polling and alerts, Device
  configuration, My VPN Tunnels). Opening a row shows its pages as tabs
  above the page, so moving between, say, OLT, ONU, PON ports and fibre
  plant is one click. A long group keeps its first tabs visible and puts the
  rest under "More"; a phone gets a drop-down. Each row reopens on the page
  used last in that browser. No page was removed or changed: every page
  keeps its address, bookmarks and search still work, and a person sees only
  the tabs their permissions allow. The Network overview page now shows the
  same groups as the sidebar.

## 0.1.0-alpha.35 — 2026-11-24

- **The network tree can be shown as a chart.** The Tree tab has a List /
  Chart switch. The chart draws each main NAS on the left and what it feeds
  in columns to the right, as boxes joined by lines; each line takes the
  colour of its health, so a fault and everything behind it show at a
  glance. Branches open and close, and in a tree of more than 40 pieces only
  the branches with a problem start open. Clicking a box shows what is wrong
  with it. Moving a piece and setting up its line stay in the list. The
  chart is the first view on a wide screen and the list on a phone; the
  choice is remembered per browser.

## 0.1.0-alpha.34 — 2026-11-24

- **Fixed: lines on the Network map stayed grey.** A line was coloured only
  when it was first drawn, before its health had loaded, so it never turned
  yellow or red unless the Tree tab had been opened first. Lines now follow
  their health like the markers do.

## 0.1.0-alpha.33 — 2026-11-23

- **Fixed: every map had a grey background.** The service worker intercepted
  the map tile requests to the tile provider, its own fetch was refused by
  the site's security policy, and it answered each tile with a cached page
  instead of an image. It now leaves requests to other sites to the browser.
  It also no longer answers a failed image, script or style with the cached
  page; only a page falls back to it. Browsers pick up the corrected worker
  on their next visit; a map already open needs one reload.

## 0.1.0-alpha.32 — 2026-11-23

- **A reopened incident does not write twice to the same customer.** A
  customer who was already told a fault was resolved is not written to again
  when the reopened incident is closed a second time, unless they contacted
  us again while it was open. A closing message still waiting for approval
  when its incident reopens is withdrawn, since it says the fault was
  resolved.

- **Fixed: an incident's "contracts behind it" missed wireless customers.**
  Customers connected to a sector are now counted through what the sector
  has seen in the last day, and the count is refreshed each time the fault
  is seen, so an incident opened before its customers were known no longer
  stays at zero.
- A contract's connection check no longer lists a hop as "not measured" when
  its line was measured.
- The message written for customers when an incident is closed no longer
  carries a place or direction word taken from an equipment name.

- **Fixed: equipment that was never polled showed as "off" (red).** Every
  device starts with the status "offline" until polling has looked at it, and
  the network tree read that as an outage. Unmonitored equipment turned red,
  the watch opened an "offline" incident for it, and a customer's connection
  check could conclude that our network was down. "Offline" now only counts
  once polling has detected it (three failed polls in a row); equipment that
  was never polled is grey, "not measured".

## 0.1.0-alpha.31 — 2026-11-23

- **A draft closing message is reviewed in the reviewer's own language.**
  The person approving a draft in the Incidents tab reads it in the language
  they use VigaBSS in, with what the customer will receive shown under it in
  the customer's language. Sent unchanged, the customer gets the message
  exactly as first written. If the reviewer changes the text, "See what the
  customer gets" shows their version in the customer's language, and only
  then can it be sent; what is sent is exactly the text they read. Editing
  again asks for a new preview. If the translation cannot be done, nothing
  is sent. Each language is translated once per draft.
  (migration 030)

- **The message after an incident is closed is written in each customer's
  own language.** It uses the language the customer wrote in when they
  reported the fault, whatever language that is, and falls back to the
  language of their profile when there is nothing they wrote. Before, every
  customer got the organization's default language. The fixed neutral notice
  (used when the comment explains nothing or no AI provider is available)
  exists in English, Spanish and Portuguese only.

- **Network incidents for technicians, and the assistant checks the whole
  path.**
  - **Incidents tab** (Topology Map). The network tree is judged every five
    minutes and each faulty line or piece of equipment gets one incident:
    what is wrong with the numbers, since when, how many contracts are
    behind it and which customers reported it. Its details show the pattern
    over the last seven days (comes back every evening, or continuous) and
    whether that points to capacity or to a repair.
  - **An incident is not closed by the fault clearing.** A link that
    saturates in the evening is fine at night; the incident stays open and
    shows "fine right now". Only a technician closes it, and must write what
    was done. For a week after, the same fault reopens it.
  - **Nothing is sent to customers by the watch.** When a technician closes
    an incident, the comment is rewritten into a professional message for
    the customers who reported that fault, and only them. It names no
    equipment and adds nothing the comment does not say; a comment that
    explains nothing gives a short neutral notice. It is sent when the
    assistant is allowed to send by itself on that channel; otherwise it
    waits in the incident as a draft to read, edit and send or not send.
  - **The support assistant** now checks the customer's whole path when they
    report a problem. If the fault is in our network it says so in plain
    words, links the customer to the incident and opens no technician visit
    for them, so one fault is one incident. If the customer is using all of
    their plan it explains that. Every check is kept as evidence and added
    to the ticket when one is opened.
  - **"Keep as evidence"** on a contract's Connection check stores what was
    measured at that moment.
  (migration 029)

- **Connection check on a contract.** A contract's page has a "Connection
  check" that walks every hop from the customer's equipment up to the main
  NAS (radio, sector, links and routers for wireless; ONU, OLT and what is
  above it for fibre) and shows each in the network tree's colours. It ends
  with one sentence on where a fault is: our network above the sector or
  OLT, our access equipment, the link between the customer and us, the
  customer's equipment, or nothing failing because the customer is using all
  of their plan. What could not be checked is listed by name, never assumed
  good.

- **The network tree shows what is good, degraded or off.** Each line of the
  tree, and each piece of equipment, is green, yellow, red, or grey when it
  is not measured. What is wrong is written under the row with the numbers
  behind it, and the Network map draws its lines and markers in the same
  colours. Colours refresh every minute from the SNMP poller's readings.
  - **Radios (point-to-point and sectors)** are judged on their traffic
    against what the radio can carry right now, read from the radio, so a
    link that slows down in bad weather is judged against its real capacity.
    Airtime is judged where the radio reports it, plus SNR and CCQ. A
    saturated sector lists the subscriber radios carrying the most.
  - **Fibre** turns yellow when its received optical power drops suddenly
    against its own normal of the last seven days, even while traffic still
    passes, or when the level is near the floor.
  - **Any line** with a known port turns red when the port is down, and
    yellow on traffic near its capacity or on climbing port errors.
  - **Equipment** turns yellow on CPU, memory, temperature or a low battery.
  - "Line…" on a row chooses which polled port faces what feeds it and the
    line's capacity. "Limits for the colours" shows every limit and lets
    someone who may change settings adjust them.
  Equipment that is not polled is grey, never green. (migration 028)

- **The network as a simple tree, with a map for each main NAS.** Topology
  Map has two new tabs.
  - **Tree** shows what feeds what: a main NAS at the top and, in branches
    under it, the sub-NAS routers, point-to-point and point-to-multipoint
    links, OLTs, switches, battery monitors and anything else. An ISP with
    more than one network or origin marks more than one NAS as main and gets
    a tree for each, with a picker to look at one. Equipment is placed, moved
    or taken out with a button on its row; what has no place yet is listed
    under the trees. A piece of equipment has one parent, a main NAS has
    none, and a move that would make a loop is refused.
  - **Network map** is one map per main NAS: everything in its tree, placed
    by clicking the equipment and then its spot, with a line from each piece
    to what feeds it.
  - "Battery monitor" is a new device type.
  (migration 027)

- **Links can be drawn on the network map.** "Add a link" on the Topology Map
  lets you click two markers and say what joins them (fibre, wireless,
  copper, virtual or other, with an optional capacity). Clicking a link
  offers to remove it. Before, links were only listed and there was no way to
  create one. A NAS router can be either end: the first time a NAS is linked
  it becomes a device on the map at its site, and from then on it is placed,
  linked and shown like any other equipment (migration 026).

- **NAS routers appear on the topology map.** They were missing because they
  are stored separately from other devices. A NAS is drawn at its site, with
  a blue outline, and its popup names its make and site. A NAS with no site,
  or whose site has no coordinates, is listed under the map with what to set.
- **The NAS type is chosen from a list** (MikroTik, Cisco, Juniper, Huawei,
  Ubiquiti, Other) instead of typed. A value typed before stays selectable.

- **The Network section is reorganised.** Its 54 pages are grouped by what
  you are doing instead of by protocol name. The Network page now has ten
  groups: Monitoring, Subscriber sessions, Routers and devices, Fibre (FTTH),
  Wireless (WISP), Customer equipment (CPE), IP addresses, Speed and
  suspension, Device configuration, and Polling and alerts. The sidebar shows
  the everyday pages under headings (Monitoring, Subscribers online,
  Equipment, Addresses, My access), and OLT Management is now in the sidebar
  beside Devices and NAS. Sites moved here from Field work and is now called
  "Network sites": it is the first entry under Equipment, since towers, POPs
  and nodes are where the equipment lives. No page was removed and addresses
  are unchanged.
- **An OLT can be added from the OLT page.** OLT Management → Live OLT has an
  "Add an OLT" button (name, model, management address, SNMP community), as
  NAS Devices has for a NAS. Before, an OLT had to be created on the Devices
  page as a device of type OLT. With no OLT yet, the form is shown straight
  away.

- Tests: placeholder Stripe keys and webhook secrets are assembled when the
  test runs, so they are no longer reported as leaked secrets by GitHub
  secret scanning, and a check keeps secret-shaped literals out of the
  source, tests and docs.

## 0.1.0-alpha.30 — 2026-11-23

- **FTTH speed is enforced on the OLT.** A contract whose ONU was authorised
  from VigaBSS is rate-limited by the OLT, and RADIUS no longer sends it a
  speed limit, so the MikroTik creates no queue for it. A plan change on such
  a contract sets the new speed on the OLT automatically. A contract marked
  FTTH whose ONU was not authorised from VigaBSS keeps its limit at the
  MikroTik, so nobody is left without a limit. Fair-use and soft-suspension
  throttles still apply at the MikroTik; when one ends the session is dropped
  so it signs in again without the throttle. Time-based speed windows do not
  apply to these contracts. Suspension for non-payment is unchanged.

- **Provisioning ONUs on a Huawei OLT.** From the Live OLT tab you can now
  authorise an ONU that is waiting on a PON port (for a contract, whose plan
  gives the speeds, or with speeds typed in), change its speed, switch it off
  or on, and remove it. Speeds are applied on the OLT as rate-limit tables
  that VigaBSS creates once per speed and reuses. Every change first shows the
  exact commands; nothing is sent until "Send to the OLT" is pressed. If the
  OLT refuses a command the run stops there, and what was sent and answered
  is shown and kept in an operation log. Each OLT has a small set of
  provisioning settings (line and service profile, VLAN, GEM port), which
  must already exist on the OLT (migration 025). **Not yet tried on a real
  OLT.**
- Docs: `docs/huawei-eotdr-capture.md`, a form for capturing eOTDR output
  from a real OLT so eOTDR readings can be implemented.

- **Automatic OLT monitoring over SNMP.** VigaBSS can read every OLT that has
  SNMP enabled every 10 minutes and remember each ONU's state, distance and
  signal per PON port. The Live OLT tab has the switch for it ("Read every
  OLT automatically", install operator) and a new "Fibre status by PON port"
  list that shows, for each port, whether a break is suspected and within
  what distance, from the last read and without contacting the OLT. With it
  on, the fibre check always has recent distances to work from. **Not yet
  tried on a real OLT**: the SNMP object numbers come from published copies
  of Huawei's xPON MIB (migration 024 corrects the scheduled task's
  description).

- **Fibre break check on a PON port.** Reading a PON port in the Live OLT tab
  now says whether the fibre looks cut and how far away. It uses what the OLT
  already reports: ONUs that lost their light signal (as opposed to mains
  power), and the distance each ONU had while it was online, which VigaBSS
  now remembers on every read (migration 023). It tells apart a break on the
  main fibre (every ONU dark), on a branch (several dark) and a single drop,
  and states that the break is no farther than the nearest ONU that lost
  signal. That is an upper limit, not a measurement: the exact distance needs
  an OTDR, and reading eOTDR transceivers is not implemented yet.

- **PON ports can be marked as having an eOTDR transceiver.** The PON port
  form has a "Transceiver with eOTDR" checkbox and the port list shows an
  eOTDR badge (migration 022). This records which ports carry one; reading
  eOTDR measurements from the OLT is not implemented yet.

- **Technology transition with a newly signed contract.** A contract in
  service has a "Change technology" action. It creates a new contract for the
  other technology (WISP or FTTH), linked to the current one. The new contract
  goes through the normal activation steps, including the client's signature.
  The current contract keeps working until the new one is activated and is
  terminated at that moment; cancelling the new contract leaves it untouched.
  Both contract pages show the link (migration 021).
- **IP pools have an access technology.** A pool is marked WISP, FTTH or both
  (IP pool form; default both). A new contract's PPPoE account takes a pool
  of the contract's own technology, preferring a pool for exactly that
  technology over one that serves both, so fibre and wireless subscribers can
  have separate address ranges (migration 020).
- **Huawei OLT driver, read operations (MA5800 / EA5800).** Network → OLT
  Management has a "Live OLT" tab. For an OLT device you save how VigaBSS logs
  in to its command line over SSH (management address, user, password), test
  the connection, and read straight from the OLT: software version and
  boards, ONUs that are plugged in but not yet authorised, and the ONUs of a
  PON port with state, signal level and distance. Nothing on the tab changes
  the OLT. The password is stored encrypted and never shown again; the OLT's
  SSH key is saved on the first connection and checked on every later one
  (migration 019). **Not yet tried on a real OLT**: it is written from
  Huawei's command reference and tested against a simulated OLT, so each
  result can also show the text the OLT printed. Authorising ONUs and setting
  speeds on the OLT come next.

- **Access technology on plans and contracts (WISP / FTTH).** A plan is marked
  WISP, FTTH or both. A contract is created for one technology: the plan's,
  or, for a plan offered over both, the one chosen on the new-contract form.
  It is fixed after that. A contract cannot be moved to a plan of the other
  technology; changing between WISP and FTTH is done with a new contract. The
  contract page shows its technology. Existing plans and contracts stay WISP
  (migration 018).

- **The weekly VoIP range refresh is switched on in the app.** Network → NAS
  has a "Refresh VoIP ranges every week" switch (install operator; others see
  its state). It used to need `VOIP_RANGES_ENABLED=true` in the server's
  environment plus a scheduled task the web GUI could not enable. The
  variable is no longer read; migration 017 corrects the task's description.
- **VoIP priority can be removed from a router.** The VoIP button on a NAS is
  now a small menu: refresh the address list, or remove VoIP priority, which
  deletes the rules, the priority queue and the
  addresses VigaBSS added for it, after a confirmation. Seeding was add-only,
  so until now it could only be undone by hand on the router. Entries someone
  added to the list by hand are kept.

- CI: the full-install check waits for the newest release's image to be
  published before installing. On a release tag it used to start before that
  image existed and fail, although the release itself was fine.

## 0.1.0-alpha.29 — 2026-11-23

- **Client portal: "Pay another way".** A subscriber who started a payment
  (for example took an OXXO voucher) and then wants to pay by card can now
  cancel it from the invoice. Before, Pay Now sent them back to the finished
  Stripe page for a day, and the voucher stayed payable after a new checkout
  was opened, so an invoice could be paid twice. The button warns that the
  voucher will stop working, voids it at Stripe, and opens a new checkout. A
  payment that has already arrived or is being processed is never cancelled.
  Stripe only; no new webhook event is needed.
- **Client portal home: autopay status with its action.** The home page shows
  whether autopay is on (and the card it uses) with one button: set it up when
  it is off, turn it off when it is on. Turning it off now asks for
  confirmation. The Account page shows the same card.
- **Client portal: the Data packs tab only appears when it applies**, that is
  when the subscriber's plan has a data allowance or they still hold a pack.
  For a subscriber with several services, data packs and the allowance now use
  the service whose plan has an allowance instead of an arbitrary one.
- Client portal: the Help and Account menu entries are now translated into
  Spanish and Portuguese (they were English in every language).
- **A WireGuard client that opens this install's own site is now seen with its
  own tunnel address.** A full-tunnel client used to arrive as the Docker
  gateway address, the same for every client, so the admin IP allowlist could
  only allow all VPN clients or none, and login IP blocks, rate limits and the
  audit log could not tell them apart. The hub now hands such a connection to
  a forwarder in the app, which passes the client's tunnel address (IPv4 and,
  with `WG_IPV6`, IPv6) to the web server. To allow one VPN device on the admin
  IP allowlist, add its tunnel address. Needs the bundled nginx; with another
  web server, or until nginx has loaded the new `nginx.conf`, clients reach
  the site as before. Nothing to configure.
- **A refused administrator is told which address was refused.** The admin IP
  allowlist's "access denied" message now names the address the server saw.
  The page that shows "your current IP" is behind the same check, so there
  was no way to learn which address to add.
- The admin IP allowlist's validation message no longer says IPv4 only; IPv6
  addresses and ranges were already accepted.
- **Ubuntu 24.04 LTS and 26.04 LTS are the supported servers, and both are
  tested.** CI now runs the installer on each release on every change: its
  package step in a clean image of the release, and a complete install on a
  machine of it, through to a stack that answers over HTTPS. A change that
  breaks either release fails a check. The installer has a new
  `INSTALL_DEPS_ONLY=1` mode that installs only what the server needs (curl,
  Git, OpenSSL, Docker, Docker Compose v2) and stops.
- **A first install no longer fails on a server whose root account creates
  files writable by everyone.** MySQL ignores a world-writable config file, so
  on such a server the database started without its settings and the first
  migration stopped with a binary-logging error. The installer and `redeploy`
  now check files out with normal permissions, and the installer corrects an
  existing checkout. Found by the new install check.
- The installer no longer prints two harmless "command not found" lines while
  writing `.env.prod`.
- **CFDI page: sortable columns, newest first.** The column headers of the
  CFDI list are now clickable and sort the whole list (ID, type, receptor,
  total, date, status, PAC); a second click reverses the order. The list
  opens with the newest documents first, where it used to show the oldest.
  Sorting keeps the status and type filters and returns to the first page.
- **CFDI page readable in dark mode.** The table, the status and type filter
  buttons, the page switcher and the stamp and cancel dialogs used fixed
  light colours; they now follow the theme. An empty result reads
  "Page 1 / 1" where it read "1 / 0".
- Sortable column headers on every list no longer force a dark grey label,
  which was hard to read in dark mode.
## 0.1.0-alpha.28 — 2026-11-22

- **Whisper and OpenRouter's other speech-to-text models can transcribe voice
  notes.** The voice-note model picker on an OpenRouter provider now also
  lists OpenRouter's dedicated transcription models (Whisper, GPT Transcribe,
  Voxtral and others), marked "Speech to text" with their price per minute of
  audio where OpenRouter prices them that way. Before, only chat models that
  accept audio were offered, because the model list was fetched without them.
  A dedicated model is called through OpenRouter's transcription service; a
  chat model keeps being asked to write down what it hears. The cost OpenRouter
  reports for a transcription is what counts against the AI budget.
## 0.1.0-alpha.27 — 2026-11-22

- **Dropdowns and fields that were unreadable in dark mode.** The request type
  dropdown under Account → New request in the customer portal, and fields on
  several other screens (portal chat and help articles, device and site
  details, PAC providers), used colour names the theme never defined. The
  browser then drew its default light background under the dark theme's light
  text. Those names now follow the theme, and a test fails when a screen uses
  a colour name that is defined nowhere.
- **A model picker for OpenRouter providers.** The model field was a text box
  with the browser's autocomplete over several hundred ids. It is now a list
  you can search, limit to free models and sort cheapest first, showing each
  model's price per million tokens and context size, with the time the list
  was last fetched from OpenRouter and a refresh button. A model id can still
  be typed by hand.
- **The voice-note model is picked from the models that accept audio.** On an
  OpenRouter provider the "Voice note model" field uses the same picker,
  limited to models OpenRouter marks as accepting audio. One provider can so
  use one model for text and another for voice notes.
- **The provider that transcribes voice notes is chosen.** The Providers table
  has a "Voice notes" column: select which OpenAI or OpenRouter provider
  transcribes them. Before, the first one enabled was used and nothing showed
  which. Unset, that automatic choice still applies. Migration 016 adds
  `ai_policies.voice_provider_id`.
- **"Voice notes: ready / not ready, and why"** on the WhatsApp and Providers
  screens: the provider and model in use, or the one thing that stops them
  (assistant off, WhatsApp channel off, no OpenAI/OpenRouter provider, budget
  used up, WhatsApp not connected). The bot's "I couldn't listen" reply is the
  same whatever the cause.
- **The WhatsApp settings screen warns when replies are not being
  delivered.** When Meta refuses a reply, the screen shows a warning with how
  many failed, since when and Meta's own message, and says what to do when the
  access token was rejected (the usual cause: a temporary token that expired).
  It clears by itself with the next reply that goes out, or when a new token
  or number is saved. Before, a rejected token was only visible in the server
  log while customers got no answer.
- **The model that transcribes voice notes is chosen on the provider.** An
  OpenAI or OpenRouter provider has a "Voice note model" field under AI
  Support → Settings → Providers. Left empty it uses the default
  (`gpt-transcribe` for OpenAI, `google/gemini-2.5-flash` for OpenRouter). The
  environment variables remain as a fallback, so nothing has to be set on the
  server.

## 0.1.0-alpha.26 — 2026-11-21

- **The WhatsApp bot answers voice notes.** A linked customer can send a
  voice note and gets the same text answer as if they had typed it; it also
  works as the answer inside a step ("sí, hazlo", "mañana en la tarde"). The
  note is transcribed with the organization's OpenAI or OpenRouter provider,
  so an organization that answers with Claude adds one of those under AI
  Support → Settings → Providers for this (it does not need to be the active
  one). OpenAI uses its speech-to-text model; OpenRouter has none, so there
  the audio goes to a chat model that accepts audio
  (`AI_TRANSCRIPTION_OPENROUTER_MODEL`, default `google/gemini-2.5-flash`).
  Requirements and limits:
  - Only with the AI assistant on for WhatsApp, only for linked numbers, and
    only through Meta's Cloud API.
  - The audio is fetched from Meta, sent to that provider and not stored; the
    transcript is kept with the inbound message.
  - Notes over 3 MB (several minutes) are not transcribed. When a note cannot
    be transcribed for any reason, the bot asks the customer to type.
  - Each transcription counts against the AI budget, at an estimated cost
    (`AI_TRANSCRIPTION_USD_PER_MINUTE`, default 0.006; the length is
    estimated from the file size). `AI_TRANSCRIPTION_MODEL` (default
    `gpt-transcribe`) sets the model. Migration 015 adds the `transcribe`
    usage type.
- **The portal chat answers from the customer's account.** When the AI
  assistant answers on the portal by itself (assistant on, portal channel on,
  mode "auto-send", a provider selected), the customer portal's chat is now
  answered by the support conversation engine, the one behind the WhatsApp
  bot and the Conversations tab. It reads the customer's account and
  connection and answers in a few sentences, where the chat used to open a
  ticket on the first message and reply with a long letter asking for details
  the system already has. A ticket, with the transcript, is opened only when
  the chat is handed to staff, and the conversation appears under AI Support →
  Conversations. Every other configuration is unchanged: a ticket per chat,
  and a draft kept for staff review is never shown to the customer.
  Migration 014 adds `portal_chat_sessions.support_conversation_id`.
- **The WhatsApp bot understands what customers write.** With the AI
  assistant on for WhatsApp, a linked customer no longer has to pick numbers:
  - "cuánto debo", "mi factura" or "quiero cambiar la clave del wifi" reach
    the right answer or start the right step, and balance, plan and invoice
    answers are worded for the question. A greeting gets a conversational
    greeting; the numbered menu appears when the customer types MENÚ or was
    not understood twice.
  - Inside a step the customer can answer freely: "el de la oficina" picks a
    service, "mañana en la tarde" gives the day and time of a visit in one
    message, "sí, hazlo" confirms a Wi-Fi password reset and "mejor no"
    cancels it.
  - The model only chooses among things the bot already offers (a capability,
    one of the listed services, a date, yes or no) and each answer is checked.
    Amounts, dates and payment links always come from the system: a reworded
    answer that changes a number or a link is discarded and the standard text
    is sent. Numbers still work, and with the assistant off, over budget or
    failing the bot behaves as before.
- **Tappable options on WhatsApp** (Meta Cloud API): the menu and the choice
  of service are lists, and confirming a Wi-Fi reset, the day of a visit
  (tomorrow / the day after) and its time are buttons. A tap is read like the
  typed answer. If Meta refuses the interactive form, the same reply is sent
  as text.
- The AI panel on a ticket (triage suggestions and the AI summary) is readable
  in dark mode. The summary box had a fixed light background behind the dark
  theme's light text.
- **One live/test switch for the whole install.** `INSTALL_MODE` in the
  server's environment file is `live` by default, and a production install
  sets nothing. Only the developer's demo or maintenance server sets
  `INSTALL_MODE=test`. Everything with a sandbox side follows it, and nobody
  chooses a sandbox per organization or per record any more:
  - **Payments:** a Stripe gateway accepts only a secret key from the
    install's side (`sk_live_…` on a live install, `sk_test_…` on a test one),
    and a Stripe webhook event from the other side is refused. The "sandbox /
    production" choice on a Stripe gateway is gone; the server reads it from
    the key. Other providers keep the label.
  - **SAT invoices:** a live install stamps and cancels only through
    production PACs, a test install only through sandbox PACs. The "Fiscal
    environment" selector on PAC Providers and the environment choice on each
    PAC are removed; a PAC gets the install's environment when it is created.
    The simulator PAC exists only on a test install. An organization that was
    still set to sandbox stamps in production after this update, and needs an
    active production PAC to stamp at all; its sandbox PAC rows stay but are no
    longer used. A CFDI is still cancelled in the environment that stamped it.
    (The simulator PAC can now actually be created from the screen: its
    placeholder address used to be refused by the outbound-address check.)
  - **Web interface:** a test install shows a flashing "DEV MODE" badge beside
    the version at the top left, and a notice on Payment Gateways, PAC
    Providers and the billing pages.
  - WhatsApp is not affected: Meta's test number and a real number use the
    same kind of credentials.
- **Payment gateways have a "Test connection" button** (Stripe): it asks
  Stripe whether the stored key works, without moving money.
- The list of Stripe events to subscribe to, shown on the gateway, now
  includes `charge.dispute.closed`. Without it a lost dispute was never
  recorded.
- The verify token of the WhatsApp webhook handshake is no longer written to
  the app log or the nginx access log. Meta sends it as a query parameter and
  it was logged in clear. If you connected WhatsApp on 0.1.0-alpha.25, choose
  a new verify token after upgrading.

## 0.1.0-alpha.25 — 2026-11-20

- **The support chat's replies can be written by the AI.** When the AI
  assistant is on for the channel, the chat (the Conversations tab and the
  WhatsApp bot) words each answer with the organization's model, for the
  customer's actual message and the conversation so far. The rule-based
  answer stays the only source of facts, and it is what the customer gets
  whenever the assistant is off, over budget or fails. A hand-off to a person
  and a request to confirm an action are never reworded.
  The "mask personal data" switch applies here as it does to ticket replies:
  emails, phone numbers, IP and MAC addresses are sent as placeholders and
  restored in the reply.
- **WhatsApp can be connected from the app.** AI Support → Settings →
  WhatsApp holds the Meta Cloud API connection (phone number ID, access
  token, app secret, verify token), shows the webhook URL to give Meta and
  has a connection test. Install operator only; the secrets are stored
  encrypted and never shown again. Values set in the server environment keep
  working and are used wherever the screen is left empty.
- WhatsApp (Meta Cloud API) calls use Graph API v26.0 by default. The
  previous default, v21.0, stops working on 21 January 2027.

- **The AI chat uses the connected model to understand a message.** It
  classified every message by keyword only, so anything outside its word
  lists counted as unclear and two unclear messages sent the conversation to
  a person, even with a working provider. Keywords are still tried first; when
  they cannot place a message, the organization's provider is asked.

## 0.1.0-alpha.24 — 2026-11-20

- **One AI Support page.** The two AI menu items are now one, "AI Support",
  with four tabs: Conversations, Knowledge Base, Settings (general, providers,
  phrase library, forbidden terms) and Metrics, which also shows the reply
  assistant's activity. The old settings address opens the Settings tab.
  NOC AI Insights moved to its own page under Network.

## 0.1.0-alpha.23 — 2026-11-20

- **The Anthropic connection works with current Claude models.** The model
  list in AI Reply Assistant → Providers offers Claude Haiku 5.5, Sonnet 5.5
  and Opus 5.5 (any model id can still be typed). Replies are no longer cut
  off by the token limit on models that think before answering, a refusal or
  a cut-off answer is treated as a failure instead of being sent as a reply,
  and cost is recorded with the real input and output prices; it was recorded
  as $0 for every current model.

- **An escalated AI chat's ticket shows the conversation.** The ticket said
  only which conversation it came from, so the agent could not see what the
  customer had written without finding the chat on another page. The ticket
  description now includes the reason and the chat so far.
- The two AI menu items are renamed to say what they are: **AI Reply
  Assistant** (settings for the reply drafts agents get) and **AI Customer
  Chat** (the chatbot's conversations, knowledge base and metrics).

- **What's New shows the real release notes.** The panel read a fixed list
  of six entries that was never updated, so no release ever appeared in it.
  It now shows the notes of each release, newest first, from the same
  changelog the releases are written from.

## 0.1.0-alpha.22 — 2026-11-20

- **Dependency updates, three with security fixes.** nodemailer 10.6.0
  (recipient-domain validation gaps), `ws` 8.23.0 (remote memory-exhaustion
  denial of service) and `dompurify` 3.4.18 (sanitizer bypass), plus Node
  24.22.3, refreshed Redis and nginx images, certbot 5.10.0 and smaller
  library updates.

- **Record Payment no longer overwrites an amount you have started typing.**
  The dialog fills the amount with the client's open balance once the
  invoices load. If they arrived after typing had begun, the typed amount was
  replaced, and keystrokes still on their way were appended to the balance.
  The amount is now filled only while the field is empty. The end-to-end
  smoke test waited on the same race and failed intermittently; it now waits
  for the invoices before typing.

- Development and test tooling: Playwright 1.65.1 (library and the e2e
  container image together), vite 6.4.6, supertest 7.3.2 and
  `@testing-library/user-event` 14.6.10. Dependabot no longer opens a
  separate PR for the Playwright image, which could never pass on its own.

- **One unreachable device no longer slows SNMP polling for the rest.**
  Devices were polled in groups of ten, and each group waited for its slowest
  device, so a device that did not answer held up the nine beside it and
  every group behind them for its whole timeout: about thirty unreachable
  devices were enough to make a full cycle take five minutes. Every device
  now runs in its own slot (`SNMP_POLL_CONCURRENCY`, default 10) and its
  result is recorded as soon as it is known. In a local simulation of 200
  devices with 10 not answering, a cycle went from 100 seconds to 10.
- **A device's SNMP timeout and retry settings are applied.** The values in a
  device or device-type polling config were stored but never used; every
  device got 5 seconds and one retry.
- The default SNMPv3 user name for a v3 device with none set is `vigabssv3`.

- **Every internal name now uses the product name.** Cookies and browser
  storage keys, the default database name and user, the WireGuard hub
  interface (`wg-vigabss`) and firewall table (`vigabss_wg`), the names and
  comments written to managed routers (`vigabss-*`), metric names, the
  container user, the Grafana dashboard files and the raw Kubernetes resource
  names. The installer and deploy scripts no longer accept the earlier
  spellings of their settings, install path or command. Everyone is signed
  out once after upgrading. An install made from an earlier alpha also needs
  two one-time fixes by hand: rename the SSO group-mapping role column to
  `vigabss_role`, and rename the hub key files in the WireGuard key volume to
  `wg-vigabss.key` / `wg-vigabss.pub` (otherwise the hub generates a new key
  and NAS tunnels must be re-provisioned).

- **Sorting works on the Overdue invoice filter.** Clicking a column header
  while the Invoices list was filtered to Overdue did nothing; the list now
  sorts by the chosen column. The default is still longest overdue first.

## 0.1.0-alpha.21 — 2026-11-10

- **WireGuard full tunnels can carry IPv6.** With `WG_IPV6=true` in
  `.env.prod`, each full tunnel gets an IPv6 address next to its IPv4 one
  and reaches the IPv6 internet through the server. It is off by default.
  The server needs working IPv6 and Docker 27 or newer, and the first deploy
  after turning it on recreates the app's Docker network. A tunnel created
  before keeps working on IPv4 until its owner downloads the configuration
  or scans the QR code again. See docs/wireguard-setup.md.
## 0.1.0-alpha.20 — 2026-11-10

- **Change your own password.** A signed-in user had no place to change
  their password; only the forced change at first login and the reset link
  existed. There is now a **Change password** link under your name in the
  staff sidebar and in the header of the reseller, collector and carrier
  apps. It asks for the current password and the new one, then signs you out
  everywhere so you sign in again.
- **Stripe calls name their API version.** Every Stripe request now sends a
  fixed `Stripe-Version`, so a new Stripe account or a dashboard upgrade
  cannot change how the integration behaves. `STRIPE_API_VERSION` overrides
  it.
- **A Stripe payment is recorded with the method really used.** With cards
  and OXXO both offered at checkout, an OXXO payment used to be saved as a
  card payment, which put the wrong SAT forma de pago on the payment receipt
  (REP). The method is now read from the Stripe charge: credit card, debit
  card, OXXO or bank transfer.
- **The Helm chart is published to GitHub Container Registry.** Each version
  now has one tag and one GitHub release (`vX.Y.Z`). Before, the chart
  publisher also made a `vigabss-X.Y.Z` tag and release that held only the
  chart file. Install or upgrade with
  `helm install vigabss oci://ghcr.io/vothalvino/charts/vigabss --version X.Y.Z`
  (no `helm repo add`). The chart is signed with cosign like the image.

## 0.1.0-alpha.19 — 2026-11-09

- **Each reseller and collector has its own page.** The Resellers page
  used to put a "choose a reseller" drop-down on every tab, and forgot
  the choice when you switched tabs. It is now a list you can search (name,
  contact, city, email or phone) and filter by type and status. Each row
  shows the point's cash on hand against its limit and what it earns.
  Opening one shows its page, with a header that has its type, status,
  cash, and Edit, Suspend and Delete buttons. Its tabs work on that point
  with no picker: Summary (contact details, its numbers and its
  sub-resellers), Movements, Bags, Commissions, Statements, Allowed plans
  and Staff access. A collector has no Commissions or Allowed plans. A
  sub-reseller shows Summary and Staff access, with a link to the
  reseller whose account it uses. The open tab is kept in the address,
  so a link or a refresh returns to it.
- **Bags can be assigned straight to a reseller or collector.** A point's
  Bags tab and the Cash bags board have an "Assign bags" form. You can
  deliver the bags yourself (or the point picks them up at the office),
  which needs no carrier. Or you can send them with a carrier, and only the
  carriers that serve that point are offered. Before, bags could only be
  handed to a carrier, and the form was only on the Cash bags page. Returning
  a bag assigned with no carrier puts it back in stock.

## 0.1.0-alpha.18 — 2026-11-09

- **WireGuard tunnels connect and reach the internet.** The hub's firewall
  named ICMPv6 by a name the server image cannot look up, so the whole
  firewall was rejected: full-tunnel traffic had no route or address
  translation to the internet. Creating a tunnel also stopped at that error,
  so the new device was never added to the hub and could not connect. The
  firewall now installs, and a firewall problem no longer keeps a new tunnel
  off the hub. Full-tunnel configurations also name public DNS servers
  (`WG_CLIENT_DNS`, default 1.1.1.1 and 9.9.9.9), because the phone's own
  resolver is often on a private address the hub does not forward to.
  Download the configuration or QR code again after upgrading to get the DNS
  line.

## 0.1.0-alpha.17 — 2026-11-09

- **A WireGuard tunnel is only issued when it can work.** With the
  WireGuard hub turned off (Settings → WireGuard), the server's key is never
  loaded, but tunnels could still be created: their configuration had an
  empty server key, which phones reject when scanning the QR code ("invalid
  peer"), and they could not connect anyway. Creating a tunnel, rotating its
  keys and downloading its configuration or QR code are now refused while
  the hub is off or not ready, with the reason, and the tunnels page shows a
  warning and disables "Add tunnel". Tunnels created earlier work as soon as
  the hub is turned on: download the configuration or QR code again.
- **The password policy can be edited from Security & Access Control.** The
  page only showed five of its values, with no way to change them. It is now
  a form for all of them: minimum length, required uppercase, lowercase,
  numbers and symbols, repeated characters, how many old passwords cannot be
  reused, how often a new one is required, and how many wrong passwords lock
  a staff account and for how long. The API also refused nothing when a
  whole number was expected there (it took text or 9.5); it now answers
  "must be a whole number".
- **API token rate limits can be edited too.** The API tab only listed them.
  You can now add a limit for a token (picked by name), change it or turn it
  off: a burst per second and limits per minute, hour and day, with the
  defaults shown for empty fields.
- **Security & Access Control only shows what works.** The Network Security
  and Data Security tabs and the passkey list are gone: firewall rules, DDoS
  rules, blackhole routes, DNS blocklists, CPE scans, encryption keys, data
  masking, the TLS text and the secure deletion log were saved and listed
  but nothing ever applied them (the daily retention purge never wrote to
  that log). Their stored data is kept. The page now has two tabs: User
  security (password policy, admin IP allowlist, blocked IPs) and API
  security (token rate limits).
- **Every sign-in is in the audit log, and repeat offenders are blocked.**
  Staff and customer-portal sign-ins, good or bad, now appear in the audit
  log with their own action (for example "Staff sign-in failed", "Staff
  account locked", "Portal sign-in"), the IP and the browser, so you can
  filter them. Staff sessions keep the IP they signed in from. An IP with 20
  failed sign-ins within an hour is blocked from every sign-in page for 24
  hours; if it comes back, for 7 days, then 30. Office, private and server
  addresses are never blocked. The install operator can see the blocked
  IPs, block one by hand or lift a block under Security & Access Control →
  User security. The limits are set with `LOGIN_IP_BLOCK_*` in the
  environment.
- **The audit log's action filter lists every action.** It used to offer
  only a few fixed actions, so most entries (cash bags, CFDI, reseller
  statements and more) could not be picked and showed as a grey code. The
  filter now lists the actions that actually occur, grouped by category
  (Sign-in, Billing and SAT, Cash bags...), with readable names, and you
  can pick a whole category. The IP column shows the address where one
  was recorded.
- Migration 013 adds the blocked-IP list, its two permissions (admin) and
  an index for the audit log's action filter.
- **Customers can pay ahead, and their credit pays the next invoices.** A
  reseller or collector can take a payment from a customer who owes nothing,
  or more than what is owed: the extra is the customer's credit, shown on the
  receipt ("Saldo a favor"). Customers can also pay ahead online from the
  portal ("Pagar por adelantado" on the Payments page). Credit is now used
  on its own: when an invoice is created it is paid from the customer's
  credit right away (before it is stamped, so it is stamped as paid), and a
  daily check applies it before anyone is suspended. When staff create an
  invoice by hand, "Use the customer's credit" is ticked; untick it to keep
  the credit for later.
- Migration 012 adds the invoice's "use credit" setting.
- **Mi caja is simpler.** It opens with one figure, what the point must hand
  in to the company (or what the company owes it), the cash already in
  bags, and how far it is from its limit, with a button to fill a bag when
  it gets there. Below, three tabs: **Hoy** (today's payments; tap one for
  its receipt or to void it), **Movimientos** (every line of its account,
  grouped by day: + adds to what it owes, − lowers it) and **Estados de
  cuenta**. The daily "Cerrar caja" (counting the drawer) is gone from the
  reseller app, and so is the second "should have" total that read like
  the amount owed. In English the page is now "My cash".
- **A change to the proxy's settings now takes effect on update.** The
  bundled nginx kept running with the settings file it started with, so an
  update that changed them (such as the signing-link masking in alpha.16)
  did not reach it until the server restarted. `sudo redeploy` now notices a
  changed file, checks it, and restarts nginx; if the new file fails the
  check, nginx keeps running as it was and the update says so. On an
  install that uses the server's own nginx (host-nginx), copy the new
  `nginx/host-nginx.conf` into `/etc/nginx/conf.d/` by hand, as before.

## 0.1.0-alpha.16 — 2026-11-08

- **Signing links stay out of the logs.** The token of a remote signing link
  is what lets the customer sign, and the app's request log and the proxy's
  access log were recording it in full. Both now mask it (in the address and
  in the referer), and the signing page tells the browser not to send its
  address to anything it loads. Links sent before this update keep working
  until they expire; to be safe, revoke any live ones and send new ones.
- In the reseller app, listing the faults of a client outside the reseller's
  customers is now refused (404) like every other client lookup, instead of
  returning an empty list.
- **Manager.** A new built-in user group for whoever runs the operation: it
  can do everything an administrator does except change the organization's
  settings, create or edit staff users and their groups, and touch security
  and integrations (API tokens, webhooks, PAC, certificates, payment
  gateways). It can create reseller and carrier logins.
- **Cash bags go to a point when they leave the office.** Staff (admin,
  manager or super admin) now choose, when they hand bags to a carrier, the
  point they are for. The bags appear on that reseller's page right away
  ("En camino") and it can fill them as soon as it has them; the carrier
  only carries them, and its "Entregar" just confirms the delivery at that
  point. A bag for another point is refused.
- **The cash limit means "fill a bag", not "stop".** A reseller (or
  collector) is no longer refused the payment that takes it past its cash
  limit: the payment goes through in full. Once its cash reaches the limit,
  it has to fill a bag (or hand the cash in) before it can take the next
  one. The app says how much is left before the limit instead of "you can
  still collect".
- Migration 010 adds the Manager group and the point login permission.
- **Collectors ("Cobrador").** A new kind of point that only takes
  payments, like a corner store: created on the resellers page as "Tipo:
  Cobrador", with its own cash limit, cash box, bags and monthly statements.
  It cannot see the ISP's customers, their counts or prospects, and finds a
  customer only by the customer number. For each payment it keeps a fee set
  per collector, a fixed amount or a percentage; a voided payment gives the
  fee back. Its app has Inicio (its cash and fees), Cobrar, Mi caja and
  Bolsas. A reseller with no customers, prospects or sub-resellers can be
  turned into a collector.
- Migration 011 adds collectors, their fees and the collector user group.

## 0.1.0-alpha.15 — 2026-11-08

- **Reseller program, phase 5: statements (estados de cuenta).** Staff close
  a month (or any past period) of a reseller's cash in a statement, in the new
  "Estados de cuenta" tab of the reseller page: what it owed at the start,
  what it collected, voided, sealed in bags, kept as commission, handed in or
  was paid in the period, and what it owes at the end ("Debes entregar"), or
  what the ISP owes it ("Te debemos"). The figures always come from its
  movements, never typed in.
  - **Commissions are checked first.** Before a statement is drawn up, every
    paid invoice of the reseller's customers is checked against its
    commissions: a missing one is booked and one whose invoice is no longer
    paid is reversed. This also repairs the rare voided or SAT-cancelled
    invoice whose commission could not be reversed at the time. Staff can run
    the check on its own too.
  - **Draft, approved, settled.** A draft can be redone or discarded. Once
    approved it never changes: a movement posted later, such as a late
    reversal, goes in the next statement. Approving needs its own permission,
    so one person can prepare a statement and another approve it.
  - **Settling** records the transfer that squares the statement, with its
    bank reference: what the reseller handed in, or what the ISP paid it. If
    that money already moved some other way (in cash bags, for example), it
    can be marked settled without recording it again.
  - **PDF.** Staff and the reseller download each statement as a PDF. The
    reseller sees its approved and settled statements in Mi caja.
- Migration 008 adds the statements and their permissions.
- **Reportar falla.** In the reseller app, a client's page has a "Reportar
  falla" button: the reseller describes the problem and it becomes a ticket in
  the ISP's queue, marked as reported by that reseller. Staff are notified as
  for any new ticket; the customer is not. The reseller sees the status of
  what it reported.
- **The customer signs on its own phone.** Staff can send the customer of an
  installation in process a link (by email or SMS to the contact on file, or
  copy it to hand over) to read and sign the installation documents from its
  own phone. A reseller can ask the ISP to send it for its own customer, but
  never sees the link. The usual rules still apply: the installation
  authorization can be signed right away, the contract only once the
  technician's visit has started. The signature is recorded as the
  customer's own, with the link it came through. Links expire after 72 hours
  (`SIGNING_LINK_TTL_HOURS`) and a new one replaces the old.
- Migration 009 adds the signing links and the ticket's reseller.

## 0.1.0-alpha.14 — 2026-11-07

- **Reseller program, phase 4: resellers earn their commission.** When an
  invoice of a customer a *Punto de Venta* brought in is paid, the reseller
  earns its commission percentage of the invoice amount before IVA, whoever
  took the money: the reseller itself, the ISP's staff, an online payment or
  another reseller.
  - **The reseller keeps it from the cash it holds.** A "Comisión" line in
    its movements lowers what it owes the ISP ("Debes entregar") at once. If
    the invoice stops being paid (the payment is deleted, unapplied, moved or
    refunded, the collection is voided, a credit note is cancelled, or the
    invoice is voided, cancelled at SAT or deleted), a reversal line puts it
    back; paying the invoice again earns it again, never twice.
  - **Sub-resellers:** their customers earn the commission of the top-level
    reseller, at its rate and on its account.
  - **Only new payments count:** invoices paid before you upgrade (or, for
    an organization created later, before it was created) earn nothing, nor
    do imported invoices marked paid; there is no back-pay. An invoice's
    payment date can no longer be edited by hand.
  - **What does not earn:** an invoice in another currency than the
    organization's. An invoice settled by a credit note counts as paid and
    earns like any other.
  - **When the ISP owes the reseller** (its commissions are more than the
    cash it holds, "Te debemos"), staff record what they pay it as a payout
    in its movements, at most what is owed.
  - Staff see each commission (invoice, amount before IVA, rate, amount,
    earned or reversed) in the reseller's Commissions tab; the old approve
    step is gone. The reseller app shows the commission of the month, and
    "Te debemos" instead of "Debes entregar" when the ISP owes the reseller.
- **Fixes found on the way:** restoring a deleted payment can no longer mark
  a voided or cancelled invoice as paid; unapplying or moving a payment now
  updates the invoice's paid status in the same step; the reseller dashboard
  counts revenue by the day invoices were paid.
- Migration 007 adds the commission fields and the new movement types, and
  records the upgrade time as the start of commissions.

## 0.1.0-alpha.13 — 2026-11-07

- **Sealing a cash bag now takes the money off the reseller's account at
  once.** When a *Punto de Venta* seals a bag, the declared amount is
  removed from what it owes the ISP right away, with a "Bolsa sellada" line
  in its movements. The bag's cash is then shown apart, as waiting for the
  carrier or on its way, and no longer counts as the reseller's.
  - **Receiving a bag** only records a difference: if the counted cash
    matches what was declared nothing more is posted; a short bag raises
    what the reseller owes and an over bag lowers it.
  - **A lost bag is the ISP's loss.** Marking a sealed bag lost posts
    nothing, so the reseller does not owe the declared amount again.
  - Staff cannot record a "Bolsa sellada" line by hand.
- **Reseller drop-downs list every reseller.** The reseller pickers and
  filters in Resellers, Leads and Cash bags used to show only the first 100;
  they now load them all (up to 5,000, with a notice when there are more).
- Migration 006 adds the new ledger line and posts it for the bags that
  were already sealed or on their way when you upgrade.

## 0.1.0-alpha.12 — 2026-11-07

- **Reseller program, phase 3: cash bags and carriers.** Collected cash now
  travels from a *Punto de Venta* to the ISP in numbered bags.
  - **Bags:** staff register bags by serial, one at a time or as a range,
    and hand a batch to a carrier. Each bag moves through in stock, with a
    carrier, at a reseller, ready for pickup, on its way and received. Void
    and lost are also possible, and every step is recorded with who did it
    and when.
  - **Reseller (`/punto/bolsas`):** the reseller fills a bag, declares the
    amount and seals it. That cash leaves cash on hand, so the credit limit
    frees right away; the debt still counts it until the ISP receives the
    bag. When the limit is reached, Cobrar says to fill a bag. Received bags
    disappear from the reseller app.
  - **Carrier app (`/ruta`):** a new `carrier` login, made for phones, that
    sees only the resellers assigned to it. It drops off empty bags and
    picks up sealed ones, scanning the serial with the camera or typing it;
    the serial must match. A carrier never sees amounts, customers or other
    resellers, and its login can't open any other part of the system.
  - **Staff (`Bolsas de efectivo`):** a board of bags ready for pickup, on
    their way, received and with differences, plus a Carriers tab to create
    carrier logins and choose their resellers. On receipt staff enter the
    counted amount: the declared amount is booked as handed in, and any
    shortfall or overage is posted to the reseller as an adjustment. Each
    reseller also gets a Bolsas tab.
  - **Resellers** gain an address, city and map location, which their
    carriers see.
  - **Permissions:** `carrier_app.use`, `carrier_app.pickup`,
    `cash_bags.view`, `cash_bags.manage`, `cash_bags.receive`,
    `carriers.manage` and `reseller_app.bags`. Creating a carrier login also
    needs `users.create`.
  - **Mi caja** now shows whether the box is open or closed.
  - Migration 005 adds the bag, bag event and carrier assignment tables.

## 0.1.0-alpha.11 — 2026-11-07

- **Reseller app, phase 2: resellers collect cash.** A *Punto de Venta* can
  now take cash payments, up to a credit limit: the most collected cash it
  may hold before handing it in to the ISP.
  - **Cobrar:** the reseller's own customers, or any subscriber found by
    exact customer number or phone. A customer that isn't the reseller's own
    shows only a masked name. The payment pays the oldest invoices first,
    reconnects a suspended service and issues the payment complement (REP).
  - **Receipt:** printable on 58 or 80 mm paper, or shared by WhatsApp. It
    says the reseller collected on the ISP's behalf.
  - **Mi caja:** today's collections, a same-day void by the user who
    collected, and closing the cash box with the counted amount.
  - **Credit limit:** a default for every reseller in the organization
    settings (2000.00), which each reseller's form can override. Over the limit, the
    collection is refused and the app says how much can still be collected.
  - **Cash ledger:** what each reseller owes the ISP. Staff record the cash
    it hands in, and adjustments, in the reseller's new **Movimientos** tab.
    A sub-reseller's cash is booked on its top-level reseller.
  - **Payments** shows the reseller that collected a payment and can be
    filtered by it.
  - Restoring a deleted payment is now refused unless it was completed, and
    always for a collection a reseller voided.
  - The `/punto` header no longer cuts off the reseller's name.
  - Migration 004 adds the credit limit, the collecting reseller on payments
    and the cash ledger. Its rollback refuses to run once collections exist.

## 0.1.0-alpha.10 — 2026-11-07

- **Reseller accounts can manage their own passkeys again.** The reseller
  fence (0.1.0-alpha.9) blocked `/security-admin/webauthn`, although the
  reseller role keeps `webauthn.*`. It now allows exactly that path, which
  lists and revokes only the caller's own credentials. The rest of security
  admin stays blocked.

## 0.1.0-alpha.9 — 2026-11-07

- **Reseller app, phase 1: resellers can sign up customers.** A reseller is
  now a *Punto de Venta*: a commission agent who signs up neighbours, while
  the ISP converts, signs the contract and installs. A user bound to a
  reseller lands on **`/punto`**, a phone-first app in Spanish, English and
  Portuguese with four screens:
  - **Inicio:** counts of active, suspended and overdue clients, and open
    leads.
  - **Clientes:** the reseller's own customers, with balances and invoices.
  - **Nuevo cliente:** captures a lead with the plan, the tax details and the
    phone's location, and shows a coverage summary.
  - **Prospectos:** the reseller's leads.

  Leads appear in the ISP's lead inbox tagged with the reseller. Once a lead
  is converted, the customer shows in the reseller's list.
- **Admin:**
  - New and edit forms for resellers.
  - An **Allowed plans** tab; if no plans are selected, every active plan is
    allowed.
  - **Create login**, which creates a reseller user and binds it in one step.
  - The lead list shows the reseller and can be filtered by it.
  - Half-built tabs are hidden: plan prices, resources, billing entity,
    branding, and per-row commission approval.
- **Security:**
  - A reseller-bound account can only reach the reseller app, sign-in,
    two-factor and notifications. Every other API returns 403, whatever its
    permissions, and the staff WebSocket refuses it.
  - Bound users can no longer change commission, status or other ISP-owned
    reseller settings.
  - The reseller portal no longer returns full client and invoice rows
    (password and reset hashes, CURP, notes).
  - The coverage summary does not reveal network devices or coordinates.
- **Removed:** the reseller portal's suspend, cancel and create-client
  endpoints. They only changed a status field and left the subscriber online.
- **Migration 003:**
  - Adds `leads.reseller_id` and the `reseller_allowed_plans` table.
  - Grants `reseller_app.use` and `reseller_app.signup` to reseller_admin,
    and removes its reseller administration view grants.

## 0.1.0-alpha.8 — 2026-11-06

- **Signed copies are named after the contract and the signing date.** A
  downloaded activation contract is now `contrato-<contract>-<YYYY-MM-DD>.pdf`
  (`contract-…` outside Mexico) instead of `document-<id>.pdf`. The date is
  the signing day in Mexico City time for MX organizations, UTC otherwise.
  Other documents on the same contract are prefixed with their kind (for
  example `acuse-servicio-contrato-…`), so they do not share a name. A
  document without a contract uses its own number. Staff and portal
  downloads both use the server's name.

## 0.1.0-alpha.7 — 2026-11-06

- **Signed contracts stay reachable after activation.** The signed-document
  View and Download were only on the activation card, which disappears once a
  contract is active. The contract page now has a **Signed documents** tab at
  every status, and the customer's **Documents** tab lists the signed
  contracts and documents across all of their contracts, each with View and
  Download PDF. Both need the `signed_documents.view` permission.

## 0.1.0-alpha.6 — 2026-11-06

- **Signed documents can be read and downloaded again.** Once signed, an
  activation contract (or service acknowledgment, or installation
  authorization) only showed "Signed by <name>". Staff now open it from the
  contract or work order (**View**: the text exactly as signed, the signature,
  signer, date, signing IP, environment, registered contract and whether the
  stored evidence still verifies) and download a PDF copy. Subscribers get a
  **Documents** page in the portal with their own signed documents and a PDF
  copy of each (`GET /portal/documents`, `/portal/documents/{id}`,
  `/portal/documents/{id}/pdf`; staff: `GET /signed-documents/{id}/pdf`).

## 0.1.0-alpha.5 — 2026-11-06

- **Contract activation is a guided page.** A step tracker (schedule visit,
  test connection, customer signs, finish visit, activate) and one "Next:"
  sentence lead the card; only the current step shows its controls, finished
  steps fold into a summary, and locked steps say what unlocks them. While the
  test line is switching off it says when the visit can be finished and why,
  instead of claiming temporary internet is still on and offering the speed
  test again (#108).
- **The Helm chart is named `vigabss`.** It carried a different name, so every
  release published a chart release under that name. The chart now lives in
  `charts/vigabss`; the docs install it as `helm install vigabss vigabss/vigabss`
  into the `vigabss` namespace, with `vigabss` database defaults.
- **Prometheus alerts can fire.** The alert rules selected a different job name
  while the docs configure the scrape job as `vigabss`, so no rule matched any
  series; both rule files now select `vigabss`, and a test keeps them aligned.
- **The Resellers page shows write actions only to users who may use them.**
  A reseller user saw Suspend, Delete, Approve and Remove buttons on the
  reseller list, plan price, commission and IP pool tabs that could only answer
  403; each now requires the permission its route checks (#106).

## 0.1.0-alpha.4 — 2026-11-06

Fixes from testing the customer and reseller portals on a live install.

- **Security: reseller users no longer see or change ISP-wide security
  settings.** Migration 002 (the first after the baseline) removes nine
  permissions the `reseller_admin` group had held since before reseller
  scoping existed, including adding admin IP allowlist entries — enough to
  lock the ISP's administrators out of admin pages. Reseller users keep their
  reseller-scoped access and their own passkeys.
- **Pages load after an update.** A tab opened before a deploy asked for the
  old page files and got the app's HTML back (cached for a year), so pages
  such as Payments did not load. Missing files are now a plain 404, and the
  app reloads once into the new version.
- **Users without operations access land on a page they can use.** A reseller
  user opened on the Operations Overview, every tile refused; they now start
  on Resellers.
- **CI runs the full unit test suites on pull requests**, not only after merge.

## 0.1.0-alpha.3 — 2026-11-06

Fixes found by testing 0.1.0-alpha.2 on a live install.

- **Suspending a contract no longer reports success when nothing happened.**
  A pending contract, or a suspension-exempt client, now gets a 422 that says
  why, instead of `status: suspended` while the subscriber stays online.
- **The update banner follows the install's channel.** A release-channel
  install (the default) compares against the newest `v*` release, not the
  head of `main`, so a merge no longer shows a phantom update.
  `VIGABSS_CHANNEL` now reaches the app container.
- **New clients take their organization's locale.** In an MX organization,
  clients created from the API, the form, the reseller portal or CSV import
  are MX unless another locale is chosen, so they get the MX rules
  (border-region IVA, CFDI).
- **The API spec lists only endpoints that exist.** 21 documented operations
  were not served; a test now walks the router and fails on any such entry.

## 0.1.0-alpha.2 — 2026-11-06

Fixes found on the first real install of 0.1.0-alpha.1. Install this release
instead; alpha.1 cannot complete a fresh install.

- **Fresh installs no longer stop before migrating.** The pre-migration backup
  looked up isolated tenants on an empty database (`ER_NO_SUCH_TABLE`).
- **The SNMP trap listener starts, and `/health/ready` passes.** Its schema
  check looked for migration 459, which is part of the release baseline now.
- **`redeploy <tag>` rollbacks work again.** The guard checked for the 459/460
  migration files; it now requires a release that contains the baseline.
- **Helm chart releases publish without manual help** (chart-releaser now has
  a git identity).

## 0.1.0-alpha.1 — 2026-11-05

The first tagged release, and the first one installs follow by default
(`VIGABSS_CHANNEL=release`). It is an **alpha**: everything below is built and
covered by automated tests, but most items on
[the pre-launch checklist](docs/pre-launch-test-checklist.md) have not yet run
against real hardware or providers — PAC stamping, Stripe/Conekta payments and
refunds, and RADIUS accounting from a real NAS among them. Treat it as ready
for a pilot, not for production billing.

### Installing

- Fresh installs only: `install.sh` (Docker Compose) or the Helm chart
  (`charts/vigabss`). The release image is
  `ghcr.io/vothalvino/vigabss:0.1.0-alpha.1`, multi-arch (amd64 and arm64)
  and signed with Cosign; `redeploy` verifies the signature.
- The database is built from one migration, `001_baseline.sql`: the 525
  development migrations were squashed into it, after CI proved it produces an
  identical database on MySQL 8.4 and MariaDB 10.6. A database created from the
  development history is refused with an explanation; recreate it.

### Notable changes since development began

- **Security and tenancy.** Every API route requires sign-in unless reviewed as
  public, a real-database sweep checks every route against cross-organization
  access as both a Mexican and a global organization, and every write route
  answers bad input with a 4xx. The API is served only under `/api/v1`.
- **Collectors.** FreeRADIUS accounting and PPPoE events authenticate with
  single-scope organization API tokens only; accounting runs on its own
  database pool and is counted on `/metrics`.
- **Billing and Mexico.** Factura global, late fees on the unpaid share,
  provider refunds that flag a live REP, frozen cash-reconciliation sessions,
  CFDI sandbox/production environments, and IPv6 in the legal IP-attribution
  lookup and government requests.
- **Operations.** Background CSV imports, a payment problems page, queue and
  RADIUS monitoring, firmware installs confirmed by the CPE, the container
  running as uid 10001, opt-in egress network policy, and a blocking DAST scan.
- **Fixes found by the pre-release cleanup.** Four tables declared no
  collation; 17 shipped SNMP profiles could be claimed by one tenant; on
  MariaDB, editing a speed test rewrote when it was measured.
- Scheduled-task locks use their own connection pool, so a burst of due tasks
  can no longer deadlock the API (#51). Database pools fail fast with
  `503 DB_POOL_EXHAUSTED` instead of hanging, and report their usage on
  `/metrics`. Billing, payment gateway and PAC failures are counted and
  alerted.
