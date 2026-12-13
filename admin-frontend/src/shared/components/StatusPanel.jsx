export default function StatusPanel({
  title,
  children,
  action,
  label = "Try again",
  busy = false,
}) {
  return (
    <main id="main" className="status-page">
      <div className="wordmark">
        RIO <span>staff</span>
      </div>
      <section className="panel">
        <h1>{title}</h1>
        <div role={busy ? "status" : "alert"}>{children}</div>
        {action && (
          <button onClick={action} disabled={busy}>
            {label}
          </button>
        )}
      </section>
    </main>
  );
}
