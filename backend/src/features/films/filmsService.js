import { parseDatabaseId } from "../../utils/databaseId.js";

function assertAdministrator(actor) {
  if(!actor){
    const error = new Error("Authentication required");
    error.status = 401;
    throw error;
  }

  const isDisabled = actor.isEnabled === false || actor.is_enabled === false;
  if(isDisabled || actor.role !== "administrator"){
    const error = new Error("Administrator permission required")
    error.status = 403;
    throw error;
  }
}

function parseStrictPositiveInteger(value, message){
  if(
    value === undefined ||
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "string" && value.trim() === "")
  ){
    const error = new Error(message);
    error.status = 400;
    throw error
  }

  const parsed = Number(value);
  if(!Number.isInteger(parsed) || parsed <= 0){
    const error = new Error(message);
    error.status = 400;
    throw error;
  }
  return parsed
}

function formatFilm(film, {includeAudit = false} = {}) {
if(!film || typeof film !== "object") return film;

const hasRuntimeField = 
Object.prototype.hasOwnProperty.call(film, "runtime_minutes")||
Object.prototype.hasOwnProperty.call(film, "runtimeMinutes")

const formatted = {
  ...film,}

  if(hasRuntimeField){
    const runtime = film.runtime_minutes ?? film.runtimeMinutes ?? null;
    formatted.has_missing_runtime = runtime === null || runtime === undefined;
  }

if (!includeAudit){
  delete formatted.version;
  delete formatted.updated_at;
  delete formatted.updated_by_user_id;
  delete formatted.updated_by_email;
  delete formatted.poster_source_url;
  delete formatted.poster_media_key;
}

return formatted;
}

function validateFilmInput(payload, {requireExpectedVersion = false}={}){
  if(!payload || typeof payload !== "object" || Array.isArray(payload)) {
    const error = new Error("Invalid film payload");
    error.status = 400;
    throw error;
  }

  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  if(!title) {
    const error = new Error("Film title is required");
    error.status = 400;
    throw error;
  }

  const runtimeMinutes = parseStrictPositiveInteger(
    payload.runtimeMinutes ?? payload.runtime_minutes,
    "film runtime must be a  positive integer",
  )
  

  let description = null;
  if (payload.description !== undefined && payload.description !== null){
    if(typeof payload.description !== "string"){
      const error = new Error("Description must be a string")
      error.status = 400;
      throw error;
    }
    const trimmed = payload.description.trim();
    description = trimmed.length > 0 ? trimmed : null;
  }

  let artworkUrl = null;
  const rawArtwork = payload.artworkUrl ?? payload.artwork_url;
  if (rawArtwork !== undefined && rawArtwork !== null) {
    if (typeof rawArtwork !== "string") {
      const error = new Error("Artwork URL must be a string");
      error.status = 400;
      throw error;
    }
  
  const trimmed = rawArtwork.trim();
  if(trimmed.length > 0) {
    let isSafeUrl = trimmed.startsWith("/");
  if(!isSafeUrl) {
    try{
      const parsed = new URL(trimmed);
      isSafeUrl = (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      Boolean(parsed.hostname);
    }catch{
      isSafeUrl = false;
    }
  }
    if(!isSafeUrl) {
    const error = new Error("invalid artwork URL");
    error.status = 400;
    throw error;
    }
    artworkUrl = trimmed;
    
  }
  
  }
  

  let expectedVersion = null;
  if(requireExpectedVersion){
    expectedVersion = parseStrictPositiveInteger(
      payload.expectedVersion ?? payload.expected_version,
      "valid expected version is required"
    )
  }
  return {title, runtimeMinutes, description, artworkUrl, expectedVersion}
}

 export function createFilmsService(repository) {
  return {
   async listFilms({includeAudit = false} = {}){
    const films = await repository.findFilms({includeAudit});
    return Array.isArray(films)
    ?films.map((film) => formatFilm(film, {includeAudit}))
    : films;
   },


   async getFilm(id, {includeAudit = false } ={}) {
    const filmId = parseDatabaseId(id);
    const film = await repository.findFilm(filmId, { includeAudit });
    if (film === undefined) return undefined;
    return formatFilm(film, {includeAudit})
   },

   async listStaffFilms(actor){
    assertAdministrator(actor);
    const films = await repository.findFilms({includeAudit: true});
    return Array.isArray(films)
    ? films.map((film) => formatFilm(film, {includeAudit: true}))
    :films;
   },

   async getStaffFilm(id, actor){
    assertAdministrator(actor);
    const filmId = parseDatabaseId(id)
    const film = await repository.findFilm(filmId, {includeAudit: true});
    if (film === undefined) return undefined;
    return formatFilm(film, {includeAudit: true})
   },

  async createFilm(payload, actor){
  assertAdministrator(actor);
  const input = validateFilmInput(payload, {requireExpectedVersion: false});
  const created = await repository.createFilm({...input, actor});
  return formatFilm(created, { includeAudit: true})
},

 async updateFilm(id, payload, actor){
  assertAdministrator(actor);
  const filmId = parseDatabaseId(id);
  const input = validateFilmInput(payload, {requireExpectedVersion: true});
  const result = await repository.updateFilm(filmId,{...input, actor});

  if (result.status === "not_found") {
    const error = new Error("Film not found");
    error.status= 404;
    throw error;
  }

  if (result.status === "conflict"){
    const error = new Error("Film was modified by another update")
    error.status = 409;
    error.code = "STALE_FILM_EDIT";
    throw error;
  }

  if (result.status === "screening_conflict"){
    const error = new Error("Updated runtime conflict with scheduled screenings");
    error.code = "SCREENING_RUNTIME_CONFLICT";
    error.status = 409;
    throw error;
  }

  return formatFilm(result.film,{includeAudit:true});
 },
 }
}
