const express=require("express");
const fs=require("fs");
const path=require("path");
const crypto=require("crypto");
const {URL}=require("url");
const app=express();
app.use(express.json({limit:"2mb"}));
app.use(express.static(__dirname));
const PORT=process.env.PORT||3000, ADMIN_PASSWORD=process.env.ADMIN_PASSWORD||"CHANGE_ME_NOW";
const DATA_DIR=process.env.DATA_DIR||path.join(__dirname,"data"), DB=path.join(DATA_DIR,"jntv.json");
fs.mkdirSync(DATA_DIR,{recursive:true});
let db={devices:[],sessions:{}};
try{db={...db,...JSON.parse(fs.readFileSync(DB,"utf8"))}}catch{}
function save(){fs.writeFileSync(DB,JSON.stringify(db,null,2))}
function id(){return crypto.randomBytes(16).toString("hex")}
function macValid(s){return /^JN-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/i.test(String(s||""))}
function keyValid(s){return /^[A-F0-9]{4}(?:-[A-F0-9]{4}){3}$/i.test(String(s||""))}
function device(req){return db.devices.find(d=>d.mac===String(req.headers["x-device-mac"]||"").toUpperCase()&&d.key===String(req.headers["x-device-key"]||"").toUpperCase())}
function active(d){return !!(d&&d.active&&(!d.expiresAt||new Date(d.expiresAt).getTime()>Date.now()))}
function admin(req,res,next){const t=String(req.headers.authorization||"").replace(/^Bearer /,"");if(!db.sessions[t])return res.status(401).json({error:"Sesión administrativa inválida"});next()}
app.post("/api/register",(req,res)=>{let mac=String(req.body.mac||"").toUpperCase(),key=String(req.body.key||"").toUpperCase();if(!macValid(mac)||!keyValid(key))return res.status(400).json({error:"Identificador inválido"});let d=db.devices.find(x=>x.mac===mac);if(!d){d={mac,key,active:false,expiresAt:null,playlists:[],createdAt:new Date().toISOString()};db.devices.push(d);save()}else if(d.key!==key)return res.status(409).json({error:"Este identificador ya existe"});res.json({ok:true,mac:d.mac})});
app.get("/api/status",(req,res)=>{const d=db.devices.find(x=>x.mac===String(req.headers["x-device-mac"]||"").toUpperCase()&&x.key===String(req.headers["x-device-key"]||"").toUpperCase());res.json({registered:!!d,active:active(d),expiresAt:d?.expiresAt||null})});
app.post("/api/admin/login",(req,res)=>{if(String(req.body.password||"")!==ADMIN_PASSWORD)return res.status(401).json({error:"Contraseña incorrecta"});const token=id();db.sessions[token]=Date.now();save();res.json({token})});
app.post("/api/admin/logout",admin,(req,res)=>{delete db.sessions[String(req.headers.authorization||"").replace(/^Bearer /,"")];save();res.json({ok:true})});
app.get("/api/admin/devices",admin,(req,res)=>res.json(db.devices.map(({mac,key,active,expiresAt,createdAt,playlists})=>({mac,key,active,expiresAt,createdAt,playlists:playlists.length}))));
app.post("/api/admin/devices",admin,(req,res)=>{const mac=String(req.body.mac||"").toUpperCase(),key=String(req.body.key||"").toUpperCase(),expiresAt=req.body.expiresAt||null;if(!macValid(mac)||!keyValid(key))return res.status(400).json({error:"Formato MAC o KEY inválido"});let d=db.devices.find(x=>x.mac===mac);if(d&&d.key!==key)return res.status(409).json({error:"La MAC ya está asociada a otra KEY"});if(!d){d={mac,key,active:true,expiresAt,playlists:[],createdAt:new Date().toISOString()};db.devices.push(d)}else{d.active=true;d.expiresAt=expiresAt}save();res.json({ok:true})});
app.patch("/api/admin/devices/:mac",admin,(req,res)=>{const d=db.devices.find(x=>x.mac===String(req.params.mac).toUpperCase());if(!d)return res.status(404).json({error:"Dispositivo no encontrado"});if(typeof req.body.active==="boolean")d.active=req.body.active;if("expiresAt" in req.body)d.expiresAt=req.body.expiresAt||null;save();res.json({ok:true})});
app.delete("/api/admin/devices/:mac",admin,(req,res)=>{db.devices=db.devices.filter(x=>x.mac!==String(req.params.mac).toUpperCase());save();res.json({ok:true})});
app.get("/api/device/playlists",(req,res)=>{const d=device(req);if(!active(d))return res.status(403).json({error:"Dispositivo pendiente de activación o vencido"});res.json(d.playlists.map(({id,name,type})=>({id,name,type})))});
app.post("/api/admin/devices/:mac/playlists",admin,(req,res)=>{const d=db.devices.find(x=>x.mac===String(req.params.mac).toUpperCase());if(!d)return res.status(404).json({error:"Dispositivo no encontrado"});const {name,type,url,server,username,password}=req.body;if(!name||!["m3u","xtream"].includes(type))return res.status(400).json({error:"Datos incompletos"});if(type==="m3u"){try{const u=new URL(url);if(!["http:","https:"].includes(u.protocol))throw 0}catch{return res.status(400).json({error:"URL M3U inválida"})}}else{try{const u=new URL(server);if(!["http:","https:"].includes(u.protocol)||!username||!password)throw 0}catch{return res.status(400).json({error:"Datos Xtream inválidos"})}}d.playlists.push({id:id(),name,type,url,server,username,password,createdAt:new Date().toISOString()});save();res.json({ok:true})});
app.delete("/api/admin/devices/:mac/playlists/:pid",admin,(req,res)=>{const d=db.devices.find(x=>x.mac===String(req.params.mac).toUpperCase());if(!d)return res.status(404).json({error:"Dispositivo no encontrado"});d.playlists=d.playlists.filter(p=>p.id!==req.params.pid);save();res.json({ok:true})});
async function remote(u){const url=new URL(u);if(!["http:","https:"].includes(url.protocol)||/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0)/i.test(url.hostname))throw Error("Destino no permitido");const r=await fetch(url,{signal:AbortSignal.timeout(25000),headers:{"User-Agent":"JN-TV/1.0"}});if(!r.ok)throw Error("Fuente respondió "+r.status);return r}
app.get("/api/device/content/:pid",async(req,res)=>{try{const d=device(req);if(!active(d))return res.status(403).json({error:"Dispositivo no activado"});const p=d.playlists.find(x=>x.id===req.params.pid);if(!p)return res.status(404).json({error:"Lista no encontrada"});let text;if(p.type==="m3u"){const r=await remote(p.url);text=await r.text()}else{const base=p.server.replace(/\/$/,"")+"/player_api.php?"+new URLSearchParams({username:p.username,password:p.password,action:"get_live_streams"});const r=await remote(base),items=await r.json();text="#EXTM3U\n"+items.map(x=>"#EXTINF:-1 group-title=\""+String(x.category_name||"").replace(/[\"\r\n]/g,"")+"\","+String(x.name||"Canal").replace(/[\r\n]/g,"")+"\n"+p.server.replace(/\/$/,"")+"/live/"+encodeURIComponent(p.username)+"/"+encodeURIComponent(p.password)+"/"+x.stream_id+"."+String(x.container_extension||"ts").replace(/[^a-z0-9]/gi,"")).join("\n")}res.type("text/plain").send(text)}catch(e){res.status(502).json({error:e.message||"No se pudo cargar la lista"})}});
app.get("/health",(req,res)=>res.json({ok:true,app:"JN TV"}));
app.listen(PORT,"0.0.0.0",()=>console.log("JN TV listo en "+PORT));
