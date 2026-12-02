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
    if(!Number.isInteger(itemId)||!Number.isInteger(qty)||qty<=0||!["IN","OUT","RETURN"].includes(type))
      return res.status(400).json({error:"Barang, jenis transaksi, dan jumlah harus valid"});
    await client.query("BEGIN");
    const item=await client.query("SELECT id,quantity,damaged_quantity,name FROM items WHERE id=$1 AND is_active=true FOR UPDATE",[itemId]);
    if(!item.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Barang tidak ditemukan"});}
    const current=item.rows[0].quantity;
    if(type==="OUT" && current<qty){await client.query("ROLLBACK");return res.status(400).json({error:`Stok tidak cukup. Stok tersedia: ${current}`});}
    if(type==="OUT" && current-qty<item.rows[0].damaged_quantity){await client.query("ROLLBACK");return res.status(400).json({error:"Stok keluar tidak boleh membuat jumlah barang rusak melebihi stok"});}
    const delta=type==="OUT"?-qty:qty;
    await client.query("UPDATE items SET quantity=quantity+$1, updated_at=NOW() WHERE id=$2",[delta,itemId]);
    const t=await client.query(
      "INSERT INTO transactions(item_id,user_id,type,quantity,recipient,purpose,notes) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
      [itemId,req.session.user.id,type,qty,req.body.recipient||null,req.body.purpose||null,req.body.notes||null]);
    await logActivity(client,req.session.user.id,type==="OUT"?"stock.out":type==="RETURN"?"stock.return":"stock.in",{item_id:itemId,quantity:qty,transaction_id:t.rows[0].id});
    await client.query("COMMIT");
    await scheduleSheetsSync();
    res.status(201).json({transaction:t.rows[0],new_quantity:current+delta});
  }catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
router.patch("/:id",allowRoles("super_admin","admin"),async(req,res,next)=>{
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const found=await client.query(`SELECT t.*,i.quantity AS stock,i.damaged_quantity FROM transactions t JOIN items i ON i.id=t.item_id WHERE t.id=$1 FOR UPDATE OF t,i`,[req.params.id]);
    if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Catatan transaksi tidak ditemukan"});}
    const old=found.rows[0];
    const type=req.body.type??old.type,quantity=req.body.quantity===undefined?old.quantity:Number(req.body.quantity);
    if(!["IN","OUT","RETURN"].includes(type)||!Number.isInteger(quantity)||quantity<=0){await client.query("ROLLBACK");return res.status(400).json({error:"Jenis dan jumlah transaksi harus valid"});}
    const previousDelta=old.type==="OUT"?-old.quantity:old.quantity;
    const nextDelta=type==="OUT"?-quantity:quantity;
    const nextStock=old.stock-previousDelta+nextDelta;
    if(nextStock<0){await client.query("ROLLBACK");return res.status(400).json({error:`Stok tidak cukup untuk perubahan ini. Stok tersedia: ${old.stock}`});}
    if(nextStock<old.damaged_quantity){await client.query("ROLLBACK");return res.status(400).json({error:"Stok baru tidak boleh lebih sedikit dari jumlah barang rusak"});}
    await client.query("UPDATE items SET quantity=$1,updated_at=NOW() WHERE id=$2",[nextStock,old.item_id]);
    const updated=await client.query(`UPDATE transactions SET type=$1,quantity=$2,recipient=$3,purpose=$4,notes=$5 WHERE id=$6 RETURNING *`,
      [type,quantity,req.body.recipient??old.recipient,req.body.purpose??old.purpose,req.body.notes??old.notes,old.id]);
    await logActivity(client,req.session.user.id,"transaction.updated",{transaction_id:old.id,item_id:old.item_id,old_type:old.type,old_quantity:old.quantity,type,quantity});
    await client.query("COMMIT");
    await scheduleSheetsSync();
    res.json({transaction:updated.rows[0],new_quantity:nextStock});
  }catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
router.delete("/:id",allowRoles("super_admin","admin"),async(req,res,next)=>{
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const found=await client.query(`SELECT t.*,i.quantity AS stock,i.damaged_quantity FROM transactions t JOIN items i ON i.id=t.item_id WHERE t.id=$1 FOR UPDATE OF t,i`,[req.params.id]);
    if(!found.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Catatan transaksi tidak ditemukan"});}
    const transaction=found.rows[0];
    const delta=transaction.type==="OUT"?transaction.quantity:-transaction.quantity;
    const nextStock=transaction.stock+delta;
    if(nextStock<0){await client.query("ROLLBACK");return res.status(400).json({error:"Catatan tidak dapat dihapus karena stok barang akan menjadi negatif"});}
    if(nextStock<transaction.damaged_quantity){await client.query("ROLLBACK");return res.status(400).json({error:"Catatan tidak dapat dihapus karena stok akan lebih sedikit dari jumlah barang rusak"});}
    await client.query("UPDATE items SET quantity=$1,updated_at=NOW() WHERE id=$2",[nextStock,transaction.item_id]);
    await client.query("DELETE FROM transactions WHERE id=$1",[transaction.id]);
    await logActivity(client,req.session.user.id,"transaction.deleted",{transaction_id:transaction.id,item_id:transaction.item_id,type:transaction.type,quantity:transaction.quantity});
    await client.query("COMMIT");
    await scheduleSheetsSync();
    res.json({message:"Catatan transaksi dihapus",new_quantity:nextStock});
  }catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
module.exports=router;
