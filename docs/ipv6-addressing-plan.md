# IPv6 addressing plan

A worked plan for dividing one IPv6 `/32` among sites and the five client
types, and how to enter it in VigaBSS. It is a suggestion, not a rule: VigaBSS
accepts any layout. All examples use the documentation prefix `2001:db8::/32`;
replace it with your own.

## Rules of the plan

1. **Cut only on 4-bit boundaries** (`/36`, `/40`, `/44`, `/48`, `/56`, `/64`).
   Each step is then one hex digit, so a prefix can be read by eye in a log,
   and reverse DNS zones line up.
2. **Size by client type.**

   | Client type | Block per client | How it is given |
   | :--- | :---: | :--- |
   | Home | `/56` | Dynamic, from the site's pool |
   | Business | `/56` | Fixed, from the site's pool |
   | Company | `/48` | Fixed, from a regional pool |
   | Government | `/48` | Fixed, from a regional pool |
   | Wholesale | `/44` | Fixed, routed to the partner |

3. **Keep the link and the client's network apart.** The `/64` on the
   subscriber's WAN link comes from a different range than the block delegated
   to their router.

## Top level: sixteen `/36` blocks

| Block | Use |
| :--- | :--- |
| `2001:db8:0000::/36` | Core: router loopbacks, backbone links, servers, DNS |
| `2001:db8:1000::/36` to `d000::/36` | Regions 1 to 13 |
| `2001:db8:e000::/36` | Reserve |
| `2001:db8:f000::/36` | Wholesale: one `/44` per partner |

## Inside a region (`/36`)

| Block | Use |
| :--- | :--- |
| `2001:db8:1000::/44` to `1df0::/44` | One `/44` per site (224 sites) |
| `2001:db8:1e00::/40` | Company clients of the region, one `/48` each |
| `2001:db8:1f00::/40` | Government clients of the region, one `/48` each |

Company and Government blocks belong to the region, not to a site, so such a
client can move between sites of the region and keep its addresses. Home and
Business clients take a new block when they move to another site.

## Inside a site (`/44`, sixteen `/48` slices)

Each client type gets one unbroken block, so it is one pool in VigaBSS.

| Slices | Block (site `1000::/44`) | Use | Clients |
| :---: | :--- | :--- | :---: |
| `0` | `2001:db8:1000::/48` | Site equipment and WAN link `/64`s | — |
| `1` | `2001:db8:1001::/48` | Reserve | 256 |
| `2`–`3` | `2001:db8:1002::/47` | Business, `/56` each | 512 |
| `4`–`7` | `2001:db8:1004::/46` | Home on wireless, `/56` each | 1,024 |
| `8`–`f` | `2001:db8:1008::/45` | Home on fibre, `/56` each | 2,048 |

A site that outgrows this takes a second `/44` next to the first.

## Entering it in VigaBSS

For a site, use **Network → IP Pools → Pools for a site**: choose the site,
enter its `/44`, and the three pools of the table above are created for you.

To create a pool by hand (regional and wholesale pools, or a different
layout), use **New pool** and set:

| Field | Value |
| :--- | :--- |
| IP version | 6 |
| Network and mask | The block from the tables above |
| Site | The site the pool serves (leave empty for regional and wholesale pools) |
| Client type served | Home, Business, Company, Government or Wholesale |
| Access technology | Wireless, fibre or both |
| Size handed to each client | `/56`, `/48` or `/44`, as in the rules above |

A site therefore has three IPv6 pools (Business, Home wireless, Home fibre),
a region has two (Company, Government), and there is one Wholesale pool.

**How a pool is chosen.** A new PPPoE contract takes its pools by these
rules, in order:

1. Only pools of the contract's technology, or pools that serve both.
2. Only pools set aside for the client's type, or mixed pools. A pool set
   aside for another type is never used.
3. A pool for exactly the client's type comes before a mixed one.
4. A pool at the contract's site comes before the others.
5. Then a pool for exactly the contract's technology, then the oldest pool.

The same rules pick the IPv4 pool. Set the client type on the lead or client
before creating the contract.

**Shared and dedicated plans.** Each plan is shared or dedicated (**Kind of
service** on the plan form). A Company or Government client on a shared plan
is served from the Business pool and gets a `/56` like any small business. On
a dedicated plan it is served from the pool for its own type. A Wholesale
client can only be put on a dedicated plan.

**Fixed blocks.** A Company, Government or Wholesale contract on a dedicated
dual-stack plan reserves the next free block of its pool (`/48` or `/44`) when
it is created. The block is recorded against the contract, shown on the
contract page and on the IP address overview, and sent by RADIUS as the
client's fixed block. For any other case, open the pool and use **Assign
next**, or enter the delegated prefix on the client's RADIUS account. Reverse
DNS names are kept under **PTR Records**.

**Checks.** **Network → IPv6 Management** splits a block into equal parts and
lists pools that overlap.

## IPv4 alongside

| Client type | IPv4 |
| :--- | :--- |
| Home | Shared address (CGNAT, `100.64.0.0/10`) |
| Business | Shared address, or a fixed public address as a plan add-on |
| Company, Government | Fixed public address or routed subnet |
| Wholesale | Routed public block |

Give each IPv4 pool the same client type and site as its IPv6 partner, and
the rules above keep the two in step.
