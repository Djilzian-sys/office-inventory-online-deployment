const router = require("express").Router();
const pool = require("../config/database");
const { requireAuth } = require("../middleware/auth");
const { allowRoles } = require("../middleware/roles");
const { logActivity } = require("../utils/audit");
const { scheduleSheetsSync } = require("../utils/google-sheets-sync");
router.use(requireAuth);

router.get("/", async (req,res,next)=>{
  try {
    const r=await pool.query(
      `SELECT t.*, i.item_code, i.name AS item_name, u.name AS user_name
       FROM transactions t JOIN items i ON i.id=t.item_id JOIN users u ON u.id=t.user_id
       ORDER BY t.created_at DESC LIMIT 1000`);
    res.json(r.rows);
  } catch(e){next(e);}
});
router.post("/", allowRoles("super_admin","admin","staff"), async (req,res,next)=>{
  const client=await pool.connect();
  try {
    const itemId=Number(req.body.item_id), qty=Number(req.body.quantity), type=req.body.type;
    if(!Number.isInteger(itemId)||!Number.isInteger(qty)||qty<=0||!["IN","OUT"].includes(type))
      return res.status(400).json({error:"Barang, jenis transaksi, dan jumlah harus valid"});
    await client.query("BEGIN");
    const item=await client.query("SELECT id,quantity,name FROM items WHERE id=$1 AND is_active=true FOR UPDATE",[itemId]);
    if(!item.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Barang tidak ditemukan"});}
    const current=item.rows[0].quantity;
    if(type==="OUT" && current<qty){await client.query("ROLLBACK");return res.status(400).json({error:`Stok tidak cukup. Stok tersedia: ${current}`});}
    const delta=type==="IN"?qty:-qty;
    await client.query("UPDATE items SET quantity=quantity+$1, updated_at=NOW() WHERE id=$2",[delta,itemId]);
    const t=await client.query(
      "INSERT INTO transactions(item_id,user_id,type,quantity,recipient,purpose,notes) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [itemId,req.session.user.id,type,qty,req.body.recipient||null,req.body.purpose||null,req.body.notes||null]);
    await logActivity(client,req.session.user.id,type==="IN"?"stock.in":"stock.out",{item_id:itemId,quantity:qty,transaction_id:t.rows[0].id});
    await client.query("COMMIT");
    scheduleSheetsSync();
    res.status(201).json({transaction:t.rows[0],new_quantity:current+delta});
  }catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
module.exports=router;
