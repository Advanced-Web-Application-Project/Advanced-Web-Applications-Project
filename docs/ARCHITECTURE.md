# RIO — Current Architecture

RIO is a feature-based monorepo for a cinema reservation system. It contains
two React applications, one Express API, PostgreSQL migrations, and deployment
artifacts for Rahti.

## System overview

```mermaid
flowchart LR
    customer["Customer browser"]
    staff["Staff browser"]

    subgraph rahti["Rahti deployment"]
        customerApp["Customer frontend\nReact + Vite\nNginx on 8080"]
        staffApp["Staff frontend\nReact + Vite\nNginx on 8080"]
        api["Express backend\nNode.js 22\nHTTP on 3000"]
    end

    subgraph backend["Backend features"]
        public["Cinemas, films,\nscreenings and seats"]
        bookings["Guest, customer and\nstaff reservations"]
        prices["Public and protected\npricing"]
        customerAuth["Customer account\nsessions and proofs"]
        staffAuth["Staff provisioning,\nsessions and authorization"]
    end

    subgraph data["Data and external services"]
        postgres["PostgreSQL 18\nCinema, account,\nsession and booking data"]
        migrations["Ordered migrations\nand repeatable seeds"]
        smtp["SMTP provider\nAccount activation and recovery"]
        tmdb["TMDB API\nExplicit metadata import"]
    end

    customer -->|"HTTPS"| customerApp
    staff -->|"HTTPS"| staffApp
    customerApp -->|"REST /api<br/>credentials when needed"| api
    staffApp -->|"REST /api<br/>staff cookie and CSRF"| api

    api --> public
    api --> bookings
    api --> prices
    api --> customerAuth
    api --> staffAuth

    public -->|"parameterized SQL"| postgres
    bookings -->|"transactions and availability locks"| postgres
    prices -->|"parameterized SQL"| postgres
    customerAuth -->|"session and proof tables"| postgres
    staffAuth -->|"session and actor tables"| postgres
    migrations -->|"versioned schema changes"| postgres
    customerAuth -->|"activation and reset mail"| smtp
    tmdb -->|"backend CLI import"| migrations

    classDef browser fill:#f5f5f5,stroke:#666,color:#111;
    class customer,staff browser;
```

The customer and staff applications are separate deployables. They share the
Express API and PostgreSQL database, but use separate sessions and
authorization policies. Browsers never connect directly to PostgreSQL.

## Deployment topology

The deployed Rahti topology is:

- `frontend/` builds the customer React application and serves the static result
  through nginx on port 8080.
- `admin-frontend/` builds the separate staff React application and serves it
  through nginx on port 8080.
- `backend/` runs Node.js 22 and Express on port 3000.
- OpenShift Deployments, Services, Routes and ImageStreams live in `k8s/`.
- PostgreSQL is persisted through a PVC in the Rahti/database configuration.
- Customer and staff origins are supplied separately to the backend for CORS.

Deployment to Rahti was successful on 13 December 2026. Tests and rollback
exercises were completed. Database migration adoption and external provider
delivery remain separate operator verification items.

## Runtime data flow

```mermaid
sequenceDiagram
    participant Browser
    participant React as React feature
    participant API as Express API
    participant Service as Feature service
    participant Repository as Feature repository
    participant DB as PostgreSQL

    Browser->>React: User action
    React->>API: HTTP request with credentials if protected
    API->>API: CORS, origin, auth and CSRF checks
    API->>Service: Validated request and trusted actor
    Service->>Repository: Apply business rules
    Repository->>DB: Parameterized SQL or transaction
    DB-->>Repository: Query result
    Repository-->>Service: Mapped result
    Service-->>API: Response data or domain error
    API-->>React: JSON response
    React-->>Browser: Loading, success or error state
```

Backend validation and authorization are authoritative. React validation only
provides immediate feedback. A booking or reservation must recheck availability,
pricing and selection rules against current database state before changing
booking state.

## Application structure

```text
RIO/
├── frontend/
│   └── src/
│       ├── features/
│       │   ├── account/       # Customer session and activation UI
│       │   ├── bookings/      # Checkout and reservation UI
│       │   ├── cinemas/       # City and screen selection
│       │   ├── movies/        # Retained film presentation
│       │   ├── screenings/    # Showtime selection
│       │   └── seats/         # Seat map and selection
│       ├── pages/
│       ├── routes/
│       ├── layouts/
│       └── shared/
├── admin-frontend/
│   └── src/
│       ├── features/
│       │   ├── session/       # Staff sign-in and identity state
│       │   ├── screenings/    # City-scoped screening UI
│       │   ├── bookings/      # Protected booking and reservation UI
│       │   └── prices/        # Administrator pricing UI
│       ├── pages/
│       ├── routes/
│       ├── layouts/
│       └── shared/
├── backend/
│   ├── api.js                 # Composes feature routes
│   └── src/
│       ├── app.js             # Express setup and middleware
│       ├── server.js          # Listener and shutdown lifecycle
│       ├── config/            # Environment and PostgreSQL pool
│       ├── features/
│       │   ├── cinemas/
│       │   ├── films/
│       │   ├── screenings/
│       │   ├── seats/
│       │   ├── bookings/
│       │   ├── prices/
│       │   ├── customer/
│       │   └── staff/
│       └── shared/            # Cross-feature utilities
├── database/
│   ├── migrations/            # 0001 through 0017
│   ├── seeds/
│   └── verification/
├── k8s/                       # Rahti/OpenShift manifests
└── docs/
```

