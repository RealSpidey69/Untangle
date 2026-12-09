import { destination } from "./capture.js";
const field = (id) => document.getElementById(id);
try {
  const stored = await chrome.storage.local.get("appUrl");
  field("app").value = stored.appUrl || "";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  field("url").value = tab?.url || "";
  field("title").value = (tab?.title || "").slice(0, 180);
} catch {
  field("status").textContent =
    "Could not read this tab. You can enter a web link manually.";
}
field("capture").addEventListener("submit", async (event) => {
  event.preventDefault();
  field("send").disabled = true;
  try {
    const url = destination(field("app").value, {
      url: field("url").value,
      title: field("title").value,
      note: field("note").value,
      tags: field("tags").value,
    });
    await chrome.storage.local.set({ appUrl: field("app").value });
    await chrome.tabs.create({ url });
    field("status").textContent =
      "Opened Untangle. Review and save the card there.";
  } catch (error) {
    field("status").textContent = error.message || "Could not open Untangle.";
  } finally {
    field("send").disabled = false;
  }
});
