# Design: shared starter and a repair-quote site for an invented bike shop

First milestone, 2026-11-30.

## Intent

The README promises sites that each do one job a static page can't: a
booking, a price quote, or a menu that stays current. This milestone builds
the price quote for one invented business.

**Lantern Bike Works** is an invented one-person bike repair shop in
Chicago. Its customers ask "how much to fix this?" by phone, and the owner
answers between repairs. The site answers that question on the customer's
phone and turns the answer into a drop-off request the owner can act on.

## Goals

- A visitor on a phone picks repairs, sees the total update as they pick,
  and sends a drop-off request in under a minute.
- The owner sees each request with the bike, the repairs, the total and the
  drop-off day.
- It runs from a fresh clone with `npm start` and `npm test`, with no
  install and no keys.
- A shared starter that the next business's site reuses.

## Non-goals

- Email or text alerts to the owner
- Saved storage. Requests live in memory and reset on restart.
- Deployment. That needs a Replit account.
- Online payment, accounts, or a booking calendar

## Anti-goals

- Claims that read as real: the shop, its prices and its requests are
  labelled as invented. The domain ends in `.example`. The phone number is
  in the 555-01xx range, which is reserved for fiction.
- A price the server didn't compute. The browser shows a live total, but
  the server recomputes every total from the price list. It never stores a
  price sent by the browser.

## Approaches

| Approach | Trade-off | Decision |
|---|---|---|
| Plain Node with no dependencies, plain HTML and JavaScript | Runs from a fresh clone with no install. We write a small static file server. | Chosen |
| Static page, with a form service (such as Formspree) for requests | No server, but receiving requests needs an account and a key | Rejected |
| Framework (Next.js, or Express with React) | Familiar, but needs an install and a build step for one page | Rejected |

## Design

- `starter/` holds the parts every site reuses:
  - a static file server that refuses paths outside the site's folder
  - a JSON body reader with a size limit
  - an optional password check for owner pages (HTTP Basic auth, on when
    `OWNER_PASSWORD` is set)
  - base CSS for phones first
- `sites/lantern-bike-works/` holds the site:
  - `public/prices.json`: tune-up tiers, single repairs and a rush fee
  - `public/quote.js`: one pure module for the price math. The page and
    the server both import it, so the total on screen and the stored total
    come from the same code.
  - the customer page and the owner page
  - `server.js`: the request routes and the in-memory store, which starts
    with invented sample requests
- Rules the quote applies:
  - Pick at most one tune-up and any number of single repairs. Some
    repairs can be picked twice, such as a flat fix for each wheel.
  - A tune-up can include a single repair. The quote then shows that
    repair as "Included" at $0.
  - Rush service adds a flat fee and makes the bike ready the next day.
- The drop-off day must be a day the shop is open, within the next two
  weeks, in Chicago time.
- `.replit` runs `npm start` and binds to `0.0.0.0`. Locally the server
  binds to `127.0.0.1`.

## Left to the builder

The page layout and copy, the exact sample requests, and the request
limits (field lengths, how many requests the store keeps).
