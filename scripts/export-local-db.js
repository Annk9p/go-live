// Run as a browser DevTools Snippet on the signed-in go-live site.
// Exports only live-schedule:db; it never reads the session token key.
(() => {
  const raw = window.localStorage.getItem("live-schedule:db");
  if (!raw) throw new Error("No browser-local Db found on this site");
  const db = JSON.parse(raw);
  if (!db || !Array.isArray(db.imports) || !Array.isArray(db.importErrors)
      || !Array.isArray(db.sources) || !Array.isArray(db.audit) || !db.settings) {
    throw new Error("Browser-local Db has an unexpected shape");
  }
  const blob = new Blob([JSON.stringify(db)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `go-live-local-db-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
})();
