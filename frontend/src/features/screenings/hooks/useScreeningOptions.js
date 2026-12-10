import { useCallback } from "react";
import { useRead } from "../../../shared/hooks/useRead.js";
import { getCities, getScreens } from "../../cinemas/services/cinemaService.js";
import {
  getBrowseScreenings,
  getScreenings,
} from "../services/screeningService.js";

export function useScreeningOptions({ cityId, screenId }) {
  const loadScreens = useCallback(
    (options) => getScreens(cityId, options),
    [cityId],
  );
  const loadScreenings = useCallback(
    (options) => getScreenings(cityId, screenId, options),
    [cityId, screenId],
  );
  const cities = useRead(getCities);
  const screens = useRead(loadScreens, cityId !== null);
  const screenings = useRead(
    loadScreenings,
    cityId !== null && screenId !== null,
  );
  return { cities, screens, screenings };
}

export function useBrowseScreenings({ cityId, dateFrom, dateTo, filmId }) {
  const load = useCallback(
    (options) =>
      getBrowseScreenings({ cityId, dateFrom, dateTo, filmId }, options),
    [cityId, dateFrom, dateTo, filmId],
  );
  return useRead(load);
}
