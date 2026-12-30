// Lantern Bike Works: an invented bike repair shop. Customers get a repair
// quote and send a drop-off request; the owner sees the requests.
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createSiteServer,
  readJson,
  sendJson,
  sendFile,
  ownerAllowed,
  HttpError,
} from '../../starter/server.js';
import { todayIn, dropOffDays } from './public/quote.js';
import { validateRequest, createRequestStore, RequestError } from './requests.js';
import { suggestRepairs, claudeClientFromEnv, SuggestError, MODEL } from './suggest.js';

const SITE_DIR = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC_DIR = path.join(SITE_DIR, 'public');
// Outside public/, so it is reachable only through the password check.
const OWNER_PAGE = path.join(SITE_DIR, 'owner.html');
// Requests live in memory. The cap stops a flood of requests filling it.
const MAX_STORED_REQUESTS = 500;
const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '127.0.0.1';
const HOUR_MS = 60 * 60 * 1000;

const shop = JSON.parse(readFileSync(path.join(PUBLIC_DIR, 'shop.json'), 'utf8'));

// Invented requests, so the owner page has something to show on first run.
function addSampleRequests(store, now) {
  const days = dropOffDays(shop, todayIn(shop.timeZone, now));
  const samples = [
    {
      hoursAgo: 26,
      name: 'Priya S.',
      email: 'priya@example.com',
      bike: "Kids' 20-inch bike",
      notes: 'Both tires keep going flat.',
      dropOffDate: days[2],
      selection: { tuneUp: null, repairs: { 'flat-fix': 2 }, rush: false },
    },
    {
      hoursAgo: 5,
      name: 'Alex M.',
      phone: '312-555-0181',
      bike: 'Black single-speed',
      notes: 'Brakes squeal. Need it for work.',
      dropOffDate: days[1],
      selection: { tuneUp: null, repairs: { 'brake-pads': 2, chain: 1 }, rush: true },
    },
    {
      hoursAgo: 2,
      name: 'Jordan P.',
      phone: '312-555-0123',
      bike: 'Green commuter bike with a basket',
      notes: '',
      dropOffDate: days[0],
      selection: { tuneUp: 'full-tune-up', repairs: { 'flat-fix': 1, 'wheel-true': 1 }, rush: false },
    },
  ];
  for (const { hoursAgo, ...body } of samples) {
    const clean = validateRequest(shop, body, todayIn(shop.timeZone, now));
    const receivedAt = new Date(now.getTime() - hoursAgo * HOUR_MS).toISOString();
    store.add({ sample: true, receivedAt, ...clean });
  }
}

// claude: an Anthropic client for repair suggestions, or null to use keywords.
export function createApp({ ownerPassword = '', now = () => new Date(), claude = null } = {}) {
  const store = createRequestStore(MAX_STORED_REQUESTS);
  addSampleRequests(store, now());

  return createSiteServer({
    publicDir: PUBLIC_DIR,
    routes: {
      'POST /api/suggest': async (req, res) => {
        const body = await readJson(req);
        let suggestion;
        try {
          suggestion = await suggestRepairs(shop, body?.text, { client: claude });
        } catch (err) {
          if (err instanceof SuggestError) throw new HttpError(400, err.message, { describe: err.message });
          throw err;
        }
        sendJson(res, 200, suggestion);
      },
      'POST /api/requests': async (req, res) => {
        const body = await readJson(req);
        let clean;
        try {
          clean = validateRequest(shop, body, todayIn(shop.timeZone, now()));
        } catch (err) {
          if (err instanceof RequestError) throw new HttpError(400, err.message, err.fields);
          throw err;
        }
        sendJson(res, 201, store.add({ receivedAt: now().toISOString(), ...clean }));
      },
      'GET /api/requests': (req, res) => {
        if (!ownerAllowed(req, res, ownerPassword)) return;
        sendJson(res, 200, { locked: Boolean(ownerPassword), requests: store.list() });
      },
      'GET /owner': async (req, res) => {
        if (!ownerAllowed(req, res, ownerPassword)) return;
        await sendFile(res, OWNER_PAGE);
      },
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const host = process.env.HOST || DEFAULT_HOST;
  const ownerPassword = process.env.OWNER_PASSWORD ?? '';
  const claude = await claudeClientFromEnv();
  createApp({ ownerPassword, claude }).listen(port, host, () => {
    console.log(`${shop.name} (an invented business) is running at http://localhost:${port}`);
    console.log(`Owner page: http://localhost:${port}/owner`);
    console.log(
      claude
        ? `Repair suggestions: Claude (${MODEL}).`
        : 'Repair suggestions: keyword matching. Set ANTHROPIC_API_KEY to use Claude.',
    );
    console.log(
      ownerPassword
        ? 'The owner page is locked with OWNER_PASSWORD.'
        : 'The owner page is open (demo mode). Set OWNER_PASSWORD to lock it.',
    );
  });
}
