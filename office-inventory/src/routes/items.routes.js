const router = require("express").Router();
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const { allowRoles } = require("../middleware/roles");
const { logActivity } = require("../utils/audit");
const { scheduleSheetsSync } = require("../utils/google-sheets-sync");
router.use(requireAuth);

router.get("/", async (req,res,next) => {
  try {
    const q = `%${String(req.query.q || "").trim()}%`;
    const categoryId = req.query.category_id || null;
    const r = await pool.query(
      `SELECT i.*, c.name AS category_name FROM items i JOIN categories c ON c.id=i.category_id
       WHERE i.is_active=true AND (i.name ILIKE $1 OR i.item_code ILIKE $1) AND ($2::int IS NULL OR i.category_id=$2)
       ORDER BY i.created_at DESC LIMIT 500`, [q,categoryId]);
    res.json(r.rows);
  } catch(e) { next(e); }
});
router.post("/", allowRoles("super_admin","admin","staff"), async (req,res,next) => {
  const client = await pool.connect();
  try {
    const {name,category_id,quantity=0,damaged_quantity=0,condition="Baik",location="",description=""}=req.body;
    if (!String(name||"").trim() || !category_id || !Number.isInteger(Number(quantity)) || Number(quantity)<0 || !Number.isInteger(Number(damaged_quantity)) || Number(damaged_quantity)<0 || Number(damaged_quantity)>Number(quantity))
      return res.status(400).json({error:"Nama, kategori, jumlah stok, dan jumlah rusak yang valid wajib diisi (jumlah rusak tidak boleh melebihi stok)"});
    await client.query("BEGIN");
    const code = `INV-${Date.now().toString().slice(-8)}`;
    const r = await client.query(
      `INSERT INTO items(item_code,name,category_id,quantity,damaged_quantity,condition,location,description)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [code,String(name).trim(),category_id,Number(quantity),Number(damaged_quantity),condition,location,description]);
    if (Number(quantity)>0) {
      await client.query(
        "INSERT INTO transactions(item_id,user_id,type,quantity,notes) VALUES($1,$2,'IN',$3,'Stok awal saat pembuatan barang')",
        [r.rows[0].id,req.session.user.id,Number(quantity)]);
    }
    await logActivity(client,req.session.user.id,"item.created",{item_id:r.rows[0].id,item_code:code});
    await client.query("COMMIT");
    scheduleSheetsSync();
    res.status(201).json(r.rows[0]);
  } catch(e) { await client.query("ROLLBACK"); next(e); }
  finally { client.release(); }
});
router.patch("/:id", allowRoles("super_admin","admin"), async (req,res,next) => {
  try {
    const {name,category_id,condition,location,description,damaged_quantity}=req.body;
    if(damaged_quantity!==undefined&&(!Number.isInteger(Number(damaged_quantity))||Number(damaged_quantity)<0)) return res.status(400).json({error:"Jumlah barang rusak harus berupa bilangan bulat nonnegatif"});
    const r=await pool.query(
      `UPDATE items SET name=COALESCE($1,name),category_id=COALESCE($2,category_id),
       condition=COALESCE($3,condition),location=COALESCE($4,location),description=COALESCE($5,description),damaged_quantity=COALESCE($6,damaged_quantity)
       WHERE id=$7 AND is_active=true AND COALESCE($6,damaged_quantity)<=quantity RETURNING *`,
      [name||null,category_id||null,condition||null,location??null,description??null,damaged_quantity??null,req.params.id]);
    if(!r.rowCount){
      const existing=await pool.query("SELECT quantity FROM items WHERE id=$1 AND is_active=true",[req.params.id]);
      if(existing.rowCount&&damaged_quantity!==undefined&&Number(damaged_quantity)>existing.rows[0].quantity) return res.status(400).json({error:"Jumlah barang rusak tidak boleh melebihi stok"});
      return res.status(404).json({error:"Barang tidak ditemukan"});
    }
    scheduleSheetsSync();
    res.json(r.rows[0]);
  } catch(e){next(e);}
});
router.delete("/:id", allowRoles("super_admin","admin"), async (req,res,next) => {
  try {
    const r=await pool.query("UPDATE items SET is_active=false WHERE id=$1 RETURNING id",[req.params.id]);
    if(!r.rowCount) return res.status(404).json({error:"Barang tidak ditemukan"});
    scheduleSheetsSync();
    res.json({message:"Barang dinonaktifkan"});
  } catch(e){next(e);}
});
module.exports=router;
