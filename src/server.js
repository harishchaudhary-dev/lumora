import express from "express";
import { config, PUBLIC_DIR, VIEWS_DIR } from "./config.js";
import { currentUser, requireAuth } from "./auth.js";
import { providerName } from "./providers/index.js";
import authRoutes from "./routes/auth.js";
import chatRoutes from "./routes/chat.js";
import historyRoutes from "./routes/history.js";
import keyRoutes from "./routes/keys.js";
import settingsRoutes from "./routes/settings.js";
import accountRoutes from "./routes/account.js";
import v1Routes from "./routes/v1.js";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((_req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" });
  next();
});
app.use(["/api/chat", "/v1"], express.json({ limit: "28mb" })); // attachments (images/PDFs) arrive as base64
app.use(express.json({ limit: "100kb" }));

// Pages
app.get("/login", (req, res) =>
  currentUser(req) ? res.redirect("/") : res.sendFile("login.html", { root: VIEWS_DIR }));
app.get("/", requireAuth, (_req, res) => res.sendFile("app.html", { root: VIEWS_DIR }));
app.get("/health", (_req, res) => res.send("ok"));

// API
app.use("/api/auth", authRoutes);
app.use("/api", chatRoutes);
app.use("/api", historyRoutes);
app.use("/api/keys", keyRoutes); app.use("/api/settings", settingsRoutes); app.use("/api/account", accountRoutes);
app.use("/v1", v1Routes);

// Public assets (css/js only – the app page itself is behind login)
app.use(express.static(PUBLIC_DIR, { index: false }));

app.listen(config.port, () => {
  console.log(`Lumora running on http://localhost:${config.port}`);
  console.log(`AI provider: ${providerName}`);
});
