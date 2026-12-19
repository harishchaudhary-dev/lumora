const $ = s => document.querySelector(s);
let mode = "login", providers = {};

const MESSAGES = {
  oauth_failed: "Sign-in didn't complete. Please try again.",
  oauth_denied: "Sign-in was cancelled.",
  google_not_configured: "Google sign-in isn't set up on this server yet (add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env).",
  github_not_configured: "GitHub sign-in isn't set up on this server yet (add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET to .env)."
};
const show = (el, msg) => { el.hidden = !msg; el.textContent = msg || ""; };
const topErr = msg => show($("#topErr"), msg);

const urlErr = new URLSearchParams(location.search).get("error");
if (urlErr) { topErr(MESSAGES[urlErr] || "Something went wrong. Please try again."); history.replaceState(null, "", "/login"); }

/* social buttons: dim the ones the server hasn't configured */
fetch("/api/auth/providers").then(r => r.json()).then(p => {
  providers = p;
  $("#bGoogle").setAttribute("aria-disabled", String(!p.google));
  $("#bGithub").setAttribute("aria-disabled", String(!p.github));
}).catch(() => {});
[["#bGoogle", "google"], ["#bGithub", "github"]].forEach(([sel, key]) =>
  $(sel).addEventListener("click", e => {
    if (providers[key] === false) { e.preventDefault(); topErr(MESSAGES[key + "_not_configured"]); }
  }));

/* email form */
const form = $("#emailForm"), err = $("#err"), go = $("#go");
const TAB_ON = ["bg-white", "text-zinc-900", "shadow-sm", "dark:bg-zinc-950", "dark:text-zinc-100"];
const TAB_OFF = ["text-zinc-500", "hover:text-zinc-900", "dark:hover:text-zinc-100"];

function setMode(m) {
  mode = m;
  const su = m === "signup";
  document.querySelectorAll(".tab").forEach(t => {
    const on = t.dataset.m === m;
    TAB_ON.forEach(c => t.classList.toggle(c, on));
    TAB_OFF.forEach(c => t.classList.toggle(c, !on));
  });
  $("#nameField").hidden = !su;
  $("#hint").hidden = !su;
  $("#title").textContent = su ? "Create your account" : "Welcome back";
  $("#sub").textContent = su ? "Join Lumora in a few seconds." : "Sign in to continue to Lumora.";
  $("#goText").textContent = su ? "Create account" : "Sign in";
  $("#password").autocomplete = su ? "new-password" : "current-password";
  showError("");
  (su ? $("#name") : $("#email")).focus();
}
document.querySelectorAll(".tab").forEach(t => (t.onclick = () => setMode(t.dataset.m)));

function showError(msg, field) {
  show(err, msg);
  form.querySelectorAll("input").forEach(i => i.removeAttribute("aria-invalid"));
  if (field) $("#" + field)?.setAttribute("aria-invalid", "true");
}

$("#eye").onclick = () => {
  const p = $("#password"), reveal = p.type === "password";
  p.type = reveal ? "text" : "password";
  $("#eye").setAttribute("aria-label", reveal ? "Hide password" : "Show password");
};

form.onsubmit = async e => {
  e.preventDefault();
  const name = $("#name").value.trim(), email = $("#email").value.trim(), password = $("#password").value;
  if (mode === "signup" && !name) return showError("Please enter your name.", "name");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showError("Please enter a valid email address.", "email");
  if (!password) return showError("Please enter your password.", "password");
  if (mode === "signup" && password.length < 8) return showError("Password must be at least 8 characters.", "password");

  showError(""); topErr("");
  go.disabled = true; $("#spin").hidden = false;
  try {
    const r = await fetch(`/api/auth/${mode}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return showError(data.error || "Something went wrong. Please try again.");
    location.href = "/";
  } catch {
    showError("Network error. Please check your connection and try again.");
  } finally {
    go.disabled = false; $("#spin").hidden = true;
  }
};

$("#email").focus();
