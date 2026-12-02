document.getElementById("loginForm").addEventListener("submit",async e=>{
 e.preventDefault();const form=new FormData(e.currentTarget);
 const r=await fetch("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(form))});
 const data=await r.json();if(!r.ok){document.getElementById("error").textContent=data.error||"Login gagal";return;}
 location.href="/";
});
fetch("/api/auth/me").then(r=>{if(r.ok)location.href="/";});
