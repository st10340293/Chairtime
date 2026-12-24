---
version: 1
slug: "public-book-html"
primary_target: "public/book.html"
related_targets: ["public/owner.html","public/manage.html"]
---

# Surface brief: all pages, per-shop trade styles

Scope: replace the visual world. Mode: operate (owner dashboard, booking flow, manage page).
Audience: owners of barbershops, hair salons, nail shops, makeup artists in South Africa; their clients on phones.
Job: shop picks a style at sign-up; booking page, ticket, manage page and dashboard all wear it.
Constraints: no build step, strict CSP (no inline style or script, same-origin assets only), phones in sun, 44px targets, reduced motion, rand pricing.
Roll: degraded (offline). Brief pins four trade worlds; assignment 7 (vanity mirror bulbs) binds the makeup pack.

## Direction contract

THESIS: A booking page that looks like the shop it belongs to. Refuses one beige template for every trade.
OWN-WORLD: Barber = SA hand-painted shop sign (yellow board, black ink, red/white stripe, signage caps). Salon = shweshwe print (indigo, white printed pattern, glossy contrast serif). Nails = polish swatch wall (candy colours, chunky round type, nail-shaped slots). Makeup = vanity mirror (plum, champagne, deco caps, bulb row).
STORY: Client sees the shop's own world, trusts it, books in under a minute. Owner picks the look at sign-up and sees it applied live.
FIRST VIEWPORT: Shop name set large in the pack's display face over the pack's signature band, phone link, then service choices. Primary action is the service choice, then time.
FORM: Operate shell stays standard (tabs, forms, lists); worlds lend type, palette, density, one signature move each. seed:7cddde1fb365021d
FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
