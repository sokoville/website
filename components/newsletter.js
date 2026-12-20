const WORKER_URL = "https://earthupload.matthewbogen06.workers.dev/";

const subscribe_form = document.getElementById("subscribe_form");
if (subscribe_form) {
  subscribe_form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = document.getElementById("subscribe_status");
    const data = new FormData();
    data.append("email", document.getElementById("subscribe_email").value);
    data.append("website", document.getElementById("subscribe_website").value);
    status.textContent = "...";
    try {
      const response = await fetch(WORKER_URL + "subscribe", { method: "POST", body: data });
      const result = await response.json();
      status.textContent = result.success ? "Check your inbox to confirm." : result.error;
    } catch (error) {
      status.textContent = "Couldn't reach the server.";
    }
  });
}