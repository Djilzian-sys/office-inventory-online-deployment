require("dotenv").config();
const readline=require("readline");
const bcrypt=require("bcrypt");
const pool=require("../src/config/database");
const rl=readline.createInterface({input:process.stdin,output:process.stdout});
const ask=q=>new Promise(resolve=>rl.question(q,resolve));
(async()=>{
 try{
  const name=await ask("Nama admin: ");
  const email=await ask("Email admin: ");
  const password=await ask("Password (minimal 10 karakter): ");
  if(password.length<10)throw new Error("Password terlalu pendek.");
  const hash=await bcrypt.hash(password,12);
  await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES($1,$2,$3,'super_admin')",[name,email.toLowerCase(),hash]);
  console.log("Super admin berhasil dibuat.");
 }catch(e){console.error(e.message);}
 finally{rl.close();await pool.end();}
})();
