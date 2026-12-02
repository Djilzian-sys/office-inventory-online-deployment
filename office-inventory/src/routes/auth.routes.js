const router = require("express").Router();
const bcrypt = require("bcrypt");
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");

router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const result = await pool.query(
      "SELECT id, name, email, password_hash, role, is_active FROM users WHERE email=$1",
      [email]
    );
    const user = result.rows[0];
    if (!user || !user.is_active || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Email atau password salah" });
    }
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role };
      res.json({ user: req.session.user });
    });
  } catch (e) { next(e); }
});

router.post("/logout", requireAuth, (req, res, next) => {
  req.session.destroy(err => {
    if (err) return next(err);
    res.clearCookie("connect.sid");
    res.json({ message: "Berhasil logout" });
  });
});

router.get("/me", requireAuth, (req, res) => res.json({ user: req.session.user }));
module.exports = router;
