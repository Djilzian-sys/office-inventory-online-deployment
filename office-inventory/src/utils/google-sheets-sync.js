const crypto=require("crypto");
const pool=require("../config/database");

const spreadsheetId=process.env.GOOGLE_SHEETS_SPREADSHEET_ID||"1zIAUnSiX5f3L9F64kPa5q5GcXQqJ9UxzKM-M3EuZG7g";
let cachedToken=null,tokenExpiresAt=0,syncRunning=false,syncPending=false,missingCredentialsWarned=false;
let lastSyncAttempt=null,lastSyncSuccess=null,lastSyncError=null;

function configured(){return Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL&&process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY);}
function base64url(value){return Buffer.from(value).toString("base64url");}
async function accessToken(){
  if(cachedToken&&Date.now()<tokenExpiresAt-60000)return cachedToken;
  const now=Math.floor(Date.now()/1000);
  const header=base64url(JSON.stringify({alg:"RS256",typ:"JWT"}));
  const payload=base64url(JSON.stringify({iss:process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,scope:"https://www.googleapis.com/auth/spreadsheets",aud:"https://oauth2.googleapis.com/token",iat:now,exp:now+3600}));
  const unsigned=`${header}.${payload}`;
  const key=process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g,"\n");
  const signature=crypto.sign("RSA-SHA256",Buffer.from(unsigned),key).toString("base64url");
  const response=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:`${unsigned}.${signature}`})});
  const data=await response.json();
  if(!response.ok)throw new Error(`Google OAuth gagal: ${data.error_description||data.error||response.status}`);
  cachedToken=data.access_token;tokenExpiresAt=Date.now()+Number(data.expires_in||3600)*1000;
  return cachedToken;
}
async function sheetsRequest(path,options={}){
  const token=await accessToken();
  const response=await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}${path}`,{...options,headers:{Authorization:`Bearer ${token}`,...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(`Google Sheets API gagal (${response.status}): ${data.error?.message||"periksa izin dan nama tab"}`);
  return data;
}
function quoteTab(tab){return `'${String(tab).replace(/'/g,"''")}'`;}
function columnName(index){let s="";for(let n=index+1;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;}
function normalize(value){return String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase().replace(/\s+/g," ");}
function summaryCode(categoryId,name){let hash=2166136261;for(const char of `${categoryId}:${name}`){hash^=char.charCodeAt(0);hash=Math.imul(hash,16777619);}return `GRP-${String(categoryId).slice(-3)}-${(hash>>>0).toString(36).toUpperCase()}`;}
function groupSummaryRows(rows){const groups=new Map();for(const item of rows){const name=String(item.name||"").trim().replace(/\s+/g," "),key=name.toLowerCase();let group=groups.get(key);if(!group){group={...item,name,item_count:0,quantity:0,damaged_quantity:0};groups.set(key,group);}group.item_count++;group.quantity+=Number(item.quantity)||0;group.damaged_quantity+=Number(item.damaged_quantity)||0;}return [...groups.values()].map(group=>({...group,item_code:group.item_count>1?summaryCode(group.category_id,group.name):group.item_code,stock_final:Math.max(group.quantity-group.damaged_quantity,0),note:group.damaged_quantity?`RUSAK ${group.damaged_quantity}`:""})).sort((a,b)=>a.name.localeCompare(b.name,"id"));}

async function syncTab(tab,rows,aliases,requiredFields,tabVariable){
  tab=String(tab||"").trim();
  if(!tab)throw new Error(`Nama tab Google Sheets belum dikonfigurasi; isi ${tabVariable} di Environment Variables Vercel`);
  const quoted=quoteTab(tab);
  const result=await sheetsRequest(`/values/${encodeURIComponent(`${quoted}!A1:Z1`)}`);
  let headers=result.values?.[0]||[];
  if(!headers.length)throw new Error(`Tab ${tab}: header baris pertama tidak ditemukan`);
  if(aliases.get("jumlah barang kembali")==="total_returned"&&!headers.some(header=>normalize(header)==="jumlah barang kembali")){
    const index=headers.length,column=columnName(index);
    const existing=await sheetsRequest(`/values/${encodeURIComponent(`${quoted}!${column}2:${column}10000`)}`);
    if((existing.values||[]).some(row=>row.some(value=>String(value??"").trim())))throw new Error(`Tab ${tab}: kolom ${column} sudah berisi data; tambahkan header "Jumlah Barang Kembali" di ${column}1 agar tidak tertimpa`);
    await sheetsRequest(`/values/${encodeURIComponent(`${quoted}!${column}1`)}?valueInputOption=RAW`,{method:"PUT",body:JSON.stringify({values:[["Jumlah Barang Kembali"]]})});
    headers=[...headers,"Jumlah Barang Kembali"];
  }
  if(aliases.get("kondisi")==="condition"&&!headers.some(header=>normalize(header)==="kondisi")){
    const index=headers.length,column=columnName(index);
    const existing=await sheetsRequest(`/values/${encodeURIComponent(`${quoted}!${column}2:${column}10000`)}`);
    if((existing.values||[]).some(row=>row.some(value=>String(value??"").trim())))throw new Error(`Tab ${tab}: kolom ${column} sudah berisi data; tambahkan header "Kondisi" di ${column}1 agar tidak tertimpa`);
    await sheetsRequest(`/values/${encodeURIComponent(`${quoted}!${column}1`)}?valueInputOption=RAW`,{method:"PUT",body:JSON.stringify({values:[["Kondisi"]]})});
    headers=[...headers,"Kondisi"];
  }
  const columns=[];
  headers.forEach((header,index)=>{
    const normalized=normalize(header);
    let field=aliases.get(normalized);
    if(normalized==="jumlah"&&index>0){
      const previous=normalize(headers[index-1]);
      if(previous==="barang masuk")field="total_in";
      else if(previous==="barang keluar")field="total_out";
    }
    if(field)columns.push({index,field});
  });
  const mapped=new Set(columns.map(c=>c.field));
  const missing=requiredFields.filter(field=>!mapped.has(field));
  if(missing.length)throw new Error(`Tab ${tab}: header kolom wajib tidak ditemukan (${missing.join(", ")})`);
  const data=[];
  const clear=[];
  for(const {index,field} of columns){
    const range=`${quoted}!${columnName(index)}2:${columnName(index)}10000`;
    clear.push({range});
    if(rows.length)data.push({range:`${quoted}!${columnName(index)}2`,majorDimension:"ROWS",values:rows.map(row=>[row[field]??""])});
  }
  if(clear.length)await sheetsRequest(`/values:batchClear`,{method:"POST",body:JSON.stringify({ranges:clear.map(x=>x.range)})});
  if(data.length)await sheetsRequest(`/values:batchUpdate`,{method:"POST",body:JSON.stringify({valueInputOption:"RAW",data})});
}
async function syncNow(){
  const [items,categories]=await Promise.all([
    pool.query(`SELECT i.item_code,i.name,i.category_id,c.name AS category,i.quantity,i.damaged_quantity,GREATEST(i.quantity-i.damaged_quantity,0)::int AS stock_final,i.condition,i.location,i.description,
        COALESCE(t.total_in,0)::int AS total_in,COALESCE(t.total_out,0)::int AS total_out,COALESCE(t.total_returned,0)::int AS total_returned,
        COALESCE(concat_ws(' / ',NULLIF(latest.recipient,''),NULLIF(latest.purpose,'')),'') AS recipient_purpose
      FROM items i JOIN categories c ON c.id=i.category_id
      LEFT JOIN (SELECT item_id,SUM(quantity) FILTER (WHERE type='IN') AS total_in,SUM(quantity) FILTER (WHERE type='OUT') AS total_out,SUM(quantity) FILTER (WHERE type='RETURN') AS total_returned FROM transactions GROUP BY item_id) t ON t.item_id=i.id
      LEFT JOIN (SELECT DISTINCT ON(item_id) item_id,recipient,purpose FROM transactions ORDER BY item_id,created_at DESC,id DESC) latest ON latest.item_id=i.id
      WHERE i.is_active=true ORDER BY i.name`),
    pool.query(`SELECT c.name,c.description,p.name AS parent_name FROM categories c LEFT JOIN categories p ON p.id=c.parent_id WHERE c.is_active=true ORDER BY c.name`)
  ]);
  const itemAliases=new Map([["kode barang","item_code"],["kode","item_code"],["nama barang","name"],["nama","name"],["kategori","category"],["kategori barang","category"],["barang masuk","incoming_item_name"],["jumlah barang masuk","total_in"],["barang keluar","outgoing_item_name"],["jumlah barang keluar","total_out"],["jumlah barang kembali","total_returned"],["barang kembali","returned_item_name"],["qty","stock_final"],["jumlah barang","quantity"],["stok","quantity"],["jumlah stok","quantity"],["jumlah rusak","damaged_quantity"],["barang rusak","damaged_quantity"],["kondisi","condition"],["lokasi","location"],["keterangan","description"],["deskripsi","description"],["penerima/keperluan","recipient_purpose"],["penerima / keperluan","recipient_purpose"]]);
  const summaryAliases=new Map([["kode","item_code"],["kode barang","item_code"],["nama barang","name"],["qty","stock_final"],["stok awal","quantity"],["jumlah rusak","damaged_quantity"],["stok akhir","stock_final"],["note","note"],["catatan","note"]]);
  const categoryAliases=new Map([["nama kategori","name"],["kategori barang","name"],["kategori","name"],["nama","name"],["deskripsi","description"],["keterangan","description"],["kategori induk","parent_name"],["induk","parent_name"]]);
  const mappings=process.env.GOOGLE_SHEETS_TAB_CATEGORY_MAP?JSON.parse(process.env.GOOGLE_SHEETS_TAB_CATEGORY_MAP):{
    "LOGISTIK PRODUKSI":["Logistik Produksi"],
    "LOGISTIK HOSPITALITY":["Logistik Hospitality","Hospitality"],
    "BARANG STUDIO":["Logistik Studio","Barang Studio"]
  };
  const categoryNames=new Map(categories.rows.map(row=>[normalize(row.name),row.name]));
  const configuredTabs=(process.env.GOOGLE_SHEETS_ITEMS_TABS||"").split(",").map(tab=>tab.trim()).filter(Boolean);
  const tabs=configuredTabs.length?configuredTabs:["LOGISTIK PRODUKSI","LOGISTIK HOSPITALITY","BARANG STUDIO"];
  for(const tab of tabs){
    const requested=mappings[tab];
    const names=(Array.isArray(requested)?requested:[requested||tab]).map(normalize);
    const matches=[...categoryNames.entries()].filter(([normalized])=>names.includes(normalized)).map(([,name])=>name);
    if(!matches.length)throw new Error(`Tab ${tab}: kategori terkait tidak ditemukan; atur GOOGLE_SHEETS_TAB_CATEGORY_MAP`);
    const rows=items.rows.filter(item=>matches.includes(item.category)).map(item=>({
      ...item,
      incoming_item_name:item.total_in>0?item.name:"",
      outgoing_item_name:item.total_out>0?item.name:"",
      returned_item_name:item.total_returned>0?item.name:""
    }));
    await syncTab(tab,rows,itemAliases,["name"],"GOOGLE_SHEETS_ITEMS_TABS");
    const normalizedTab=normalize(tab);
    const summaryTab=normalizedTab==="logistik produksi"?(process.env.GOOGLE_SHEETS_PRODUCTION_SUMMARY_TAB||"DATA BARANG PRODUKSI"):
      normalizedTab==="logistik hospitality"?(process.env.GOOGLE_SHEETS_HOSPITALITY_SUMMARY_TAB||"DATA BARANG HOSPITALITY"):null;
    if(summaryTab){
      const summaryRows=groupSummaryRows(rows);
      await syncTab(summaryTab,summaryRows,summaryAliases,["item_code","name","stock_final"],"GOOGLE_SHEETS_PRODUCTION_SUMMARY_TAB atau GOOGLE_SHEETS_HOSPITALITY_SUMMARY_TAB");
    }
  }
  const categoriesTab=(process.env.GOOGLE_SHEETS_CATEGORIES_TAB||"").trim();
  if(categoriesTab)await syncTab(categoriesTab,categories.rows,categoryAliases,["name"],"GOOGLE_SHEETS_CATEGORIES_TAB");
  console.info(`Google Sheets tersinkron: ${tabs.join(", ")} (${items.rows.length} barang aktif)`);
}
async function runSync(){
  if(syncRunning){syncPending=true;return {ok:true,pending:true};}
  syncRunning=true;
  lastSyncAttempt=new Date().toISOString();
  let finalError=null;
  try{
    let attempt=0;
    while(true){
      syncPending=false;
      try{
        await syncNow();
        attempt=0;
        finalError=null;
        lastSyncSuccess=new Date().toISOString();
        lastSyncError=null;
        if(!syncPending)break;
      }catch(error){
        attempt++;
        finalError=error.message;
        console.error(`Sinkronisasi Google Sheets gagal (percobaan ${attempt}/3):`,error.message);
        if(attempt>=3)break;
        await new Promise(resolve=>setTimeout(resolve,attempt*2000));
      }
    }
  }finally{syncRunning=false;}
  if(finalError)lastSyncError=finalError;
  return {ok:!finalError,error:finalError||null,pending:false};
}
async function scheduleSheetsSync(){
  if(!configured()){
    if(!missingCredentialsWarned){console.warn("Sinkronisasi Google Sheets nonaktif: atur GOOGLE_SERVICE_ACCOUNT_EMAIL dan GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY pada environment server");missingCredentialsWarned=true;}
    lastSyncError="Kredensial Google Sheets belum dikonfigurasi pada server";
    return {ok:false,error:lastSyncError};
  }
  return runSync();
}
function getSheetsSyncStatus(){return {configured:configured(),lastAttempt:lastSyncAttempt,lastSuccess:lastSyncSuccess,lastError:lastSyncError};}
module.exports={scheduleSheetsSync,getSheetsSyncStatus};
