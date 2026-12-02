const router = require("express").Router();
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const { allowRoles } = require("../middleware/roles");
const { logActivity } = require("../utils/audit");
const { scheduleSheetsSync } = require("../utils/google-sheets-sync");
router.use(requireAuth);

router.get("/", async (req, res, next) => {
  try {
    const r = await pool.query("SELECT c.*, p.name AS parent_name FROM categories c LEFT JOIN categories p ON p.id=c.parent_id WHERE c.is_active=true ORDER BY c.name");
    res.json(r.rows);
  } catch(e) { next(e); }
});
router.post("/", allowRoles("super_admin","admin"), async (req,res,next) => {
  const client = await pool.connect();
  try {
    const name = String(req.body.name || "").trim();
    const description = String(req.body.description || "").trim();
    const parentId = req.body.parent_id || null;
    if (!name) return res.status(400).json({error:"Nama kategori wajib diisi"});
    await client.query("BEGIN");
    const r = await client.query("INSERT INTO categories(name, description, parent_id) VALUES($1,$2,$3) RETURNING *",[name,description,parentId]);
    await logActivity(client, req.session.user.id, "category.created", {category_id:r.rows[0].id,name});
    await client.query("COMMIT");
    await scheduleSheetsSync();
    res.status(201).json(r.rows[0]);
  } catch(e) { await client.query("ROLLBACK"); next(e); }
  finally { client.release(); }
});
router.patch("/:id", allowRoles("super_admin","admin"), async (req,res,next) => {
  try {
    const hasParentId=Object.hasOwn(req.body,"parent_id");
    const r = await pool.query("UPDATE categories SET name=COALESCE($1,name), description=COALESCE($2,description), parent_id=CASE WHEN $3 THEN $4 ELSE parent_id END WHERE id=$5 AND is_active=true RETURNING *",
      [req.body.name?.trim() || null, req.body.description ?? null, hasParentId, req.body.parent_id || null, req.params.id]);
    if (!r.rowCount) return res.status(404).json({error:"Kategori tidak ditemukan"});
    await scheduleSheetsSync();
    res.json(r.rows[0]);
  } catch(e) { next(e); }
});
router.delete("/:id", allowRoles("super_admin"), async (req,res,next) => {
  try {
    const r = await pool.query("UPDATE categories SET is_active=false WHERE id=$1 RETURNING id",[req.params.id]);
    if (!r.rowCount) return res.status(404).json({error:"Kategori tidak ditemukan"});
    await scheduleSheetsSync();
    res.json({message:"Kategori dinonaktifkan"});
  } catch(e) { next(e); }
});
module.exports = router;
