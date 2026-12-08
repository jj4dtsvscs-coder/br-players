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
 CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT NOT NULL, server TEXT NOT NULL, wealth TEXT NOT NULL, change_text TEXT NOT NULL DEFAULT '—', property_text TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT NOT NULL, server TEXT NOT NULL, wealth TEXT NOT NULL, property_text TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS servers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '');
 `);
// Мягкая миграция существующей базы данных
for (const [table, column] of [['players', 'property_text'], ['submissions', 'property_text']]) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some(c => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  }
}

const serverNames = [
'RED','GREEN','BLUE','YELLOW','ORANGE','PURPLE','LIME','PINK','CHERRY','BLACK',
'INDIGO','WHITE','MAGENTA','CRIMSON','GOLD','AZURE','PLATINUM','AQUA','GRAY','ICE',
'CHILLI','CHOCO','MOSCOW','SPB','UFA','SOCHI','KAZAN','SAMARA','ROSTOV','ANAPA',
'EKB','KRASNODAR','ARZAMAS','NOVOSIB','GROZNY','SARATOV','OMSK','IRKUTSK','VOLGOGRAD',
'VORONEZH','BELGOROD','MAKHACHKALA','VLADIKAVKAZ','VLADIVOSTOK','KALININGRAD',
'CHELYABINSK','KRASNOYARSK','CHEBOKSARY','KHABAROVSK','PERM','TULA','RYAZAN',
'MURMANSK','PENZA','KURSK','ARKHANGELSK','ORENBURG','KIROV','KEMEROVO','TYUMEN',
'TOLYATTI','IVANOVO','STAVROPOL','SMOLENSK','PSKOV','BRYANSK','OREL','YAROSLAVL',
'BARNAUL','LIPETSK','ULYANOVSK','YAKUTSK','TAMBOV','BRATSK','ASTRAKHAN','CHITA',
'KOSTROMA','VLADIMIR','KALUGA','NOVGOROD','TAGANROG','VOLOGDA','TVER','TOMSK',
'IZHEVSK','SURGUT','PODOLSK','MAGADAN','CHEREPOVETS','NORILSK','ASTANA','TASHKENT','MINSK'
];
const addServer = db.prepare('INSERT OR IGNORE INTO servers(name,description) VALUES(?,?)');
serverNames.forEach((name, i) => addServer.run(name, `Сервер Black Russia №${i + 1}`));
// Убираем старые тестовые названия серверов, оставшиеся от первоначальной версии.
const legacyMap = {'Южный':'RED','Центральный':'MOSCOW','Восточный':'KAZAN','Федеральный':'SPB','Северный':'UFA','Западный':'SOCHI','Приморский':'VLADIVOSTOK','Арзамас':'ARZAMAS'};
for (const [oldName, newName] of Object.entries(legacyMap)) {
  db.prepare('UPDATE players SET server=? WHERE server=?').run(newName, oldName);
  db.prepare('UPDATE submissions SET server=? WHERE server=?').run(newName, oldName);
}
const placeholders = serverNames.map(() => '?').join(',');
db.prepare(`DELETE FROM servers WHERE name NOT IN (${placeholders})`).run(...serverNames);



const count = db.prepare('SELECT COUNT(*) n FROM players').get().n;
if (!count) {
 const seed = db.prepare('INSERT INTO players(nickname,server,wealth,change_text) VALUES(?,?,?,?)');
 [
  ['Vladislav_Morgan','Южный','2.45 млрд','+12.4%'],['Alex_Rich','Центральный','1.92 млрд','+8.7%'],
  ['Mark_Brown','Восточный','1.74 млрд','+6.2%'],['Daniel_West','Федеральный','1.31 млрд','+4.9%'],
  ['Robert_Black','Северный','980 млн','+3.1%'],['Timur_Steel','Западный','875 млн','+2.8%'],
  ['Max_Royal','Приморский','760 млн','+2.1%'],['Leon_Trust','Арзамас','645 млн','+1.6%']
 ].forEach(x=>seed.run(...x));
}
const adminHash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12);
const loginLimiter = rateLimit({ windowMs: 15*60*1000, limit: 8, standardHeaders: true, legacyHeaders: false });
const submissionLimiter = rateLimit({ windowMs: 60*60*1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const adminOnly = (req,res,next) => req.session && req.session.admin ? next() : res.status(401).json({error:'Требуется вход администратора'});
app.use('/api', (req,res,next)=>{res.set('Cache-Control','no-store');next()});
app.get('/api/health', (req,res)=>res.json({ok:true,service:'BR PLAYERS'}));
app.get('/api/players',(req,res)=>res.json(db.prepare('SELECT id,nickname,server,wealth,change_text AS changeText,property_text AS propertyText FROM players ORDER BY id').all()));
app.get('/api/servers',(req,res)=>res.json(db.prepare('SELECT id,name,description FROM servers ORDER BY name').all()));
app.get('/api/players/:id',(req,res)=>{
 const player=db.prepare('SELECT id,nickname,server,wealth,change_text AS changeText,property_text AS propertyText,created_at AS createdAt FROM players WHERE id=?').get(Number(req.params.id));
 if(!player)return res.status(404).json({error:'Игрок не найден'});
 const wealthValue = value => {
  const m=String(value||'').toLowerCase().replace(',', '.').match(/[0-9]+(?:\\.[0-9]+)?/);
  if(!m)return 0;
  const n=Number(m[0]);
  if(/трлн|триллион/.test(value))return n*1e12;
  if(/млрд|миллиард/.test(value))return n*1e9;
  if(/млн|миллион/.test(value))return n*1e6;
  if(/тыс|тысяч/.test(value))return n*1e3;
  return n;
 };
 const peers=db.prepare('SELECT id,wealth FROM players WHERE server=?').all(player.server)
   .sort((a,b)=>wealthValue(b.wealth)-wealthValue(a.wealth));
 res.json({...player,serverRank:peers.findIndex(x=>x.id===player.id)+1});
});

app.post('/api/submissions',submissionLimiter,(req,res)=>{
 const {nickname,server,wealth,propertyText=''}=req.body||{};
 if (![nickname,server,wealth].every(x=>typeof x==='string' && x.trim() && x.trim().length<=80) || typeof propertyText!=='string' || propertyText.length>2000) return res.status(400).json({error:'Заполните все поля (до 80 символов)'});
 const result=db.prepare('INSERT INTO submissions(nickname,server,wealth,property_text) VALUES(?,?,?,?)').run(nickname.trim(),server.trim(),wealth.trim(),propertyText.trim());
 res.status(201).json({ok:true,id:result.lastInsertRowid});
});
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
 const result=db.prepare('INSERT INTO players(nickname,server,wealth,change_text,property_text) VALUES(?,?,?,?,?)').run(sub.nickname,sub.server,sub.wealth,'Новый',sub.property_text||'');
 db.prepare('DELETE FROM submissions WHERE id=?').run(sub.id);
 res.status(201).json({ok:true,id:result.lastInsertRowid});
});
app.post('/api/admin/servers',adminOnly,(req,res)=>{
 const {name,description=''}=req.body||{};
 if(typeof name!=='string'||!name.trim()||name.trim().length>80)return res.status(400).json({error:'Укажите название сервера'});
 try{const result=db.prepare('INSERT INTO servers(name,description) VALUES(?,?)').run(name.trim(),String(description).slice(0,200));res.status(201).json({id:result.lastInsertRowid});}
 catch(e){res.status(409).json({error:'Такой сервер уже существует'});}
});
app.put('/api/admin/servers/:id',adminOnly,(req,res)=>{
 const {name,description=''}=req.body||{};
 if(typeof name!=='string'||!name.trim()||name.trim().length>80)return res.status(400).json({error:'Укажите название сервера'});
 try{const result=db.prepare('UPDATE servers SET name=?,description=? WHERE id=?').run(name.trim(),String(description).slice(0,200),Number(req.params.id));if(!result.changes)return res.status(404).json({error:'Сервер не найден'});res.json({ok:true});}
 catch(e){res.status(409).json({error:'Такой сервер уже существует'});}
});
app.delete('/api/admin/servers/:id',adminOnly,(req,res)=>{const id=Number(req.params.id);const used=db.prepare('SELECT COUNT(*) n FROM players WHERE server=(SELECT name FROM servers WHERE id=?)').get(id).n;if(used)return res.status(409).json({error:'Сначала перенесите игроков с этого сервера'});db.prepare('DELETE FROM servers WHERE id=?').run(id);res.json({ok:true});});
app.get('/api/admin/export',adminOnly,(req,res)=>{res.set('Content-Disposition','attachment; filename="br-players-backup.json"');res.json({players:db.prepare('SELECT nickname,server,wealth,change_text AS changeText FROM players ORDER BY id').all(),servers:db.prepare('SELECT name,description FROM servers ORDER BY name').all(),exportedAt:new Date().toISOString()});});
app.post('/api/admin/import',adminOnly,(req,res)=>{
 const {players:items}=req.body||{};if(!Array.isArray(items)||items.length>2000)return res.status(400).json({error:'Некорректный файл или слишком много записей'});
 const insert=db.prepare('INSERT INTO players(nickname,server,wealth,change_text) VALUES(?,?,?,?)');
 const tx=db.transaction(rows=>{for(const p of rows){if(!p||![p.nickname,p.server,p.wealth].every(v=>typeof v==='string'&&v.trim()&&v.length<=80))throw new Error('Проверьте данные игроков');insert.run(p.nickname.trim(),p.server.trim(),p.wealth.trim(),String(p.changeText||'—').slice(0,30));}});
 try{tx(items);res.json({ok:true,imported:items.length});}catch(e){res.status(400).json({error:e.message||'Не удалось импортировать'});}
});
app.post('/api/admin/players',adminOnly,(req,res)=>{
 const {nickname,server,wealth,changeText='—',propertyText=''}=req.body||{};
 if (![nickname,server,wealth].every(x=>typeof x==='string'&&x.trim()&&x.trim().length<=80)) return res.status(400).json({error:'Проверьте поля'});
 const result=db.prepare('INSERT INTO players(nickname,server,wealth,change_text,property_text) VALUES(?,?,?,?,?)').run(nickname.trim(),server.trim(),wealth.trim(),String(changeText).slice(0,30),String(propertyText).slice(0,2000));res.status(201).json({id:result.lastInsertRowid});
});
app.put('/api/admin/players/:id',adminOnly,(req,res)=>{
 const {nickname,server,wealth,changeText='—',propertyText=''}=req.body||{};
 if (![nickname,server,wealth].every(x=>typeof x==='string'&&x.trim()&&x.trim().length<=80)) return res.status(400).json({error:'Проверьте поля'});
 const result=db.prepare('UPDATE players SET nickname=?,server=?,wealth=?,change_text=?,property_text=? WHERE id=?').run(nickname.trim(),server.trim(),wealth.trim(),String(changeText).slice(0,30),String(propertyText).slice(0,2000),Number(req.params.id));
 if(!result.changes)return res.status(404).json({error:'Игрок не найден'});res.json({ok:true});
});
app.delete('/api/admin/players/:id',adminOnly,(req,res)=>{db.prepare('DELETE FROM players WHERE id=?').run(Number(req.params.id));res.json({ok:true});});
app.use(express.static(path.join(__dirname,'public')));
app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'index.html')));
app.listen(port,()=>console.log(`BR PLAYERS running on port ${port}`));
