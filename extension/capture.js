export function destination(appUrl, card) {
  const app = new URL(appUrl);
  if (
    app.username ||
    app.password ||
    !(
      app.protocol === "https:" ||
      (app.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname))
    )
  )
    throw new Error("Use your HTTPS app URL, or localhost for development.");
  const page = new URL(card.url);
  if (
    !["http:", "https:"].includes(page.protocol) ||
    page.username ||
    page.password
  )
    throw new Error("Only public web page URLs can be captured.");
  const payload = {
    version: 1,
    url: page.href,
    title: String(card.title).trim().slice(0, 180),
    note: String(card.note || "").slice(0, 2000),
    tags: String(card.tags || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 20)
      .map((t) => t.slice(0, 100)),
  };
  if (payload.url.length > 4096 || !payload.title)
    throw new Error("Enter a title and a link shorter than 4096 characters.");
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  app.hash =
    "capture=" +
    btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
  if (app.hash.length > 18000)
    throw new Error("This capture is too long. Shorten its note or tags.");
  return app.href;
}
