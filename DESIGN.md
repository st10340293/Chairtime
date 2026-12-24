# Design

Neutral base in `public/app.css` (tokens on `:root`). Each shop style overrides tokens via `html[data-style=...]` in `public/themes.css`. No style set (owner login, unknown shop) gives the neutral base.

Principles, from looking at real barber, salon, nail and makeup sites: calm, one accent colour, lots of space, photos do the talking. Each shop adds a cover photo and logo (Look tab); without them the page shows a soft colour and the shop's initials.

Body font for all: Hanken Grotesk.

- Barber: dark leather `#14120f`, brass `#d4a24c`, Oswald capitals, 6px corners.
- Salon: ivory `#f7f3ec`, clay `#8a4b32`, Cormorant Garamond headings, 4px corners.
- Nails: blush `#fdf5f3`, berry `#a62c5b`, Outfit, pill slots and buttons, a pastel polish dot per service.
- Makeup: paper white `#fbf9f6`, black ink, Josefin Sans spaced capitals, square corners, gold hairlines.

Rules: body text 4.5:1, borders 3:1. Strict CSP (images are same-origin routes, no inline styles). Photos are centre-cropped and shrunk in the browser before upload (cover 1280x720, logo 256x256 JPEG). Reduced motion respected, 44px tap targets.

## House look (landing, login, sign up)
Paper `#f4efe6`, deep green `#1f4d3a`, Cormorant Garamond headings, Hanken Grotesk body. These are the base tokens on `:root` in `app.css`, so any page without a shop style uses them. Landing sections: hero with two real screenshots of example booking pages, four trades (illustrations), services as a numbered list, how it works, about us, call to action. Login and sign up are a split layout: green art panel with the four illustrations, plain form on paper.
