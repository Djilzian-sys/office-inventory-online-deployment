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
      `SELECT i.*, c.name AS category_name,COALESCE(returned.total,0)::int AS returned_quantity FROM items i JOIN categories c ON c.id=i.category_id
       LEFT JOIN (SELECT item_id,SUM(quantity) AS total FROM transactions WHERE type='RETURN' GROUP BY item_id) returned ON returned.item_id=i.id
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
    await scheduleSheetsSync();
    res.status(201).json(r.rows[0]);
  } catch(e) { await client.query("ROLLBACK"); next(e); }
  finally { client.release(); }
});
router.patch("/:id", allowRoles("super_admin","admin"), async (req,res,next) => {
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const existing=await client.query("SELECT * FROM items WHERE id=$1 AND is_active=true FOR UPDATE",[req.params.id]);
    if(!existing.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Barang tidak ditemukan"});}
    const current=existing.rows[0];
    const name=req.body.name===undefined?current.name:String(req.body.name).trim();
    const categoryId=req.body.category_id===undefined?current.category_id:req.body.category_id;
    const quantity=req.body.quantity===undefined?current.quantity:Number(req.body.quantity);
    const damagedQuantity=req.body.damaged_quantity===undefined?current.damaged_quantity:Number(req.body.damaged_quantity);
    if(!name||!Number.isInteger(quantity)||quantity<0||!Number.isInteger(damagedQuantity)||damagedQuantity<0||damagedQuantity>quantity){await client.query("ROLLBACK");return res.status(400).json({error:"Nama, stok, dan jumlah barang rusak harus valid; jumlah rusak tidak boleh melebihi stok"});}
    const updated=await client.query(
      `UPDATE items SET name=$1,category_id=$2,condition=$3,location=$4,description=$5,quantity=$6,damaged_quantity=$7,updated_at=NOW()
       WHERE id=$8 AND is_active=true RETURNING *`,
      [name,categoryId,req.body.condition??current.condition,req.body.location??current.location,req.body.description??current.description,quantity,damagedQuantity,req.params.id]);
    const difference=quantity-current.quantity;
    if(difference!==0)await client.query(
      "INSERT INTO transactions(item_id,user_id,type,quantity,notes) VALUES($1,$2,$3,$4,$5)",
      [current.id,req.session.user.id,difference>0?"IN":"OUT",Math.abs(difference),"Penyesuaian stok melalui edit data barang"]);
    await logActivity(client,req.session.user.id,"item.updated",{item_id:current.id,stock_adjustment:difference});
    await client.query("COMMIT");
    await scheduleSheetsSync();
    res.json(updated.rows[0]);
  } catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
router.delete("/aggregate", allowRoles("super_admin","admin"), async (req,res,next) => {
  const client=await pool.connect();
  try {
    const categoryId=Number(req.body.category_id);
    const name=String(req.body.name||"").trim().replace(/\s+/g," ");
    if(!Number.isInteger(categoryId)||categoryId<1||!name)return res.status(400).json({error:"Kategori dan nama barang wajib diisi"});
    await client.query("BEGIN");
    const result=await client.query(
      `UPDATE items SET is_active=false,updated_at=NOW()
       WHERE category_id=$1 AND is_active=true AND lower(regexp_replace(trim(name),'\\s+',' ','g'))=lower($2)
       RETURNING id`,[categoryId,name]);
    if(!result.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Barang tidak ditemukan"});}
    await logActivity(client,req.session.user.id,"items.aggregate_deactivated",{category_id:categoryId,name,count:result.rowCount,item_ids:result.rows.map(row=>row.id)});
    await client.query("COMMIT");
    await scheduleSheetsSync();
    res.json({message:`${result.rowCount} barang dinonaktifkan`,deleted:result.rowCount});
  } catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
router.delete("/:id", allowRoles("super_admin","admin"), async (req,res,next) => {
  try {
    const r=await pool.query("UPDATE items SET is_active=false WHERE id=$1 RETURNING id",[req.params.id]);
    if(!r.rowCount) return res.status(404).json({error:"Barang tidak ditemukan"});
    await scheduleSheetsSync();
    res.json({message:"Barang dinonaktifkan"});
  } catch(e){next(e);}
});
module.exports=router;
