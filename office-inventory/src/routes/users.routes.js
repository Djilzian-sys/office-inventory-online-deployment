const router=require("express").Router();
const bcrypt=require("bcrypt");
const pool=require("../config/database");
const {requireAuth}=require("../middleware/auth");
const {allowRoles}=require("../middleware/roles");
const {logActivity}=require("../utils/audit");
router.use(requireAuth,allowRoles("super_admin","admin"));
router.get("/",async(req,res,next)=>{
  try{const r=await pool.query("SELECT id,name,email,role,is_active,created_at FROM users ORDER BY created_at DESC");res.json(r.rows);}
  catch(e){next(e);}
});
router.post("/",async(req,res,next)=>{
  const client=await pool.connect();
  try{
    const {name,email,password,role="staff"}=req.body;
    if(!name||!email||!password||password.length<10||!["admin","staff","viewer"].includes(role))
      return res.status(400).json({error:"Nama, email, password minimal 10 karakter, dan role valid wajib diisi"});
    const hash=await bcrypt.hash(password,12);
    await client.query("BEGIN");
    const r=await client.query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,name,email,role,is_active",[name,email.toLowerCase(),hash,role]);
    await logActivity(client,req.session.user.id,"user.created",{user_id:r.rows[0].id,email});
    await client.query("COMMIT");res.status(201).json(r.rows[0]);
  }catch(e){await client.query("ROLLBACK");next(e);}
  finally{client.release();}
});
router.patch("/:id",async(req,res,next)=>{
  const client=await pool.connect();
  try{
    const userId=Number(req.params.id);
    if(!Number.isInteger(userId)||userId<1)return res.status(400).json({error:"ID pengguna tidak valid"});
    await client.query("BEGIN");
    const existing=await client.query("SELECT id,name,email,role,is_active FROM users WHERE id=$1 FOR UPDATE",[userId]);
    if(!existing.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Pengguna tidak ditemukan"});}
    const current=existing.rows[0];
    if(current.role==="super_admin"&&req.session.user.role!=="super_admin"){
      await client.query("ROLLBACK");return res.status(403).json({error:"Hanya super admin yang dapat mengubah profil super admin"});
    }
    const name=req.body.name===undefined?current.name:String(req.body.name).trim();
    const email=req.body.email===undefined?current.email:String(req.body.email).trim().toLowerCase();
    const role=req.body.role===undefined?current.role:String(req.body.role);
    const isActive=req.body.is_active===undefined?current.is_active:req.body.is_active===true;
    if(!name||!email||!(["super_admin","admin","staff","viewer"].includes(role))){await client.query("ROLLBACK");return res.status(400).json({error:"Nama, email, dan role yang valid wajib diisi"});}
    if(role==="super_admin"&&req.session.user.role!=="super_admin"){
      await client.query("ROLLBACK");return res.status(403).json({error:"Hanya super admin yang dapat menetapkan role super admin"});
    }
    if(userId===Number(req.session.user.id)&&(!isActive||role!==current.role)){
      await client.query("ROLLBACK");return res.status(400).json({error:"Akun sendiri tidak dapat dinonaktifkan atau mengganti role dari halaman ini"});
    }
    if(req.body.password!==undefined&&String(req.body.password).length<10){await client.query("ROLLBACK");return res.status(400).json({error:"Password baru minimal 10 karakter"});}
    const values=[name,email,role,isActive,userId];
    let query="UPDATE users SET name=$1,email=$2,role=$3,is_active=$4";
    if(req.body.password!==undefined){values.push(await bcrypt.hash(String(req.body.password),12));query+=",password_hash=$6";}
    query+=" WHERE id=$5";
    query+=" RETURNING id,name,email,role,is_active,created_at";
    const updated=await client.query(query,values);
    await logActivity(client,req.session.user.id,"user.updated",{user_id:userId,email:updated.rows[0].email,role:updated.rows[0].role,is_active:updated.rows[0].is_active,password_changed:req.body.password!==undefined});
    await client.query("COMMIT");
    if(userId===Number(req.session.user.id))Object.assign(req.session.user,{name,email});
    res.json(updated.rows[0]);
  }catch(e){await client.query("ROLLBACK");if(e.code==="23505")return res.status(409).json({error:"Email sudah digunakan pengguna lain"});next(e);}
  finally{client.release();}
});
router.delete("/:id",async(req,res,next)=>{
  try{
    const userId=Number(req.params.id);
    if(!Number.isInteger(userId)||userId<1)return res.status(400).json({error:"ID pengguna tidak valid"});
    if(userId===Number(req.session.user.id))return res.status(400).json({error:"Akun yang sedang digunakan tidak dapat dihapus"});
    const target=await pool.query("SELECT id,role FROM users WHERE id=$1",[userId]);
    if(!target.rowCount)return res.status(404).json({error:"Pengguna tidak ditemukan"});
    if(target.rows[0].role==="super_admin"&&req.session.user.role!=="super_admin")return res.status(403).json({error:"Hanya super admin yang dapat menonaktifkan profil super admin"});
    const client=await pool.connect();
    try{
      await client.query("BEGIN");
      const result=await client.query("UPDATE users SET is_active=false WHERE id=$1 AND is_active=true RETURNING id,email",[userId]);
      if(!result.rowCount){await client.query("ROLLBACK");return res.status(404).json({error:"Pengguna sudah nonaktif"});}
      await logActivity(client,req.session.user.id,"user.deactivated",{user_id:userId,email:result.rows[0].email});
      await client.query("COMMIT");
      res.json({message:"Profil pengguna dinonaktifkan"});
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }catch(e){next(e);}
});
module.exports=router;
