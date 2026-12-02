require("dotenv").config();
const fs=require("fs");
const path=require("path");
const pool=require("../src/config/database");
(async()=>{
 try{
  const sql=fs.readFileSync(path.join(__dirname,"../database/schema.sql"),"utf8");
  await pool.query(sql);
  console.log("Database berhasil disiapkan.");
 }catch(e){console.error(e);process.exitCode=1;}
 finally{await pool.end();}
})();
