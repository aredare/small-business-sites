# Small Business Sites

> Status: first demo built. One site, for an invented bike repair shop, runs
> on sample data. Owner alerts, saved storage and deployment are still
> planned.

Interactive websites for local small businesses. Each site does one job a
static page can't, such as taking a booking, quoting a price, or answering a
common question.

## Who it's for

Owners of local small businesses, such as cafés, salons and repair shops,
whose web presence is a static page or a social media profile.

## What's built

### Lantern Bike Works: a repair price and a drop-off request

Lantern Bike Works is an invented bike repair shop in Chicago. Its name,
phone number, email, prices and sample requests are all made up. Its domain
ends in `.example`. Its phone number is in the 555-01xx range, which is
reserved for fiction.

The site tells a customer what a repair will cost before they call:

1. The customer picks a tune-up, single repairs and rush service. The
   estimate updates with each pick.
2. The customer picks a drop-off day and sends a request with their name,
   phone or email, and bike.
3. The owner sees the request on the owner page, at `/owner`, with the
   repairs and the estimate.

For example, a basic tune-up ($75), a flat fix on both wheels (2 × $20) and
rush service ($30) come to $145. The basic tune-up includes a brake
adjustment, so a customer who also picks that repair sees it listed as
"Included" at $0.

The page shows the estimate as the customer picks. The server then computes
the total it stores, and it ignores any price the browser sends. Both use
the same price module, `sites/lantern-bike-works/public/quote.js`, so the
two totals always match.

### The shared starter

The next business's site reuses the `starter/` folder. It holds:

- a web server built on Node's own modules, with no packages to install
- a password check for owner pages
- base styles designed for phones first

Each site adds its own folder under `sites/` with its data, pages and
routes.

## Run it

You need Node.js 20 or later. There's nothing to install and no keys to
set. This command runs in PowerShell or bash:

```
npm start
```

Open http://localhost:3000 for the customer page and
http://localhost:3000/owner for the owner page.

To run the tests, which also run in either shell:

```
npm test
```

### Settings

| Variable | What it does | Default |
|---|---|---|
| `OWNER_PASSWORD` | Locks the owner page. The browser asks for the password, and any user name works. | Not set: the owner page is open (demo mode) |
| `PORT` | The port the server listens on | `3000` |
| `HOST` | The address the server listens on | `127.0.0.1` |

For example, to lock the owner page and use port 4000:

```powershell
$env:OWNER_PASSWORD = "choose-a-password"; $env:PORT = "4000"; npm start
```

```bash
OWNER_PASSWORD=choose-a-password PORT=4000 npm start
```

## Run it on Replit

The `.replit` file runs `npm start` and makes the server listen on all
addresses, which Replit needs. This repo isn't deployed yet, because
deploying needs a Replit account.

1. In Replit, import this GitHub repo.
2. Select **Run**.
3. Before you share the URL, add `OWNER_PASSWORD` under **Secrets**.

## How it's laid out

```
starter/
  server.js                    static files, JSON bodies, owner password
  public/base.css              shared styles, phone first
sites/lantern-bike-works/
  public/shop.json             shop details and price list (invented)
  public/quote.js              price math, used by the page and the server
  public/index.html, main.js   the customer page
  owner.html, public/owner.js  the owner page
  requests.js                  checks a request and keeps requests in memory
  server.js                    the site's routes
tests/                         run with node --test, no packages
docs/superpowers/specs/        the design for this milestone
```

## Still planned

- A text or email alert to the owner for each request, switched on by an
  API key
- Saved storage, so requests survive a restart
- Deployment on Replit with the business's own domain
- More businesses, each with one job, such as a booking or a menu that
  stays current

## Known limits

- Requests live in memory, so a restart clears them. On Replit, an
  autoscale deployment stops when idle, so use an always-on deployment
  (Reserved VM) for a demo until saved storage is built.
- The server keeps the newest 500 requests. It doesn't limit how often one
  visitor can send a request.
- The `.replit` file hasn't been tested on Replit yet.

## Stack

Node.js 20 or later, with no packages. Replit for building and hosting.

## License

MIT. See [LICENSE](LICENSE).
