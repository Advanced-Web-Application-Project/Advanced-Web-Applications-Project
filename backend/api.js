import { registerStaffDiscoveryRoutes } from "./src/features/films/staffDiscoveryRoutes.js";
import { registerFilmImportReviewRoutes } from "./src/features/films/filmImportReviewRoutes.js";
import { registerBookingRoutes } from "./src/features/bookings/bookingsRoutes.js";
import { registerShowcaseRoutes } from "./src/features/showcase/showcaseRoutes.js";
import { registerCinemaRoutes } from "./src/features/cinemas/cinemasRoutes.js";
import { registerFilmRoutes } from "./src/features/films/filmsRoutes.js";
import { registerSeatRoutes } from "./src/features/seats/seatsRoutes.js";
import { registerPriceRoutes } from "./src/features/prices/pricesRoutes.js";
import { registerScreeningRoutes } from "./src/features/screenings/screeningsRoutes.js";
import { registerStaffAccountRoutes } from "./src/features/staff/staffAccountsRoutes.js";
import { registerProgrammeLifecycleRoutes } from "./src/features/programme/programmeLifecycleRoutes.js";

export default function registerApiRoutes(
  app,
  pool,
  { staffAuth, customerAuth, mediaDirectory, showcase, discovery },
) {
  registerCinemaRoutes(app, pool);
  registerFilmImportReviewRoutes(app, pool, staffAuth);
  registerStaffDiscoveryRoutes(app, pool, staffAuth, discovery);
  registerShowcaseRoutes(app, pool, staffAuth, showcase);
  registerStaffAccountRoutes(app, pool, staffAuth);
  registerProgrammeLifecycleRoutes(app, pool, staffAuth);
  registerFilmRoutes(app, pool, staffAuth, mediaDirectory);
  registerScreeningRoutes(app, pool, staffAuth);
  registerSeatRoutes(app, pool);
  registerPriceRoutes(app, pool, staffAuth);
  registerBookingRoutes(app, pool, staffAuth, customerAuth);

  // Pricing administration remains separate; checkout quotes own charged prices.
}
