export default function ReadFeedback({ request, subject }) {
  if (request.status === "loading")
    return <p role="status">Loading {subject}…</p>;
  if (request.status !== "error") return null;
  return (
    <div className="read-feedback" role="alert">
      <p>We couldn’t load {subject}. Please try again.</p>
      <button className="retry-button" type="button" onClick={request.retry}>
        Retry {subject}
      </button>
    </div>
  );
}
