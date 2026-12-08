require('dotenv').config();
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const SQLiteSessionStore = require('connect-sqlite3')(session);
const path = require('path');

const app = express();
const db = new SQLiteStore(process.env.DB_PATH || path.join(__dirname, 'br-players.db'));
const port = Number(process.env.PORT || 3000);
if (!process.env.SESSION_SECRET || !process.env.ADMIN_PASSWORD) {
  console.error('Set SESSION_SECRET and ADMIN_PASSWORD in environment variables. See .env.example');
  process.exit(1);
}
app.disable('x-powered-by');
// Render and similar platforms terminate TLS at a reverse proxy.
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '2mb' }));
app.use(session({
  name: 'brp.sid', secret: process.env.SESSION_SECRET,
  resave: false, saveUninitialized: false,
  store: new SQLiteSessionStore({ db: 'sessions.sqlite', dir: process.env.SESSION_DB_DIR || __dirname, table: 'sessions' }),
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 8 * 60 * 60 * 1000 }
}));

 db.exec(`
 CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT NOT NULL, server TEXT NOT NULL, wealth TEXT NOT NULL, change_text TEXT NOT NULL DEFAULT '—', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT NOT NULL, server TEXT NOT NULL, wealth TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS servers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '');
 `);
// Profile customization and player accounts (safe migrations for existing databases).
const addColumn = (table, column, definition) => { const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(x => x.name); if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`); };
addColumn('players','avatar_url',"TEXT NOT NULL DEFAULT ''");
addColumn('players','cover_url',"TEXT NOT NULL DEFAULT ''");
addColumn('players','theme',"TEXT NOT NULL DEFAULT 'purple'");
addColumn('players','about',"TEXT NOT NULL DEFAULT ''");
addColumn('players','property_text',"TEXT NOT NULL DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS player_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS profile_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, player_id INTEGER NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewed_at TEXT, review_note TEXT NOT NULL DEFAULT '');`);
// Canonical Black Russia server list: keep database IDs and player records, but
// seed every official server and expose them in the canonical numbered order.
const SERVER_ORDER = 'RED,GREEN,BLUE,YELLOW,ORANGE,PURPLE,LIME,PINK,CHERRY,BLACK,INDIGO,WHITE,MAGENTA,CRIMSON,GOLD,AZURE,PLATINUM,AQUA,GRAY,ICE,CHILLI,CHOCO,MOSCOW,SPB,UFA,SOCHI,KAZAN,SAMARA,ROSTOV,ANAPA,EKB,KRASNODAR,ARZAMAS,NOVOSIB,GROZNY,SARATOV,OMSK,IRKUTSK,VOLGOGRAD,VORONEZH,BELGOROD,MAKHACHKALA,VLADIKAVKAZ,VLADIVOSTOK,KALININGRAD,CHELYABINSK,KRASNOYARSK,CHEBOKSARY,KHABAROVSK,PERM,TULA,RYAZAN,MURMANSK,PENZA,KURSK,ARKHANGELSK,ORENBURG,KIROV,KEMEROVO,TYUMEN,TOLYATTI,IVANOVO,STAVROPOL,SMOLENSK,PSKOV,BRYANSK,OREL,YAROSLAVL,BARNAUL,LIPETSK,ULYANOVSK,YAKUTSK,TAMBOV,BRATSK,ASTRAKHAN,CHITA,KOSTROMA,VLADIMIR,KALUGA,NOVGOROD,TAGANROG,VOLOGDA,TVER,TOMSK,IZHEVSK,SURGUT,PODOLSK,MAGADAN,CHEREPOVETS,NORILSK,ASTANA,TASHKENT,MINSK'.split(',');
const isCanonicalServer = value => typeof value === 'string' && SERVER_ORDER.includes(value.trim().toUpperCase());
const upsertServer = db.prepare('INSERT OR IGNORE INTO servers(name,description) VALUES(?,?)');
SERVER_ORDER.forEach((name, index) => upsertServer.run(name, `Сервер Black Russia №${index + 1}`));
db.prepare(`DELETE FROM servers WHERE UPPER(name) NOT IN (${SERVER_ORDER.map(()=>'?' ).join(',')})`).run(...SERVER_ORDER);
const legacyServerMap = {'Южный':'RED','Центральный':'MOSCOW','Восточный':'KAZAN','Федеральный':'SPB','Северный':'UFA','Западный':'SOCHI','Приморский':'VLADIVOSTOK','Арзамас':'ARZAMAS'};
const migratePlayerServer = db.prepare('UPDATE players SET server=? WHERE server=?');
Object.entries(legacyServerMap).forEach(([oldName,newName]) => migratePlayerServer.run(newName,oldName));
const migrateSubmissionServer = db.prepare('UPDATE submissions SET server=? WHERE server=?');
Object.entries(legacyServerMap).forEach(([oldName,newName]) => migrateSubmissionServer.run(newName,oldName));
const count = db.prepare('SELECT COUNT(*) n FROM players').get().n;
if (!count) {
 const seed = db.prepare('INSERT INTO players(nickname,server,wealth,change_text) VALUES(?,?,?,?)');
 [
  ['Vladislav_Morgan','RED','2.45 млрд','+12.4%'],['Alex_Rich','MOSCOW','1.92 млрд','+8.7%'],
  ['Mark_Brown','KAZAN','1.74 млрд','+6.2%'],['Daniel_West','SPB','1.31 млрд','+4.9%'],
  ['Robert_Black','UFA','980 млн','+3.1%'],['Timur_Steel','SOCHI','875 млн','+2.8%'],
  ['Max_Royal','VLADIVOSTOK','760 млн','+2.1%'],['Leon_Trust','ARZAMAS','645 млн','+1.6%']
 ].forEach(x=>seed.run(...x));
}
const adminHash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12);
const loginLimiter = rateLimit({ windowMs: 15*60*1000, limit: 8, standardHeaders: true, legacyHeaders: false });
const submissionLimiter = rateLimit({ windowMs: 60*60*1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const adminOnly = (req,res,next) => req.session && req.session.admin ? next() : res.status(401).json({error:'Требуется вход администратора'});
const playerOnly = (req,res,next) => req.session && req.session.playerId ? next() : res.status(401).json({error:'Войдите в личный кабинет'});
const profileLimiter = rateLimit({windowMs:15*60*1000,limit:12,standardHeaders:true,legacyHeaders:false});
app.use('/api', (req,res,next)=>{res.set('Cache-Control','no-store');next()});
app.get('/api/health', (req,res)=>res.json({ok:true,service:'BR PLAYERS'}));
app.get('/api/players',(req,res)=>res.json(db.prepare('SELECT id,nickname,server,wealth,change_text AS changeText,avatar_url AS avatarUrl,cover_url AS coverUrl,theme,about,property_text AS propertyText FROM players ORDER BY id').all()));
app.get('/api/servers',(req,res)=>{const rows=db.prepare('SELECT id,name,description FROM servers').all();const order=new Map(SERVER_ORDER.map((name,index)=>[name,index]));rows.sort((a,b)=>(order.get(a.name.toUpperCase())??999)-(order.get(b.name.toUpperCase())??999));res.json(rows.filter(x=>order.has(x.name.toUpperCase())));});
app.post('/api/submissions',submissionLimiter,(req,res)=>{
 const {nickname,server,wealth}=req.body||{};
 if (![nickname,server,wealth].every(x=>typeof x==='string' && x.trim() && x.trim().length<=80)) return res.status(400).json({error:'Заполните все поля (до 80 символов)'});
 if(!isCanonicalServer(server)) return res.status(400).json({error:'Выберите сервер из актуального списка Black Russia'});
 const result=db.prepare('INSERT INTO submissions(nickname,server,wealth) VALUES(?,?,?)').run(nickname.trim(),server.trim().toUpperCase(),wealth.trim());
 res.status(201).json({ok:true,id:result.lastInsertRowid});
});
// Player account: registration is tied to an existing Forbes entry; the admin approves ownership first.
app.post('/api/player/register',profileLimiter,async(req,res)=>{
 const {playerId,password}=req.body||{}; if(!Number.isInteger(Number(playerId))||typeof password!=='string'||password.length<8||password.length>100)return res.status(400).json({error:'Укажите игрока и пароль от 8 до 100 символов'});
 const player=db.prepare('SELECT id FROM players WHERE id=?').get(Number(playerId)); if(!player)return res.status(404).json({error:'Игрок не найден в рейтинге'});
 if(db.prepare('SELECT id FROM player_accounts WHERE player_id=?').get(player.id))return res.status(409).json({error:'Для этого профиля уже создан кабинет'});
 const hash=await bcrypt.hash(password,12);db.prepare('INSERT INTO player_accounts(player_id,password_hash) VALUES(?,?)').run(player.id,hash);res.status(201).json({ok:true,message:'Кабинет создан. Для защиты профиля дождитесь подтверждения администратора.'});
});
app.post('/api/player/login',profileLimiter,async(req,res)=>{const {playerId,password}=req.body||{};const acc=db.prepare('SELECT * FROM player_accounts WHERE player_id=?').get(Number(playerId));if(!acc||typeof password!=='string'||!await bcrypt.compare(password,acc.password_hash))return res.status(401).json({error:'Неверный ID профиля или пароль'});req.session.regenerate(err=>{if(err)return res.status(500).json({error:'Ошибка сессии'});req.session.playerId=acc.player_id;res.json({ok:true});});});
app.get('/api/player/me',playerOnly,(req,res)=>{const player=db.prepare('SELECT id,nickname,server,wealth,avatar_url AS avatarUrl,cover_url AS coverUrl,theme,about,property_text AS propertyText FROM players WHERE id=?').get(req.session.playerId);if(!player)return res.status(404).json({error:'Профиль не найден'});const latest=db.prepare("SELECT status,review_note AS reviewNote,created_at AS createdAt FROM profile_requests WHERE player_id=? ORDER BY id DESC LIMIT 1").get(player.id);res.json({player,latestRequest:latest||null});});
app.post('/api/player/profile-request',playerOnly,profileLimiter,(req,res)=>{const {avatarUrl='',coverUrl='',theme='purple',about='',propertyText=''}=req.body||{};const validUrl=v=>typeof v==='string'&&v.length<=500&&(!v||/^https:\/\//i.test(v));if(!validUrl(avatarUrl)||!validUrl(coverUrl)||!['purple','blue','gold','red'].includes(theme)||typeof about!=='string'||about.length>500||typeof propertyText!=='string'||propertyText.length>1000)return res.status(400).json({error:'Проверьте ссылки и длину текста'});const pending=db.prepare("SELECT id FROM profile_requests WHERE player_id=? AND status='pending'").get(req.session.playerId);if(pending)return res.status(409).json({error:'У вас уже есть заявка на проверке'});const payload=JSON.stringify({avatarUrl,coverUrl,theme,about,propertyText});const result=db.prepare('INSERT INTO profile_requests(player_id,payload) VALUES(?,?)').run(req.session.playerId,payload);res.status(201).json({ok:true,id:result.lastInsertRowid});});
app.post('/api/player/logout',playerOnly,(req,res)=>{delete req.session.playerId;res.json({ok:true});});
app.get('/api/admin/profile-requests',adminOnly,(req,res)=>res.json(db.prepare("SELECT r.id,r.payload,r.created_at AS createdAt,p.nickname,p.server,p.id AS playerId FROM profile_requests r JOIN players p ON p.id=r.player_id WHERE r.status='pending' ORDER BY r.id DESC").all().map(x=>({...x,payload:JSON.parse(x.payload)}))));
app.post('/api/admin/profile-requests/:id/approve',adminOnly,(req,res)=>{const r=db.prepare("SELECT * FROM profile_requests WHERE id=? AND status='pending'").get(Number(req.params.id));if(!r)return res.status(404).json({error:'Заявка не найдена'});const d=JSON.parse(r.payload);db.prepare('UPDATE players SET avatar_url=?,cover_url=?,theme=?,about=?,property_text=? WHERE id=?').run(d.avatarUrl,d.coverUrl,d.theme,d.about,d.propertyText,r.player_id);db.prepare("UPDATE profile_requests SET status='approved',reviewed_at=CURRENT_TIMESTAMP WHERE id=?").run(r.id);res.json({ok:true});});
app.post('/api/admin/profile-requests/:id/reject',adminOnly,(req,res)=>{const note=String((req.body||{}).note||'').slice(0,300);const result=db.prepare("UPDATE profile_requests SET status='rejected',reviewed_at=CURRENT_TIMESTAMP,review_note=? WHERE id=? AND status='pending'").run(note,Number(req.params.id));if(!result.changes)return res.status(404).json({error:'Заявка не найдена'});res.json({ok:true});});
app.post('/api/admin/login',loginLimiter, async (req,res)=>{
 const {username,password}=req.body||{};
 const userOk=typeof username==='string' && username=== (process.env.ADMIN_USERNAME||'superadmin');
 const passOk=typeof password==='string' && await bcrypt.compare(password,adminHash);
 if (!userOk || !passOk) return res.status(401).json({error:'Неверный логин или пароль'});
 req.session.regenerate(err=>{if(err)return res.status(500).json({error:'Ошибка сессии'});req.session.admin=true;res.json({ok:true});});
});
app.post('/api/admin/logout',adminOnly,(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get('/api/admin/me',adminOnly,(req,res)=>res.json({authenticated:true}));
app.get('/api/admin/submissions',adminOnly,(req,res)=>res.json(db.prepare('SELECT * FROM submissions ORDER BY id DESC').all()));
app.delete('/api/admin/submissions/:id',adminOnly,(req,res)=>{db.prepare('DELETE FROM submissions WHERE id=?').run(Number(req.params.id));res.json({ok:true});});
app.post('/api/admin/submissions/:id/approve',adminOnly,(req,res)=>{
 const sub=db.prepare('SELECT * FROM submissions WHERE id=?').get(Number(req.params.id));
 if(!sub)return res.status(404).json({error:'Заявка не найдена'});
 if(!isCanonicalServer(sub.server))return res.status(400).json({error:'В заявке указан сервер, которого нет в актуальном списке'});
 const result=db.prepare('INSERT INTO players(nickname,server,wealth,change_text) VALUES(?,?,?,?)').run(sub.nickname,sub.server,sub.wealth,'Новый');
 db.prepare('DELETE FROM submissions WHERE id=?').run(sub.id);
 res.status(201).json({ok:true,id:result.lastInsertRowid});
});
app.post('/api/admin/servers',adminOnly,(req,res)=>res.status(403).json({error:'Список серверов Black Russia фиксированный и обновляется вместе с сервером сайта'}));
app.put('/api/admin/servers/:id',adminOnly,(req,res)=>{
 const {description=''}=req.body||{};
 const result=db.prepare('UPDATE servers SET description=? WHERE id=?').run(String(description).slice(0,200),Number(req.params.id));
 if(!result.changes)return res.status(404).json({error:'Сервер не найден'});res.json({ok:true});
});
app.delete('/api/admin/servers/:id',adminOnly,(req,res)=>res.status(403).json({error:'Нельзя удалить официальный сервер Black Russia'}));
app.get('/api/admin/export',adminOnly,(req,res)=>{res.set('Content-Disposition','attachment; filename="br-players-backup.json"');res.json({players:db.prepare('SELECT nickname,server,wealth,change_text AS changeText FROM players ORDER BY id').all(),servers:db.prepare('SELECT name,description FROM servers ORDER BY name').all(),exportedAt:new Date().toISOString()});});
app.post('/api/admin/import',adminOnly,(req,res)=>{
 const {players:items}=req.body||{};if(!Array.isArray(items)||items.length>2000)return res.status(400).json({error:'Некорректный файл или слишком много записей'});
 const insert=db.prepare('INSERT INTO players(nickname,server,wealth,change_text) VALUES(?,?,?,?)');
 const tx=db.transaction(rows=>{for(const p of rows){if(!p||![p.nickname,p.server,p.wealth].every(v=>typeof v==='string'&&v.trim()&&v.length<=80))throw new Error('Проверьте данные игроков');if(!isCanonicalServer(p.server))throw new Error('Неизвестный сервер: '+String(p.server));insert.run(p.nickname.trim(),p.server.trim().toUpperCase(),p.wealth.trim(),String(p.changeText||'—').slice(0,30));}});
 try{tx(items);res.json({ok:true,imported:items.length});}catch(e){res.status(400).json({error:e.message||'Не удалось импортировать'});}
});
app.post('/api/admin/players',adminOnly,(req,res)=>{
 const {nickname,server,wealth,changeText='—'}=req.body||{};
 if (![nickname,server,wealth].every(x=>typeof x==='string'&&x.trim()&&x.trim().length<=80)) return res.status(400).json({error:'Проверьте поля'});
 if(!isCanonicalServer(server))return res.status(400).json({error:'Выберите сервер из актуального списка'});
 const result=db.prepare('INSERT INTO players(nickname,server,wealth,change_text) VALUES(?,?,?,?)').run(nickname.trim(),server.trim().toUpperCase(),wealth.trim(),String(changeText).slice(0,30));res.status(201).json({id:result.lastInsertRowid});
});
app.put('/api/admin/players/:id',adminOnly,(req,res)=>{
 const {nickname,server,wealth,changeText='—'}=req.body||{};
 if (![nickname,server,wealth].every(x=>typeof x==='string'&&x.trim()&&x.trim().length<=80)) return res.status(400).json({error:'Проверьте поля'});
 if(!isCanonicalServer(server))return res.status(400).json({error:'Выберите сервер из актуального списка'});
 const result=db.prepare('UPDATE players SET nickname=?,server=?,wealth=?,change_text=? WHERE id=?').run(nickname.trim(),server.trim().toUpperCase(),wealth.trim(),String(changeText).slice(0,30),Number(req.params.id));
 if(!result.changes)return res.status(404).json({error:'Игрок не найден'});res.json({ok:true});
});
app.delete('/api/admin/players/:id',adminOnly,(req,res)=>{db.prepare('DELETE FROM players WHERE id=?').run(Number(req.params.id));res.json({ok:true});});
app.use(express.static(path.join(__dirname,'public')));
app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'index.html')));
app.listen(port,()=>console.log(`BR PLAYERS running on port ${port}`));
