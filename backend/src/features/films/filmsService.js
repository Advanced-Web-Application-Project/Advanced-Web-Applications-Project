import { parseDatabaseId } from "../../utils/databaseId.js";

function assertAdministrator(actor) {
  if(!actor){
    const error = new Error("Authentication required");
    error.status = 401;
    throw error;
  }

  if(actor.is_enabled === false || actor.role !== "administrator"){
    const error = new Error("Administrator permission required")
    error.status = 403;
    throw error;
  }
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

  const runtimeMinutes = Number(payload.runtimeMinutes ?? payload.runtime_minutes)
    if(runtimeMinutes <= 0 || !Number.isInteger(runtimeMinutes)){
      const error = new Error("Film runtime must be a positive integer in minutes ")
      error.status = 400;
      throw error;
    }
  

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
    const isSafeUrl = trimmed.startsWith("/") || trimmed.startsWith("https://") || trimmed.startsWith("http://");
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
    expectedVersion = Number(payload.expectedVersion ?? payload.expected_version);
    if(!Number.isInteger(expectedVersion) || expectedVersion <= 0) {
      const error = new Error("Valid expected version is required");
      error.status = 400;
      throw error;
    }
  }
  return {title, runtimeMinutes, description, artworkUrl, expectedVersion}
}

 export function createFilmsService(repository) {
  return {
    listFilms: () => repository.findFilms(),
    getFilm: (id) => repository.findFilm(parseDatabaseId(id)),

    async createFilm(payload, actor){
  assertAdministrator(actor);
  const input = validateFilmInput(payload, {requireExpectedVersion: false});
  return repository.createFilm({...input, actor });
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
    const error = new Error("Updated runtime conflict woth scheduled screenings");
    error.code = "SCREENING_RUNTIME_CONFLICT";
    error.status = 409;
    throw error;
  }

  return result.film;
 },

 }
}
