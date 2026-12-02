const router=require("express").Router();
const ExcelJS=require("exceljs");
const pool=require("../config/database");
const {requireAuth}=require("../middleware/auth");
const {allowRoles}=require("../middleware/roles");
const {logActivity}=require("../utils/audit");
const {scheduleSheetsSync,getSheetsSyncStatus}=require("../utils/google-sheets-sync");
router.use(requireAuth);
router.get("/summary",async(req,res,next)=>{
  try{
    const [items,incoming,outgoing,categories]=await Promise.all([
      pool.query("SELECT COALESCE(SUM(quantity),0)::int AS total, COUNT(*)::int AS kinds FROM items WHERE is_active=true"),
      pool.query("SELECT COALESCE(SUM(quantity),0)::int AS total FROM transactions WHERE type='IN'"),
      pool.query("SELECT COALESCE(SUM(quantity),0)::int AS total FROM transactions WHERE type='OUT'"),
      pool.query("SELECT COUNT(*)::int AS total FROM categories WHERE is_active=true")
    ]);
    res.json({items:items.rows[0],incoming:incoming.rows[0].total,outgoing:outgoing.rows[0].total,categories:categories.rows[0].total});
  }catch(e){next(e);}
});
router.get("/sheets-sync/status",allowRoles("super_admin","admin"),(req,res)=>res.json(getSheetsSyncStatus()));
router.post("/sheets-sync",allowRoles("super_admin","admin"),async(req,res,next)=>{
  try{
    const result=await scheduleSheetsSync();
    if(!result?.ok)return res.status(503).json({error:result?.error||"Sinkronisasi belum selesai",status:getSheetsSyncStatus()});
    res.json({message:result.pending?"Sinkronisasi sedang berjalan":"Spreadsheet berhasil disinkronkan",status:getSheetsSyncStatus()});
  }catch(error){next(error);}
});
router.get("/export/items.xlsx",async(req,res,next)=>{
  try{
    const r=await pool.query(`SELECT i.item_code,i.name,c.name AS category,i.quantity,i.damaged_quantity,i.condition,i.location,i.description
      FROM items i JOIN categories c ON c.id=i.category_id WHERE i.is_active=true ORDER BY i.name`);
    const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet("Inventaris");
    ws.columns=[
      {header:"Kode Barang",key:"item_code",width:18},{header:"Nama Barang",key:"name",width:28},
      {header:"Kategori",key:"category",width:24},{header:"Jumlah",key:"quantity",width:12},{header:"Jumlah Rusak",key:"damaged_quantity",width:14},
      {header:"Kondisi",key:"condition",width:16},{header:"Lokasi",key:"location",width:20},
      {header:"Keterangan",key:"description",width:32}
    ];
    ws.addRows(r.rows); ws.getRow(1).font={bold:true};
    res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition",'attachment; filename="inventaris-kantor.xlsx"');
    await wb.xlsx.write(res);res.end();
  }catch(e){next(e);}
});
router.post("/import/items.xlsx",allowRoles("super_admin","admin","staff"),require("express").raw({type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",limit:"5mb"}),async(req,res,next)=>{
  const client=await pool.connect();
  try{
    if(!Buffer.isBuffer(req.body)||!req.body.length) return res.status(400).json({error:"File spreadsheet tidak ditemukan"});
    const wb=new ExcelJS.Workbook();
    await wb.xlsx.load(req.body);
    const ws=wb.worksheets[0];
    if(!ws||ws.rowCount<2) return res.status(400).json({error:"Spreadsheet belum berisi data barang"});
    const headers=new Map();
    ws.getRow(1).eachCell((cell,col)=>headers.set(String(cell.value||"").trim().toLowerCase(),col));
    const required=["nama barang","kategori","jumlah"];
    const missing=required.filter(h=>!headers.has(h));
    if(missing.length) return res.status(400).json({error:`Kolom wajib tidak ditemukan: ${missing.join(", ")}`});
    const get=(row,label)=>row.getCell(headers.get(label)).text.trim();
    const parsed=[];
    const errors=[];
    for(let n=2;n<=ws.rowCount;n++){
      const row=ws.getRow(n);
      if(!row.hasValues) continue;
      const name=get(row,"nama barang"), category=get(row,"kategori"), quantityText=get(row,"jumlah");
      const quantity=Number(quantityText);
      const damagedQuantity=headers.has("jumlah rusak")&&get(row,"jumlah rusak")!==""?Number(get(row,"jumlah rusak")):0;
      if(!name||!category||!Number.isInteger(quantity)||quantity<0||!Number.isInteger(damagedQuantity)||damagedQuantity<0||damagedQuantity>quantity){errors.push(`Baris ${n}: nama, kategori, jumlah valid, dan jumlah rusak (0 sampai jumlah stok) wajib diisi`);continue;}
      parsed.push({row:n,name,category,quantity,damagedQuantity,condition:headers.has("kondisi")?get(row,"kondisi")||"Baik":"Baik",location:headers.has("lokasi")?get(row,"lokasi"):"",description:headers.has("keterangan")?get(row,"keterangan"):""});
    }
    if(errors.length) return res.status(400).json({error:errors.slice(0,10).join("; ")+(errors.length>10?`; dan ${errors.length-10} kesalahan lainnya`:"")});
    if(!parsed.length) return res.status(400).json({error:"Tidak ada baris barang untuk diimpor"});
    await client.query("BEGIN");
    const cats=await client.query("SELECT id,name FROM categories WHERE is_active=true");
    const categoryMap=new Map(cats.rows.map(c=>[c.name.trim().toLowerCase(),c.id]));
    const badCategories=parsed.filter(x=>!categoryMap.has(x.category.toLowerCase()));
    if(badCategories.length){await client.query("ROLLBACK");return res.status(400).json({error:`Kategori tidak ditemukan (baris ${badCategories.slice(0,10).map(x=>x.row).join(", ")}). Buat kategori terlebih dahulu.`});}
    for(const item of parsed){
      const code=`INV-${Date.now().toString().slice(-8)}-${Math.random().toString(36).slice(2,6).toUpperCase()}`;
      const result=await client.query("INSERT INTO items(item_code,name,category_id,quantity,damaged_quantity,condition,location,description) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",[code,item.name,categoryMap.get(item.category.toLowerCase()),item.quantity,item.damagedQuantity,item.condition,item.location,item.description]);
      if(item.quantity>0) await client.query("INSERT INTO transactions(item_id,user_id,type,quantity,notes) VALUES($1,$2,'IN',$3,'Stok awal dari impor spreadsheet')",[result.rows[0].id,req.session.user.id,item.quantity]);
    }
    await logActivity(client,req.session.user.id,"items.imported",{count:parsed.length});
    await client.query("COMMIT");
    await scheduleSheetsSync();
    res.json({imported:parsed.length,message:`${parsed.length} barang berhasil diimpor`});
  }catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
module.exports=router;
