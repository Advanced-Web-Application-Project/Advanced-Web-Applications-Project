# Customer navigation and booking continuity

Customer navigation keeps the current visit usable during healthy session checks.
It reuses the existing customer session, owner reads and same-tab checkout draft;
it adds no allocation, payment, database or browser-storage contract.

## Session and private data

Focus, visibility, pageshow and the existing one-minute timer request a quiet
session check. Overlapping background checks are coalesced. A successful response
with the same user, email, absolute expiry and CSRF keeps the existing session
object, so headers, categories and payment views do not disappear or remount.

Initial checks, explicit authorization recovery and the absolute session deadline
remain hard checks. The deadline timer also runs in hidden tabs; browser timer
throttling can delay execution, while the server always enforces actual expiry.
401, failed session verification and replacement identities remove the old private
view. A changed session cannot accept a late list, receipt or payment response from
the previous account. Server authorization remains mandatory for every action;
a successful background check never submits or retries a write.

## My bookings

Successful session verification quietly re-reads the number of booking pages the
customer already requested, following fresh server cursors. Existing rows stay
visible until the complete window is available. This keeps the loaded page count
instead of returning to the first page when newer records arrive. Each request remains bounded by the existing
20-record owner API; refreshing several loaded pages requires several reads.
Errors retain already-loaded rows and offer an explicit Retry bookings action.

The selected receipt remains open while its authorized details refresh. It gains
focus only when explicitly opened or retried, not on every response. Returning to
the list restores the opener's focus. Updating a receipt does not remount its
payment component or restart the receipt's server-based expiry clock. Receipt read
failure replaces stale action controls with an explicit retry.

Signed-out `/bookings` and `/reservations` explain how to sign in and return to the
requested page. Guest purchases remain behind their private receipts. Empty owner
history links to browsing. Routine Refresh bookings and recovered-selector Refresh
buttons are removed; error retries, seat availability, quote review and payment
recovery controls remain meaningful explicit actions.

## Scroll, focus and links

The layout keeps at most 100 history-entry positions in memory. Browser Back and
Forward restore the saved position after asynchronous page content loads, with a
five-second bound. Returning to the catalogue restores the previously opened film
link's focus when it still exists. Scrolling, touching or using the keyboard stops
pending restoration so it cannot fight a new user action.

Changing a date or search query on the same page preserves input focus and scroll.
New page navigation starts at the top without automatically focusing `main` or
decorative headings. Initial page load and background updates also leave focus
alone. Explicit Skip to content still targets the focusable main landmark.
Film-back and checkout-resume
controls use button styling while retaining link semantics.

Only positions and public film focus keys are remembered. No URL, contact, proof,
password or checkout state is written to history state or browser storage. The
existing checkout workspace still retains drafts across same-tab account detours.
Full reload loses that draft and never replays an allocation; owned bookings can
be recovered through My bookings with their original stored deadline and price.

## Acceptance

13 December 2026: 33 unit/transport and 161 component tests passed, with no
failures or skips. Lint (zero warnings), formatting and production build passed.
Ten real local Playwright checks passed with no browser page errors.

Automated checks cover quiet/hard session behavior, request coalescing, absolute
expiry, private identity replacement, late replies, loaded pages, receipt focus,
error recovery and history/filter navigation. Run the existing customer scripts:

```bash
cd frontend
npm run lint
npm run format:check
npm test
npm run build
```

Real local headless Playwright checks use the built customer app, existing SPA
gateway, real Express and a generated PostgreSQL fixture. They cover slow session
responses, actual tab return, account replacement/revocation, catalogue Back,
keyboard links, same-tab category/contact recovery and an owned unpaid purchase
hold followed by reload, My bookings and receipt. Desktop and 390px layouts are
checked. See [sanitized evidence](../database/verification/customer-navigation.json).

These are local results. No external Stripe payment, email delivery, deployed
customer workflow, film import or retained/shared data change is certified here.
