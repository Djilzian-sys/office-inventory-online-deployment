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
module.exports=router;
