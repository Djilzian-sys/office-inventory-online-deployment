require("dotenv").config();
const express = require("express");
const session = require("express-session");
const connectPgSimple = require("connect-pg-simple")(session);
const helmet = require("helmet");
const path = require("path");
const pool = require("./src/config/database");

const authRoutes = require("./src/routes/auth.routes");
const categoryRoutes = require("./src/routes/categories.routes");
const itemRoutes = require("./src/routes/items.routes");
const transactionRoutes = require("./src/routes/transactions.routes");
const reportRoutes = require("./src/routes/reports.routes");
const userRoutes = require("./src/routes/users.routes");
const { requireAuth } = require("./src/middleware/auth");
const { scheduleSheetsSync } = require("./src/utils/google-sheets-sync");

const app = express();
// Render terminates HTTPS at its load balancer; trust its proxy for secure cookies.
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
app.get("/healthz", (req, res) => res.status(200).json({ status: "ok" }));
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  store: new connectPgSimple({ pool, tableName: "sessions", createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.SESSION_SECURE_COOKIE === "true",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

app.use("/api/auth", authRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/items", itemRoutes);
app.use("/api/transactions", transactionRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/users", userRoutes);

app.use("/api", requireAuth, (req, res) => res.status(404).json({ error: "API endpoint tidak ditemukan" }));
app.use(express.static(path.join(__dirname, "public")));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Terjadi kesalahan server" });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Office Inventory berjalan di http://localhost:${port}`));
if (!process.env.VERCEL) scheduleSheetsSync();
