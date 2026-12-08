export default function MovieCredits() {
  return (
    <section className="movie-credits" aria-label="Movie data credits">
      <h2>Movie data credits</h2>
      <a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer">
        <img
          src={`${import.meta.env.BASE_URL}tmdb-logo.svg`}
          alt="TMDB"
          width="100"
          height="72"
          loading="lazy"
        />
      </a>
      <p>
        This website uses TMDB and the TMDB APIs but is not endorsed, certified,
        or otherwise approved by TMDB.
      </p>
    </section>
  );
}