Frontend and backend dependencies remain independent; this is not an npm
workspace or a microservice system.

## Backend feature boundaries

`backend/api.js` registers the feature route modules:

- `cinemas` provides city and screen browsing.
- `films` provides retained film metadata and the TMDB metadata importer.
- `screenings` provides screening schedules and staff city-scoped reads.
- `seats` provides physical inventory, availability, preview validation and
  selection rules.
- `bookings` owns guest holds, staff-assisted reservations and authenticated
  customer reservations.
- `prices` provides public price projections and protected administrator writes.
- `customer` owns registration, activation, customer sessions, password recovery
  and customer actor enforcement.
- `staff` owns local provisioning, password policy, staff sessions and role/city
  authorization.

The normal dependency direction is:

```text
route -> controller -> service -> repository -> PostgreSQL
```

Features may deliberately call another feature service for shared business
operations. They must not import another feature's controller or repository.
Feature-specific authorization and validation stay in that feature; only
cross-cutting request processing belongs in shared backend code.

## Frontend boundaries

Each React application uses feature folders for business-specific UI and state.
Shared code contains generic components, hooks, styling and API transport.
Pages and routes compose features; shared code does not import feature
internals.

The customer app owns:

- city, film and screening browsing;
- the seat map and selection summary;
- guest checkout and five-minute holds;
- customer account activation/sign-in/password recovery;
- authenticated unpaid reservations and receipt recovery.

The staff app owns:

- independent staff sign-in and session recovery;
- city-scoped screening and screening-detail views;
- read-only occupancy and booking/contact inspection;
- protected pricing administration;
- staff-assisted reservation review and confirmation.

Neither frontend owns authorization or database access. A hidden route or staff
UI control is not an authorization mechanism.

## Authentication and authorization

Customer and staff identities use separate PostgreSQL session stores and
separate application actors. Staff endpoints require staff origin/secret
configuration, server-loaded session identity, role checks and city scope.
Customer endpoints require customer session/CSRF enforcement and account state
checks.

The Express app:

- accepts only configured customer/staff origins;
- sets trusted proxy boundaries from explicit configuration;
- applies request body limits;
- disables caching on authentication routes;
- uses centralized JSON error handling.

The customer and staff frontend applications use the same backend as an HTTP
authority, but they do not share browser session state.

## Database and allocation model

`database/migrations/` contains immutable ordered SQL migrations 0001–0017.
Migration 0001 establishes the baseline schema. Later migrations add:

- CEO reservations and seat inventory;
- allocation isolation and booking safeguards;
- TMDB metadata;
- staff identity and sessions;
- staff-assisted reservations;
- price history and administration;
- customer accounts and sessions;
- customer-owned reservation snapshots and deadlines.

Database setup is explicit and guarded. `database/` does not contain runtime
credentials. The backend receives `DATABASE_URL` and creates a PostgreSQL pool
after startup configuration is validated.

Seat allocation uses PostgreSQL transactions, constraints and row-aware occupancy
rules. Availability reads reflect stored booking expiry deadlines and do not
create holds. Guest holds last five minutes. Staff-assisted and authenticated
customer reservations reuse the shared allocation foundation with feature-specific
authorization and ownership.

## External integrations

- **PostgreSQL:** authoritative cinema, inventory, account, session, pricing and
  booking data.
- **SMTP:** optional customer activation, verification and password-recovery mail.
  Provider delivery is separate from local HTTP/PostgreSQL verification.
- **TMDB:** backend-only explicit metadata import; retained fields are served
  by the films feature without a browser-side media API call.
- **Payment provider:** Implemented as a Stripe integration. The product
  backlog allows a temporary payment simulation, but provider events and secrets
  would remain in a backend feature.

## Current implementation status

Implemented parts include customer browsing and selection, accessible seat maps,
guest holds, staff sign-in and city-scoped operations, administrator pricing,
customer accounts, staff-assisted reservations and customer-owned unpaid
reservations.

Separate remaining work includes live external provider verification, production
database adoption details, payment integration and the complete staff operational
MVP where not already delivered. Deployment success is not evidence for every
external provider or database migration claim.

## React and Express responsibility split

| Concern | React | Express |
| --- | --- | --- |
| Runs in | Customer or staff browser | Backend request pipeline |
| Immediate UI feedback | Hooks, local state and effects | Not applicable |
| Request transport | Feature services and shared API client | Route modules and controllers |
| Request validation | Feedback and draft management | Authoritative validation |
| Identity | Holds session/UI state | Loads session, role and authorization |
| Business rules | Only previews and presentation | Services, transactions and repositories |
| Data storage | In-memory UI state or browser session state where explicit | PostgreSQL |
| Errors | Loading/error presentation | HTTP status and consistent JSON errors |

React hooks must run at the top level of components or custom hooks. Express
middleware receives `req`, `res` and `next`, completes or passes the response,
and remains separate from ordinary services and repositories.
